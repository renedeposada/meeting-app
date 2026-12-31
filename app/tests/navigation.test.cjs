const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function appContext(authStatus = 'signed-out') {
  const context = vm.createContext({
    structuredClone,
    router: { currentPage: 'admin-dashboard', pageParams: {}, subscribe() {} },
    adminAuth: { status: authStatus, signOutError: '', user: null, subscribe() {} },
  });
  for (const file of [
    'data.js', 'state.js', 'pages/attendeePage.js', 'pages/feedbackPage.js',
    'pages/votingPage.js', 'pages/adminLoginPage.js', 'pages/adminDashboardPage.js',
  ]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../public', file), 'utf8'), context);
  }
  return context;
}

test('participant screens remain public and link to the appropriate Admin entry route', () => {
  for (const authStatus of ['signed-out', 'authorized']) {
    const app = appContext(authStatus);
    const destination = authStatus === 'authorized' ? '#admin/dashboard' : '#admin/login';
    for (const status of ['ready', 'active', 'finished']) {
      vm.runInContext(`state.meeting.status = '${status}'`, app);
      assert.ok(app.renderAttendeePage().includes(`href="${destination}"`));
    }
    vm.runInContext("state.meeting.status = 'active'", app);
    assert.ok(app.renderFeedbackPage().includes(`href="${destination}"`));
    assert.ok(app.renderVotingPage().includes(`href="${destination}"`));
  }
});

test('closed voting hides the vote links and form but keeps feedback open', () => {
  const app = appContext();
  vm.runInContext("state.meeting.status = 'active'", app);
  assert.match(app.renderAttendeePage(), /#vote"/);
  assert.match(app.renderVotingPage(), /id="votingForm"/);
  vm.runInContext('state.meeting.votingClosed = true', app);
  assert.match(app.renderAttendeePage(), /Voting is closed/);
  assert.match(app.renderAttendeePage(), /#feedback"/);
  assert.doesNotMatch(app.renderAttendeePage(), /#vote"/);
  assert.doesNotMatch(app.renderVotingPage(), /id="votingForm"/);
});

test('attendees see the winners, without counts, once they are saved', () => {
  const app = appContext();
  vm.runInContext("state.meeting.status = 'active'; state.meeting.bestSpeaker = null", app);
  assert.doesNotMatch(app.renderAttendeePage(), /Winners/);
  vm.runInContext('state.meeting.votingClosed = true', app);
  assert.match(app.renderAttendeePage(), /winners will appear here soon/);
  assert.doesNotMatch(app.renderAttendeePage(), /Best Speaker/);
  vm.runInContext(`Object.assign(state.meeting, {
    bestSpeaker: ['member:demo-speaker-2'], bestEvaluator: [], tableTopicsParticipants: [], bestTableTopics: [],
  })`, app);
  for (const status of ['active', 'finished']) {
    vm.runInContext(`state.meeting.status = '${status}'`, app);
    const page = app.renderAttendeePage();
    assert.match(page, /Best Speaker<[\s\S]*Sample Speaker Two[\s\S]*Best Evaluator<[\s\S]*No votes/);
    assert.doesNotMatch(page, /Sample Speaker One|Table Topics/);
  }
});

test('older links to one person or award open the combined screens', () => {
  const app = vm.createContext({ window: { addEventListener() {} } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/router.js'), 'utf8'), app);
  for (const [link, screen] of [['feedback/ana', 'feedback'], ['vote/best-speaker', 'vote'], ['admin/results', 'admin-results']]) {
    vm.runInContext(`router.navigateTo('${link}')`, app);
    assert.equal(vm.runInContext('router.currentPage', app), screen);
  }
});

test('participant screens display the configured organization name', () => {
  const app = appContext();
  vm.runInContext("state.club.name = 'Community Center'", app);

  for (const status of ['ready', 'active', 'finished']) {
    vm.runInContext(`state.meeting.status = '${status}'`, app);
    const page = app.renderAttendeePage();
    assert.ok(page.includes('Community Center'));
    assert.ok(page.includes('Meeting Companion'));
    assert.ok(!page.includes('Doral Toastmasters'));
  }
});

test('admin login and dashboard provide a participant link without replacing sign-out', () => {
  const app = appContext();
  assert.match(app.renderAdminLoginPage(), /href="#home"[^>]*>[^<]*participant view/i);
  const dashboard = app.renderAdminDashboard();
  assert.match(dashboard, /href="#home"[^>]*>Participant view/);
  assert.match(dashboard, /data-action="sign-out"/);
});
