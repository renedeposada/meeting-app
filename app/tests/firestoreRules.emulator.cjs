const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} = require('@firebase/rules-unit-testing');
const {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
} = require('firebase/firestore');

const projectId = 'demo-meeting-companion-rules';
let testEnvironment;

test.before(async () => {
  testEnvironment = await initializeTestEnvironment({
    projectId,
    firestore: {
      rules: fs.readFileSync(path.join(__dirname, '../../firestore.rules'), 'utf8'),
    },
  });
});

test.beforeEach(async () => {
  await testEnvironment.clearFirestore();
  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    const firestore = context.firestore();
    await setDoc(doc(firestore, 'clubs/doral/admins/active-admin'), {
      active: true,
      role: 'admin',
    });
    await setDoc(doc(firestore, 'clubs/doral/admins/inactive-admin'), {
      active: false,
      role: 'admin',
    });
    await setDoc(doc(firestore, 'clubs/doral/admins/member-role'), {
      active: true,
      role: 'member',
    });
  });
});

test.after(async () => {
  await testEnvironment?.cleanup();
});

function validMember(overrides = {}) {
  return {
    name: 'Test Member',
    email: 'member@example.invalid',
    active: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

test('active club Admin can list, get, create, update, deactivate, and reactivate members', async () => {
  const firestore = testEnvironment.authenticatedContext('active-admin').firestore();
  const members = collection(firestore, 'clubs/doral/members');
  const memberReference = doc(firestore, 'clubs/doral/members/member-one');

  await assertSucceeds(setDoc(memberReference, validMember()));
  const snapshot = await assertSucceeds(getDoc(memberReference));
  assert.equal(snapshot.data().name, 'Test Member');
  await assertSucceeds(getDocs(members));

  await assertSucceeds(updateDoc(memberReference, {
    name: 'Updated Member',
    active: false,
    updatedAt: serverTimestamp(),
  }));
  assert.equal((await getDoc(memberReference)).data().active, false);

  await assertSucceeds(updateDoc(memberReference, {
    active: true,
    updatedAt: serverTimestamp(),
  }));
  assert.equal((await getDoc(memberReference)).data().active, true);
});

test('unauthenticated and unauthorized users cannot read or write members', async () => {
  const unauthenticated = testEnvironment.unauthenticatedContext().firestore();
  const inactiveAdmin = testEnvironment.authenticatedContext('inactive-admin').firestore();
  const nonAdmin = testEnvironment.authenticatedContext('member-role').firestore();

  for (const firestore of [unauthenticated, inactiveAdmin, nonAdmin]) {
    await assertFails(getDocs(collection(firestore, 'clubs/doral/members')));
    await assertFails(setDoc(
      doc(firestore, 'clubs/doral/members/blocked'),
      validMember()
    ));
  }
});

test('club Admin authorization does not grant access to another club', async () => {
  const firestore = testEnvironment.authenticatedContext('active-admin').firestore();

  await assertFails(getDocs(collection(firestore, 'clubs/another-club/members')));
  await assertFails(setDoc(
    doc(firestore, 'clubs/another-club/members/blocked'),
    validMember()
  ));
});

test('rules reject invalid fields, types, timestamps, and member deletion', async () => {
  const firestore = testEnvironment.authenticatedContext('active-admin').firestore();
  const reference = doc(firestore, 'clubs/doral/members/member-one');
  const invalidRecords = [
    validMember({ unexpected: 'field' }),
    validMember({ name: '   ' }),
    validMember({ email: 'not-an-email' }),
    validMember({ active: 'true' }),
    validMember({ createdAt: 'not-a-timestamp' }),
  ];

  for (const member of invalidRecords) {
    await assertFails(setDoc(reference, member));
  }

  await assertSucceeds(setDoc(reference, validMember()));
  await assertFails(deleteDoc(reference));
});

test('only the corresponding authenticated active Admin can read its Admin document', async () => {
  const activeAdminDb = testEnvironment.authenticatedContext('active-admin').firestore();
  const otherUserDb = testEnvironment.authenticatedContext('different-user').firestore();
  const unauthenticatedDb = testEnvironment.unauthenticatedContext().firestore();
  const inactiveAdminDb = testEnvironment.authenticatedContext('inactive-admin').firestore();
  const invalidRoleDb = testEnvironment.authenticatedContext('member-role').firestore();

  await assertSucceeds(getDoc(doc(activeAdminDb, 'clubs/doral/admins/active-admin')));
  await assertFails(getDoc(doc(otherUserDb, 'clubs/doral/admins/active-admin')));
  await assertFails(getDoc(doc(unauthenticatedDb, 'clubs/doral/admins/active-admin')));
  await assertFails(getDoc(doc(inactiveAdminDb, 'clubs/doral/admins/inactive-admin')));
  await assertFails(getDoc(doc(invalidRoleDb, 'clubs/doral/admins/member-role')));
  await assertFails(getDoc(doc(activeAdminDb, 'clubs/doral/admins/missing-admin')));
  await assertFails(getDocs(collection(activeAdminDb, 'clubs/doral/admins')));
});

test('clients cannot create, update, or delete Admin documents', async () => {
  const firestore = testEnvironment.authenticatedContext('active-admin').firestore();

  await assertFails(setDoc(doc(firestore, 'clubs/doral/admins/new-admin'), {
    active: true,
    role: 'admin',
  }));
  await assertFails(updateDoc(doc(firestore, 'clubs/doral/admins/active-admin'), {
    active: false,
  }));
  await assertFails(deleteDoc(doc(firestore, 'clubs/doral/admins/active-admin')));
});

test('inactive and invalid-role Admin documents do not authorize member access', async () => {
  const inactiveAdminDb = testEnvironment.authenticatedContext('inactive-admin').firestore();
  const invalidRoleDb = testEnvironment.authenticatedContext('member-role').firestore();

  for (const firestore of [inactiveAdminDb, invalidRoleDb]) {
    await assertFails(getDocs(collection(firestore, 'clubs/doral/members')));
    await assertFails(setDoc(
      doc(firestore, 'clubs/doral/members/blocked'),
      validMember()
    ));
  }
});

test('unrelated Firestore paths remain denied', async () => {
  const firestore = testEnvironment.authenticatedContext('active-admin').firestore();

  await assertFails(getDoc(doc(firestore, 'clubs/doral/feedback/feedback-one')));
  await assertFails(setDoc(doc(firestore, 'clubs/doral/votes/vote-one'), {
    candidateId: 'candidate-one',
  }));
});
