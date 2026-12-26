export const MISSION_CSS = `
main { max-width:1200px; }
textarea { width:100%; box-sizing:border-box; padding:.6rem; border:1px solid #b7c5bb; margin:.25rem 0 .8rem; font:inherit; resize:vertical; }
button:disabled { opacity:.5; cursor:not-allowed; }
button:focus-visible, a:focus-visible, textarea:focus-visible, select:focus-visible { outline:3px solid #8a5a00; outline-offset:3px; }
.mission-layout { display:grid; grid-template-columns:minmax(280px, .8fr) minmax(0, 1.5fr); gap:1rem; align-items:start; }
.mission-fields { display:grid; grid-template-columns:1fr 1fr; gap:1rem; }
.mission-card { padding:.85rem; border:1px solid #c9d6cc; margin-bottom:.65rem; overflow-wrap:anywhere; }
.mission-card[aria-current="true"] { border:2px solid var(--accent); background:#f0f6f2; }
.mission-card h3 { margin:0 0 .5rem; font-size:1rem; }
.mission-card button { text-align:left; }
.mission-card p { margin:.5rem 0; }
.trace-scroll { overflow:auto; }
.trace-scroll td { overflow-wrap:anywhere; min-width:80px; }
.mission-blocker { border-left:3px solid var(--warn); padding:.5rem .75rem; background:#fff8e7; margin:.5rem 0; overflow-wrap:anywhere; }
.artifact-text { white-space:pre-wrap; overflow-wrap:anywhere; max-height:560px; overflow:auto; padding:.85rem; background:#f0f4f1; border:1px solid #c9d6cc; }
#mission-objective, #detail-summary { white-space:pre-wrap; overflow-wrap:anywhere; }
@media(max-width:800px) { .mission-layout, .mission-fields { grid-template-columns:1fr; } }
`;

export const MISSION_MARKUP = `
  <section aria-labelledby="missions-title">
    <h2 id="missions-title">Launch a consortium mission</h2>
    <p class="muted">Give the role consortium an objective and supporting evidence. Fixture runs are offline demonstrations, not live work.
      Gateway authorization and independent review still apply.</p>
    <form id="mission-form">
      <label for="mission-workflow">Workflow</label>
      <select id="mission-workflow" aria-describedby="workflow-help">
        <option value="custom">Custom objective</option>
        <option value="content">Content workflow</option>
        <option value="leads">Lead workflow</option>
      </select>
      <p class="muted" id="workflow-help">The chosen workflow labels your objective. Publishing content or contacting leads still requires authorization.</p>
      <label for="mission-conversation">Existing lead conversation (optional)</label>
      <select id="mission-conversation"><option value="">No conversation selected</option></select>
      <button id="btn-conversations" type="button" class="secondary">Load conversations</button>
      <p class="muted" id="conversation-note" role="status">Choose Lead workflow to load existing conversations, or load them manually.</p>
      <details><summary>Advanced: target conversation ID</summary>
      <label for="mission-asset">Target conversation ID</label>
      <input id="mission-asset" type="text" maxlength="200" aria-describedby="asset-help" placeholder="Existing inbound conversation ID" />
      </details>
      <p class="muted" id="asset-help">Find an existing conversation in <a href="/inbox">Inbox</a>.
        Lead steps that need a conversation pause if no target is supplied. This does not create or fabricate inbound messages.
        For an actual message received elsewhere, choose Lead workflow and use the manual-entry form below before creating the mission.</p>
      <label for="mission-objective">Objective</label>
      <textarea id="mission-objective" rows="3" required maxlength="3900" placeholder="Describe the outcome you want the consortium to work toward"></textarea>
      <label for="mission-evidence">Supporting evidence (optional)</label>
      <textarea id="mission-evidence" rows="3" maxlength="64000" placeholder="Paste facts, findings, or context for this mission"></textarea>
      <div class="mission-fields">
        <div><label for="mission-role">Root role</label><select id="mission-role" aria-describedby="role-help">
          ${Array.from({ length: 30 }, (_, index) => {
            const id = `A${String(index + 1).padStart(2, "0")}`;
            return `<option value="${id}">${id}${index === 0 ? " — Owner orchestrator (default)" : ""}</option>`;
          }).join("")}
        </select><p class="muted" id="role-help">Start with A01 to coordinate, or select a specific root role. <a href="/roles">Inspect role contracts</a>.</p></div>
        <div><label for="mission-mode">Execution mode</label><select id="mission-mode" aria-describedby="mode-help runtime-note">
          <option value="fixture">Fixture — offline demonstration</option>
          <option value="live" id="live-mode" disabled>Live — unavailable</option>
        </select><p class="muted" id="mode-help">Live mode sends your objective and selected evidence/customer text to the configured AI provider and consumes budget. It does not send messages to customers or publish content. Fixture mode does not send input to the AI provider, consume live-call budget, send customer messages, or publish.</p>
        <p class="muted" id="runtime-note">Checking runtime availability…</p></div>
      </div>
      <div class="row">
        <button id="btn-create" type="submit" disabled>Create mission</button>
        <button id="btn-abandon" type="button" class="secondary" hidden>Discard pending request</button>
        <button id="btn-refresh" type="button" class="secondary">Refresh missions</button>
      </div>
      <p class="muted" id="note" role="status" aria-live="polite">Checking session…</p>
      <p class="muted" id="budget-note" role="status">Budget not loaded.</p>
    </form>
  </section>
  <section id="lead-entry-section" hidden aria-labelledby="manual-entry-title">
    <h2 id="manual-entry-title">Enter an actual incoming lead message</h2>
    <p class="muted">This saves explicitly owner-entered local input, not a provider-synced message.
      It does not send messages, sync a provider, or update a CRM. Saving selects the conversation as your mission target.</p>
    <form id="manual-entry-form">
      <div class="mission-fields">
        <div><label for="manual-name">Customer name</label><input id="manual-name" type="text" required maxlength="200" /></div>
        <div><label for="manual-email">Customer email (optional)</label><input id="manual-email" type="email" maxlength="254" /></div>
      </div>
      <label for="manual-body">Actual incoming message</label>
      <textarea id="manual-body" rows="4" required maxlength="16000" placeholder="Paste the actual message you received; do not invent a customer enquiry"></textarea>
      <label><input id="manual-ack" type="checkbox" required style="width:auto" />
        I am entering an actual received message as manual local input, not claiming a provider sync.</label>
      <div class="row">
        <button id="btn-manual" type="submit">Save local incoming message</button>
        <button id="btn-manual-abandon" type="button" class="secondary" hidden>Discard pending manual entry</button>
      </div>
      <p class="muted" id="manual-note" role="status" aria-live="polite">No message is created from an empty form.</p>
    </form>
  </section>
  <div class="mission-layout">
    <section aria-labelledby="mission-list-title">
      <h2 id="mission-list-title">Missions <span class="pill" id="mission-count">0</span></h2>
      <p class="muted" id="poll-note" role="status"></p>
      <div id="mission-list">Loading missions…</div>
    </section>
    <section aria-labelledby="mission-detail-title">
      <h2 id="mission-detail-title">Mission trace</h2>
      <div id="mission-detail"><p class="muted">Select a mission to inspect its role tree, blockers, and review state.</p></div>
    </section>
  </div>
`;

export const MISSION_SCRIPT = `
  const activeStatuses = new Set(['queued', 'running']);
  const resumeStatuses = new Set(['failed', 'interrupted']);
  const cancelStatuses = new Set(['queued', 'running', 'awaiting_review', 'blocked', 'interrupted']);
  let missions = [];
  let selectedId = null;
  let runtime = { liveAvailable: false, reason: 'Runtime not loaded', transport: 'unknown' };
  let authenticated = false;
  let busy = false;
  let timer = null;
  let readController = null;
  let readVersion = 0;
  let pendingCreate = null;
  let pendingManual = null;
  let conversations = [];
  let conversationLoading = false;
  let conversationVersion = 0;
  let artifactView = null;
  let artifactController = null;
  let artifactVersion = 0;
  const form = document.getElementById('mission-form');
  const manualForm = document.getElementById('manual-entry-form');
  const manualNote = document.getElementById('manual-note');
  const note = document.getElementById('note');
  const pollNote = document.getElementById('poll-note');
  const createButton = document.getElementById('btn-create');
  const refreshButton = document.getElementById('btn-refresh');
  const abandonButton = document.getElementById('btn-abandon');

  function node(tag, text, className) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = String(text);
    if (className) el.className = className;
    return el;
  }
  function message(body, fallback) {
    return typeof body.reason === 'string' ? body.reason
      : typeof body.error === 'string' ? body.error : fallback;
  }
  async function request(path, options = {}) {
    const res = await api(path, options);
    if (res.status === 401) { authenticated = false; location.href = '/login'; }
    let body;
    try { body = await res.json(); }
    catch { throw new Error('The server returned an unreadable response. Refresh or retry safely.'); }
    return { res, body };
  }
  function stopReads() {
    clearTimeout(timer);
    timer = null;
    readVersion++;
    if (readController) readController.abort();
    readController = null;
  }
  function updateControls() {
    createButton.disabled = busy || !authenticated || !!pendingManual;
    createButton.textContent = busy ? 'Saving…' : pendingCreate ? 'Retry same request' : 'Create mission';
    refreshButton.disabled = busy || !authenticated;
    abandonButton.hidden = !pendingCreate;
    abandonButton.disabled = busy;
    for (const id of ['mission-workflow', 'mission-asset', 'mission-objective', 'mission-evidence', 'mission-role', 'mission-mode']) {
      document.getElementById(id).disabled = busy || !!pendingCreate;
    }
    document.getElementById('mission-workflow').disabled = busy || !!pendingCreate || !!pendingManual;
    document.getElementById('mission-conversation').disabled = busy || !!pendingCreate || !!pendingManual;
    document.getElementById('mission-asset').disabled = busy || !!pendingCreate || !!pendingManual;
    document.getElementById('btn-conversations').disabled = busy || !authenticated || conversationLoading;
    for (const id of ['manual-name', 'manual-email', 'manual-body', 'manual-ack']) {
      document.getElementById(id).disabled = busy || !!pendingManual;
    }
    document.getElementById('btn-manual').disabled = busy || !authenticated || !!pendingCreate;
    document.getElementById('btn-manual').textContent = pendingManual ? 'Retry same manual entry' : 'Save local incoming message';
    document.getElementById('btn-manual-abandon').hidden = !pendingManual;
    document.getElementById('btn-manual-abandon').disabled = busy;
    document.getElementById('live-mode').disabled = !runtime.liveAvailable;
  }
  function renderConversations() {
    const select = document.getElementById('mission-conversation');
    const target = document.getElementById('mission-asset').value;
    select.replaceChildren();
    const empty = node('option', 'No conversation selected');
    empty.value = '';
    select.appendChild(empty);
    for (const conversation of conversations) {
      const source = conversation.providerThreadId && conversation.providerThreadId.startsWith('manual:')
        ? 'MANUAL / local input' : conversation.fixtureOnly ? 'FIXTURE' : 'non-fixture / source not verified here';
      const option = node('option', conversation.customerDisplayName + ' · ' + conversation.channel
        + ' · ' + source + ' · ' + conversation.status);
      option.value = conversation.conversationId;
      select.appendChild(option);
    }
    select.value = conversations.some(c => c.conversationId === target) ? target : '';
  }
  async function loadConversations() {
    if (!authenticated || conversationLoading) return;
    conversationLoading = true;
    const version = ++conversationVersion;
    updateControls();
    const status = document.getElementById('conversation-note');
    status.textContent = 'Loading existing conversations…';
    try {
      const { res, body } = await request('/inbox/conversations');
      if (!res.ok) throw new Error(message(body, 'Could not load conversations.'));
      if (version !== conversationVersion) return;
      conversations = body.conversations;
      renderConversations();
      status.textContent = conversations.length
        ? 'Choose an existing conversation by customer, channel, and source label.'
        : 'No conversations yet. Enter an actual incoming message below, or inspect Inbox.';
    } catch (error) {
      if (version === conversationVersion) status.textContent = error.message + ' Retry Load conversations; advanced ID entry remains available.';
    } finally {
      conversationLoading = false;
      updateControls();
    }
  }
  async function loadArtifact(missionId, deliverable) {
    if (!authenticated) return;
    if (artifactController) artifactController.abort();
    const controller = new AbortController();
    artifactController = controller;
    const version = ++artifactVersion;
    artifactView = { missionId, deliverable, loading: true, artifact: null, error: null };
    renderDetail();
    try {
      const { res, body } = await request('/consortium/missions/' + encodeURIComponent(missionId)
        + '/artifacts/' + encodeURIComponent(deliverable.artifactId)
        + '?revision=' + encodeURIComponent(deliverable.revision), { signal: controller.signal });
      if (version !== artifactVersion) return;
      if (!res.ok) throw new Error(message(body, 'Could not read artifact (HTTP ' + res.status + ').'));
      artifactView.artifact = body.artifact;
    } catch (error) {
      if (version !== artifactVersion || error.name === 'AbortError') return;
      artifactView.error = error.message;
    } finally {
      if (version === artifactVersion) {
        artifactView.loading = false;
        artifactController = null;
        renderDetail();
      }
    }
  }
  function renderDeliverables(detail, mission) {
    detail.appendChild(node('h3', 'Generated drafts / deliverables'));
    detail.appendChild(node('p', 'Generated text is untrusted draft material. Reading it does not approve, publish, send, or authorize an external action.', 'warn'));
    const deliverables = mission.deliverables || [];
    if (!deliverables.length) detail.appendChild(node('p', 'No artifact deliverables recorded yet.', 'muted'));
    for (const deliverable of deliverables) {
      const item = node('div', null, 'mission-card');
      const read = node('button', 'Read ' + deliverable.title, 'secondary');
      read.type = 'button';
      read.onclick = () => loadArtifact(mission.missionId, deliverable);
      item.appendChild(read);
      item.appendChild(node('p', deliverable.roleId + ' · ' + deliverable.kind + ' · revision '
        + deliverable.revision + ' · ' + deliverable.byteLength + ' bytes · Review: ' + deliverable.reviewStatus, 'muted'));
      detail.appendChild(item);
    }
    if (artifactView && artifactView.missionId === mission.missionId) {
      const reader = node('div');
      reader.setAttribute('aria-live', 'polite');
      reader.appendChild(node('h3', artifactView.deliverable.title + ' · revision ' + artifactView.deliverable.revision));
      if (artifactView.loading) reader.appendChild(node('p', 'Loading recorded artifact…', 'muted'));
      else if (artifactView.error) reader.appendChild(node('p', artifactView.error + ' Select Read to retry.', 'warn'));
      else if (artifactView.artifact) {
        const artifact = artifactView.artifact;
        reader.appendChild(node('p', 'Trust: ' + artifact.trustLabel + ' · Review: ' + artifact.reviewStatus, 'warn'));
        reader.appendChild(node('p', 'Checksum: ' + artifact.checksum, 'muted'));
        reader.appendChild(node('pre', artifact.content, 'artifact-text'));
      }
      detail.appendChild(reader);
    }
    detail.appendChild(node('h3', 'Local workflow records'));
    const records = mission.records || [];
    if (!records.length) detail.appendChild(node('p', 'No local workflow records reported.', 'muted'));
    for (const record of records) detail.appendChild(node('p', record.kind + ': ' + record.id, 'muted'));
    const links = node('p');
    const content = node('a', 'Open Content workspace');
    content.href = '/content';
    const inbox = node('a', 'Open Inbox');
    inbox.href = '/inbox';
    links.appendChild(content);
    links.appendChild(node('span', ' · '));
    links.appendChild(inbox);
    detail.appendChild(links);
  }
  function schedulePoll() {
    clearTimeout(timer);
    timer = null;
    if (document.hidden) {
      pollNote.textContent = 'Updates paused while this tab is hidden.';
    } else if (missions.some(m => activeStatuses.has(m.status))) {
      pollNote.textContent = 'Updating active missions every 2 seconds.';
      if (!busy && authenticated) timer = setTimeout(() => refresh(), 2000);
    } else {
      pollNote.textContent = 'No active runs. Refresh to check for external changes; review-paused missions do not auto-resume.';
    }
  }
  function renderRuntime() {
    const liveOption = document.getElementById('live-mode');
    liveOption.textContent = runtime.liveAvailable ? 'Live — runtime available' : 'Live — unavailable';
    liveOption.disabled = !runtime.liveAvailable;
    if (!runtime.liveAvailable && !pendingCreate) document.getElementById('mission-mode').value = 'fixture';
    document.getElementById('runtime-note').textContent =
      (runtime.liveAvailable ? 'Live runtime available. This is not a successful-run verification. ' : 'Live unavailable. ')
      + runtime.reason + ' · Transport: ' + runtime.transport;
    const budget = runtime.budget;
    document.getElementById('budget-note').textContent = budget
      ? 'Budget (minor units): limit ' + budget.limitMinor + ' · Committed ' + budget.committedMinor
        + ' · Available ' + budget.availableMinor + ' · Unknown-outcome attempts: ' + budget.unknownAttempts
        + '. Unknown outcomes may carry unconfirmed cost.'
      : 'Budget not reported by the runtime. No available balance is assumed.';
  }
  function renderList() {
    const list = document.getElementById('mission-list');
    list.replaceChildren();
    document.getElementById('mission-count').textContent = String(missions.length);
    if (!missions.length) list.appendChild(node('p', 'No missions yet. Submit an objective above to begin.', 'muted'));
    for (const mission of missions) {
      const card = node('article', null, 'mission-card');
      card.dataset.missionId = mission.missionId;
      card.setAttribute('aria-current', String(selectedId === mission.missionId));
      const heading = node('h3');
      const select = node('button', mission.objective);
      select.type = 'button';
      select.className = 'secondary';
      select.onclick = () => {
        if (busy) return;
        selectedId = mission.missionId;
        renderList();
        renderDetail();
        refresh();
      };
      heading.appendChild(select);
      card.appendChild(heading);
      card.appendChild(node('span', mission.status, 'pill'));
      card.appendChild(node('span', mission.mode === 'fixture' ? 'FIXTURE / offline' : 'LIVE request', 'pill'));
      if (mission.requiresAttention) card.appendChild(node('p', 'Owner attention required', 'warn'));
      card.appendChild(node('p', mission.steps.length + ' role steps · Updated ' + mission.updatedAtIso, 'muted'));
      list.appendChild(card);
    }
  }
  function canAcknowledge(mission) {
    return mission && mission.ownerReviewReady === true
      && Array.isArray(mission.ownerReviewJobIds) && mission.ownerReviewJobIds.length > 0
      && mission.ownerReviewJobIds.every(id => typeof id === 'string' && id.trim().length > 0)
      && new Set(mission.ownerReviewJobIds).size === mission.ownerReviewJobIds.length;
  }
  function renderDetail() {
    const detail = document.getElementById('mission-detail');
    detail.replaceChildren();
    const mission = missions.find(m => m.missionId === selectedId);
    if (!mission) {
      detail.appendChild(node('p', 'Select a mission to inspect its role tree, blockers, and review state.', 'muted'));
      return;
    }
    detail.appendChild(node('h3', mission.objective));
    detail.appendChild(node('p', 'Mission ' + mission.missionId + ' · ' + mission.status + ' · ' + mission.mode));
    detail.appendChild(node('p', 'Created ' + mission.createdAtIso + ' · Updated ' + mission.updatedAtIso, 'muted'));
    detail.appendChild(node('p', 'Target site: ' + ('siteId' in mission ? mission.siteId || 'not supplied' : 'not reported by API'), 'muted'));
    detail.appendChild(node('p', 'Target conversation / asset: ' + ('assetId' in mission ? mission.assetId || 'not supplied' : 'not reported by API'), 'muted'));
    detail.appendChild(node('p', 'Execution: ' + mission.execution + ' · Restart-safe: ' + (mission.restartSafe ? 'yes' : 'no'), 'muted'));
    if (mission.mode === 'fixture') detail.appendChild(node('p', 'Fixture evidence only — no live provider work is claimed.', 'warn'));
    if (mission.error) detail.appendChild(node('p', mission.error, 'warn'));
    for (const acknowledgement of mission.ownerAcknowledgements || []) {
      detail.appendChild(node('p', 'Draft acceptance recorded: ' + acknowledgement.actor.username
        + ' · ' + acknowledgement.acknowledgedAtIso + ' · ' + acknowledgement.scope
        + ' · Jobs: ' + acknowledgement.jobIds.join(', '), 'muted'));
    }
    if (mission.status === 'awaiting_review') {
      detail.appendChild(node('p', canAcknowledge(mission)
        ? 'Independent review has passed and local drafts are saved. You may accept these reviewed drafts and continue bounded reasoning. This grants no publication or customer-contact authorization.'
        : 'Paused: independent review or local draft requirements are not satisfied. This state cannot be resumed or approved here. Inspect the evidence, then cancel and create a corrected mission if needed.', 'warn'));
      const review = node('a', 'Open Review desk');
      review.href = '/review';
      detail.appendChild(review);
    }
    if (mission.status === 'blocked') {
      detail.appendChild(node('p', 'This mission is blocked and cannot be resumed. Inspect the blockers below, then cancel and create a new mission with corrected objective, evidence, or target conversation.', 'warn'));
    }
    const controls = node('div', null, 'row');
    function actionButton(label, action, className) {
      const button = node('button', label, className);
      button.type = 'button';
      button.disabled = busy || !authenticated;
      button.onclick = () => runAction(mission.missionId, action);
      controls.appendChild(button);
    }
    if (resumeStatuses.has(mission.status)) {
      actionButton(mission.status === 'failed' ? 'Retry mission' : 'Retry interrupted work', 'resume', 'secondary');
    }
    if (canAcknowledge(mission)) actionButton('Accept reviewed drafts and continue', 'acknowledge', '');
    if (cancelStatuses.has(mission.status)) actionButton('Cancel mission', 'cancel', 'danger');
    detail.appendChild(controls);
    detail.appendChild(node('h3', 'Blockers'));
    if (!mission.blocked.length) detail.appendChild(node('p', 'No blockers reported.', 'muted'));
    for (const blocker of mission.blocked) {
      const block = node('div', null, 'mission-blocker');
      block.appendChild(node('strong', blocker.code));
      block.appendChild(node('p', blocker.reason));
      block.appendChild(node('p', 'Parent job: ' + (blocker.parentJobId || 'root')
        + ' · Request: ' + (blocker.requestId || 'none'), 'muted'));
      detail.appendChild(block);
    }
    renderDeliverables(detail, mission);
    detail.appendChild(node('h3', 'Role tree / execution trace'));
    if (!mission.steps.length) {
      detail.appendChild(node('p', 'No role steps recorded yet.', 'muted'));
      return;
    }
    const scroll = node('div', null, 'trace-scroll');
    const table = node('table');
    const caption = node('caption', 'Recorded role jobs, parents, status, and attempts');
    table.appendChild(caption);
    const head = node('thead');
    const header = node('tr');
    for (const label of ['Job / role', 'Parent', 'Depth', 'Status', 'Attempts', 'Summary']) header.appendChild(node('th', label));
    head.appendChild(header);
    table.appendChild(head);
    const body = node('tbody');
    const rowIds = new Map(mission.steps.map((step, index) => [step.jobId, 'mission-step-' + index]));
    for (const step of mission.steps) {
      const row = node('tr');
      row.id = rowIds.get(step.jobId);
      textCell(row, step.jobId + ' / ' + step.roleId);
      const parent = node('td');
      if (step.parentJobId && rowIds.has(step.parentJobId)) {
        const link = node('a', step.parentJobId);
        link.href = '#' + rowIds.get(step.parentJobId);
        parent.appendChild(link);
      } else parent.textContent = step.parentJobId || 'Root';
      row.appendChild(parent);
      textCell(row, step.depth);
      pillCell(row, step.status);
      const attemptsCell = node('td');
      const attempts = node('details');
      attempts.appendChild(node('summary', step.attempts.length + ' attempts'));
      for (const attempt of step.attempts) {
        attempts.appendChild(node('p', attempt.attemptId + ' · ' + attempt.status
          + ' · Started ' + attempt.startedAtIso + ' · Finished ' + (attempt.finishedAtIso || 'not reported')
          + ' · Cost (minor units): ' + (attempt.costMinor == null ? 'not reported' : attempt.costMinor)
          + ' · ' + attempt.costKind + ' · Reserved ' + attempt.reservedMinor));
      }
      attemptsCell.appendChild(attempts);
      row.appendChild(attemptsCell);
      textCell(row, step.summary);
      body.appendChild(row);
    }
    table.appendChild(body);
    scroll.appendChild(table);
    detail.appendChild(scroll);
  }
  function upsert(mission) {
    const existing = missions.findIndex(m => m.missionId === mission.missionId);
    if (existing < 0) missions.unshift(mission);
    else missions[existing] = mission;
  }
  async function refresh() {
    if (busy || !authenticated || document.hidden) { schedulePoll(); return; }
    stopReads();
    const version = readVersion;
    const controller = new AbortController();
    readController = controller;
    const currentSelection = selectedId;
    pollNote.textContent = 'Updating missions…';
    try {
      const { res, body } = await request('/consortium/missions', { signal: controller.signal });
      if (!res.ok) throw new Error(message(body, 'Could not load missions (HTTP ' + res.status + ').'));
      let selected = null;
      if (currentSelection && body.missions.some(m => m.missionId === currentSelection)) {
        const response = await request('/consortium/missions/' + encodeURIComponent(currentSelection), { signal: controller.signal });
        if (!response.res.ok) throw new Error(message(response.body, 'Could not load selected mission.'));
        selected = response.body.mission;
      }
      if (version !== readVersion || busy || document.hidden) return;
      missions = body.missions;
      runtime = body.runtime;
      if (selected) upsert(selected);
      if (!missions.some(m => m.missionId === selectedId)) selectedId = missions[0]?.missionId || null;
      renderRuntime();
      updateControls();
      renderList();
      renderDetail();
      schedulePoll();
    } catch (error) {
      if (version !== readVersion || error.name === 'AbortError') return;
      pollNote.textContent = error.message + ' Last loaded data is retained. Use Refresh missions to retry.';
    } finally {
      if (version === readVersion) readController = null;
    }
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy || !authenticated || pendingManual) return;
    if (!pendingCreate) {
      const objective = document.getElementById('mission-objective').value.trim();
      if (!objective) { note.textContent = 'Enter an objective first.'; return; }
      const mode = document.getElementById('mission-mode').value;
      if (mode === 'live' && !runtime.liveAvailable) { note.textContent = 'Live runtime is unavailable. Choose fixture mode.'; return; }
      pendingCreate = {
        objective: document.getElementById('mission-workflow').value === 'custom' ? objective
          : (document.getElementById('mission-workflow').value === 'content' ? 'Content workflow: ' : 'Lead workflow: ') + objective,
        evidenceText: document.getElementById('mission-evidence').value.trim(),
        rootRoleId: document.getElementById('mission-role').value,
        mode,
        idempotencyKey: crypto.randomUUID()
      };
      const assetId = document.getElementById('mission-asset').value.trim();
      if (assetId) pendingCreate.assetId = assetId;
    }
    stopReads();
    busy = true;
    updateControls();
    renderDetail();
    note.textContent = 'Submitting mission…';
    try {
      const { res, body } = await request('/consortium/missions', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(pendingCreate)
      });
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500) pendingCreate = null;
        throw new Error(message(body, 'Mission submission failed (HTTP ' + res.status + ').'));
      }
      if (!body.mission) throw new Error('No mission confirmation was returned.');
      upsert(body.mission);
      selectedId = body.mission.missionId;
      pendingCreate = null;
      note.textContent = 'Mission accepted: ' + body.mission.missionId + '. See its recorded status below.';
      form.reset();
      renderConversations();
      document.getElementById('conversation-note').textContent = 'No conversation selected for the next mission. Choose an existing conversation or enter an actual incoming message.';
      manualNote.textContent = 'No conversation selected for the next mission. Previously saved manual entries remain in Inbox.';
      updateWorkflow();
    } catch (error) {
      note.textContent = error.message + (pendingCreate
        ? ' Outcome uncertain. Retry same request safely with the original key, or refresh to look for it before discarding.'
        : ' Correct the request or resolve the reported blocker before trying again.');
    } finally {
      busy = false;
      updateControls();
      renderList();
      renderDetail();
      schedulePoll();
    }
  };
  abandonButton.onclick = () => {
    if (busy || !pendingCreate) return;
    if (!confirm('The original request may already have created a mission. Discarding its retry key can allow a duplicate on the next submission. Check the mission list first. Discard anyway?')) return;
    pendingCreate = null;
    note.textContent = 'Pending request discarded. Check existing missions before creating another.';
    updateControls();
  };
  manualForm.onsubmit = async event => {
    event.preventDefault();
    if (busy || !authenticated || pendingCreate) return;
    if (!pendingManual) {
      const customerDisplayName = document.getElementById('manual-name').value.trim();
      const body = document.getElementById('manual-body').value.trim();
      if (!customerDisplayName || !body || !document.getElementById('manual-ack').checked) {
        manualNote.textContent = 'Enter a customer name, an actual message, and acknowledge the manual source before saving.';
        return;
      }
      pendingManual = { idempotencyKey: crypto.randomUUID(), customerDisplayName, body };
      const customerEmail = document.getElementById('manual-email').value.trim();
      if (customerEmail) pendingManual.customerEmail = customerEmail;
    }
    stopReads();
    busy = true;
    updateControls();
    renderDetail();
    manualNote.textContent = 'Saving explicit manual local input…';
    try {
      const { res, body } = await request('/inbox/manual-entry', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(pendingManual)
      });
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500) pendingManual = null;
        throw new Error(message(body, 'Manual entry failed (HTTP ' + res.status + ').'));
      }
      if (!body.conversation?.conversationId) throw new Error('No conversation confirmation was returned.');
      conversationVersion++;
      const conversation = body.conversation;
      conversations = [conversation, ...conversations.filter(c => c.conversationId !== conversation.conversationId)];
      document.getElementById('mission-asset').value = conversation.conversationId;
      renderConversations();
      pendingManual = null;
      manualForm.reset();
      manualNote.textContent = (body.duplicate ? 'Recovered existing manual entry. ' : 'Saved local manual entry. ')
        + 'Conversation selected for your mission. No provider sync, send, or CRM action was requested.';
      document.getElementById('conversation-note').textContent = 'Manual local conversation selected. Enter an objective and create the mission above.';
    } catch (error) {
      manualNote.textContent = error.message + (pendingManual
        ? ' Outcome uncertain. Retry same manual entry with its original key to avoid duplicates.'
        : ' Correct the reported problem before saving again.');
    } finally {
      busy = false;
      updateControls();
      renderDetail();
      schedulePoll();
    }
  };
  document.getElementById('btn-manual-abandon').onclick = () => {
    if (busy || !pendingManual) return;
    if (!confirm('The manual message may already have been saved. Discarding its retry key can duplicate the message on a later save. Check Inbox first. Discard anyway?')) return;
    pendingManual = null;
    manualNote.textContent = 'Pending manual entry discarded. Check Inbox before entering the message again.';
    updateControls();
  };
  document.getElementById('mission-conversation').onchange = event => {
    if (busy || pendingCreate || pendingManual) return;
    document.getElementById('mission-asset').value = event.target.value;
  };
  document.getElementById('mission-asset').oninput = () => renderConversations();
  document.getElementById('btn-conversations').onclick = () => loadConversations();
  async function runAction(missionId, action) {
    if (busy || !authenticated) return;
    if (action === 'cancel' && !confirm('Cancel this mission? Future work stops and recorded evidence remains. An in-flight provider call cannot be undone.')) return;
    const mission = missions.find(m => m.missionId === missionId);
    let acknowledgementJobIds = null;
    let reviewChanged = false;
    if (action === 'acknowledge') {
      if (!canAcknowledge(mission)) return;
      acknowledgementJobIds = [...mission.ownerReviewJobIds];
      if (!confirm('Accept the independently reviewed, locally saved drafts and continue? Remaining bounded reasoning may make further live calls within the persistent budget reservation cap. This does not authorize publication, customer contact, sending, or release.')) return;
    }
    if (action === 'resume' && mission && ['failed', 'interrupted'].includes(mission.status)
      && !confirm('Retry failed or interrupted work? An interrupted provider call may have had an unknown outcome or cost. Completed tasks will not rerun.')) return;
    stopReads();
    busy = true;
    updateControls();
    renderDetail();
    note.textContent = action === 'cancel' ? 'Cancelling mission…'
      : action === 'acknowledge' ? 'Recording acceptance of reviewed drafts and continuing bounded work…'
      : 'Retrying failed or interrupted work within authorization and budget limits…';
    try {
      const { res, body } = await request('/consortium/missions/' + encodeURIComponent(missionId) + '/' + action, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(action === 'acknowledge' ? { jobIds: acknowledgementJobIds } : {})
      });
      if (!res.ok) {
        reviewChanged = action === 'acknowledge' && res.status === 409 && body.error === 'OWNER_REVIEW_CHANGED';
        if (reviewChanged) upsert({ ...mission, ownerReviewReady: false, ownerReviewJobIds: [] });
        throw new Error(message(body, 'Mission action failed (HTTP ' + res.status + ').'));
      }
      upsert(body.mission);
      note.textContent = 'Mission ' + body.mission.missionId + ': ' + body.mission.status;
    } catch (error) {
      note.textContent = error.message + ' Refresh to check the recorded status before retrying.';
    } finally {
      busy = false;
      updateControls();
      renderList();
      renderDetail();
      schedulePoll();
    }
    if (reviewChanged) {
      await refresh();
      note.textContent = 'Review changed. Read the current drafts before accepting again. No acceptance of a new job set was sent automatically.';
    }
  }
  refreshButton.onclick = () => refresh();
  function updateWorkflow() {
    const workflow = document.getElementById('mission-workflow').value;
    document.getElementById('lead-entry-section').hidden = workflow !== 'leads';
    document.getElementById('mission-objective').placeholder = workflow === 'content'
      ? 'Example: Draft an evidence-backed article about our coworking locations for review'
      : workflow === 'leads' ? 'Example: Review inbound leads and prepare follow-up recommendations for approval'
      : 'Describe the outcome you want the consortium to work toward';
    if (workflow === 'leads') loadConversations();
  }
  document.getElementById('mission-workflow').onchange = () => updateWorkflow();
  document.addEventListener('visibilitychange', () => {
    stopReads();
    if (document.hidden) schedulePoll();
    else refresh();
  });
  window.addEventListener('pagehide', () => {
    stopReads();
    if (artifactController) artifactController.abort();
    artifactVersion++;
  });
  async function startMissions() {
    try {
      authenticated = !!(await ensureSession());
      updateControls();
      if (authenticated) {
        note.textContent = 'Ready. Fixture mode is selected by default.';
        await refresh();
      }
    } catch (error) {
      note.textContent = 'Could not verify the session: ' + error.message + ' Reload to retry.';
    }
  }
  startMissions();
`;
