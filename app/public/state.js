// Application state management
function canonicalParticipantId(participant) {
  if (!participant || typeof participant !== 'object') return null;
  if (typeof participant.participantId === 'string'
      && /^(member|guest):[A-Za-z0-9_-]{1,128}$/.test(participant.participantId)) {
    return participant.participantId;
  }
  if (typeof participant.id !== 'string'
      || !/^[A-Za-z0-9_-]{1,128}$/.test(participant.id)) {
    return null;
  }
  return `${participant.isGuest === true ? 'guest' : 'member'}:${participant.id}`;
}

const SENT_KEY = 'meetingCompanion.sent';

class AppState {
  constructor() {
    this.meeting = structuredClone(SAMPLE_DATA.meeting);
    this.club = structuredClone(SAMPLE_DATA.club);
    this.meetingSyncStatus = 'loaded';
    this.meetingSyncMessage = '';
    this.meetingRevision = 0;
    this.meetingGeneration = 0;
    this.meetingExists = true;
    this.votes = [];
    this.currentPage = 'home';
    this.pageParams = {};
    this.draftGeneration = null;
    this.clearDrafts();
  }

  // What this browser already sent in the current meeting. It stays after a refresh,
  // so nobody votes or sends feedback twice by accident. It is not a security check.
  readSent() {
    try {
      const sent = JSON.parse(window.localStorage.getItem(SENT_KEY));
      if (sent?.meetingGeneration === this.draftGeneration) {
        return { votes: { ...sent.votes }, feedback: { ...sent.feedback } };
      }
    } catch (error) {
      // Storage can be blocked or damaged. The page then remembers only until a refresh.
    }
    return { votes: {}, feedback: {} };
  }

  rememberSent(type, id, value, meetingGeneration) {
    // An answer that arrives after a reset belongs to the previous meeting.
    if (meetingGeneration !== this.draftGeneration) return;
    const sent = this.readSent();
    sent[type][id] = value;
    try {
      window.localStorage.setItem(SENT_KEY, JSON.stringify({ meetingGeneration, ...sent }));
    } catch (error) {
      // See readSent.
    }
  }

  // What an attendee has written or chosen, and what was sent. Unsent text and choices
  // are kept only in memory.
  clearDrafts() {
    this.feedbackDraft = {
      entries: {}, sent: {}, errors: {}, includeName: false, senderName: '', sending: false, message: '', failed: false,
    };
    this.voteDraft = { choices: {}, saved: {}, errors: {}, sending: false, message: '', failed: false };
  }

  beginMeetingSync(clearCurrentMeeting = false) {
    this.meetingSyncStatus = 'loading';
    this.meetingSyncMessage = '';
    if (clearCurrentMeeting) {
      this.meeting = {
        status: 'ready',
        preparedSpeakers: [],
        toastmaster: null,
        topicsmaster: null,
        generalEvaluator: null,
        evaluators: [],
        tableTopicsParticipants: [],
        votingClosed: false,
        bestSpeaker: null,
        bestEvaluator: null,
        bestTableTopics: null,
      };
      this.meetingRevision = 0;
      this.meetingGeneration = 0;
      this.meetingExists = false;
    }
  }

  applyMeetingSnapshot(snapshot) {
    // A new generation is a different meeting, so old drafts no longer apply.
    const generation = snapshot.meetingGeneration || 0;
    if (this.draftGeneration !== generation) {
      this.draftGeneration = generation;
      this.clearDrafts();
      const { votes, feedback } = this.readSent();
      this.voteDraft.saved = votes;
      this.voteDraft.choices = { ...votes };
      this.feedbackDraft.sent = feedback;
    }
    this.meeting = structuredClone({
      status: snapshot.meeting.status,
      preparedSpeakers: snapshot.meeting.preparedSpeakers,
      toastmaster: snapshot.meeting.toastmaster,
      topicsmaster: snapshot.meeting.topicsmaster,
      generalEvaluator: snapshot.meeting.generalEvaluator,
      evaluators: snapshot.meeting.evaluators,
      tableTopicsParticipants: snapshot.meeting.tableTopicsParticipants,
      votingClosed: snapshot.meeting.votingClosed === true,
      bestSpeaker: snapshot.meeting.bestSpeaker ?? null,
      bestEvaluator: snapshot.meeting.bestEvaluator ?? null,
      bestTableTopics: snapshot.meeting.bestTableTopics ?? null,
    });
    this.meetingRevision = snapshot.revision;
    this.meetingGeneration = snapshot.meetingGeneration || 0;
    this.meetingExists = snapshot.exists;
    this.meetingSyncStatus = 'loaded';
    this.meetingSyncMessage = '';
  }

  failMeetingSync(message) {
    this.meetingSyncStatus = 'error';
    this.meetingSyncMessage = message;
  }

  startMeeting() {
    this.meeting.status = 'active';
  }

  finishMeeting() {
    this.meeting.status = 'finished';
  }

  resetMeeting() {
    this.meeting = {
      ...this.meeting,
      status: 'ready',
      preparedSpeakers: [],
      toastmaster: null,
      topicsmaster: null,
      generalEvaluator: null,
      evaluators: [],
      tableTopicsParticipants: [],
      votingClosed: false,
      bestSpeaker: null,
      bestEvaluator: null,
      bestTableTopics: null,
    };
    this.votes = [];
  }

  // state.votes holds the current meeting's votes, loaded only for admins.
  getVoteResults() {
    return Object.fromEntries(this.getVotingCategories().map((category) => [category.id, {
      category,
      votes: Object.fromEntries(category.candidates.map((candidate) => [candidate.participantId, {
        candidate,
        count: this.votes.filter((vote) =>
          vote.category === category.id && vote.participantId === candidate.participantId
        ).length,
      }])),
    }]));
  }

  // One list of participant IDs per award: several for a tie, none without votes.
  getWinners() {
    return Object.fromEntries(Object.values(this.getVoteResults()).map(({ category, votes }) => {
      const candidates = Object.values(votes);
      const most = Math.max(0, ...candidates.map(({ count }) => count));
      return [category.winnerField, candidates
        .filter(({ count }) => most > 0 && count === most)
        .map(({ candidate }) => candidate.participantId)];
    }));
  }

  // The saved winners of an award, or null until they are saved.
  getSavedWinners({ winnerField, candidates }) {
    const winners = this.meeting[winnerField];
    return Array.isArray(winners)
      ? candidates.filter(({ participantId }) => winners.includes(participantId))
      : null;
  }

  getFeedbackRecipients() {
    const roles = [
      ...this.meeting.preparedSpeakers.map((member) => ({ ...member, role: 'Prepared Speaker' })),
      ...[
        [this.meeting.toastmaster, 'Toastmaster'],
        [this.meeting.topicsmaster, 'Topicsmaster'],
        [this.meeting.generalEvaluator, 'General Evaluator'],
        ...this.meeting.evaluators.map((member, index) => [
          member, `Evaluator for ${this.meeting.preparedSpeakers[index]?.name}`,
        ]),
      ].filter(([member]) => member).map(([member, role]) => ({ ...member, role })),
    ];
    return roles
      .map((member) => ({
        ...member,
        participantId: canonicalParticipantId(member),
      }))
      .filter((member) => member.participantId)
      // Someone with several roles appears once, with all of them.
      .filter((member, index, recipients) =>
        recipients.findIndex((other) => other.participantId === member.participantId) === index
      )
      .map((member) => ({
        ...member,
        role: roles
          .filter((other) => canonicalParticipantId(other) === member.participantId)
          .map(({ role }) => role)
          .join(', '),
      }));
  }

  getVotingCategories() {
    const candidates = [
      this.meeting.preparedSpeakers,
      this.meeting.evaluators,
      this.meeting.tableTopicsParticipants,
    ];
    return SAMPLE_DATA.votingCategories.map((category, index) => ({
      id: category.id,
      name: category.name,
      winnerField: category.winnerField,
      candidates: candidates[index].filter(Boolean).map((candidate) => ({
        ...candidate,
        participantId: canonicalParticipantId(candidate),
      })),
    }));
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

// Global state instance
const state = new AppState();
