const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createHarness({
  authorizationStatus = 'authorized',
  authUid = 'admin-1',
  currentUid = authUid,
  readError = null,
  writeError = null,
} = {}) {
  const documents = new Map();
  const paths = [];
  const logs = [];
  let nextId = 0;
  const collection = (documentPath) => ({
    async get() {
      if (readError) throw readError;
      const docs = [...documents.entries()]
        .filter(([key]) => key.startsWith(`${documentPath}/`))
        .map(([key, data]) => ({
          id: key.slice(documentPath.length + 1),
          data: () => data,
        }));
      return { docs };
    },
    async add(data) {
      if (writeError) throw writeError;
      nextId += 1;
      const id = `generated-${nextId}`;
      documents.set(`${documentPath}/${id}`, data);
      return { id };
    },
    doc(id) {
      return {
        async update(data) {
          if (writeError) throw writeError;
          const key = `${documentPath}/${id}`;
          if (!documents.has(key)) {
            const error = new Error('not found');
            error.code = 'not-found';
            throw error;
          }
          documents.set(key, { ...documents.get(key), ...data });
        },
      };
    },
  });
  const firestore = {
    collection(name) {
      paths.push(name);
      return {
        doc(id) {
          paths.push(id);
          return {
            collection(name2) {
              paths.push(name2);
              return collection(`clubs/${id}/${name2}`);
            },
          };
        },
      };
    },
  };
  const firebaseServices = {
    clubId: 'doral',
    status: { firestore: true },
    firestore,
    auth: { currentUser: { uid: currentUid } },
  };
  const firebase = {
    firestore: { FieldValue: { serverTimestamp: () => ({ serverTimestamp: true }) } },
  };
  const adminAuth = { status: authorizationStatus, user: { uid: authUid } };
  const context = vm.createContext({
    window: { firebaseServices, firebase, adminAuth },
    console: { error: (...args) => logs.push(args) },
  });
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '../public/memberService.js'), 'utf8'),
    context
  );

  return {
    service: vm.runInContext('memberService', context),
    documents,
    paths,
    logs,
  };
}

test('member directory operations use the configured club and Firestore-generated IDs', async () => {
  const harness = createHarness();
  const member = await harness.service.addMember({
    name: '  Test Member  ',
    email: '  test@example.invalid ',
    active: true,
  });

  assert.deepEqual(JSON.parse(JSON.stringify(member)), {
    id: 'generated-1',
    name: 'Test Member',
    email: 'test@example.invalid',
    active: true,
  });
  assert.deepEqual(harness.paths.slice(0, 3), ['clubs', 'doral', 'members']);
  const stored = harness.documents.get('clubs/doral/members/generated-1');
  assert.deepEqual(JSON.parse(JSON.stringify(stored)), {
    name: 'Test Member',
    email: 'test@example.invalid',
    active: true,
    createdAt: { serverTimestamp: true },
    updatedAt: { serverTimestamp: true },
  });

  const listed = await harness.service.listMembers();
  assert.equal(listed[0].email, 'test@example.invalid');
});

test('member updates preserve IDs, allow deactivation, and detect duplicate email case-insensitively', async () => {
  const harness = createHarness();
  const created = await harness.service.addMember({
    name: 'Test Member',
    email: 'test@example.invalid',
    active: true,
  });
  const originalCreatedAt = harness.documents.get(`clubs/doral/members/${created.id}`).createdAt;

  const updated = await harness.service.updateMember(created.id, {
    name: 'Updated Member',
    email: 'test@example.invalid',
    active: false,
  });

  assert.equal(updated.id, created.id);
  assert.equal(updated.active, false);
  assert.equal(
    harness.documents.get(`clubs/doral/members/${created.id}`).createdAt,
    originalCreatedAt
  );
  await assert.rejects(
    harness.service.addMember({
      name: 'Another Member',
      email: 'TEST@example.invalid',
      active: true,
    }),
    /already exists/
  );
});

test('member validation rejects empty, malformed, oversized, and non-boolean fields', async () => {
  const service = createHarness().service;
  const valid = { name: 'Test Member', email: 'test@example.invalid', active: true };
  const invalidRecords = [
    { ...valid, name: '   ' },
    { ...valid, name: 'x'.repeat(121) },
    { ...valid, email: '' },
    { ...valid, email: 'not-an-email' },
    { ...valid, active: 'true' },
  ];

  for (const record of invalidRecords) {
    await assert.rejects(service.addMember(record));
  }
});

test('member operations require the current authorized Firebase user', async () => {
  const unauthenticated = createHarness({ authorizationStatus: 'signed-out' });
  await assert.rejects(unauthenticated.service.listMembers(), /session is no longer active/);
  assert.deepEqual(unauthenticated.paths, []);

  const mismatchedSession = createHarness({ authUid: 'admin-1', currentUid: 'other-user' });
  await assert.rejects(
    mismatchedSession.service.addMember({
      name: 'Test Member',
      email: 'test@example.invalid',
      active: true,
    }),
    /session is no longer active/
  );
  assert.deepEqual(mismatchedSession.paths, []);
});

test('Firestore failures become clear user-facing errors without raw backend details', async () => {
  const harness = createHarness({
    readError: Object.assign(new Error('private firestore stack'), { code: 'permission-denied' }),
  });

  await assert.rejects(
    harness.service.listMembers(),
    (error) => {
      assert.match(error.message, /not authorized/);
      assert.doesNotMatch(error.message, /private firestore stack/);
      return true;
    }
  );
  assert.equal(harness.logs.length, 1);
});

test('Firestore create and update failures are reported instead of falling back to memory', async () => {
  const harness = createHarness({
    writeError: Object.assign(new Error('private firestore stack'), { code: 'unavailable' }),
  });
  const input = {
    name: 'Test Member',
    email: 'test@example.invalid',
    active: true,
  };
  harness.documents.set('clubs/doral/members/existing-member', {
    ...input,
    email: 'existing@example.invalid',
    createdAt: { timestamp: 1 },
    updatedAt: { timestamp: 1 },
  });

  await assert.rejects(harness.service.addMember(input), /Could not connect to Firestore/);
  await assert.rejects(
    harness.service.updateMember('existing-member', {
      ...input,
      email: 'updated@example.invalid',
      active: false,
    }),
    /Could not connect to Firestore/
  );
  assert.equal(harness.documents.has('clubs/doral/members/generated-1'), false);
  assert.equal(harness.logs.length, 2);
});
