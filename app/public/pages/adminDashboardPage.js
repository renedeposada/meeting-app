// Admin Dashboard Page
let memberDirectory = {
  status: 'idle',
  members: [],
  message: '',
  messageIsError: false,
  saving: false,
};
let memberDirectoryRequestId = 0;
let voteResults = { status: 'idle', message: '' };
let voteResultsRequestId = 0;
const meetingUi = {
  setupSaving: false,
  setupMessage: '',
  setupMessageIsError: false,
  setupConflict: false,
  actionSaving: false,
  actionMessage: '',
  actionMessageIsError: false,
  actionConflict: false,
};

function clearMemberDirectory() {
  memberDirectoryRequestId += 1;
  memberDirectory = {
    status: 'idle',
    members: [],
    message: '',
    messageIsError: false,
    saving: false,
  };
}

adminAuth.subscribe(() => {
  if (adminAuth.status !== 'authorized') clearMemberDirectory();
});

router.subscribe(() => {
  if (!['admin-members', 'admin-meeting-setup'].includes(router.currentPage)) {
    clearMemberDirectory();
  }
});

function renderAdminDashboard() {
  const section = router.currentPage.slice('admin-'.length);
  const sections = {
    dashboard: ['Meeting Control', renderMeetingControlSection],
    members: ['Members', renderMembersSection],
    'meeting-setup': ['Meeting Setup', renderMeetingSetupSection],
    results: ['Results', renderResultsSection],
  };
  const current = sections[section] ? section : 'dashboard';

  return `
    <div class="min-h-screen bg-gray-50">
      <div class="admin-header">
        <p class="brand-eyebrow">Meeting Companion</p>
        <div class="admin-header-title">
          <span>${escapeHtml(state.club.name)} - Admin</span>
          <div class="admin-actions">
            <a href="#home" class="nav-link">Participant view</a>
            <button type="button" data-action="sign-out" class="btn btn-link">Sign out</button>
          </div>
        </div>
        <p id="adminAuthMessage" role="alert" class="text-center">${escapeHtml(adminAuth.signOutError)}</p>
        <nav class="admin-nav" aria-label="Administration">
          ${Object.entries(sections).map(([id, [label]]) => `
            <a href="#admin/${id}" class="tab admin-tab ${id === current ? 'active' : ''}">${label}</a>
          `).join('')}
        </nav>
      </div>
      <div class="admin-content" id="adminContent">${sections[current][1]()}</div>
    </div>
  `;
}

function hasSavedWinners() {
  return state.getVotingCategories().every(({ winnerField }) => Array.isArray(state.meeting[winnerField]));
}

function renderMeetingControlSection() {
  if (state.meetingSyncStatus === 'loading') {
    return '<div class="card"><h2>Meeting Control</h2><p class="text-muted" role="status">Loading the current meeting...</p></div>';
  }
  if (state.meetingSyncStatus === 'error') {
    return `<div class="card">
      <h2>Meeting Control</h2>
      <p class="text-error" role="alert">Meeting information is temporarily unavailable.</p>
      <button type="button" data-action="retry-meeting" class="btn btn-secondary">Retry</button>
    </div>`;
  }

  const { status, votingClosed } = state.meeting;
  const saveWinnersButton = hasSavedWinners()
    ? ''
    : '<button type="button" data-action="save-winners" class="btn btn-primary">Count votes and save winners</button>';
  const actions = {
    ready: '<button type="button" data-action="start" class="btn btn-success">Start meeting</button>',
    active: `${votingClosed
      ? saveWinnersButton
      : '<button type="button" data-action="close-voting" class="btn btn-primary">Close Voting</button>'}
      <button type="button" data-action="finish" class="btn btn-danger">Finish Meeting</button>`,
    finished: `<p class="text-muted">Feedback delivery is not available in this local prototype.</p>
      ${saveWinnersButton}
      <button type="button" data-action="reset" class="btn btn-warning">Reset for New Meeting</button>`,
  };
  return `
    <div class="card">
      <h2>Meeting Control</h2>
      <p class="font-semibold mb-4">Status: ${escapeHtml(status.toUpperCase())}</p>
      ${status === 'active' ? `<p class="mb-4">Voting: ${votingClosed ? 'Closed' : 'Open'}</p>` : ''}
      ${actions[status].replaceAll('<button', `<button ${meetingUi.actionSaving ? 'disabled' : ''}`)}
      <p class="${meetingUi.actionMessageIsError ? 'text-error' : 'text-success'}" role="${meetingUi.actionMessageIsError ? 'alert' : 'status'}">${escapeHtml(meetingUi.actionMessage)}</p>
      ${meetingUi.actionConflict
        ? '<button type="button" data-action="retry-meeting" class="btn btn-secondary">Reload latest meeting</button>'
        : ''}
    </div>
  `;
}

function renderMembersSection(editId = null, adding = false) {
  const editing = memberDirectory.members.find((member) => member.id === editId);
  const form = (adding || editing) && memberDirectory.status === 'loaded' ? `
    <form id="memberForm" class="card space-y-3" data-id="${editing ? escapeHtml(editing.id) : ''}">
      <h3>${editing ? 'Edit member' : 'Add member'}</h3>
      <div class="form-group">
        <label for="memberName">Name</label>
        <input id="memberName" name="name" type="text" required value="${editing ? escapeHtml(editing.name) : ''}">
      </div>
      <div class="form-group">
        <label for="memberEmail">Email</label>
        <input id="memberEmail" name="email" type="email" required value="${editing ? escapeHtml(editing.email) : ''}">
      </div>
      <label class="checkbox-label">
        <input type="checkbox" name="active" ${!editing || editing.active ? 'checked' : ''}> Active
      </label>
      <button type="submit" class="btn btn-primary" ${memberDirectory.saving ? 'disabled' : ''}>Save member</button>
      <button type="button" class="btn btn-link" data-action="cancel-member" ${memberDirectory.saving ? 'disabled' : ''}>Cancel</button>
    </form>
  ` : '';

  let list = '';
  if (memberDirectory.status === 'idle' || memberDirectory.status === 'loading') {
    list = '<p class="text-muted" role="status">Loading members...</p>';
  } else if (memberDirectory.status === 'error') {
    list = `<p class="text-error" role="alert">${escapeHtml(memberDirectory.message)}</p>
      <button type="button" data-action="retry-members" class="btn btn-secondary">Retry</button>`;
  } else if (memberDirectory.members.length === 0) {
    list = '<p class="text-muted">No members have been added yet.</p>';
  } else {
    list = `<div class="space-y-3">
      ${memberDirectory.members.map((member) => `
        <div class="list-item">
          <div>
            <div class="font-semibold">${escapeHtml(member.name)}</div>
            <div class="text-sm">${escapeHtml(member.email)}</div>
          </div>
          <div class="flex gap-2">
            <span class="status ${member.active ? 'status-active' : 'status-inactive'}">${member.active ? 'Active' : 'Inactive'}</span>
            <button type="button" data-action="edit-member" data-id="${escapeHtml(member.id)}" class="btn btn-link">Edit</button>
          </div>
        </div>
      `).join('')}
    </div>`;
  }

  return `
    <div class="card">
      <div class="flex-between mb-6">
        <h2>Members</h2>
        <button type="button" data-action="add-member" class="btn btn-primary" ${memberDirectory.status !== 'loaded' || memberDirectory.saving ? 'disabled' : ''}>Add member</button>
      </div>
      <p id="memberMessage" class="${memberDirectory.messageIsError ? 'text-error' : 'text-success'}" role="${memberDirectory.messageIsError ? 'alert' : 'status'}">${escapeHtml(memberDirectory.message)}</p>
      ${form}
      ${list}
    </div>
  `;
}

function memberOptions(selectedIds = []) {
  return memberDirectory.members.filter((member) => member.active || selectedIds.includes(member.id))
    .map((member) => `<option value="${escapeHtml(member.id)}" ${selectedIds.includes(member.id) ? 'selected' : ''}>${escapeHtml(member.name)}${member.active ? '' : ' (inactive)'}</option>`)
    .join('');
}

function renderMeetingSetupSection() {
  if (state.meetingSyncStatus !== 'loaded') {
    const loading = state.meetingSyncStatus === 'loading';
    return `<div class="card">
      <h2>Meeting Setup</h2>
      <p class="${loading ? 'text-muted' : 'text-error'}" role="${loading ? 'status' : 'alert'}">${loading
        ? 'Loading the current meeting...'
        : 'Meeting information is temporarily unavailable.'}</p>
      ${loading
        ? ''
        : '<button type="button" data-action="retry-meeting" class="btn btn-secondary">Retry</button>'}
    </div>`;
  }

  if (memberDirectory.status !== 'loaded') {
    const loading = memberDirectory.status === 'idle' || memberDirectory.status === 'loading';
    const message = loading ? 'Loading members...' : memberDirectory.message;
    return `<div class="card">
      <h2>Meeting Setup</h2>
      <p class="${loading ? 'text-muted' : 'text-error'}" role="${loading ? 'status' : 'alert'}">${escapeHtml(message)}</p>
      ${loading ? '' : '<button type="button" data-action="retry-members" class="btn btn-secondary">Retry</button>'}
    </div>`;
  }

  const meeting = state.meeting;
  const select = (name, label, selected) => `
    <div class="form-group">
      <label for="${name}">${label}</label>
      <select id="${name}" name="${name}">
        <option value="">Select member</option>
        ${memberOptions(selected ? [selected.id] : [])}
      </select>
    </div>`;
  const guests = meeting.tableTopicsParticipants.filter((participant) => participant.isGuest)
    .map((guest) => guest.name).join('\n');
  return `
    <form id="setupForm" class="card space-y-6" data-revision="${state.meetingRevision}" data-dirty="false">
      <h2>Meeting Setup</h2>
      <p class="text-muted">Status: ${escapeHtml(meeting.status)}</p>
      <h3>Prepared Speakers</h3>
      ${[0, 1, 2].map((index) => select(`speaker${index}`, `Speaker ${index + 1}`, meeting.preparedSpeakers[index])).join('')}
      <h3>Key Roles</h3>
      ${select('toastmaster', 'Toastmaster', meeting.toastmaster)}
      ${select('topicsmaster', 'Topicsmaster', meeting.topicsmaster)}
      ${select('generalEvaluator', 'General Evaluator', meeting.generalEvaluator)}
      <div class="form-group">
        <label for="evaluators">Evaluators (select multiple)</label>
        <select id="evaluators" name="evaluators" multiple size="5">
          ${memberOptions(meeting.evaluators.map((member) => member.id))}
        </select>
      </div>
      <div class="form-group">
        <label for="participants">Table Topics members (select multiple)</label>
        <select id="participants" name="participants" multiple size="5">
          ${memberOptions(meeting.tableTopicsParticipants.filter((participant) => !participant.isGuest).map((member) => member.id))}
        </select>
      </div>
      <div class="form-group">
        <label for="guests">Table Topics guests (one name per line)</label>
        <textarea id="guests" name="guests">${escapeHtml(guests)}</textarea>
      </div>
      <button type="submit" class="btn btn-primary" ${meetingUi.setupSaving ? 'disabled' : ''}>${meetingUi.setupSaving ? 'Saving...' : 'Save setup'}</button>
      <p id="setupMessage" class="${meetingUi.setupMessageIsError ? 'text-error' : 'text-success'}" role="${meetingUi.setupMessageIsError ? 'alert' : 'status'}">${escapeHtml(meetingUi.setupMessage)}</p>
      <button type="button" id="reloadSetupButton" data-action="reload-setup" class="btn btn-secondary" ${meetingUi.setupConflict ? '' : 'hidden'}>Reload latest configuration</button>
    </form>
  `;
}

function renderResultsSection() {
  if (state.meetingSyncStatus !== 'loaded') {
    return '<div class="card"><h2>Results</h2><p class="text-muted" role="status">Current meeting information is unavailable.</p></div>';
  }
  if (voteResults.status !== 'loaded') {
    const failed = voteResults.status === 'error';
    return `<div class="card">
      <h2>Results</h2>
      <p class="${failed ? 'text-error' : 'text-muted'}" role="${failed ? 'alert' : 'status'}">${failed ? escapeHtml(voteResults.message) : 'Loading votes...'}</p>
      ${failed ? '<button type="button" data-action="refresh-votes" class="btn btn-secondary">Retry</button>' : ''}
    </div>`;
  }
  const results = state.getVoteResults();
  return `
    <div class="card">
      <div class="flex-between">
        <h2>Results</h2>
        <button type="button" data-action="refresh-votes" class="btn btn-secondary">Refresh</button>
      </div>
      <div class="space-y-8 mt-6">
        ${state.getVotingCategories().map((category) => {
          const candidates = Object.values(results[category.id].votes).sort((a, b) => b.count - a.count);
          const max = candidates[0]?.count || 0;
          const winners = candidates.filter((candidate) => candidate.count === max);
          return `
            <div>
              <h3>${escapeHtml(category.name)}</h3>
              ${max === 0 ? '<p class="text-muted">No votes yet.</p>' : `
                ${candidates.map((item) => `<div class="delivery-status"><span>${escapeHtml(item.candidate.name)}</span><span>${item.count}</span></div>`).join('')}
                <p class="font-semibold">${winners.length > 1 ? 'Tie' : 'Winner'}: ${winners.map((item) => escapeHtml(item.candidate.name)).join(', ')}</p>
              `}
            </div>`;
        }).join('')}
      </div>
      <h3 class="mt-6">Feedback recorded in this session</h3>
      ${state.feedback.length ? state.feedback.map((item) => {
        const recipient = state.getFeedbackRecipients().find((member) => member.id === item.recipientId);
        return `<div class="card">
          <strong>${escapeHtml(recipient?.name || item.recipientName || 'Former recipient')}</strong>
          <p>From: ${escapeHtml(item.senderName || 'Anonymous')}</p>
          <p>What worked well: ${escapeHtml(item.wellWorked)}</p>
          <p>What could improve: ${escapeHtml(item.improve)}</p>
        </div>`;
      }).join('') : '<p class="text-muted">No feedback yet.</p>'}
    </div>
  `;
}

function refreshCurrentAdminContent() {
  const content = document.getElementById('adminContent');
  if (!content) return;
  if (router.currentPage === 'admin-members') {
    content.innerHTML = renderMembersSection();
  } else if (router.currentPage === 'admin-meeting-setup') {
    content.innerHTML = renderMeetingSetupSection();
  } else if (router.currentPage === 'admin-results') {
    content.innerHTML = renderResultsSection();
  }
}

function refreshAdminPage() {
  if (window.meetingApp) {
    window.meetingApp.render();
  } else {
    refreshCurrentAdminContent();
  }
}

async function loadVoteResults() {
  if (state.meetingSyncStatus !== 'loaded') return;
  const requestId = ++voteResultsRequestId;
  voteResults = { status: 'loading', message: '' };
  refreshCurrentAdminContent();
  try {
    const votes = await voteService.listVotes(state.meetingGeneration);
    if (requestId !== voteResultsRequestId) return;
    state.votes = votes;
    voteResults = { status: 'loaded', message: '' };
  } catch (error) {
    if (requestId !== voteResultsRequestId) return;
    voteResults = { status: 'error', message: error.message };
  }
  refreshCurrentAdminContent();
}

// Runs after voting is closed, so no vote can arrive after the count.
async function countVotesAndSaveWinners() {
  state.votes = await voteService.listVotes(state.meetingGeneration);
  state.applyMeetingSnapshot(await meetingService.saveWinners(
    state.getWinners(),
    state.meetingRevision,
    state.meeting
  ));
}

async function performMeetingAction(action) {
  if (meetingUi.actionSaving || state.meetingSyncStatus !== 'loaded') return;
  meetingUi.actionSaving = true;
  meetingUi.actionMessage = 'Saving meeting...';
  meetingUi.actionMessageIsError = false;
  meetingUi.actionConflict = false;
  refreshAdminPage();

  let countingVotes = false;
  try {
    if (action === 'save-winners') {
      countingVotes = true;
      await countVotesAndSaveWinners();
      meetingUi.actionSaving = false;
      meetingUi.actionMessage = 'Winners saved. See Results.';
      refreshAdminPage();
      return;
    }
    let result;
    if (action === 'reset') {
      result = await meetingService.resetMeeting(state.meetingRevision, state.meeting);
    } else if (action === 'close-voting') {
      result = await meetingService.closeVoting(state.meetingRevision, state.meeting);
    } else {
      result = await meetingService.updateStatus(
        action === 'start' ? 'active' : 'finished',
        state.meetingRevision,
        state.meeting
      );
    }
    state.applyMeetingSnapshot(result);
    if (action === 'reset') state.clearLocalActivity();
    if ((action === 'finish' || action === 'close-voting') && !hasSavedWinners()) {
      countingVotes = true;
      await countVotesAndSaveWinners();
    }
    meetingUi.actionSaving = false;
    meetingUi.actionMessage = {
      reset: 'Meeting reset for the next meeting.',
      start: 'Meeting started.',
      'close-voting': 'Voting closed and winners saved. See Results.',
      finish: 'Meeting finished and winners saved. See Results.',
    }[action];
    meetingUi.actionMessageIsError = false;
    refreshAdminPage();
  } catch (error) {
    meetingUi.actionSaving = false;
    meetingUi.actionMessage = countingVotes
      ? `Voting is closed, but the winners were not saved. ${error.message}`
      : error.message;
    meetingUi.actionMessageIsError = true;
    meetingUi.actionConflict = error.code === 'conflict';
    refreshAdminPage();
  }
}

async function reloadCurrentMeeting() {
  if (state.meetingSyncStatus === 'error') {
    window.meetingApp?.restartMeetingListener();
    return;
  }
  try {
    state.applyMeetingSnapshot(await meetingService.loadCurrentMeeting());
    meetingUi.actionConflict = false;
    meetingUi.actionMessage = '';
    meetingUi.actionMessageIsError = false;
    refreshAdminPage();
  } catch (error) {
    meetingUi.actionMessage = error.message;
    meetingUi.actionMessageIsError = true;
    refreshAdminPage();
  }
}

async function reloadMeetingSetup() {
  try {
    state.applyMeetingSnapshot(await meetingService.loadCurrentMeeting());
    meetingUi.setupSaving = false;
    meetingUi.setupMessage = '';
    meetingUi.setupMessageIsError = false;
    meetingUi.setupConflict = false;
    refreshAdminPage();
  } catch (error) {
    meetingUi.setupSaving = false;
    meetingUi.setupMessage = error.message;
    meetingUi.setupMessageIsError = true;
    meetingUi.setupConflict = true;
    refreshAdminPage();
  }
}

async function loadMemberDirectory() {
  if (memberDirectory.status === 'loading' || memberDirectory.status === 'loaded') return;

  const requestId = ++memberDirectoryRequestId;
  memberDirectory.status = 'loading';
  memberDirectory.message = '';
  refreshCurrentAdminContent();

  try {
    const members = await memberService.listMembers();
    if (requestId !== memberDirectoryRequestId) return;
    memberDirectory = {
      status: 'loaded',
      members,
      message: '',
      messageIsError: false,
      saving: false,
    };
  } catch (error) {
    if (requestId !== memberDirectoryRequestId) return;
    memberDirectory = {
      status: 'error',
      members: [],
      message: error.message,
      messageIsError: true,
      saving: false,
    };
  }
  refreshCurrentAdminContent();
}

function attachAdminEventListeners() {
  const content = document.getElementById('adminContent');
  if (!content) return;

  document.querySelector('[data-action="sign-out"]').addEventListener('click', async () => {
    try {
      await adminAuth.signOut();
    } catch (error) {
      const message = document.getElementById('adminAuthMessage');
      if (message) message.textContent = error.message;
    }
  });
  content.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'start') {
      await performMeetingAction('start');
    } else if (action === 'close-voting' && confirm('Close voting? It cannot be reopened in this meeting. Feedback stays open.')) {
      await performMeetingAction('close-voting');
    } else if (action === 'finish' && confirm('Finish this meeting? Feedback and voting will close.')) {
      await performMeetingAction('finish');
    }     else if (action === 'reset' && confirm('Reset for a new meeting? Current participants, votes, and results will be cleared. Previously submitted feedback is preserved for future delivery.')) {
      await performMeetingAction('reset');
    } else if (action === 'save-winners') {
      await performMeetingAction('save-winners');
    } else if (action === 'refresh-votes') {
      await loadVoteResults();
    } else if (action === 'retry-meeting') {
      if (state.meetingSyncStatus === 'error') {
        window.meetingApp?.restartMeetingListener();
      } else {
        await reloadCurrentMeeting();
      }
    } else if (action === 'reload-setup') {
      await reloadMeetingSetup();
    } else if (action === 'retry-members') {
      loadMemberDirectory();
    } else if (action === 'add-member') {
      memberDirectory.message = '';
      content.innerHTML = renderMembersSection(null, true);
    } else if (action === 'edit-member') {
      memberDirectory.message = '';
      content.innerHTML = renderMembersSection(button.dataset.id);
    } else if (action === 'cancel-member') {
      memberDirectory.message = '';
      content.innerHTML = renderMembersSection();
    }
  });

  const markSetupDirty = (event) => {
    const form = event.target.closest?.('#setupForm');
    if (form) form.dataset.dirty = 'true';
  };
  content.addEventListener('input', markSetupDirty);
  content.addEventListener('change', markSetupDirty);

  content.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const data = new FormData(form);
    if (form.id === 'memberForm') {
      if (memberDirectory.status !== 'loaded' || memberDirectory.saving) return;
      const directoryForSave = memberDirectory;
      const memberId = form.dataset.id;
      const name = data.get('name');
      const email = data.get('email');
      const active = data.has('active');
      const saveButton = form.querySelector('button[type="submit"]');
      const message = document.getElementById('memberMessage');
      directoryForSave.saving = true;
      directoryForSave.message = '';
      saveButton.disabled = true;
      saveButton.textContent = 'Saving...';
      if (message) {
        message.textContent = 'Saving member...';
        message.className = 'text-muted';
        message.setAttribute('role', 'status');
      }

      try {
        const savedMember = memberId
          ? await memberService.updateMember(memberId, { name, email, active })
          : await memberService.addMember({ name, email, active });
        if (directoryForSave !== memberDirectory) return;

        const existingIndex = memberDirectory.members.findIndex((member) => member.id === savedMember.id);
        if (existingIndex === -1) {
          memberDirectory.members.push(savedMember);
        } else {
          memberDirectory.members[existingIndex] = savedMember;
        }

        memberDirectory.saving = false;
        memberDirectory.message = 'Member saved.';
        memberDirectory.messageIsError = false;
        content.innerHTML = renderMembersSection();
      } catch (error) {
        if (directoryForSave !== memberDirectory) return;
        memberDirectory.saving = false;
        memberDirectory.message = error.message;
        memberDirectory.messageIsError = true;
        if (message) {
          message.textContent = error.message;
          message.className = 'text-error';
          message.setAttribute('role', 'alert');
        }
        saveButton.disabled = false;
        saveButton.textContent = 'Save member';
      }
      return;
    }

    if (form.id === 'setupForm') {
      if (meetingUi.setupSaving) return;
      const member = (id) => memberDirectory.members.find((item) => item.id === id);
      const selected = (name) => data.getAll(name).map(member).filter(Boolean).map(({ id, name }) => ({ id, name }));
      const speakerIds = [data.get('speaker0'), data.get('speaker1'), data.get('speaker2')].filter(Boolean);
      if (new Set(speakerIds).size !== speakerIds.length) {
        const message = document.getElementById('setupMessage');
        message.textContent = 'Select each speaker only once.';
        message.setAttribute('role', 'alert');
        return;
      }
      const role = (name) => {
        const selectedMember = member(data.get(name));
        return selectedMember ? { id: selectedMember.id, name: selectedMember.name } : null;
      };
      const oldGuests = state.meeting.tableTopicsParticipants.filter((item) => item.isGuest);
      const guestNames = data.get('guests').split('\n').map((name) => name.trim()).filter(Boolean);
      if (new Set(guestNames.map((name) => name.toLowerCase())).size !== guestNames.length) {
        const message = document.getElementById('setupMessage');
        message.textContent = 'Enter each guest only once.';
        message.setAttribute('role', 'alert');
        return;
      }

      const remainingGuests = [...oldGuests];
      const guests = guestNames.map((name, index) => {
        const exactIndex = remainingGuests.findIndex((guest) => guest.name === name);
        const previous = exactIndex >= 0
          ? remainingGuests.splice(exactIndex, 1)[0]
          : remainingGuests.shift() || oldGuests[index];
        return previous
          ? { id: previous.id, name, isGuest: true }
          : { id: state.createId(), name, isGuest: true };
      });
      const nextMeeting = {
        ...state.meeting,
        preparedSpeakers: speakerIds.map(member).map(({ id, name }) => ({ id, name, isGuest: false })),
        toastmaster: role('toastmaster'),
        topicsmaster: role('topicsmaster'),
        generalEvaluator: role('generalEvaluator'),
        evaluators: selected('evaluators').map((item) => ({ ...item, isGuest: false })),
        tableTopicsParticipants: [
          ...selected('participants').map((item) => ({ ...item, isGuest: false })),
          ...guests,
        ],
      };
      meetingUi.setupSaving = true;
      meetingUi.setupMessage = 'Saving meeting setup...';
      meetingUi.setupMessageIsError = false;
      meetingUi.setupConflict = false;
      const saveButton = form.querySelector('button[type="submit"]');
      const message = document.getElementById('setupMessage');
      saveButton.disabled = true;
      saveButton.textContent = 'Saving...';
      message.textContent = meetingUi.setupMessage;
      message.setAttribute('role', 'status');

      try {
        const result = await meetingService.saveConfiguration(
          nextMeeting,
          Number(form.dataset.revision),
          state.meeting
        );
        state.applyMeetingSnapshot(result);
        meetingUi.setupSaving = false;
        meetingUi.setupMessage = 'Meeting setup saved.';
        meetingUi.setupMessageIsError = false;
        form.dataset.revision = String(result.revision);
        form.dataset.dirty = 'false';
        saveButton.disabled = false;
        saveButton.textContent = 'Save setup';
        message.textContent = meetingUi.setupMessage;
        message.className = 'text-success';
        message.setAttribute('role', 'status');
      } catch (error) {
        meetingUi.setupSaving = false;
        meetingUi.setupMessage = error.message;
        meetingUi.setupMessageIsError = true;
        meetingUi.setupConflict = error.code === 'conflict';
        message.textContent = error.message;
        message.className = 'text-error';
        message.setAttribute('role', 'alert');
        saveButton.disabled = false;
        saveButton.textContent = 'Save setup';
        const reloadButton = document.getElementById('reloadSetupButton');
        if (reloadButton) reloadButton.hidden = !meetingUi.setupConflict;
      }
    }
  });

  if (router.currentPage === 'admin-members' || router.currentPage === 'admin-meeting-setup') {
    loadMemberDirectory();
  } else if (router.currentPage === 'admin-results') {
    loadVoteResults();
  }
}
