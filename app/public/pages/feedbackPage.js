// Feedback Form Page
function renderFeedbackPage() {
  const { recipientId } = router.pageParams;
  if (state.meetingSyncStatus !== 'loaded' || state.meeting.status !== 'active') {
    return renderAttendeePage();
  }
  const recipient = state.getFeedbackRecipients().find((r) =>
    r.id === recipientId || r.participantId === recipientId
  );

  if (!recipient) {
    return '<div class="text-center p-4">Recipient not found</div>';
  }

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
          <form id="feedbackForm" class="card space-y-6">
            <!-- Recipient Info -->
            <div>
              <p class="font-semibold" style="font-size: 1.125rem;">${escapeHtml(recipient.name)}</p>
              <p class="text-muted">${escapeHtml(recipient.role)}</p>
            </div>

            <!-- What worked well -->
            <div class="form-group">
              <label for="wellWorked">What worked well?</label>
              <textarea id="wellWorked" name="wellWorked" placeholder="Share what you appreciated..." maxlength="2000"></textarea>
            </div>

            <!-- What could help improve -->
            <div class="form-group">
              <label for="improve">What could help improve?</label>
              <textarea id="improve" name="improve" placeholder="Share constructive suggestions..." maxlength="2000"></textarea>
            </div>

            <!-- Attribution -->
            <div class="form-group">
              <label class="checkbox-label">
                <input type="checkbox" id="includeName" name="includeName">
                Add my name to this feedback
              </label>
            </div>

            <!-- Name input (conditional) -->
            <div id="nameField" class="form-group" style="display: none;">
              <label for="senderName">Your name</label>
              <input type="text" id="senderName" name="senderName" placeholder="Enter your name">
            </div>

            <!-- Submit button -->
            <button type="submit" class="btn btn-primary btn-block">Send Feedback</button>
          </form>
        </div>
      </div>
    </div>

  `;
}

function attachFeedbackEvents() {
  const form = document.getElementById('feedbackForm');
  if (!form) return;
  let requestId = null;
  const includeName = document.getElementById('includeName');
  const senderName = document.getElementById('senderName');
  includeName.addEventListener('change', () => {
    document.getElementById('nameField').style.display = includeName.checked ? 'block' : 'none';
    senderName.required = includeName.checked;
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (state.meetingSyncStatus !== 'loaded' || state.meeting.status !== 'active') {
      router.navigateTo('home');
      return;
    }
    const submitButton = form.querySelector('button[type="submit"]');
    const positive = document.getElementById('wellWorked').value;
    const improvement = document.getElementById('improvement')?.value
      || document.getElementById('improve')?.value
      || '';
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = 'Submitting...';
    }
    let message = document.getElementById('feedbackSubmitMessage');
    if (!message && typeof document.createElement === 'function') {
      message = document.createElement('p');
      message.id = 'feedbackSubmitMessage';
      form.appendChild(message);
    }
    if (message) message.textContent = '';
    const recipient = state.getFeedbackRecipients().find((r) =>
      r.id === router.pageParams.recipientId
      || r.participantId === router.pageParams.recipientId
    );
    if (!recipient) {
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = 'Send Feedback';
      }
      if (message) message.textContent = 'This feedback recipient is not eligible.';
      return;
    }
    try {
      const text = feedbackService.validateText(
        positive,
        improvement,
        includeName.checked ? senderName.value : null,
        includeName.checked
      );
      requestId = requestId || feedbackService.createRequestId();
      await feedbackService.submit({
        clubId: window.firebaseServices.clubId,
        meetingGeneration: state.meetingGeneration,
        recipientId: recipient.participantId,
        positive: text.positive,
        improvement: text.improvement,
        senderName: text.senderName,
        requestId,
      });
      state.submitFeedback(
        recipient.id,
        text.positive,
        text.improvement,
        text.senderName
      );
      window.location.hash = 'feedback-confirmation';
    } catch (error) {
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = 'Send Feedback';
      }
      if (message) {
        message.className = 'text-error';
        message.setAttribute('role', 'alert');
        message.textContent = error.message || 'Feedback was not submitted. Your text was preserved. Please retry.';
      }
    }
  });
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
