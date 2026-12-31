// Fills the local emulators with invented data. It never runs against a real project.
import { createRequire } from 'node:module';

// firebase-admin is installed with the functions, not with the test tools.
const require = createRequire(new URL('../functions/package.json', import.meta.url));
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

const CLUB = 'clubs/doral';
const ACCOUNTS = [
  { uid: 'local-admin', email: 'admin@example.invalid', name: 'Local Admin', admin: true },
  { uid: 'local-visitor', email: 'visitor@example.invalid', name: 'Not An Admin', admin: false },
];
const MEMBERS = ['Ana', 'Luis', 'Eva', 'Tom', 'Kim', 'Leo', 'Mia', 'Sam'];

export async function seedEmulators() {
  const projectId = process.env.GCLOUD_PROJECT || '';
  if (!projectId.startsWith('demo-')
      || !process.env.FIRESTORE_EMULATOR_HOST
      || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error('Sample data can only be added to local emulators. Use "npm run emulators".');
  }
  const app = initializeApp({ projectId }, 'seed');
  const db = getFirestore(app);

  const { errors } = await getAuth(app).importUsers(ACCOUNTS.map(({ uid, email, name }) => ({
    uid,
    email,
    emailVerified: true,
    displayName: name,
    providerData: [{ uid, email, displayName: name, providerId: 'google.com' }],
  })));
  if (errors.length > 0) throw errors[0].error;

  const batch = db.batch();
  ACCOUNTS.filter(({ admin }) => admin).forEach(({ uid }) => {
    batch.set(db.doc(`${CLUB}/admins/${uid}`), { active: true, role: 'admin' });
  });
  MEMBERS.forEach((name) => {
    batch.set(db.doc(`${CLUB}/members/${name.toLowerCase()}`), {
      name: `${name} Example`,
      email: `${name.toLowerCase()}@example.invalid`,
      active: true,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  const participant = (roleKey, name, isGuest = false) => {
    const type = isGuest ? 'guest' : 'member';
    const id = name.toLowerCase();
    const referenceId = `participant_${roleKey}_${type}_${id}`;
    batch.set(db.doc(`${CLUB}/publicMeeting/current/participants/${referenceId}`), {
      participantId: `${type}:${id}`,
      displayName: `${name} Example`,
      isGuest,
      meetingRevision: 1,
    });
    return referenceId;
  };
  batch.set(db.doc(`${CLUB}/publicMeeting/current`), {
    status: 'ready',
    preparedSpeakers: [participant('prepared_speaker', 'Ana'), participant('prepared_speaker', 'Luis')],
    toastmaster: participant('toastmaster', 'Eva'),
    topicsmaster: participant('topicsmaster', 'Tom'),
    generalEvaluator: participant('general_evaluator', 'Kim'),
    evaluators: [participant('evaluator', 'Leo'), participant('evaluator', 'Mia')],
    tableTopicsParticipants: [
      participant('table_topics_speaker', 'Sam'),
      participant('table_topics_speaker', 'Visitor', true),
    ],
    votingClosed: false,
    bestSpeaker: null,
    bestEvaluator: null,
    bestTableTopics: null,
    revision: 1,
    // A new number on each start, so the browser doesn't think it already voted.
    meetingGeneration: Math.floor(Date.now() / 1000),
    updatedAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();
}
