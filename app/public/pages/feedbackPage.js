// Feedback Page: one form for everyone who can receive feedback in this meeting.
// What is typed lives in state.feedbackDraft, so it survives a meeting update.
function renderFeedbackPage() {
  if (state.meetingSyncStatus !== 'loaded' || state.meeting.status !== 'active') {
    return renderAttendeePage();
  }
  const { entries, sent, errors, includeName, senderName, sending, message, failed } = state.feedbackDraft;
  const people = state.getFeedbackRecipients().map((recipient) => {
    const id = escapeHtml(recipient.participantId);
    const { positive = '', improvement = '' } = entries[recipient.participantId] || {};
    return `
      <details class="card card-sm feedback-person" ${positive || improvement ? 'open' : ''}>
        <summary>
          <span class="recipient-name">${escapeHtml(recipient.name)}</span>
          <span class="recipient-role">${escapeHtml(recipient.role)}</span>
          <span id="status-${id}" class="item-status">${renderItemStatus(sent[recipient.participantId] && !positive && !improvement && 'Sent', errors[recipient.participantId])}</span>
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
          <a href="#home" class="nav-link">← Home</a>
          ${renderAdminLink()}
          <h1>Give Feedback</h1>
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
              ${renderFormMessage(message, failed)}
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
      // New text has not been sent yet, so the earlier result is hidden.
      delete draft.errors[person];
      const status = document.getElementById(`status-${person}`);
      if (status) status.textContent = '';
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
  const showMessage = (message, failed = true) => {
    draft.sending = false;
    draft.message = message;
    draft.failed = failed;
    window.meetingApp.render();
  };
  if (written.length === 0) {
    showMessage('Write feedback for at least one person.');
    return;
  }

  const repeated = written.filter(({ participantId }) => draft.sent[participantId]).map(({ name }) => name);
  if (repeated.length > 0
      && !confirm(`You already sent feedback to ${repeated.join(', ')}. Send this as well?`)) return;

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
  draft.errors = {};
  window.meetingApp.render();
  const { meetingGeneration } = state;
  const results = await Promise.allSettled(items.map(({ recipient, text, requestId }) => feedbackService.submit({
    clubId: window.firebaseServices.clubId,
    meetingGeneration,
    recipientId: recipient.participantId,
    ...text,
    requestId,
  })));

  results.forEach((result, index) => {
    const { recipient, requestId } = items[index];
    if (result.status === 'rejected') {
      draft.errors[recipient.participantId] = result.reason.message;
      return;
    }
    draft.sent[recipient.participantId] = true;
    state.rememberSent('feedback', recipient.participantId, true, meetingGeneration);
    // Keep the entry if the person changed it while it was being sent.
    if (draft.entries[recipient.participantId]?.requestId === requestId) {
      delete draft.entries[recipient.participantId];
    }
  });
  if (Object.keys(draft.errors).length > 0) {
    showMessage('Some feedback was not sent. Your text is still here, so you can try again.');
  } else {
    showMessage('Feedback sent. Thank you!', false);
  }
}
