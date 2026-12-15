// =========================================================================
// WORKSPACE DA CENA: ETAPAS EM ABAS | NPCS & AMEAÇAS
// =========================================================================
function renderWorkspace() {
  const main = $("mainWorkspace");

  const playerView = isPlayerView();

  if (!state.activeCampaignId) {
    _lastRenderContext = {
      viewMode: "scene",
      campaignId: null,
      sceneId: null,
      stepId: null,
      sectionFilter: null,
      sheetFilter: null
    };
    main.innerHTML = playerView
      ? `
      <div class="empty-state">
        <h2>Nenhuma campanha ativa</h2>
        <p>Informe o código de convite compartilhado pelo Mestre para entrar na mesa.</p>
        <div class="player-join-inline-box">
          <input id="sceneEmptyJoinCode" placeholder="Código (ex: AB12CD34)" maxlength="16" aria-label="Código de convite da campanha" />
          <button class="primary" onclick="joinCampaignByCode($('sceneEmptyJoinCode').value)">Entrar</button>
        </div>
      </div>
    `
      : `
      <div class="empty-state">
        <h2>Nenhuma campanha ativa</h2>
        <p>Crie sua primeira campanha para organizar cenas, pistas, fichas e combate.</p>
        <button class="primary" onclick="createCampaign()">+ Criar campanha</button>
      </div>
    `;
    return;
  }

  const scene = getActiveScene();
  if (!scene) {
    _lastRenderContext = {
      viewMode: "scene",
      campaignId: state.activeCampaignId,
      sceneId: null,
      stepId: null,
      sectionFilter: null,
      sheetFilter: null
    };
    main.innerHTML = playerView
      ? `
      <div class="empty-state">
        <h2>Nenhuma cena disponível</h2>
        <p>O Mestre ainda não liberou cenas nesta campanha.</p>
      </div>
    `
      : `
      <div class="empty-state">
        <h2>Campanha sem cenas</h2>
        <p>Crie uma cena para adicionar etapas, pontos de interesse, testes e pistas.</p>
        <button class="primary" onclick="createScene()">+ Nova cena</button>
      </div>
    `;
    return;
  }

  const sceneSteps = getSceneSteps(scene.id);
  const sceneNpcs = state.npcs.filter((n) => n.scene_id === scene.id);

  if (sceneSteps.length > 0) {
    if (!sceneSteps.some((st) => st.id === state.activeStepId)) {
      state.activeStepId = sceneSteps[0].id;
    }
  } else {
    state.activeStepId = null;
  }

  const activeStepIdx = sceneSteps.findIndex((st) => st.id === state.activeStepId);
  const activeStep = activeStepIdx >= 0 ? sceneSteps[activeStepIdx] : null;
  const activeStepNpcs = getNpcAppearancesForStep(
    sceneNpcs,
    activeStep ? activeStep.id : null
  );

  const f = state.sceneSectionFilter === "npcs" ? "npcs" : "etapas";
  const showEtapas = f === "etapas";
  const showNpcs = f === "npcs";

  const isSameSceneView =
    _lastRenderContext.viewMode === "scene" &&
    _lastRenderContext.campaignId === state.activeCampaignId &&
    _lastRenderContext.sceneId === scene.id &&
    _lastRenderContext.stepId === state.activeStepId &&
    _lastRenderContext.sectionFilter === f;

  _lastRenderContext = {
    viewMode: "scene",
    campaignId: state.activeCampaignId,
    sceneId: scene.id,
    stepId: state.activeStepId,
    sectionFilter: f,
    sheetFilter: null
  };

  const unassignedHtml = !playerView ? renderUnassignedSceneContentHtml(scene, sceneSteps) : "";
  const isCockpitMode = showEtapas && !unassignedHtml;

  preserveScrollAround(() => {
    main.innerHTML = `
    <div class="scene-topbar">
      <div class="scene-title-row">
        <span class="dossier-tag">Cena</span>
        <input id="sceneTitleInput" class="scene-title-input" value="${esc(scene.title)}" ${playerView ? "readonly" : `onchange="updateSceneTitle(this.value)"`} />
      </div>

      <div class="scene-view-pills">
        <button class="pill-btn scene-mode-tab ${f === "etapas" ? "active" : ""}" onclick="setSceneFilter('etapas')">
          Etapas (${sceneSteps.length})
        </button>
        <button class="pill-btn scene-mode-tab ${f === "npcs" ? "active" : ""}" onclick="setSceneFilter('npcs')">
          NPCs (${sceneNpcs.length})
        </button>
        <button class="pill-btn scene-action-pill" onclick="openSceneBoard(${scene.id})" title="Abrir mapa e tokens desta cena">
          Tabuleiro
        </button>
        ${!playerView ? `
          <button class="pill-btn accent scene-action-pill" onclick="loadSceneEncounterIntoCombat(false); setMainView('combat');" title="Enviar agentes e NPCs desta cena ao combate">
            Combate
          </button>
        ` : ""}
        ${showEtapas ? `
          <button class="pill-btn scene-action-pill ${!state.sceneRailCollapsed ? "active" : ""}" onclick="state.sceneRailCollapsed = !state.sceneRailCollapsed; renderWorkspace();" title="${state.sceneRailCollapsed ? "Exibir painel lateral de NPCs e Pistas" : "Ocultar painel lateral"}">
            ${state.sceneRailCollapsed ? "Painel Lateral ▾" : "Painel Lateral ▴"}
          </button>
        ` : ""}
      </div>
    </div>

    <div class="scene-scroll-body ${isCockpitMode ? "scene-cockpit-mode" : ""}">
      <div class="scene-workspace-grid ${showNpcs || state.sceneRailCollapsed ? "npc-management-only" : ""}">
      ${showEtapas ? `
        <section class="scene-main-column">
          <div class="step-tabs-bar" role="tablist" aria-label="Etapas da cena">
            ${sceneSteps.map((st, idx) => {
              const isActive = st.id === state.activeStepId;
              return `
                <button
                  class="step-tab-btn ${isActive ? "active" : ""} ${st.completed ? "completed" : ""}"
                  role="tab"
                  aria-selected="${isActive}"
                  onclick="selectStepTab(${st.id})"
                  title="${esc(st.title)}"
                >
                  <span class="mono step-tab-idx">${idx + 1}</span>
                  <span class="step-tab-label">${esc(st.title)}</span>
                  ${st.completed ? `<span class="step-tab-check" aria-label="Concluída">✓</span>` : ""}
                </button>
              `;
            }).join("")}

            ${!playerView ? `
              <button
                class="step-tab-add-btn ${state.showNewStepForm ? "active" : ""}"
                onclick="state.showNewStepForm = !state.showNewStepForm; renderWorkspace();"
                title="${state.showNewStepForm ? "Fechar formulário de nova etapa" : "Adicionar nova etapa"}"
              >
                ${state.showNewStepForm ? "× Fechar" : "+ Etapa"}
              </button>
            ` : ""}
          </div>

          ${!playerView && state.showNewStepForm ? `
            <div class="inline-drawer-form">
              <strong style="display:block; font-size:14px; margin-bottom:8px;">Adicionar Nova Etapa</strong>
              <div style="margin-bottom:8px;">
                <label>Título da Etapa</label>
                <input id="newStepTitle" placeholder="Ex: Etapa ${sceneSteps.length + 1} — Pane na Estrada" />
              </div>
              <div style="margin-bottom:10px;">
                <label>Narração da Etapa</label>
                <textarea id="newStepNarration" rows="3" placeholder="Descreva o ambiente, o clima e o que acontece nesta etapa..."></textarea>
              </div>
              <div style="display:flex; gap:8px; justify-content:flex-end;">
                <button onclick="state.showNewStepForm = false; renderWorkspace();">Cancelar</button>
                <button class="primary" onclick="addSceneStep()">Salvar Etapa</button>
              </div>
            </div>
          ` : ""}

          ${sceneSteps.length === 0 && (playerView || !state.showNewStepForm) ? `
            <div class="step-card" style="text-align:center; color:var(--text-muted); padding:24px; font-size:14px;">
              ${playerView
                ? "Nenhuma etapa registrada nesta cena até o momento."
                : `Nenhuma etapa cadastrada nesta cena. Clique em <strong>+ Etapa</strong> acima para criar a primeira aba:
                   <div class="mono" style="font-size:12.5px; margin-top:8px;">Etapa (Narração) → Pontos de Interesse → Testes &amp; Pistas</div>`}
            </div>
          ` : ""}

          ${activeStep ? renderStepBlock(activeStep, activeStepIdx, sceneSteps.length) : ""}
          ${unassignedHtml}
        </section>
        ${!state.sceneRailCollapsed ? renderSceneContextRailHtml(scene.id, sceneNpcs, activeStepNpcs, activeStep) : ""}
      ` : ""}

      ${showNpcs ? `
        <section class="scene-main-column scene-npc-management">
          <div class="section-header-bar">
            <div class="section-title">
              <span>NPCs & Ameaças da Cena</span>
              <span class="badge danger mono">${sceneNpcs.length}</span>
            </div>
            ${!playerView ? `
              <button class="primary icon-btn" onclick="state.showNewNpcForm = !state.showNewNpcForm; renderWorkspace();">
                ${state.showNewNpcForm ? "Fechar Formulário" : "+ Novo NPC / Criatura"}
              </button>
            ` : ""}
          </div>

          ${!playerView && state.showNewNpcForm ? renderNewNpcFormHtml() : ""}

          ${sceneNpcs.length === 0 && (playerView || !state.showNewNpcForm) ? `
            <div style="font-size:14.5px; color:var(--text-muted); padding:8px 4px;">
              Nenhum NPC ou criatura vinculado a esta cena.
            </div>
          ` : ""}

          ${sceneNpcs.map(n => renderNpcCardHtml(n)).join("")}
        </section>
      ` : ""}
      </div>
    </div>
  `;
  }, { keepSceneScroll: isSameSceneView, keepSheetsScroll: false, keepSidebarScroll: false, keepDiceScroll: false });
}

function selectStepTab(stepId) {
  state.activeStepId = stepId;
  cancelAllInlineForms();
  renderWorkspace();
}

function selectPoiTab(stepId, poiId) {
  state.activeStepId = stepId;
  state.activePoiByStep[stepId] = poiId;
  cancelAllInlineForms(true);
  renderWorkspace();
}

function openPoiInScene(stepId, poiId) {
  state.sceneSectionFilter = "etapas";
  selectPoiTab(stepId, poiId);
  requestAnimationFrame(() => {
    const panel = $(`poi-panel-${stepId}`);
    if (panel) {
      panel.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  });
}

function setSceneFilter(filterKey) {
  state.sceneSectionFilter = filterKey;
  renderWorkspace();
}

function setSceneRailTab(tabKey) {
  state.activeSceneRailTab = tabKey === "items" ? "items" : "npcs";
  renderWorkspace();
}

function renderUnassignedSceneContentHtml(scene, sceneSteps) {
  const scenePois = state.pois.filter((poi) => poi.scene_id === scene.id);
  const scenePoiIds = new Set(scenePois.map((poi) => poi.id));
  const sceneStepIds = new Set(sceneSteps.map((step) => step.id));
  const unassignedPois = scenePois.filter((poi) => !sceneStepIds.has(poi.step_id));
  const unassignedTests = state.tests.filter((test) => {
    if (test.scene_id !== scene.id) return false;
    const poi = scenePois.find((candidate) => candidate.id === test.poi_id);
    return !poi || (test.step_id != null && test.step_id !== poi.step_id);
  });
  const unassignedItems = state.items.filter(
    (item) => item.scene_id === scene.id && !scenePoiIds.has(item.poi_id)
  );
  const total = unassignedPois.length + unassignedTests.length + unassignedItems.length;

  if (!total) return "";

  return `
    <section class="scene-unassigned-content">
      <div class="section-header-bar">
        <div class="section-title">
          <span>Conteúdo sem vínculo válido</span>
          <span class="badge warning mono">${total}</span>
        </div>
      </div>
      <p class="scene-unassigned-help">
        Estes registros foram mantidos, mas não estão ligados a uma etapa ou ponto desta cena.
        Vincule-os para que apareçam no fluxo normal.
      </p>

      ${unassignedPois.map((poi) => `
        <div class="scene-unassigned-entry">
          <div class="scene-unassigned-link">
            <label for="assignPoiStep_${poi.id}">Etapa deste ponto</label>
            <select id="assignPoiStep_${poi.id}" onchange="assignPoiToStep(${poi.id}, this.value)">
              <option value="">Sem etapa</option>
              ${sceneSteps.map((step) => `
                <option value="${step.id}">${esc(step.title)}</option>
              `).join("")}
            </select>
          </div>
          ${renderPoiBlock(poi)}
        </div>
      `).join("")}

      ${unassignedTests.map((test) => `
        <div class="scene-unassigned-entry">
          <div class="scene-unassigned-link">
            <label for="assignTestPoi_${test.id}">Ponto de interesse do teste</label>
            <select id="assignTestPoi_${test.id}" onchange="assignSceneRecordToPoi('tests', ${test.id}, this.value)">
              <option value="">Sem ponto de interesse</option>
              ${scenePois.map((poi) => `
                <option value="${poi.id}">${esc(poi.title)}</option>
              `).join("")}
            </select>
          </div>
          ${renderPoiTestCard(test)}
        </div>
      `).join("")}

      ${unassignedItems.map((item) => `
        <div class="scene-unassigned-entry">
          <div class="scene-unassigned-link">
            <label for="assignItemPoi_${item.id}">Ponto de interesse do item</label>
            <select id="assignItemPoi_${item.id}" onchange="assignSceneRecordToPoi('items', ${item.id}, this.value)">
              <option value="">Sem ponto de interesse</option>
              ${scenePois.map((poi) => `
                <option value="${poi.id}">${esc(poi.title)}</option>
              `).join("")}
            </select>
          </div>
          ${renderPoiItemCard(item)}
        </div>
      `).join("")}
    </section>
  `;
}

function toggleStepNarration(stepId) {
  state.expandedNarrationStepId =
    state.expandedNarrationStepId === stepId ? null : stepId;
  renderWorkspace();
}

// =========================================================================
// NÍVEL 2: ETAPA (NARRAÇÃO + PONTOS DE INTERESSE [LOCAIS / OBJETOS])
// =========================================================================
function renderStepBlock(st, idx, totalSteps) {
  const playerView = isPlayerView();
  const isEditing = !playerView && state.editingStepId === st.id;
  const stepPois = state.pois.filter(
    (p) => p.scene_id === st.scene_id && p.step_id === st.id
  );
  const isAddingPoi = !playerView && state.openAddPoiStepId === st.id;
  const activePoi = stepPois.find((p) => p.id === state.activePoiByStep[st.id]) || stepPois[0] || null;
  const isNarrationExpanded = state.expandedNarrationStepId === st.id;
  const hasLongNarration = (st.narration || "").length > 180;
  const hasInlineFormOpen = Boolean(
    isEditing ||
    isAddingPoi ||
    (activePoi && (
      state.editingPoiId === activePoi.id ||
      state.openAddTestPoiId === activePoi.id ||
      state.openAddItemPoiId === activePoi.id ||
      state.editingTestId ||
      state.openAddItemTestId ||
      state.openLinkItemTestId
    ))
  );
  if (activePoi) state.activePoiByStep[st.id] = activePoi.id;

  return `
    <div class="step-card ${st.completed ? "completed" : ""}">
      <div class="step-card-header">
        <div class="step-card-title-group">
          <span class="badge primary mono">${idx + 1}/${totalSteps}</span>
          <strong class="step-card-title" title="${esc(st.title)}">${esc(st.title)}</strong>
          ${st.completed ? `<span class="badge success">✓ Concluída</span>` : ""}
        </div>
        ${!playerView ? `
          <div class="step-card-actions">
            <button class="icon-btn" title="Mover Aba para Esquerda" ${idx === 0 ? "disabled" : ""} onclick="moveSceneStep(${st.id}, -1)">←</button>
            <button class="icon-btn" title="Mover Aba para Direita" ${idx === totalSteps - 1 ? "disabled" : ""} onclick="moveSceneStep(${st.id}, 1)">→</button>
            <button class="icon-btn" onclick="toggleStepCompleted(${st.id}, ${st.completed ? 0 : 1})">
              ${st.completed ? "Reabrir" : "Concluir"}
            </button>
            <button class="icon-btn" onclick="toggleEditStep(${st.id})">${isEditing ? "Cancelar" : "Editar"}</button>
            <button class="icon-btn danger" title="Excluir etapa" onclick="deleteEntity('scene_steps', ${st.id})">✕</button>
          </div>
        ` : ""}
      </div>

      <div class="step-card-body ${hasInlineFormOpen ? "has-inline-form" : ""}">
        ${isEditing ? `
          <div class="inline-drawer-form">
            <div style="margin-bottom:8px;">
              <label>Título da Etapa</label>
              <input id="editStepTitle_${st.id}" value="${esc(st.title)}" />
            </div>
            <div style="margin-bottom:8px;">
              <label>Narração da Etapa</label>
              <textarea id="editStepNarr_${st.id}" rows="4">${esc(st.narration)}</textarea>
            </div>
            <div style="display:flex; justify-content:flex-end; gap:8px;">
              <button onclick="toggleEditStep(${st.id})">Cancelar</button>
              <button class="primary" onclick="saveSceneStep(${st.id})">Salvar Alterações</button>
            </div>
          </div>
        ` : `
          ${st.narration ? `
            <div class="narration-script-card ${isNarrationExpanded ? "expanded" : ""}">
              <div class="narration-script-top">
                <span class="narration-script-label">Narração para os Jogadores</span>
                ${hasLongNarration ? `
                  <button class="narration-toggle-btn" onclick="toggleStepNarration(${st.id})">
                    ${isNarrationExpanded ? "Recolher" : "Ler completa"}
                  </button>
                ` : ""}
              </div>
              <div class="narration-box ${hasLongNarration && !isNarrationExpanded ? "clamped" : ""}">${esc(st.narration)}</div>
            </div>
          ` : `
            <div class="narration-empty-note">Sem texto de narração cadastrado nesta etapa.</div>
          `}

          <div class="step-pois-wrapper">
            ${(stepPois.length > 0 || !playerView) ? `
              <div class="poi-tabs-bar" role="tablist" aria-label="Pontos de interesse da etapa">
                ${stepPois.map((p, poiIdx) => `
                  <button
                    class="poi-tab-btn ${activePoi && p.id === activePoi.id ? "active" : ""} ${p.discovered ? "discovered" : ""}"
                    id="poi-tab-${st.id}-${p.id}"
                    role="tab"
                    aria-selected="${Boolean(activePoi && p.id === activePoi.id)}"
                    aria-controls="poi-panel-${st.id}"
                    onclick="selectPoiTab(${st.id}, ${p.id})"
                    title="${esc(p.title)}"
                  >
                    <span class="mono step-tab-idx">${poiIdx + 1}</span>
                    <span class="poi-tab-label">${esc(p.title)}</span>
                    ${p.discovered ? `<span class="step-tab-check" aria-label="Inspecionado">✓</span>` : ""}
                  </button>
                `).join("")}
                ${!playerView ? `
                  <button
                    class="poi-tab-add-btn ${isAddingPoi ? "active" : ""}"
                    onclick="toggleAddPoiInStep(${st.id})"
                    title="Novo ponto de interesse (local ou objeto)"
                  >
                    ${isAddingPoi ? "× Cancelar" : "+ Ponto"}
                  </button>
                ` : ""}
              </div>
            ` : ""}

            ${isAddingPoi ? renderPoiFormHtml(st.id, null) : ""}

            ${stepPois.length === 0 && !isAddingPoi ? `
              <div class="narration-empty-note" style="padding:10px 2px;">
                Nenhum local ou objeto cadastrado nesta etapa.${!playerView ? " Clique em + Ponto acima para criar." : ""}
              </div>
            ` : ""}

            ${activePoi ? `
              <div class="poi-tab-panel ${activePoi.poi_type === "Local" ? "poi-local" : "poi-objeto"}" id="poi-panel-${st.id}" role="tabpanel" aria-labelledby="poi-tab-${st.id}-${activePoi.id}">
                ${renderPoiBlock(activePoi)}
              </div>
            ` : ""}
          </div>
        `}
      </div>
    </div>
  `;
}

function renderPoiFormHtml(stepId, existingPoi) {
  const formKey = existingPoi ? `edit_${existingPoi.id}` : `new_${stepId}`;
  const pType = existingPoi ? (existingPoi.poi_type || "Objeto") : "Objeto";
  const pTitle = existingPoi ? existingPoi.title : "";
  const pInfo = existingPoi ? existingPoi.info : "";

  return `
    <div class="inline-drawer-form">
      <strong style="display:block; font-size:14.5px; margin-bottom:10px;">
        ${existingPoi ? "Editar Ponto de Interesse" : "Novo Ponto de Interesse (Local ou Objeto)"}
      </strong>
      <div class="grid-poi-form" style="margin-bottom:10px;">
        <div>
          <label>Tipo</label>
          <select id="poiType_${formKey}">
            <option value="Objeto" ${pType === "Objeto" ? "selected" : ""}>Objeto</option>
            <option value="Local" ${pType === "Local" ? "selected" : ""}>Local</option>
          </select>
        </div>
        <div>
          <label>Nome do Local ou Objeto</label>
          <input id="poiTitle_${formKey}" value="${esc(pTitle)}" placeholder="Ex: O Carro da Equipe / O Milharal / O Descampado" />
        </div>
      </div>

      <div style="margin-bottom:10px;">
        <label>Descrição do Local ou Objeto (O que os jogadores veem ao se aproximar)</label>
        <textarea id="poiInfo_${formKey}" rows="2" placeholder="Descreva o estado visual do objeto ou local...">${esc(pInfo)}</textarea>
      </div>

      <div style="display:flex; justify-content:flex-end; gap:8px;">
        <button onclick="cancelAllInlineForms()">Cancelar</button>
        ${existingPoi
          ? `<button class="primary" onclick="savePoi(${existingPoi.id})">Salvar Alterações</button>`
          : `<button class="primary" onclick="addPoi(${stepId})">Salvar Ponto de Interesse</button>`}
      </div>
    </div>
  `;
}
