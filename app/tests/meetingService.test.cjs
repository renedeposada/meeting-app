const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createHarness({
  existingDocument = null,
  firestoreAvailable = true,
  transactionFailure = null,
} = {}) {
  const timestamp = { toDate: () => new Date('2026-01-01T00:00:00.000Z') };
  const serverTimestamp = { serverTimestamp: true };
  const documents = new Map();
  const listeners = [];
  const requestedPaths = [];
  if (existingDocument) {
    documents.set('clubs/doral/publicMeeting/current', existingDocument);
    Object.entries(existingParticipants()).forEach(([id, value]) => {
      documents.set(`clubs/doral/publicMeeting/current/participants/${id}`, value);
    });
  }

  const clone = (value) => {
    if (value === serverTimestamp) return timestamp;
    if (Array.isArray(value)) return value.map(clone);
    if (value && typeof value === 'object') {
      if (typeof value.toDate === 'function') return value;
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
    }
    return value;
  };
  const makeSnapshot = (documentPath) => {
    const stored = documents.get(documentPath);
    return {
      exists: Boolean(stored),
      data: () => stored ? clone(stored) : undefined,
      metadata: { hasPendingWrites: false },
    };
  };
  function reference(documentPath) {
    requestedPaths.push(documentPath);
    return {
      path: documentPath,
      get: async () => makeSnapshot(documentPath),
      collection(name) {
        return { doc: (id) => reference(`${documentPath}/${name}/${id}`) };
      },
      onSnapshot(next, error) {
        const listener = { documentPath, next, error, active: true };
        listeners.push(listener);
        return () => { listener.active = false; };
      },
    };
  }
  const firestore = {
    doc(documentPath) {
      return reference(documentPath);
    },
    async runTransaction(work) {
      const writes = [];
      const transaction = {
        get: async (reference) => makeSnapshot(reference.path),
        set: (reference, value) => writes.push([reference.path, clone(value)]),
        update: (reference, value) => writes.push([reference.path, {
          ...documents.get(reference.path),
          ...clone(value),
        }]),
        delete: (reference) => writes.push([reference.path, null]),
      };
      const result = await work(transaction);
      if (transactionFailure) throw transactionFailure;
      writes.forEach(([documentPath, value]) => {
        if (value === null) documents.delete(documentPath);
        else documents.set(documentPath, value);
      });
      listeners
        .filter((listener) => listener.active)
        .forEach((listener) => listener.next(makeSnapshot(listener.documentPath)));
      return result;
    },
  };
  const auth = { currentUser: { uid: 'admin-1' } };
  const adminAuth = {
    status: 'authorized',
    user: { uid: 'admin-1' },
  };
  const firebase = {
    firestore: {
      FieldValue: { serverTimestamp: () => serverTimestamp },
    },
  };
  const context = vm.createContext({
    console: { error() {} },
    window: {
      firebase,
      firebaseServices: {
        clubId: 'doral',
        status: { firestore: firestoreAvailable },
        firestore: firestoreAvailable ? firestore : null,
        auth,
      },
      adminAuth,
    },
  });
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '../public/meetingService.js'), 'utf8'),
    context
  );
  return {
    service: vm.runInContext('meetingService', context),
    context,
    documents,
    listeners,
    requestedPaths,
    auth,
    adminAuth,
  };
}

function meeting(overrides = {}) {
  return {
    status: 'ready',
    preparedSpeakers: [{
      id: 'member-speaker-1',
      name: 'Sample Speaker',
      isGuest: false,
    }],
    toastmaster: { id: 'member-host-1', name: 'Sample Host', isGuest: false },
    topicsmaster: null,
    generalEvaluator: null,
    evaluators: [{
      id: 'member-evaluator-1',
      name: 'Sample Evaluator',
      isGuest: false,
    }],
    tableTopicsParticipants: [{
      id: 'guest-local-1',
      name: 'Sample Guest',
      isGuest: true,
    }],
    ...overrides,
  };
}

function storedMeeting(overrides = {}) {
  return {
    status: 'ready',
    preparedSpeakers: ['participant_prepared_speaker_member_member-speaker-1'],
    toastmaster: 'participant_toastmaster_member_member-host-1',
    topicsmaster: null,
    generalEvaluator: null,
    evaluators: ['participant_evaluator_member_member-evaluator-1'],
    tableTopicsParticipants: ['participant_table_topics_speaker_guest_guest-local-1'],
    revision: 1,
    meetingGeneration: 1,
    updatedAt: { toDate: () => new Date() },
    ...overrides,
  };
}

function existingParticipants() {
  return {
    'participant_prepared_speaker_member_member-speaker-1': {
      participantId: 'member:member-speaker-1',
      displayName: 'Sample Speaker',
      isGuest: false,
      meetingRevision: 1,
    },
    'participant_toastmaster_member_member-host-1': {
      participantId: 'member:member-host-1',
      displayName: 'Sample Host',
      isGuest: false,
      meetingRevision: 1,
    },
    'participant_evaluator_member_member-evaluator-1': {
      participantId: 'member:member-evaluator-1',
      displayName: 'Sample Evaluator',
      isGuest: false,
      meetingRevision: 1,
    },
    'participant_table_topics_speaker_guest_guest-local-1': {
      participantId: 'guest:guest-local-1',
      displayName: 'Sample Guest',
      isGuest: true,
      meetingRevision: 1,
    },
  };
}

test('public meeting subscription reads only current public meeting participants', async () => {
  const harness = createHarness({ existingDocument: storedMeeting() });
  let received;
  let failure;
  const unsubscribe = harness.service.subscribeToCurrentMeeting(
    (value) => { received = value; },
    (error) => { failure = error; }
  );
  harness.listeners[0].next({
    exists: true,
    data: () => storedMeeting(),
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(failure, undefined);
  assert.equal(received.meeting.preparedSpeakers[0].id, 'member-speaker-1');
  assert.equal(received.meeting.preparedSpeakers[0].participantId, 'member:member-speaker-1');
  assert.equal(received.meeting.tableTopicsParticipants[0].isGuest, true);
  assert.equal(received.meeting.tableTopicsParticipants[0].participantId, 'guest:guest-local-1');
  assert.equal(received.revision, 1);
  assert.ok(harness.requestedPaths.includes('clubs/doral/publicMeeting/current'));
  assert.ok(harness.requestedPaths.some((item) => (
    item.startsWith('clubs/doral/publicMeeting/current/participants/')
  )));
  assert.ok(harness.requestedPaths.every((item) => (
    item.startsWith('clubs/doral/publicMeeting/current')
  )));
  assert.ok(harness.requestedPaths.every((item) => !item.includes('/members/')));
  unsubscribe();
  assert.equal(harness.listeners[0].active, false);
});

test('older participant records that still store meetingRole load normally', async () => {
  const harness = createHarness({ existingDocument: storedMeeting() });
  const speakerPath = 'clubs/doral/publicMeeting/current/participants/participant_prepared_speaker_member_member-speaker-1';
  harness.documents.set(speakerPath, {
    ...harness.documents.get(speakerPath),
    meetingRole: 'Prepared Speaker',
  });

  const loaded = await harness.service.loadCurrentMeeting();
  assert.equal(loaded.meeting.preparedSpeakers[0].name, 'Sample Speaker');

  await harness.service.updateStatus('active', 1, meeting());
  assert.equal('meetingRole' in harness.documents.get(speakerPath), false);
});

test('winner slots stay null until voting closes, then round-trip as references', async () => {
  const harness = createHarness({ existingDocument: storedMeeting({ status: 'active' }) });
  const currentPath = 'clubs/doral/publicMeeting/current';
  const winners = { bestSpeaker: ['member:member-speaker-1'], bestEvaluator: [], bestTableTopics: ['guest:guest-local-1'] };
  const active = await harness.service.loadCurrentMeeting();
  assert.equal(active.meeting.bestSpeaker, null);
  await assert.rejects(
    harness.service.saveWinners(winners, 1, active.meeting),
    (error) => error.code === 'invalid-meeting'
  );

  const closed = await harness.service.closeVoting(1, active.meeting);
  assert.equal(harness.documents.get(currentPath).status, 'active');
  assert.equal(harness.documents.get(currentPath).votingClosed, true);
  assert.equal(harness.documents.get(currentPath).bestSpeaker, null);
  await harness.service.saveWinners(winners, 2, closed.meeting);
  const stored = harness.documents.get(currentPath);
  assert.deepEqual([...stored.bestSpeaker], ['participant_prepared_speaker_member_member-speaker-1']);
  assert.equal(stored.bestEvaluator.length, 0);
  assert.deepEqual([...stored.bestTableTopics], ['participant_table_topics_speaker_guest_guest-local-1']);

  const loaded = await harness.service.loadCurrentMeeting();
  assert.deepEqual([...loaded.meeting.bestSpeaker], winners.bestSpeaker);
  assert.deepEqual([...loaded.meeting.bestTableTopics], winners.bestTableTopics);
  assert.throws(
    () => harness.service.saveConfiguration({ ...loaded.meeting, preparedSpeakers: [], evaluators: [] }, 3, loaded.meeting),
    /must keep their role/
  );

  const finished = await harness.service.updateStatus('finished', 3, loaded.meeting);
  assert.deepEqual([...finished.meeting.bestSpeaker], winners.bestSpeaker);
  await harness.service.resetMeeting(4, finished.meeting);
  assert.equal(harness.documents.get(currentPath).bestSpeaker, null);
  assert.equal(harness.documents.get(currentPath).votingClosed, false);
  assert.equal(harness.documents.get(currentPath).meetingGeneration, 2);
});

test('finishing with voting still open closes it too', async () => {
  const harness = createHarness({ existingDocument: storedMeeting({ status: 'active' }) });
  const { meeting: active } = await harness.service.loadCurrentMeeting();
  assert.equal(active.votingClosed, false);
  await harness.service.updateStatus('finished', 1, active);
  assert.equal(harness.documents.get('clubs/doral/publicMeeting/current').votingClosed, true);
});

test('saving without changes keeps the meeting generation', async () => {
  const harness = createHarness({ existingDocument: storedMeeting({ meetingGeneration: 3 }) });
  const result = await harness.service.saveConfiguration(meeting(), 1, meeting());
  assert.equal(result.revision, 1);
  assert.equal(result.meetingGeneration, 3);
});

test('missing current meeting produces an empty Ready configuration', async () => {
  const harness = createHarness();
  let received;
  harness.service.subscribeToCurrentMeeting((value) => { received = value; }, assert.fail);
  harness.listeners[0].next({ exists: false });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(received.exists, false);
  assert.equal(received.revision, 0);
  assert.equal(received.meeting.status, 'ready');
  assert.equal(received.meeting.preparedSpeakers.length, 0);
});

test('meeting writes use an explicit public allowlist and namespace participant IDs', async () => {
  const harness = createHarness();
  const result = await harness.service.saveConfiguration(meeting(), 0);
  const document = harness.documents.get('clubs/doral/publicMeeting/current');
  const speaker = harness.documents.get(
    'clubs/doral/publicMeeting/current/participants/participant_prepared_speaker_member_member-speaker-1'
  );

  assert.equal(result.revision, 1);
  assert.deepEqual(Object.keys(document).sort(), [
    'bestEvaluator',
    'bestSpeaker',
    'bestTableTopics',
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
    'votingClosed',
  ]);
  assert.match(document.preparedSpeakers[0], /^participant_prepared_speaker_/);
  assert.equal(speaker.participantId, 'member:member-speaker-1');
  assert.equal(speaker.displayName, 'Sample Speaker');
  assert.deepEqual(Object.keys(speaker).sort(), [
    'displayName', 'isGuest', 'meetingRevision', 'participantId',
  ]);
  assert.doesNotMatch(JSON.stringify([...harness.documents.values()]), /email|uid|private@example/i);
  assert.ok(harness.requestedPaths.every((item) => (
    item.startsWith('clubs/doral/publicMeeting/current')
  )));
});

test('saving a participant name change updates the public participant record', async () => {
  const harness = createHarness({ existingDocument: storedMeeting() });
  const updatedMeeting = meeting({
    tableTopicsParticipants: [{
      id: 'guest-local-1',
      name: 'Updated Guest Name',
      isGuest: true,
    }],
  });

  const result = await harness.service.saveConfiguration(updatedMeeting, 1, meeting());
  const participant = harness.documents.get(
    'clubs/doral/publicMeeting/current/participants/participant_table_topics_speaker_guest_guest-local-1'
  );

  assert.equal(result.revision, 2);
  assert.equal(participant.displayName, 'Updated Guest Name');
  assert.equal(participant.meetingRevision, 2);
});

test('adding and removing participants updates references and documents atomically', async () => {
  const harness = createHarness({ existingDocument: storedMeeting() });
  const updatedMeeting = meeting({
    evaluators: [],
    tableTopicsParticipants: [{
      id: 'guest-new',
      name: 'New Guest',
      isGuest: true,
    }],
  });

  const result = await harness.service.saveConfiguration(updatedMeeting, 1, meeting());
  const parent = harness.documents.get('clubs/doral/publicMeeting/current');
  const participantPrefix = 'clubs/doral/publicMeeting/current/participants/';
  const removedEvaluatorPath = `${participantPrefix}participant_evaluator_member_member-evaluator-1`;
  const removedGuestPath = `${participantPrefix}participant_table_topics_speaker_guest_guest-local-1`;
  const addedGuestPath = `${participantPrefix}participant_table_topics_speaker_guest_guest-new`;

  assert.equal(result.revision, 2);
  assert.deepEqual([...parent.evaluators], [null]);
  assert.equal(parent.tableTopicsParticipants[0], 'participant_table_topics_speaker_guest_guest-new');
  assert.equal(harness.documents.has(removedEvaluatorPath), false);
  assert.equal(harness.documents.has(removedGuestPath), false);
  assert.equal(harness.documents.get(addedGuestPath).meetingRevision, 2);
});

test('a participant record from another meeting revision is rejected, not displayed', async () => {
  const harness = createHarness({
    existingDocument: storedMeeting({ revision: 2 }),
  });
  let received;
  let failure;

  harness.service.subscribeToCurrentMeeting(
    (value) => { received = value; },
    (error) => { failure = error; }
  );
  harness.listeners[0].next({
    exists: true,
    data: () => storedMeeting({ revision: 2 }),
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(received, undefined);
  assert.equal(failure.code, 'invalid-meeting');
});

test('a participant ID that does not match its stable document reference is rejected', async () => {
  const harness = createHarness({ existingDocument: storedMeeting() });
  const participantPath = 'clubs/doral/publicMeeting/current/participants/participant_prepared_speaker_member_member-speaker-1';
  harness.documents.set(participantPath, {
    ...existingParticipants()['participant_prepared_speaker_member_member-speaker-1'],
    participantId: 'member:someone-else',
  });
  let received;
  let failure;

  harness.service.subscribeToCurrentMeeting(
    (value) => { received = value; },
    (error) => { failure = error; }
  );
  harness.listeners[0].next({ exists: true, data: () => storedMeeting() });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(received, undefined);
  assert.equal(failure.code, 'invalid-meeting');
});

test('malformed, duplicated, misassigned, and missing references fail closed', async () => {
  const invalidMeetings = [
    storedMeeting({ preparedSpeakers: ['participant_evaluator_member_member-evaluator-1'] }),
    storedMeeting({
      preparedSpeakers: [
        'participant_prepared_speaker_member_member-speaker-1',
        'participant_prepared_speaker_member_member-speaker-1',
      ],
    }),
    storedMeeting({ preparedSpeakers: ['participant_prepared_speaker_member_missing'] }),
  ];

  for (const document of invalidMeetings) {
    const harness = createHarness({ existingDocument: document });
    let received;
    let failure;
    harness.service.subscribeToCurrentMeeting(
      (value) => { received = value; },
      (error) => { failure = error; }
    );
    harness.listeners[0].next({ exists: true, data: () => document });
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(received, undefined);
    assert.equal(failure.code, 'invalid-meeting');
  }
});

test('maximum supported participant counts can be created, updated, and reset', async () => {
  const harness = createHarness();
  const maximumMeeting = meeting({
    preparedSpeakers: Array.from({ length: 3 }, (_, index) => ({
      id: `speaker-${index}`,
      name: `Speaker ${index}`,
      isGuest: false,
    })),
    toastmaster: { id: 'toastmaster', name: 'Toastmaster', isGuest: false },
    topicsmaster: { id: 'topicsmaster', name: 'Topicsmaster', isGuest: false },
    generalEvaluator: { id: 'general-evaluator', name: 'General Evaluator', isGuest: false },
    evaluators: Array.from({ length: 3 }, (_, index) => ({
      id: `evaluator-${index}`,
      name: `Evaluator ${index}`,
      isGuest: false,
    })),
    tableTopicsParticipants: Array.from({ length: 10 }, (_, index) => ({
      id: `topics-${index}`,
      name: `Topics participant ${index}`,
      isGuest: false,
    })),
  });

  const ready = await harness.service.saveConfiguration(maximumMeeting, 0);
  const participantPaths = [...harness.documents.keys()].filter((item) => item.includes('/participants/'));
  assert.equal(participantPaths.length, 19);
  assert.ok(participantPaths.every((item) => harness.documents.get(item).meetingRevision === 1));

  const active = await harness.service.updateStatus('active', ready.revision, ready.meeting);
  assert.equal(active.revision, 2);
  assert.ok(participantPaths.every((item) => harness.documents.get(item).meetingRevision === 2));

  const reset = await harness.service.resetMeeting(active.revision, active.meeting);
  assert.equal(reset.revision, 3);
  assert.equal([...harness.documents.keys()].filter((item) => item.includes('/participants/')).length, 0);
});

test('evaluators keep their speaker, and older lists load without the extra ones', async () => {
  const harness = createHarness();
  const person = (id) => ({ id, name: id, isGuest: false });
  const base = meeting({
    preparedSpeakers: [person('ana'), person('luis')],
    evaluators: [null, person('eva')],
  });
  const saved = await harness.service.saveConfiguration(base, 0);
  const path = [...harness.documents.keys()].find((item) => item.endsWith('/publicMeeting/current'));
  assert.deepEqual([...harness.documents.get(path).evaluators], [null, 'participant_evaluator_member_eva']);
  assert.deepEqual(Array.from((await harness.service.loadCurrentMeeting()).meeting.evaluators, (item) => item?.id), [undefined, 'eva']);
  // A speaker without an evaluator still gets an empty place.
  const cleared = await harness.service.saveConfiguration({ ...base, evaluators: [] }, saved.revision, saved.meeting);
  assert.deepEqual([...harness.documents.get(path).evaluators], [null, null]);
  assert.equal(cleared.revision, 2);

  const old = createHarness();
  const first = await old.service.saveConfiguration({ ...base, evaluators: [person('eva')] }, 0);
  const extra = 'participant_evaluator_member_kim';
  const participants = `${path}/participants/`;
  const document = old.documents.get(path);
  document.evaluators = ['participant_evaluator_member_eva', extra, 'participant_evaluator_member_leo'];
  old.documents.set(`${participants}${extra}`, { participantId: 'member:kim', displayName: 'Kim', isGuest: false, meetingRevision: 1 });
  const loaded = await old.service.loadCurrentMeeting();
  assert.deepEqual(Array.from(loaded.meeting.evaluators, (item) => item?.id), ['eva', 'kim']);
  await old.service.updateStatus('active', first.revision, loaded.meeting);
  assert.deepEqual([...old.documents.get(path).evaluators], ['participant_evaluator_member_eva', extra]);
});

test('status updates and reset increment the revision and preserve the private member directory', async () => {
  const harness = createHarness();
  const ready = await harness.service.saveConfiguration(meeting(), 0);
  const active = await harness.service.updateStatus('active', ready.revision, ready.meeting);
  const reset = await harness.service.resetMeeting(active.revision, active.meeting);

  assert.equal(active.meeting.status, 'active');
  assert.equal(active.revision, 2);
  const participantDocuments = [...harness.documents.entries()]
    .filter(([path]) => path.includes('/participants/'))
    .map(([, document]) => document);
  assert.ok(participantDocuments.every((document) => document.meetingRevision === 2));
  assert.equal(reset.meeting.status, 'ready');
  assert.equal(reset.revision, 3);
  assert.equal(reset.meetingGeneration, 2);
  assert.equal(reset.meeting.preparedSpeakers.length, 0);
  assert.equal(harness.documents.has(
    'clubs/doral/publicMeeting/current/participants/participant_prepared_speaker_member_member-speaker-1'
  ), false);
});

test('stale meeting writes are rejected instead of overwriting newer configuration', async () => {
  const harness = createHarness();
  await harness.service.saveConfiguration(meeting(), 0);

  await assert.rejects(
    harness.service.updateStatus('active', 0, meeting()),
    (error) => error.code === 'conflict'
      && /Another Admin changed this meeting/.test(error.message)
  );
  assert.equal(harness.documents.get('clubs/doral/publicMeeting/current').status, 'ready');
  assert.equal(harness.documents.get('clubs/doral/publicMeeting/current').revision, 1);
});

test('Admin writes require a current authorized Firebase session', async () => {
  const harness = createHarness();
  harness.adminAuth.status = 'unauthorized';

  await assert.rejects(
    harness.service.saveConfiguration(meeting(), 0),
    (error) => error.code === 'unauthorized'
  );
  assert.equal(harness.documents.size, 0);
});

test('failed Firestore commits do not modify meeting or participant documents', async () => {
  const harness = createHarness({
    existingDocument: storedMeeting(),
    transactionFailure: Object.assign(new Error('write rejected'), {
      code: 'permission-denied',
    }),
  });
  const beforeMeeting = harness.documents.get('clubs/doral/publicMeeting/current');
  const beforeParticipants = [...harness.documents.entries()]
    .filter(([path]) => path.includes('/participants/'))
    .map(([path, value]) => [path, value.displayName, value.meetingRevision]);

  await assert.rejects(
    harness.service.updateStatus('active', 1, meeting()),
    (error) => error.code === 'permission-denied'
  );

  const currentMeeting = harness.documents.get('clubs/doral/publicMeeting/current');
  assert.equal(currentMeeting.status, beforeMeeting.status);
  assert.equal(currentMeeting.revision, beforeMeeting.revision);
  assert.deepEqual([...harness.documents.entries()]
    .filter(([path]) => path.includes('/participants/'))
    .map(([path, value]) => [path, value.displayName, value.meetingRevision]), beforeParticipants);
});

test('meeting validation rejects email-like names, malformed IDs, and oversized role lists', async () => {
  const harness = createHarness();

  assert.throws(() => harness.service.saveConfiguration(meeting({
    preparedSpeakers: [{
      id: 'member-speaker-1',
      name: 'person@example.invalid',
      isGuest: false,
    }],
  }), 0), { code: 'invalid-meeting' });
  assert.throws(() => harness.service.saveConfiguration(meeting({
    preparedSpeakers: Array.from({ length: 4 }, (_, index) => ({
      id: `member-speaker-${index}`,
      name: `Speaker ${index}`,
      isGuest: false,
    })),
  }), 0), { code: 'invalid-meeting' });
  assert.throws(() => harness.service.saveConfiguration(meeting({
    tableTopicsParticipants: [{
      id: 'guest/invalid',
      name: 'Sample Guest',
      isGuest: true,
    }],
  }), 0), { code: 'invalid-meeting' });
  assert.throws(() => harness.service.saveConfiguration(meeting({
    evaluators: Array.from({ length: 2 }, (_, index) => ({
      id: `member-evaluator-${index}`,
      name: `Evaluator ${index}`,
      isGuest: false,
    })),
  }), 0), { code: 'invalid-meeting' });
  assert.throws(() => harness.service.saveConfiguration(meeting({
    tableTopicsParticipants: Array.from({ length: 11 }, (_, index) => ({
      id: `guest-${index}`,
      name: `Guest ${index}`,
      isGuest: true,
    })),
  }), 0), { code: 'invalid-meeting' });
  assert.equal(harness.documents.size, 0);
});

test('permission failures and malformed public documents fail closed', async () => {
  const noFirestore = createHarness({ firestoreAvailable: false });
  await assert.rejects(
    noFirestore.service.loadCurrentMeeting(),
    /Meeting information is temporarily unavailable/
  );

  const invalid = createHarness({
    existingDocument: storedMeeting({ unexpected: 'private value' }),
  });
  let failure;
  invalid.service.subscribeToCurrentMeeting(() => assert.fail('Invalid data must not be published to the UI.'), (error) => {
    failure = error;
  });
  invalid.listeners[0].next({
    exists: true,
    data: () => storedMeeting({ email: 'private@example.invalid' }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(failure.code, 'invalid-meeting');
});
