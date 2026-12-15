// =========================================================================
// NPCS & AMEAÇAS
// =========================================================================
function getNpcAppearancesForStep(sceneNpcs, stepId) {
  if (stepId === null || stepId === undefined) return sceneNpcs;

  return sceneNpcs.filter((npc) => {
    const assignedStepIds = state.npc_step_appearances
      .filter((appearance) => appearance.npc_id === npc.id)
      .map((appearance) => appearance.step_id);
    return npc.appearance_mode !== "steps" || assignedStepIds.includes(stepId);
  });
}

function renderNpcStepAppearanceFields(
  sceneId,
  fieldName,
  selectedStepIds = [],
  appearanceMode = "scene"
) {
  const steps = getSceneSteps(sceneId);
  return `
    <fieldset class="npc-step-appearance">
      <legend>Onde o NPC aparece</legend>
      <select
        id="${fieldName}_mode"
        onchange="toggleNpcStepOptions('${fieldName}')"
        aria-label="Escopo da presença do NPC"
      >
        <option value="scene" ${appearanceMode !== "steps" ? "selected" : ""}>Em toda a cena</option>
        <option value="steps" ${appearanceMode === "steps" ? "selected" : ""} ${steps.length ? "" : "disabled"}>
          Somente nas etapas marcadas
        </option>
      </select>
      <div class="npc-step-appearance-options">
        ${steps.map((step) => `
          <label class="npc-step-checkbox" for="${fieldName}_${step.id}">
            <input
              id="${fieldName}_${step.id}"
              type="checkbox"
              name="${fieldName}"
              value="${step.id}"
              ${appearanceMode !== "steps" ? "disabled" : ""}
              ${selectedStepIds.includes(step.id) ? "checked" : ""}
            />
            <span>${esc(step.title)}</span>
          </label>
        `).join("")}
      </div>
      <small class="npc-step-appearance-help">
        ${steps.length
          ? appearanceMode === "steps"
            ? "Sem etapas marcadas, o NPC não aparece no resumo de nenhuma etapa."
            : "No modo de cena, as marcações são ignoradas."
          : "Sem etapas disponíveis; use o modo de cena até criar uma etapa."}
      </small>
    </fieldset>
  `;
}

function toggleNpcStepOptions(fieldName) {
  const enabled = $(`${fieldName}_mode`).value === "steps";
  document.querySelectorAll(`input[name="${fieldName}"]`).forEach((input) => {
    input.disabled = !enabled;
  });
}

function getSelectedNpcStepIds(fieldName) {
  if ($(`${fieldName}_mode`).value !== "steps") return [];
  return Array.from(document.querySelectorAll(`input[name="${fieldName}"]:checked`))
    .map((input) => Number(input.value));
}

function renderSceneContextRailHtml(sceneId, sceneNpcs, stepNpcs, activeStep) {
  const visibleNpcs = activeStep ? stepNpcs : sceneNpcs;
  const scenePois = state.pois.filter((poi) => poi.scene_id === sceneId);
  const poiById = new Map(scenePois.map((poi) => [poi.id, poi]));
  const steps = getSceneSteps(sceneId);
  const stepById = new Map(steps.map((step) => [step.id, step]));
  const activePoiIds = new Set(
    activeStep
      ? scenePois
          .filter((poi) => poi.step_id === activeStep.id)
          .map((poi) => poi.id)
      : []
  );
  const sceneItems = activeStep
    ? state.items.filter(
        (item) => item.scene_id === sceneId && activePoiIds.has(item.poi_id)
      )
    : [];
  const activeTab = state.activeSceneRailTab === "items" ? "items" : "npcs";

  return `
    <aside class="scene-npc-rail scene-context-rail" aria-label="Resumo lateral da cena">
      <div class="scene-rail-tabs" role="group" aria-label="Conteúdo lateral da cena">
        <button
          class="scene-rail-tab ${activeTab === "npcs" ? "active" : ""}"
          aria-pressed="${activeTab === "npcs"}"
          onclick="setSceneRailTab('npcs')"
        >
          <span>NPCs</span>
          <span class="badge danger mono">${visibleNpcs.length}</span>
        </button>
        <button
          class="scene-rail-tab ${activeTab === "items" ? "active" : ""}"
          aria-pressed="${activeTab === "items"}"
          onclick="setSceneRailTab('items')"
        >
          <span>Itens / pistas</span>
          <span class="badge warning mono">${sceneItems.length}</span>
        </button>
      </div>

      <div class="scene-rail-panel" aria-live="polite">
        ${activeTab === "npcs"
          ? renderSceneNpcRailPanelHtml(sceneNpcs, visibleNpcs, activeStep)
          : renderSceneItemsRailPanelHtml(sceneItems, poiById, stepById, activeStep)}
      </div>
    </aside>
  `;
}

function renderSceneNpcRailPanelHtml(sceneNpcs, visibleNpcs, activeStep) {
  const playerView = isPlayerView();
  return `
    <div class="scene-npc-rail-header">
      <div class="scene-npc-rail-title">
        <strong>${activeStep ? "NPCs da etapa" : "NPCs da cena"}</strong>
      </div>
      <button class="icon-btn" onclick="setSceneFilter('npcs')" title="${playerView ? "Ver fichas públicas" : "Abrir fichas completas"}">
        ${playerView ? "Ver lista" : "Gerenciar"}
      </button>
    </div>

    ${visibleNpcs.length ? `
      <div class="npc-quick-list">
        ${visibleNpcs.map((npc) => renderNpcQuickCardHtml(npc)).join("")}
      </div>
    ` : sceneNpcs.length ? `
      <div class="npc-quick-empty">
        <span>Nenhum NPC vinculado a esta etapa.</span>
      </div>
    ` : `
      <div class="npc-quick-empty">
        <span>Nenhum NPC cadastrado nesta cena.</span>
        ${!playerView ? `
          <button class="primary icon-btn" onclick="state.sceneSectionFilter = 'npcs'; state.showNewNpcForm = true; renderWorkspace();">
            + Adicionar NPC
          </button>
        ` : ""}
      </div>
    `}
  `;
}

function renderSceneItemsRailPanelHtml(sceneItems, poiById, stepById, activeStep) {
  const emptyMessage = activeStep
    ? "Nenhum item ou pista nesta etapa."
    : "Selecione uma etapa para ver seus itens e pistas.";

  return `
    <div class="scene-rail-panel-heading">
      <strong>Itens e pistas da etapa</strong>
      <span class="scene-rail-panel-hint">
        ${activeStep ? `Etapa: ${esc(activeStep.title)}` : "Selecione uma etapa"}
      </span>
    </div>

    ${sceneItems.length ? `
      <div class="scene-item-quick-list">
        ${sceneItems.map((item) => {
          const poi = poiById.get(item.poi_id);
          const step = poi ? stepById.get(poi.step_id) : null;
          return renderSceneItemQuickCardHtml(item, poi, step);
        }).join("")}
      </div>
    ` : `
      <div class="npc-quick-empty">
        <span>${emptyMessage}</span>
      </div>
    `}
  `;
}

function renderSceneItemQuickCardHtml(item, poi, step) {
  const playerView = isPlayerView();
  const meta = getItemVisualMeta(item.category);
  const locationParts = [step?.title, poi?.title].filter(Boolean);
  const location = locationParts.join(" · ") || "Sem vínculo com ponto de interesse";

  return `
    <article class="scene-item-quick-card ${meta.cls} ${item.collected ? "collected" : ""}">
      <div class="scene-item-quick-meta">
        <span class="badge ${meta.badgeCls}">${esc(item.category)}</span>
        ${item.collected ? `<span class="badge success">Coletado</span>` : ""}
      </div>
      <strong class="scene-item-quick-title">${esc(item.name)}</strong>
      <span class="scene-item-quick-location">${esc(location)}</span>
      ${item.description ? `<p class="scene-item-quick-description">${esc(item.description)}</p>` : ""}
      <div class="scene-item-quick-actions">
        ${!playerView ? `
          <button
            class="icon-btn ${item.collected ? "" : "primary"}"
            onclick="toggleItem(${item.id}, ${item.collected ? 0 : 1})"
          >
            ${item.collected ? "Devolver" : "Coletar"}
          </button>
        ` : ""}
        ${poi && step ? `
          <button
            class="icon-btn"
            title="Abrir ${esc(poi.title)}"
            onclick="openPoiInScene(${step.id}, ${poi.id})"
          >Abrir ponto</button>
        ` : ""}
      </div>
    </article>
  `;
}

function renderNpcQuickCardHtml(n) {
  const playerView = isPlayerView();
  const hpPct = n.hp_max > 0 ? Math.max(0, Math.min(100, Math.round((n.hp_current / n.hp_max) * 100))) : 0;
  const pdPct = n.pd_max > 0 ? Math.max(0, Math.min(100, Math.round((n.pd_current / n.pd_max) * 100))) : 0;
  const roleBadgeCls = n.role === "Inimigo" || n.role === "Criatura" ? "danger" : n.role === "Aliado" ? "success" : "warning";

  return `
    <article class="npc-quick-card">
      <div class="npc-quick-card-title">
        <strong title="${esc(n.name)}">${esc(n.name)}</strong>
        <span class="badge ${roleBadgeCls}">${esc(n.role)}</span>
      </div>
      ${n.location ? `<div class="npc-quick-location">${esc(n.location)}</div>` : ""}
      ${playerView
        ? (n.description ? `<div class="npc-quick-location" style="opacity:0.85;">${esc(n.description)}</div>` : "")
        : `
          <div class="npc-quick-vital">
            <div class="npc-quick-vital-label">
              <span>PV</span><span class="mono">${n.hp_current} / ${n.hp_max}</span>
            </div>
            <div class="npc-vital-bar-track"><div class="npc-vital-bar-fill hp" style="width:${hpPct}%;"></div></div>
          </div>
          <div class="npc-quick-vital">
            <div class="npc-quick-vital-label">
              <span>PD</span><span class="mono">${n.pd_current} / ${n.pd_max}</span>
            </div>
            <div class="npc-vital-bar-track"><div class="npc-vital-bar-fill pd" style="width:${pdPct}%;"></div></div>
          </div>
        `}
    </article>
  `;
}

function renderNewNpcFormHtml() {
  return `
    <div class="inline-drawer-form">
      <strong style="display:block; font-size:15px; margin-bottom:10px;">Novo NPC / Criatura Paranormal</strong>
      <div class="grid-3" style="margin-bottom:10px;">
        <div>
          <label>Nome</label>
          <input id="npcName" placeholder="Ex: Agentes de Terno Preto / Aberração" />
        </div>
        <div>
          <label>Papel</label>
          <select id="npcRole">
            <option value="Inimigo">Inimigo</option>
            <option value="Criatura">Criatura Paranormal</option>
            <option value="Neutro">Neutro</option>
            <option value="Aliado">Aliado</option>
          </select>
        </div>
        <div>
          <label>Elemento</label>
          <select id="npcElement">
            ${ELEMENTOS.map(el => `<option value="${el}">${el}</option>`).join("")}
          </select>
        </div>
      </div>

      <div class="grid-2" style="margin-bottom:10px;">
        <div>
          <label>Localização / Onde Encontrar</label>
          <input id="npcLocation" placeholder="Ex: Porão da mansão, Sala 04, Rondando o pátio..." />
        </div>
        <div>
          <label>Descrição / Aparência &amp; Comportamento</label>
          <input id="npcDescription" placeholder="Ex: Homem pálido de sobretudo, fala baixo e evita contato visual..." />
        </div>
      </div>

      ${renderNpcStepAppearanceFields(getActiveScene()?.id, "newNpcStepId")}

      <div class="grid-3" style="margin-bottom:10px;">
        <div>
          <label>PV Máximo</label>
          <input id="npcHp" type="number" value="20" />
        </div>
        <div>
          <label>PD Máximo</label>
          <input id="npcPd" type="number" value="10" />
        </div>
        <div>
          <label>Redução de Dano (RD)</label>
          <input id="npcRd" type="number" value="0" />
        </div>
      </div>

      <div class="grid-3" style="margin-bottom:10px;">
        <div>
          <label>Atributo: Físico</label>
          <select id="npcAttrFisico">
            ${DIE_LEVELS.map(d => `<option value="${d.value}" ${d.value === 4 ? "selected" : ""}>${d.label}</option>`).join("")}
          </select>
        </div>
        <div>
          <label>Atributo: Mente</label>
          <select id="npcAttrMente">
            ${DIE_LEVELS.map(d => `<option value="${d.value}" ${d.value === 4 ? "selected" : ""}>${d.label}</option>`).join("")}
          </select>
        </div>
        <div>
          <label>Atributo: Emoção</label>
          <select id="npcAttrEmocao">
            ${DIE_LEVELS.map(d => `<option value="${d.value}" ${d.value === 4 ? "selected" : ""}>${d.label}</option>`).join("")}
          </select>
        </div>
      </div>

      <label>Perícias do NPC (20 perícias de Ordem II)</label>
      <div class="skills-grid" style="margin-bottom:10px;">
        ${ORDEM_SKILLS_META.map(s => `
          <div class="skill-field">
            <label>${s.key} <span style="opacity:0.7;">(${s.attr.slice(0,3)})</span></label>
            <select id="newNpcSkill_${s.key}">
              ${DIE_LEVELS.map(d => `<option value="${d.value}" ${d.value === 4 ? "selected" : ""}>${d.label}</option>`).join("")}
            </select>
          </div>
        `).join("")}
      </div>

      <div style="margin-bottom:10px;">
        <label>Ações / Habilidades / Enigma de Medo</label>
        <textarea id="npcActions" rows="2" placeholder="Descreva ataques, habilidades e comportamentos..."></textarea>
      </div>

      <div style="display:flex; justify-content:flex-end; gap:8px;">
        <button onclick="state.showNewNpcForm = false; renderWorkspace();">Cancelar</button>
        <button class="primary" onclick="addNpc()">Salvar NPC</button>
      </div>
    </div>
  `;
}

function renderNpcCardHtml(n) {
  const playerView = isPlayerView();
  const skills = parseSkills(n.skills_json);
  const npcStepIds = state.npc_step_appearances
    .filter((appearance) => appearance.npc_id === n.id)
    .map((appearance) => appearance.step_id);
  const trainedSkills = ORDEM_SKILLS_META.filter(s => (skills[s.key] || 4) > 4);
  const isEditing = !playerView && state.editingNpcId === n.id;

  const roleCls = n.role === "Aliado" ? "role-aliado" : n.role === "Neutro" ? "role-neutro" : "role-inimigo";
  const roleBadgeCls = n.role === "Inimigo" || n.role === "Criatura" ? "danger" : n.role === "Aliado" ? "success" : "warning";
  const hpPct = n.hp_max > 0 ? Math.max(0, Math.min(100, Math.round((n.hp_current / n.hp_max) * 100))) : 0;
  const pdPct = n.pd_max > 0 ? Math.max(0, Math.min(100, Math.round((n.pd_current / n.pd_max) * 100))) : 0;

  return `
    <div class="npc-dossier-card ${roleCls}" id="npc-card-${n.id}">
      <div class="npc-dossier-header">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <strong class="npc-dossier-name">${esc(n.name)}</strong>
          <span class="badge ${roleBadgeCls}">${esc(n.role)}</span>
          ${n.element && n.element !== "Nenhum" ? `<span class="badge violet">${esc(n.element)}</span>` : ""}
          ${!playerView ? `<span class="badge mono">RD ${n.rd}</span>` : ""}
          ${n.location ? `<span class="badge info">Local: ${esc(n.location)}</span>` : ""}
        </div>
        ${!playerView ? `
          <div style="display:flex; gap:6px;">
            <button class="icon-btn" onclick="toggleEditNpc(${n.id})">${isEditing ? "Fechar Edição" : "Editar Ficha"}</button>
            <button class="icon-btn danger" onclick="deleteEntity('npcs', ${n.id})">✕</button>
          </div>
        ` : ""}
      </div>

      <div class="npc-dossier-body">
        ${n.description ? `
          <div class="poi-description" style="margin-bottom:10px; padding:8px 11px; background:var(--surface-alt); border-left:3px solid var(--border-accent); border-radius:6px;">
            <strong>Descrição:</strong> ${esc(n.description)}
          </div>
        ` : ""}

        ${!playerView ? `
          <div class="npc-vitals-grid">
            <div class="npc-vital-meter">
              <div class="npc-vital-top">
                <span class="stat-label mono" style="color:var(--danger);">PV: ${n.hp_current} / ${n.hp_max}</span>
                <div style="display:flex; align-items:center; gap:5px;">
                  <input id="hpDelta_${n.id}" class="stat-delta-input" type="number" min="1" value="1" />
                  <button class="icon-btn danger" onclick="applyNpcDelta(${n.id}, 'hp_current', -1, ${n.hp_max})">-</button>
                  <button class="icon-btn" onclick="applyNpcDelta(${n.id}, 'hp_current', 1, ${n.hp_max})">+</button>
                </div>
              </div>
              <div class="npc-vital-bar-track">
                <div class="npc-vital-bar-fill hp" style="width:${hpPct}%;"></div>
              </div>
            </div>

            <div class="npc-vital-meter">
              <div class="npc-vital-top">
                <span class="stat-label mono" style="color:var(--info);">PD: ${n.pd_current} / ${n.pd_max}</span>
                <div style="display:flex; align-items:center; gap:5px;">
                  <input id="pdDelta_${n.id}" class="stat-delta-input" type="number" min="1" value="1" />
                  <button class="icon-btn danger" onclick="applyNpcDelta(${n.id}, 'pd_current', -1, ${n.pd_max})">-</button>
                  <button class="icon-btn" onclick="applyNpcDelta(${n.id}, 'pd_current', 1, ${n.pd_max})">+</button>
                </div>
              </div>
              <div class="npc-vital-bar-track">
                <div class="npc-vital-bar-fill pd" style="width:${pdPct}%;"></div>
              </div>
            </div>
          </div>

          <div style="font-size:14px; display:flex; flex-wrap:wrap; gap:7px; align-items:center;">
            <span class="badge mono">FÍS d${n.attr_fisico || 4}</span>
            <span class="badge mono">MEN d${n.attr_mente || 4}</span>
            <span class="badge mono">EMO d${n.attr_emocao || 4}</span>
            <span style="color:var(--text-muted); margin-left:4px;">| Perícias (&gt;d4):</span>
            ${trainedSkills.length ? trainedSkills.map(s => {
              const attrVal = s.attr === "Físico" ? (n.attr_fisico || 4) : s.attr === "Mente" ? (n.attr_mente || 4) : (n.attr_emocao || 4);
              const skillVal = skills[s.key];
              return `<span class="badge primary mono skill-badge-btn" title="Clique para rolar ${esc(n.name)}: ${s.key}" onclick="rollNpcSkillById(${n.id}, '${s.key}', ${attrVal}, ${skillVal})">${s.key} d${skillVal}</span>`;
            }).join("") : `<span style="font-size:13.5px; color:var(--text-muted);">Todas em d4</span>`}
          </div>
        ` : ""}

        ${isEditing ? `
          <div class="inline-drawer-form" style="margin-top:12px;">
            <div class="grid-3" style="margin-bottom:10px;">
              <div>
                <label>Nome</label>
                <input id="editNpcName_${n.id}" value="${esc(n.name)}" />
              </div>
              <div>
                <label>Papel</label>
                <select id="editNpcRole_${n.id}">
                  <option value="Inimigo" ${n.role === "Inimigo" ? "selected" : ""}>Inimigo</option>
                  <option value="Criatura" ${n.role === "Criatura" ? "selected" : ""}>Criatura Paranormal</option>
                  <option value="Neutro" ${n.role === "Neutro" ? "selected" : ""}>Neutro</option>
                  <option value="Aliado" ${n.role === "Aliado" ? "selected" : ""}>Aliado</option>
                </select>
              </div>
              <div>
                <label>Elemento</label>
                <select id="editNpcElement_${n.id}">
                  ${ELEMENTOS.map(el => `<option value="${el}" ${el === (n.element || "Nenhum") ? "selected" : ""}>${el}</option>`).join("")}
                </select>
              </div>
            </div>

            <div class="grid-3" style="margin-bottom:10px;">
              <div>
                <label>PV Máximo</label>
                <input id="editNpcHpMax_${n.id}" type="number" min="1" value="${n.hp_max || 1}" />
              </div>
              <div>
                <label>PD Máximo</label>
                <input id="editNpcPdMax_${n.id}" type="number" min="0" value="${n.pd_max ?? 0}" />
              </div>
              <div>
                <label>Redução de Dano (RD)</label>
                <input id="editNpcRd_${n.id}" type="number" value="${n.rd || 0}" />
              </div>
            </div>

            <div style="margin-bottom:10px;">
              <label>Localização / Onde Encontrar</label>
              <input id="editNpcLocation_${n.id}" value="${esc(n.location || "")}" placeholder="Ex: Porão, Sala 04..." />
            </div>

            <div style="margin-bottom:10px;">
              <label>Descrição / Aparência &amp; Comportamento</label>
              <textarea id="editNpcDescription_${n.id}" rows="2" placeholder="Aparência, trejeitos, motivação...">${esc(n.description || "")}</textarea>
            </div>

            ${renderNpcStepAppearanceFields(
              n.scene_id,
              `editNpcStepId_${n.id}`,
              npcStepIds,
              n.appearance_mode
            )}

            <div class="grid-3" style="margin-bottom:10px;">
              <div>
                <label>Físico</label>
                <select id="editAttrFis_${n.id}">
                  ${DIE_LEVELS.map(d => `<option value="${d.value}" ${d.value === (n.attr_fisico || 4) ? "selected" : ""}>${d.label}</option>`).join("")}
                </select>
              </div>
              <div>
                <label>Mente</label>
                <select id="editAttrMen_${n.id}">
                  ${DIE_LEVELS.map(d => `<option value="${d.value}" ${d.value === (n.attr_mente || 4) ? "selected" : ""}>${d.label}</option>`).join("")}
                </select>
              </div>
              <div>
                <label>Emoção</label>
                <select id="editAttrEmo_${n.id}">
                  ${DIE_LEVELS.map(d => `<option value="${d.value}" ${d.value === (n.attr_emocao || 4) ? "selected" : ""}>${d.label}</option>`).join("")}
                </select>
              </div>
            </div>

            <div class="skills-grid" style="margin-bottom:10px;">
              ${ORDEM_SKILLS_META.map(s => `
                <div class="skill-field">
                  <label>${s.key} (${s.attr.slice(0,3)})</label>
                  <select id="editNpcSkill_${n.id}_${s.key}">
                    ${DIE_LEVELS.map(d => `<option value="${d.value}" ${d.value === (skills[s.key] || 4) ? "selected" : ""}>${d.label}</option>`).join("")}
                  </select>
                </div>
              `).join("")}
            </div>

            <div style="margin-bottom:10px;">
              <label>Ações &amp; Habilidades</label>
              <textarea id="editNpcActions_${n.id}" rows="2">${esc(n.actions || "")}</textarea>
            </div>

            <div style="display:flex; justify-content:flex-end;">
              <button class="primary" onclick="saveNpcSkills(${n.id})">Salvar Alterações do NPC</button>
            </div>
          </div>
        ` : ""}

        ${!playerView && n.actions ? `<div class="npc-actions-box"><strong>Ações &amp; Habilidades:</strong>
${esc(n.actions)}</div>` : ""}
      </div>
    </div>
  `;
}
