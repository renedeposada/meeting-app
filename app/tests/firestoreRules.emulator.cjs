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

test('Admin document authorization behavior remains self-read-only', async () => {
  const ownAdminDb = testEnvironment.authenticatedContext('active-admin').firestore();
  const otherAdminDb = testEnvironment.authenticatedContext('different-user').firestore();

  await assertSucceeds(getDoc(doc(ownAdminDb, 'clubs/doral/admins/active-admin')));
  await assertFails(getDoc(doc(otherAdminDb, 'clubs/doral/admins/active-admin')));
  await assertFails(getDocs(collection(ownAdminDb, 'clubs/doral/admins')));
});
