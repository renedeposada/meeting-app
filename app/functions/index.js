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
const rateBuckets = new Map();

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

function enforceRateLimit(ip) {
  const now = Date.now();
  const key = ip || 'unknown';
  const entries = (rateBuckets.get(key) || []).filter((time) => now - time < 10 * 60 * 1000);
  if (entries.length >= 30) {
    throw submissionError('rate-limited', 'Too many feedback submissions. Please wait and retry.');
  }
  entries.push(now);
  rateBuckets.set(key, entries);
}

function recipientReferenceId(recipientId) {
  const [namespace, id] = recipientId.split(':');
  return { namespace, id };
}

export async function processSubmission(payload, ip = 'unknown', firestore = db) {
  enforceRateLimit(ip);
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

  return firestore.runTransaction(async (transaction) => {
    const [requestSnapshot, meetingSnapshot] = await Promise.all([
      transaction.get(requestRef),
      transaction.get(meetingRef),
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

    const feedbackId = `feedback_${crypto.randomBytes(18).toString('hex')}`;
    const feedbackRef = firestore.doc(
      `clubs/${input.clubId}/feedback/${feedbackId}`
    );
    transaction.set(feedbackRef, {
      clubId: input.clubId,
      meetingGeneration: input.meetingGeneration,
      recipientId: recipientReference,
      positive: input.positive,
      improvement: input.improvement,
      senderName: input.senderName,
      createdAt: Timestamp.now(),
      deliveryStatus: 'pending',
    });
    transaction.set(requestRef, {
      feedbackId,
      meetingGeneration: input.meetingGeneration,
      payloadHash,
      createdAt: Timestamp.now(),
    });
    return { success: true, feedbackId, duplicate: false };
  });
}

export const submitFeedback = onRequest(
  { region: 'us-central1', cors: true, maxInstances: 10 },
  async (request, response) => {
    response.set('Cache-Control', 'no-store');
    if (request.method !== 'POST') {
      response.status(405).json({ code: 'method-not-allowed', message: 'Use POST.' });
      return;
    }
    try {
      const ip = request.headers['x-forwarded-for']?.split(',')[0]?.trim()
        || request.ip
        || 'unknown';
      const result = await processSubmission(request.body, ip);
      response.status(200).json(result);
    } catch (error) {
      const code = error.code || 'submission-failed';
      const status = code === 'meeting-not-active'
        || code === 'missing-meeting'
        || code === 'stale-generation'
        ? 409
        : code === 'rate-limited'
          ? 429
          : code === 'invalid-request'
            || code === 'invalid-club'
            || code === 'invalid-generation'
            || code === 'invalid-recipient'
            || code === 'invalid-feedback'
            || code === 'invalid-sender'
            || code === 'unexpected-fields'
            ? 400
            : code === 'ineligible-recipient'
              ? 422
              : 500;
      response.status(status).json({
        code,
        message: error.message || 'Feedback could not be submitted.',
      });
    }
  }
);
