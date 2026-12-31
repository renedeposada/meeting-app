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
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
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

function publicParticipant(referenceId, participantId, displayName, isGuest = false) {
  return {
    referenceId,
    data: {
      participantId,
      displayName,
      isGuest,
      meetingRevision: 1,
    },
  };
}

function publicMeeting(overrides = {}) {
  return {
    status: 'ready',
    preparedSpeakers: ['participant_prepared_speaker_member_test-speaker'],
    toastmaster: null,
    topicsmaster: null,
    generalEvaluator: null,
    evaluators: ['participant_evaluator_member_test-evaluator'],
    tableTopicsParticipants: ['participant_table_topics_speaker_guest_test-guest'],
    revision: 1,
    meetingGeneration: 1,
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function defaultPublicParticipants() {
  return [
    publicParticipant(
      'participant_prepared_speaker_member_test-speaker',
      'member:test-speaker',
      'Test Speaker'
    ),
    publicParticipant(
      'participant_evaluator_member_test-evaluator',
      'member:test-evaluator',
      'Test Evaluator'
    ),
    publicParticipant(
      'participant_table_topics_speaker_guest_test-guest',
      'guest:test-guest',
      'Test Guest',
      true
    ),
  ];
}

async function setPublicMeeting(firestore, meeting = publicMeeting(), participants = defaultPublicParticipants()) {
  const batch = writeBatch(firestore);
  batch.set(doc(firestore, 'clubs/doral/publicMeeting/current'), meeting);
  participants.forEach(({ referenceId, data }) => {
    batch.set(
      doc(firestore, `clubs/doral/publicMeeting/current/participants/${referenceId}`),
      data
    );
  });
  return batch.commit();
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

test('public attendees and Admin clients cannot read or write private feedback', async () => {
  const unauthenticated = testEnvironment.unauthenticatedContext().firestore();
  const admin = testEnvironment.authenticatedContext('active-admin').firestore();
  const feedback = {
    clubId: 'doral',
    meetingGeneration: 1,
    recipientId: 'participant_prepared_speaker_member_test-speaker',
    positive: 'Clear',
    improvement: 'Slow down',
    senderName: null,
    createdAt: serverTimestamp(),
    deliveryStatus: 'pending',
  };
  for (const firestore of [unauthenticated, admin]) {
    await assertFails(getDoc(doc(firestore, 'clubs/doral/feedback/feedback-test')));
    await assertFails(getDocs(collection(firestore, 'clubs/doral/feedback')));
    await assertFails(setDoc(
      doc(firestore, 'clubs/doral/feedback/feedback-test'),
      feedback
    ));
  }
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

test('public attendees can read only the current public meeting, never private members', async () => {
  const publicDb = testEnvironment.unauthenticatedContext().firestore();
  const meetingReference = doc(publicDb, 'clubs/doral/publicMeeting/current');
  const privateMemberReference = doc(publicDb, 'clubs/doral/members/private-member');

  await assertSucceeds(getDoc(meetingReference));
  await assertFails(getDocs(collection(publicDb, 'clubs/doral/publicMeeting')));
  await assertFails(getDoc(doc(publicDb, 'clubs/doral/publicMeeting/other')));
  await assertFails(getDoc(doc(
    publicDb,
    'clubs/doral/publicMeeting/current/participants/participant_prepared_speaker_member_unlisted'
  )));
  await assertFails(getDoc(privateMemberReference));
  await assertFails(getDocs(collection(publicDb, 'clubs/doral/members')));

  const adminDb = testEnvironment.authenticatedContext('active-admin').firestore();
  await assertSucceeds(setPublicMeeting(adminDb));
  const snapshot = await assertSucceeds(getDoc(meetingReference));
  assert.equal(typeof snapshot.data().preparedSpeakers[0], 'string');
  assert.doesNotMatch(JSON.stringify(snapshot.data()), /Test Speaker|email/i);
  const participantReference = doc(
    publicDb,
    `clubs/doral/publicMeeting/current/participants/${snapshot.data().preparedSpeakers[0]}`
  );
  const participantSnapshot = await assertSucceeds(getDoc(participantReference));
  assert.equal(participantSnapshot.data().displayName, 'Test Speaker');
  assert.equal('meetingRole' in participantSnapshot.data(), false);
  await assertFails(getDocs(collection(publicDb, 'clubs/doral/publicMeeting/current/participants')));
  await assertFails(setDoc(doc(
    publicDb,
    'clubs/doral/publicMeeting/current/participants/participant_prepared_speaker_member_unlisted'
  ), {
    participantId: 'member:unlisted',
    displayName: 'Unlisted',
    isGuest: false,
    meetingRevision: 1,
  }));
  await assertFails(updateDoc(participantReference, {
    displayName: 'Attendee Change',
  }));
  await assertFails(deleteDoc(participantReference));
  assert.deepEqual(Object.keys(snapshot.data()).sort(), [
    'evaluators',
    'generalEvaluator',
    'meetingGeneration',
    'preparedSpeakers',
    'revision',
    'status',
    'tableTopicsParticipants',
    'toastmaster',
    'topicsmaster',
    'updatedAt',
  ]);
});

test('authorized Admin can update status and reset the current meeting', async () => {
  const firestore = testEnvironment.authenticatedContext('active-admin').firestore();
  const reference = doc(firestore, 'clubs/doral/publicMeeting/current');
  const memberReference = doc(firestore, 'clubs/doral/members/keep-member');
  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'clubs/doral/members/keep-member'), {
      name: 'Keep Member',
      email: 'keep@example.invalid',
      active: true,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
  });

  await assertSucceeds(setPublicMeeting(firestore));
  const firstParticipant = defaultPublicParticipants()[0];
  const activeUpdate = writeBatch(firestore);
  activeUpdate.update(reference, {
    status: 'active',
    revision: 2,
    meetingGeneration: 1,
    updatedAt: serverTimestamp(),
  });
  defaultPublicParticipants().forEach(({ referenceId, data }) => {
    activeUpdate.update(
      doc(firestore, `clubs/doral/publicMeeting/current/participants/${referenceId}`),
      {
        ...data,
        ...(referenceId === firstParticipant.referenceId
          ? { displayName: 'Updated Test Speaker' }
          : {}),
        meetingRevision: 2,
      }
    );
  });
  await assertSucceeds(activeUpdate.commit());
  assert.equal((await getDoc(reference)).data().status, 'active');
  assert.equal((await getDoc(doc(
    firestore,
    `clubs/doral/publicMeeting/current/participants/${firstParticipant.referenceId}`
  ))).data().displayName, 'Updated Test Speaker');
  const attendeeDb = testEnvironment.unauthenticatedContext().firestore();
  for (const { referenceId } of defaultPublicParticipants()) {
    const snapshot = await assertSucceeds(getDoc(doc(
      attendeeDb,
      `clubs/doral/publicMeeting/current/participants/${referenceId}`
    )));
    assert.equal(snapshot.data().meetingRevision, 2);
  }

  const reset = publicMeeting({
    preparedSpeakers: [],
    toastmaster: null,
    topicsmaster: null,
    generalEvaluator: null,
    evaluators: [],
    tableTopicsParticipants: [],
    revision: 3,
    meetingGeneration: 2,
    meetingGeneration: 2,
  });
  const batch = writeBatch(firestore);
  batch.update(reference, {
    ...reset,
    updatedAt: serverTimestamp(),
  });
  defaultPublicParticipants().forEach(({ referenceId }) => {
    batch.delete(doc(
      firestore,
      `clubs/doral/publicMeeting/current/participants/${referenceId}`
    ));
  });
  await assertSucceeds(batch.commit());
  const resetSnapshot = (await getDoc(reference)).data();
  assert.equal(resetSnapshot.status, 'ready');
  assert.deepEqual(resetSnapshot.preparedSpeakers, []);
  assert.deepEqual(resetSnapshot.evaluators, []);
  assert.deepEqual(resetSnapshot.tableTopicsParticipants, []);
  assert.equal((await assertSucceeds(getDoc(memberReference))).exists(), true);
  assert.equal((await assertSucceeds(getDoc(doc(
    firestore,
    'clubs/doral/admins/active-admin'
  )))).exists(), true);
  await assertFails(getDoc(doc(
    attendeeDb,
    `clubs/doral/publicMeeting/current/participants/${firstParticipant.referenceId}`
  )));
});

test('meeting rules accept maximum participant counts through update and reset', async () => {
  const firestore = testEnvironment.authenticatedContext('active-admin').firestore();
  const reference = doc(firestore, 'clubs/doral/publicMeeting/current');
  const participantDocuments = [
    ...Array.from({ length: 3 }, (_, index) => publicParticipant(
      `participant_prepared_speaker_member_speaker-${index}`,
      `member:speaker-${index}`,
      `Speaker ${index}`
    )),
    publicParticipant(
      'participant_toastmaster_member_toastmaster',
      'member:toastmaster',
      'Toastmaster'
    ),
    publicParticipant(
      'participant_topicsmaster_member_topicsmaster',
      'member:topicsmaster',
      'Topicsmaster'
    ),
    publicParticipant(
      'participant_general_evaluator_member_general-evaluator',
      'member:general-evaluator',
      'General Evaluator'
    ),
    ...Array.from({ length: 3 }, (_, index) => publicParticipant(
      `participant_evaluator_member_evaluator-${index}`,
      `member:evaluator-${index}`,
      `Evaluator ${index}`
    )),
    ...Array.from({ length: 10 }, (_, index) => publicParticipant(
      `participant_table_topics_speaker_member_topics-${index}`,
      `member:topics-${index}`,
      `Table Topics ${index}`
    )),
  ];
  const evaluators = Array.from({ length: 3 }, (_, index) => (
    `participant_evaluator_member_evaluator-${index}`
  ));
  const tableTopicsReferences = Array.from({ length: 10 }, (_, index) => (
    `participant_table_topics_speaker_member_topics-${index}`
  ));
  const maximumMeeting = publicMeeting({
    preparedSpeakers: Array.from({ length: 3 }, (_, index) => (
      `participant_prepared_speaker_member_speaker-${index}`
    )),
    toastmaster: 'participant_toastmaster_member_toastmaster',
    topicsmaster: 'participant_topicsmaster_member_topicsmaster',
    generalEvaluator: 'participant_general_evaluator_member_general-evaluator',
    evaluators,
    tableTopicsParticipants: tableTopicsReferences,
  });

  await assertSucceeds(runTransaction(firestore, async (transaction) => {
    const snapshot = await transaction.get(reference);
    assert.equal(snapshot.exists(), false);
    transaction.set(reference, maximumMeeting);
    participantDocuments.forEach(({ referenceId, data }) => {
      transaction.set(
        doc(firestore, `clubs/doral/publicMeeting/current/participants/${referenceId}`),
        data
      );
    });
  }));
  await assertSucceeds(runTransaction(firestore, async (transaction) => {
    const snapshot = await transaction.get(reference);
    transaction.update(reference, {
      status: 'active',
      revision: 2,
      updatedAt: serverTimestamp(),
    });
    participantDocuments.forEach(({ referenceId, data }) => {
      transaction.update(
        doc(firestore, `clubs/doral/publicMeeting/current/participants/${referenceId}`),
        { ...data, meetingRevision: 2 }
      );
    });
    assert.equal(snapshot.data().revision, 1);
  }));
  const attendeeDb = testEnvironment.unauthenticatedContext().firestore();
  const publicSpeaker = await assertSucceeds(getDoc(doc(
    attendeeDb,
    `clubs/doral/publicMeeting/current/participants/${participantDocuments[0].referenceId}`
  )));
  assert.equal(publicSpeaker.data().meetingRevision, 2);

  // Finish, then save the largest possible tie in every award.
  for (const [revision, changes] of [
    [3, { status: 'finished', votingClosed: true, bestSpeaker: null, bestEvaluator: null, bestTableTopics: null }],
    [4, {
      bestSpeaker: maximumMeeting.preparedSpeakers,
      bestEvaluator: evaluators,
      bestTableTopics: tableTopicsReferences,
    }],
  ]) {
    await assertSucceeds(runTransaction(firestore, async (transaction) => {
      await transaction.get(reference);
      transaction.update(reference, { ...changes, revision, updatedAt: serverTimestamp() });
      participantDocuments.forEach(({ referenceId, data }) => {
        transaction.set(
          doc(firestore, `clubs/doral/publicMeeting/current/participants/${referenceId}`),
          { ...data, meetingRevision: revision }
        );
      });
    }));
  }
  assert.equal((await assertSucceeds(getDoc(doc(
    attendeeDb, 'clubs/doral/publicMeeting/current'
  )))).data().bestEvaluator.length, 3);

  await assertSucceeds(runTransaction(firestore, async (transaction) => {
    const snapshot = await transaction.get(reference);
    transaction.update(reference, {
      ...publicMeeting({
        preparedSpeakers: [],
        toastmaster: null,
        topicsmaster: null,
        generalEvaluator: null,
        evaluators: [],
        tableTopicsParticipants: [],
        bestSpeaker: null,
        bestEvaluator: null,
        bestTableTopics: null,
        votingClosed: false,
        revision: 5,
        meetingGeneration: 2,
      }),
      updatedAt: serverTimestamp(),
    });
    participantDocuments.forEach(({ referenceId }) => {
      transaction.delete(
        doc(firestore, `clubs/doral/publicMeeting/current/participants/${referenceId}`)
      );
    });
    assert.equal(snapshot.data().revision, 4);
  }));
  await assertFails(getDoc(doc(
    attendeeDb,
    `clubs/doral/publicMeeting/current/participants/${participantDocuments[0].referenceId}`
  )));
});

test('public reads reject participant records whose revision is stale', async () => {
  const firestore = testEnvironment.authenticatedContext('active-admin').firestore();
  const reference = doc(firestore, 'clubs/doral/publicMeeting/current');
  const { referenceId } = defaultPublicParticipants()[0];

  await assertSucceeds(setPublicMeeting(firestore));
  await assertSucceeds(updateDoc(reference, {
    status: 'active',
    revision: 2,
    updatedAt: serverTimestamp(),
  }));
  await assertFails(getDoc(doc(
    testEnvironment.unauthenticatedContext().firestore(),
    `clubs/doral/publicMeeting/current/participants/${referenceId}`
  )));
});

test('only an active Admin in the matching club can write the current meeting', async () => {
  const unauthenticated = testEnvironment.unauthenticatedContext().firestore();
  const inactiveAdmin = testEnvironment.authenticatedContext('inactive-admin').firestore();
  const invalidRoleAdmin = testEnvironment.authenticatedContext('member-role').firestore();
  const otherClubAdmin = testEnvironment.authenticatedContext('active-admin').firestore();

  for (const firestore of [unauthenticated, inactiveAdmin, invalidRoleAdmin]) {
    await assertFails(setDoc(
      doc(firestore, 'clubs/doral/publicMeeting/current'),
      publicMeeting()
    ));
  }
  await assertFails(setDoc(
    doc(otherClubAdmin, 'clubs/another-club/publicMeeting/current'),
    publicMeeting()
  ));
});

test('meeting role references cannot be created with a participant assigned to another role', async () => {
  const firestore = testEnvironment.authenticatedContext('active-admin').firestore();
  const evaluatorReference = 'participant_evaluator_member_test-evaluator';
  const mismatchedMeeting = publicMeeting({
    preparedSpeakers: [evaluatorReference],
    evaluators: [],
  });

  await assertFails(setPublicMeeting(firestore, mismatchedMeeting));
  assert.equal((await getDoc(doc(firestore, 'clubs/doral/publicMeeting/current'))).exists(), false);
  assert.equal((await getDoc(doc(
    firestore,
    `clubs/doral/publicMeeting/current/participants/${evaluatorReference}`
  ))).exists(), false);
});

test('older participant records with meetingRole stay readable until rewritten', async () => {
  const [speaker, ...others] = defaultPublicParticipants();
  const speakerPath = `clubs/doral/publicMeeting/current/participants/${speaker.referenceId}`;
  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    await setPublicMeeting(context.firestore(), publicMeeting(), [
      { ...speaker, data: { ...speaker.data, meetingRole: 'Prepared Speaker' } },
      ...others,
    ]);
  });

  const publicDb = testEnvironment.unauthenticatedContext().firestore();
  await assertSucceeds(getDoc(doc(publicDb, speakerPath)));

  const adminDb = testEnvironment.authenticatedContext('active-admin').firestore();
  await assertSucceeds(setPublicMeeting(
    adminDb,
    publicMeeting({ status: 'active', revision: 2 }),
    defaultPublicParticipants().map(({ referenceId, data }) => ({
      referenceId,
      data: { ...data, meetingRevision: 2 },
    }))
  ));
  const rewritten = await assertSucceeds(getDoc(doc(publicDb, speakerPath)));
  assert.equal('meetingRole' in rewritten.data(), false);
});

test('winner slots open only after voting closes and cannot be changed', async () => {
  const firestore = testEnvironment.authenticatedContext('active-admin').firestore();
  const reference = doc(firestore, 'clubs/doral/publicMeeting/current');
  const speaker = 'participant_prepared_speaker_member_test-speaker';
  const update = (revision, changes) => updateDoc(reference, {
    ...changes, revision, updatedAt: serverTimestamp(),
  });

  await assertFails(setPublicMeeting(firestore, publicMeeting({ bestSpeaker: [speaker] })));
  await assertSucceeds(setPublicMeeting(firestore, publicMeeting({
    status: 'active', bestSpeaker: null, bestEvaluator: null, bestTableTopics: null,
  })));
  await assertFails(update(2, { bestSpeaker: [speaker] }));
  await assertFails(update(2, { bestSpeaker: [] }));
  await assertFails(update(2, { status: 'finished', bestSpeaker: [speaker] }));
  await assertFails(update(2, { votingClosed: 'yes' }));
  await assertFails(update(2, { status: 'ready', votingClosed: true }));
  await assertSucceeds(update(2, { votingClosed: true }));
  await assertFails(update(3, { votingClosed: false }));

  await assertFails(update(3, { bestSpeaker: ['participant_evaluator_member_test-evaluator'] }));
  await assertFails(update(3, { bestSpeaker: speaker }));
  await assertFails(update(3, { bestSpeaker: [speaker, speaker] }));
  await assertSucceeds(update(3, {
    bestSpeaker: [speaker],
    bestEvaluator: [],
    bestTableTopics: ['participant_table_topics_speaker_guest_test-guest'],
  }));
  await assertFails(update(4, { bestSpeaker: [] }));
  await assertFails(update(4, { bestSpeaker: null }));
  await assertFails(update(4, { votingClosed: false }));
  await assertSucceeds(update(4, { status: 'finished' }));
  await assertFails(update(5, { bestSpeaker: [] }));
});

test('only the club Admin reads votes and no browser writes them', async () => {
  const votePath = 'clubs/doral/votes/vote_test';
  const vote = { meetingGeneration: 1, category: 'best-speaker', participantId: 'member:test-speaker' };
  await testEnvironment.withSecurityRulesDisabled((context) => (
    setDoc(doc(context.firestore(), votePath), vote)
  ));
  const admin = testEnvironment.authenticatedContext('active-admin').firestore();
  await assertSucceeds(getDocs(collection(admin, 'clubs/doral/votes')));
  await assertFails(getDocs(collection(admin, 'clubs/another-club/votes')));
  await assertFails(setDoc(doc(admin, 'clubs/doral/votes/vote_forged'), vote));
  await assertFails(deleteDoc(doc(admin, votePath)));
  for (const context of [
    testEnvironment.unauthenticatedContext(),
    testEnvironment.authenticatedContext('inactive-admin'),
  ]) {
    await assertFails(getDoc(doc(context.firestore(), votePath)));
    await assertFails(getDocs(collection(context.firestore(), 'clubs/doral/votes')));
    await assertFails(setDoc(doc(context.firestore(), 'clubs/doral/votes/vote_forged'), vote));
  }
});

test('members can hold every role and guests only Table Topics', async () => {
  const firestore = testEnvironment.authenticatedContext('active-admin').firestore();
  const member = (roleKey) => publicParticipant(
    `participant_${roleKey}_member_ana`, 'member:ana', 'Ana'
  );
  const roles = [
    'prepared_speaker', 'toastmaster', 'topicsmaster',
    'general_evaluator', 'evaluator', 'table_topics_speaker',
  ];
  const everyRole = publicMeeting({
    preparedSpeakers: ['participant_prepared_speaker_member_ana'],
    toastmaster: 'participant_toastmaster_member_ana',
    topicsmaster: 'participant_topicsmaster_member_ana',
    generalEvaluator: 'participant_general_evaluator_member_ana',
    evaluators: ['participant_evaluator_member_ana'],
    tableTopicsParticipants: ['participant_table_topics_speaker_member_ana'],
  });
  const guestSpeaker = publicParticipant(
    'participant_prepared_speaker_guest_luis', 'guest:luis', 'Luis', true
  );

  await assertFails(setPublicMeeting(firestore, publicMeeting({
    preparedSpeakers: [guestSpeaker.referenceId],
    evaluators: [],
    tableTopicsParticipants: [],
  }), [guestSpeaker]));
  await assertSucceeds(setPublicMeeting(firestore, everyRole, roles.map(member)));
});

test('an evaluator place can be empty, and older evaluator lists stay readable', async () => {
  const firestore = testEnvironment.authenticatedContext('active-admin').firestore();
  const reference = doc(firestore, 'clubs/doral/publicMeeting/current');
  const attendee = doc(testEnvironment.unauthenticatedContext().firestore(), 'clubs/doral/publicMeeting/current');
  const speakers = ['participant_prepared_speaker_member_one', 'participant_prepared_speaker_member_two'];
  const evaluators = [null, 'participant_evaluator_member_two'];
  await assertSucceeds(setDoc(reference, publicMeeting({ preparedSpeakers: speakers, evaluators })));
  await assertSucceeds(getDoc(attendee));
  const finish = (revision, bestEvaluator) => updateDoc(reference, {
    status: 'finished', votingClosed: true, bestEvaluator, revision, updatedAt: serverTimestamp(),
  });
  await assertFails(finish(2, [null]));
  await assertSucceeds(finish(2, ['participant_evaluator_member_two']));

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'clubs/doral/publicMeeting/current'), publicMeeting({
      evaluators: Array.from({ length: 10 }, (_, index) => `participant_evaluator_member_old-${index}`),
    }));
  });
  await assertSucceeds(getDoc(attendee));
  await assertFails(updateDoc(reference, { status: 'active', revision: 2, updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(reference, {
    status: 'active', evaluators: ['participant_evaluator_member_old-0'], revision: 2, updatedAt: serverTimestamp(),
  }));
});

test('meeting rules reject private fields and invalid public participant references', async () => {
  const firestore = testEnvironment.authenticatedContext('active-admin').firestore();
  const reference = doc(firestore, 'clubs/doral/publicMeeting/current');
  const twoSpeakers = ['participant_prepared_speaker_member_one', 'participant_prepared_speaker_member_two'];
  const invalidDocuments = [
    publicMeeting({ email: 'private@example.invalid' }),
    publicMeeting({ toastmaster: 'invalid_reference' }),
    publicMeeting({ status: 'scheduled' }),
    publicMeeting({ preparedSpeakers: twoSpeakers, evaluators: ['participant_evaluator_member_one', 'invalid_reference'] }),
    publicMeeting({ evaluators: ['participant_evaluator_member_one,participant_evaluator_member_two'] }),
    publicMeeting({ preparedSpeakers: twoSpeakers, evaluators: ['participant_evaluator_member_one', ''] }),
    publicMeeting({ preparedSpeakers: twoSpeakers, evaluators: ['participant_evaluator_member_one', 7] }),
    // One place per speaker: not more, not fewer.
    publicMeeting({ evaluators: ['participant_evaluator_member_one', null] }),
    publicMeeting({ preparedSpeakers: twoSpeakers, evaluators: ['participant_evaluator_member_one'] }),
    publicMeeting({ evaluators: 'participant_evaluator_member_one' }),
    publicMeeting({ revision: 2 }),
    publicMeeting({
      preparedSpeakers: [
        'participant_prepared_speaker_member_one',
        'participant_prepared_speaker_member_two',
        'participant_prepared_speaker_member_three',
        'participant_prepared_speaker_member_four',
      ],
    }),
    publicMeeting({
      evaluators: Array.from({ length: 11 }, (_, index) => (
        `participant_evaluator_member_evaluator-${index}`
      )),
    }),
    publicMeeting({
      tableTopicsParticipants: Array.from({ length: 11 }, (_, index) => (
        `participant_table_topics_speaker_member_topics-${index}`
      )),
    }),
  ];

  for (const meeting of invalidDocuments) {
    await assertFails(setDoc(reference, meeting));
  }

  await assertFails(setDoc(reference, publicMeeting({
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  })));

  const [speaker, ...otherParticipants] = defaultPublicParticipants();
  const invalidParticipantDocuments = [
    { ...speaker.data, email: 'private@example.invalid' },
    { ...speaker.data, phoneNumber: '+15555550123' },
    { ...speaker.data, uid: 'auth-user-id' },
    { ...speaker.data, votes: [] },
    { ...speaker.data, unexpected: 'field' },
    { ...speaker.data, displayName: 'private@example.invalid' },
    { ...speaker.data, participantId: 'member:invalid/id' },
    { ...speaker.data, participantId: 'member:someone-else' },
    { ...speaker.data, participantId: 'guest:test-speaker', isGuest: true },
    { ...speaker.data, meetingRole: 'Prepared Speaker' },
    { ...speaker.data, meetingRevision: 2 },
  ];
  for (const [index, data] of invalidParticipantDocuments.entries()) {
    try {
      await assertFails(setPublicMeeting(
        firestore,
        publicMeeting(),
        [{ ...speaker, data }, ...otherParticipants]
      ));
    } catch (error) {
      error.message += ` (invalid participant case ${index})`;
      throw error;
    }
  }
  await assertFails(setPublicMeeting(
    firestore,
    publicMeeting(),
    [{ ...speaker, referenceId: 'malformed@id' }, ...otherParticipants]
  ));
  assert.equal((await getDoc(reference)).exists(), false);
  for (const { referenceId } of defaultPublicParticipants()) {
    assert.equal((await getDoc(doc(
      firestore,
      `clubs/doral/publicMeeting/current/participants/${referenceId}`
    ))).exists(), false);
  }
});

test('meeting updates require the next revision and current server timestamp', async () => {
  const firestore = testEnvironment.authenticatedContext('active-admin').firestore();
  const reference = doc(firestore, 'clubs/doral/publicMeeting/current');

  await assertSucceeds(setPublicMeeting(firestore));
  await assertFails(updateDoc(reference, {
    revision: 4,
    status: 'active',
    updatedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(reference, {
    revision: 2,
    status: 'active',
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  }));
  const concurrentUpdate = writeBatch(firestore);
  concurrentUpdate.update(reference, {
    status: 'active',
    revision: 2,
    updatedAt: serverTimestamp(),
  });
  defaultPublicParticipants().forEach(({ referenceId, data }) => {
    concurrentUpdate.update(
      doc(firestore, `clubs/doral/publicMeeting/current/participants/${referenceId}`),
      { ...data, meetingRevision: 2 }
    );
  });
  await assertSucceeds(concurrentUpdate.commit());
  await assertFails(updateDoc(reference, {
    status: 'finished',
    revision: 2,
    updatedAt: serverTimestamp(),
  }));
  await assertFails(deleteDoc(reference));
});
