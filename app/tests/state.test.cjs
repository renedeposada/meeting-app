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

test('votes and feedback are counted and cleared on reset', () => {
  const { state } = createState();
  state.submitVote('best-speaker', 'demo-speaker-1');
  state.submitVote('best-speaker', 'demo-speaker-2');
  state.submitFeedback('demo-speaker-1', 'Clear', 'Slower', 'Guest');
  const votes = state.getVoteResults()['best-speaker'].votes;
  assert.equal(votes['demo-speaker-1'].count, 1);
  assert.equal(votes['demo-speaker-2'].count, 1);
  assert.equal(state.getFeedbackByRecipient()['demo-speaker-1'][0].senderName, 'Guest');
  state.meeting.preparedSpeakers = [];
  assert.equal(state.getVoteResults()['best-speaker'].votes['demo-speaker-1'].candidate.name, 'Sample Speaker One');
  assert.equal(state.getVoteResults()['best-speaker'].votes['demo-speaker-1'].count, 1);
  assert.equal(state.feedback[0].recipientName, 'Sample Speaker One');

  state.finishMeeting();
  state.resetMeeting();
  assert.equal(state.meeting.status, 'ready');
  assert.equal(state.feedback.length, 0);
  assert.equal(state.votes.length, 0);
  assert.equal(state.getVotingCategories()[0].candidates.length, 0);
});

test('user-provided text is escaped for HTML', () => {
  const { escapeHtml } = createState();
  assert.equal(escapeHtml(`<img src="x" onerror='x'>&`), '&lt;img src=&quot;x&quot; onerror=&#39;x&#39;&gt;&amp;');
});
