// Feedback Page: one form for everyone who can receive feedback in this meeting.
// What is typed lives in state.feedbackDraft, so it survives a meeting update.
function renderFeedbackPage() {
  if (state.meetingSyncStatus !== 'loaded' || state.meeting.status !== 'active') {
    return renderAttendeePage();
  }
  const { entries, includeName, senderName, sending, message } = state.feedbackDraft;
  const people = state.getFeedbackRecipients().map((recipient) => {
    const id = escapeHtml(recipient.participantId);
    const { positive = '', improvement = '' } = entries[recipient.participantId] || {};
    return `
      <details class="card card-sm feedback-person" ${positive || improvement ? 'open' : ''}>
        <summary>
          <span class="recipient-name">${escapeHtml(recipient.name)}</span>
          <span class="recipient-role">${escapeHtml(recipient.role)}</span>
        </summary>
        <div class="form-group mt-4">
          <label for="positive-${id}">What worked well?</label>
          <textarea id="positive-${id}" data-person="${id}" data-field="positive" placeholder="Share what you appreciated..." maxlength="2000">${escapeHtml(positive)}</textarea>
        </div>
        <div class="form-group">
          <label for="improvement-${id}">What could help improve?</label>
          <textarea id="improvement-${id}" data-person="${id}" data-field="improvement" placeholder="Share constructive suggestions..." maxlength="2000">${escapeHtml(improvement)}</textarea>
        </div>
      </details>
    `;
  });

  return `
    <div class="min-h-screen bg-gray-50">
      <div class="container">
        <div class="header participant-page-header">
          <div class="flex gap-4" style="align-items: center;">
            <a href="#home" class="nav-link">← Home</a>
            <h1 style="margin: 0;">Give Feedback</h1>
          </div>
          ${renderAdminLink()}
        </div>

        <div class="p-4">
          ${people.length === 0 ? `
            <div class="card text-center">
              <p class="text-muted">No one to give feedback to yet</p>
            </div>
          ` : `
            <form id="feedbackForm" class="space-y-4">
              <p class="text-muted">Tap a name to write feedback. You can write to one person or several, then send it all together.</p>
              ${people.join('')}
              <label class="checkbox-label">
                <input type="checkbox" id="includeName" ${includeName ? 'checked' : ''}>
                Add my name to this feedback
              </label>
              <div id="nameField" class="form-group" style="display: ${includeName ? 'block' : 'none'};">
                <label for="senderName">Your name</label>
                <input type="text" id="senderName" maxlength="120" placeholder="Enter your name" value="${escapeHtml(senderName)}">
              </div>
              <p class="text-error" role="alert">${escapeHtml(message)}</p>
              <button type="submit" class="btn btn-primary btn-block" ${sending ? 'disabled' : ''}>${sending ? 'Sending...' : 'Send Feedback'}</button>
            </form>
          `}
        </div>
      </div>
    </div>
  `;
}

function attachFeedbackEvents() {
  const form = document.getElementById('feedbackForm');
  if (!form) return;
  form.addEventListener('input', ({ target }) => {
    const draft = state.feedbackDraft;
    if (target.id === 'includeName') {
      draft.includeName = target.checked;
      document.getElementById('nameField').style.display = target.checked ? 'block' : 'none';
    } else if (target.id === 'senderName') {
      draft.senderName = target.value;
    } else if (target.dataset?.person) {
      const { person, field } = target.dataset;
      draft.entries[person] = { ...draft.entries[person], [field]: target.value, requestId: null };
      return;
    }
    // A request ID belongs to one exact text and name; retries without edits reuse it.
    Object.values(draft.entries).forEach((entry) => { entry.requestId = null; });
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    await submitFeedbackDraft();
  });
}

async function submitFeedbackDraft() {
  const draft = state.feedbackDraft;
  if (draft.sending) return;
  if (state.meetingSyncStatus !== 'loaded' || state.meeting.status !== 'active') {
    router.navigateTo('home');
    return;
  }
  const written = state.getFeedbackRecipients().filter(({ participantId }) => {
    const { positive = '', improvement = '' } = draft.entries[participantId] || {};
    return positive.trim() || improvement.trim();
  });
  const showMessage = (message) => {
    draft.sending = false;
    draft.message = message;
    window.meetingApp.render();
  };
  if (written.length === 0) {
    showMessage('Write feedback for at least one person.');
    return;
  }

  let items;
  try {
    items = written.map((recipient) => {
      const entry = draft.entries[recipient.participantId];
      const text = feedbackService.validateText(
        entry.positive,
        entry.improvement,
        draft.senderName,
        draft.includeName
      );
      entry.requestId = entry.requestId || feedbackService.createRequestId();
      return { recipient, text, requestId: entry.requestId };
    });
  } catch (error) {
    showMessage(error.message);
    return;
  }

  draft.sending = true;
  draft.message = '';
  window.meetingApp.render();
  const { meetingGeneration } = state;
  const results = await Promise.allSettled(items.map(({ recipient, text, requestId }) => feedbackService.submit({
    clubId: window.firebaseServices.clubId,
    meetingGeneration,
    recipientId: recipient.participantId,
    ...text,
    requestId,
  })));

  const sent = [];
  const failed = [];
  results.forEach((result, index) => {
    const { recipient, text, requestId } = items[index];
    if (result.status === 'rejected') {
      failed.push(`${recipient.name}: ${result.reason.message}`);
      return;
    }
    sent.push(recipient.name);
    state.submitFeedback(recipient.id, text.positive, text.improvement, text.senderName);
    // Keep the entry if the person changed it while it was being sent.
    if (draft.entries[recipient.participantId]?.requestId === requestId) {
      delete draft.entries[recipient.participantId];
    }
  });
  if (failed.length > 0) {
    showMessage(`${sent.length ? `Sent for ${sent.join(', ')}. ` : ''}Not sent for ${failed.join(' ')}`);
    return;
  }
  draft.sending = false;
  window.location.hash = 'feedback-confirmation';
}

// Feedback Confirmation Page
function renderFeedbackConfirmationPage() {
  return `
    <div class="center-screen">
      <div class="card" style="max-width: 24rem;">
        <h2 class="text-center mb-4">Feedback recorded</h2>
        <p class="text-center text-muted mb-6">Thank you for your feedback.</p>
        <a href="#home" class="btn btn-primary btn-block" style="text-align: center;">Back to Home</a>
        <p class="text-center mt-4">${renderAdminLink()}</p>
      </div>
    </div>
  `;
}
