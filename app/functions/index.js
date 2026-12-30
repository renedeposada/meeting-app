import crypto from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { onRequest } from 'firebase-functions/v2/https';

initializeApp();
const db = getFirestore();

const CLUB_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const RECIPIENT_ID_PATTERN = /^(member|guest):[A-Za-z0-9_-]{1,128}$/;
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
const RETRY_RETENTION_MS = 24 * 60 * 60 * 1000;
const MAX_REQUEST_BYTES = 16 * 1024;

const PUBLIC_ERRORS = new Map([
  ['invalid-json', ['invalid-json', 'The submitted JSON is invalid.', 400]],
  ['unsupported-media-type', ['unsupported-media-type', 'Use application/json.', 415]],
  ['payload-too-large', ['payload-too-large', 'The feedback submission is too large.', 413]],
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

function submissionError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function recipientReferenceId(recipientId) {
  const [namespace, id] = recipientId.split(':');
  return { namespace, id };
}

export async function processSubmission(payload, ip = 'unknown', firestore = db) {
  const input = validateSubmission(payload);
  const requestHash = crypto
    .createHash('sha256')
    .update(`${input.clubId}:${input.meetingGeneration}:${input.requestId}`)
    .digest('hex');
  const payloadHash = crypto
    .createHash('sha256')
    .update(JSON.stringify({
      meetingGeneration: input.meetingGeneration,
      recipientId: input.recipientId,
      positive: input.positive,
      improvement: input.improvement,
      senderName: input.senderName,
    }))
    .digest('hex');
  const requestRef = firestore
    .doc(`clubs/${input.clubId}/feedbackRequests/${requestHash}`);
  const meetingRef = firestore.doc(`clubs/${input.clubId}/publicMeeting/current`);
  const ipHash = crypto.createHash('sha256')
    .update(ip || 'unknown')
    .digest('hex');
  const rateRef = firestore.doc(
    `clubs/${input.clubId}/feedbackRateLimits/${ipHash}`
  );

  return firestore.runTransaction(async (transaction) => {
    const [requestSnapshot, meetingSnapshot, rateSnapshot] = await Promise.all([
      transaction.get(requestRef),
      transaction.get(meetingRef),
      transaction.get(rateRef),
    ]);
    if (requestSnapshot.exists) {
      const previous = requestSnapshot.data();
      if (previous.feedbackId
          && previous.payloadHash === payloadHash
          && previous.meetingGeneration === input.meetingGeneration) {
        return {
          success: true,
          feedbackId: previous.feedbackId,
          duplicate: true,
        };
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

    const eligibleReferenceIds = [
      ...(meeting.preparedSpeakers || []),
      meeting.toastmaster,
      meeting.topicsmaster,
      meeting.generalEvaluator,
    ].filter(Boolean);
    const { namespace, id } = recipientReferenceId(input.recipientId);
    let recipientReference = null;
    for (const referenceId of eligibleReferenceIds) {
      if (typeof referenceId !== 'string') continue;
      const participantSnapshot = await transaction.get(
        firestore.doc(
          `clubs/${input.clubId}/publicMeeting/current/participants/${referenceId}`
        )
      );
      if (participantSnapshot.exists) {
        const participant = participantSnapshot.data();
        const expectedNamespace = namespace === 'member' ? 'member:' : 'guest:';
        if (participant.participantId === `${expectedNamespace}${id}`
            && participant.meetingRevision === meeting.revision
            && ['Prepared Speaker', 'Toastmaster', 'Topicsmaster', 'General Evaluator']
              .includes(participant.meetingRole)) {
          recipientReference = referenceId;
          break;
        }
      }
    }
    if (!recipientReference) {
      throw submissionError('ineligible-recipient', 'This recipient is not eligible for written feedback.');
    }

    const now = Timestamp.now();
    let rateCount = 1;
    if (rateSnapshot.exists) {
      const rate = rateSnapshot.data();
      const windowStart = rate.windowStartAt?.toMillis?.();
      if (typeof windowStart === 'number'
          && now.toMillis() - windowStart < RATE_LIMIT_WINDOW_MS) {
        rateCount = (typeof rate.count === 'number' ? rate.count : 0) + 1;
      }
    }
    if (rateCount > RATE_LIMIT_MAX_REQUESTS) {
      throw submissionError('rate-limited', 'Too many feedback submissions. Please wait and retry.');
    }

    const feedbackId = `feedback_${crypto.randomBytes(18).toString('hex')}`;
    const feedbackRef = firestore.doc(
      `clubs/${input.clubId}/feedback/${feedbackId}`
    );
    const retryExpiresAt = Timestamp.fromMillis(
      now.toMillis() + RETRY_RETENTION_MS
    );
    transaction.set(feedbackRef, {
      clubId: input.clubId,
      meetingGeneration: input.meetingGeneration,
      recipientId: recipientReference,
      positive: input.positive,
      improvement: input.improvement,
      senderName: input.senderName,
      createdAt: FieldValue.serverTimestamp(),
      deliveryStatus: 'pending',
    });
    transaction.set(requestRef, {
      feedbackId,
      meetingGeneration: input.meetingGeneration,
      payloadHash,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: retryExpiresAt,
    });
    transaction.set(rateRef, {
      count: rateCount,
      windowStartAt: rateSnapshot.exists
        && typeof rateSnapshot.data().windowStartAt?.toMillis === 'function'
        && now.toMillis() - rateSnapshot.data().windowStartAt.toMillis() < RATE_LIMIT_WINDOW_MS
        ? rateSnapshot.data().windowStartAt
        : now,
      expiresAt: Timestamp.fromMillis(now.toMillis() + RATE_LIMIT_WINDOW_MS),
    });
    return { success: true, feedbackId, duplicate: false };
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
      throw submissionError('payload-too-large', 'The feedback submission is too large.');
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

function publicError(error) {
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
      message: 'Feedback could not be submitted. Please try again.',
    },
  };
}

export const submitFeedback = onRequest(
  {
    region: 'us-central1',
    cors: false,
    maxInstances: 5,
    minInstances: 0,
    memoryMiB: 256,
    timeoutSeconds: 10,
    concurrency: 80,
  },
  async (request, response) => {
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
      const result = publicError(error);
      response.status(result.status).json(result.body);
      return;
    }
    try {
      const ip = request.headers['x-forwarded-for']?.split(',')[0]?.trim()
        || request.ip
        || 'unknown';
      const result = await processSubmission(payload, ip);
      response.status(200).json(result);
    } catch (error) {
      if (!PUBLIC_ERRORS.has(error.code)) {
        console.error('Feedback submission failed.', {
          code: typeof error.code === 'string' ? error.code : 'unknown',
        });
      }
      const result = publicError(error);
      response.status(result.status).json(result.body);
    }
  }
);
