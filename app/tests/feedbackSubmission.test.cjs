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
    meetingRole: 'Prepared Speaker',
    meetingRevision: 1,
  };
  const documents = new Map([
    ['clubs/doral/publicMeeting/current', meeting],
    ['clubs/doral/publicMeeting/current/participants/participant_prepared_speaker_member_speaker-1', participant],
  ]);
  const firestore = {
    doc(path) { return { path }; },
    async runTransaction(work) {
      const transaction = {
        async get(reference) {
          return {
            exists: documents.has(reference.path),
            data: () => documents.get(reference.path),
          };
        },
        set(reference, value) {
          documents.set(reference.path, value);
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
  const requestWrite = writes.find(([path]) => path.includes('/feedbackRequests/'));
  assert.equal(feedbackWrite[1].createdAt.constructor.name, 'ServerTimestampTransform');
  assert.equal(requestWrite[1].createdAt.constructor.name, 'ServerTimestampTransform');
  assert.equal(typeof requestWrite[1].expiresAt.toMillis, 'function');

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

test('distributed rate limit applies across separate firestore connections and expires', async () => {
  const { processSubmission } = await loadBackend();
  const meeting = {
    status: 'active',
    meetingGeneration: 1,
    revision: 1,
    preparedSpeakers: ['participant_prepared_speaker_member_speaker-1'],
  };
  const participant = {
    participantId: 'member:speaker-1',
    meetingRole: 'Prepared Speaker',
    meetingRevision: 1,
  };
  const documents = new Map([
    ['clubs/doral/publicMeeting/current', meeting],
    ['clubs/doral/publicMeeting/current/participants/participant_prepared_speaker_member_speaker-1', participant],
  ]);
  const firestoreForInstance = () => ({
    doc(path) { return { path }; },
    async runTransaction(work) {
      const transaction = {
        async get(reference) {
          return {
            exists: documents.has(reference.path),
            data: () => documents.get(reference.path),
          };
        },
        set(reference, value) {
          documents.set(reference.path, value);
        },
      };
      return work(transaction);
    },
  });

  const stableRequest = '77777777-4321-4321-4321-777777777777';
  await processSubmission(validPayload({ requestId: stableRequest }), 'shared-wifi-ip', firestoreForInstance());
  for (let index = 0; index < 59; index += 1) {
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
