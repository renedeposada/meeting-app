const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function element(properties = {}) {
  const listeners = {};
  return {
    ...properties,
    addEventListener(type, handler) { listeners[type] = handler; },
    dispatch(type, target) { return listeners[type]({ target, preventDefault() {} }); },
  };
}

function loadPage(file, elements, extra = {}) {
  const context = vm.createContext({
    document: {
      getElementById: (id) => elements[id] || null,
      querySelector: (selector) => {
        const action = selector.match(/data-action="([^"]+)"/)?.[1];
        return Object.values(elements).find((item) => item.dataset?.action === action) || null;
      },
    },
    window: { location: { hash: '' } },
    ...extra,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/pages', file), 'utf8'), context);
  return context;
}

// Loads the real state with one page. The form reports edits through events, as in the browser.
function formHarness(file, formId, services = {}) {
  const form = element({});
  const nameField = element({ style: {} });
  const context = vm.createContext({
    structuredClone,
    document: { getElementById: (id) => ({ [formId]: form, nameField })[id] || null },
    router: { navigateTo(page) { this.page = page; } },
    adminAuth: { status: 'signed-out' },
    window: { location: { hash: '' }, firebaseServices: { clubId: 'doral' } },
    ...services,
  });
  for (const script of ['data.js', 'state.js', 'pages/attendeePage.js', `pages/${file}`]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../public', script), 'utf8'), context);
  }
  const state = vm.runInContext('state', context);
  const ana = { id: 'ana', name: 'Ana', isGuest: false };
  const luis = { id: 'luis', name: 'Luis', isGuest: false };
  const meeting = {
    status: 'active',
    preparedSpeakers: [ana, luis],
    toastmaster: null,
    topicsmaster: null,
    generalEvaluator: null,
    evaluators: [ana, null],
    tableTopicsParticipants: [],
  };
  state.applyMeetingSnapshot({ meeting, revision: 1, meetingGeneration: 4, exists: true });
  const renders = [];
  const render = vm.runInContext(file === 'votingPage.js' ? 'renderVotingPage' : 'renderFeedbackPage', context);
  context.window.meetingApp = { render: () => renders.push(render()) };
  vm.runInContext(file === 'votingPage.js' ? 'attachVotingEvents()' : 'attachFeedbackEvents()', context);
  return {
    context, state, meeting, render, renders,
    fire: (type, target) => form.dispatch(type, target),
    write: (person, field, value) => form.dispatch('input', { value, dataset: { person, field } }),
  };
}

function feedbackHarness(submit) {
  let nextRequest = 0;
  return formHarness('feedbackPage.js', 'feedbackForm', {
    feedbackService: {
      validateText: (positive = '', improvement = '', senderName, includeName) => {
        if (includeName && !senderName) throw new Error('Enter a name.');
        return { positive, improvement, senderName: includeName ? senderName : null };
      },
      createRequestId: () => `request-${nextRequest += 1}`,
      submit,
    },
  });
}

test('one feedback form lists everyone and sends one feedback per person written to', async () => {
  const sent = [];
  const form = feedbackHarness(async (payload) => { sent.push({ ...payload }); });
  assert.match(form.render(), /Ana[\s\S]*Luis/);
  form.write('member:ana', 'positive', 'Clear');
  await form.fire('submit');
  assert.equal(sent.length, 1);

  // A second feedback for the same person needs a yes.
  const questions = [];
  let answer = false;
  form.context.confirm = (question) => { questions.push(question); return answer; };
  form.write('member:ana', 'positive', 'Clear');
  await form.fire('submit');
  assert.equal(sent.length, 1);
  assert.match(questions[0], /already sent feedback to Ana\./);
  assert.match(form.render(), /Clear/);
  answer = true;
  form.write('member:luis', 'improvement', 'Slower');
  form.fire('input', { id: 'includeName', checked: true });
  form.fire('input', { id: 'senderName', value: 'Guest' });
  await form.fire('submit');
  assert.deepEqual(sent.slice(1), [
    { clubId: 'doral', meetingGeneration: 4, recipientId: 'member:ana', positive: 'Clear', improvement: '', senderName: 'Guest', requestId: 'request-2' },
    { clubId: 'doral', meetingGeneration: 4, recipientId: 'member:luis', positive: '', improvement: 'Slower', senderName: 'Guest', requestId: 'request-3' },
  ]);
  assert.equal(form.context.window.location.hash, '');
  assert.doesNotMatch(form.render(), /Clear|Slower/);
  assert.equal(form.render().match(/✓ Sent/g).length, 2);
  assert.match(form.render(), /role="status">Feedback sent\. Thank you!/);

  form.write('member:ana', 'positive', 'One more thing');
  assert.equal(form.render().match(/✓ Sent/g).length, 1);
});

test('if some feedback fails, only that one is kept and retried with the same request ID', async () => {
  const sent = [];
  let online = false;
  const form = feedbackHarness(async ({ recipientId, requestId }) => {
    sent.push([recipientId, requestId]);
    if (recipientId === 'member:luis' && !online) throw new Error('Check your connection.');
  });
  form.write('member:ana', 'positive', 'Clear');
  form.write('member:luis', 'positive', 'Funny');
  await form.fire('submit');
  assert.match(form.renders[0], /disabled>Sending/);
  assert.match(form.renders.at(-1), /Ana<[\s\S]*✓ Sent[\s\S]*Luis<[\s\S]*Check your connection\./);
  assert.match(form.renders.at(-1), /role="alert">Some feedback was not sent/);
  assert.match(form.renders.at(-1), /Funny/);
  assert.doesNotMatch(form.renders.at(-1), /Clear/);

  online = true;
  await form.fire('submit');
  assert.deepEqual(sent.slice(2), [['member:luis', 'request-2']]);
  assert.equal(form.render().match(/✓ Sent/g).length, 2);
});

test('editing after a failure uses a new request ID, and empty forms send nothing', async () => {
  const sent = [];
  const form = feedbackHarness(async ({ requestId }) => { sent.push(requestId); throw new Error('Offline.'); });
  form.write('member:ana', 'positive', '   ');
  await form.fire('submit');
  assert.equal(sent.length, 0);
  assert.match(form.renders.at(-1), /Write feedback for at least one person/);

  form.write('member:ana', 'positive', 'Clear');
  await form.fire('submit');
  form.write('member:ana', 'positive', 'Very clear');
  await form.fire('submit');
  assert.deepEqual(sent, ['request-1', 'request-2']);
});

test('what an attendee typed survives a meeting change but not a new meeting', () => {
  const form = feedbackHarness(async () => {});
  form.write('member:ana', 'positive', 'Half <written>');
  form.state.applyMeetingSnapshot({
    meeting: { ...form.meeting, votingClosed: true }, revision: 2, meetingGeneration: 4, exists: true,
  });
  assert.match(form.render(), /Half &lt;written&gt;/);
  form.state.applyMeetingSnapshot({ meeting: form.meeting, revision: 3, meetingGeneration: 5, exists: true });
  assert.doesNotMatch(form.render(), /Half/);
});

function votingHarness(submit) {
  return formHarness('votingPage.js', 'votingForm', { voteService: { submit } });
}

test('one voting form shows the awards with candidates and sends only the chosen ones', async () => {
  const sent = [];
  const form = votingHarness(async (vote) => { sent.push({ ...vote }); });
  assert.match(form.render(), /Best Speaker[\s\S]*Best Evaluator/);
  assert.doesNotMatch(form.render(), /Best Table Topics Speaker/);
  await form.fire('submit');
  assert.equal(sent.length, 0);
  assert.match(form.renders.at(-1), /Choose at least one person/);

  form.fire('change', { name: 'best-speaker', value: 'member:luis' });
  form.fire('change', { name: 'best-evaluator', value: 'member:ana' });
  await form.fire('submit');
  assert.deepEqual(sent, [
    { category: 'best-speaker', participantId: 'member:luis', meetingGeneration: 4 },
    { category: 'best-evaluator', participantId: 'member:ana', meetingGeneration: 4 },
  ]);
  assert.equal(form.context.window.location.hash, '');
  assert.equal(form.render().match(/✓ Vote saved/g).length, 2);

  // Only a changed vote is sent again.
  await form.fire('submit');
  assert.equal(sent.length, 2);
  assert.match(form.render(), /already saved/);
  form.fire('change', { name: 'best-speaker', value: 'member:ana' });
  assert.equal(form.render().match(/✓ Vote saved/g).length, 1);
  await form.fire('submit');
  assert.deepEqual(sent.slice(2).map((vote) => vote.participantId), ['member:ana']);
});

test('the browser remembers what was sent after a refresh, but not in a new meeting', async () => {
  const stored = new Map();
  const localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
  const snapshot = (form, meetingGeneration = 4) => ({ meeting: form.meeting, revision: 1, meetingGeneration, exists: true });

  const sent = [];
  const vote = votingHarness(async ({ category }) => { sent.push(category); });
  vote.context.window.localStorage = localStorage;
  vote.fire('change', { name: 'best-speaker', value: 'member:luis' });
  await vote.fire('submit');
  const feedback = feedbackHarness(async () => {});
  feedback.context.window.localStorage = localStorage;
  feedback.write('member:ana', 'positive', 'Private text');
  await feedback.fire('submit');
  assert.doesNotMatch([...stored.values()].join(), /Private text/);

  // A new page with the same browser storage.
  const refreshed = votingHarness(async ({ category }) => { sent.push(category); });
  refreshed.context.window.localStorage = localStorage;
  refreshed.state.draftGeneration = null;
  refreshed.state.applyMeetingSnapshot(snapshot(refreshed));
  assert.match(refreshed.render(), /value="member:luis" checked>[\s\S]*✓ Vote saved/);
  await refreshed.fire('submit');
  assert.deepEqual(sent, ['best-speaker']);
  assert.match(refreshed.render(), /already saved/);
  assert.equal(refreshed.state.feedbackDraft.sent['member:ana'], true);

  refreshed.state.applyMeetingSnapshot(snapshot(refreshed, 5));
  assert.doesNotMatch(refreshed.render(), / checked>|✓/);
  stored.set('meetingCompanion.sent', 'damaged');
  refreshed.state.applyMeetingSnapshot(snapshot(refreshed, 6));
  assert.doesNotMatch(refreshed.render(), / checked>|✓/);
});

test('a failed vote names the award, keeps the choices, and can be retried', async () => {
  const form = votingHarness(async ({ category }) => {
    if (category === 'best-evaluator') throw new Error('Try again.');
  });
  form.fire('change', { name: 'best-speaker', value: 'member:luis' });
  form.fire('change', { name: 'best-evaluator', value: 'member:ana' });
  await form.fire('submit');
  const page = form.renders.at(-1);
  assert.match(page, /Best Speaker<[\s\S]*✓ Vote saved[\s\S]*Best Evaluator<[\s\S]*Try again\./);
  assert.match(page, /role="alert">Some votes were not saved/);
  assert.equal(page.match(/ checked>/g).length, 2);
  assert.doesNotMatch(page, /disabled/);
});

test('Google sign-in button invokes Firebase authentication', async () => {
  const googleButton = element({ dataset: { action: 'google-sign-in' }, disabled: false });
  const elements = { googleButton, adminAuthMessage: element({ textContent: '' }) };
  let signInCalled = false;
  const context = loadPage('adminLoginPage.js', elements, {
    adminAuth: { signInWithGoogle: async () => { signInCalled = true; } },
  });
  context.attachAdminLoginEvents();
  await googleButton.dispatch('click');
  assert.equal(signInCalled, true);
  assert.equal(googleButton.disabled, true);
});
