(function initializeFirebase() {
  // Local test mode: everything runs in the Firebase emulators on this computer. It
  // works only on a local address, and uses a "demo-" project that has no cloud data.
  const emulatorMode = ['localhost', '127.0.0.1'].includes(window.location?.hostname)
    && /(?:^|[?&])emulator=true(?:&|$)/.test(window.location?.search || '');
  const firebaseConfig = emulatorMode ? {
    apiKey: 'demo-key',
    authDomain: 'localhost', // Required by sign-in, but the emulator doesn't use it.
    projectId: 'demo-meeting-companion',
  } : {
    apiKey: 'AIzaSyCtMjQxeNHSOyb5ChZgjPenqe8Hty85f2o',
    authDomain: 'tm-meeting-companion-dev.firebaseapp.com',
    projectId: 'tm-meeting-companion-dev',
    storageBucket: 'tm-meeting-companion-dev.firebasestorage.app',
    messagingSenderId: '308004092657',
    appId: '1:308004092657:web:102914c44e4f5086428750',
  };
  const services = window.firebaseServices || {
    projectId: firebaseConfig.projectId,
    clubId: 'doral',
    app: null,
    auth: null,
    firestore: null,
    status: {
      app: false,
      authentication: false,
      firestore: false,
    },
  };

  window.firebaseServices = services;
  services.projectId = services.projectId || firebaseConfig.projectId;
  services.clubId = services.clubId || 'doral';
  services.app = services.app || null;
  services.auth = services.auth || null;
  services.firestore = services.firestore || null;
  services.status = services.status || {
    app: false,
    authentication: false,
    firestore: false,
  };
  services.mode = emulatorMode ? 'emulator' : 'cloud';
  const functionsAddress = emulatorMode
    ? `http://127.0.0.1:5001/${firebaseConfig.projectId}/us-central1`
    : `https://us-central1-${firebaseConfig.projectId}.cloudfunctions.net`;
  services.feedbackEndpoint = services.feedbackEndpoint || `${functionsAddress}/submitFeedback`;
  services.voteEndpoint = services.voteEndpoint || `${functionsAddress}/submitVote`;

  if (services.status.app && services.status.authentication && services.status.firestore) {
    console.info(`[Firebase] Services are already initialized for ${services.projectId}.`);
    return;
  }

  const logFailure = (service, error) => {
    console.error(
      `[Firebase] Could not initialize ${service}. The in-memory prototype remains available.`,
      error
    );
  };

  const firebaseSdk = window.firebase;
  if (!firebaseSdk || typeof firebaseSdk.initializeApp !== 'function') {
    logFailure('the SDK', new Error('Firebase SDK scripts did not load.'));
    return;
  }

  try {
    const defaultApp = firebaseSdk.apps.find((app) => app.name === '[DEFAULT]');
    services.app = defaultApp || firebaseSdk.initializeApp(firebaseConfig);
    if (services.app.options.projectId !== firebaseConfig.projectId) {
      throw new Error(`The default app is connected to ${services.app.options.projectId}.`);
    }
    services.projectId = services.app.options.projectId;
    services.status.app = true;
    console.info(`[Firebase] App initialized for project ${services.projectId}.`);
  } catch (error) {
    logFailure('the App', error);
    return;
  }

  try {
    services.auth = firebaseSdk.auth(services.app);
    if (emulatorMode) services.auth.useEmulator('http://127.0.0.1:9099', { disableWarnings: true });
    services.status.authentication = true;
    console.info('[Firebase] Authentication initialized.');
  } catch (error) {
    logFailure('Authentication', error);
  }

  try {
    services.firestore = firebaseSdk.firestore(services.app);
    if (emulatorMode) services.firestore.useEmulator('127.0.0.1', 8080);
    services.status.firestore = true;
    console.info('[Firebase] Cloud Firestore initialized; no documents were read or written.');
  } catch (error) {
    logFailure('Cloud Firestore', error);
  }
})();
