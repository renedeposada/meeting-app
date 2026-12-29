const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createHarness({
  currentPage = 'admin-meeting-setup',
  members = [{ id: 'member-1', name: 'Current Member', email: 'private@example.invalid', active: true }],
  saveError = null,
} = {}) {
  const content = {
    innerHTML: '',
    listeners: {},
    addEventListener(type, listener) { this.listeners[type] = listener; },
  };
  const setupMessage = {
    textContent: '',
    className: '',
    role: '',
    setAttribute(name, value) { if (name === 'role') this.role = value; },
  };
  const reloadSetupButton = { hidden: true };
  const signOutButton = { addEventListener() {} };
  const calls = [];
  const memberService = {
    async listMembers() { calls.push(['listMembers']); return members; },
  };
  const meetingService = {
    async saveConfiguration(value, revision) {
      calls.push(['saveConfiguration', value, revision]);
      if (saveError) throw saveError;
      return { meeting: value, revision: revision + 1, exists: true };
    },
    async updateStatus(status, revision) {
      calls.push(['updateStatus', status, revision]);
      return {
        meeting: { ...vm.runInContext('state.meeting', context), status },
        revision: revision + 1,
        exists: true,
      };
    },
    async resetMeeting(revision) {
      calls.push(['resetMeeting', revision]);
      return {
        meeting: {
          status: 'ready',
          preparedSpeakers: [],
          toastmaster: null,
          topicsmaster: null,
          generalEvaluator: null,
          evaluators: [],
          tableTopicsParticipants: [],
        },
        revision: revision + 1,
        exists: true,
      };
    },
    async loadCurrentMeeting() {
      calls.push(['loadCurrentMeeting']);
      return {
        meeting: vm.runInContext('state.meeting', context),
        revision: 6,
        exists: true,
      };
    },
  };
  const adminAuth = {
    status: 'authorized',
    signOutError: '',
    user: { uid: 'admin-1' },
    subscribe() {},
    async signOut() {},
  };
  const window = { location: { hash: '' } };
  const context = vm.createContext({
    structuredClone,
    document: {
      getElementById(id) {
        if (id === 'adminContent') return content;
        if (id === 'setupMessage') return setupMessage;
        if (id === 'reloadSetupButton') return reloadSetupButton;
        return null;
      },
      querySelector(selector) {
        return selector === '[data-action="sign-out"]' ? signOutButton : null;
      },
    },
    window,
    router: {
      currentPage,
      pageParams: {},
      subscribe() {},
      navigateTo(path) { this.currentPage = `admin-${path.split('/')[1]}`; },
    },
    adminAuth,
    memberService,
    meetingService,
    confirm: () => true,
    FormData: class {
      constructor(form) { this.values = form.values; }
      get(name) {
        const value = this.values[name];
        return Array.isArray(value) ? value[0] ?? null : value ?? null;
      }
      getAll(name) {
        const value = this.values[name];
        return value === undefined ? [] : Array.isArray(value) ? value : [value];
      }
      has(name) { return Object.hasOwn(this.values, name); }
    },
  });
  for (const file of ['data.js', 'state.js', 'pages/adminDashboardPage.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../public', file), 'utf8'), context);
  }
  window.meetingApp = {
    render() { content.innerHTML = vm.runInContext('renderAdminDashboard()', context); },
    restartMeetingListener() {},
  };
  return { context, content, calls, setupMessage, reloadSetupButton };
}

async function loadAdminView(harness) {
  harness.context.attachAdminEventListeners();
  await new Promise((resolve) => setImmediate(resolve));
}

function actionButton(action) {
  return { dataset: { action } };
}

test('Admin setup saves public-safe selections and preserves guest IDs on name edits', async () => {
  const harness = createHarness();
  const formState = {
    status: 'ready',
    preparedSpeakers: [],
    toastmaster: null,
    topicsmaster: null,
    generalEvaluator: null,
    evaluators: [],
    tableTopicsParticipants: [{ id: 'guest-existing', name: 'Old Guest', isGuest: true }],
  };
  vm.runInContext(`state.meeting = ${JSON.stringify(formState)}; state.meetingRevision = 4`, harness.context);
  await loadAdminView(harness);

  const saveButton = { disabled: false, textContent: 'Save setup' };
  const setupForm = {
    id: 'setupForm',
    dataset: { revision: '4', dirty: 'false' },
    values: {
      speaker0: 'member-1',
      speaker1: '',
      speaker2: '',
      toastmaster: 'member-1',
      topicsmaster: '',
      generalEvaluator: '',
      evaluators: ['member-1'],
      participants: ['member-1'],
      guests: 'Renamed Guest\nNew Guest',
    },
    querySelector: () => saveButton,
  };
  await harness.content.listeners.submit({
    target: setupForm,
    preventDefault() {},
  });

  const save = harness.calls.find(([name]) => name === 'saveConfiguration');
  assert.ok(save);
  assert.equal(save[2], 4);
  assert.equal(save[1].preparedSpeakers.length, 1);
  assert.equal(save[1].preparedSpeakers[0].id, 'member-1');
  assert.equal(save[1].preparedSpeakers[0].name, 'Current Member');
  const savedGuests = save[1].tableTopicsParticipants.filter((participant) => participant.isGuest);
  assert.equal(savedGuests[0].id, 'guest-existing');
  assert.equal(savedGuests[0].name, 'Renamed Guest');
  assert.equal(savedGuests[1].isGuest, true);
  assert.doesNotMatch(JSON.stringify(save[1]), /private@example\.invalid/);
  assert.equal(vm.runInContext('state.meetingRevision', harness.context), 5);
  assert.equal(harness.setupMessage.textContent, 'Meeting setup saved.');
});

test('failed or conflicting setup saves preserve Admin input and offer a reload', async () => {
  const harness = createHarness({
    saveError: Object.assign(new Error('Another Admin changed this meeting. Reload the latest configuration before saving.'), {
      code: 'conflict',
    }),
  });
  vm.runInContext(`state.meeting = {
    status: 'ready',
    preparedSpeakers: [],
    toastmaster: null,
    topicsmaster: null,
    generalEvaluator: null,
    evaluators: [],
    tableTopicsParticipants: [],
  }; state.meetingRevision = 4`, harness.context);
  await loadAdminView(harness);
  const before = harness.content.innerHTML;
  const saveButton = { disabled: false, textContent: 'Save setup' };
  const setupForm = {
    id: 'setupForm',
    dataset: { revision: '4', dirty: 'true' },
    values: {
      speaker0: '',
      speaker1: '',
      speaker2: '',
      toastmaster: '',
      topicsmaster: '',
      generalEvaluator: '',
      evaluators: [],
      participants: [],
      guests: 'Unsaved guest',
    },
    querySelector: () => saveButton,
  };

  await harness.content.listeners.submit({
    target: setupForm,
    preventDefault() {},
  });

  assert.equal(harness.content.innerHTML, before);
  assert.equal(setupForm.values.guests, 'Unsaved guest');
  assert.match(harness.setupMessage.textContent, /Another Admin changed this meeting/);
  assert.equal(harness.reloadSetupButton.hidden, false);
  assert.equal(vm.runInContext('state.meetingRevision', harness.context), 4);
});

test('Start, Finish, and Reset persist status and reset only local activity after success', async () => {
  const harness = createHarness({ currentPage: 'admin-dashboard' });
  vm.runInContext(`state.meetingSyncStatus = 'loaded'; state.meetingRevision = 2`, harness.context);
  vm.runInContext("state.meeting.status = 'ready'; state.submitVote('best-speaker', 'demo-speaker-1')", harness.context);
  await loadAdminView(harness);

  await harness.content.listeners.click({
    target: { closest: () => actionButton('start') },
  });
  assert.deepEqual(harness.calls.find(([name]) => name === 'updateStatus').slice(1), ['active', 2]);
  assert.equal(vm.runInContext('state.meeting.status', harness.context), 'active');

  await harness.content.listeners.click({
    target: { closest: () => actionButton('finish') },
  });
  assert.equal(vm.runInContext('state.meeting.status', harness.context), 'finished');

  await harness.content.listeners.click({
    target: { closest: () => actionButton('reset') },
  });
  assert.equal(vm.runInContext('state.meeting.status', harness.context), 'ready');
  assert.equal(vm.runInContext('state.votes.length', harness.context), 0);
  assert.equal(vm.runInContext('state.meetingRevision', harness.context), 5);
  assert.equal(harness.calls.filter(([name]) => name === 'updateStatus').length, 2);
  assert.equal(harness.calls.filter(([name]) => name === 'resetMeeting').length, 1);
});
