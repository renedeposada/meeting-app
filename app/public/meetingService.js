const MEETING_STATUSES = new Set(['ready', 'active', 'finished']);
const PARTICIPANT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const PARTICIPANT_REFERENCE_PATTERN = /^participant_[A-Za-z0-9_-]{1,180}$/;
const MEETING_FIELDS = [
  'status',
  'preparedSpeakers',
  'toastmaster',
  'topicsmaster',
  'generalEvaluator',
  'evaluators',
  'tableTopicsParticipants',
  'votingClosed',
  'bestSpeaker',
  'bestEvaluator',
  'bestTableTopics',
  'revision',
  'meetingGeneration',
  'updatedAt',
];
// Missing in meetings saved by older versions.
const OPTIONAL_MEETING_FIELDS = new Set([
  'meetingGeneration', 'votingClosed', 'bestSpeaker', 'bestEvaluator', 'bestTableTopics',
]);
// Winner slots: null until voting closes, then a list of participant IDs.
const WINNER_FIELDS = {
  bestSpeaker: { list: 'preparedSpeakers', role: 'Prepared Speaker', max: 3 },
  bestEvaluator: { list: 'evaluators', role: 'Evaluator', max: 3 },
  bestTableTopics: { list: 'tableTopicsParticipants', role: 'Table Topics Speaker', max: 10, allowGuests: true },
};
const PARTICIPANT_FIELDS = [
  'participantId',
  'displayName',
  'isGuest',
  'meetingRevision',
];
const ROLE_KEYS = {
  'Prepared Speaker': 'prepared_speaker',
  Toastmaster: 'toastmaster',
  Topicsmaster: 'topicsmaster',
  'General Evaluator': 'general_evaluator',
  Evaluator: 'evaluator',
  'Table Topics Speaker': 'table_topics_speaker',
};

class MeetingServiceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MeetingServiceError';
    this.code = code;
  }
}

function meetingError(code, message) {
  return new MeetingServiceError(code, message);
}

function emptyMeetingConfiguration() {
  return {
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
}

function requireRecordFields(value, fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const expected = [...fields].sort();
  const keys = Object.keys(value).sort();
  return keys.length === expected.length
    && keys.every((key, index) => key === expected[index]);
}

function normalizeParticipant(value, role, allowGuest = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw meetingError('invalid-meeting', 'The meeting contains an invalid participant.');
  }
  const id = typeof value.id === 'string' ? value.id : '';
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  const isGuest = value.isGuest === true;
  if (!PARTICIPANT_ID_PATTERN.test(id)
      || !name
      || name.length > 120
      || name.includes('@')
      || (allowGuest ? typeof value.isGuest !== 'boolean' : isGuest)) {
    throw meetingError('invalid-meeting', 'The meeting contains an invalid participant.');
  }
  return {
    id,
    name,
    isGuest,
    role,
    participantId: `${isGuest ? 'guest' : 'member'}:${id}`,
  };
}

function normalizeParticipants(values, role, options = {}) {
  const { max = 25, allowGuests = false } = options;
  if (!Array.isArray(values) || values.length > max) {
    throw meetingError('invalid-meeting', 'The meeting contains too many or invalid participants.');
  }
  const participants = values.map((value) => normalizeParticipant(value, role, allowGuests));
  if (new Set(participants.map((participant) => participant.id)).size !== participants.length) {
    throw meetingError('invalid-meeting', 'A participant cannot appear more than once in the same role.');
  }
  return participants;
}

// One place per prepared speaker, in the same order: null when nobody evaluates them.
function normalizeEvaluators(values, speakers) {
  if (!Array.isArray(values) || values.length > speakers.length) {
    throw meetingError('invalid-meeting', 'Each evaluator needs a prepared speaker.');
  }
  normalizeParticipants(values.filter(Boolean), 'Evaluator');
  return speakers.map((_, index) => (
    values[index] ? normalizeParticipant(values[index], 'Evaluator') : null
  ));
}

function normalizeMeetingConfiguration(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || !MEETING_STATUSES.has(value.status)) {
    throw meetingError('invalid-meeting', 'The meeting configuration is invalid.');
  }
  const preparedSpeakers = normalizeParticipants(value.preparedSpeakers, 'Prepared Speaker', { max: 3 });
  const meeting = {
    status: value.status,
    preparedSpeakers,
    toastmaster: value.toastmaster
      ? normalizeParticipant(value.toastmaster, 'Toastmaster')
      : null,
    topicsmaster: value.topicsmaster
      ? normalizeParticipant(value.topicsmaster, 'Topicsmaster')
      : null,
    generalEvaluator: value.generalEvaluator
      ? normalizeParticipant(value.generalEvaluator, 'General Evaluator')
      : null,
    evaluators: normalizeEvaluators(value.evaluators, preparedSpeakers),
    tableTopicsParticipants: normalizeParticipants(
      value.tableTopicsParticipants,
      'Table Topics Speaker',
      { max: 10, allowGuests: true }
    ),
    // Finishing the meeting always closes voting too.
    votingClosed: value.status === 'finished'
      || (value.status === 'active' && value.votingClosed === true),
  };
  Object.entries(WINNER_FIELDS).forEach(([field, { list }]) => {
    meeting[field] = normalizeWinners(value[field], meeting[list], meeting.votingClosed);
  });
  return meeting;
}

function normalizeWinners(value, candidates, votingClosed) {
  if (value === null || value === undefined) return null;
  if (!votingClosed || !Array.isArray(value) || new Set(value).size !== value.length) {
    throw meetingError('invalid-meeting', 'The meeting winners are invalid.');
  }
  if (!value.every((id) => candidates.some((candidate) => candidate?.participantId === id))) {
    throw meetingError('invalid-meeting', 'A saved winner must keep their role until the meeting is reset.');
  }
  return [...value];
}

function serializeWinners(meeting) {
  return Object.fromEntries(Object.entries(WINNER_FIELDS).map(([field, { list, role }]) => [
    field,
    meeting[field] && meeting[field].map((id) => participantReferenceId(
      meeting[list].find((candidate) => candidate?.participantId === id),
      role
    )),
  ]));
}

function parseWinners(value) {
  return Object.fromEntries(Object.entries(WINNER_FIELDS).map(([field, { role, max, allowGuests }]) => [
    field,
    value[field] === null || value[field] === undefined
      ? null
      : normalizeReferenceList(value[field], max, role, allowGuests)
        .map((id) => id.slice(`participant_${ROLE_KEYS[role]}_`.length).replace('_', ':')),
  ]));
}

function namespaceParticipant(participant) {
  return `${participant.isGuest ? 'guest' : 'member'}:${participant.id}`;
}

function participantReferenceId(participant, role) {
  const roleKey = ROLE_KEYS[role];
  const namespace = participant.isGuest ? 'guest' : 'member';
  return `participant_${roleKey}_${namespace}_${participant.id}`;
}

function publicParticipantDocument(participant, revision) {
  return {
    participantId: namespaceParticipant(participant),
    displayName: participant.name,
    isGuest: participant.isGuest,
    meetingRevision: revision,
  };
}

function serializeMeeting(meeting, revision) {
  const participants = [];
  const reference = (participant, role) => {
    if (!participant) return null;
    const id = participantReferenceId(participant, role);
    participants.push({
      id,
      data: publicParticipantDocument(participant, revision),
    });
    return id;
  };
  const references = (values, role) => values.map((participant) => reference(participant, role));
  return {
    data: {
      status: meeting.status,
      preparedSpeakers: references(meeting.preparedSpeakers, 'Prepared Speaker'),
      toastmaster: reference(meeting.toastmaster, 'Toastmaster'),
      topicsmaster: reference(meeting.topicsmaster, 'Topicsmaster'),
      generalEvaluator: reference(meeting.generalEvaluator, 'General Evaluator'),
      evaluators: references(meeting.evaluators, 'Evaluator'),
      tableTopicsParticipants: references(meeting.tableTopicsParticipants, 'Table Topics Speaker'),
      votingClosed: meeting.votingClosed,
      ...serializeWinners(meeting),
      revision,
    },
    participants,
  };
}

function normalizeReference(value, role, allowGuests = false) {
  const rolePrefix = `participant_${ROLE_KEYS[role]}_`;
  const memberPrefix = `${rolePrefix}member_`;
  const guestPrefix = `${rolePrefix}guest_`;
  const isMemberReference = typeof value === 'string'
    && value.startsWith(memberPrefix)
    && PARTICIPANT_ID_PATTERN.test(value.slice(memberPrefix.length));
  const isGuestReference = allowGuests
    && typeof value === 'string'
    && value.startsWith(guestPrefix)
    && PARTICIPANT_ID_PATTERN.test(value.slice(guestPrefix.length));
  if (!PARTICIPANT_REFERENCE_PATTERN.test(value || '')
      || (!isMemberReference && !isGuestReference)) {
    throw meetingError('invalid-meeting', 'The public meeting contains an invalid participant reference.');
  }
  return value;
}

function normalizeReferenceList(values, maximum, role, allowGuests = false, allowEmpty = false) {
  if (!Array.isArray(values) || values.length > maximum) {
    throw meetingError('invalid-meeting', 'The public meeting contains too many participants.');
  }
  const references = values.map((value) => (
    value === null && allowEmpty ? null : normalizeReference(value, role, allowGuests)
  ));
  const filled = references.filter(Boolean);
  if (new Set(filled).size !== filled.length) {
    throw meetingError('invalid-meeting', 'The public meeting contains a duplicate participant.');
  }
  return references;
}

function parseMeetingReferences(value) {
  if (!value
      || typeof value !== 'object'
      || Array.isArray(value)
      || !MEETING_FIELDS.every((field) => OPTIONAL_MEETING_FIELDS.has(field) || Object.hasOwn(value, field))
      || Object.keys(value).some((field) => !MEETING_FIELDS.includes(field))
      || !Number.isSafeInteger(value.revision)
      || value.revision < 1
      || (Object.hasOwn(value, 'meetingGeneration')
        && (!Number.isSafeInteger(value.meetingGeneration)
          || value.meetingGeneration < 1))
      || !(value.updatedAt instanceof Date || typeof value.updatedAt?.toDate === 'function')
      || !MEETING_STATUSES.has(value.status)) {
    throw meetingError('invalid-meeting', 'The current meeting configuration is invalid.');
  }
  return {
    revision: value.revision,
    meetingGeneration: value.meetingGeneration || 1,
    references: {
      preparedSpeakers: normalizeReferenceList(value.preparedSpeakers, 3, 'Prepared Speaker'),
      toastmaster: value.toastmaster === null
        ? null
        : normalizeReference(value.toastmaster, 'Toastmaster'),
      topicsmaster: value.topicsmaster === null
        ? null
        : normalizeReference(value.topicsmaster, 'Topicsmaster'),
      generalEvaluator: value.generalEvaluator === null
        ? null
        : normalizeReference(value.generalEvaluator, 'General Evaluator'),
      // Older meetings could have up to 10 evaluators without a speaker. Only the
      // ones that match a speaker are kept.
      evaluators: normalizeReferenceList(value.evaluators, 10, 'Evaluator', false, true),
      tableTopicsParticipants: normalizeReferenceList(
        value.tableTopicsParticipants,
        10,
        'Table Topics Speaker',
        true
      ),
    },
    votingClosed: value.votingClosed,
    winners: parseWinners(value),
    status: value.status,
  };
}

function participantFromDocument(
  value,
  referenceId,
  expectedRole,
  expectedRevision,
  allowGuests = false
) {
  // Older records also stored meetingRole. The meeting lists hold the role now.
  const { meetingRole: _legacyRole, ...record } = value || {};
  if (!requireRecordFields(record, PARTICIPANT_FIELDS)
      || typeof value.participantId !== 'string'
      || typeof value.displayName !== 'string'
      || typeof value.isGuest !== 'boolean'
      || !Number.isSafeInteger(value.meetingRevision)
      || value.meetingRevision !== expectedRevision) {
    throw meetingError('invalid-meeting', 'The public meeting contains an invalid participant.');
  }
  const namespace = value.isGuest ? 'guest:' : 'member:';
  if (!value.participantId.startsWith(namespace)
      || (!allowGuests && value.isGuest)
      || participantReferenceId({
        id: value.participantId.slice(namespace.length),
        isGuest: value.isGuest,
      }, expectedRole) !== referenceId) {
    throw meetingError('invalid-meeting', 'The public meeting contains an invalid participant.');
  }
  return normalizeParticipant({
    id: value.participantId.slice(namespace.length),
    name: value.displayName,
    isGuest: value.isGuest,
  }, expectedRole, allowGuests);
}

function participantListFromReferences(
  references,
  documents,
  role,
  revision,
  allowGuests = false
) {
  return references.map((referenceId) => {
    if (referenceId === null) return null;
    const record = documents.get(referenceId);
    if (!record) {
      throw meetingError('invalid-meeting', 'A current meeting participant is unavailable.');
    }
    return participantFromDocument(record, referenceId, role, revision, allowGuests);
  });
}

function hydrateMeeting(references, documents) {
  return normalizeMeetingConfiguration({
    ...references.winners,
    votingClosed: references.votingClosed,
    status: references.status,
    preparedSpeakers: participantListFromReferences(
      references.references.preparedSpeakers,
      documents,
      'Prepared Speaker',
      references.revision
    ),
    toastmaster: references.references.toastmaster
      ? participantFromDocument(
        documents.get(references.references.toastmaster),
        references.references.toastmaster,
        'Toastmaster',
        references.revision
      )
      : null,
    topicsmaster: references.references.topicsmaster
      ? participantFromDocument(
        documents.get(references.references.topicsmaster),
        references.references.topicsmaster,
        'Topicsmaster',
        references.revision
      )
      : null,
    generalEvaluator: references.references.generalEvaluator
      ? participantFromDocument(
        documents.get(references.references.generalEvaluator),
        references.references.generalEvaluator,
        'General Evaluator',
        references.revision
      )
      : null,
    evaluators: participantListFromReferences(
      references.references.evaluators.slice(0, references.references.preparedSpeakers.length),
      documents,
      'Evaluator',
      references.revision
    ),
    tableTopicsParticipants: participantListFromReferences(
      references.references.tableTopicsParticipants,
      documents,
      'Table Topics Speaker',
      references.revision,
      true
    ),
  });
}

function allReferences(references) {
  return [
    ...references.preparedSpeakers,
    references.toastmaster,
    references.topicsmaster,
    references.generalEvaluator,
    ...references.evaluators,
    ...references.tableTopicsParticipants,
  ].filter(Boolean);
}

function sameMeetingConfiguration(left, right) {
  return JSON.stringify(serializeMeeting(left, 1))
    === JSON.stringify(serializeMeeting(right, 1));
}

function samePublicParticipant(left, right) {
  return left && right
    && left.participantId === right.participantId
    && left.displayName === right.displayName
    && left.isGuest === right.isGuest
    && left.meetingRevision === right.meetingRevision;
}

class MeetingService {
  constructor(firebaseServices, firebaseSdk, authService) {
    this.firebaseServices = firebaseServices;
    this.firebaseSdk = firebaseSdk;
    this.authService = authService;
  }

  requireFirestore() {
    if (!this.firebaseServices?.status?.firestore || !this.firebaseServices.firestore) {
      throw meetingError('unavailable', 'Meeting information is temporarily unavailable.');
    }
    if (!this.firebaseServices.clubId || typeof this.firebaseServices.clubId !== 'string') {
      throw meetingError('unavailable', 'The club configuration is unavailable.');
    }
    return this.firebaseServices.firestore
      .doc(`clubs/${this.firebaseServices.clubId}/publicMeeting/current`);
  }

  participantCollection() {
    return this.requireFirestore().collection('participants');
  }

  requireAuthorizedAdmin() {
    const userId = this.authService?.user?.uid;
    const currentUserId = this.firebaseServices?.auth?.currentUser?.uid;
    if (this.authService?.status !== 'authorized'
        || !userId
        || currentUserId !== userId) {
      throw meetingError('unauthorized', 'You are not authorized to manage this meeting.');
    }
    return userId;
  }

  userFacingError(error, operation) {
    if (error instanceof MeetingServiceError) return error;
    const code = typeof error?.code === 'string'
      ? error.code.replace(/^firestore\//, '')
      : '';
    const messages = {
      'permission-denied': operation === 'read'
        ? 'Meeting information is unavailable. Please try again later.'
        : 'You are not authorized to manage this meeting.',
      unauthenticated: 'Your Admin sign-in session has expired. Sign in again.',
      unavailable: 'Could not connect to the meeting service. Check your connection and try again.',
      'deadline-exceeded': 'The meeting request timed out. Check your connection and try again.',
      'network-request-failed': 'Could not connect to the meeting service. Check your connection and try again.',
    };
    const message = messages[code] || messages[error?.code]
      || `Could not ${operation === 'read' ? 'load' : 'save'} the current meeting. Please try again.`;
    console.error(`[Meeting service] Could not ${operation} the current meeting.`, error);
    return meetingError(code || 'failed', message);
  }

  snapshotValue(snapshot) {
    return snapshot.data({ serverTimestamps: 'estimate' });
  }

  async hydrateSnapshot(snapshot) {
    if (!snapshot.exists) {
      return { meeting: emptyMeetingConfiguration(), revision: 0, meetingGeneration: 0, exists: false };
    }
    const parent = this.snapshotValue(snapshot);
    const references = parseMeetingReferences(parent);
    const uniqueReferences = [...new Set(allReferences(references.references))];
    const participantSnapshots = await Promise.all(uniqueReferences.map((id) => (
      this.participantCollection().doc(id).get()
    )));
    const documents = new Map();
    participantSnapshots.forEach((participantSnapshot, index) => {
      if (participantSnapshot.exists) {
        documents.set(uniqueReferences[index], participantSnapshot.data());
      }
    });
    return {
      meeting: hydrateMeeting(references, documents),
      revision: references.revision,
      meetingGeneration: references.meetingGeneration,
      exists: true,
    };
  }

  subscribeToCurrentMeeting(onUpdate, onError) {
    let reference;
    try {
      reference = this.requireFirestore();
    } catch (error) {
      onError(this.userFacingError(error, 'read'));
      return () => {};
    }
    let active = true;
    let requestId = 0;
    let unsubscribe = () => {};
    try {
      unsubscribe = reference.onSnapshot((snapshot) => {
        const currentRequest = ++requestId;
        this.hydrateSnapshot(snapshot)
          .then((meeting) => {
            if (active && currentRequest === requestId) onUpdate(meeting);
          })
          .catch((error) => {
            if (active && currentRequest === requestId) {
              onError(this.userFacingError(error, 'read'));
            }
          });
      }, (error) => {
        if (active) onError(this.userFacingError(error, 'read'));
      });
    } catch (error) {
      onError(this.userFacingError(error, 'read'));
    }
    return () => {
      active = false;
      requestId += 1;
      unsubscribe();
    };
  }

  async loadCurrentMeeting() {
    try {
      return await this.hydrateSnapshot(await this.requireFirestore().get());
    } catch (error) {
      throw this.userFacingError(error, 'read');
    }
  }

  serverTimestamp() {
    const createTimestamp = this.firebaseSdk?.firestore?.FieldValue?.serverTimestamp;
    if (typeof createTimestamp !== 'function') {
      throw meetingError('unavailable', 'Meeting timestamps are unavailable. Try again later.');
    }
    return createTimestamp();
  }

  async transact(expectedRevision, transform, baseMeeting) {
    this.requireAuthorizedAdmin();
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
      throw meetingError('invalid-meeting', 'Reload the current meeting before saving changes.');
    }
    const reference = this.requireFirestore();
    const normalizedBase = normalizeMeetingConfiguration(baseMeeting || emptyMeetingConfiguration());
    try {
      return await this.firebaseServices.firestore.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(reference);
        const current = snapshot.exists
          ? {
            ...parseMeetingReferences(this.snapshotValue(snapshot)),
            exists: true,
          }
          : {
            references: {
              preparedSpeakers: [],
              toastmaster: null,
              topicsmaster: null,
              generalEvaluator: null,
              evaluators: [],
              tableTopicsParticipants: [],
            },
            revision: 0,
            meetingGeneration: 0,
            status: 'ready',
            exists: false,
          };
        if (current.revision !== expectedRevision) {
          throw meetingError(
            'conflict',
            'Another Admin changed this meeting. Reload the latest configuration before saving.'
          );
        }
        const currentMeeting = current.exists ? normalizedBase : emptyMeetingConfiguration();
        const nextMeeting = normalizeMeetingConfiguration(transform(currentMeeting));
        if (current.exists && sameMeetingConfiguration(nextMeeting, currentMeeting)) {
          return {
            meeting: currentMeeting,
            revision: current.revision,
            meetingGeneration: current.meetingGeneration,
            exists: true,
          };
        }

        const revision = current.revision + 1;
        const isReset = nextMeeting.status === 'ready'
          && nextMeeting.preparedSpeakers.length === 0
          && !nextMeeting.toastmaster
          && !nextMeeting.topicsmaster
          && !nextMeeting.generalEvaluator
          && nextMeeting.evaluators.length === 0
          && nextMeeting.tableTopicsParticipants.length === 0
          && current.exists
          && current.status !== 'ready';
        const meetingGeneration = isReset
          ? (current.meetingGeneration || 0) + 1
          : (current.meetingGeneration || 1);
        const serialized = serializeMeeting(nextMeeting, revision);
        const nextReferences = allReferences(serialized.data);
        const previousReferences = allReferences(current.references);
        const nextReferenceSet = new Set(nextReferences);
        const baseParticipants = serializeMeeting(currentMeeting, current.revision || 1).participants;
        const baseParticipantById = new Map(
          baseParticipants.map((participant) => [participant.id, participant.data])
        );

        serialized.participants.forEach((participant) => {
          if (!samePublicParticipant(baseParticipantById.get(participant.id), participant.data)) {
            transaction.set(
              reference.collection('participants').doc(participant.id),
              participant.data
            );
          }
        });
        previousReferences
          .filter((participantId) => !nextReferenceSet.has(participantId))
          .forEach((participantId) => {
            transaction.delete(reference.collection('participants').doc(participantId));
          });

        const document = {
          ...serialized.data,
          meetingGeneration,
          updatedAt: this.serverTimestamp(),
        };
        if (current.exists) {
          transaction.update(reference, document);
        } else {
          transaction.set(reference, document);
        }
        return {
          meeting: nextMeeting,
          revision,
          meetingGeneration,
          exists: true,
        };
      });
    } catch (error) {
      throw this.userFacingError(error, 'write');
    }
  }

  saveConfiguration(meeting, expectedRevision, currentMeeting) {
    const normalized = normalizeMeetingConfiguration(meeting);
    return this.transact(expectedRevision, () => normalized, currentMeeting);
  }

  updateStatus(status, expectedRevision, currentMeeting) {
    if (!MEETING_STATUSES.has(status)) {
      throw meetingError('invalid-meeting', 'Select a valid meeting status.');
    }
    return this.transact(expectedRevision, (meeting) => ({ ...meeting, status }), currentMeeting);
  }

  closeVoting(expectedRevision, currentMeeting) {
    return this.transact(expectedRevision, (meeting) => ({ ...meeting, votingClosed: true }), currentMeeting);
  }

  saveWinners(winners, expectedRevision, currentMeeting) {
    return this.transact(expectedRevision, (meeting) => ({ ...meeting, ...winners }), currentMeeting);
  }

  resetMeeting(expectedRevision, currentMeeting) {
    return this.transact(expectedRevision, () => emptyMeetingConfiguration(), currentMeeting);
  }
}

const meetingService = new MeetingService(
  window.firebaseServices,
  window.firebase,
  window.adminAuth
);
