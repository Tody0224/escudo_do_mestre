// =========================================================================
// RENDERIZAÇÃO PRINCIPAL E NAVEGAÇÃO ENTRE ABAS
// =========================================================================
function setMainView(mode) {
  if (isPlayerView() && (mode === "combat" || mode === "mechanics")) {
    mode = "scene";
  }
  if (mode === "board" && state.viewMode !== "board") {
    state.boardMode = "overview";
    state.boardSelection = null;
  }
  state.viewMode = mode;
  renderAll();
}

function renderAccountStrip() {
  const nameEl = $("accountNameLabel");
  const badgeEl = $("accountRoleBadge");
  const switchBtn = $("switchAccountRoleBtn");
  const logoutBtn = $("logoutBtn");
  const user = state.authUser;

  if (!user) {
    if (nameEl) nameEl.textContent = "Não conectado";
    if (badgeEl) {
      badgeEl.textContent = "Aguardando";
      badgeEl.className = "badge mono";
    }
    if (switchBtn) switchBtn.classList.add("hidden");
    if (logoutBtn) logoutBtn.classList.add("hidden");
    return;
  }

  if (nameEl) nameEl.textContent = user.displayName || user.username || user.email;
  if (badgeEl) {
    const isPlayer = isPlayerView();
    const label = user.role === "mestre" && state.viewAsPlayer
      ? "Mestre · Visão Jogador"
      : user.role === "player"
        ? "Jogador"
        : isPlayer
          ? "Mestre (Convidado)"
          : "Mestre";
    badgeEl.textContent = label;
    badgeEl.className = `badge mono ${isPlayer ? "info" : "primary"}`;
  }
  if (switchBtn) {
    switchBtn.classList.remove("hidden");
    switchBtn.textContent = user.role === "mestre" ? "Ir p/ Jogador" : "Ir p/ Mestre";
    switchBtn.title = user.role === "mestre"
      ? "Alternar conta para o perfil de Jogador"
      : "Alternar conta para o perfil de Mestre";
  }
  if (logoutBtn) logoutBtn.classList.remove("hidden");
}

function renderAll() {
  if (isPlayerView() && (state.viewMode === "combat" || state.viewMode === "mechanics")) {
    state.viewMode = "scene";
  }
  if (state.viewMode !== "board") state.boardGameMode = false;
  document.body.classList.toggle(
    "board-game-mode",
    state.viewMode === "board" && state.boardGameMode
  );
  renderAccountStrip();
  renderSidebar();
  syncBoardSounds();
  updateTopBreadcrumb();
  updateTopNavButtons();

  if (state.viewMode === "combat") {
    renderCombatWorkspace();
  } else if (state.viewMode === "board") {
    renderBoardWorkspace();
  } else if (state.viewMode === "rules") {
    renderRulesReferenceWorkspace();
  } else if (state.viewMode === "mechanics") {
    renderCampaignMechanicsWorkspace();
  } else if (state.viewMode === "sheets") {
    renderSheetsWorkspace();
  } else {
    renderWorkspace();
  }
  renderDicePanel();
}

function updateTopNavButtons() {
  const playerMode = isPlayerView();
  $("navSceneBtn").classList.toggle("primary", state.viewMode === "scene");
  if ($("navBoardBtn")) {
    $("navBoardBtn").classList.toggle("primary", state.viewMode === "board");
  }
  if ($("navCombatBtn")) {
    $("navCombatBtn").classList.toggle("hidden", playerMode);
    $("navCombatBtn").classList.toggle("primary", state.viewMode === "combat");
  }
  if ($("navRulesBtn")) {
    $("navRulesBtn").classList.toggle("primary", state.viewMode === "rules");
  }
  if ($("navMechanicsBtn")) {
    $("navMechanicsBtn").classList.toggle("hidden", playerMode);
    $("navMechanicsBtn").classList.toggle("primary", state.viewMode === "mechanics");
  }
  $("navSheetsBtn").classList.toggle("primary", state.viewMode === "sheets");

  const viewToggle = $("viewAsPlayerToggleBtn");
  if (viewToggle) {
    const canPreviewPlayer = Boolean(state.authUser?.role === "mestre" && isActiveCampaignOwner());
    viewToggle.classList.toggle("hidden", !canPreviewPlayer);
    viewToggle.classList.toggle("primary", state.viewAsPlayer);
    viewToggle.textContent = state.viewAsPlayer ? "Voltar p/ Mestre" : "Visão Jogador";
  }
}

function updateTopBreadcrumb() {
  const el = $("topBreadcrumb");
  const camp = getActiveCampaign();
  const scene = getActiveScene();
  if (!camp) {
    el.textContent = "Escudo do Mestre";
    return;
  }
  if (state.viewMode === "combat") {
    const cs = getCombatState();
    el.textContent = `${camp.name} / Rastreador de Combate • Rodada ${cs.round || 1} (${cs.participants.length} combatentes)`;
    return;
  }
  if (state.viewMode === "board") {
    const sceneName = state.boardMode === "map"
      ? state.scenes.find((candidate) => candidate.id === state.boardSceneId)?.title
      : null;
    el.textContent = `${camp.name} / Tabuleiro${sceneName ? ` / ${sceneName}` : ""}`;
    return;
  }
  if (state.viewMode === "rules") {
    el.textContent = `Compêndio de Regras • Ordem Paranormal II (Playtest Beta 1.2)`;
    return;
  }
  if (state.viewMode === "mechanics") {
    el.textContent = `${camp.name} / Mecânicas da Temporada & Anotações Gerais`;
    return;
  }
  if (state.viewMode === "sheets") {
    const count = getCampaignAgents().length;
    el.textContent = `${camp.name} / Fichas de Agentes (${count})`;
    return;
  }
  el.textContent = scene ? `${camp.name} / ${scene.title}` : camp.name;
}

function toggleSidebarDrawer(drawerId, btnEl) {
  const target = $(drawerId);
  if (!target) return;
  const allDrawers = ["campaignFilterDrawer", "campaignJsonDrawer", "playerJoinDrawer"];
  const willOpen = target.classList.contains("hidden");

  allDrawers.forEach((id) => {
    const d = $(id);
    if (d) d.classList.add("hidden");
  });
  if ($("toggleCampaignFilterBtn")) $("toggleCampaignFilterBtn").classList.remove("active");
  if ($("toggleCampaignJsonBtn")) $("toggleCampaignJsonBtn").classList.remove("active");
  if ($("toggleJoinCampaignBtn")) $("toggleJoinCampaignBtn").classList.remove("active");

  if (willOpen) {
    target.classList.remove("hidden");
    if (btnEl) btnEl.classList.add("active");
    const firstInput = target.querySelector("input");
    if (firstInput) firstInput.focus();
  }
}

function clearSceneFilter() {
  state.sceneFilter = "";
  const input = $("sceneFilterInput");
  if (input) input.value = "";
  renderSidebar();
}

function renderSidebar() {
  preserveScrollAround(() => {
    const select = $("campaignSelect");
    select.innerHTML = "";
    const filteredCamps = getFilteredCampaigns();
    const isGlobalMestre = state.authUser?.role === "mestre" && !state.viewAsPlayer;

    const newCampBtn = $("newCampaignBtn");
    if (newCampBtn) {
      newCampBtn.classList.toggle("hidden", !isGlobalMestre);
    }

    const filterBtn = $("toggleCampaignFilterBtn");
    if (filterBtn) {
      const hasFilter = Boolean(state.campaignFilter.trim()) || state.campaignSort !== "default";
      filterBtn.classList.toggle("active", hasFilter || !($("campaignFilterDrawer")?.classList.contains("hidden")));
    }

    if (!filteredCamps.length) {
      select.innerHTML = `<option value="">${state.campaigns.length ? "Nenhuma no filtro" : "Nenhuma campanha"}</option>`;
    } else {
      if (!filteredCamps.some((c) => c.id === state.activeCampaignId)) {
        state.activeCampaignId = filteredCamps[0].id;
      }

      filteredCamps.forEach((c) => {
        const opt = document.createElement("option");
        opt.value = c.id;
        opt.textContent = c.is_owner ? c.name : `${c.name} (Jogador)`;
        if (c.id === state.activeCampaignId) opt.selected = true;
        select.appendChild(opt);
      });
    }

    const activeCamp = getActiveCampaign();
    const canManageCamp = Boolean(activeCamp && activeCamp.is_owner && !isPlayerView());

    if ($("renameCampaignBtn")) {
      $("renameCampaignBtn").classList.toggle("hidden", !canManageCamp);
      $("renameCampaignBtn").disabled = !canManageCamp;
    }
    if ($("toggleCampaignJsonBtn")) {
      $("toggleCampaignJsonBtn").classList.toggle("hidden", !isGlobalMestre);
    }
    if ($("exportCampaignJsonBtn")) {
      $("exportCampaignJsonBtn").disabled = !canManageCamp;
    }
    if ($("deleteCampaignBtn")) {
      $("deleteCampaignBtn").classList.toggle("hidden", !canManageCamp);
      $("deleteCampaignBtn").disabled = !canManageCamp;
    }
    if ($("newSceneBtn")) {
      $("newSceneBtn").classList.toggle("hidden", !canManageCamp);
      $("newSceneBtn").disabled = !canManageCamp;
    }

    const inviteStrip = $("campaignInviteStrip");
    const inviteCodeText = $("campaignInviteCodeText");
    if (inviteStrip && inviteCodeText) {
      if (canManageCamp && activeCamp?.invite_code) {
        inviteStrip.classList.remove("hidden");
        inviteCodeText.textContent = activeCamp.invite_code;
      } else {
        inviteStrip.classList.add("hidden");
      }
    }

    const clearSceneBtn = $("clearSceneFilterBtn");
    if (clearSceneBtn) {
      clearSceneBtn.classList.toggle("hidden", !state.sceneFilter.trim());
    }

    const list = $("sceneList");
    list.innerHTML = "";
    const scenes = getFilteredCampaignScenes();
    const totalCampScenes = state.scenes.filter((s) => s.campaign_id === state.activeCampaignId).length;
    const countBadge = $("sceneCountBadge");
    if (countBadge) {
      countBadge.textContent = state.sceneFilter.trim()
        ? `${scenes.length}/${totalCampScenes}`
        : `${totalCampScenes}`;
    }

    const canReorder = canManageCamp && state.sceneSort === "position" && !state.sceneFilter.trim();

    if (!scenes.length) {
      list.innerHTML = `<div style="padding:14px 8px; font-size:13.5px; color:var(--text-muted); text-align:center;">
        ${state.activeCampaignId
          ? "Nenhuma cena disponível nesta campanha."
          : isGlobalMestre
            ? "Crie uma campanha acima para começar."
            : "Entre em uma campanha pelo código de convite acima."}
      </div>`;
      return;
    }

    scenes.forEach((s, index) => {
      const div = document.createElement("div");
      div.className = `scene-item ${s.id === state.activeSceneId ? "active" : ""}`;
      const numLabel = String(index + 1).padStart(2, "0");
      div.innerHTML = `
        <span class="scene-index-badge mono">${numLabel}</span>
        <span class="scene-item-title" title="${esc(s.title)}">${esc(s.title)}</span>
        ${canManageCamp ? `
          <div class="scene-actions" onclick="event.stopPropagation()">
            ${canReorder ? `
              <button class="icon-btn" title="Subir cena" ${index === 0 ? "disabled" : ""} onclick="moveScene(${s.id}, -1)">↑</button>
              <button class="icon-btn" title="Descer cena" ${index === scenes.length - 1 ? "disabled" : ""} onclick="moveScene(${s.id}, 1)">↓</button>
            ` : ""}
            <button class="icon-btn danger" title="Excluir cena" onclick="deleteScene(${s.id})">✕</button>
          </div>
        ` : ""}
      `;
      div.onclick = () => {
        state.activeSceneId = s.id;
        state.activeStepId = null;
        state.viewMode = "scene";
        cancelAllInlineForms(true);
        renderAll();
      };
      list.appendChild(div);
    });
  }, { keepSidebarScroll: true, keepSceneScroll: false, keepSheetsScroll: false, keepDiceScroll: false });
}

function toggleLeftSidebar() {
  const sb = $("leftSidebar");
  if (!sb) return;
  const isCollapsed = sb.classList.toggle("collapsed");
  const btn = $("toggleLeftSidebarBtn");
  if (btn) {
    btn.innerHTML = isCollapsed ? "&raquo; Campanhas / Cenas" : "&laquo; Cenas";
  }
}
