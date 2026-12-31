import crypto from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { onRequest } from 'firebase-functions/v2/https';

initializeApp();
const db = getFirestore();

const CLUB_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const RECIPIENT_ID_PATTERN = /^member:[A-Za-z0-9_-]{1,128}$/;
const CANDIDATE_ID_PATTERN = /^(member|guest):[A-Za-z0-9_-]{1,128}$/;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const ALLOWED_FIELDS = new Set([
  'clubId',
  'meetingGeneration',
  'recipientId',
  'positive',
  'improvement',
  'senderName',
  'requestId',
]);
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 60;
// Higher than feedback: a whole club can share one Wi-Fi address and cast three votes each.
const VOTE_RATE_LIMIT_MAX_REQUESTS = 300;
const MAX_REQUEST_BYTES = 16 * 1024;

const VOTE_FIELDS = new Set([
  'clubId',
  'meetingGeneration',
  'category',
  'participantId',
  'voterToken',
]);
const VOTE_CATEGORIES = new Map([
  ['best-speaker', { list: 'preparedSpeakers', roleKey: 'prepared_speaker' }],
  ['best-evaluator', { list: 'evaluators', roleKey: 'evaluator' }],
  ['best-table-topics', { list: 'tableTopicsParticipants', roleKey: 'table_topics_speaker' }],
]);

const PUBLIC_ERRORS = new Map([
  ['invalid-json', ['invalid-json', 'The submitted JSON is invalid.', 400]],
  ['unsupported-media-type', ['unsupported-media-type', 'Use application/json.', 415]],
  ['payload-too-large', ['payload-too-large', 'The submission is too large.', 413]],
  ['method-not-allowed', ['method-not-allowed', 'Use POST.', 405]],
  ['cors-not-allowed', ['cors-not-allowed', 'The request origin is not allowed.', 403]],
  ['invalid-feedback', ['invalid-feedback', null, 400]],
  ['unexpected-fields', ['unexpected-fields', null, 400]],
  ['invalid-club', ['invalid-club', null, 400]],
  ['invalid-generation', ['invalid-generation', null, 400]],
  ['invalid-recipient', ['invalid-recipient', null, 400]],
  ['invalid-request', ['invalid-request', null, 400]],
  ['invalid-sender', ['invalid-sender', null, 400]],
  ['rate-limited', ['rate-limited', null, 429]],
  ['missing-meeting', ['missing-meeting', null, 409]],
  ['meeting-not-active', ['meeting-not-active', null, 409]],
  ['stale-generation', ['stale-generation', null, 409]],
  ['ineligible-recipient', ['ineligible-recipient', null, 422]],
  ['invalid-vote', ['invalid-vote', null, 400]],
  ['voting-closed', ['voting-closed', null, 409]],
  ['ineligible-candidate', ['ineligible-candidate', null, 422]],
]);

export function validateSubmission(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw submissionError('invalid-feedback', 'The submission is invalid.');
  }
  if (Object.keys(payload).some((field) => !ALLOWED_FIELDS.has(field))
      || Object.keys(payload).length !== ALLOWED_FIELDS.size) {
    throw submissionError('unexpected-fields', 'The submission contains unsupported fields.');
  }
  if (typeof payload.clubId !== 'string' || !CLUB_ID_PATTERN.test(payload.clubId)) {
    throw submissionError('invalid-club', 'The club is invalid.');
  }
  if (!Number.isSafeInteger(payload.meetingGeneration) || payload.meetingGeneration < 1) {
    throw submissionError('invalid-generation', 'The meeting generation is invalid.');
  }
  if (typeof payload.recipientId !== 'string'
      || !RECIPIENT_ID_PATTERN.test(payload.recipientId)) {
    throw submissionError('invalid-recipient', 'The feedback recipient is invalid.');
  }
  if (typeof payload.requestId !== 'string'
      || !REQUEST_ID_PATTERN.test(payload.requestId)) {
    throw submissionError('invalid-request', 'The retry identifier is invalid.');
  }
  const positive = typeof payload.positive === 'string' ? payload.positive.trim() : '';
  const improvement = typeof payload.improvement === 'string' ? payload.improvement.trim() : '';
  if (!positive && !improvement) {
    throw submissionError('invalid-feedback', 'Add at least one feedback comment.');
  }
  if (positive.length > 2000 || improvement.length > 2000) {
    throw submissionError('invalid-feedback', 'Keep each feedback field to 2000 characters or fewer.');
  }
  let senderName = null;
  if (payload.senderName !== null) {
    if (typeof payload.senderName !== 'string') {
      throw submissionError('invalid-sender', 'The sender name is invalid.');
    }
    senderName = payload.senderName.trim();
    if (!senderName || senderName.length > 120) {
      throw submissionError('invalid-sender', 'Enter a name of 120 characters or fewer.');
    }
  }
  return {
    clubId: payload.clubId,
    meetingGeneration: payload.meetingGeneration,
    recipientId: payload.recipientId,
    positive,
    improvement,
    senderName,
    requestId: payload.requestId,
  };
}

export function validateVote(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw submissionError('invalid-vote', 'The vote is invalid.');
  }
  if (Object.keys(payload).some((field) => !VOTE_FIELDS.has(field))
      || Object.keys(payload).length !== VOTE_FIELDS.size) {
    throw submissionError('unexpected-fields', 'The vote contains unsupported fields.');
  }
  if (typeof payload.clubId !== 'string' || !CLUB_ID_PATTERN.test(payload.clubId)) {
    throw submissionError('invalid-club', 'The club is invalid.');
  }
  if (!Number.isSafeInteger(payload.meetingGeneration) || payload.meetingGeneration < 1) {
    throw submissionError('invalid-generation', 'The meeting generation is invalid.');
  }
  if (!VOTE_CATEGORIES.has(payload.category)
      || typeof payload.participantId !== 'string'
      || !CANDIDATE_ID_PATTERN.test(payload.participantId)
      || typeof payload.voterToken !== 'string'
      || !REQUEST_ID_PATTERN.test(payload.voterToken)) {
    throw submissionError('invalid-vote', 'The vote is invalid.');
  }
  return payload;
}

function submissionError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function nextFeedbackRateLimit(snapshot) {
  const now = Timestamp.now();
  const saved = snapshot.exists ? snapshot.data() : {};
  const windowStart = saved.windowStartAt?.toMillis?.();
  const inWindow = typeof windowStart === 'number'
    && now.toMillis() - windowStart < RATE_LIMIT_WINDOW_MS;
  const count = (inWindow && typeof saved.count === 'number' ? saved.count : 0) + 1;
  if (count > RATE_LIMIT_MAX_REQUESTS) {
    throw submissionError('rate-limited', 'Too many feedback submissions. Please wait and retry.');
  }
  return {
    count,
    windowStartAt: inWindow ? saved.windowStartAt : now,
    expiresAt: Timestamp.fromMillis(now.toMillis() + RATE_LIMIT_WINDOW_MS),
  };
}

export async function processSubmission(payload, ip = 'unknown', firestore = db) {
  const input = validateSubmission(payload);
  const memberId = input.recipientId.slice('member:'.length);
  // The ID comes from the form's request ID, so a retry finds the saved feedback.
  const requestHash = sha256(`${input.clubId}:${input.meetingGeneration}:${input.requestId}`);
  const feedbackId = `feedback_${requestHash}`;
  const feedbackRef = firestore.doc(`clubs/${input.clubId}/feedback/${feedbackId}`);
  const meetingRef = firestore.doc(`clubs/${input.clubId}/publicMeeting/current`);
  const rateRef = firestore.doc(
    `clubs/${input.clubId}/feedbackRateLimits/${sha256(ip || 'unknown')}`
  );

  return firestore.runTransaction(async (transaction) => {
    const [feedbackSnapshot, meetingSnapshot, rateSnapshot] = await Promise.all([
      transaction.get(feedbackRef),
      transaction.get(meetingRef),
      transaction.get(rateRef),
    ]);
    if (feedbackSnapshot.exists) {
      const saved = feedbackSnapshot.data();
      if (saved.memberId === memberId
          && saved.positive === input.positive
          && saved.improvement === input.improvement
          && saved.senderName === input.senderName) {
        return { success: true, feedbackId, duplicate: true };
      }
      throw submissionError('invalid-request', 'This retry identifier belongs to another submission.');
    }
    if (!meetingSnapshot.exists) {
      throw submissionError('missing-meeting', 'The meeting is not active.');
    }
    const meeting = meetingSnapshot.data();
    if (meeting.status !== 'active') {
      throw submissionError('meeting-not-active', 'Feedback submissions are closed.');
    }
    if (meeting.meetingGeneration !== input.meetingGeneration) {
      throw submissionError('stale-generation', 'This meeting has changed. Reload the meeting and retry.');
    }

    const eligibleRoles = [
      ...(meeting.preparedSpeakers || []).map((id) => [id, 'Prepared Speaker']),
      [meeting.toastmaster, 'Toastmaster'],
      [meeting.topicsmaster, 'Topicsmaster'],
      [meeting.generalEvaluator, 'General Evaluator'],
    ];
    let recipientRole = null;
    for (const [referenceId, role] of eligibleRoles) {
      if (typeof referenceId !== 'string') continue;
      const participantSnapshot = await transaction.get(
        firestore.doc(
          `clubs/${input.clubId}/publicMeeting/current/participants/${referenceId}`
        )
      );
      if (participantSnapshot.exists) {
        const participant = participantSnapshot.data();
        if (participant.participantId === input.recipientId
            && participant.meetingRevision === meeting.revision) {
          recipientRole = role;
          break;
        }
      }
    }
    if (!recipientRole) {
      throw submissionError('ineligible-recipient', 'This recipient is not eligible for written feedback.');
    }

    const rateLimit = nextFeedbackRateLimit(rateSnapshot);

    transaction.set(feedbackRef, {
      clubId: input.clubId,
      meetingGeneration: input.meetingGeneration,
      memberId,
      role: recipientRole,
      positive: input.positive,
      improvement: input.improvement,
      senderName: input.senderName,
      createdAt: FieldValue.serverTimestamp(),
      deliveryStatus: 'pending',
    });
    transaction.set(rateRef, rateLimit);
    return { success: true, feedbackId, duplicate: false };
  });
}

export async function processVote(payload, ip = 'unknown', firestore = db) {
  const input = validateVote(payload);
  const { list, roleKey } = VOTE_CATEGORIES.get(input.category);
  // One vote per browser and category. The token is only used to build the ID.
  const voteId = `vote_${sha256(
    `${input.clubId}:${input.meetingGeneration}:${input.category}:${input.voterToken}`
  )}`;
  const voteRef = firestore.doc(`clubs/${input.clubId}/votes/${voteId}`);
  const meetingRef = firestore.doc(`clubs/${input.clubId}/publicMeeting/current`);
  // One counter per connection and 10-minute window. It is read before the transaction
  // and raised with increment(), so people voting at the same moment don't block each
  // other. A burst can pass the limit slightly, which is fine for an abuse limit.
  const windowStart = Math.floor(Date.now() / RATE_LIMIT_WINDOW_MS) * RATE_LIMIT_WINDOW_MS;
  const rateRef = firestore.doc(
    `clubs/${input.clubId}/feedbackRateLimits/vote_${sha256(ip || 'unknown')}_${windowStart}`
  );
  const rateSnapshot = await rateRef.get();
  if (rateSnapshot.exists && rateSnapshot.data().count >= VOTE_RATE_LIMIT_MAX_REQUESTS) {
    throw submissionError('rate-limited', 'Too many votes from this connection. Please wait and retry.');
  }

  return firestore.runTransaction(async (transaction) => {
    const meetingSnapshot = await transaction.get(meetingRef);
    if (!meetingSnapshot.exists) {
      throw submissionError('missing-meeting', 'The meeting is not active.');
    }
    const meeting = meetingSnapshot.data();
    if (meeting.status !== 'active' || meeting.votingClosed === true) {
      throw submissionError('voting-closed', 'Voting is closed.');
    }
    if (meeting.meetingGeneration !== input.meetingGeneration) {
      throw submissionError('stale-generation', 'This meeting has changed. Reload the meeting and retry.');
    }
    const referenceId = `participant_${roleKey}_${input.participantId.replace(':', '_')}`;
    if (!(meeting[list] || []).includes(referenceId)) {
      throw submissionError('ineligible-candidate', 'This person is no longer a candidate. Choose again.');
    }
    transaction.set(voteRef, {
      meetingGeneration: input.meetingGeneration,
      category: input.category,
      participantId: input.participantId,
    });
    transaction.set(rateRef, {
      count: FieldValue.increment(1),
      windowStartAt: Timestamp.fromMillis(windowStart),
      expiresAt: Timestamp.fromMillis(windowStart + RATE_LIMIT_WINDOW_MS),
    }, { merge: true });
    return { success: true };
  });
}

function getApprovedOrigins() {
  return (process.env.APPROVED_FEEDBACK_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function isAllowedCorsOrigin(origin) {
  if (!origin) return false;
  if (getApprovedOrigins().includes(origin)) return true;
  if (origin === 'https://renedeposada.github.io') return true;
  try {
    const url = new URL(origin);
    if (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)) {
      return true;
    }
    return url.protocol === 'https:'
      && (url.hostname.endsWith('.app.github.dev')
        || url.hostname.endsWith('.githubpreview.dev'));
  } catch {
    return false;
  }
}

export function validateHttpRequest(request) {
  if (request.method !== 'POST') {
    throw submissionError('method-not-allowed', 'Use POST.');
  }
  const contentType = String(request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    throw submissionError('unsupported-media-type', 'Use application/json.');
  }
  const rawBody = request.rawBody;
  if (rawBody) {
    const byteLength = Buffer.isBuffer(rawBody)
      ? rawBody.length
      : Buffer.byteLength(typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody));
    if (byteLength > MAX_REQUEST_BYTES) {
      throw submissionError('payload-too-large', 'The submission is too large.');
    }
  } else {
    const contentLength = Number(request.headers['content-length'] || 0);
    if (contentLength > MAX_REQUEST_BYTES) {
      throw submissionError('payload-too-large', 'The feedback submission is too large.');
    }
  }
  if (rawBody && Buffer.isBuffer(rawBody)) {
    try {
      return JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw submissionError('invalid-json', 'The submitted JSON is invalid.');
    }
  }
  if (typeof request.body === 'string') {
    try {
      return JSON.parse(request.body);
    } catch {
      throw submissionError('invalid-json', 'The submitted JSON is invalid.');
    }
  }
  if (!request.body || typeof request.body !== 'object' || Array.isArray(request.body)) {
    throw submissionError('invalid-json', 'The submitted JSON is invalid.');
  }
  return request.body;
}

function publicError(error, fallbackMessage) {
  const configured = PUBLIC_ERRORS.get(error.code);
  if (configured) {
    const [code, message, status] = configured;
    return {
      status,
      body: {
        code,
        message: message || error.message,
      },
    };
  }
  return {
    status: 500,
    body: {
      code: 'submission-failed',
      message: fallbackMessage,
    },
  };
}

const ENDPOINT_OPTIONS = {
  region: 'us-central1',
  cors: false,
  maxInstances: 5,
  minInstances: 0,
  memoryMiB: 256,
  timeoutSeconds: 10,
  concurrency: 80,
};

function submissionEndpoint(process, label) {
  const fallbackMessage = `${label} could not be submitted. Please try again.`;
  return onRequest(ENDPOINT_OPTIONS, async (request, response) => {
    response.set('Cache-Control', 'no-store');
    const origin = request.headers.origin;
    response.set('Vary', 'Origin');
    if (origin) {
      if (!isAllowedCorsOrigin(origin)) {
        response.status(403).json({
          code: 'cors-not-allowed',
          message: 'The request origin is not allowed.',
        });
        return;
      }
      response.set('Access-Control-Allow-Origin', origin);
      response.set('Access-Control-Allow-Headers', 'Content-Type');
      response.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    }
    if (request.method === 'OPTIONS') {
      response.status(204).send('');
      return;
    }
    let payload;
    try {
      payload = validateHttpRequest(request);
    } catch (error) {
      const result = publicError(error, fallbackMessage);
      response.status(result.status).json(result.body);
      return;
    }
    try {
      const ip = request.headers['x-forwarded-for']?.split(',')[0]?.trim()
        || request.ip
        || 'unknown';
      const result = await process(payload, ip);
      response.status(200).json(result);
    } catch (error) {
      if (!PUBLIC_ERRORS.has(error.code)) {
        console.error(`${label} submission failed.`, {
          code: typeof error.code === 'string' ? error.code : 'unknown',
        });
      }
      const result = publicError(error, fallbackMessage);
      response.status(result.status).json(result.body);
    }
  });
}

export const submitFeedback = submissionEndpoint(processSubmission, 'Feedback');
export const submitVote = submissionEndpoint(processVote, 'Your vote');
