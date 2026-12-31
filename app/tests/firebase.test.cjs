const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadFirebaseBootstrap(firebase, logs = [], windowOverrides = {}) {
  const context = vm.createContext({
    firebase,
    window: {
      firebase,
      location: { hostname: 'localhost', search: '', ...windowOverrides.location },
      ...windowOverrides,
    },
    console: {
      info: (...args) => logs.push(['info', ...args]),
      error: (...args) => logs.push(['error', ...args]),
    },
  });

  const script = fs.readFileSync(path.join(__dirname, '../public/firebase.js'), 'utf8');
  vm.runInContext(script, context);
  return { context, script };
}

test('Firebase bootstrap initializes and exposes app, Auth, and Firestore', () => {
  const app = { name: 'default' };
  const auth = { service: 'auth' };
  const firestore = { service: 'firestore' };
  let initializedConfig;
  let initializeCount = 0;
  const firebase = {
    apps: [],
    initializeApp(config) {
      initializeCount += 1;
      initializedConfig = config;
      app.options = config;
      firebase.apps.push(app);
      return app;
    },
    auth: () => auth,
    firestore: () => firestore,
  };
  const { context, script } = loadFirebaseBootstrap(firebase);

  assert.equal(initializedConfig.projectId, 'tm-meeting-companion-dev');
  assert.equal(context.window.firebaseServices.app, app);
  assert.equal(context.window.firebaseServices.auth, auth);
  assert.equal(context.window.firebaseServices.firestore, firestore);
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.window.firebaseServices.status)),
    { app: true, authentication: true, firestore: true }
  );

  vm.runInContext(script, context);
  assert.equal(initializeCount, 1);
});

test('Firebase bootstrap uses the deployed feedback endpoint by default', () => {
  const app = { name: 'default', options: {} };
  const firebase = {
    apps: [],
    initializeApp(config) {
      app.options = config;
      firebase.apps.push(app);
      return app;
    },
    auth: () => ({ service: 'auth' }),
    firestore: () => ({ service: 'firestore' }),
  };
  const { context } = loadFirebaseBootstrap(firebase);

  assert.equal(context.window.firebaseServices.mode, 'cloud');
  assert.equal(
    context.window.firebaseServices.feedbackEndpoint,
    'https://us-central1-tm-meeting-companion-dev.cloudfunctions.net/submitFeedback'
  );
  assert.equal(
    context.window.firebaseServices.voteEndpoint,
    'https://us-central1-tm-meeting-companion-dev.cloudfunctions.net/submitVote'
  );
});

function loadWithAddress(location) {
  const connected = [];
  const firebase = {
    apps: [],
    initializeApp(config) {
      const app = { name: '[DEFAULT]', options: config };
      firebase.apps.push(app);
      return app;
    },
    auth: () => ({ useEmulator: (url) => connected.push(url) }),
    firestore: () => ({ useEmulator: (host, port) => connected.push(`${host}:${port}`) }),
  };
  const { context } = loadFirebaseBootstrap(firebase, [], { location });
  return { services: context.window.firebaseServices, connected };
}

test('emulator mode sends sign-in, database and functions to this computer', () => {
  const { services, connected } = loadWithAddress({ hostname: 'localhost', search: '?emulator=true' });
  assert.equal(services.mode, 'emulator');
  assert.deepEqual(connected, ['http://127.0.0.1:9099', '127.0.0.1:8080']);
  assert.equal(services.feedbackEndpoint, 'http://127.0.0.1:5001/demo-meeting-companion/us-central1/submitFeedback');
  assert.equal(services.voteEndpoint, 'http://127.0.0.1:5001/demo-meeting-companion/us-central1/submitVote');
  // Nothing may point at the real project, even if an emulator is not running.
  assert.doesNotMatch(JSON.stringify([services.projectId, services.app.options]), /tm-meeting-companion/);
});

test('emulator mode cannot be turned on from the public website', () => {
  for (const location of [
    { hostname: 'renedeposada.github.io', search: '?emulator=true' },
    { hostname: 'localhost.example.com', search: '?emulator=true' },
    { hostname: 'localhost', search: '?emulator=false' },
  ]) {
    const { services, connected } = loadWithAddress(location);
    assert.equal(services.mode, 'cloud');
    assert.equal(services.projectId, 'tm-meeting-companion-dev');
    assert.deepEqual(connected, []);
  }
});

test('Firebase bootstrap does not block the prototype when the SDK is unavailable', () => {
  const logs = [];
  const { context } = loadFirebaseBootstrap(undefined, logs);

  assert.equal(context.window.firebaseServices.status.app, false);
  assert.equal(logs.filter(([level]) => level === 'error').length, 1);
  assert.match(logs[0][1], /in-memory prototype remains available/);
});

test('Firebase bootstrap reuses the existing default app', () => {
  const app = { name: '[DEFAULT]', options: { projectId: 'tm-meeting-companion-dev' } };
  const firebase = {
    apps: [app],
    initializeApp() {
      assert.fail('Firebase should not initialize a second default app');
    },
    auth: () => ({ service: 'auth' }),
    firestore: () => ({ service: 'firestore' }),
  };
  const { context } = loadFirebaseBootstrap(firebase);

  assert.equal(context.window.firebaseServices.app, app);
  assert.equal(context.window.firebaseServices.status.app, true);
});
