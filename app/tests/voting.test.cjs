const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const loadBackend = () => import('../functions/index.js');
const token = '12345678-1234-1234-1234-123456789012';

function vote(overrides = {}) {
  return {
    clubId: 'doral',
    meetingGeneration: 2,
    category: 'best-speaker',
    participantId: 'member:ana',
    voterToken: token,
    ...overrides,
  };
}

function fakeFirestore() {
  const meeting = {
    status: 'active',
    meetingGeneration: 2,
    revision: 5,
    preparedSpeakers: ['participant_prepared_speaker_member_ana', 'participant_prepared_speaker_member_luis'],
    evaluators: ['participant_evaluator_member_eva'],
    tableTopicsParticipants: ['participant_table_topics_speaker_guest_local-1'],
  };
  const documents = new Map([['clubs/doral/publicMeeting/current', meeting]]);
  const snapshot = (key) => ({ exists: documents.has(key), data: () => documents.get(key) });
  return {
    meeting,
    documents,
    votes: () => [...documents].filter(([key]) => key.includes('/votes/')),
    firestore: {
      doc: (documentPath) => ({ path: documentPath, get: async () => snapshot(documentPath) }),
      runTransaction: (work) => work({
        get: async ({ path: key }) => snapshot(key),
        // The only merged write is the counter, which adds 1 with increment().
        set: ({ path: key }, value, options) => documents.set(key, options?.merge
          ? { ...value, count: (documents.get(key)?.count || 0) + 1 }
          : value),
      }),
    },
  };
}

test('a vote is saved for the participant without anything that identifies the voter', async () => {
  const { processVote } = await loadBackend();
  const { firestore, votes } = fakeFirestore();
  assert.deepEqual(await processVote(vote(), 'ip', firestore), { success: true });
  assert.deepEqual(votes()[0][1], {
    meetingGeneration: 2, category: 'best-speaker', participantId: 'member:ana',
  });
  assert.doesNotMatch(JSON.stringify(votes()), new RegExp(token));
});

test('one browser has one vote per category, and voting again replaces it', async () => {
  const { processVote } = await loadBackend();
  const { firestore, votes } = fakeFirestore();
  await processVote(vote(), 'ip', firestore);
  await processVote(vote({ participantId: 'member:luis' }), 'ip', firestore);
  assert.equal(votes().length, 1);
  assert.equal(votes()[0][1].participantId, 'member:luis');

  await processVote(vote({ category: 'best-table-topics', participantId: 'guest:local-1' }), 'ip', firestore);
  await processVote(vote({ voterToken: 'another-browser-token' }), 'ip', firestore);
  assert.equal(votes().length, 3);
});

test('votes are rejected for wrong candidates, closed or old meetings, and bad input', async () => {
  const { processVote } = await loadBackend();
  const { firestore, meeting, votes } = fakeFirestore();
  const rejects = (overrides, code) => assert.rejects(
    processVote(vote(overrides), 'ip', firestore),
    (error) => error.code === code
  );
  await rejects({ participantId: 'member:eva' }, 'ineligible-candidate');
  await rejects({ participantId: 'guest:ana' }, 'ineligible-candidate');
  await rejects({ category: 'best-dressed' }, 'invalid-vote');
  await rejects({ participantId: 'ana' }, 'invalid-vote');
  await rejects({ voterToken: 'short' }, 'invalid-vote');
  await rejects({ voterName: 'Ana' }, 'unexpected-fields');
  await rejects({ meetingGeneration: 1 }, 'stale-generation');
  meeting.votingClosed = true;
  await rejects({}, 'voting-closed');
  meeting.votingClosed = false;
  meeting.status = 'finished';
  await rejects({}, 'voting-closed');
  assert.equal(votes().length, 0);
});

test('the vote limit fits a club on one connection and is separate from feedback', async () => {
  const { processVote } = await loadBackend();
  const { firestore, documents } = fakeFirestore();
  const counters = () => [...documents].filter(([key]) => key.includes('/feedbackRateLimits/'));
  await processVote(vote(), 'wifi', firestore);
  assert.equal(counters().length, 1);
  const [[key, counter]] = counters();
  assert.match(key, /\/vote_[0-9a-f]{64}_[0-9]+$/);
  assert.equal(counter.expiresAt.toMillis() - counter.windowStartAt.toMillis(), 10 * 60 * 1000);

  documents.set(key, { ...counter, count: 299 });
  await processVote(vote(), 'wifi', firestore);
  await assert.rejects(processVote(vote(), 'wifi', firestore), (error) => error.code === 'rate-limited');
  await processVote(vote(), 'another-connection', firestore);
});

function loadVoteService({ storage = new Map(), blocked = false, reply, docs = [] } = {}) {
  const requests = [];
  const queries = [];
  const context = vm.createContext({
    console: { error() {} },
    feedbackService: { createRequestId: () => token },
    fetch: async (url, options) => {
      requests.push([url, JSON.parse(options.body)]);
      return reply || { ok: true, json: async () => ({ success: true }) };
    },
    window: {
      localStorage: {
        getItem(key) { if (blocked) throw new Error('blocked'); return storage.get(key) ?? null; },
        setItem(key, value) { if (blocked) throw new Error('blocked'); storage.set(key, value); },
      },
      adminAuth: { status: 'authorized', user: { uid: 'admin-1' } },
      firebaseServices: {
        clubId: 'doral',
        voteEndpoint: 'https://example.invalid/submitVote',
        status: { firestore: true },
        auth: { currentUser: { uid: 'admin-1' } },
        firestore: {
          collection: (name) => ({
            where: (...filter) => {
              queries.push([name, ...filter]);
              return { get: async () => ({ docs: docs.map((data) => ({ data: () => data })) }) };
            },
          }),
        },
      },
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/voteService.js'), 'utf8'), context);
  return { service: vm.runInContext('voteService', context), context, requests, queries, storage };
}

test('the browser reuses its voter token and still votes when storage is blocked', async () => {
  const input = { category: 'best-speaker', participantId: 'member:ana', meetingGeneration: 2 };
  const { service, requests, storage } = loadVoteService();
  await service.submit(input);
  assert.deepEqual(requests[0], ['https://example.invalid/submitVote', vote()]);
  assert.deepEqual([...storage.values()], [token]);

  const saved = loadVoteService({ storage: new Map([['meetingCompanion.voterToken', 'an-earlier-saved-token']]) });
  await saved.service.submit(input);
  assert.equal(saved.requests[0][1].voterToken, 'an-earlier-saved-token');

  const blocked = loadVoteService({ blocked: true });
  await blocked.service.submit(input);
  assert.equal(blocked.requests[0][1].voterToken, token);
});

test('vote errors from the server are shown, and only Admins can list votes', async () => {
  const { service } = loadVoteService({
    reply: { ok: false, json: async () => ({ code: 'meeting-not-active', message: 'Voting is closed.' }) },
  });
  await assert.rejects(service.submit({}), /Voting is closed/);

  const admin = loadVoteService({ docs: [{ category: 'best-speaker', participantId: 'member:ana', meetingGeneration: 2 }] });
  assert.equal((await admin.service.listVotes(2))[0].participantId, 'member:ana');
  assert.deepEqual(admin.queries, [['clubs/doral/votes', 'meetingGeneration', '==', 2]]);
  admin.context.window.adminAuth.status = 'signed-out';
  await assert.rejects(admin.service.listVotes(2), (error) => error.code === 'unauthorized');
});
