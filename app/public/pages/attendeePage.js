// Attendee Home Page
function renderAdminLink() {
  const destination = adminAuth.status === 'authorized' ? 'dashboard' : 'login';
  return `<a href="#admin/${destination}" class="nav-link">Admin</a>`;
}

// The result of one vote or one person's feedback, shown next to it.
function renderItemStatus(success, error) {
  if (error) return `<span class="text-error">${escapeHtml(error)}</span>`;
  return success ? `<span class="text-success">✓ ${escapeHtml(success)}</span>` : '';
}

function renderFormMessage(message, failed) {
  return `<p class="${failed ? 'text-error' : 'text-success'}" role="${failed ? 'alert' : 'status'}">${escapeHtml(message)}</p>`;
}

// Shown once voting is closed. Only names: attendees never see vote counts.
function renderWinners() {
  const awards = state.getVotingCategories().filter(({ candidates }) => candidates.length > 0)
    .map((category) => ({ name: category.name, winners: state.getSavedWinners(category) }));
  if (awards.length === 0) return '';
  if (awards.some(({ winners }) => !winners)) {
    return '<p class="text-muted" role="status">The winners will appear here soon.</p>';
  }
  return awards.map(({ name, winners }) => `
    <div class="winner">
      <h3>${escapeHtml(name)}</h3>
      ${winners.length > 0
        ? `<p class="ribbon">${winners.map((winner) => escapeHtml(winner.name)).join(', ')}</p>`
        : '<p class="text-muted">No votes</p>'}
    </div>
  `).join('');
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
          <p class="text-center text-muted mb-4">Feedback and voting are closed.</p>
          ${renderWinners()}
          <p class="text-center mt-4">${renderAdminLink()}</p>
        </div>
      </div>
    `;
  }

  // Active meeting
  return `
    <div class="min-h-screen bg-gray-50">
      <div class="container">
        <header class="header home-header">
          <div>
            <p class="brand-eyebrow">Meeting Companion</p>
            <h1>${escapeHtml(state.club.name)}</h1>
          </div>
          ${renderAdminLink()}
        </header>

        <div class="p-4">
          <div class="section">
            <h2>Give Feedback</h2>
            <p class="section-description">Share constructive feedback with your fellow members.</p>
            <a href="#feedback" class="vote-option">Write feedback for this meeting</a>
          </div>

          <div class="section">
            <h2>${state.meeting.votingClosed ? 'Winners' : 'Vote'}</h2>
            ${state.meeting.votingClosed
              ? `<p class="section-description">Voting is closed. You can still give feedback.</p>${renderWinners()}`
              : `
                <p class="section-description">Recognize the speakers and evaluators who inspired you.</p>
                <a href="#vote" class="vote-option">Vote for this meeting's awards</a>
              `}
          </div>
        </div>
      </div>
    </div>
  `;
}
