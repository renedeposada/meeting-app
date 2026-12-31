// Voting Page: one form with every award.
// The choices live in state.voteDraft, so they survive a meeting update.
function renderVotingPage() {
  if (state.meetingSyncStatus !== 'loaded' || state.meeting.status !== 'active' || state.meeting.votingClosed) {
    return renderAttendeePage();
  }
  const { choices, saved, errors, sending, message, failed } = state.voteDraft;
  // An award nobody can win in this meeting is not shown.
  const awards = state.getVotingCategories().filter(({ candidates }) => candidates.length > 0).map((category) => `
    <fieldset class="card vote-award">
      <legend>${escapeHtml(category.name)}</legend>
      ${category.candidates.map((candidate) => `
        <label class="radio-option">
          <input type="radio" name="${category.id}" value="${escapeHtml(candidate.participantId)}" ${choices[category.id] === candidate.participantId ? 'checked' : ''}>
          ${escapeHtml(candidate.name)}
        </label>
      `).join('')}
      <p id="status-${category.id}" class="item-status">${renderItemStatus(
        choices[category.id] === saved[category.id]
          && category.candidates.some(({ participantId }) => participantId === saved[category.id])
          && 'Vote saved',
        errors[category.id]
      )}</p>
    </fieldset>
  `);

  return `
    <div class="min-h-screen bg-gray-50">
      <div class="container">
        <div class="header participant-page-header">
          <a href="#home" class="nav-link">← Home</a>
          ${renderAdminLink()}
          <h1>Vote</h1>
        </div>

        <div class="p-4">
          ${awards.length === 0 ? `
          <div class="card text-center">
            <p class="text-muted">No one to vote for yet</p>
          </div>
          ` : `
          <form id="votingForm" class="space-y-4">
            <p class="text-muted">Choose one person per award. You can skip an award and vote for it later.</p>
            ${awards.join('')}
            <p class="text-muted text-sm">Votes are anonymous. Voting again replaces your earlier vote.</p>
            ${renderFormMessage(message, failed)}
            <button type="submit" class="btn btn-primary btn-block" ${sending ? 'disabled' : ''}>${sending ? 'Submitting...' : 'Submit Votes'}</button>
          </form>
          `}
        </div>
      </div>
    </div>
  `;
}

function attachVotingEvents() {
  const form = document.getElementById('votingForm');
  if (!form) return;
  form.addEventListener('change', ({ target }) => {
    const { choices, saved, errors } = state.voteDraft;
    choices[target.name] = target.value;
    delete errors[target.name];
    const status = document.getElementById(`status-${target.name}`);
    if (status) status.innerHTML = renderItemStatus(target.value === saved[target.name] && 'Vote saved');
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
  const showMessage = (message, failed = true) => {
    draft.sending = false;
    draft.message = message;
    draft.failed = failed;
    window.meetingApp.render();
  };
  const chosen = state.getVotingCategories()
    .filter(({ id, candidates }) => candidates.some(({ participantId }) => participantId === draft.choices[id]))
    .map((category) => ({ category, participantId: draft.choices[category.id] }));
  if (chosen.length === 0) {
    showMessage('Choose at least one person.');
    return;
  }
  const votes = chosen.filter(({ category, participantId }) => draft.saved[category.id] !== participantId);
  if (votes.length === 0) {
    showMessage('Your votes are already saved.', false);
    return;
  }

  draft.sending = true;
  draft.message = '';
  draft.errors = {};
  window.meetingApp.render();
  const { meetingGeneration } = state;
  const results = await Promise.allSettled(votes.map(({ category, participantId }) => (
    voteService.submit({ category: category.id, participantId, meetingGeneration })
  )));

  results.forEach((result, index) => {
    const { category, participantId } = votes[index];
    if (result.status === 'fulfilled') {
      draft.saved[category.id] = participantId;
      state.rememberSent('votes', category.id, participantId, meetingGeneration);
    } else draft.errors[category.id] = result.reason.message;
  });
  if (Object.keys(draft.errors).length > 0) {
    showMessage('Some votes were not saved. Your choices are still here, so you can try again.');
  } else {
    showMessage('Votes saved. Thank you!', false);
  }
}
