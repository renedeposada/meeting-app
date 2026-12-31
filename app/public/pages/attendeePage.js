// Attendee Home Page
function renderAdminLink() {
  const destination = adminAuth.status === 'authorized' ? 'dashboard' : 'login';
  return `<a href="#admin/${destination}" class="nav-link">Admin</a>`;
}

function renderAttendeePage() {
  if (state.meetingSyncStatus === 'loading') {
    return `
      <div class="center-screen">
        <div class="card" style="max-width: 24rem;">
          <p class="brand-eyebrow text-center">Meeting Companion</p>
          <p class="text-center text-muted" role="status">Loading the current meeting...</p>
        </div>
      </div>
    `;
  }

  if (state.meetingSyncStatus === 'error') {
    return `
      <div class="center-screen">
        <div class="card" style="max-width: 24rem;">
          <p class="brand-eyebrow text-center">Meeting Companion</p>
          <h1 class="text-center mb-6">${escapeHtml(state.club.name)}</h1>
          <p class="text-center text-error" role="alert">Meeting information is temporarily unavailable.</p>
          <p class="text-center mt-4">${renderAdminLink()}</p>
        </div>
      </div>
    `;
  }

  const { status } = state.meeting;

  if (status === 'ready') {
    return `
      <div class="center-screen">
        <div class="card" style="max-width: 24rem;">
          <p class="brand-eyebrow text-center">Meeting Companion</p>
          <h1 class="text-center mb-6">${escapeHtml(state.club.name)}</h1>
          <p class="text-center text-muted mb-4">${state.meetingExists
            ? 'The meeting is not active yet.'
            : 'The meeting has not been set up yet.'}</p>
          <p class="text-center text-muted">Please check back later.</p>
          <p class="text-center mt-4">${renderAdminLink()}</p>
        </div>
      </div>
    `;
  }

  if (status === 'finished') {
    return `
      <div class="center-screen">
        <div class="card" style="max-width: 24rem;">
          <p class="brand-eyebrow text-center">Meeting Companion</p>
          <h1 class="text-center mb-6">${escapeHtml(state.club.name)}</h1>
          <p class="text-center text-muted mb-4">This meeting has finished.</p>
          <p class="text-center text-muted">Feedback and voting are closed.</p>
          <p class="text-center mt-4">${renderAdminLink()}</p>
        </div>
      </div>
    `;
  }

  // Active meeting
  const recipients = state.getFeedbackRecipients();
  const categories = state.getVotingCategories();

  let html = `
    <div class="min-h-screen bg-gray-50">
      <div class="container">
        <header class="header home-header">
          <div>
            <p class="brand-eyebrow">Meeting Companion</p>
            <h1 class="header-title">${escapeHtml(state.club.name)}</h1>
          </div>
          ${renderAdminLink()}
        </header>

        <div class="p-4">
          <!-- Give Feedback Section -->
          <div class="section">
            <h2>Give Feedback</h2>
            <p class="section-description">Share constructive feedback with your fellow members.</p>
            <div class="space-y-3">
  `;

  recipients.forEach((recipient) => {
    html += `
      <div class="recipient-card">
        <div>
          <div class="recipient-name">${escapeHtml(recipient.name)}</div>
          <div class="recipient-role">${escapeHtml(recipient.role)}</div>
        </div>
        <a href="#feedback/${recipient.id}" class="btn btn-primary">Give Feedback</a>
      </div>
    `;
  });

  html += `
            </div>
          </div>

          <!-- Vote Section -->
          <div class="section">
            <h2>Vote</h2>
            <p class="section-description">${state.meeting.votingClosed
              ? 'Voting is closed. You can still give feedback.'
              : 'Recognize the speakers and evaluators who inspired you.'}</p>
            <div class="space-y-3">
  `;

  if (!state.meeting.votingClosed) categories.forEach((category) => {
    html += `
      <a href="#vote/${category.id}" class="vote-option">
        <span class="font-semibold">${category.name}</span>
        <span aria-hidden="true">→</span>
      </a>
    `;
  });

  html += `
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  return html;
}
