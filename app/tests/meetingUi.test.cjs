const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createHarness({
  currentPage = 'admin-meeting-setup',
  members = [{ id: 'member-1', name: 'Current Member', email: 'private@example.invalid', active: true }],
  saveError = null,
  votes = [],
  winnersError = null,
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
    async closeVoting(revision, meeting) {
      calls.push(['closeVoting', revision]);
      return { meeting: { ...meeting, votingClosed: true }, revision: revision + 1, exists: true };
    },
    async saveWinners(winners, revision, meeting) {
      calls.push(['saveWinners', winners, revision, meeting.status]);
      if (winnersError) throw winnersError;
      return { meeting: { ...meeting, ...winners }, revision: revision + 1, exists: true };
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
    voteService: {
      async listVotes() { calls.push(['listVotes']); return votes; },
    },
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
      evaluator0: 'member-1',
      evaluator1: 'member-1',
      topics0: '+guest',
      guestName0: ' Renamed Guest ',
      guestId0: 'guest-existing',
      topics1: '',
      topics2: 'member-1',
      topics3: '+guest',
      guestName3: 'New Guest',
      guestId3: 'guest-new',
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
  // The evaluator of an empty speaker slot is ignored.
  assert.deepEqual(Array.from(save[1].evaluators, (item) => item?.id), ['member-1']);
  assert.equal(save[1].preparedSpeakers[0].id, 'member-1');
  assert.equal(save[1].preparedSpeakers[0].name, 'Current Member');
  const savedGuests = save[1].tableTopicsParticipants.filter((participant) => participant.isGuest);
  assert.equal(savedGuests[0].id, 'guest-existing');
  assert.equal(savedGuests[0].name, 'Renamed Guest');
  assert.deepEqual(Array.from(save[1].tableTopicsParticipants, ({ id }) => id), ['guest-existing', 'member-1', 'guest-new']);
  assert.doesNotMatch(JSON.stringify(save[1]), /private@example\.invalid/);
  assert.equal(vm.runInContext('state.meetingRevision', harness.context), 5);
  assert.equal(harness.setupMessage.textContent, 'Meeting setup saved.');
});

test('Table Topics shows one free slot after the last speaker, and checks names and repeats', async () => {
  const harness = createHarness();
  const guests = (count) => Array.from({ length: count }, (_, index) => ({ id: `guest-${index}`, name: `Guest ${index}`, isGuest: true }));
  await loadAdminView(harness);
  for (const [count, visible] of [[0, 1], [2, 3], [10, 10]]) {
    vm.runInContext(`state.meeting.tableTopicsParticipants = ${JSON.stringify(guests(count))}`, harness.context);
    const page = vm.runInContext('renderMeetingSetupSection()', harness.context);
    assert.equal(page.match(/id="topics\dField" class="form-group" >/g).length, visible);
    assert.equal(page.match(/id="topics\dField"/g).length, 10);
  }

  for (const [values, message] of [
    [{ topics0: '+guest', guestName0: ' ' }, /Enter a name for each guest/],
    [{ topics0: 'member-1', topics1: 'member-1' }, /Table Topics speaker only once/],
    [{ topics0: '+guest', guestName0: 'Eva', topics1: '+guest', guestName1: 'eva' }, /each guest only once/],
  ]) {
    await harness.content.listeners.submit({ target: { id: 'setupForm', dataset: {}, values }, preventDefault() {} });
    assert.match(harness.setupMessage.textContent, message);
    assert.equal(harness.setupMessage.className, 'text-error');
  }
  assert.equal(harness.calls.some(([name]) => name === 'saveConfiguration'), false);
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
      topics0: '+guest',
      guestName0: 'Unsaved guest',
      guestId0: 'guest-1',
    },
    querySelector: () => saveButton,
  };

  await harness.content.listeners.submit({
    target: setupForm,
    preventDefault() {},
  });

  assert.equal(harness.content.innerHTML, before);
  assert.equal(setupForm.values.guestName0, 'Unsaved guest');
  assert.match(harness.setupMessage.textContent, /Another Admin changed this meeting/);
  assert.equal(harness.reloadSetupButton.hidden, false);
  assert.equal(vm.runInContext('state.meetingRevision', harness.context), 4);
});

test('Start, Finish, and Reset persist status and clear the votes only after success', async () => {
  const harness = createHarness({
    currentPage: 'admin-dashboard',
    votes: [{ category: 'best-speaker', participantId: 'member:demo-speaker-1' }],
  });
  vm.runInContext(`state.meetingSyncStatus = 'loaded'; state.meetingRevision = 2`, harness.context);
  vm.runInContext("state.meeting.status = 'ready'", harness.context);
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
  const order = harness.calls.map(([name]) => name);
  assert.deepEqual(order.slice(-3), ['updateStatus', 'listVotes', 'saveWinners']);
  const saved = harness.calls.at(-1);
  assert.deepEqual([...saved[1].bestSpeaker], ['member:demo-speaker-1']);
  assert.equal(saved[1].bestEvaluator.length, 0);
  assert.deepEqual(saved.slice(2), [4, 'finished']);
  assert.doesNotMatch(harness.content.innerHTML, /data-action="save-winners"/);

  await harness.content.listeners.click({
    target: { closest: () => actionButton('reset') },
  });
  assert.equal(vm.runInContext('state.meeting.status', harness.context), 'ready');
  assert.equal(vm.runInContext('state.votes.length', harness.context), 0);
  assert.equal(vm.runInContext('state.meetingRevision', harness.context), 6);
  assert.equal(harness.calls.filter(([name]) => name === 'updateStatus').length, 2);
  assert.equal(harness.calls.filter(([name]) => name === 'resetMeeting').length, 1);
});

test('Close Voting saves the winners while the meeting stays active, and Finish keeps them', async () => {
  const harness = createHarness({
    currentPage: 'admin-dashboard',
    votes: [{ category: 'best-speaker', participantId: 'member:demo-speaker-1' }],
  });
  vm.runInContext("state.meetingRevision = 2; state.meeting.status = 'active'", harness.context);
  await loadAdminView(harness);

  await harness.content.listeners.click({ target: { closest: () => actionButton('close-voting') } });
  assert.deepEqual(harness.calls.map(([name]) => name), ['closeVoting', 'listVotes', 'saveWinners']);
  assert.equal(vm.runInContext('state.meeting.status', harness.context), 'active');
  assert.match(harness.content.innerHTML, /Voting: Closed/);
  assert.doesNotMatch(harness.content.innerHTML, /data-action="(close-voting|save-winners)"/);

  await harness.content.listeners.click({ target: { closest: () => actionButton('finish') } });
  assert.deepEqual(harness.calls.map(([name]) => name).slice(3), ['updateStatus']);
  assert.equal(vm.runInContext('state.meeting.bestSpeaker[0]', harness.context), 'member:demo-speaker-1');
});

test('with a tie nothing is saved until the admin chooses the winner', async () => {
  const harness = createHarness({
    currentPage: 'admin-dashboard',
    votes: [
      { category: 'best-speaker', participantId: 'member:demo-speaker-1' },
      { category: 'best-speaker', participantId: 'member:demo-speaker-2' },
      { category: 'best-table-topics', participantId: 'guest:demo-guest-1' },
    ],
  });
  vm.runInContext("state.meetingRevision = 2; state.meeting.status = 'active'", harness.context);
  await loadAdminView(harness);
  const click = (action) => harness.content.listeners.click({ target: { closest: () => actionButton(action) } });
  const saves = () => harness.calls.filter(([name]) => name === 'saveWinners');

  await click('close-voting');
  assert.equal(saves().length, 0);
  assert.match(harness.content.innerHTML, /There is a tie[\s\S]*Best Speaker[\s\S]*Sample Speaker One[\s\S]*Sample Speaker Two/);
  assert.doesNotMatch(harness.content.innerHTML, /Sample Guest/);

  await click('choose-winners');
  assert.equal(saves().length, 0);
  assert.match(harness.content.innerHTML, /Choose a winner for each tie/);

  // Finishing the meeting first keeps the question open.
  await click('finish');
  assert.equal(saves().length, 0);
  vm.runInContext("meetingUi.tieChoices.bestSpeaker = 'member:demo-speaker-2'", harness.context);
  await click('choose-winners');
  assert.equal(saves().length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(saves()[0][1])), {
    bestSpeaker: ['member:demo-speaker-2'], bestEvaluator: [], bestTableTopics: ['guest:demo-guest-1'],
  });
  assert.doesNotMatch(harness.content.innerHTML, /There is a tie/);
  assert.match(vm.runInContext("voteResults = { status: 'loaded' }; renderResultsSection()", harness.context),
    /Winner: Sample Speaker Two \(chosen after a tie\)/);
});

test('if winners cannot be saved the meeting stays finished and the count can be retried', async () => {
  const harness = createHarness({
    currentPage: 'admin-dashboard',
    winnersError: new Error('Could not connect.'),
  });
  vm.runInContext("state.meetingRevision = 2; state.meeting.status = 'active'", harness.context);
  await loadAdminView(harness);

  await harness.content.listeners.click({ target: { closest: () => actionButton('finish') } });
  assert.equal(vm.runInContext('state.meeting.status', harness.context), 'finished');
  assert.match(harness.content.innerHTML, /Voting is closed, but the winners were not saved/);
  assert.match(harness.content.innerHTML, /data-action="save-winners"/);

  await harness.content.listeners.click({ target: { closest: () => actionButton('save-winners') } });
  assert.equal(harness.calls.filter(([name]) => name === 'updateStatus').length, 1);
  assert.equal(harness.calls.filter(([name]) => name === 'saveWinners').length, 2);
});

test('Results loads shared votes and shows counts, ties, and awards without votes', async () => {
  const harness = createHarness({
    currentPage: 'admin-results',
    votes: [
      { category: 'best-speaker', participantId: 'member:demo-speaker-1' },
      { category: 'best-speaker', participantId: 'member:demo-speaker-2' },
      { category: 'best-table-topics', participantId: 'guest:demo-guest-1' },
    ],
  });
  await loadAdminView(harness);
  assert.match(harness.content.innerHTML, /Tie: Sample Speaker One, Sample Speaker Two/);
  assert.match(harness.content.innerHTML, /Winner: Sample Guest/);
  assert.match(harness.content.innerHTML, /No votes yet/);
});
