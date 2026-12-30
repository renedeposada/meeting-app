const test = require('node:test');
const assert = require('node:assert/strict');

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
