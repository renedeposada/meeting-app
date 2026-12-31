// Main App Controller
class MeetingCompanionApp {
  constructor() {
    this.appElement = document.getElementById('app');
    this.meetingUnsubscribe = null;
    this.started = false;
    window.meetingApp = this;
    this.registerRoutes();
    this.setupRouter();
    adminAuth.subscribe(() => this.render());
  }

  registerRoutes() {
    // Attendee routes
    router.register('home', () => renderAttendeePage());
    router.register('feedback', () => renderFeedbackPage());
    router.register('vote', () => renderVotingPage());

    // Admin routes
    router.register('admin-login', () => renderAdminLoginPage());
    router.register('admin-dashboard', () => renderAdminDashboard());
    router.register('admin-members', () => renderAdminDashboard());
    router.register('admin-meeting-setup', () => renderAdminDashboard());
    router.register('admin-results', () => renderAdminDashboard());
  }

  setupRouter() {
    router.subscribe(() => {
      this.render();
    });
  }

  render() {
    const isAdminRoute = router.currentPage.startsWith('admin-');
    const isAdminLogin = router.currentPage === 'admin-login';

    if (isAdminRoute && adminAuth.status === 'checking') {
      this.appElement.innerHTML = renderAdminCheckingPage();
      return;
    }

    if (isAdminLogin && adminAuth.status === 'authorized') {
      window.location.hash = 'admin/dashboard';
      this.appElement.innerHTML = renderAdminCheckingPage();
      return;
    }

    if (isAdminRoute && !isAdminLogin && adminAuth.status !== 'authorized') {
      window.location.hash = 'admin/login';
      this.appElement.innerHTML = renderAdminLoginPage();
      attachAdminLoginEvents();
      return;
    }
    const handler = router.getCurrentHandler();
    if (handler) {
      this.appElement.innerHTML = handler();
    } else {
      this.appElement.innerHTML = renderAttendeePage();
    }
    attachFeedbackEvents();
    attachVotingEvents();
    attachAdminLoginEvents();
    attachAdminEventListeners();
  }

  start() {
    if (this.started) return;
    this.started = true;
    if (window.firebaseServices?.mode === 'emulator') {
      this.appElement.insertAdjacentHTML(
        'beforebegin',
        '<p class="local-mode" role="note">Local test mode: nothing is saved online</p>'
      );
    }
    this.subscribeToMeeting(true);
    // Initial render
    this.render();
  }

  subscribeToMeeting(clearCurrentMeeting = false) {
    this.meetingUnsubscribe?.();
    state.beginMeetingSync(clearCurrentMeeting);
    this.meetingUnsubscribe = meetingService.subscribeToCurrentMeeting(
      (snapshot) => this.handleMeetingSnapshot(snapshot),
      (error) => {
        state.failMeetingSync(error.message);
        this.render();
      }
    );
  }

  handleMeetingSnapshot(snapshot) {
    const previousRevision = state.meetingRevision;
    const previouslyLoaded = state.meetingSyncStatus === 'loaded';
    // Attendee screens are redrawn only if they would look different, so an
    // unrelated meeting change doesn't interrupt someone who is writing.
    const attendeeScreen = router.currentPage.startsWith('admin-') ? null : router.getCurrentHandler();
    const before = attendeeScreen?.();
    state.applyMeetingSnapshot(snapshot);
    if (attendeeScreen && attendeeScreen() === before) return;
    if (router.currentPage === 'admin-members') return;

    const setupForm = document.getElementById('setupForm');
    if (router.currentPage === 'admin-meeting-setup' && setupForm?.dataset.dirty === 'true') {
      if (previouslyLoaded && snapshot.revision !== previousRevision) {
        const message = document.getElementById('setupMessage');
        if (message) {
          message.textContent = 'A newer meeting configuration is available. Reload before saving.';
          message.setAttribute('role', 'alert');
        }
      }
      return;
    }

    if (!previouslyLoaded || snapshot.revision !== previousRevision) this.render();
  }

  restartMeetingListener() {
    this.subscribeToMeeting();
  }

  stopMeetingListener() {
    this.meetingUnsubscribe?.();
    this.meetingUnsubscribe = null;
  }
}

// Initialize app when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  const app = new MeetingCompanionApp();
  app.start();
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('beforeunload', () => app.stopMeetingListener(), { once: true });
  }
});
