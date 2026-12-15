// =========================================================================
// CRUD E CONTROLE DE FORMULÁRIOS NA HIERARQUIA
// =========================================================================
function onInlineMechanicChange(formKey, key) {
  const mech = ORDEM_MECHANICS.find((m) => m.key === key);
  if (!mech) return;
  $(`testMechName_${formKey}`).value = mech.name;
  $(`testMechRules_${formKey}`).value = mech.rules;
  $(`testAttr_${formKey}`).value = mech.defaultAttr;
  $(`testSkill_${formKey}`).value = mech.defaultSkill;
  $(`testDt_${formKey}`).value = mech.defaultDt;
}

function cancelAllInlineForms(skipRender = false) {
  state.showNewStepForm = false;
  state.editingStepId = null;
  state.openAddPoiStepId = null;
  state.editingPoiId = null;
  state.openAddTestPoiId = null;
  state.editingTestId = null;
  state.openAddItemPoiId = null;
  state.openAddItemTestId = null;
  state.openLinkItemTestId = null;
  state.editingItemId = null;
  if (!skipRender) {
    renderWorkspace();
  }
}

function toggleAddPoiInStep(stepId) {
  const next = state.openAddPoiStepId === stepId ? null : stepId;
  cancelAllInlineForms(true);
  state.openAddPoiStepId = next;
  renderWorkspace();
}

function toggleEditPoi(poiId) {
  const next = state.editingPoiId === poiId ? null : poiId;
  cancelAllInlineForms(true);
  state.editingPoiId = next;
  const poi = state.pois.find((p) => p.id === poiId);
  if (poi) state.activePoiByStep[poi.step_id] = poi.id;
  renderWorkspace();
}

function toggleAddTestInPoi(poiId) {
  const next = state.openAddTestPoiId === poiId ? null : poiId;
  cancelAllInlineForms(true);
  state.openAddTestPoiId = next;
  renderWorkspace();
}

function toggleEditTest(testId) {
  const next = state.editingTestId === testId ? null : testId;
  cancelAllInlineForms(true);
  state.editingTestId = next;
  renderWorkspace();
}

function toggleAddItemInPoi(poiId) {
  const next = state.openAddItemPoiId === poiId ? null : poiId;
  cancelAllInlineForms(true);
  state.openAddItemPoiId = next;
  renderWorkspace();
}

function toggleAddItemFromTest(testId) {
  const next = state.openAddItemTestId === testId ? null : testId;
  cancelAllInlineForms(true);
  state.openAddItemTestId = next;
  renderWorkspace();
}

function toggleLinkItemToTest(testId) {
  const next = state.openLinkItemTestId === testId ? null : testId;
  cancelAllInlineForms(true);
  state.openLinkItemTestId = next;
  renderWorkspace();
}

function toggleEditItem(itemId) {
  const next = state.editingItemId === itemId ? null : itemId;
  cancelAllInlineForms(true);
  state.editingItemId = next;
  renderWorkspace();
}

async function createCampaign() {
  const name = prompt("Nome da nova campanha:");
  if (!name || !name.trim()) return;
  const res = await api("/api/campaigns", "POST", { name: name.trim() });
  state.activeCampaignId = res.id;
  await loadAllData();
}

async function renameCampaign() {
  const camp = state.campaigns.find((c) => c.id === state.activeCampaignId);
  if (!camp) return;
  const name = prompt("Novo nome da campanha:", camp.name);
  if (!name || !name.trim()) return;
  await api(`/api/campaigns/${camp.id}`, "PUT", { name: name.trim() });
  await loadAllData();
}

async function deleteCampaign() {
  const camp = state.campaigns.find((c) => c.id === state.activeCampaignId);
  if (!camp || !confirm(`Excluir a campanha "${camp.name}" e todas as suas cenas?`)) return;
  await api(`/api/campaigns/${camp.id}`, "DELETE");
  await loadAllData();
}

async function createScene() {
  if (!state.activeCampaignId) return;
  const count = state.scenes.filter((s) => s.campaign_id === state.activeCampaignId).length;
  const title = prompt("Título da nova cena:", `Cena ${count + 1}`);
  if (!title || !title.trim()) return;
  const res = await api("/api/scenes", "POST", {
    campaign_id: state.activeCampaignId,
    title: title.trim()
  });
  state.activeSceneId = res.id;
  state.activeStepId = null;
  await loadAllData();
}

async function updateSceneTitle(val) {
  const scene = getActiveScene();
  if (!scene || !val.trim()) return;
  await api(`/api/scenes/${scene.id}`, "PUT", { title: val.trim() });
  await loadAllData();
}

async function moveScene(sceneId, dir) {
  const list = getFilteredCampaignScenes();
  const idx = list.findIndex((s) => s.id === sceneId);
  const target = idx + dir;
  if (target < 0 || target >= list.length) return;
  [list[idx], list[target]] = [list[target], list[idx]];
  await api("/api/scenes/reorder", "POST", { scene_ids: list.map((s) => s.id) });
  await loadAllData();
}

async function deleteScene(sceneId) {
  if (!confirm("Excluir esta cena e todo o seu conteúdo?")) return;
  await api(`/api/scenes/${sceneId}`, "DELETE");
  await loadAllData();
}

async function addSceneStep() {
  const scene = getActiveScene();
  const title = $("newStepTitle").value.trim();
  if (!scene || !title) return;
  const res = await api("/api/scene_steps", "POST", {
    scene_id: scene.id,
    title,
    narration: $("newStepNarration").value.trim()
  });
  state.showNewStepForm = false;
  if (res && res.id) state.activeStepId = res.id;
  await loadAllData();
}

function toggleEditStep(stepId) {
  state.editingStepId = state.editingStepId === stepId ? null : stepId;
  renderWorkspace();
}

async function saveSceneStep(stepId) {
  const title = $(`editStepTitle_${stepId}`).value.trim();
  if (!title) return;
  await api(`/api/scene_steps/${stepId}`, "PUT", {
    title,
    narration: $(`editStepNarr_${stepId}`).value
  });
  state.editingStepId = null;
  await loadAllData();
}

async function toggleStepCompleted(stepId, completed) {
  await api(`/api/scene_steps/${stepId}`, "PUT", { completed });
  await loadAllData();
}

async function moveSceneStep(stepId, dir) {
  const scene = getActiveScene();
  if (!scene) return;
  const list = getSceneSteps(scene.id);
  const idx = list.findIndex((s) => s.id === stepId);
  const target = idx + dir;
  if (target < 0 || target >= list.length) return;
  [list[idx], list[target]] = [list[target], list[idx]];
  await api("/api/scene_steps/reorder", "POST", { step_ids: list.map((s) => s.id) });
  await loadAllData();
}

async function addPoi(stepId) {
  const scene = getActiveScene();
  const formKey = `new_${stepId}`;
  const title = $(`poiTitle_${formKey}`).value.trim();
  if (!scene || !title) return;

  const result = await api("/api/pois", "POST", {
    scene_id: scene.id,
    step_id: stepId,
    poi_type: $(`poiType_${formKey}`).value,
    title,
    info: $(`poiInfo_${formKey}`).value.trim()
  });
  if (result && result.id) state.activePoiByStep[stepId] = result.id;
  state.openAddPoiStepId = null;
  await loadAllData();
}

async function savePoi(poiId) {
  const formKey = `edit_${poiId}`;
  const title = $(`poiTitle_${formKey}`).value.trim();
  if (!title) return;

  await api(`/api/pois/${poiId}`, "PUT", {
    poi_type: $(`poiType_${formKey}`).value,
    title,
    info: $(`poiInfo_${formKey}`).value.trim()
  });
  state.editingPoiId = null;
  await loadAllData();
}

async function togglePoi(id, discovered) {
  await api(`/api/pois/${id}`, "PUT", { discovered });
  await loadAllData();
}

async function addTestToPoi(poiId, stepId) {
  const scene = getActiveScene();
  const formKey = `new_${poiId}`;
  const situation = $(`testSit_${formKey}`).value.trim();
  if (!scene || !situation) return;

  const mechKey = $(`testMechKey_${formKey}`).value;
  const mechName = $(`testMechName_${formKey}`).value.trim() || "Teste Padrão";
  const mechRules = $(`testMechRules_${formKey}`).value.trim();

  await api("/api/tests", "POST", {
    scene_id: scene.id,
    step_id: stepId,
    poi_id: poiId,
    situation,
    action_description: $(`testActionDesc_${formKey}`).value.trim(),
    mechanic_key: mechKey,
    mechanic_name: mechName,
    attribute: $(`testAttr_${formKey}`).value,
    skill: $(`testSkill_${formKey}`).value,
    dt: Number($(`testDt_${formKey}`).value),
    mechanic_rules: mechRules,
    success_outcome: $(`testSucc_${formKey}`).value.trim(),
    failure_outcome: $(`testFail_${formKey}`).value.trim()
  });
  state.openAddTestPoiId = null;
  await loadAllData();
}

async function saveTest(testId) {
  const formKey = `edit_${testId}`;
  const situation = $(`testSit_${formKey}`).value.trim();
  if (!situation) return;

  await api(`/api/tests/${testId}`, "PUT", {
    situation,
    action_description: $(`testActionDesc_${formKey}`).value.trim(),
    mechanic_key: $(`testMechKey_${formKey}`).value,
    mechanic_name: $(`testMechName_${formKey}`).value.trim() || "Teste Padrão",
    mechanic_rules: $(`testMechRules_${formKey}`).value.trim(),
    attribute: $(`testAttr_${formKey}`).value,
    skill: $(`testSkill_${formKey}`).value,
    dt: Number($(`testDt_${formKey}`).value),
    success_outcome: $(`testSucc_${formKey}`).value.trim(),
    failure_outcome: $(`testFail_${formKey}`).value.trim()
  });
  state.editingTestId = null;
  await loadAllData();
}

async function addItemToPoi(poiId, testId = null) {
  const scene = getActiveScene();
  const formKey = testId
    ? `new_${poiId}_test_${testId}`
    : `new_${poiId}_direct`;
  const name = $(`poiItemName_${formKey}`).value.trim();
  if (!scene || !name) return;

  await api("/api/items", "POST", {
    scene_id: scene.id,
    poi_id: poiId,
    name,
    category: $(`poiItemCat_${formKey}`).value,
    description: $(`poiItemDesc_${formKey}`).value.trim(),
    test_ids: testId ? [testId] : [],
    collected: 0
  });
  state.openAddItemPoiId = null;
  state.openAddItemTestId = null;
  await loadAllData();
}

async function linkItemToTestFromForm(testId) {
  const itemId = Number($(`itemTestLink_${testId}`).value);
  if (!itemId) {
    throw new Error("Selecione um item ou uma pista para associar.");
  }
  await linkItemToTest(itemId, testId);
}

async function linkItemToTest(itemId, testId) {
  const item = state.items.find((candidate) => candidate.id === itemId);
  const test = state.tests.find((candidate) => candidate.id === testId);
  if (
    !item ||
    !test ||
    item.scene_id !== test.scene_id ||
    item.poi_id !== test.poi_id
  ) {
    throw new Error("O item e o teste precisam pertencer ao mesmo ponto de interesse.");
  }

  const testIds = getItemTestIds(itemId);
  if (!testIds.includes(testId)) testIds.push(testId);
  await api(`/api/items/${itemId}`, "PUT", { test_ids: testIds });
  state.openLinkItemTestId = null;
  await loadAllData();
}

async function saveItem(itemId) {
  const formKey = `edit_${itemId}`;
  const name = $(`poiItemName_${formKey}`).value.trim();
  if (!name) return;

  await api(`/api/items/${itemId}`, "PUT", {
    name,
    category: $(`poiItemCat_${formKey}`).value,
    description: $(`poiItemDesc_${formKey}`).value.trim()
  });
  state.editingItemId = null;
  await loadAllData();
}

async function toggleItem(id, collected) {
  await api(`/api/items/${id}`, "PUT", { collected });
  await loadAllData();
}

async function assignPoiToStep(poiId, stepId) {
  await api(`/api/pois/${poiId}`, "PUT", {
    step_id: stepId ? Number(stepId) : null
  });
  await loadAllData();
}

async function assignSceneRecordToPoi(table, recordId, poiId) {
  if (table !== "tests" && table !== "items") {
    throw new Error("Tipo de registro inválido.");
  }

  const scene = getActiveScene();
  const poi = poiId
    ? state.pois.find((candidate) =>
        candidate.id === Number(poiId) && candidate.scene_id === scene?.id
      )
    : null;
  if (poiId && !poi) {
    throw new Error("O ponto de interesse selecionado não pertence à cena ativa.");
  }

  const updates = { poi_id: poi ? poi.id : null };
  if (table === "tests" && poi) updates.step_id = poi.step_id;
  await api(`/api/${table}/${recordId}`, "PUT", updates);
  await loadAllData();
}

async function addNpc() {
  const scene = getActiveScene();
  const name = $("npcName").value.trim();
  if (!scene || !name) return;

  const hp = Number($("npcHp").value) || 10;
  const pd = Number($("npcPd").value) || 10;
  const skillsObj = {};
  ORDEM_SKILLS_META.forEach((s) => {
    skillsObj[s.key] = Number($(`newNpcSkill_${s.key}`).value) || 4;
  });

  await api("/api/npcs", "POST", {
    scene_id: scene.id,
    name,
    role: $("npcRole").value,
    element: $("npcElement").value,
    location: $("npcLocation").value.trim(),
    description: $("npcDescription").value.trim(),
    hp_current: hp,
    hp_max: hp,
    pd_current: pd,
    pd_max: pd,
    rd: Number($("npcRd").value) || 0,
    attr_fisico: Number($("npcAttrFisico").value) || 4,
    attr_mente: Number($("npcAttrMente").value) || 4,
    attr_emocao: Number($("npcAttrEmocao").value) || 4,
    skills_json: skillsObj,
    actions: $("npcActions").value.trim(),
    appearance_mode: $("newNpcStepId_mode").value,
    step_ids: getSelectedNpcStepIds("newNpcStepId")
  });
  state.showNewNpcForm = false;
  await loadAllData();
}

async function applyNpcDelta(id, field, sign, maxVal) {
  const npc = state.npcs.find((n) => n.id === id);
  if (!npc) return;
  const inputId = field === "hp_current" ? `hpDelta_${id}` : `pdDelta_${id}`;
  const amount = Math.abs(Number($(inputId).value) || 0);
  if (amount === 0) return;
  const next = Math.max(0, Math.min(maxVal, npc[field] + sign * amount));
  await api(`/api/npcs/${id}`, "PUT", { [field]: next });
  await loadAllData();
}

function toggleEditNpc(id) {
  state.editingNpcId = state.editingNpcId === id ? null : id;
  renderWorkspace();
}

async function saveNpcSkills(id) {
  const npc = state.npcs.find((n) => n.id === id);
  const skillsObj = {};
  ORDEM_SKILLS_META.forEach((s) => {
    skillsObj[s.key] = Number($(`editNpcSkill_${id}_${s.key}`).value) || 4;
  });
  const nextName = $(`editNpcName_${id}`).value.trim();
  const nextHpMax = Math.max(1, parseInt($(`editNpcHpMax_${id}`)?.value, 10) || (npc ? npc.hp_max : 10));
  const rawPdMax = parseInt($(`editNpcPdMax_${id}`)?.value, 10);
  const nextPdMax = Number.isNaN(rawPdMax) ? (npc ? npc.pd_max : 10) : Math.max(0, rawPdMax);

  let nextHpCur = npc ? Number(npc.hp_current ?? nextHpMax) : nextHpMax;
  let nextPdCur = npc ? Number(npc.pd_current ?? nextPdMax) : nextPdMax;
  if (npc) {
    if (nextHpMax > npc.hp_max && npc.hp_current === npc.hp_max) {
      nextHpCur = nextHpMax;
    } else if (nextHpCur > nextHpMax) {
      nextHpCur = nextHpMax;
    }
    if (nextPdMax > npc.pd_max && npc.pd_current === npc.pd_max) {
      nextPdCur = nextPdMax;
    } else if (nextPdCur > nextPdMax) {
      nextPdCur = nextPdMax;
    }
  }

  await api(`/api/npcs/${id}`, "PUT", {
    ...(nextName ? { name: nextName } : {}),
    role: $(`editNpcRole_${id}`).value,
    element: $(`editNpcElement_${id}`).value,
    location: $(`editNpcLocation_${id}`).value.trim(),
    description: $(`editNpcDescription_${id}`).value.trim(),
    hp_max: nextHpMax,
    hp_current: nextHpCur,
    pd_max: nextPdMax,
    pd_current: nextPdCur,
    rd: Number($(`editNpcRd_${id}`).value) || 0,
    attr_fisico: Number($(`editAttrFis_${id}`).value) || 4,
    attr_mente: Number($(`editAttrMen_${id}`).value) || 4,
    attr_emocao: Number($(`editAttrEmo_${id}`).value) || 4,
    skills_json: skillsObj,
    actions: $(`editNpcActions_${id}`).value,
    appearance_mode: $(`editNpcStepId_${id}_mode`).value,
    step_ids: getSelectedNpcStepIds(`editNpcStepId_${id}`)
  });
  state.editingNpcId = null;
  await loadAllData();
}

async function deleteEntity(table, id) {
  await api(`/api/${table}/${id}`, "DELETE");
  await loadAllData();
}


// =========================================================================
// EXPORTAR & IMPORTAR CAMPANHA EM JSON (INTEGRAÇÃO COM IA / BACKUP)
// =========================================================================
function cleanForAiPayload(value) {
  if (typeof value === "string") {
    if (value.startsWith("data:image/")) return undefined;
    return value === "" ? undefined : value;
  }
  if (Array.isArray(value)) {
    const arr = value
      .map(cleanForAiPayload)
      .filter((item) => item !== undefined);
    return arr.length ? arr : undefined;
  }
  if (value && typeof value === "object") {
    const obj = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === "portrait_data" || k === "portraitImage" || k === "portrait" || k === "avatar") {
        continue;
      }
      const cleaned = cleanForAiPayload(v);
      if (cleaned !== undefined) {
        obj[k] = cleaned;
      }
    }
    return Object.keys(obj).length ? obj : undefined;
  }
  return value;
}

function buildCampaignJsonObject(
  campaignId,
  includePortraits = false,
  boardAssets = {}
) {
  const camp = state.campaigns.find((c) => c.id === campaignId);
  if (!camp) return null;

  const campScenes = state.scenes
    .filter((s) => s.campaign_id === campaignId)
    .sort((a, b) => (a.position - b.position) || (a.id - b.id));

  const scenesPayload = campScenes.map((sc) => {
    const scSteps = state.scene_steps
      .filter((st) => st.scene_id === sc.id)
      .sort((a, b) => (a.position - b.position) || (a.id - b.id));

    const scPois = state.pois.filter((p) => p.scene_id === sc.id);
    const scTests = state.tests.filter((t) => t.scene_id === sc.id);
    const scItems = state.items
      .filter((i) => i.scene_id === sc.id)
      .map((item) => ({
        ...item,
        test_ids: state.item_tests
          .filter((link) => link.item_id === item.id)
          .map((link) => link.test_id)
      }));
    const scNpcs = state.npcs
      .filter((n) => n.scene_id === sc.id)
      .map((n) => ({
        ...n,
        step_ids: state.npc_step_appearances
          .filter((appearance) => appearance.npc_id === n.id)
          .map((appearance) => appearance.step_id),
        skills_json: parseSkills(n.skills_json)
      }));
    const { has_map, ...sceneData } = sc;
    const scBoardTokens = state.board_tokens.filter(
      (token) => token.scene_id === sc.id
    ).map((token) => ({
      ...token,
      image_data: includePortraits
        ? boardAssets.token_images?.[String(token.id)] || ""
        : ""
    }));
    const scBoardMarkers = state.board_markers.filter(
      (marker) => marker.scene_id === sc.id
    );

    return {
      ...sceneData,
      map_image_data: includePortraits
        ? boardAssets.scene_maps?.[String(sc.id)] || ""
        : "",
      steps: scSteps,
      pois: scPois,
      tests: scTests,
      items: scItems,
      npcs: scNpcs,
      scene_media: includePortraits
        ? (boardAssets.scene_media || []).filter((media) => media.scene_id === sc.id)
        : [],
      board_tokens: scBoardTokens,
      board_markers: scBoardMarkers
    };
  });

  const campLinks = state.scene_links.filter((l) => l.campaign_id === campaignId);
  const campAgents = state.agents
    .filter((a) => a.campaign_id === campaignId)
    .map((a) => {
      if (includePortraits) {
        return {
          ...a,
          data_json: parseAgentData(a.data_json)
        };
      }
      const { portrait_data, ...agentWithoutPortrait } = a;
      return {
        ...agentWithoutPortrait,
        data_json: parseAgentData(a.data_json)
      };
    });

  const payload = {
    schema_version: "ordem_paranormal_2_escudo_v3",
    campaign: {
      name: camp.name,
      season_mechanics: camp.season_mechanics || "",
      general_notes: camp.general_notes || "",
      scenes: scenesPayload,
      scene_links: campLinks,
      agents: campAgents,
      combat_state: getCombatStateForCampaign(campaignId),
      termo_games: getTermoGamesForCampaign(campaignId)
    }
  };

  if (includePortraits) {
    payload.exported_at = new Date().toISOString();
    return payload;
  }

  return cleanForAiPayload(payload);
}

async function downloadCampaignJsonFile(includePortraits = false) {
  if (!state.activeCampaignId) {
    alert("Selecione uma campanha ativa para exportar.");
    return null;
  }
  if (includePortraits && state.scene_media.some((media) =>
    media.kind === "video" && state.scenes.some((scene) =>
      scene.id === media.scene_id && scene.campaign_id === state.activeCampaignId
    )
  ) && !confirm("Os vídeos não são incluídos no backup JSON. Eles permanecem neste computador e precisarão ser adicionados novamente na campanha importada. Continuar?")) {
    return null;
  }
  let boardAssets = {};
  if (includePortraits) {
    try {
      boardAssets = await api(
        `/api/campaigns/${state.activeCampaignId}/board_assets`
      );
    } catch (error) {
      alert(`Não foi possível carregar as imagens do tabuleiro: ${error.message}`);
      return null;
    }
  }
  const exportObj = buildCampaignJsonObject(
    state.activeCampaignId,
    includePortraits,
    boardAssets
  );
  if (!exportObj) return null;

  // Compacto para IA (sem indentação nem Base64) e formatado para backup completo
  const jsonText = includePortraits
    ? JSON.stringify(exportObj, null, 2)
    : JSON.stringify(exportObj);

  const slug = exportObj.campaign.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "") || "campanha";

  const suffix = includePortraits ? "_backup_completo" : "_ia";
  const blob = new Blob([jsonText], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${slug}${suffix}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  return jsonText;
}

async function exportCampaignJson() {
  const jsonText = await downloadCampaignJsonFile(false);
  if (!jsonText) return;
  showCampaignJsonModal("export", jsonText);
}

function openImportCampaignModal() {
  showCampaignJsonModal("import", "");
}

function showCampaignJsonModal(mode, initialText) {
  const existing = $("campaignJsonModal");
  if (existing) existing.remove();

  const isExport = mode === "export";
  const byteSize = initialText ? new Blob([initialText]).size : 0;
  const kbLabel = (byteSize / 1024).toFixed(1);
  const estTokens = Math.round(initialText.length / 3.8);

  const modal = document.createElement("div");
  modal.id = "campaignJsonModal";
  modal.style.cssText = `
    position: fixed; inset: 0; z-index: 9999;
    background: rgba(0, 0, 0, 0.72);
    display: flex; align-items: center; justify-content: center;
    padding: 20px;
  `;

  modal.innerHTML = `
    <div style="
      background: var(--surface); border: 1.5px solid var(--border-accent);
      border-radius: 12px; width: 100%; max-width: 780px; max-height: 90vh;
      display: flex; flex-direction: column; overflow: hidden;
      box-shadow: 0 20px 50px rgba(0,0,0,0.5);
    ">
      <div style="
        padding: 14px 18px; background: var(--surface-elevated);
        border-bottom: 1px solid var(--border);
        display: flex; justify-content: space-between; align-items: center; gap: 10px;
      ">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <span class="badge primary mono">JSON</span>
          <strong style="font-size: 16.5px;">
            ${isExport ? `Campanha Exportada para IA (${kbLabel} KB • ~${estTokens.toLocaleString("pt-BR")} tokens)` : "Importar Campanha de JSON"}
          </strong>
        </div>
        <button class="icon-btn" onclick="$('campaignJsonModal').remove()">✕</button>
      </div>

      <div style="padding: 16px 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px;">
        <p style="font-size: 13.5px; color: var(--text-muted); line-height: 1.5;">
          ${isExport
            ? "O arquivo .json enxuto (sem retratos em Base64 nem campos vazios) já foi baixado. Copie o conteúdo abaixo para colar direto na sua IA sem estourar o limite de contexto."
            : "Selecione um arquivo .json do seu computador ou cole diretamente o JSON gerado pela IA na caixa abaixo para criar a campanha completa no sistema."}
        </p>

        ${!isExport ? `
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <input type="file" id="campaignJsonFileInput" accept=".json,application/json" style="width:auto; flex:1;" onchange="handleCampaignJsonFileSelect(event)" />
          </div>
        ` : ""}

        <textarea
          id="campaignJsonTextarea"
          rows="16"
          class="mono"
          style="font-size: 12.5px; line-height: 1.45; resize: vertical;"
          placeholder='Cole aqui o JSON da campanha (ex: { "campaign": { "name": "Minha Campanha", "scenes": [...] } })'
        >${esc(initialText)}</textarea>
      </div>

      <div style="
        padding: 12px 18px; background: var(--surface-elevated);
        border-top: 1px solid var(--border);
        display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap;
      ">
        ${isExport ? `
          <button onclick="downloadCampaignJsonFile(true)" title="Inclui retratos, mapas e imagens; vídeos e áudios não são incluídos">↓ Backup completo (sem vídeos e áudios)</button>
          <button class="primary" onclick="copyExportedCampaignJson()">Copiar JSON para IA</button>
          <button onclick="$('campaignJsonModal').remove()">Fechar</button>
        ` : `
          <button onclick="$('campaignJsonModal').remove()">Cancelar</button>
          <button class="primary" onclick="submitImportCampaignJson()">Importar Campanha</button>
        `}
      </div>
    </div>
  `;

  document.body.appendChild(modal);
}

function copyExportedCampaignJson() {
  const ta = $("campaignJsonTextarea");
  if (!ta) return;
  ta.select();
  navigator.clipboard.writeText(ta.value).then(() => {
    alert("JSON enxuto da campanha copiado para a área de transferência!");
  });
}

function handleCampaignJsonFileSelect(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    const ta = $("campaignJsonTextarea");
    if (ta) ta.value = e.target.result || "";
  };
  reader.readAsText(file, "utf-8");
}

function validateImportedRuntimeState(campaign) {
  const combatState = campaign.combat_state;
  if (
    combatState !== undefined &&
    combatState !== null &&
    (
      typeof combatState !== "object" ||
      Array.isArray(combatState) ||
      (
        combatState.participants !== undefined &&
        (
          !Array.isArray(combatState.participants) ||
          combatState.participants.some((participant) =>
            !participant ||
            typeof participant !== "object" ||
            Array.isArray(participant) ||
            (
              participant.conditions !== undefined &&
              (
                !Array.isArray(participant.conditions) ||
                participant.conditions.some((condition) => typeof condition !== "string")
              )
            )
          )
        )
      )
    )
  ) {
    throw new Error("O estado importado do combate é inválido.");
  }

  const termoGames = campaign.termo_games;
  if (termoGames === undefined || termoGames === null) return;
  if (typeof termoGames !== "object" || Array.isArray(termoGames)) {
    throw new Error("Os estados importados do Termo são inválidos.");
  }

  const testIds = new Set();
  (campaign.scenes || []).forEach((scene) => {
    (scene.tests || []).forEach((test) => {
      if (test && test.id !== undefined) testIds.add(String(test.id));
    });
    (scene.pois || []).forEach((poi) => {
      (poi.tests || []).forEach((test) => {
        if (test && test.id !== undefined) testIds.add(String(test.id));
      });
    });
  });
  Object.entries(termoGames).forEach(([testId, game]) => {
    if (!testIds.has(testId)) {
      throw new Error(`O progresso do Termo referencia o teste inexistente ${testId}.`);
    }
    normalizeTermoGame(game);
  });
}

function remapImportedCombatState(combatState, idMaps) {
  if (!combatState) return null;
  const stateCopy = JSON.parse(JSON.stringify(combatState));
  if (!Array.isArray(stateCopy.participants)) stateCopy.participants = [];
  const uidMap = new Map();
  const usedUids = new Set();

  stateCopy.participants = stateCopy.participants.map((participant, index) => {
    const oldUid = participant.uid;
    const sourceType = participant.sourceType;
    if (sourceType === "agent" || sourceType === "npc") {
      const sourceMap = idMaps[sourceType === "agent" ? "agents" : "npcs"] || {};
      const mappedId = sourceMap[String(participant.sourceId)];
      if (mappedId === undefined || mappedId === null) {
        participant.sourceType = "custom";
        participant.sourceId = null;
        participant.uid = `custom_import_${index}`;
      } else {
        participant.sourceId = mappedId;
        participant.uid = `${sourceType}_${mappedId}`;
      }
    }
    if (typeof participant.uid !== "string" || !participant.uid) {
      participant.uid = `custom_import_${index}`;
    }
    if (!Array.isArray(participant.conditions)) participant.conditions = [];
    if (usedUids.has(participant.uid)) {
      throw new Error("O combate importado contém participantes com identificadores repetidos.");
    }
    usedUids.add(participant.uid);
    if (typeof oldUid === "string") uidMap.set(oldUid, participant.uid);
    return participant;
  });
  stateCopy.activeUid =
    typeof stateCopy.activeUid === "string"
      ? uidMap.get(stateCopy.activeUid) || null
      : null;
  return stateCopy;
}

function remapImportedTermoGames(termoGames, testIdMap) {
  if (!termoGames) return {};
  const remapped = {};
  Object.entries(termoGames).forEach(([oldTestId, game]) => {
    const newTestId = testIdMap[String(oldTestId)];
    if (newTestId === undefined || newTestId === null) {
      throw new Error(`Não foi possível remapear o progresso do teste ${oldTestId}.`);
    }
    remapped[newTestId] = normalizeTermoGame(game);
  });
  return remapped;
}

async function submitImportCampaignJson() {
  const ta = $("campaignJsonTextarea");
  if (!ta || !ta.value.trim()) {
    alert("Cole um JSON válido ou selecione um arquivo .json antes de importar.");
    return;
  }

  let parsed;
  try {
    parsed = JSON.parse(ta.value.trim());
  } catch (err) {
    alert("Erro de sintaxe no JSON: " + err.message);
    return;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    alert("O JSON da campanha deve conter um objeto.");
    return;
  }
  const importCampaign =
    parsed.campaign && typeof parsed.campaign === "object"
      ? parsed.campaign
      : parsed;
  if (Array.isArray(importCampaign)) {
    alert("A seção da campanha no JSON deve ser um objeto.");
    return;
  }
  try {
    validateImportedRuntimeState(importCampaign);
  } catch (error) {
    alert("Não foi possível importar os dados de sessão: " + error.message);
    return;
  }

  const res = await api("/api/campaigns/import", "POST", parsed);
  if (res && res.error) {
    alert("Erro ao importar: " + res.error);
    return;
  }

  const modal = $("campaignJsonModal");
  if (modal) modal.remove();

  let runtimeRestoreError = null;
  if (res && res.id) {
    state.activeCampaignId = res.id;
    state.activeSceneId = null;
    state.activeStepId = null;
    try {
      const idMaps = res.id_maps || {};
      const combatState = remapImportedCombatState(
        importCampaign.combat_state,
        idMaps
      );
      if (combatState) {
        state.combatByCampaign[res.id] = combatState;
        localStorage.setItem(`em_combat_${res.id}`, JSON.stringify(combatState));
      }

      const termoGames = remapImportedTermoGames(
        importCampaign.termo_games,
        idMaps.tests || {}
      );
      if (Object.keys(termoGames).length) {
        Object.assign(state.termoGames, termoGames);
        localStorage.setItem(`em_termo_${res.id}`, JSON.stringify(termoGames));
      }
    } catch (error) {
      console.error("Falha ao restaurar o estado de sessão importado:", error);
      runtimeRestoreError = error;
    }
  }
  await loadAllData();
  alert(
    runtimeRestoreError
      ? `Campanha importada, mas o estado de sessão não foi restaurado: ${runtimeRestoreError.message}`
      : "Campanha importada com sucesso!"
  );
}

// =========================================================================
// AUTENTICAÇÃO MESTRE / JOGADOR & CONVITES
// =========================================================================
function showAuthGate(visible, errorMessage = "") {
  const overlay = $("authGateOverlay");
  if (overlay) {
    overlay.classList.toggle("hidden", !visible);
  }
  const errBox = $("authGateError");
  if (errBox) {
    if (errorMessage) {
      errBox.textContent = errorMessage;
      errBox.classList.remove("hidden");
    } else {
      errBox.textContent = "";
      errBox.classList.add("hidden");
    }
  }
}

function updateAuthSubmitLabel() {
  const submitBtn = $("authSubmitBtn");
  if (!submitBtn || submitBtn.disabled) return;
  const isRegister = state.authMode === "register";
  const roleLabel = state.authSelectedRole === "player" ? "Jogador" : "Mestre";
  submitBtn.textContent = isRegister
    ? `Criar conta como ${roleLabel}`
    : `Entrar como ${roleLabel}`;
}

function setAuthMode(mode) {
  const normalized = mode === "register" ? "register" : "login";
  state.authMode = normalized;
  const loginBtn = $("authModeLoginBtn");
  const registerBtn = $("authModeRegisterBtn");
  if (loginBtn) {
    loginBtn.classList.toggle("active", normalized === "login");
    loginBtn.setAttribute("aria-selected", String(normalized === "login"));
  }
  if (registerBtn) {
    registerBtn.classList.toggle("active", normalized === "register");
    registerBtn.setAttribute("aria-selected", String(normalized === "register"));
  }
  const displayField = $("authDisplayNameField");
  if (displayField) {
    displayField.classList.toggle("hidden", normalized !== "register");
  }
  const passwordInput = $("authPasswordInput");
  if (passwordInput) {
    passwordInput.setAttribute(
      "autocomplete",
      normalized === "register" ? "new-password" : "current-password"
    );
  }
  showAuthGate(true, "");
  updateAuthSubmitLabel();
}

function selectLoginRole(role) {
  const normalized = role === "player" ? "player" : "mestre";
  state.authSelectedRole = normalized;
  const mestreBtn = $("authRoleMestreBtn");
  const playerBtn = $("authRolePlayerBtn");
  if (mestreBtn) {
    mestreBtn.classList.toggle("active", normalized === "mestre");
    mestreBtn.setAttribute("aria-pressed", String(normalized === "mestre"));
  }
  if (playerBtn) {
    playerBtn.classList.toggle("active", normalized === "player");
    playerBtn.setAttribute("aria-pressed", String(normalized === "player"));
  }
  updateAuthSubmitLabel();
}

async function submitAuthForm(event) {
  if (event) event.preventDefault();
  const submitBtn = $("authSubmitBtn");
  const usernameInput = $("authUsernameInput");
  const displayNameInput = $("authDisplayNameInput");
  const passwordInput = $("authPasswordInput");
  const username = String(usernameInput ? usernameInput.value : "").trim();
  const displayName = String(displayNameInput ? displayNameInput.value : "").trim();
  const password = String(passwordInput ? passwordInput.value : "");
  const role = state.authSelectedRole === "player" ? "player" : "mestre";
  const isRegister = state.authMode === "register";

  if (!username) {
    showAuthGate(true, "Informe seu nome de usuário.");
    if (usernameInput) usernameInput.focus();
    return;
  }
  if (!password) {
    showAuthGate(true, "Informe sua senha.");
    if (passwordInput) passwordInput.focus();
    return;
  }
  if (isRegister && password.length < 6) {
    showAuthGate(true, "A senha deve ter pelo menos 6 caracteres.");
    if (passwordInput) passwordInput.focus();
    return;
  }

  showAuthGate(true, "");
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = isRegister ? "Criando conta..." : "Entrando...";
  }
  try {
    if (isRegister) {
      await EscudoAuth.registerWithPassword({
        username,
        password,
        displayName,
        role
      });
    } else {
      await EscudoAuth.loginWithPassword({
        username,
        password,
        role
      });
    }
    if (passwordInput) passwordInput.value = "";
  } catch (error) {
    showAuthGate(true, error?.message || "Não foi possível autenticar. Tente novamente.");
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      updateAuthSubmitLabel();
    }
  }
}

function resetClientDataOnSignOut() {
  state.authUser = null;
  state.viewAsPlayer = false;
  state.campaigns = [];
  state.scenes = [];
  state.scene_links = [];
  state.scene_media = [];
  state.campaign_sounds = [];
  state.scene_steps = [];
  state.pois = [];
  state.tests = [];
  state.npcs = [];
  state.npc_step_appearances = [];
  state.items = [];
  state.item_tests = [];
  state.agents = [];
  state.board_tokens = [];
  state.board_markers = [];
  state.boardSceneAssets = {};
  state.activeCampaignId = null;
  state.activeSceneId = null;
  state.activeStepId = null;
  cancelAllInlineForms(true);
}

function handleUnauthorizedSession(message = "") {
  resetClientDataOnSignOut();
  renderAll();
  showAuthGate(true, message || "Sessão expirada. Entre novamente para continuar.");
}

async function logoutPortal() {
  await EscudoAuth.signOutUser();
  if ($("authPasswordInput")) $("authPasswordInput").value = "";
  if ($("authDisplayNameInput")) $("authDisplayNameInput").value = "";
  resetClientDataOnSignOut();
  renderAll();
  showAuthGate(true, "");
}

async function switchActiveAccountRole() {
  if (!state.authUser) return;
  const nextRole = state.authUser.role === "mestre" ? "player" : "mestre";
  const res = await EscudoAuth.switchRole(nextRole);
  state.authUser = res.user;
  state.viewAsPlayer = nextRole === "player";
  await loadAllData();
}

async function toggleViewAsPlayer() {
  if (!state.authUser || state.authUser.role !== "mestre") return;
  state.viewAsPlayer = !state.viewAsPlayer;
  await loadAllData();
}

async function joinCampaignByCode(inputId = "joinCampaignCodeInput") {
  const input = $(inputId);
  const code = (input ? input.value : "").trim().toUpperCase();
  if (!code) {
    alert("Informe o código de convite da campanha.");
    return;
  }
  try {
    const res = await api("/api/campaigns/join", "POST", { invite_code: code });
    if (input) input.value = "";
    const drawer = $("playerJoinDrawer");
    if (drawer) drawer.classList.add("hidden");
    const joinBtn = $("toggleJoinCampaignBtn");
    if (joinBtn) joinBtn.classList.remove("active");
    if (res && res.campaign_id) {
      state.activeCampaignId = res.campaign_id;
    }
    await loadAllData();
  } catch (error) {
    alert(error.message || "Não foi possível entrar na campanha.");
  }
}

async function copyCampaignInviteCode() {
  const camp = getActiveCampaign();
  if (!camp || !camp.invite_code) return;
  try {
    await navigator.clipboard.writeText(camp.invite_code);
    const btn = $("copyInviteCodeBtn");
    if (btn) {
      btn.textContent = "Copiado!";
      window.setTimeout(() => {
        if ($("copyInviteCodeBtn")) $("copyInviteCodeBtn").textContent = "Copiar";
      }, 1500);
    }
  } catch {
    alert(`Código de convite: ${camp.invite_code}`);
  }
}

async function rotateCampaignInviteCode() {
  const camp = getActiveCampaign();
  if (!camp) return;
  if (!confirm("Gerar um novo código de convite invalidará o código anterior para novos acessos. Continuar?")) {
    return;
  }
  const res = await api(`/api/campaigns/${camp.id}/rotate_invite`, "POST", {});
  if (res && res.invite_code) {
    camp.invite_code = res.invite_code;
    renderSidebar();
  }
}

async function saveAgentPlayerEmail(agentId, rawEmail) {
  const cleanEmail = String(rawEmail || "").trim().toLowerCase();
  await api(`/api/agents/${agentId}`, "PUT", { player_email: cleanEmail });
  await loadAllData();
}

// =========================================================================
// LISTENERS INICIAIS
// =========================================================================
$("themeSelect").onchange = (e) => {
  document.body.className = e.target.value;
};

$("campaignFilterInput").oninput = (e) => {
  state.campaignFilter = e.target.value;
  renderAll();
};
$("campaignSortSelect").onchange = (e) => {
  state.campaignSort = e.target.value;
  renderAll();
};
$("campaignSelect").onchange = (e) => {
  state.activeCampaignId = Number(e.target.value) || null;
  const scenes = getFilteredCampaignScenes();
  state.activeSceneId = scenes.length ? scenes[0].id : null;
  state.activeStepId = null;
  state.selectedSheetFilter = "all";
  renderAll();
};

$("sceneFilterInput").oninput = (e) => {
  state.sceneFilter = e.target.value;
  renderSidebar();
};
$("sceneSortSelect").onchange = (e) => {
  state.sceneSort = e.target.value;
  renderSidebar();
};

$("newCampaignBtn").onclick = createCampaign;
$("renameCampaignBtn").onclick = renameCampaign;
$("deleteCampaignBtn").onclick = deleteCampaign;
$("newSceneBtn").onclick = createScene;
$("toggleDiceBtn").onclick = toggleDiceSidebar;

function initAuthPortal() {
  setAuthMode(state.authMode || "login");
  selectLoginRole(state.authSelectedRole || "mestre");
  if (typeof EscudoAuth === "undefined") {
    showAuthGate(true, "Serviço de autenticação não carregado.");
    return;
  }

  let syncGeneration = 0;
  EscudoAuth.onAuthChange(async (authUser, token) => {
    const gen = ++syncGeneration;
    if (!authUser || !token) {
      resetClientDataOnSignOut();
      state.authReady = true;
      renderAll();
      showAuthGate(true, "");
      return;
    }

    try {
      const sessionRes = await api("/api/auth/me");
      if (gen !== syncGeneration) return;
      state.authUser = sessionRes.user;
      state.authReady = true;
      state.viewAsPlayer = state.authUser.role === "player";
      selectLoginRole(state.authUser.role);
      showAuthGate(false, "");
      await loadAllData();
    } catch (error) {
      if (gen !== syncGeneration) return;
      showAuthGate(true, error.message || "Falha ao autenticar sessão no servidor.");
    }
  });
}

initAuthPortal();
