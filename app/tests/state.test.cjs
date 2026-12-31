const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createState() {
  const context = vm.createContext({ structuredClone });
  for (const file of ['data.js', 'state.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../public', file), 'utf8'), context);
  }
  return vm.runInContext(
    '({ state, sample: SAMPLE_DATA, escapeHtml, canonicalParticipantId })',
    context
  );
}

test('meeting setup determines feedback recipients and voting candidates', () => {
  const { state, sample } = createState();
  state.meeting.preparedSpeakers = [{ id: 'member-3', name: 'Rene' }];
  state.meeting.evaluators = [];
  state.meeting.tableTopicsParticipants = [{ id: 'guest-1', name: 'Guest', isGuest: true }];

  assert.equal(state.getFeedbackRecipients()[0].name, 'Rene');
  assert.equal(state.getVotingCategories()[0].candidates[0].id, 'member-3');
  assert.equal(state.getVotingCategories()[1].candidates.length, 0);
  assert.equal(state.getVotingCategories()[2].candidates[0].id, 'guest-1');
  assert.equal(sample.meeting.preparedSpeakers[0].id, 'demo-speaker-1');
});

test('evaluators get feedback and votes, and roles that are not filled never appear', () => {
  const { state } = createState();
  const [ana, luis, eva] = ['Ana', 'Luis', 'Eva'].map((name) => ({ id: name.toLowerCase(), name }));
  Object.assign(state.meeting, {
    preparedSpeakers: [ana, luis],
    evaluators: [null, eva],
    toastmaster: eva,
    topicsmaster: null,
    generalEvaluator: null,
    tableTopicsParticipants: [],
  });
  assert.deepEqual(Array.from(state.getFeedbackRecipients(), ({ name, role }) => `${name}: ${role}`), [
    'Ana: Prepared Speaker',
    'Luis: Prepared Speaker',
    'Eva: Toastmaster, Evaluator for Luis',
  ]);
  assert.deepEqual(Array.from(state.getVotingCategories()[1].candidates, ({ name }) => name), ['Eva']);
});

test('feedback recipients expose canonical member and guest participant IDs', () => {
  const { state } = createState();
  state.meeting.preparedSpeakers = [{
    id: 'wx7pgMiS6QssCVkRls26',
    name: 'Alex Example',
  }];
  state.meeting.toastmaster = {
    id: 'host-1',
    name: 'Host Example',
  };
  state.meeting.topicsmaster = null;
  state.meeting.generalEvaluator = null;
  state.meeting.evaluators = [];

  assert.equal(
    state.getFeedbackRecipients()[0].participantId,
    'member:wx7pgMiS6QssCVkRls26'
  );
  assert.equal(state.getFeedbackRecipients()[0].id, 'wx7pgMiS6QssCVkRls26');
});

test('canonical participant IDs are not prefixed twice and malformed IDs are rejected', () => {
  const { canonicalParticipantId } = createState();
  assert.equal(
    canonicalParticipantId({ participantId: 'member:wx7pgMiS6QssCVkRls26', id: 'wx7pgMiS6QssCVkRls26' }),
    'member:wx7pgMiS6QssCVkRls26'
  );
  assert.equal(
    canonicalParticipantId({ id: 'guest-1', isGuest: true }),
    'guest:guest-1'
  );
  assert.equal(canonicalParticipantId({ id: 'bad/id' }), null);
});

test('public demo data is synthetic meeting configuration, not a member directory', () => {
  const { state, sample } = createState();

  assert.deepEqual(Object.keys(state.club), ['id', 'name']);
  assert.equal(Object.hasOwn(sample.club, 'members'), false);
  assert.doesNotMatch(
    fs.readFileSync(path.join(__dirname, '../public/data.js'), 'utf8'),
    /email|@example\.(com|org)/
  );
});

test('votes are counted and cleared on reset', () => {
  const { state } = createState();
  state.votes = [
    { category: 'best-speaker', participantId: 'member:demo-speaker-1' },
    { category: 'best-speaker', participantId: 'member:demo-speaker-2' },
    { category: 'best-table-topics', participantId: 'guest:demo-guest-1' },
    { category: 'best-table-topics', participantId: 'member:not-a-candidate' },
  ];
  const { votes } = state.getVoteResults()['best-speaker'];
  assert.equal(votes['member:demo-speaker-1'].count, 1);
  assert.equal(votes['member:demo-speaker-2'].count, 1);

  assert.deepEqual(JSON.parse(JSON.stringify(state.getWinners())), {
    bestSpeaker: ['member:demo-speaker-1', 'member:demo-speaker-2'],
    bestEvaluator: [],
    bestTableTopics: ['guest:demo-guest-1'],
  });

  state.finishMeeting();
  state.resetMeeting();
  assert.equal(state.meeting.status, 'ready');
  assert.equal(state.meeting.bestSpeaker, null);
  assert.equal(state.votes.length, 0);
  assert.equal(state.getVotingCategories()[0].candidates.length, 0);
});

test('user-provided text is escaped for HTML', () => {
  const { escapeHtml } = createState();
  assert.equal(escapeHtml(`<img src="x" onerror='x'>&`), '&lt;img src=&quot;x&quot; onerror=&#39;x&#39;&gt;&amp;');
});
