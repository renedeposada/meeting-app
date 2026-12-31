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
    dispatch(type) { return listeners[type]({ preventDefault() {} }); },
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

test('feedback form attaches handlers, records named feedback, and navigates', async () => {
  const elements = {
    feedbackForm: element({ querySelector: () => element({ disabled: false, textContent: '' }) }),
    includeName: element({ checked: true }),
    nameField: element({ style: {} }),
    senderName: element({ value: 'Guest', required: false }),
    wellWorked: element({ value: 'Clear' }),
    improve: element({ value: 'Slower' }),
  };
  let submitted;
  let submittedPayload;
  const context = loadPage('feedbackPage.js', elements, {
    router: { pageParams: { recipientId: 'wx7pgMiS6QssCVkRls26' } },
    state: {
      meeting: { status: 'active' },
      meetingSyncStatus: 'loaded',
      meetingGeneration: 4,
      submitFeedback: (...args) => { submitted = args; },
      getFeedbackRecipients: () => [{
        id: 'wx7pgMiS6QssCVkRls26',
        participantId: 'member:wx7pgMiS6QssCVkRls26',
        name: 'Alex Example',
        role: 'Prepared Speaker',
      }],
    },
    window: {
      location: { hash: '' },
      firebaseServices: { clubId: 'doral' },
      crypto: { randomUUID: () => '12345678-1234-1234-1234-123456789012' },
    },
    feedbackService: {
      validateText: (positive, improvement, senderName, includeName) => ({
        positive,
        improvement,
        senderName: includeName ? senderName : null,
      }),
      createRequestId: () => '12345678-1234-1234-1234-123456789012',
      submit: async (payload) => {
        submittedPayload = payload;
        return { success: true, feedbackId: 'feedback-test' };
      },
    },
  });
  context.attachFeedbackEvents();
  elements.includeName.dispatch('change');
  assert.equal(elements.nameField.style.display, 'block');
  assert.equal(elements.senderName.required, true);
  await elements.feedbackForm.dispatch('submit');
  assert.deepEqual(submitted, ['wx7pgMiS6QssCVkRls26', 'Clear', 'Slower', 'Guest']);
  assert.equal(submittedPayload.recipientId, 'member:wx7pgMiS6QssCVkRls26');
  assert.equal(submittedPayload.meetingGeneration, 4);
  assert.equal(context.window.location.hash, 'feedback-confirmation');
});

test('feedback form rejects an unknown recipient before submission', async () => {
  const message = element({ textContent: '' });
  const submitButton = element({ disabled: false, textContent: '' });
  const elements = {
    feedbackForm: element({
      querySelector: () => submitButton,
      appendChild: () => {},
    }),
    includeName: element({ checked: false }),
    nameField: element({ style: {} }),
    senderName: element({ value: '', required: false }),
    wellWorked: element({ value: 'Clear and useful.' }),
    improve: element({ value: '' }),
    feedbackSubmitMessage: message,
  };
  let submitted = false;
  const context = loadPage('feedbackPage.js', elements, {
    router: { pageParams: { recipientId: 'unknown-recipient' } },
    state: {
      meeting: { status: 'active' },
      meetingSyncStatus: 'loaded',
      meetingGeneration: 4,
      getFeedbackRecipients: () => [],
      submitFeedback: () => { submitted = true; },
    },
    window: { location: { hash: '' }, firebaseServices: { clubId: 'doral' } },
    feedbackService: {
      validateText: () => ({ positive: 'Clear and useful.', improvement: '', senderName: null }),
      createRequestId: () => '12345678-1234-1234-1234-123456789012',
      submit: async () => { submitted = true; },
    },
  });
  context.attachFeedbackEvents();
  await elements.feedbackForm.dispatch('submit');
  assert.equal(submitted, false);
  assert.equal(submitButton.disabled, false);
  assert.match(message.textContent, /not eligible/);
});

function votingHarness(submit) {
  const selected = { value: 'member:member-1' };
  const elements = {
    votingForm: element({ querySelector: () => selected }),
    submitBtn: element({ disabled: true, textContent: 'Submit Vote' }),
    voteMessage: element({ textContent: '' }),
  };
  const context = loadPage('votingPage.js', elements, {
    state: { meeting: { status: 'active' }, meetingSyncStatus: 'loaded', meetingGeneration: 4 },
    router: { pageParams: { categoryId: 'best-speaker' } },
    voteService: { submit },
  });
  context.attachVotingEvents();
  return { context, elements };
}

test('voting form sends the selected candidate and confirms only after it is saved', async () => {
  let submitted;
  const { context, elements } = votingHarness(async (vote) => { submitted = vote; });
  elements.votingForm.dispatch('change');
  assert.equal(elements.submitBtn.disabled, false);
  const pending = elements.votingForm.dispatch('submit');
  assert.equal(elements.submitBtn.disabled, true);
  assert.equal(context.window.location.hash, '');
  await pending;
  assert.deepEqual({ ...submitted }, {
    category: 'best-speaker', participantId: 'member:member-1', meetingGeneration: 4,
  });
  assert.equal(context.window.location.hash, 'vote-confirmation');
});

test('a failed vote shows the reason and can be retried', async () => {
  const { context, elements } = votingHarness(async () => { throw new Error('Voting is closed.'); });
  await elements.votingForm.dispatch('submit');
  assert.equal(elements.voteMessage.textContent, 'Voting is closed.');
  assert.equal(elements.submitBtn.disabled, false);
  assert.equal(context.window.location.hash, '');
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
