// =========================================================================
// TABULEIRO DA CAMPANHA
// =========================================================================
let boardDragState = null;
let boardPanState = null;
let boardOverviewPanState = null;
let boardLastDragAt = 0;
let boardMapGridScale = 1;
const boardTokenBaseSize = 60;
const boardTokenKeyboardQueues = new Map();
const boardTokenPersistedPositions = new Map();
const boardPresentationRequests = new Map();
let boardPresentationSequence = 0;
let boardActiveVideo = null;
let boardActiveVideoId = null;
let boardVideoNeedsGesture = false;
let boardVideoPlaybackBlocked = false;
const boardSoundPlayers = new Map();

function boardIsPlayerView() {
  return typeof isPlayerView === "function" ? isPlayerView() : false;
}

function boardMediaUrl(url) {
  return typeof authMediaUrl === "function" ? authMediaUrl(url) : url;
}

function boardCanEditToken(token) {
  if (state.boardGameMode || !token || Number(token.locked) === 1) return false;
  if (!boardIsPlayerView()) return true;
  if (token.entity_type !== "agent") return false;
  const agent = (state.agents || []).find((entry) => entry.id === token.entity_id);
  return Boolean(agent && agent.is_mine);
}

function roundToDevicePixel(value) {
  const pixelRatio = Number(window.devicePixelRatio) || 1;
  return Math.round(value * pixelRatio) / pixelRatio;
}

function getBoardGridStep(scene, zoom = state.boardZoom) {
  const sourceSize = Number(scene?.grid_size) || 48;
  const step = roundToDevicePixel(sourceSize * boardMapGridScale * zoom);
  return Math.max(1, step);
}

function openSceneBoard(sceneId, preserveHistory = false) {
  if (!preserveHistory) state.boardSceneHistory = [];
  if (state.boardSceneId !== sceneId) state.boardZoom = 1;
  state.boardSceneId = sceneId;
  state.boardPresentationStatus = "";
  state.activeSceneId = sceneId;
  state.boardMode = "map";
  state.boardSelection = null;
  state.boardContextMenu = null;
  state.viewMode = "board";
  renderAll();
}

function getNextBoardScenes(sceneId) {
  const scenes = state.scenes
    .filter((scene) => scene.campaign_id === state.activeCampaignId)
    .sort((a, b) => (a.position - b.position) || (a.id - b.id));
  const links = state.scene_links.filter((link) =>
    link.campaign_id === state.activeCampaignId && link.from_scene_id === sceneId
  );
  if (links.length) {
    return links.flatMap((link) => {
      const scene = scenes.find((entry) => entry.id === link.to_scene_id);
      return scene ? [{ scene, label: link.label }] : [];
    });
  }
  const index = scenes.findIndex((scene) => scene.id === sceneId);
  return index >= 0 && scenes[index + 1] ? [{ scene: scenes[index + 1], label: "" }] : [];
}

function getPreviousBoardScenes(sceneId) {
  const scenes = state.scenes
    .filter((scene) => scene.campaign_id === state.activeCampaignId)
    .sort((a, b) => (a.position - b.position) || (a.id - b.id));
  const previousId = state.boardSceneHistory[state.boardSceneHistory.length - 1];
  const previous = scenes.find((scene) => scene.id === previousId);
  if (previous) return [{ scene: previous, label: "" }];
  const links = state.scene_links.filter((link) =>
    link.campaign_id === state.activeCampaignId && link.to_scene_id === sceneId
  );
  if (links.length) {
    return links.flatMap((link) => {
      const scene = scenes.find((entry) => entry.id === link.from_scene_id);
      return scene ? [{ scene, label: link.label }] : [];
    });
  }
  const index = scenes.findIndex((scene) => scene.id === sceneId);
  return index > 0 ? [{ scene: scenes[index - 1], label: "" }] : [];
}

function advanceBoardScene(sceneId) {
  if (!getNextBoardScenes(state.boardSceneId).some((entry) => entry.scene.id === sceneId)) {
    alert("A próxima cena não está disponível. Atualize as cenas e tente novamente.");
    return;
  }
  state.boardSceneHistory.push(state.boardSceneId);
  openSceneBoard(sceneId, true);
  sendBoardPresentation("scene", { sceneId }, { optionalReceiver: true });
}

function returnBoardScene(sceneId) {
  if (!getPreviousBoardScenes(state.boardSceneId).some((entry) => entry.scene.id === sceneId)) {
    alert("A cena anterior não está disponível. Atualize as cenas e tente novamente.");
    return;
  }
  if (state.boardSceneHistory[state.boardSceneHistory.length - 1] === sceneId) {
    state.boardSceneHistory.pop();
  } else {
    state.boardSceneHistory = [];
  }
  openSceneBoard(sceneId, true);
  sendBoardPresentation("scene", { sceneId }, { optionalReceiver: true });
}

async function loadBoardSceneAssets(sceneId) {
  state.boardSceneAssets[sceneId] = { loading: true };
  try {
    state.boardSceneAssets[sceneId] = await api(
      `/api/board/scenes/${sceneId}/assets`
    );
  } catch (error) {
    state.boardSceneAssets[sceneId] = {
      error: error.message || "Não foi possível carregar as imagens da cena.",
      map_image_data: "",
      token_images: {}
    };
  }
  if (
    state.viewMode === "board" &&
    state.boardMode === "map" &&
    state.boardSceneId === sceneId
  ) {
    renderBoardWorkspace();
  }
}

function showBoardOverview() {
  state.boardGameMode = false;
  state.boardMode = "overview";
  state.boardSelection = null;
  state.boardContextMenu = null;
  renderBoardWorkspace();
}

function retryBoardSceneAssets(sceneId) {
  delete state.boardSceneAssets[sceneId];
  if (state.viewMode === "board" && state.boardSceneId === sceneId) {
    renderBoardWorkspace();
  }
}

function renderBoardWorkspace() {
  document.body.classList.toggle(
    "board-game-mode",
    state.viewMode === "board" && state.boardGameMode
  );
  const main = $("mainWorkspace");
  const playerView = boardIsPlayerView();
  if (!state.activeCampaignId) {
    main.innerHTML = playerView
      ? `
      <div class="empty-state">
        <h2>NENHUMA CAMPANHA ATIVA</h2>
        <p>Entre em uma campanha com o código do Mestre para abrir o tabuleiro.</p>
        <div class="player-join-inline-box">
          <input id="boardEmptyJoinCode" placeholder="Código de convite (ex: AB12CD)" maxlength="16" aria-label="Código de convite da campanha" />
          <button class="primary" onclick="joinCampaignByCode($('boardEmptyJoinCode').value)">Entrar na Campanha</button>
        </div>
      </div>
    `
      : `
      <div class="empty-state">
        <h2>NENHUMA CAMPANHA ATIVA</h2>
        <p>Crie ou selecione uma campanha para abrir o tabuleiro.</p>
        <button class="primary" onclick="createCampaign()">+ Criar campanha</button>
      </div>
    `;
    return;
  }
  if (state.boardMode === "map") {
    const scene = state.scenes.find(
      (candidate) =>
        candidate.id === state.boardSceneId &&
        candidate.campaign_id === state.activeCampaignId
    );
    if (scene) {
      if (!Object.prototype.hasOwnProperty.call(state.boardSceneAssets, scene.id)) {
        void loadBoardSceneAssets(scene.id);
      }
      renderSceneBoard(scene);
      return;
    }
    state.boardMode = "overview";
  }
  renderCampaignBoard();
}

function renderCampaignBoard() {
  const main = $("mainWorkspace");
  const playerView = boardIsPlayerView();
  const offset = state.boardOverviewOffsets[state.activeCampaignId] || { x: 0, y: 0 };
  const scenes = state.scenes
    .filter((scene) => scene.campaign_id === state.activeCampaignId)
    .sort((a, b) => (a.position - b.position) || (a.id - b.id));
  const sceneIds = new Set(scenes.map((scene) => scene.id));
  const links = state.scene_links.filter(
    (link) =>
      link.campaign_id === state.activeCampaignId &&
      sceneIds.has(link.from_scene_id) &&
      sceneIds.has(link.to_scene_id)
  );
  const maxX = Math.max(800, ...scenes.map((scene) => Number(scene.flow_x) + 280));
  const maxY = Math.max(500, ...scenes.map((scene) => Number(scene.flow_y) + 160));

  main.innerHTML = `
    <section class="board-workspace">
      <header class="board-toolbar board-overview-toolbar">
        <div>
          <div class="board-eyebrow">VISÃO GERAL DA CAMPANHA</div>
          <h2>Tabuleiro de cenas</h2>
          <p>${playerView ? "Arraste o fundo para navegar e selecione uma cena para abrir seu mapa." : "Arraste o fundo para navegar e as cenas para organizar o fluxo. Selecione uma cena para abrir seu mapa."}</p>
        </div>
        <div class="board-toolbar-actions">
          <button type="button" aria-expanded="${!!state.boardOverviewSoundOpen}" onclick="toggleBoardOverviewSound()">Mesa de som</button>
          ${!playerView ? `<button class="primary" onclick="createScene()">+ Criar cena</button>` : ""}
        </div>
        ${state.boardOverviewSoundOpen ? renderBoardSoundPanel(true) : ""}
      </header>

      <div class="board-overview-layout">
        <div class="board-overview-scroll ${scenes.length ? "has-scenes" : ""}"
          style="background-position:${offset.x}px ${offset.y}px"
          ${scenes.length ? `tabindex="0" role="region" aria-label="Malha de cenas; use as setas para navegar"` : ""}
          onpointerdown="startBoardOverviewPan(event)" onkeydown="moveBoardOverviewWithKeyboard(event)">
          ${scenes.length ? `
            <div class="board-overview-stage" style="width:${maxX}px;height:${maxY}px;transform:translate(${offset.x}px, ${offset.y}px);">
              <svg class="board-overview-links" width="${maxX}" height="${maxY}" aria-hidden="true">
                <defs>
                  <marker id="boardArrow" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto">
                    <path d="M0,0 L0,6 L9,3 z" fill="currentColor"></path>
                  </marker>
                </defs>
                ${links.map((link) => {
                  const from = scenes.find((scene) => scene.id === link.from_scene_id);
                  const to = scenes.find((scene) => scene.id === link.to_scene_id);
                  return `
                    <g class="board-overview-link" title="${esc(link.label || "Transição")}">
                      <path
                        d="M ${Number(from.flow_x) + 120} ${Number(from.flow_y) + 66}
                           C ${Number(from.flow_x) + 180} ${Number(from.flow_y) + 66},
                             ${Number(to.flow_x) + 60} ${Number(to.flow_y) + 66},
                             ${Number(to.flow_x) + 120} ${Number(to.flow_y) + 66}"
                        marker-end="url(#boardArrow)"
                      ></path>
                      ${link.label ? `
                        <text
                          x="${(Number(from.flow_x) + Number(to.flow_x)) / 2 + 120}"
                          y="${(Number(from.flow_y) + Number(to.flow_y)) / 2 + 58}"
                        >${esc(link.label)}</text>
                      ` : ""}
                    </g>
                  `;
                }).join("")}
              </svg>
              ${scenes.map((scene, index) => `
                <article
                  class="board-scene-node"
                  style="left:${Math.max(0, Number(scene.flow_x) || 0)}px;top:${Math.max(0, Number(scene.flow_y) || 0)}px;"
                  data-scene-id="${scene.id}"
                  onclick="openBoardSceneFromNode(event, ${scene.id})"
                  ${!playerView ? `onpointerdown="startSceneNodeDrag(event, ${scene.id})"` : ""}
                  role="button"
                  tabindex="0"
                  onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openSceneBoard(${scene.id});}"
                  title="${playerView ? "Clique para abrir o mapa" : "Arraste para organizar; clique para abrir o mapa"}"
                >
                  <div class="board-scene-node-top">
                    <span class="board-scene-number">CENA ${String(index + 1).padStart(2, "0")}</span>
                    ${!playerView ? `<span class="board-scene-drag" aria-hidden="true">⠿</span>` : ""}
                  </div>
                  <strong>${esc(scene.title)}</strong>
                  <span class="board-scene-node-meta">
                    ${scene.has_map ? "Mapa configurado" : "Sem mapa"}
                    · ${state.board_tokens.filter((token) => token.scene_id === scene.id).length} tokens
                  </span>
                  <button type="button" class="board-node-open" onclick="event.stopPropagation();openSceneBoard(${scene.id})">
                    Abrir mapa →
                  </button>
                </article>
              `).join("")}
            </div>
          ` : `
            <div class="board-empty">
              <strong>Esta campanha ainda não tem cenas.</strong>
              ${playerView
                ? `<p>Aguarde o Mestre cadastrar cenas nesta campanha.</p>`
                : `<p>Crie uma cena para começar a montar o fluxo e adicionar mapas.</p>
                   <button class="primary" onclick="createScene()">+ Criar primeira cena</button>`}
            </div>
          `}
        </div>

        <aside class="board-side-panel board-links-panel">
          <h3>Transições</h3>
          ${!playerView ? (scenes.length > 1 ? `
            <label for="boardLinkFrom">Cena de origem</label>
            <select id="boardLinkFrom">
              ${scenes.map((scene) => `<option value="${scene.id}">${esc(scene.title)}</option>`).join("")}
            </select>
            <label for="boardLinkTo">Cena de destino</label>
            <select id="boardLinkTo">
              ${scenes.map((scene) => `<option value="${scene.id}">${esc(scene.title)}</option>`).join("")}
            </select>
            <label for="boardLinkLabel">Rótulo (opcional)</label>
            <input id="boardLinkLabel" maxlength="120" placeholder="Ex.: Se encontrarem a pista" />
            <button class="primary board-wide-button" onclick="createBoardTransition()">+ Conectar cenas</button>
          ` : `<p class="board-muted">Adicione pelo menos duas cenas para criar transições.</p>`) : ""}

          <div class="board-link-list">
            ${links.length ? links.map((link) => {
              const from = scenes.find((scene) => scene.id === link.from_scene_id);
              const to = scenes.find((scene) => scene.id === link.to_scene_id);
              return `
                <div class="board-link-row">
                  <div>
                    <strong>${esc(from.title)} → ${esc(to.title)}</strong>
                    ${link.label ? `<span>${esc(link.label)}</span>` : ""}
                  </div>
                  ${!playerView ? `<button class="icon-btn danger" title="Remover transição" onclick="deleteEntity('scene_links', ${link.id})">×</button>` : ""}
                </div>
              `;
            }).join("") : `<p class="board-muted">Nenhuma transição cadastrada.</p>`}
          </div>
        </aside>
      </div>
    </section>
  `;
}

function startBoardOverviewPan(event) {
  if (boardOverviewPanState || boardDragState || event.button !== 0 ||
      !event.currentTarget.querySelector(".board-overview-stage") ||
      event.target.closest(".board-scene-node, button, input, select, label")) return;
  const scroll = event.currentTarget;
  const offset = state.boardOverviewOffsets[state.activeCampaignId] || { x: 0, y: 0 };
  boardOverviewPanState = {
    scroll,
    stage: scroll.querySelector(".board-overview-stage"),
    campaignId: state.activeCampaignId,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    x: offset.x,
    y: offset.y
  };
  scroll.setPointerCapture?.(event.pointerId);
  scroll.classList.add("panning");
  scroll.addEventListener("lostpointercapture", stopBoardOverviewPan);
  document.addEventListener("pointermove", moveBoardOverviewPan);
  document.addEventListener("pointerup", stopBoardOverviewPan);
  document.addEventListener("pointercancel", stopBoardOverviewPan);
  event.preventDefault();
}

function moveBoardOverviewPan(event) {
  const pan = boardOverviewPanState;
  if (!pan || event.pointerId !== pan.pointerId) return;
  const x = pan.x + event.clientX - pan.startX;
  const y = pan.y + event.clientY - pan.startY;
  setBoardOverviewOffset(pan.scroll, pan.stage, pan.campaignId, x, y);
}

function setBoardOverviewOffset(scroll, stage, campaignId, x, y) {
  state.boardOverviewOffsets[campaignId] = { x, y };
  stage.style.transform = `translate(${x}px, ${y}px)`;
  scroll.style.backgroundPosition = `${x}px ${y}px`;
}

function moveBoardOverviewWithKeyboard(event) {
  if (event.target !== event.currentTarget) return;
  const directions = {
    ArrowLeft: [50, 0], ArrowRight: [-50, 0],
    ArrowUp: [0, 50], ArrowDown: [0, -50]
  };
  const direction = directions[event.key];
  const stage = event.currentTarget.querySelector(".board-overview-stage");
  if (!direction || !stage) return;
  event.preventDefault();
  const offset = state.boardOverviewOffsets[state.activeCampaignId] || { x: 0, y: 0 };
  setBoardOverviewOffset(event.currentTarget, stage, state.activeCampaignId,
    offset.x + direction[0], offset.y + direction[1]);
}

function stopBoardOverviewPan(event) {
  if (!boardOverviewPanState || event.pointerId !== boardOverviewPanState.pointerId) return;
  document.removeEventListener("pointermove", moveBoardOverviewPan);
  document.removeEventListener("pointerup", stopBoardOverviewPan);
  document.removeEventListener("pointercancel", stopBoardOverviewPan);
  boardOverviewPanState.scroll.removeEventListener("lostpointercapture", stopBoardOverviewPan);
  boardOverviewPanState.scroll.classList.remove("panning");
  boardOverviewPanState = null;
}

function openBoardSceneFromNode(event, sceneId) {
  if (Date.now() - boardLastDragAt < 300) return;
  if (event.target.closest("button")) return;
  openSceneBoard(sceneId);
}

function startSceneNodeDrag(event, sceneId) {
  if (boardIsPlayerView() || boardOverviewPanState || boardDragState || event.button !== 0 || event.target.closest("button")) return;
  const node = event.currentTarget;
  const stage = node.parentElement;
  const nodeRect = node.getBoundingClientRect();
  boardDragState = {
    kind: "scene",
    id: sceneId,
    node,
    stage,
    offsetX: event.clientX - nodeRect.left,
    offsetY: event.clientY - nodeRect.top,
    moved: false
  };
  document.addEventListener("pointermove", moveBoardElement);
  document.addEventListener("pointerup", stopBoardElement, { once: true });
}

async function createBoardTransition() {
  const fromSceneId = Number($("boardLinkFrom").value);
  const toSceneId = Number($("boardLinkTo").value);
  if (!fromSceneId || !toSceneId || fromSceneId === toSceneId) {
    alert("Escolha duas cenas diferentes para criar uma transição.");
    return;
  }
  await api("/api/scene_links", "POST", {
    campaign_id: state.activeCampaignId,
    from_scene_id: fromSceneId,
    to_scene_id: toSceneId,
    label: $("boardLinkLabel").value.trim()
  });
  await loadAllData();
}

function renderSceneBoard(scene) {
  const main = $("mainWorkspace");
  const previousScroll = main.querySelector(".board-map-scroll");
  const scrollLeft = previousScroll?.scrollLeft || 0;
  const scrollTop = previousScroll?.scrollTop || 0;
  const previousSceneId = previousScroll?.dataset.sceneId || null;
  const previousStage = main.querySelector("#boardMapStage");
  const previousStageWidth = previousStage?.offsetWidth || 0;
  const previousStageHeight = previousStage?.offsetHeight || 0;
  const tokens = state.board_tokens.filter((token) => token.scene_id === scene.id);
  const markers = state.board_markers.filter((marker) => marker.scene_id === scene.id);
  const assets = state.boardSceneAssets[scene.id] || {};
  const image = assets.map_image_data || "";
  const sceneNpcs = state.npcs.filter((npc) => npc.scene_id === scene.id);
  const sceneTokens = state.board_tokens.filter((token) => token.scene_id === scene.id);
  const placedAgents = new Set(
    sceneTokens.filter((token) => token.entity_type === "agent").map((token) => token.entity_id)
  );
  const placedNpcs = new Set(
    sceneTokens.filter((token) => token.entity_type === "npc").map((token) => token.entity_id)
  );
  const agents = getCampaignAgents().filter((agent) => !placedAgents.has(agent.id));
  const availableNpcs = sceneNpcs.filter((npc) => !placedNpcs.has(npc.id));
  const sceneMarkers = state.board_markers.filter((marker) => marker.scene_id === scene.id);
  const hasMarker = (type, id) =>
    sceneMarkers.some((marker) => marker.target_type === type && marker.target_id === id);
  const candidatePois = state.pois.filter(
    (poi) => poi.scene_id === scene.id && !hasMarker("poi", poi.id)
  );
  const candidateItems = state.items.filter(
    (item) => item.scene_id === scene.id && !hasMarker("item", item.id)
  );
  const candidateScenes = state.scenes.filter(
    (candidate) => candidate.campaign_id === state.activeCampaignId &&
      candidate.id !== scene.id && !hasMarker("scene", candidate.id)
  );
  const sceneMedia = state.scene_media.filter((media) => media.scene_id === scene.id);
  const nextScenes = getNextBoardScenes(scene.id);
  const previousScenes = getPreviousBoardScenes(scene.id);

  const playerView = boardIsPlayerView();
  const activeTab = playerView && !["sound", "dice"].includes(state.boardToolbarTab)
    ? null
    : state.boardToolbarTab;

  main.innerHTML = `
    <section class="board-workspace board-scene-workspace">
      <header class="board-toolbar board-map-toolbar ${state.boardToolbarCollapsed ? "is-collapsed" : ""}">
        ${state.boardToolbarCollapsed ? `
          <div class="board-toolbar-compact-title">MAPA DA CENA · ${esc(scene.title)}</div>
          <button type="button" class="board-toolbar-expand" onclick="toggleBoardToolbar()" aria-label="Mostrar controles do mapa" title="Mostrar controles do mapa">☰</button>
        ` : `
          <div class="board-map-heading">
            <button class="board-back-button" onclick="showBoardOverview()">← Visão geral</button>
            <div class="board-eyebrow">MAPA DA CENA</div>
            <h2 title="${esc(scene.title)}">${esc(scene.title)}</h2>
          </div>
          <div class="board-map-toolbar-content">
            <div class="board-map-toolbar-top">
              <div class="board-toolbar-tabs" role="group" aria-label="Controles do mapa">
                ${!playerView ? `
                  <button type="button" data-board-toolbar-tab="map" aria-pressed="${activeTab === "map"}" onclick="setBoardToolbarTab('map')">Mapa</button>
                  <button type="button" data-board-toolbar-tab="tools" aria-pressed="${activeTab === "tools"}" onclick="setBoardToolbarTab('tools')">Ferramentas</button>
                  <button type="button" data-board-toolbar-tab="video" aria-pressed="${activeTab === "video"}" onclick="setBoardToolbarTab('video')">Vídeos</button>
                  <button type="button" data-board-toolbar-tab="image" aria-pressed="${activeTab === "image"}" onclick="setBoardToolbarTab('image')">Imagens</button>
                ` : ""}
                <button type="button" data-board-toolbar-tab="sound" aria-pressed="${activeTab === "sound"}" onclick="setBoardToolbarTab('sound')">Mesa de som</button>
                ${!playerView ? `
                  <button type="button" data-board-toolbar-tab="grid" aria-pressed="${activeTab === "grid"}" onclick="setBoardToolbarTab('grid')">Grade</button>
                ` : ""}
                <button type="button" data-board-toolbar-tab="dice" aria-pressed="${activeTab === "dice"}" onclick="setBoardToolbarTab('dice')">Rolagem de dados</button>
              </div>
              ${!playerView ? `<button class="icon-btn board-game-toggle" onclick="toggleBoardGameMode()">Modo jogo</button>` : ""}
              <button type="button" class="board-panel-collapse board-toolbar-collapse" onclick="toggleBoardToolbar()" aria-label="Recolher controles do mapa" title="Recolher controles"><span class="board-icon-chevron" aria-hidden="true"></span></button>
            </div>
            ${!playerView ? `
            <div class="board-toolbar-actions" data-board-toolbar-panel="map" ${activeTab !== "map" ? "hidden" : ""}>
            <label class="board-upload-button" for="boardMapUpload">Escolher mapa</label>
            <input id="boardMapUpload" type="file" accept="image/png,image/jpeg,image/webp" hidden onchange="uploadBoardMap(event, ${scene.id})" />
            ${image ? `<button class="icon-btn danger" onclick="clearBoardMap(${scene.id})">Remover mapa</button>` : ""}
            ${previousScenes.length === 1 ? `
              <button type="button" class="icon-btn" onclick="returnBoardScene(${previousScenes[0].scene.id})" title="${esc(previousScenes[0].label || previousScenes[0].scene.title)}">← Voltar: ${esc(previousScenes[0].scene.title)}</button>
            ` : previousScenes.length > 1 ? `
              <details class="board-next-scenes">
                <summary>Voltar cena</summary>
                <div class="board-next-scenes-list">
                  ${previousScenes.map(({ scene: previous, label }) => `
                    <button type="button" onclick="returnBoardScene(${previous.id})">${esc(label ? `${label} · ${previous.title}` : previous.title)}</button>
                  `).join("")}
                </div>
              </details>
            ` : `<button type="button" class="icon-btn" disabled title="Não há cena anterior.">Voltar cena</button>`}
            ${nextScenes.length === 1 ? `
              <button type="button" class="icon-btn" onclick="advanceBoardScene(${nextScenes[0].scene.id})" title="${esc(nextScenes[0].label || nextScenes[0].scene.title)}">Avançar → ${esc(nextScenes[0].scene.title)}</button>
            ` : nextScenes.length > 1 ? `
              <details class="board-next-scenes">
                <summary>Avançar cena</summary>
                <div class="board-next-scenes-list">
                  ${nextScenes.map(({ scene: next, label }) => `
                    <button type="button" onclick="advanceBoardScene(${next.id})">${esc(label ? `${label} · ${next.title}` : next.title)}</button>
                  `).join("")}
                </div>
              </details>
            ` : `<button type="button" class="icon-btn" disabled title="Não há próxima cena.">Avançar cena</button>`}
            <span id="boardPresentationStatus" class="board-presentation-status" role="status">${esc(state.boardPresentationStatus)}</span>
            </div>
            <section class="board-floating-card board-toolbar-popover" data-board-toolbar-panel="tools" ${activeTab !== "tools" ? "hidden" : ""}>
              <section class="board-tool-section">
                <h3>Adicionar token</h3>
                <label for="boardEntitySelect">Ficha</label>
                <select id="boardEntitySelect">
                  <option value="">Escolha um agente ou NPC</option>
                  ${agents.map((agent) => `
                    <option value="agent:${agent.id}">Agente · ${esc(agent.name)}</option>
                  `).join("")}
                  ${availableNpcs.map((npc) => `
                    <option value="npc:${npc.id}">NPC · ${esc(npc.name)}</option>
                  `).join("")}
                </select>
                <button class="primary board-wide-button" onclick="addBoardToken(${scene.id})">+ Colocar token</button>
              </section>
              <section class="board-tool-section">
                <h3>Adicionar marcador</h3>
                <label for="boardMarkerSelect">Conteúdo</label>
                <select id="boardMarkerSelect">
                  <option value="">Escolha uma cena, ponto ou pista</option>
                  ${candidateScenes.map((candidate) => `
                    <option value="scene:${candidate.id}">Cena · ${esc(candidate.title)}</option>
                  `).join("")}
                  ${candidatePois.map((poi) => `
                    <option value="poi:${poi.id}">Ponto · ${esc(poi.title)}</option>
                  `).join("")}
                  ${candidateItems.map((item) => `
                    <option value="item:${item.id}">Pista · ${esc(item.name)}</option>
                  `).join("")}
                </select>
                <button class="board-wide-button" onclick="addBoardMarker(${scene.id})">+ Colocar marcador</button>
              </section>
            </section>
            ${renderBoardMediaPanel(scene.id, "video", sceneMedia)}
            ${renderBoardMediaPanel(scene.id, "image", sceneMedia)}
            ` : ""}
            ${renderBoardSoundPanel()}
            ${!playerView ? `
            <div class="board-toolbar-actions" data-board-toolbar-panel="grid" ${activeTab !== "grid" ? "hidden" : ""}>
            <label class="board-grid-toggle">
              <input type="checkbox" ${scene.grid_enabled ? "checked" : ""} onchange="updateBoardSettings(${scene.id}, 'grid_enabled', this.checked ? 1 : 0)" />
              Grade
            </label>
            <label class="board-grid-size">
              <span>Quadro</span>
              <input type="number" min="8" max="256" step="4" value="${Number(scene.grid_size) || 48}" onchange="updateBoardSettings(${scene.id}, 'grid_size', this.value)" />
              <span>px</span>
            </label>
            <button type="button" class="icon-btn board-grid-fit-token" onclick="setBoardGridToTokenSize(${scene.id})" title="Ajustar uma célula da grade ao diâmetro do token">Grade = token</button>
            <label class="board-grid-toggle">
              <input type="checkbox" ${scene.snap_to_grid ? "checked" : ""} onchange="updateBoardSettings(${scene.id}, 'snap_to_grid', this.checked ? 1 : 0)" />
              Encaixar
            </label>
            </div>
            ` : ""}
            <section class="board-floating-card board-toolbar-popover board-dice-card" data-board-toolbar-panel="dice" ${activeTab !== "dice" ? "hidden" : ""}>
              <h3>Rolagem visual</h3>
              <div class="board-dice-inputs">
                <label>Atributo<select id="boardAttrDie" onchange="state.boardDice.attribute = Number(this.value)">${renderBoardDieOptions(state.boardDice.attribute)}</select></label>
                <label>Perícia<select id="boardSkillDie" onchange="state.boardDice.skill = Number(this.value)">${renderBoardDieOptions(state.boardDice.skill)}</select></label>
                <label>DT<input id="boardTargetDt" type="number" min="0" max="999" value="${esc(state.boardDice.target)}" oninput="state.boardDice.target = this.value" /></label>
              </div>
              <button class="primary board-wide-button" onclick="executeBoardRoll()" ${state.boardRolling ? "disabled" : ""}>
                ${state.boardRolling ? "Rolando..." : "🎲 Rolar"}
              </button>
              <div class="board-roll-result ${state.boardRolling ? "rolling" : ""}" aria-live="polite">
                ${state.boardRolling
                  ? `<span class="board-die-animation">d</span><span class="board-die-animation delay">d</span>`
                  : renderBoardRollResult()}
              </div>
            </section>
          </div>
        `}
      </header>

      <div class="board-map-layout">
        <div class="board-map-main">
          <div class="board-map-scroll" onwheel="handleBoardMapWheel(event)" onpointerdown="startBoardMapPan(event)">
            <div id="boardMapCanvas" class="board-map-canvas">
              ${scene.grid_enabled ? `<div class="board-map-grid" aria-hidden="true"></div>` : ""}
              <div
                id="boardMapStage"
                class="board-map-stage"
                style="--board-grid-size:${Number(scene.grid_size) || 48}px;--board-token-size:${boardTokenBaseSize}px;--board-marker-size:32px;"
              >
                ${image ? `
                  <img id="boardMapImage" class="board-map-image" src="${esc(image)}" alt="Mapa de ${esc(scene.title)}" onload="fitBoardMapImage()" />
                ` : assets.error ? `
                  <div class="board-map-placeholder board-map-error">
                    <strong>Falha ao carregar os arquivos do mapa</strong>
                    <small>${esc(assets.error)}</small>
                    <button class="icon-btn" onclick="retryBoardSceneAssets(${scene.id})">Tentar novamente</button>
                  </div>
                ` : assets.loading || scene.has_map ? `
                  <div class="board-map-placeholder">
                    <span class="board-map-loading"></span>
                    <strong>Carregando mapa e imagens dos tokens...</strong>
                  </div>
                ` : `
                  <div class="board-map-placeholder">
                    <span>◇</span>
                    <strong>Mapa ainda não definido</strong>
                    <small>Carregue um mapa PNG, JPEG ou WebP de até 4 MB.</small>
                  </div>
                `}
                ${tokens.map((token) => renderBoardToken(token)).join("")}
                ${markers.map((marker) => renderBoardMarker(marker)).join("")}
              </div>
            </div>
          </div>
          <div class="board-map-controls">
            <div class="board-zoom-controls" role="group" aria-label="Zoom do mapa">
              <button type="button" onclick="zoomBoardMap(-0.15)" aria-label="Diminuir zoom" title="Diminuir zoom">−</button>
              <span id="boardZoomLabel">100%</span>
              <button type="button" onclick="zoomBoardMap(0.15)" aria-label="Aumentar zoom" title="Aumentar zoom">+</button>
              <button type="button" onclick="resetBoardMapZoom()" title="Ajustar mapa à tela">Ajustar</button>
              <button type="button" class="${state.boardRulerActive ? "active" : ""}" onclick="toggleBoardRuler()" title="Ferramenta de régua">Régua</button>
            </div>
            ${renderBoardPlayerDrawer(scene)}
            ${state.boardGameMode ? `
              <button type="button" class="board-game-exit" onclick="toggleBoardGameMode()">
                Sair do modo jogo <span aria-hidden="true">×</span>
              </button>
            ` : ""}
          </div>
        </div>

        ${renderBoardContextMenu()}
      </div>
    </section>
  `;
  fitBoardMapImage();
  const nextScroll = main.querySelector(".board-map-scroll");
  nextScroll.dataset.sceneId = String(scene.id);
  const nextStage = main.querySelector("#boardMapStage");
  if (
    previousScroll &&
    previousSceneId === String(scene.id) &&
    previousStageWidth === nextStage.offsetWidth &&
    previousStageHeight === nextStage.offsetHeight
  ) {
    nextScroll.scrollLeft = scrollLeft;
    nextScroll.scrollTop = scrollTop;
  } else {
    centerBoardMapViewport();
  }
}

function renderBoardSoundPanel(overview = false) {
  const playerView = boardIsPlayerView();
  const sounds = state.campaign_sounds.filter((sound) => sound.campaign_id === state.activeCampaignId);
  return `
    <section class="board-floating-card board-toolbar-popover board-sound-panel ${overview ? "board-overview-sound" : ""}"
      ${overview ? "" : `data-board-toolbar-panel="sound" ${state.boardToolbarTab !== "sound" ? "hidden" : ""}`}>
      <section class="board-tool-section">
        <h3>Mesa de som</h3>
        ${!playerView ? `
          <label for="boardSoundFile">Áudio MP3, WAV, OGG ou M4A</label>
          <input id="boardSoundFile" type="file" accept=".mp3,.wav,.ogg,.m4a,audio/mpeg,audio/wav,audio/ogg,audio/mp4" />
          <button type="button" class="board-wide-button" onclick="addCampaignSound()">+ Salvar áudio</button>
          <p class="board-muted">Toque várias faixas ao mesmo tempo. Os áudios ficam nesta campanha e não acompanham o backup JSON.</p>
        ` : `<p class="board-muted">Reproduza e ajuste o volume das trilhas liberadas pelo Mestre.</p>`}
        ${sounds.map((sound) => {
          const player = boardSoundPlayers.get(sound.id);
          return `
            <div class="board-sound-row">
              <strong title="${esc(sound.title)}">${esc(sound.title)}</strong>
              <div class="board-sound-actions">
                <button type="button" id="boardSoundPlay${sound.id}" onclick="toggleBoardSound(${sound.id})">${player && !player.paused ? "Pausar" : "Reproduzir"}</button>
                <label><input type="checkbox" ${player?.loop ? "checked" : ""} onchange="setBoardSoundLoop(${sound.id}, this.checked)" /> Loop</label>
                ${!playerView ? `<button type="button" class="danger" onclick="deleteCampaignSound(${sound.id})" aria-label="Excluir ${esc(sound.title)}">×</button>` : ""}
              </div>
              <label class="board-sound-volume">Volume <input type="range" min="0" max="1" step="0.05" value="${player ? player.volume : 1}" aria-label="Volume de ${esc(sound.title)}" oninput="setBoardSoundVolume(${sound.id}, this.value)" /></label>
            </div>`;
        }).join("")}
        ${sounds.length ? "" : `<p class="board-muted">Nenhum áudio nesta campanha.</p>`}
        <span id="boardSoundStatus" class="board-presentation-status" role="status"></span>
      </section>
    </section>`;
}

function syncBoardSounds() {
  for (const [id, player] of boardSoundPlayers) {
    if (!state.campaign_sounds.some((sound) =>
      sound.id === id && sound.campaign_id === state.activeCampaignId
    )) {
      player.pause();
      player.removeAttribute("src");
      player.load();
      boardSoundPlayers.delete(id);
    }
  }
}

function getBoardSoundPlayer(id) {
  if (!state.campaign_sounds.some((sound) =>
    sound.id === id && sound.campaign_id === state.activeCampaignId
  )) throw new Error("Áudio não encontrado nesta campanha.");
  if (!boardSoundPlayers.has(id)) {
    const player = new Audio(boardMediaUrl(`/api/campaign_sounds/${id}/audio`));
    const updateButton = () => {
      const button = $(`boardSoundPlay${id}`);
      if (button) button.textContent = player.paused ? "Reproduzir" : "Pausar";
    };
    player.addEventListener("play", updateButton);
    player.addEventListener("pause", updateButton);
    player.addEventListener("ended", updateButton);
    player.addEventListener("error", () => {
      const status = $("boardSoundStatus");
      const message = "Não foi possível carregar o áudio. Verifique o arquivo e o formato.";
      if (status) status.textContent = message;
      console.error(message, player.error);
    });
    boardSoundPlayers.set(id, player);
  }
  return boardSoundPlayers.get(id);
}

async function toggleBoardSound(id) {
  try {
    const player = getBoardSoundPlayer(id);
    if (player.paused) await player.play();
    else player.pause();
  } catch (error) {
    alert(`Não foi possível reproduzir o áudio: ${error.message}`);
  }
}

function setBoardSoundLoop(id, enabled) {
  getBoardSoundPlayer(id).loop = enabled;
}

function setBoardSoundVolume(id, value) {
  getBoardSoundPlayer(id).volume = Math.max(0, Math.min(1, Number(value)));
}

function toggleBoardOverviewSound() {
  state.boardOverviewSoundOpen = !state.boardOverviewSoundOpen;
  renderCampaignBoard();
}

async function addCampaignSound() {
  const file = $("boardSoundFile").files[0];
  if (!file) {
    alert("Selecione um áudio MP3, WAV, OGG ou M4A.");
    return;
  }
  const title = file.name.trim();
  const extension = title.split(".").pop().toLowerCase();
  const mime = { mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4" }[extension];
  if (!mime || !title || Array.from(title).length > 200) {
    alert("Selecione um áudio MP3, WAV, OGG ou M4A com nome de até 200 caracteres.");
    return;
  }
  if (!file.size || file.size > 4 * 1024 * 1024 * 1024) {
    alert("O áudio deve ter até 4 GB e não pode estar vazio.");
    return;
  }
  try {
    const params = new URLSearchParams({ campaign_id: String(state.activeCampaignId), title });
    await api(`/api/campaign_sounds/audio?${params}`, "POST", file, mime);
    await loadAllData();
  } catch (error) {
    alert(`Não foi possível adicionar o áudio: ${error.message}`);
  }
}

async function deleteCampaignSound(id) {
  if (!confirm("Excluir este áudio da campanha?")) return;
  try {
    await api(`/api/campaign_sounds/${id}`, "DELETE");
    const player = boardSoundPlayers.get(id);
    if (player) {
      player.pause();
      player.removeAttribute("src");
      player.load();
      boardSoundPlayers.delete(id);
    }
    await loadAllData();
  } catch (error) {
    alert(`Não foi possível excluir o áudio: ${error.message}`);
  }
}

function renderBoardMediaPanel(sceneId, kind, sceneMedia) {
  const isVideo = kind === "video";
  const mediaItems = sceneMedia.filter((media) => media.kind === kind);
  const inputId = isVideo ? "boardVideoFile" : "boardImageFile";
  const statusId = isVideo ? "boardVideoPresentationStatus" : "boardImagePresentationStatus";
  return `
    <section class="board-floating-card board-toolbar-popover" data-board-toolbar-panel="${kind}" ${state.boardToolbarTab !== kind ? "hidden" : ""}>
      <section class="board-tool-section">
        <h3>${isVideo ? "Vídeos" : "Imagens"}</h3>
        <label for="${inputId}">${isVideo ? "Escolher vídeo MP4 ou WebM" : "Escolher imagem PNG, JPEG ou WebP"}</label>
        <input id="${inputId}" type="file" accept="${isVideo ? "video/mp4,video/webm" : "image/png,image/jpeg,image/webp"}" />
        <p class="board-muted">O nome do arquivo será usado como título.</p>
        <button class="board-wide-button" onclick="addSceneMedia(${sceneId}, '${kind}')">${isVideo ? "+ Salvar vídeo" : "+ Salvar imagem"}</button>
        ${mediaItems.map((media) => `
          <div class="board-media-row">
            <span>${esc(media.title)} · ${isVideo ? "Vídeo" : "Imagem"}</span>
            <button type="button" onclick="presentSceneMedia(${media.id})">Exibir</button>
            <button type="button" onclick="downloadSceneMedia(${media.id})" aria-label="Baixar ${esc(media.title)}" title="Baixar mídia">↓</button>
            <button type="button" class="danger" onclick="deleteSceneMedia(${media.id})" aria-label="Excluir ${esc(media.title)}">×</button>
          </div>
        `).join("")}
        ${mediaItems.length ? "" : `<p class="board-muted">Nenhum ${isVideo ? "vídeo" : "arquivo de imagem"} nesta cena.</p>`}
        ${isVideo ? `<div id="boardVideoControls">${renderBoardVideoControls()}</div>` : ""}
        <span id="${statusId}" class="board-presentation-status" role="status">${esc(state.boardPresentationStatus)}</span>
        <button class="board-wide-button" onclick="stopBoardPresentation()">Voltar ao mapa</button>
      </section>
    </section>`;
}

function renderBoardDieOptions(selected) {
  return [4, 6, 8, 10, 12, 20]
    .map((sides) => `<option value="${sides}" ${sides === selected ? "selected" : ""}>d${sides}</option>`)
    .join("");
}

function renderBoardToken(token) {
  const entity = token.entity_type === "agent"
    ? state.agents.find((agent) => agent.id === token.entity_id)
    : state.npcs.find((npc) => npc.id === token.entity_id);
  if (!entity) return "";
  const image =
    state.boardSceneAssets[token.scene_id]?.token_images?.[token.id] ||
    entity.portrait_data ||
    "";
  const initials = String(entity.name || "?")
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] || "")
    .join("")
    .toUpperCase();
  const selected = state.boardSelection?.type === "token" &&
    state.boardSelection.id === token.id;
  const locked = Number(token.locked) === 1;
  const imagePos = token.image_position || "center";
  return `
    <button
      class="board-token ${selected ? "selected" : ""} ${locked ? "is-locked" : ""}"
      style="left:${token.x}%;top:${token.y}%;"
      data-board-kind="token"
      data-board-id="${token.id}"
      onpointerdown="startBoardElementDrag(event, 'token', ${token.id})"
      onclick="selectBoardToken(event, ${token.id})"
      oncontextmenu="openBoardContextMenu(event, 'token', ${token.id})"
      title="${esc(entity.name)}${locked ? " · posição travada" : ""}"
    >
      ${image
        ? `<img src="${esc(image)}" alt="" draggable="false" style="object-position: ${esc(imagePos)};" />`
        : `<span>${esc(initials)}</span>`}
      ${locked ? `<span class="board-lock-badge" aria-hidden="true">🔒</span>` : ""}
      <small>${esc(entity.name)}</small>
    </button>
  `;
}

function renderBoardMarker(marker) {
  const details = getBoardMarkerDetails(marker);
  if (!details) return "";
  const selected = state.boardSelection?.type === "marker" &&
    state.boardSelection.id === marker.id;
  const locked = Number(marker.locked) === 1;
  return `
    <button
      class="board-marker ${selected ? "selected" : ""} ${locked ? "is-locked" : ""} marker-${marker.target_type}"
      style="left:${marker.x}%;top:${marker.y}%;"
      data-board-kind="marker"
      data-board-id="${marker.id}"
      onpointerdown="startBoardElementDrag(event, 'marker', ${marker.id})"
      onclick="selectBoardMarker(event, ${marker.id})"
      oncontextmenu="openBoardContextMenu(event, 'marker', ${marker.id})"
      title="${esc(marker.label || details.title)}${locked ? " · posição travada" : ""}"
      aria-label="${esc(marker.label || details.title)}"
    >
      <span>${marker.target_type === "scene" ? "↗" : marker.target_type === "poi" ? "⌖" : "✦"}</span>
      ${locked ? `<span class="board-lock-badge" aria-hidden="true">🔒</span>` : ""}
      <small>${esc(marker.label || details.title)}</small>
    </button>
  `;
}

function getBoardMarkerDetails(marker) {
  if (marker.target_type === "scene") {
    const scene = state.scenes.find((candidate) => candidate.id === marker.target_id);
    return scene ? { title: scene.title, description: "Cena relacionada" } : null;
  }
  if (marker.target_type === "poi") {
    const poi = state.pois.find((candidate) => candidate.id === marker.target_id);
    return poi ? { title: poi.title, description: poi.info || "Ponto de interesse" } : null;
  }
  const item = state.items.find((candidate) => candidate.id === marker.target_id);
  return item ? { title: item.name, description: item.description || "Pista ou item" } : null;
}

function renderBoardContextMenu() {
  if (boardIsPlayerView()) return "";
  const context = state.boardContextMenu;
  if (!context) return "";
  const table = context.kind === "token" ? "board_tokens" : "board_markers";
  const record = state[table].find((entry) => entry.id === context.id);
  if (!record) return "";
  const label = context.kind === "token" ? "token" : "marcador";
  const isHidden = Number(record.is_hidden) === 1;
  return `
    <button class="board-context-dismiss" type="button" aria-label="Fechar menu" onclick="closeBoardContextMenu()"></button>
    <div class="board-context-menu" role="menu" style="left:${context.x}px;top:${context.y}px" onclick="event.stopPropagation()">
      <button type="button" role="menuitem" onclick="toggleBoardElementLock('${context.kind}', ${context.id})">
        ${Number(record.locked) === 1 ? "Destravar posição" : "Travar posição"}
      </button>
      <button type="button" role="menuitem" onclick="toggleBoardElementHide('${context.kind}', ${context.id})">
        ${isHidden ? "Exibir no mapa" : "Ocultar no mapa"}
      </button>
      ${context.kind === "token" ? `
        <button type="button" role="menuitem" onclick="setTokenImagePosition(${context.id}, 'center')">Enquadrar: Centro</button>
        <button type="button" role="menuitem" onclick="setTokenImagePosition(${context.id}, 'top')">Enquadrar: Topo</button>
        <button type="button" role="menuitem" onclick="setTokenImagePosition(${context.id}, 'bottom')">Enquadrar: Base</button>
        <button type="button" role="menuitem" onclick="setTokenImagePosition(${context.id}, 'left')">Enquadrar: Esquerda</button>
        <button type="button" role="menuitem" onclick="setTokenImagePosition(${context.id}, 'right')">Enquadrar: Direita</button>
      ` : ""}
      <button type="button" class="danger" role="menuitem" onclick="deleteBoardRecord('${table}', ${context.id})">
        Remover ${label}
      </button>
    </div>
  `;
}

function openBoardContextMenu(event, kind, id) {
  if (state.boardGameMode || boardIsPlayerView()) {
    event.preventDefault();
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  state.boardSelection = { type: kind, id };
  state.boardContextMenu = {
    kind,
    id,
    x: Math.max(8, Math.min(event.clientX, window.innerWidth - 200)),
    y: Math.max(8, Math.min(event.clientY, window.innerHeight - 92))
  };
  renderBoardWorkspace();
}

function closeBoardContextMenu() {
  if (!state.boardContextMenu) return;
  state.boardContextMenu = null;
  renderBoardWorkspace();
}

async function toggleBoardElementLock(kind, id) {
  if (boardIsPlayerView()) return;
  const table = kind === "token" ? "board_tokens" : "board_markers";
  const record = state[table].find((entry) => entry.id === id);
  if (!record) return;
  const locked = Number(record.locked) === 1 ? 0 : 1;
  await api(`/api/${table}/${id}`, "PUT", { locked });
  record.locked = locked;
  state.boardContextMenu = null;
  renderBoardWorkspace();
}

function selectBoardToken(event, tokenId) {
  if (state.boardGameMode) return;
  if (Date.now() - boardLastDragAt < 300) return;
  event.stopPropagation();
  state.boardSelection = { type: "token", id: tokenId };
  renderBoardWorkspace();
}

function selectBoardMarker(event, markerId) {
  if (state.boardGameMode) return;
  if (Date.now() - boardLastDragAt < 300) return;
  event.stopPropagation();
  state.boardSelection = { type: "marker", id: markerId };
  renderBoardWorkspace();
}

function startBoardElementDrag(event, kind, id) {
  if (state.boardGameMode || event.button !== 0) return;
  if (kind === "marker" && boardIsPlayerView()) return;
  const table = kind === "token" ? "board_tokens" : "board_markers";
  const record = state[table].find((entry) => entry.id === id);
  if (!record || Number(record.locked) === 1) return;
  if (kind === "token" && !boardCanEditToken(record)) return;
  event.preventDefault();
  event.stopPropagation();
  const node = event.currentTarget;
  const stage = $("boardMapStage");
  boardDragState = { kind, id, node, stage, moved: false };
  document.addEventListener("pointermove", moveBoardElement);
  document.addEventListener("pointerup", stopBoardElement, { once: true });
}

function startBoardMapPan(event) {
  if (
    event.button !== 0 ||
    event.target.closest(".board-map-controls, button, input, label, select")
  ) {
    return;
  }
  const scroll = event.currentTarget;
  boardPanState = {
    scroll,
    startX: event.clientX,
    startY: event.clientY,
    scrollLeft: scroll.scrollLeft,
    scrollTop: scroll.scrollTop
  };
  scroll.classList.add("panning");
  document.addEventListener("pointermove", moveBoardMapPan);
  document.addEventListener("pointerup", stopBoardMapPan, { once: true });
  event.preventDefault();
}

function moveBoardMapPan(event) {
  if (!boardPanState) return;
  boardPanState.scroll.scrollLeft =
    boardPanState.scrollLeft - (event.clientX - boardPanState.startX);
  boardPanState.scroll.scrollTop =
    boardPanState.scrollTop - (event.clientY - boardPanState.startY);
}

function stopBoardMapPan() {
  document.removeEventListener("pointermove", moveBoardMapPan);
  boardPanState?.scroll.classList.remove("panning");
  boardPanState = null;
}

function moveBoardElement(event) {
  if (!boardDragState) return;
  const drag = boardDragState;
  if (drag.kind === "scene") {
    const stageRect = drag.stage.getBoundingClientRect();
    const x = Math.max(0, Math.round(event.clientX - stageRect.left - drag.offsetX));
    const y = Math.max(0, Math.round(event.clientY - stageRect.top - drag.offsetY));
    drag.node.style.left = `${x}px`;
    drag.node.style.top = `${y}px`;
    drag.nextX = x;
    drag.nextY = y;
    if (Math.abs(event.movementX) + Math.abs(event.movementY) > 1) drag.moved = true;
    return;
  }
  const rect = drag.stage.getBoundingClientRect();
  const stageWidth = drag.stage.clientWidth;
  const stageHeight = drag.stage.clientHeight;
  const scene = state.scenes.find((entry) => entry.id === state.boardSceneId);
  let pixelX = Math.max(
    0,
    Math.min(stageWidth, event.clientX - rect.left - drag.stage.clientLeft)
  );
  let pixelY = Math.max(
    0,
    Math.min(stageHeight, event.clientY - rect.top - drag.stage.clientTop)
  );
  if (scene?.snap_to_grid && Number(scene.grid_size) > 0) {
    const gridSize = getBoardGridStep(scene);
    pixelX = Math.round(pixelX / gridSize) * gridSize;
    pixelY = Math.round(pixelY / gridSize) * gridSize;
  }
  const x = Math.max(0, Math.min(100, (pixelX / stageWidth) * 100));
  const y = Math.max(0, Math.min(100, (pixelY / stageHeight) * 100));
  drag.node.style.left = `${x}%`;
  drag.node.style.top = `${y}%`;
  drag.nextX = x;
  drag.nextY = y;
  if (Math.abs(event.movementX) + Math.abs(event.movementY) > 1) drag.moved = true;
}

async function stopBoardElement() {
  document.removeEventListener("pointermove", moveBoardElement);
  const drag = boardDragState;
  boardDragState = null;
  if (!drag || !drag.moved) return;
  boardLastDragAt = Date.now();
  if (drag.kind === "scene") {
    const scene = state.scenes.find((entry) => entry.id === drag.id);
    if (!scene) return;
    const previousX = scene.flow_x;
    const previousY = scene.flow_y;
    scene.flow_x = drag.nextX;
    scene.flow_y = drag.nextY;
    try {
      await api(`/api/scenes/${drag.id}`, "PUT", {
        flow_x: drag.nextX,
        flow_y: drag.nextY
      });
    } catch (error) {
      scene.flow_x = previousX;
      scene.flow_y = previousY;
      if (state.viewMode === "board") renderBoardWorkspace();
      throw error;
    }
    if (state.viewMode === "board") renderBoardWorkspace();
    return;
  }
  const table = drag.kind === "token" ? "board_tokens" : "board_markers";
  const record = state[table].find((entry) => entry.id === drag.id);
  if (!record) return;
  try {
    await api(`/api/${table}/${drag.id}`, "PUT", {
      x: drag.nextX,
      y: drag.nextY
    });
    record.x = drag.nextX;
    record.y = drag.nextY;
    if (drag.kind === "token") {
      boardTokenPersistedPositions.set(drag.id, {
        x: drag.nextX,
        y: drag.nextY
      });
    }
  } catch (error) {
    if (state.viewMode === "board") renderBoardWorkspace();
    throw error;
  }
}

async function addBoardToken(sceneId) {
  const value = $("boardEntitySelect").value;
  if (!value) {
    alert("Selecione uma ficha para colocar no mapa.");
    return;
  }
  const [entityType, rawId] = value.split(":");
  const response = await api("/api/board_tokens", "POST", {
    scene_id: sceneId,
    entity_type: entityType,
    entity_id: Number(rawId),
    x: 50,
    y: 50
  });
  state.board_tokens.push({
    id: response.id,
    scene_id: sceneId,
    entity_type: entityType,
    entity_id: Number(rawId),
    x: 50,
    y: 50,
    locked: 0,
    has_custom_image: 0
  });
  state.boardSelection = { type: "token", id: response.id };
  if (state.viewMode === "board") renderBoardWorkspace();
}

async function addBoardMarker(sceneId) {
  const value = $("boardMarkerSelect").value;
  if (!value) {
    alert("Selecione uma cena, ponto de interesse ou pista.");
    return;
  }
  const [targetType, rawId] = value.split(":");
  const response = await api("/api/board_markers", "POST", {
    scene_id: sceneId,
    target_type: targetType,
    target_id: Number(rawId),
    x: 50,
    y: 50
  });
  state.board_markers.push({
    id: response.id,
    scene_id: sceneId,
    target_type: targetType,
    target_id: Number(rawId),
    x: 50,
    y: 50,
    locked: 0,
    label: ""
  });
  state.boardSelection = { type: "marker", id: response.id };
  if (state.viewMode === "board") renderBoardWorkspace();
}

async function deleteBoardRecord(table, id) {
  await api(`/api/${table}/${id}`, "DELETE");
  state[table] = state[table].filter((record) => record.id !== id);
  state.boardSelection = null;
  state.boardContextMenu = null;
  if (state.viewMode === "board") renderBoardWorkspace();
}

function sendBoardPresentation(action, extra = {}, { optionalReceiver = false } = {}) {
  if (!boardSyncChannel) {
    const message = "A sincronização com o modo jogo não está disponível neste navegador.";
    setBoardPresentationStatus(message);
    if (!optionalReceiver) alert(message);
    return;
  }
  if (action === "scene") {
    for (const [id, request] of boardPresentationRequests) {
      if (request.action === "scene" && request.optionalReceiver) {
        window.clearTimeout(request.timeout);
        boardPresentationRequests.delete(id);
      }
    }
  }
  const requestId = `${Date.now()}-${Math.random()}`;
  setBoardPresentationStatus("Enviando para o modo jogo…");
  const timeout = window.setTimeout(() => {
    boardPresentationRequests.delete(requestId);
    if (action === "video-control") {
      state.boardVideoPlayback = null;
      refreshBoardVideoControls();
    }
    setBoardPresentationStatus(optionalReceiver
      ? "Cena alterada; nenhuma janela de jogo respondeu."
      : "Nenhuma janela de jogo respondeu.");
    if (!optionalReceiver) {
      alert("Nenhuma janela de jogo desta campanha respondeu. Abra o modo jogo e tente novamente.");
    }
  }, 4000);
  boardPresentationRequests.set(requestId, { timeout, action, optionalReceiver });
  boardSyncChannel.postMessage({
    type: "presentation",
    campaignId: state.activeCampaignId,
    requestId,
    action,
    ...extra
  });
}

function setBoardPresentationStatus(message) {
  state.boardPresentationStatus = message;
  const status = $("boardPresentationStatus");
  if (status) status.textContent = message;
  for (const id of ["boardVideoPresentationStatus", "boardImagePresentationStatus"]) {
    const mediaStatus = $(id);
    if (mediaStatus) mediaStatus.textContent = message;
  }
}

function acknowledgeBoardPresentation(message) {
  const request = boardPresentationRequests.get(message.requestId);
  if (!request) return;
  window.clearTimeout(request.timeout);
  boardPresentationRequests.delete(message.requestId);
  if (message.error) {
    if (message.errorCode === "autoplay-blocked") {
      setBoardPresentationStatus(message.error);
      return;
    }
    setBoardPresentationStatus("Falha na transmissão.");
    alert(`Não foi possível apresentar no modo jogo: ${message.error}`);
    return;
  }
  if (request.action === "video-control" && state.boardVideoPlayback?.needsUserGesture) return;
  const labels = {
    scene: "Cena exibida no modo jogo.",
    media: "Mídia exibida no modo jogo.",
    stop: "Modo jogo voltou ao mapa.",
    "video-control": "Controle do vídeo atualizado."
  };
  setBoardPresentationStatus(labels[request.action]);
}

async function addSceneMedia(sceneId, kind) {
  if (kind !== "video" && kind !== "image") {
    alert("Tipo de mídia inválido.");
    return;
  }
  const file = $(kind === "video" ? "boardVideoFile" : "boardImageFile").files[0];
  if (!file) {
    alert("Selecione uma imagem ou vídeo.");
    return;
  }
  const title = file.name.trim();
  if (!title || Array.from(title).length > 200) {
    alert("O nome do arquivo deve ter de 1 a 200 caracteres. Renomeie o arquivo e tente novamente.");
    return;
  }
  const isImage = ["image/png", "image/jpeg", "image/webp"].includes(file.type);
  const isVideo = ["video/mp4", "video/webm"].includes(file.type);
  if (!isImage && !isVideo) {
    alert("Selecione uma imagem PNG, JPEG ou WebP, ou um vídeo MP4 ou WebM.");
    return;
  }
  if ((kind === "video" && !isVideo) || (kind === "image" && !isImage)) {
    alert(kind === "video"
      ? "Selecione um vídeo MP4 ou WebM."
      : "Selecione uma imagem PNG, JPEG ou WebP.");
    return;
  }
  const maxSizeMb = isImage ? 4 : 4096;
  const maxBytes = maxSizeMb * 1024 * 1024;
  if (file.size > maxBytes || !file.size) {
    alert(`O arquivo deve ter no máximo ${maxSizeMb} MB e não pode estar vazio.`);
    return;
  }
  try {
    if (isVideo) {
      const params = new URLSearchParams({ scene_id: String(sceneId), title });
      await api(`/api/scene_media/video?${params}`, "POST", file, file.type);
    } else {
      const dataUrl = await readBoardImage(file);
      await api("/api/scene_media", "POST", {
        scene_id: sceneId, title, kind: "image", data_url: dataUrl
      });
    }
    await loadAllData();
  } catch (error) {
    alert(`Não foi possível adicionar a mídia: ${error.message}`);
  }
}

async function deleteSceneMedia(mediaId) {
  if (!confirm("Excluir esta mídia da cena?")) return;
  try {
    await api(`/api/scene_media/${mediaId}`, "DELETE");
    await loadAllData();
  } catch (error) {
    alert(`Não foi possível excluir a mídia: ${error.message}`);
  }
}

async function downloadSceneMedia(mediaId) {
  try {
    const media = await api(`/api/scene_media/${mediaId}`);
    const mime = media.video_mime || /^data:([^;,]+);base64,/.exec(media.data_url)?.[1];
    const extensions = {
      "video/mp4": "mp4", "video/webm": "webm",
      "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"
    };
    const extension = extensions[mime];
    const source = media.video_url ? boardMediaUrl(media.video_url) : media.data_url;
    if (!extension || !source) throw new Error("Formato de mídia inválido.");
    const name = media.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/g, "") || "midia";
    const link = document.createElement("a");
    link.href = source;
    const hasExtension = mime === "image/jpeg"
      ? /\.jpe?g$/i.test(name)
      : name.toLowerCase().endsWith(`.${extension}`);
    link.download = hasExtension ? name : `${name}.${extension}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } catch (error) {
    alert(`Não foi possível baixar a mídia: ${error.message}`);
  }
}

function presentSceneMedia(mediaId) {
  sendBoardPresentation("media", { mediaId });
}

function stopBoardPresentation() {
  sendBoardPresentation("stop");
}

function requestBoardVideoState() {
  boardSyncChannel?.postMessage({
    type: "presentation-video-query", campaignId: state.activeCampaignId
  });
}

function renderBoardVideoControls() {
  const video = state.boardVideoPlayback;
  if (!video || video.campaignId !== state.activeCampaignId) {
    return `<p class="board-muted">Nenhum vídeo ativo no modo jogo.</p>`;
  }
  const title = state.scene_media.find((media) => media.id === video.mediaId)?.title || "Vídeo";
  const volume = Math.round(video.volume * 100);
  return `
    <div class="board-video-controls">
      <strong>Reprodução · ${esc(title)}</strong>
      ${video.needsUserGesture ? `<p class="board-video-notice" role="status">${video.playbackBlocked ? "O navegador bloqueou a reprodução. Clique em “Reproduzir vídeo” na janela de jogo." : "O navegador bloqueou o som. Clique em “Ativar som” na janela de jogo."}</p>` : ""}
      <div class="board-video-buttons">
        <button type="button" onclick="controlBoardVideo('${video.paused ? "play" : "pause"}')">${video.paused ? "Reproduzir" : "Pausar"}</button>
        <button type="button" aria-pressed="${video.loop}" onclick="controlBoardVideo('loop', ${!video.loop})">Loop ${video.loop ? "ativado" : "desativado"}</button>
      </div>
      <label for="boardVideoVolume">Volume · <span id="boardVideoVolumeLabel">${volume}%</span></label>
      <input id="boardVideoVolume" type="range" min="0" max="100" step="1" value="${volume}"
        oninput="$('boardVideoVolumeLabel').textContent = this.value + '%'"
        onchange="controlBoardVideo('volume', Number(this.value) / 100)" />
    </div>`;
}

function refreshBoardVideoControls() {
  const controls = $("boardVideoControls");
  if (controls) controls.innerHTML = renderBoardVideoControls();
}

function updateBoardVideoPlayback(message) {
  if (message.campaignId !== state.activeCampaignId) return;
  const wasBlocked = state.boardVideoPlayback?.needsUserGesture;
  state.boardVideoPlayback = message.video ? { ...message.video, campaignId: message.campaignId } : null;
  refreshBoardVideoControls();
  if (message.video?.needsUserGesture) {
    setBoardPresentationStatus(message.video.playbackBlocked
      ? "O navegador bloqueou a reprodução. Clique em “Reproduzir vídeo” na janela de jogo."
      : "O navegador bloqueou o som. Clique em “Ativar som” na janela de jogo.");
  } else if (wasBlocked && message.video) {
    setBoardPresentationStatus("Reprodução liberada na janela de jogo.");
  }
}

function controlBoardVideo(command, value = null) {
  const video = state.boardVideoPlayback;
  if (!video || video.campaignId !== state.activeCampaignId) return;
  sendBoardPresentation("video-control", { mediaId: video.mediaId, command, value });
}

function publishBoardVideoState() {
  boardSyncChannel?.postMessage({
    type: "presentation-video-state",
    campaignId: state.activeCampaignId,
    video: boardActiveVideo ? {
      mediaId: boardActiveVideoId,
      paused: boardActiveVideo.paused,
      loop: boardActiveVideo.loop,
      volume: boardActiveVideo.volume,
      needsUserGesture: boardVideoNeedsGesture,
      playbackBlocked: boardVideoPlaybackBlocked
    } : null
  });
}

function clearBoardPresentation() {
  boardActiveVideo = null;
  boardActiveVideoId = null;
  boardVideoNeedsGesture = false;
  boardVideoPlaybackBlocked = false;
  document.getElementById("boardPresentation")?.remove();
  publishBoardVideoState();
}

function showBoardVideoUnlock(video, playbackBlocked = false) {
  if (boardActiveVideo !== video) return;
  const overlay = document.getElementById("boardPresentation");
  if (!overlay) return;
  boardVideoNeedsGesture = true;
  boardVideoPlaybackBlocked = playbackBlocked;
  publishBoardVideoState();
  const existing = overlay.querySelector(".board-video-unlock");
  if (existing) {
    existing.textContent = playbackBlocked ? "Reproduzir vídeo" : "Ativar som";
    return;
  }
  const play = document.createElement("button");
  play.type = "button";
  play.className = "board-video-unlock";
  play.textContent = playbackBlocked ? "Reproduzir vídeo" : "Ativar som";
  play.onclick = async () => {
    video.muted = false;
    try {
      await video.play();
      if (boardActiveVideo !== video) return;
      boardVideoNeedsGesture = false;
      boardVideoPlaybackBlocked = false;
      play.remove();
      publishBoardVideoState();
    } catch (error) {
      video.muted = true;
      publishBoardVideoState();
      play.textContent = error.name === "NotAllowedError"
        ? "O navegador ainda bloqueia o som. Clique para tentar novamente."
        : `Não foi possível ativar o som: ${error.message}`;
    }
  };
  overlay.appendChild(play);
}

async function playBoardVideo(video) {
  try {
    await video.play();
  } catch (error) {
    if (error.name !== "NotAllowedError" || boardActiveVideo !== video) throw error;
    video.muted = true;
    try {
      await video.play();
    } catch (mutedError) {
      if (mutedError.name === "NotAllowedError") showBoardVideoUnlock(video, true);
      throw mutedError;
    }
    showBoardVideoUnlock(video);
  }
}

async function handleBoardPresentation(message) {
  if (message.campaignId !== state.activeCampaignId) return;
  const acknowledge = (error = "", errorCode = "") => boardSyncChannel?.postMessage({
    type: "presentation-ack", requestId: message.requestId, error, errorCode
  });
  if (message.action === "video-control") {
    if (!boardActiveVideo || boardActiveVideoId !== message.mediaId) {
      acknowledge("Este vídeo não está mais ativo no modo jogo.");
      return;
    }
    const video = boardActiveVideo;
    try {
      if (message.command === "play") await playBoardVideo(video);
      else if (message.command === "pause") boardActiveVideo.pause();
      else if (message.command === "loop" && typeof message.value === "boolean") {
        boardActiveVideo.loop = message.value;
      } else if (message.command === "volume" && typeof message.value === "number" &&
                 Number.isFinite(message.value) && message.value >= 0 && message.value <= 1) {
        boardActiveVideo.volume = message.value;
      } else {
        throw new Error("Comando de vídeo inválido.");
      }
      publishBoardVideoState();
      acknowledge();
    } catch (error) {
      if (message.command === "play" && error.name === "NotAllowedError" &&
          boardActiveVideo === video) {
        showBoardVideoUnlock(video, true);
        acknowledge("O navegador bloqueou a reprodução. Clique em “Reproduzir vídeo” na janela de jogo.", "autoplay-blocked");
      } else {
        acknowledge(error.message || "Não foi possível controlar o vídeo.");
      }
    }
    return;
  }
  const sequence = ++boardPresentationSequence;
  if (message.action === "scene") {
    const scene = state.scenes.find((entry) =>
      entry.id === message.sceneId && entry.campaign_id === message.campaignId
    );
    if (!scene) {
      acknowledge("A cena escolhida não foi encontrada na janela de jogo. Atualize as duas janelas.");
      return;
    }
    clearBoardPresentation();
    const url = new URL(window.location.href);
    url.searchParams.set("board_game_scene", String(scene.id));
    window.history.replaceState(null, "", url.toString());
    state.boardSceneId = scene.id;
    state.activeSceneId = scene.id;
    state.boardSelection = null;
    state.boardZoom = 1;
    renderAll();
    acknowledge();
    return;
  }
  if (message.action === "stop") {
    clearBoardPresentation();
    acknowledge();
    return;
  }
  if (message.action !== "media") return;
  try {
    const media = await api(`/api/scene_media/${message.mediaId}`);
    if (sequence !== boardPresentationSequence) {
      acknowledge("A apresentação foi substituída por outra ação.");
      return;
    }
    if (!state.scenes.some((scene) =>
      scene.id === media.scene_id && scene.campaign_id === message.campaignId
    )) throw new Error("A mídia não pertence à campanha apresentada.");
    clearBoardPresentation();
    const overlay = document.createElement("div");
    overlay.id = "boardPresentation";
    overlay.className = "board-presentation";
    const element = document.createElement(media.kind === "video" ? "video" : "img");
    element.src = media.video_url ? boardMediaUrl(media.video_url) : media.data_url;
    if (media.kind === "video") {
      boardActiveVideo = element;
      boardActiveVideoId = media.id;
      element.playsInline = true;
      for (const event of ["play", "pause", "volumechange"]) {
        element.addEventListener(event, () => {
          if (boardActiveVideo === element) {
            if (event === "play" && !element.muted) {
              boardVideoNeedsGesture = false;
              boardVideoPlaybackBlocked = false;
              overlay.querySelector(".board-video-unlock")?.remove();
            }
            publishBoardVideoState();
          }
        });
      }
      element.addEventListener("ended", () => {
        if (boardActiveVideo === element && !element.loop) clearBoardPresentation();
      });
      element.addEventListener("error", () => {
        if (boardActiveVideo === element) {
          boardActiveVideo = null;
          boardActiveVideoId = null;
          boardVideoNeedsGesture = false;
          boardVideoPlaybackBlocked = false;
          publishBoardVideoState();
        }
        overlay.textContent = "Não foi possível reproduzir este vídeo.";
      }, { once: true });
    } else {
      element.alt = media.title;
    }
    overlay.appendChild(element);
    document.body.appendChild(overlay);
    if (boardActiveVideo === element) publishBoardVideoState();
    acknowledge();
    if (media.kind === "video") {
      try {
        await playBoardVideo(element);
      } catch (error) {
        if (error.name === "AbortError" || boardActiveVideo !== element) return;
        if (error.name !== "NotAllowedError") {
          boardActiveVideo = null;
          boardActiveVideoId = null;
          boardVideoNeedsGesture = false;
          boardVideoPlaybackBlocked = false;
          publishBoardVideoState();
          overlay.textContent = `Não foi possível reproduzir o vídeo: ${error.message}`;
        }
      }
    }
  } catch (error) {
    acknowledge(error.message);
    alert(`Não foi possível apresentar a mídia: ${error.message}`);
  }
}

async function updateBoardSettings(sceneId, field, value) {
  const scene = state.scenes.find((entry) => entry.id === sceneId);
  if (!scene) return;
  const nextValue = field === "grid_size" ? Number(value) : Number(value);
  await api(`/api/scenes/${sceneId}`, "PUT", { [field]: nextValue });
  scene[field] = nextValue;
  if (state.viewMode === "board") renderBoardWorkspace();
}

async function setBoardGridToTokenSize(sceneId) {
  const scene = state.scenes.find((entry) => entry.id === sceneId);
  if (!scene || state.boardGameMode) return;
  const scale = Number(boardMapGridScale) > 0 ? Number(boardMapGridScale) : 1;
  const gridSize = Math.max(
    8,
    Math.min(256, Math.round(boardTokenBaseSize / scale))
  );
  await api(`/api/scenes/${sceneId}`, "PUT", {
    grid_size: gridSize,
    grid_enabled: 1
  });
  scene.grid_size = gridSize;
  scene.grid_enabled = 1;
  if (state.viewMode === "board") renderBoardWorkspace();
}

async function uploadBoardMap(event, sceneId) {
  const file = event.target.files?.[0];
  if (!file) return;
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    alert("Escolha um mapa no formato PNG, JPEG ou WebP.");
    event.target.value = "";
    return;
  }
  if (file.size > 4 * 1024 * 1024) {
    alert("O mapa deve ter no máximo 4 MB.");
    event.target.value = "";
    return;
  }
  let dataUrl;
  try {
    dataUrl = await readBoardImage(file);
  } catch (error) {
    alert(error.message);
    return;
  }
  await api(`/api/scenes/${sceneId}`, "PUT", { map_image_data: dataUrl });
  const scene = state.scenes.find((entry) => entry.id === sceneId);
  if (scene) scene.has_map = 1;
  state.boardSceneAssets[sceneId] = {
    ...(state.boardSceneAssets[sceneId] || {}),
    loading: false,
    map_image_data: dataUrl
  };
  if (state.viewMode === "board") renderBoardWorkspace();
}

async function clearBoardMap(sceneId) {
  await api(`/api/scenes/${sceneId}`, "PUT", { map_image_data: "" });
  const scene = state.scenes.find((entry) => entry.id === sceneId);
  if (scene) scene.has_map = 0;
  state.boardSceneAssets[sceneId] = {
    ...(state.boardSceneAssets[sceneId] || {}),
    loading: false,
    map_image_data: ""
  };
  if (state.viewMode === "board") renderBoardWorkspace();
}

async function uploadBoardTokenImage(event, tokenId) {
  const file = event.target.files?.[0];
  if (!file) return;
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    alert("Escolha uma imagem no formato PNG, JPEG ou WebP.");
    event.target.value = "";
    return;
  }
  if (file.size > 4 * 1024 * 1024) {
    alert("A imagem do token deve ter no máximo 4 MB.");
    event.target.value = "";
    return;
  }
  let dataUrl;
  try {
    dataUrl = await readBoardImage(file);
  } catch (error) {
    alert(error.message);
    return;
  }
  await api(`/api/board_tokens/${tokenId}`, "PUT", { image_data: dataUrl });
  const token = state.board_tokens.find((entry) => entry.id === tokenId);
  if (token) {
    token.has_custom_image = 1;
    const assets = state.boardSceneAssets[token.scene_id] || { token_images: {} };
    assets.token_images = { ...(assets.token_images || {}), [tokenId]: dataUrl };
    state.boardSceneAssets[token.scene_id] = assets;
  }
  if (state.viewMode === "board") renderBoardWorkspace();
}

async function clearBoardTokenImage(tokenId) {
  await api(`/api/board_tokens/${tokenId}`, "PUT", { image_data: "" });
  const token = state.board_tokens.find((entry) => entry.id === tokenId);
  if (token) {
    token.has_custom_image = 0;
    const assets = state.boardSceneAssets[token.scene_id] || { token_images: {} };
    if (assets.token_images) delete assets.token_images[String(tokenId)];
    state.boardSceneAssets[token.scene_id] = assets;
  }
  if (state.viewMode === "board") renderBoardWorkspace();
}

function readBoardImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Não foi possível ler a imagem selecionada."));
    reader.readAsDataURL(file);
  });
}

function fitBoardMapImage() {
  const canvas = $("boardMapCanvas");
  const stage = $("boardMapStage");
  const image = $("boardMapImage");
  const scroll = document.querySelector(".board-map-scroll");
  if (!canvas || !stage || !scroll) return;
  const styles = window.getComputedStyle(scroll);
  const borderWidth =
    parseFloat(styles.borderLeftWidth) + parseFloat(styles.borderRightWidth);
  const borderHeight =
    parseFloat(styles.borderTopWidth) + parseFloat(styles.borderBottomWidth);
  const availableWidth = Math.max(
    280,
    scroll.offsetWidth - borderWidth -
      parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight)
  );
  const availableHeight = Math.max(
    240,
    scroll.offsetHeight - borderHeight -
      parseFloat(styles.paddingTop) - parseFloat(styles.paddingBottom)
  );
  let baseWidth = availableWidth;
  let baseHeight = availableHeight;
  if (!image || !image.naturalWidth || !image.naturalHeight) {
    baseHeight = Math.max(240, Math.min(availableHeight, availableWidth * 9 / 16));
  } else {
    const scale = Math.min(
      availableWidth / image.naturalWidth,
      availableHeight / image.naturalHeight
    );
    baseWidth = image.naturalWidth * scale;
    baseHeight = image.naturalHeight * scale;
  }
  boardMapGridScale = image?.naturalWidth ? baseWidth / image.naturalWidth : 1;
  const zoom = Math.max(0.5, Math.min(3, Number(state.boardZoom) || 1));
  state.boardZoom = zoom;
  const stageWidth = Math.round(baseWidth * zoom);
  const stageHeight = Math.round(baseHeight * zoom);
  const canvasWidth = Math.max(Math.round(availableWidth * 1.5), stageWidth);
  const canvasHeight = Math.max(Math.round(availableHeight * 1.5), stageHeight);
  const stageLeft = roundToDevicePixel((canvasWidth - stageWidth) / 2);
  const stageTop = roundToDevicePixel((canvasHeight - stageHeight) / 2);
  canvas.style.width = `${canvasWidth}px`;
  canvas.style.height = `${canvasHeight}px`;
  stage.style.width = `${stageWidth}px`;
  stage.style.height = `${stageHeight}px`;
  stage.style.left = `${stageLeft}px`;
  stage.style.top = `${stageTop}px`;
  const scene = state.scenes.find((entry) => entry.id === state.boardSceneId);
  const gridSize = getBoardGridStep(scene, zoom);
  canvas.style.setProperty("--board-grid-size", `${gridSize}px`);
  canvas.style.setProperty(
    "--board-grid-origin-x",
    `${stageLeft}px`
  );
  canvas.style.setProperty(
    "--board-grid-origin-y",
    `${stageTop}px`
  );
  stage.style.setProperty(
    "--board-grid-size",
    `${gridSize}px`
  );
  stage.style.setProperty("--board-token-size", `${boardTokenBaseSize * zoom}px`);
  stage.style.setProperty("--board-marker-size", `${32 * zoom}px`);
  stage.style.setProperty("--board-label-size", `${10 * zoom}px`);
  stage.style.setProperty("--board-marker-icon-size", `${15 * zoom}px`);
  const zoomLabel = $("boardZoomLabel");
  if (zoomLabel) zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
}

function centerBoardMapViewport() {
  const scroll = document.querySelector(".board-map-scroll");
  if (!scroll) return;
  scroll.scrollLeft = Math.max(
    0,
    roundToDevicePixel((scroll.scrollWidth - scroll.clientWidth) / 2)
  );
  scroll.scrollTop = Math.max(
    0,
    roundToDevicePixel((scroll.scrollHeight - scroll.clientHeight) / 2)
  );
}

function zoomBoardMap(change, clientX = null, clientY = null) {
  const stage = $("boardMapStage");
  const scroll = document.querySelector(".board-map-scroll");
  if (!stage || !scroll) return;
  const scrollRect = scroll.getBoundingClientRect();
  const stageRect = stage.getBoundingClientRect();
  const localX = clientX === null ? scroll.clientWidth / 2 : clientX - scrollRect.left;
  const localY = clientY === null ? scroll.clientHeight / 2 : clientY - scrollRect.top;
  const oldLeft = scroll.scrollLeft + stageRect.left - scrollRect.left;
  const oldTop = scroll.scrollTop + stageRect.top - scrollRect.top;
  const anchorX = (scroll.scrollLeft + localX - oldLeft) / stage.offsetWidth;
  const anchorY = (scroll.scrollTop + localY - oldTop) / stage.offsetHeight;

  state.boardZoom = Math.max(0.5, Math.min(3, state.boardZoom + change));
  fitBoardMapImage();
  requestAnimationFrame(() => {
    const newStageRect = stage.getBoundingClientRect();
    const newLeft = scroll.scrollLeft + newStageRect.left - scroll.getBoundingClientRect().left;
    const newTop = scroll.scrollTop + newStageRect.top - scroll.getBoundingClientRect().top;
    scroll.scrollLeft = roundToDevicePixel(
      newLeft + stage.offsetWidth * anchorX - localX
    );
    scroll.scrollTop = roundToDevicePixel(
      newTop + stage.offsetHeight * anchorY - localY
    );
  });
}

function handleBoardMapWheel(event) {
  event.preventDefault();
  zoomBoardMap(event.deltaY < 0 ? 0.1 : -0.1, event.clientX, event.clientY);
}

function resetBoardMapZoom() {
  state.boardZoom = 1;
  fitBoardMapImage();
  centerBoardMapViewport();
}

function toggleBoardGameMode() {
  if (!state.boardGameMode) {
    const gameUrl = new URL(window.location.href);
    gameUrl.searchParams.set("board_game_scene", String(state.boardSceneId));
    const gameWindow = window.open(
      gameUrl.toString(),
      `escudo-mestre-game-${state.boardSceneId}`,
      "popup=yes,width=1280,height=900,resizable=yes,scrollbars=no"
    );
    if (!gameWindow) {
      alert("Permita a abertura de janelas pop-up para iniciar o modo jogo.");
      return;
    }
    gameWindow.focus();
    return;
  }

  if (window.opener && !window.opener.closed) {
    window.close();
    if (window.closed) return;
  }

  const gameUrl = new URL(window.location.href);
  gameUrl.searchParams.delete("board_game_scene");
  window.history.replaceState(null, "", gameUrl.toString());
  state.boardGameMode = false;
  state.boardContextMenu = null;
  renderAll();
}

function toggleBoardToolbar() {
  state.boardToolbarCollapsed = !state.boardToolbarCollapsed;
  renderBoardWorkspace();
}

function setBoardToolbarTab(tab) {
  if (!["map", "tools", "video", "image", "sound", "grid", "dice"].includes(tab)) return;
  state.boardToolbarTab = state.boardToolbarTab === tab ? null : tab;
  const toolbar = document.querySelector(".board-map-toolbar");
  toolbar.querySelectorAll("[data-board-toolbar-tab]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.boardToolbarTab === state.boardToolbarTab));
  });
  toolbar.querySelectorAll("[data-board-toolbar-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.boardToolbarPanel !== state.boardToolbarTab;
  });
  if (state.boardToolbarTab === "video") requestBoardVideoState();
}

function moveSelectedBoardTokenByGrid(dx, dy) {
  if (state.boardGameMode) return;
  const selection = state.boardSelection;
  const token = selection?.type === "token"
    ? state.board_tokens.find((entry) => entry.id === selection.id)
    : null;
  if (!boardCanEditToken(token)) return;
  const stage = $("boardMapStage");
  const scene = state.scenes.find((entry) => entry.id === token?.scene_id);
  const gridSize = getBoardGridStep(scene);
  if (!token || !stage || !gridSize || gridSize <= 0) return;

  const previous = { x: token.x, y: token.y };
  if (!boardTokenPersistedPositions.has(token.id)) {
    boardTokenPersistedPositions.set(token.id, previous);
  }
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  const pixelX = token.x / 100 * width + dx * gridSize;
  const pixelY = token.y / 100 * height + dy * gridSize;
  const next = {
    x: Math.max(0, Math.min(100, pixelX / width * 100)),
    y: Math.max(0, Math.min(100, pixelY / height * 100))
  };
  token.x = next.x;
  token.y = next.y;
  const tokenElement = stage.querySelector(
    `[data-board-kind="token"][data-board-id="${token.id}"]`
  );
  if (tokenElement) {
    tokenElement.style.left = `${next.x}%`;
    tokenElement.style.top = `${next.y}%`;
  }

  const previousSave = boardTokenKeyboardQueues.get(token.id) || Promise.resolve();
  const save = previousSave
    .catch(() => {})
    .then(() => api(`/api/board_tokens/${token.id}`, "PUT", next));
  boardTokenKeyboardQueues.set(token.id, save);
  save.then(
    () => {
      boardTokenPersistedPositions.set(token.id, next);
      if (boardTokenKeyboardQueues.get(token.id) === save) {
        boardTokenKeyboardQueues.delete(token.id);
      }
    },
    (error) => {
      console.error("Falha ao salvar movimento do token pelas setas:", error);
      if (token.x === next.x && token.y === next.y) {
        const saved = boardTokenPersistedPositions.get(token.id) || previous;
        token.x = saved.x;
        token.y = saved.y;
        if (tokenElement?.isConnected) {
          tokenElement.style.left = `${saved.x}%`;
          tokenElement.style.top = `${saved.y}%`;
        }
      }
      if (boardTokenKeyboardQueues.get(token.id) === save) {
        boardTokenKeyboardQueues.delete(token.id);
      }
    }
  );
}

function handleBoardTokenArrowKeys(event) {
  if (
    state.boardGameMode ||
    state.viewMode !== "board" ||
    state.boardMode !== "map" ||
    state.boardSelection?.type !== "token" ||
    event.altKey || event.ctrlKey || event.metaKey ||
    event.target.matches("input, textarea, select, button, [contenteditable='true']")
  ) {
    return;
  }
  const direction = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0]
  }[event.key];
  if (!direction) return;
  event.preventDefault();
  moveSelectedBoardTokenByGrid(direction[0], direction[1]);
}

function openAgentFromBoard(agentId) {
  state.selectedSheetFilter = String(agentId);
  setMainView("sheets");
}

function openNpcFromBoard(npcId, sceneId) {
  state.activeSceneId = sceneId;
  state.sceneSectionFilter = "npcs";
  state.viewMode = "scene";
  renderAll();
  const npc = state.npcs.find((entry) => entry.id === npcId);
  if (npc) {
    requestAnimationFrame(() => {
      const card = document.getElementById(`npc-card-${npcId}`);
      if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }
}

function openBoardMarkerTarget(markerId) {
  const marker = state.board_markers.find((entry) => entry.id === markerId);
  if (!marker) return;
  if (marker.target_type === "scene") {
    openSceneBoard(marker.target_id);
    return;
  }
  const scene = state.scenes.find((entry) => entry.id === marker.scene_id);
  if (!scene) return;
  state.activeSceneId = scene.id;
  state.viewMode = "scene";
  state.sceneSectionFilter = "etapas";
  if (marker.target_type === "poi") {
    const poi = state.pois.find((entry) => entry.id === marker.target_id);
    if (poi?.step_id) {
      openPoiInScene(poi.step_id, poi.id);
      updateTopBreadcrumb();
      updateTopNavButtons();
      return;
    }
  } else {
    const item = state.items.find((entry) => entry.id === marker.target_id);
    const poi = state.pois.find((entry) => entry.id === item?.poi_id);
    if (poi?.step_id) {
      openPoiInScene(poi.step_id, poi.id);
      updateTopBreadcrumb();
      updateTopNavButtons();
      requestAnimationFrame(() => {
        const itemCard = document.querySelector(
          `[data-scene-item-id="${item.id}"]`
        );
        if (itemCard) itemCard.scrollIntoView({ behavior: "smooth", block: "center" });
      });
      return;
    }
  }
  renderAll();
  requestAnimationFrame(() => {
    const target = marker.target_type === "poi"
      ? document.getElementById(`scene-poi-${marker.target_id}`)
      : document.querySelector(`[data-scene-item-id="${marker.target_id}"]`);
    if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
  });
}

function renderBoardRollResult() {
  if (!state.boardRoll) return `<span class="board-roll-hint">O resultado aparecerá aqui.</span>`;
  const result = state.boardRoll;
  return `
    <div class="board-roll-total">${result.total}</div>
    <div class="board-roll-dice">
      ${result.rolls.map((die) => `<span class="board-roll-chip ${die.cancelled ? "cancelled" : ""}">${die.val}</span>`).join("")}
    </div>
    <strong class="board-roll-status">${esc(result.dtStatus || "Rolagem concluída")}</strong>
  `;
}

function executeBoardRoll() {
  const attrDie = Number($("boardAttrDie").value);
  const skillDie = Number($("boardSkillDie").value);
  const targetDt = Number($("boardTargetDt").value) || 0;
  state.boardRolling = true;
  state.boardRoll = null;
  renderBoardWorkspace();
  window.setTimeout(() => {
    const result = computeDualRollOutcome(
      attrDie,
      skillDie,
      0,
      0,
      targetDt,
      `Tabuleiro · d${attrDie} + d${skillDie}`
    );
    state.boardRolling = false;
    state.boardRoll = result;
    state.lastRoll = result;
    state.rollHistory.unshift(result);
    if (state.rollHistory.length > 15) state.rollHistory.pop();
    if (state.viewMode === "board") renderBoardWorkspace();
    renderDicePanel();
  }, 650);
}

window.addEventListener("pagehide", () => {
  if (state.boardGameMode && boardActiveVideo) {
    boardActiveVideo = null;
    boardActiveVideoId = null;
    boardVideoNeedsGesture = false;
    boardVideoPlaybackBlocked = false;
    publishBoardVideoState();
  }
});

window.addEventListener("resize", () => {
  if (state.viewMode === "board" && state.boardMode === "map") {
    fitBoardMapImage();
  }
});

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.boardContextMenu) {
    closeBoardContextMenu();
    return;
  }
  handleBoardTokenArrowKeys(event);
  if (
    event.key === "Escape" &&
    state.viewMode === "board" &&
    state.boardGameMode
  ) {
    toggleBoardGameMode();
  }
});

window.addEventListener("contextmenu", (event) => {
  if (state.boardGameMode) event.preventDefault();
});

function renderBoardPlayerDrawer(scene) {
  if (!boardIsPlayerView() && !state.boardGameMode) return "";
  const myAgents = getCampaignAgents().filter((a) => a.is_mine);
  const sceneTokens = state.board_tokens.filter((t) => t.scene_id === scene.id);
  const placedAgentIds = new Set(sceneTokens.filter(t => t.entity_type === 'agent').map(t => t.entity_id));

  return `
    <div class="board-player-token-panel">
      <div class="board-player-panel-header">
        <strong>Mesa do Jogador · Meus Tokens</strong>
        <button class="icon-btn" onclick="state.playerDrawerOpen = !state.playerDrawerOpen; renderBoardWorkspace();">
          ${state.playerDrawerOpen ? "▾" : "▴"}
        </button>
      </div>
      ${state.playerDrawerOpen ? `
        <div class="board-player-panel-body">
          ${myAgents.length === 0 ? `<p class="board-muted">Nenhum agente cadastrado para você nesta campanha.</p>` : myAgents.map(agent => {
            const placed = placedAgentIds.has(agent.id);
            return `
              <div class="player-agent-row">
                <span class="agent-name" style="color: ${esc(agent.accent_color)};">${esc(agent.name)}</span>
                ${placed ? `<span class="badge success mono">No mapa</span>` : `<button class="primary icon-btn" onclick="placePlayerAgentToken(${scene.id}, ${agent.id})">+ Colocar no mapa</button>`}
              </div>
            `;
          }).join("")}
          <small class="board-muted" style="display:block; margin-top:6px;">Arraste seu token no mapa para reposicioná-lo.</small>
        </div>
      ` : ""}
    </div>
  `;
}

async function placePlayerAgentToken(sceneId, agentId) {
  try {
    await api("/api/board_tokens", "POST", {
      scene_id: sceneId,
      entity_type: "agent",
      entity_id: agentId,
      x: 50,
      y: 50
    });
    await loadAllData();
  } catch (error) {
    alert(error.message || "Não foi possível colocar o token no mapa.");
  }
}

async function setTokenImagePosition(tokenId, pos) {
  try {
    await api(`/api/board_tokens/${tokenId}`, "PUT", { image_position: pos });
    const token = state.board_tokens.find(t => t.id === tokenId);
    if (token) token.image_position = pos;
    state.boardContextMenu = null;
    renderBoardWorkspace();
  } catch (error) {
    alert(error.message || "Não foi possível atualizar o enquadramento.");
  }
}

async function toggleBoardElementHide(kind, id) {
  const table = kind === "token" ? "board_tokens" : "board_markers";
  const record = state[table].find(entry => entry.id === id);
  if (!record) return;
  const isHidden = Number(record.is_hidden) === 1 ? 0 : 1;
  await api(`/api/${table}/${id}`, "PUT", { is_hidden: isHidden });
  record.is_hidden = isHidden;
  state.boardContextMenu = null;
  renderBoardWorkspace();
}

function toggleBoardRuler() {
  state.boardRulerActive = !state.boardRulerActive;
  renderBoardWorkspace();
}

