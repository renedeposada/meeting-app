// Voting Page: one form with every award.
// The choices live in state.voteDraft, so they survive a meeting update.
function renderVotingPage() {
  if (state.meetingSyncStatus !== 'loaded' || state.meeting.status !== 'active' || state.meeting.votingClosed) {
    return renderAttendeePage();
  }
  const { choices, sending, message } = state.voteDraft;
  const awards = state.getVotingCategories().map((category) => `
    <fieldset class="card vote-award">
      <legend>${escapeHtml(category.name)}</legend>
      ${category.candidates.length === 0 ? '<p class="text-muted">No candidates yet</p>' : category.candidates.map((candidate) => `
        <label class="radio-option">
          <input type="radio" name="${category.id}" value="${escapeHtml(candidate.participantId)}" ${choices[category.id] === candidate.participantId ? 'checked' : ''}>
          ${escapeHtml(candidate.name)}
        </label>
      `).join('')}
    </fieldset>
  `);

  return `
    <div class="min-h-screen bg-gray-50">
      <div class="container">
        <div class="header participant-page-header">
          <div class="flex gap-4" style="align-items: center;">
            <a href="#home" class="nav-link">← Home</a>
            <h1 style="margin: 0;">Vote</h1>
          </div>
          ${renderAdminLink()}
        </div>

        <div class="p-4">
          <form id="votingForm" class="space-y-4">
            <p class="text-muted">Choose one person per award. You can skip an award and vote for it later.</p>
            ${awards.join('')}
            <p class="text-muted text-sm">Votes are anonymous. Voting again replaces your earlier vote.</p>
            <p class="text-error" role="alert">${escapeHtml(message)}</p>
            <button type="submit" class="btn btn-primary btn-block" ${sending ? 'disabled' : ''}>${sending ? 'Submitting...' : 'Submit Votes'}</button>
          </form>
        </div>
      </div>
    </div>
  `;
}

function attachVotingEvents() {
  const form = document.getElementById('votingForm');
  if (!form) return;
  form.addEventListener('change', ({ target }) => {
    state.voteDraft.choices[target.name] = target.value;
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    await submitVoteDraft();
  });
}

async function submitVoteDraft() {
  const draft = state.voteDraft;
  if (draft.sending) return;
  if (state.meetingSyncStatus !== 'loaded' || state.meeting.status !== 'active' || state.meeting.votingClosed) {
    router.navigateTo('home');
    return;
  }
  const showMessage = (message) => {
    draft.sending = false;
    draft.message = message;
    window.meetingApp.render();
  };
  const votes = state.getVotingCategories()
    .filter(({ id, candidates }) => candidates.some(({ participantId }) => participantId === draft.choices[id]))
    .map((category) => ({ category, participantId: draft.choices[category.id] }));
  if (votes.length === 0) {
    showMessage('Choose at least one person.');
    return;
  }

  draft.sending = true;
  draft.message = '';
  window.meetingApp.render();
  const { meetingGeneration } = state;
  const results = await Promise.allSettled(votes.map(({ category, participantId }) => (
    voteService.submit({ category: category.id, participantId, meetingGeneration })
  )));

  const failed = results.flatMap((result, index) => (
    result.status === 'rejected' ? [`${votes[index].category.name}: ${result.reason.message}`] : []
  ));
  const saved = votes.filter((vote, index) => results[index].status === 'fulfilled');
  if (failed.length > 0) {
    showMessage(`${saved.length ? `Saved for ${saved.map(({ category }) => category.name).join(', ')}. ` : ''}Not saved for ${failed.join(' ')}`);
    return;
  }
  draft.sending = false;
  window.location.hash = 'vote-confirmation';
}

// Vote Confirmation Page
function renderVoteConfirmationPage() {
  return `
    <div class="center-screen">
      <div class="card" style="max-width: 24rem;">
        <h2 class="text-center mb-4">Votes submitted</h2>
        <p class="text-center text-muted mb-6">Thank you for voting.</p>
        <a href="#home" class="btn btn-primary btn-block" style="text-align: center;">Back to Home</a>
        <p class="text-center mt-4">${renderAdminLink()}</p>
      </div>
    </div>
  `;
}
