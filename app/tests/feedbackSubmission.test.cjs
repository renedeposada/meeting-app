const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function loadBackend() {
  return import('../functions/index.js');
}

function validPayload(overrides = {}) {
  return {
    clubId: 'doral',
    meetingGeneration: 1,
    recipientId: 'member:speaker-1',
    positive: 'Clear and concise.',
    improvement: '',
    senderName: null,
    requestId: '12345678-1234-1234-1234-123456789012',
    ...overrides,
  };
}

function reference(documents, path) {
  return {
    path,
    get: async () => ({ exists: documents.has(path), data: () => documents.get(path) }),
  };
}

// The only merged write is the counter, which adds 1 with increment().
function store(documents, path, value, options) {
  documents.set(path, options?.merge
    ? { ...value, count: (documents.get(path)?.count || 0) + 1 }
    : value);
}

test('backend validates anonymous and named feedback', async () => {
  const { validateSubmission } = await loadBackend();
  assert.equal(validateSubmission(validPayload()).senderName, null);
  assert.equal(validateSubmission(validPayload({ senderName: 'Guest Member' })).senderName, 'Guest Member');
});

test('backend rejects empty feedback, unexpected fields, stale shapes, and oversized text', async () => {
  const { validateSubmission } = await loadBackend();
  for (const payload of [
    validPayload({ positive: ' ', improvement: '' }),
    validPayload({ unexpected: 'value' }),
    validPayload({ clubId: 'another club' }),
    validPayload({ meetingGeneration: 0 }),
    validPayload({ recipientId: 'email:private@example.invalid' }),
    validPayload({ recipientId: 'guest:guest-1' }),
    validPayload({ positive: 'x'.repeat(2001) }),
    validPayload({ senderName: ' ' }),
  ]) {
    assert.throws(() => validateSubmission(payload), (error) => Boolean(error.code));
  }
});

test('backend validates at least one meaningful feedback field and named length', async () => {
  const { validateSubmission } = await loadBackend();
  assert.equal(validateSubmission(validPayload({
    positive: '  Clear.  ',
    improvement: ' ',
  })).positive, 'Clear.');
  assert.throws(
    () => validateSubmission(validPayload({ senderName: 'x'.repeat(121) })),
    (error) => error.code === 'invalid-sender'
  );
});

test('backend persists once for retries and rejects stale or finished meetings', async () => {
  const { processSubmission } = await loadBackend();
  const writes = [];
  const meeting = {
    status: 'active',
    meetingGeneration: 1,
    revision: 1,
    preparedSpeakers: ['participant_prepared_speaker_member_speaker-1'],
  };
  const participant = {
    participantId: 'member:speaker-1',
    meetingRevision: 1,
  };
  const documents = new Map([
    ['clubs/doral/publicMeeting/current', meeting],
    ['clubs/doral/publicMeeting/current/participants/participant_prepared_speaker_member_speaker-1', participant],
  ]);
  const firestore = {
    doc: (path) => reference(documents, path),
    async runTransaction(work) {
      const transaction = {
        async get(reference) {
          return {
            exists: documents.has(reference.path),
            data: () => documents.get(reference.path),
          };
        },
        set(reference, value, options) {
          store(documents, reference.path, value, options);
          writes.push([reference.path, value]);
        },
      };
      return work(transaction);
    },
  };

  const payload = validPayload();
  const first = await processSubmission(payload, 'test-retry-ip', firestore);
  const retry = await processSubmission(payload, 'test-retry-ip', firestore);
  assert.equal(first.success, true);
  assert.equal(retry.success, true);
  assert.equal(retry.duplicate, true);
  assert.equal(writes.filter(([path]) => path.includes('/feedback/')).length, 1);
  const feedbackWrite = writes.find(([path]) => path.includes('/feedback/'));
  assert.equal(feedbackWrite[1].memberId, 'speaker-1');
  assert.equal(feedbackWrite[1].role, 'Prepared Speaker');
  assert.equal('recipientId' in feedbackWrite[1], false);
  assert.equal(feedbackWrite[1].createdAt.constructor.name, 'ServerTimestampTransform');
  assert.equal(retry.feedbackId, first.feedbackId);
  assert.equal(feedbackWrite[0], `clubs/doral/feedback/${first.feedbackId}`);
  assert.deepEqual(
    [...new Set(writes.map(([path]) => path.split('/')[2]))].sort(),
    ['feedback', 'feedbackRateLimits']
  );
  for (const change of [{ recipientId: 'member:someone-else' }, { senderName: 'Ana' }, { improvement: 'Slow down.' }]) {
    await assert.rejects(
      processSubmission(validPayload(change), 'test-retry-ip', firestore),
      (error) => error.code === 'invalid-request'
    );
  }

  await assert.rejects(
    processSubmission(validPayload({ meetingGeneration: 2 }), 'test-stale-ip', firestore),
    (error) => error.code === 'stale-generation'
  );
  meeting.status = 'finished';
  await assert.rejects(
    processSubmission(validPayload({ requestId: '87654321-4321-4321-4321-210987654321' }), 'test-finish-ip', firestore),
    (error) => error.code === 'meeting-not-active'
  );
});

test('feedback records the member and role, and rejects roles without written feedback', async () => {
  const { processSubmission } = await loadBackend();
  const participants = 'clubs/doral/publicMeeting/current/participants/';
  const documents = new Map([
    ['clubs/doral/publicMeeting/current', {
      status: 'active',
      meetingGeneration: 3,
      revision: 5,
      preparedSpeakers: [],
      toastmaster: null,
      topicsmaster: null,
      generalEvaluator: 'participant_general_evaluator_member_ana',
      evaluators: ['participant_evaluator_member_luis'],
      tableTopicsParticipants: ['participant_table_topics_speaker_member_eva'],
    }],
    [`${participants}participant_general_evaluator_member_ana`, { participantId: 'member:ana', meetingRevision: 5 }],
    [`${participants}participant_evaluator_member_luis`, { participantId: 'member:luis', meetingRevision: 5 }],
    [`${participants}participant_table_topics_speaker_member_eva`, { participantId: 'member:eva', meetingRevision: 5 }],
  ]);
  const firestore = {
    doc: (path) => reference(documents, path),
    async runTransaction(work) {
      return work({
        async get({ path }) {
          return { exists: documents.has(path), data: () => documents.get(path) };
        },
        set({ path }, value, options) { store(documents, path, value, options); },
      });
    },
  };
  const submit = (memberId, suffix) => processSubmission(validPayload({
    meetingGeneration: 3,
    recipientId: `member:${memberId}`,
    requestId: `12345678-1234-1234-1234-00000000000${suffix}`,
  }), 'test-role-ip', firestore);

  const { feedbackId } = await submit('ana', 1);
  const saved = documents.get(`clubs/doral/feedback/${feedbackId}`);
  assert.equal(saved.memberId, 'ana');
  assert.equal(saved.role, 'General Evaluator');
  assert.equal(saved.meetingGeneration, 3);
  const evaluatorFeedback = await submit('luis', 2);
  assert.equal(documents.get(`clubs/doral/feedback/${evaluatorFeedback.feedbackId}`).role, 'Evaluator');
  await assert.rejects(submit('eva', 3), (error) => error.code === 'ineligible-recipient');
});

test('rate limit fits a club on one Wi-Fi, applies across connections, and allows retries', async () => {
  const { processSubmission } = await loadBackend();
  const meeting = {
    status: 'active',
    meetingGeneration: 1,
    revision: 1,
    preparedSpeakers: ['participant_prepared_speaker_member_speaker-1'],
  };
  const participant = {
    participantId: 'member:speaker-1',
    meetingRevision: 1,
  };
  const documents = new Map([
    ['clubs/doral/publicMeeting/current', meeting],
    ['clubs/doral/publicMeeting/current/participants/participant_prepared_speaker_member_speaker-1', participant],
  ]);
  const firestoreForInstance = () => ({
    doc: (path) => reference(documents, path),
    async runTransaction(work) {
      const transaction = {
        async get(reference) {
          return {
            exists: documents.has(reference.path),
            data: () => documents.get(reference.path),
          };
        },
        set(reference, value, options) {
          store(documents, reference.path, value, options);
        },
      };
      return work(transaction);
    },
  });

  const stableRequest = '77777777-4321-4321-4321-777777777777';
  await processSubmission(validPayload({ requestId: stableRequest }), 'shared-wifi-ip', firestoreForInstance());
  // 30 people writing to 6 others is 180; the limit is 300.
  for (let index = 0; index < 299; index += 1) {
    await processSubmission(validPayload({
      requestId: `12345678-1234-1234-1234-${String(index).padStart(12, '0')}`,
    }), 'shared-wifi-ip', firestoreForInstance());
  }
  await assert.rejects(
    processSubmission(validPayload({
      requestId: '99999999-4321-4321-4321-999999999999',
    }), 'shared-wifi-ip', firestoreForInstance()),
    (error) => error.code === 'rate-limited'
  );

  const sharedResult = await processSubmission(validPayload({ requestId: stableRequest }), 'shared-wifi-ip', firestoreForInstance());
  assert.equal(sharedResult.success, true);
  await assert.rejects(
    processSubmission(validPayload({
      requestId: stableRequest,
      positive: 'Different feedback.',
    }), 'shared-wifi-ip', firestoreForInstance()),
    (error) => error.code === 'invalid-request'
  );
});

test('HTTP validation rejects invalid JSON, wrong content type, oversized payloads, and supports CORS', async () => {
  const {
    validateHttpRequest,
    isAllowedCorsOrigin,
  } = await loadBackend();

  assert.throws(
    () => validateHttpRequest({
      method: 'GET',
      headers: { 'content-type': 'application/json' },
      body: validPayload(),
    }),
    (error) => error.code === 'method-not-allowed'
  );
  assert.throws(
    () => validateHttpRequest({
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: {},
    }),
    (error) => error.code === 'unsupported-media-type'
  );
  assert.throws(
    () => validateHttpRequest({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      rawBody: Buffer.from('{bad json'),
    }),
    (error) => error.code === 'invalid-json'
  );
  assert.throws(
    () => validateHttpRequest({
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': '17000' },
      body: validPayload(),
    }),
    (error) => error.code === 'payload-too-large'
  );
  assert.equal(validateHttpRequest({
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    rawBody: Buffer.from(JSON.stringify(validPayload())),
  }).clubId, 'doral');

  assert.equal(isAllowedCorsOrigin('http://localhost:8000'), true);
  assert.equal(isAllowedCorsOrigin('https://renedeposada.github.io'), true);
  assert.equal(isAllowedCorsOrigin('https://example.app.github.dev'), true);
  assert.equal(isAllowedCorsOrigin('https://attacker.example'), false);
});

test('browser request IDs use secure randomness and fail safely', () => {
  function loadService(cryptoValue) {
    const context = vm.createContext({
      window: {
        crypto: cryptoValue,
        firebaseServices: {},
      },
      console,
      fetch: async () => ({ ok: true, json: async () => ({ success: true, feedbackId: 'feedback-test' }) }),
    });
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, '../public/feedbackService.js'), 'utf8'),
      context
    );
    return context;
  }

  const uuidContext = loadService({
    randomUUID: () => '12345678-1234-1234-1234-123456789012',
  });
  assert.equal(
    vm.runInContext('feedbackService.createRequestId()', uuidContext),
    '12345678-1234-1234-1234-123456789012'
  );

  const valuesContext = loadService({
    getRandomValues: (bytes) => {
      bytes.fill(1);
      return bytes;
    },
  });
  assert.match(vm.runInContext('feedbackService.createRequestId()', valuesContext), /^[0-9a-f]{32}$/);

  const unavailableContext = loadService(null);
  assert.throws(
    () => vm.runInContext('feedbackService.createRequestId()', unavailableContext),
    (error) => error.code === 'secure-random-unavailable'
  );
});
