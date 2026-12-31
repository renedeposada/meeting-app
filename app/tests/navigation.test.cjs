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
    vm.runInContext("state.meeting.status = 'active'; router.pageParams = { recipientId: 'demo-speaker-1' }", app);
    assert.ok(app.renderFeedbackPage().includes(`href="${destination}"`));
    vm.runInContext("router.pageParams = { categoryId: 'best-speaker' }", app);
    assert.ok(app.renderVotingPage().includes(`href="${destination}"`));
    assert.ok(app.renderFeedbackConfirmationPage().includes(`href="${destination}"`));
    assert.ok(app.renderVoteConfirmationPage().includes(`href="${destination}"`));
  }
});

test('closed voting hides the vote links and form but keeps feedback open', () => {
  const app = appContext();
  vm.runInContext("state.meeting.status = 'active'; router.pageParams = { categoryId: 'best-speaker' }", app);
  assert.match(app.renderAttendeePage(), /#vote\//);
  assert.match(app.renderVotingPage(), /id="votingForm"/);
  vm.runInContext('state.meeting.votingClosed = true', app);
  assert.match(app.renderAttendeePage(), /Voting is closed/);
  assert.match(app.renderAttendeePage(), /#feedback\//);
  assert.doesNotMatch(app.renderAttendeePage(), /#vote\//);
  assert.doesNotMatch(app.renderVotingPage(), /id="votingForm"/);
});

test('feedback routes resolve raw and canonical member recipient IDs', () => {
  const app = appContext();
  vm.runInContext(`
    state.meeting.status = 'active';
    state.meeting.preparedSpeakers = [{ id: 'wx7pgMiS6QssCVkRls26', name: 'Alex Example' }];
  `, app);

  vm.runInContext("router.pageParams = { recipientId: 'wx7pgMiS6QssCVkRls26' }", app);
  assert.match(app.renderFeedbackPage(), /Alex Example/);

  vm.runInContext("router.pageParams = { recipientId: 'member:wx7pgMiS6QssCVkRls26' }", app);
  assert.match(app.renderFeedbackPage(), /Alex Example/);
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
