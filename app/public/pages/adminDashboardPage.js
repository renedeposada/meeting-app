// Admin Dashboard Page
let memberDirectory = {
  status: 'idle',
  members: [],
  message: '',
  messageIsError: false,
  saving: false,
};
let memberDirectoryRequestId = 0;
const TOPICS_SLOTS = Array.from({ length: 10 }, (_, index) => index);
const GUEST_CHOICE = '+guest'; // Not a valid member ID, so it can't match one.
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
  countedGeneration: null, // The meeting whose votes are in state.votes after voting closed.
  tieChoices: {},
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

// Awards where the admin still has to choose between the people with the most votes.
function pendingTies() {
  if (hasSavedWinners() || meetingUi.countedGeneration !== state.meetingGeneration) return [];
  const winners = state.getWinners();
  return state.getVotingCategories()
    .filter(({ winnerField }) => winners[winnerField].length > 1)
    .map((category) => ({
      ...category,
      tied: category.candidates.filter(({ participantId }) => winners[category.winnerField].includes(participantId)),
    }));
}

function renderTies(ties) {
  return `
    <div class="space-y-4 mb-4">
      <p class="font-semibold">There is a tie. Choose the winner:</p>
      ${ties.map(({ name, winnerField, tied }) => `
        <fieldset class="card vote-award">
          <legend>${escapeHtml(name)}</legend>
          ${tied.map((candidate) => `
            <label class="radio-option">
              <input type="radio" name="tie-${winnerField}" value="${escapeHtml(candidate.participantId)}" ${meetingUi.tieChoices[winnerField] === candidate.participantId ? 'checked' : ''}>
              ${escapeHtml(candidate.name)}
            </label>
          `).join('')}
        </fieldset>
      `).join('')}
      <button type="button" data-action="choose-winners" class="btn btn-primary">Save winners</button>
    </div>`;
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
  const ties = pendingTies();
  let saveWinnersButton = '';
  if (ties.length > 0) {
    saveWinnersButton = renderTies(ties);
  } else if (!hasSavedWinners()) {
    saveWinnersButton = '<button type="button" data-action="save-winners" class="btn btn-primary">Count votes and save winners</button>';
  }
  const actions = {
    ready: '<button type="button" data-action="start" class="btn btn-success">Start meeting</button>',
    active: `${votingClosed
      ? saveWinnersButton
      : '<button type="button" data-action="close-voting" class="btn btn-primary">Close Voting</button>'}
      <button type="button" data-action="finish" class="btn btn-danger">Finish Meeting</button>`,
    finished: `<p class="text-muted">Feedback emails aren't available yet. The feedback stays saved.</p>
      ${saveWinnersButton}
      <button type="button" data-action="reset" class="btn btn-warning">Reset for New Meeting</button>`,
  };
  return `
    <div class="card">
      <h2>Meeting Control</h2>
      <p class="meeting-status meeting-status-${status}">Status: ${escapeHtml(status.toUpperCase())}</p>
      ${status === 'active' ? `<p class="mb-4">Voting: ${votingClosed ? 'Closed' : 'Open'}</p>` : ''}
      <div class="meeting-actions">${actions[status].replaceAll('<button', `<button ${meetingUi.actionSaving ? 'disabled' : ''}`)}</div>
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
  const select = (name, label, selected, hidden = false) => `
    <div id="${name}Field" class="form-group" ${hidden ? 'hidden' : ''}>
      <label for="${name}">${label}</label>
      <select id="${name}" name="${name}">
        <option value="">Not filled</option>
        ${memberOptions(selected ? [selected.id] : [])}
      </select>
    </div>`;
  const topics = meeting.tableTopicsParticipants;
  const topicsSlot = (slot) => {
    const person = topics[slot];
    const guest = person?.isGuest ? person : null;
    return `
      <div id="topics${slot}Field" class="form-group" ${slot > topics.length ? 'hidden' : ''}>
        <label for="topics${slot}">Table Topics speaker ${slot + 1}</label>
        <select id="topics${slot}" name="topics${slot}">
          <option value="">Not filled</option>
          <option value="${GUEST_CHOICE}" ${guest ? 'selected' : ''}>Guest (type a name)</option>
          ${memberOptions(person && !guest ? [person.id] : [])}
        </select>
        <div id="guest${slot}Field" class="mt-4" ${guest ? '' : 'hidden'}>
          <label for="guestName${slot}">Guest name</label>
          <input type="text" id="guestName${slot}" name="guestName${slot}" maxlength="120" value="${escapeHtml(guest?.name || '')}">
          <input type="hidden" id="guestId${slot}" name="guestId${slot}" value="${escapeHtml(guest?.id || '')}">
        </div>
      </div>`;
  };
  return `
    <form id="setupForm" class="card space-y-6" data-revision="${state.meetingRevision}" data-dirty="false">
      <h2>Meeting Setup</h2>
      <p class="text-muted">Status: ${escapeHtml(meeting.status)}</p>
      <p class="text-muted">Leave a role as "Not filled" if nobody has it. It won't appear in voting or feedback.</p>
      <h3>Prepared Speakers and Evaluators</h3>
      ${[0, 1, 2].map((index) => `<div class="field-pair">
        ${select(`speaker${index}`, `Speaker ${index + 1}`, meeting.preparedSpeakers[index])}
        ${select(`evaluator${index}`, `Evaluator for Speaker ${index + 1}`, meeting.evaluators[index], !meeting.preparedSpeakers[index])}
      </div>`).join('')}
      <h3>Key Roles</h3>
      ${select('toastmaster', 'Toastmaster', meeting.toastmaster)}
      ${select('topicsmaster', 'Topicsmaster', meeting.topicsmaster)}
      ${select('generalEvaluator', 'General Evaluator', meeting.generalEvaluator)}
      <h3>Table Topics</h3>
      <p class="text-muted">Choose a member or a guest. The next slot opens by itself, up to ${TOPICS_SLOTS.length}.</p>
      ${TOPICS_SLOTS.map(topicsSlot).join('')}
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
          const tie = candidates.filter((candidate) => candidate.count === max).map((item) => item.candidate);
          const saved = state.getSavedWinners(category);
          const winners = saved?.length ? saved : tie;
          return `
            <div>
              <h3>${escapeHtml(category.name)}</h3>
              ${max === 0 ? '<p class="text-muted">No votes yet.</p>' : `
                ${candidates.map((item) => `<div class="delivery-status"><span>${escapeHtml(item.candidate.name)}</span><span>${item.count}</span></div>`).join('')}
                <p class="font-semibold">${winners.length > 1 ? 'Tie' : 'Winner'}: ${winners.map((winner) => escapeHtml(winner.name)).join(', ')}${tie.length > 1 && winners.length === 1 ? ' (chosen after a tie)' : ''}</p>
              `}
            </div>`;
        }).join('')}
      </div>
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

async function saveWinners(winners) {
  state.applyMeetingSnapshot(await meetingService.saveWinners(
    winners,
    state.meetingRevision,
    state.meeting
  ));
}

// Runs after voting is closed, so no vote can arrive after the count. With a tie,
// nothing is saved until the admin chooses. Returns whether the winners were saved.
async function countVotesAndSaveWinners() {
  const { meetingGeneration } = state;
  state.votes = await voteService.listVotes(meetingGeneration);
  if (meetingUi.countedGeneration !== meetingGeneration) meetingUi.tieChoices = {};
  meetingUi.countedGeneration = meetingGeneration;
  if (pendingTies().length > 0) return false;
  await saveWinners(state.getWinners());
  return true;
}

async function saveChosenWinners() {
  const winners = state.getWinners();
  pendingTies().forEach(({ winnerField, tied }) => {
    const choice = meetingUi.tieChoices[winnerField];
    if (!tied.some(({ participantId }) => participantId === choice)) {
      throw new Error('Choose a winner for each tie.');
    }
    winners[winnerField] = [choice];
  });
  await saveWinners(winners);
}

async function performMeetingAction(action) {
  if (meetingUi.actionSaving || state.meetingSyncStatus !== 'loaded') return;
  meetingUi.actionSaving = true;
  meetingUi.actionMessage = 'Saving meeting...';
  meetingUi.actionMessageIsError = false;
  meetingUi.actionConflict = false;
  refreshAdminPage();

  let countingVotes = false;
  const tieMessage = 'Voting is closed. Choose the winner of each tie to finish.';
  try {
    if (action === 'save-winners' || action === 'choose-winners') {
      countingVotes = true;
      let saved = true;
      if (action === 'choose-winners') await saveChosenWinners();
      else saved = await countVotesAndSaveWinners();
      meetingUi.actionSaving = false;
      meetingUi.actionMessage = saved ? 'Winners saved. See Results.' : tieMessage;
      refreshAdminPage();
      return;
    }
    let result;
    let winnersSaved = true;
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
    if (action === 'reset') state.votes = [];
    if ((action === 'finish' || action === 'close-voting') && !hasSavedWinners()) {
      countingVotes = true;
      winnersSaved = await countVotesAndSaveWinners();
    }
    meetingUi.actionSaving = false;
    meetingUi.actionMessage = !winnersSaved ? tieMessage : {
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
    } else if (action === 'save-winners' || action === 'choose-winners') {
      await performMeetingAction(action);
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
  // Choosing a Table Topics speaker opens the next slot. Choosing "Guest" asks for a name
  // and starts a new guest; editing the name later keeps the same guest and their votes.
  content.addEventListener('change', ({ target }) => {
    const slot = /^topics(\d)$/.exec(target.name || '')?.[1];
    if (!slot) return;
    const isGuest = target.value === GUEST_CHOICE;
    const guestName = document.getElementById(`guestName${slot}`);
    guestName.value = '';
    document.getElementById(`guestId${slot}`).value = isGuest ? feedbackService.createRequestId() : '';
    document.getElementById(`guest${slot}Field`).hidden = !isGuest;
    if (isGuest) guestName.focus();
    const lastFilled = TOPICS_SLOTS.findLastIndex((index) => document.getElementById(`topics${index}`).value);
    TOPICS_SLOTS.forEach((index) => {
      document.getElementById(`topics${index}Field`).hidden = index > lastFilled + 1;
    });
  });
  // Kept here so the choice survives a redraw.
  content.addEventListener('change', ({ target }) => {
    if (target.name?.startsWith('tie-')) meetingUi.tieChoices[target.name.slice('tie-'.length)] = target.value;
  });
  // Each speaker has one evaluator, so the field appears only when there is a speaker.
  content.addEventListener('change', ({ target }) => {
    const slot = /^speaker([0-2])$/.exec(target.name || '');
    if (slot) document.getElementById(`evaluator${slot[1]}Field`).hidden = !target.value;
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
      const speeches = [0, 1, 2]
        .map((index) => ({ speaker: data.get(`speaker${index}`), evaluator: data.get(`evaluator${index}`) }))
        .filter(({ speaker }) => speaker);
      const speakerIds = speeches.map(({ speaker }) => speaker);
      const evaluatorIds = speeches.map(({ evaluator }) => evaluator).filter(Boolean);
      const repeatedRole = [[speakerIds, 'speaker'], [evaluatorIds, 'evaluator']]
        .find(([ids]) => new Set(ids).size !== ids.length);
      if (repeatedRole) {
        const message = document.getElementById('setupMessage');
        message.textContent = `Select each ${repeatedRole[1]} only once.`;
        message.className = 'text-error';
        message.setAttribute('role', 'alert');
        return;
      }
      const person = (id) => {
        const selectedMember = member(id);
        return selectedMember ? { id: selectedMember.id, name: selectedMember.name } : null;
      };
      const role = (name) => person(data.get(name));
      const topics = TOPICS_SLOTS
        .map((slot) => ({
          choice: data.get(`topics${slot}`),
          name: (data.get(`guestName${slot}`) || '').trim(),
          guestId: data.get(`guestId${slot}`),
        }))
        .filter(({ choice }) => choice);
      const topicsMembers = topics.filter(({ choice }) => choice !== GUEST_CHOICE).map(({ choice }) => choice);
      const guestNames = topics.filter(({ choice }) => choice === GUEST_CHOICE).map(({ name }) => name.toLowerCase());
      let topicsProblem = '';
      if (guestNames.includes('')) {
        topicsProblem = 'Enter a name for each guest, or choose "Not filled".';
      } else if (new Set(topicsMembers).size !== topicsMembers.length) {
        topicsProblem = 'Select each Table Topics speaker only once.';
      } else if (new Set(guestNames).size !== guestNames.length) {
        topicsProblem = 'Enter each guest only once.';
      }
      if (topicsProblem) {
        const message = document.getElementById('setupMessage');
        message.textContent = topicsProblem;
        message.className = 'text-error';
        message.setAttribute('role', 'alert');
        return;
      }
      const nextMeeting = {
        ...state.meeting,
        preparedSpeakers: speakerIds.map(member).map(({ id, name }) => ({ id, name, isGuest: false })),
        toastmaster: role('toastmaster'),
        topicsmaster: role('topicsmaster'),
        generalEvaluator: role('generalEvaluator'),
        evaluators: speeches.map(({ evaluator }) => person(evaluator)),
        tableTopicsParticipants: topics.map(({ choice, name, guestId }) => (
          choice === GUEST_CHOICE
            ? { id: guestId, name, isGuest: true }
            : { ...person(choice), isGuest: false }
        )),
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
