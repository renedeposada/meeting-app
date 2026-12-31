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

class AppState {
  constructor() {
    this.meeting = structuredClone(SAMPLE_DATA.meeting);
    this.club = structuredClone(SAMPLE_DATA.club);
    this.meetingSyncStatus = 'loaded';
    this.meetingSyncMessage = '';
    this.meetingRevision = 0;
    this.meetingGeneration = 0;
    this.meetingExists = true;
    this.feedback = [];
    this.votes = [];
    this.currentPage = 'home';
    this.pageParams = {};
    this.nextId = 0;
    this.clearDrafts();
  }

  // What an attendee has written or chosen, and what was sent. Kept only in memory.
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
    if (this.meetingGeneration && this.meetingGeneration !== snapshot.meetingGeneration) this.clearDrafts();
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

  createId() {
    this.nextId += 1;
    return `local-${this.nextId}`;
  }

  submitFeedback(recipientId, wellWorked, improve, senderName = null) {
    this.feedback.push({
      id: Date.now(),
      recipientId,
      recipientName: this.getFeedbackRecipients().find((recipient) => recipient.id === recipientId)?.name,
      wellWorked,
      improve,
      senderName: senderName || null,
      timestamp: new Date(),
    });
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
    this.feedback = [];
    this.votes = [];
  }

  clearLocalActivity() {
    this.feedback = [];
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

  getFeedbackByRecipient() {
    const feedbackByRecipient = {};
    this.getFeedbackRecipients().forEach((recipient) => {
      feedbackByRecipient[recipient.id] = this.feedback.filter(
        (f) => f.recipientId === recipient.id
      );
    });
    return feedbackByRecipient;
  }

  getFeedbackRecipients() {
    const roles = [
      ...this.meeting.preparedSpeakers.map((member) => ({ ...member, role: 'Prepared Speaker' })),
      ...[
        [this.meeting.toastmaster, 'Toastmaster'],
        [this.meeting.topicsmaster, 'Topicsmaster'],
        [this.meeting.generalEvaluator, 'General Evaluator'],
      ].filter(([member]) => member).map(([member, role]) => ({ ...member, role })),
    ];
    return roles
      .map((member) => ({
        ...member,
        participantId: canonicalParticipantId(member),
      }))
      .filter((member) => member.participantId)
      .filter((member, index, recipients) =>
        recipients.findIndex((other) => other.participantId === member.participantId) === index
      );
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
      candidates: candidates[index].map((candidate) => ({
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
