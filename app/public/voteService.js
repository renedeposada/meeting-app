class VoteServiceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'VoteServiceError';
    this.code = code;
  }
}

const VOTER_TOKEN_KEY = 'meetingCompanion.voterToken';

class VoteService {
  constructor(firebaseServices, authService, createToken) {
    this.firebaseServices = firebaseServices;
    this.authService = authService;
    this.createToken = createToken;
    this.voterToken = null;
  }

  // A random value kept in this browser, so voting again replaces the earlier vote.
  // It does not identify the person and is never stored with the vote.
  getVoterToken() {
    if (this.voterToken) return this.voterToken;
    let stored = null;
    try {
      stored = window.localStorage.getItem(VOTER_TOKEN_KEY);
    } catch (error) {
      stored = null;
    }
    this.voterToken = /^[A-Za-z0-9_-]{16,128}$/.test(stored || '') ? stored : this.createToken();
    try {
      window.localStorage.setItem(VOTER_TOKEN_KEY, this.voterToken);
    } catch (error) {
      // Private browsing can block storage. The token then lasts until a refresh.
    }
    return this.voterToken;
  }

  async submit({ category, participantId, meetingGeneration }) {
    const endpoint = this.firebaseServices?.voteEndpoint;
    if (!endpoint) {
      throw new VoteServiceError('unavailable', 'Voting is not available yet. Please try again later.');
    }
    const payload = {
      clubId: this.firebaseServices.clubId,
      meetingGeneration,
      category,
      participantId,
      voterToken: this.getVoterToken(),
    };
    let response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (error) {
      throw new VoteServiceError(
        'network-request-failed',
        'Your vote was not submitted. Check your connection and try again.'
      );
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.success !== true) {
      throw new VoteServiceError(
        body.code || 'submission-failed',
        body.message || 'Your vote was not submitted. Please try again.'
      );
    }
  }

  async listVotes(meetingGeneration) {
    const userId = this.authService?.user?.uid;
    if (this.authService?.status !== 'authorized'
        || !userId
        || this.firebaseServices?.auth?.currentUser?.uid !== userId) {
      throw new VoteServiceError('unauthorized', 'Your Club Admin session is no longer active. Sign in again.');
    }
    if (!this.firebaseServices.status?.firestore || !this.firebaseServices.firestore) {
      throw new VoteServiceError('unavailable', 'Votes are temporarily unavailable.');
    }
    try {
      const snapshot = await this.firebaseServices.firestore
        .collection(`clubs/${this.firebaseServices.clubId}/votes`)
        .where('meetingGeneration', '==', meetingGeneration)
        .get();
      return snapshot.docs.map((document) => {
        const { category, participantId } = document.data();
        return { category, participantId };
      });
    } catch (error) {
      console.error('[Vote service] Could not load votes.', error);
      throw new VoteServiceError('failed', 'Could not load the votes. Check your connection and try again.');
    }
  }
}

const voteService = new VoteService(
  window.firebaseServices,
  window.adminAuth,
  () => feedbackService.createRequestId()
);
