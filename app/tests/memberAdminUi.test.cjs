const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createUiHarness({
  currentPage = 'admin-members',
  members = [],
  listError = null,
  addError = null,
} = {}) {
  const content = {
    innerHTML: '',
    listeners: {},
    addEventListener(type, listener) {
      this.listeners[type] = listener;
    },
  };
  const memberMessage = {
    textContent: '',
    className: '',
    role: '',
    setAttribute(name, value) {
      if (name === 'role') this.role = value;
    },
  };
  const signOutButton = { addEventListener() {} };
  const authListeners = [];
  const routerListeners = [];
  const serviceCalls = [];
  const adminAuth = {
    status: 'authorized',
    signOutError: '',
    user: { uid: 'admin-1' },
    subscribe(listener) { authListeners.push(listener); },
    async signOut() {},
  };
  const memberService = {
    async listMembers() {
      serviceCalls.push(['list']);
      if (listError) throw listError;
      return members;
    },
    async addMember(member) {
      serviceCalls.push(['add', member]);
      if (addError) throw addError;
      return { id: 'generated-1', ...member };
    },
    async updateMember(id, member) {
      serviceCalls.push(['update', id, member]);
      if (addError) throw addError;
      return { id, ...member };
    },
  };
  const context = vm.createContext({
    structuredClone,
    document: {
      getElementById(id) {
        return id === 'adminContent' ? content : id === 'memberMessage' ? memberMessage : null;
      },
      querySelector(selector) {
        return selector === '[data-action="sign-out"]' ? signOutButton : null;
      },
    },
    router: {
      currentPage,
      pageParams: {},
      subscribe(listener) { routerListeners.push(listener); },
    },
    adminAuth,
    memberService,
    confirm: () => true,
    FormData: class {
      constructor(form) { this.values = form.values; }
      get(name) { return this.values[name] ?? null; }
      has(name) { return Object.hasOwn(this.values, name); }
      getAll(name) { return this.has(name) ? [this.values[name]] : []; }
    },
    window: { location: { hash: '' } },
  });

  for (const file of ['data.js', 'state.js', 'pages/adminDashboardPage.js', 'pages/attendeePage.js']) {
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, '../public', file), 'utf8'),
      context
    );
  }

  return {
    context, content, memberMessage, adminAuth, authListeners, routerListeners, serviceCalls,
  };
}

async function loadMembers(harness) {
  harness.context.attachAdminEventListeners();
  await new Promise((resolve) => setImmediate(resolve));
}

test('Admin member view loads the Firestore directory and shows the empty state', async () => {
  const harness = createUiHarness();
  await loadMembers(harness);

  assert.match(harness.content.innerHTML, /No members have been added yet\./);
  assert.deepEqual(harness.serviceCalls, [['list']]);
});

test('member loading failures show an error and offer retry', async () => {
  const harness = createUiHarness({
    listError: new Error('Could not connect to Firestore. Check your connection and try again.'),
  });
  await loadMembers(harness);

  assert.match(harness.content.innerHTML, /Could not connect to Firestore/);
  assert.match(harness.content.innerHTML, /data-action="retry-members"/);
});

test('meeting setup uses member names without placing emails in meeting or attendee state', async () => {
  const harness = createUiHarness({
    currentPage: 'admin-meeting-setup',
    members: [{
      id: 'generated-1',
      name: 'Sample Member',
      email: 'private@example.invalid',
      active: true,
    }],
  });
  await loadMembers(harness);

  assert.match(harness.content.innerHTML, /Sample Member/);
  assert.doesNotMatch(harness.content.innerHTML, /private@example\.invalid/);
  assert.doesNotMatch(
    vm.runInContext('JSON.stringify(state)', harness.context),
    /private@example\.invalid/
  );
  vm.runInContext("state.meeting.status = 'active'", harness.context);
  assert.doesNotMatch(
    harness.context.renderAttendeePage(),
    /private@example\.invalid/
  );
});

test('failed member saves keep the form values and show an actionable error', async () => {
  const harness = createUiHarness({ addError: new Error('You are not authorized to access this club member directory.') });
  await loadMembers(harness);

  const addButton = { dataset: { action: 'add-member' } };
  harness.content.listeners.click({
    target: { closest: () => addButton },
  });

  const saveButton = {
    disabled: false,
    textContent: 'Save member',
  };
  const form = {
    id: 'memberForm',
    dataset: { id: '' },
    values: { name: 'Preserved Name', email: 'test@example.invalid', active: 'on' },
    querySelector: () => saveButton,
  };
  const formMarkup = harness.content.innerHTML;
  await harness.content.listeners.submit({
    target: form,
    preventDefault() {},
  });

  assert.equal(harness.content.innerHTML, formMarkup);
  assert.equal(form.values.name, 'Preserved Name');
  assert.equal(form.values.email, 'test@example.invalid');
  assert.equal(harness.memberMessage.textContent, 'You are not authorized to access this club member directory.');
  assert.equal(harness.memberMessage.role, 'alert');
  assert.equal(saveButton.disabled, false);
});

test('directory data is cleared when Admin authorization is lost', async () => {
  const harness = createUiHarness({
    members: [{
      id: 'member-1',
      name: 'Sample Member',
      email: 'private@example.invalid',
      active: true,
    }],
  });
  await loadMembers(harness);

  harness.adminAuth.status = 'signed-out';
  harness.authListeners.forEach((listener) => listener());
  const rendered = vm.runInContext('renderMembersSection()', harness.context);

  assert.doesNotMatch(rendered, /private@example\.invalid/);
});

test('directory data is cleared when navigating away from member-dependent Admin views', async () => {
  const harness = createUiHarness({
    members: [{
      id: 'member-1',
      name: 'Sample Member',
      email: 'private@example.invalid',
      active: true,
    }],
  });
  await loadMembers(harness);

  vm.runInContext("router.currentPage = 'home'", harness.context);
  harness.routerListeners.forEach((listener) => listener());
  const rendered = vm.runInContext('renderMembersSection()', harness.context);

  assert.doesNotMatch(rendered, /private@example\.invalid/);
});
