class FeedbackServiceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'FeedbackServiceError';
    this.code = code;
  }
}

class FeedbackService {
  constructor(firebaseServices) {
    this.firebaseServices = firebaseServices;
  }

  createRequestId() {
    const cryptoApi = window.crypto;
    if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
      return cryptoApi.randomUUID();
    }
    if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      cryptoApi.getRandomValues(bytes);
      const requestId = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
      if (/^[A-Za-z0-9_-]{16,128}$/.test(requestId)) return requestId;
    }
    throw new FeedbackServiceError(
      'secure-random-unavailable',
      'Secure retry protection is unavailable in this browser. Your text was preserved. Please use an up-to-date browser and retry.'
    );
  }

  validateText(positive, improvement, senderName, includeName) {
    const cleanPositive = typeof positive === 'string' ? positive.trim() : '';
    const cleanImprovement = typeof improvement === 'string' ? improvement.trim() : '';
    const cleanSender = includeName && typeof senderName === 'string' ? senderName.trim() : null;
    if (!cleanPositive && !cleanImprovement) {
      throw new FeedbackServiceError('invalid-feedback', 'Add a worked-well or improvement comment.');
    }
    if (cleanPositive.length > 2000 || cleanImprovement.length > 2000) {
      throw new FeedbackServiceError('invalid-feedback', 'Keep each feedback field to 2000 characters or fewer.');
    }
    if (includeName && (!cleanSender || cleanSender.length > 120)) {
      throw new FeedbackServiceError('invalid-feedback', 'Enter a name of 120 characters or fewer.');
    }
    return { positive: cleanPositive, improvement: cleanImprovement, senderName: cleanSender };
  }

  async submit(payload) {
    const endpoint = this.firebaseServices?.feedbackEndpoint;
    if (!endpoint) {
      throw new FeedbackServiceError(
        'unavailable',
        'Persistent feedback is not available yet. Keep this message and try again after the feedback endpoint is deployed.'
      );
    }
    let response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (error) {
      throw new FeedbackServiceError(
        'network-request-failed',
        'Could not submit feedback. Your text was preserved. Check your connection and retry.'
      );
    }
    let body = {};
    try {
      body = await response.json();
    } catch (error) {
      body = {};
    }
    if (!response.ok) {
      throw new FeedbackServiceError(
        body.code || 'submission-failed',
        body.message || 'Feedback was not submitted. Your text was preserved. Please retry.'
      );
    }
    if (body.success !== true || typeof body.feedbackId !== 'string') {
      throw new FeedbackServiceError(
        'submission-failed',
        'The server did not confirm persistence. Your text was preserved. Please retry.'
      );
    }
    return body;
  }
}

const feedbackService = new FeedbackService(window.firebaseServices);
