// Admin Dashboard Page
let memberDirectory = {
  status: 'idle',
  members: [],
  message: '',
  messageIsError: false,
  saving: false,
};
let memberDirectoryRequestId = 0;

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

function renderMeetingControlSection() {
  const { status } = state.meeting;
  const actions = {
    ready: '<button type="button" data-action="start" class="btn btn-success">Start meeting</button>',
    active: '<button type="button" data-action="finish" class="btn btn-danger">Finish Meeting</button>',
    finished: `<p class="text-muted">Feedback delivery is not available in this local prototype.</p>
      <button type="button" data-action="reset" class="btn btn-warning">Reset for New Meeting</button>`,
  };
  return `
    <div class="card">
      <h2>Meeting Control</h2>
      <p class="font-semibold mb-4">Status: ${escapeHtml(status.toUpperCase())}</p>
      ${actions[status]}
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
    <form id="setupForm" class="card space-y-6">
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
      <button type="submit" class="btn btn-primary">Save setup</button>
      <p id="setupMessage" role="status"></p>
    </form>
  `;
}

function renderResultsSection() {
  const results = state.getVoteResults();
  return `
    <div class="card">
      <h2>Results</h2>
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
  content.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'start') {
      state.startMeeting();
      router.navigateTo('admin/dashboard');
    } else if (action === 'finish' && confirm('Finish this meeting? Feedback and voting will close.')) {
      state.finishMeeting();
      router.navigateTo('admin/dashboard');
    } else if (action === 'reset' && confirm('Reset for a new meeting? Current participants, feedback, votes, and results will be cleared.')) {
      state.resetMeeting();
      router.navigateTo('admin/dashboard');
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

        const meetingMembers = [
          ...state.meeting.preparedSpeakers, state.meeting.toastmaster, state.meeting.topicsmaster,
          state.meeting.generalEvaluator, ...state.meeting.evaluators, ...state.meeting.tableTopicsParticipants,
        ];
        meetingMembers.filter((item) => item && item.id === savedMember.id)
          .forEach((item) => { item.name = savedMember.name; });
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
      const member = (id) => memberDirectory.members.find((item) => item.id === id);
      const selected = (name) => data.getAll(name).map(member).filter(Boolean).map(({ id, name }) => ({ id, name }));
      const speakerIds = [data.get('speaker0'), data.get('speaker1'), data.get('speaker2')].filter(Boolean);
      if (new Set(speakerIds).size !== speakerIds.length) {
        document.getElementById('setupMessage').textContent = 'Select each speaker only once.';
        return;
      }
      const role = (name) => {
        const selectedMember = member(data.get(name));
        return selectedMember ? { id: selectedMember.id, name: selectedMember.name } : null;
      };
      const oldGuests = state.meeting.tableTopicsParticipants.filter((item) => item.isGuest);
      const guestNames = data.get('guests').split('\n').map((name) => name.trim()).filter(Boolean);
      if (new Set(guestNames.map((name) => name.toLowerCase())).size !== guestNames.length) {
        document.getElementById('setupMessage').textContent = 'Enter each guest only once.';
        return;
      }
      state.meeting.preparedSpeakers = speakerIds.map(member).map(({ id, name }) => ({ id, name }));
      state.meeting.toastmaster = role('toastmaster');
      state.meeting.topicsmaster = role('topicsmaster');
      state.meeting.generalEvaluator = role('generalEvaluator');
      state.meeting.evaluators = selected('evaluators');
      state.meeting.tableTopicsParticipants = [
        ...selected('participants').map((item) => ({ ...item, isGuest: false })),
        ...guestNames.map((name) => oldGuests.find((item) => item.name === name)
          || { id: state.createId(), name, isGuest: true }),
      ];
      document.getElementById('setupMessage').textContent = 'Meeting setup saved.';
    }
  });

  if (router.currentPage === 'admin-members' || router.currentPage === 'admin-meeting-setup') {
    loadMemberDirectory();
  }
}
