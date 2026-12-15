import crypto from 'node:crypto';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  agents,
  boardMarkers,
  boardTokens,
  campaignMembers,
  campaignSoundChunks,
  campaignSounds,
  campaigns,
  items,
  itemTests,
  npcs,
  npcStepAppearances,
  pois,
  sceneLinks,
  sceneMedia,
  sceneMediaChunks,
  scenes,
  sceneSteps,
  tests,
} from './schema.ts';
import type { DbUser, PortalRole } from './users.ts';
import {
  HttpError,
  isPlainObject,
  MAX_STREAMED_VIDEO_BYTES,
  normalizeBoardOffset,
  normalizeBoolean,
  normalizeCoordinate,
  normalizeGridSize,
  normalizeId,
  normalizeImageData,
  normalizeInt,
  normalizeOptionalId,
  normalizeSceneMedia,
  validSoundSignature,
  validVideoSignature,
  VIDEO_CHUNK_BYTES,
} from '../validation.ts';

export const ALLOWED_TABLES = new Set([
  'campaigns',
  'scenes',
  'scene_links',
  'scene_steps',
  'pois',
  'tests',
  'npcs',
  'items',
  'agents',
  'board_tokens',
  'board_markers',
]);

const TABLE_COLUMNS: Record<string, Set<string>> = {
  campaigns: new Set(['name', 'season_mechanics', 'general_notes']),
  scenes: new Set([
    'position',
    'title',
    'narration',
    'gm_notes',
    'flow_x',
    'flow_y',
    'map_image_data',
    'grid_enabled',
    'grid_size',
    'snap_to_grid',
  ]),
  scene_links: new Set(['campaign_id', 'from_scene_id', 'to_scene_id', 'label']),
  scene_steps: new Set(['scene_id', 'position', 'title', 'narration', 'gm_notes', 'completed']),
  pois: new Set(['scene_id', 'step_id', 'poi_type', 'title', 'skill', 'dt', 'info', 'discovered', 'is_hidden']),
  tests: new Set([
    'scene_id',
    'step_id',
    'poi_id',
    'situation',
    'action_description',
    'mechanic_key',
    'mechanic_name',
    'attribute',
    'skill',
    'dt',
    'mechanic_rules',
    'success_outcome',
    'failure_outcome',
  ]),
  npcs: new Set([
    'scene_id',
    'name',
    'role',
    'element',
    'location',
    'description',
    'hp_current',
    'hp_max',
    'pd_current',
    'pd_max',
    'rd',
    'attr_fisico',
    'attr_mente',
    'attr_emocao',
    'skills_json',
    'stats',
    'actions',
  ]),
  items: new Set(['scene_id', 'poi_id', 'name', 'category', 'description', 'collected']),
  agents: new Set([
    'campaign_id',
    'player_email',
    'name',
    'accent_color',
    'soft_color',
    'portrait_data',
    'data_json',
  ]),
  board_tokens: new Set(['scene_id', 'entity_type', 'entity_id', 'x', 'y', 'image_data', 'locked', 'is_hidden', 'image_position']),
  board_markers: new Set(['scene_id', 'target_type', 'target_id', 'x', 'y', 'label', 'locked', 'is_hidden']),
};

function generateInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let code = '';
  for (let i = 0; i < 8; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return code;
}

function wrapDbError(context: string, err: unknown): never {
  if (err instanceof HttpError) {
    throw err;
  }
  console.error(`Database error (${context}):`, err);
  throw new Error('Falha interna ao acessar os dados no servidor.', { cause: err });
}

type DbExecutor = Pick<typeof db, 'select' | 'insert' | 'update' | 'delete'>;

async function getCampaignAccess(
  campaignId: number,
  user: DbUser,
  exec: DbExecutor = db,
): Promise<{ campaign: typeof campaigns.$inferSelect; isOwner: boolean; isMember: boolean }> {
  const [campaign] = await exec.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
  if (!campaign) {
    throw new HttpError(404, 'Campanha não encontrada.');
  }
  const isOwner = campaign.ownerUserId === user.id;
  if (isOwner) {
    return { campaign, isOwner: true, isMember: true };
  }
  const [membership] = await exec
    .select()
    .from(campaignMembers)
    .where(and(eq(campaignMembers.campaignId, campaignId), eq(campaignMembers.userId, user.id)))
    .limit(1);
  if (!membership) {
    throw new HttpError(403, 'Você não tem permissão para acessar esta campanha.');
  }
  return { campaign, isOwner: false, isMember: true };
}

async function requireCampaignOwner(
  campaignId: number,
  user: DbUser,
  exec: DbExecutor = db,
): Promise<typeof campaigns.$inferSelect> {
  const access = await getCampaignAccess(campaignId, user, exec);
  if (!access.isOwner) {
    throw new HttpError(403, 'Apenas o Mestre proprietário da campanha pode realizar esta ação.');
  }
  return access.campaign;
}

async function getSceneWithAccess(
  sceneId: number,
  user: DbUser,
  requireOwner = false,
  exec: DbExecutor = db,
) {
  const [scene] = await exec.select().from(scenes).where(eq(scenes.id, sceneId)).limit(1);
  if (!scene) {
    throw new HttpError(404, 'Cena não encontrada.');
  }
  if (requireOwner) {
    await requireCampaignOwner(scene.campaignId, user, exec);
  } else {
    await getCampaignAccess(scene.campaignId, user, exec);
  }
  return scene;
}

async function validateStepScene(
  sceneId: number,
  stepId: unknown,
  required = false,
  exec: DbExecutor = db,
): Promise<number | null> {
  const normalized = normalizeOptionalId(stepId, 'Etapa');
  if (normalized === null) {
    if (required) {
      throw new HttpError(400, 'Selecione uma etapa para este registro.');
    }
    return null;
  }
  const [step] = await exec.select().from(sceneSteps).where(eq(sceneSteps.id, normalized)).limit(1);
  if (!step || step.sceneId !== sceneId) {
    throw new HttpError(400, 'A etapa selecionada não pertence a esta cena.');
  }
  return normalized;
}

async function validatePoiScene(
  sceneId: number,
  poiId: unknown,
  required = false,
  exec: DbExecutor = db,
): Promise<typeof pois.$inferSelect | null> {
  const normalized = normalizeOptionalId(poiId, 'Ponto de interesse');
  if (normalized === null) {
    if (required) {
      throw new HttpError(400, 'Vincule este registro a um ponto de interesse.');
    }
    return null;
  }
  const [poi] = await exec.select().from(pois).where(eq(pois.id, normalized)).limit(1);
  if (!poi || poi.sceneId !== sceneId) {
    throw new HttpError(400, 'O ponto de interesse selecionado não pertence a esta cena.');
  }
  if (poi.stepId !== null && poi.stepId !== undefined) {
    await validateStepScene(sceneId, poi.stepId, false, exec);
  }
  return poi;
}

async function validateTestRelations(
  sceneId: number,
  stepId: unknown,
  poiId: unknown,
  required = false,
  exec: DbExecutor = db,
) {
  const validStepId = await validateStepScene(sceneId, stepId, required, exec);
  const poi = await validatePoiScene(sceneId, poiId, required, exec);
  if (poi !== null && validStepId !== null && poi.stepId !== validStepId) {
    throw new HttpError(400, 'A etapa do teste deve ser a mesma do ponto de interesse.');
  }
  if (required && poi !== null && poi.stepId !== validStepId) {
    throw new HttpError(400, 'Vincule o teste à etapa do ponto de interesse.');
  }
  return { stepId: validStepId, poi };
}

async function validateItemTestIds(
  sceneId: number,
  poiId: number | null,
  testIds: unknown,
  exec: DbExecutor = db,
): Promise<number[]> {
  if (!Array.isArray(testIds)) {
    throw new HttpError(400, 'Os testes do item devem ser enviados como uma lista.');
  }
  if (testIds.length === 0) return [];
  const poi = await validatePoiScene(sceneId, poiId, true, exec);
  const validated: number[] = [];
  for (const val of testIds) {
    const testId = normalizeId(val, 'Teste');
    if (validated.includes(testId)) continue;
    const [testRow] = await exec.select().from(tests).where(eq(tests.id, testId)).limit(1);
    if (!testRow || testRow.sceneId !== sceneId || testRow.poiId !== poi!.id) {
      throw new HttpError(400, 'Cada teste vinculado ao item deve pertencer ao mesmo ponto de interesse.');
    }
    validated.push(testId);
  }
  return validated;
}

async function replaceItemTests(itemId: number, testIds: number[], exec: DbExecutor = db) {
  await exec.delete(itemTests).where(eq(itemTests.itemId, itemId));
  if (testIds.length > 0) {
    await exec.insert(itemTests).values(testIds.map((testId) => ({ itemId, testId })));
  }
}

async function validateNpcStepIds(
  sceneId: number,
  stepIds: unknown,
  exec: DbExecutor = db,
): Promise<number[]> {
  if (stepIds === null || stepIds === undefined) return [];
  if (!Array.isArray(stepIds)) {
    throw new HttpError(400, 'As etapas do NPC devem ser enviadas como uma lista.');
  }
  const validated: number[] = [];
  for (const val of stepIds) {
    const stepId = await validateStepScene(sceneId, val, true, exec);
    if (stepId !== null && !validated.includes(stepId)) {
      validated.push(stepId);
    }
  }
  return validated;
}

async function replaceNpcStepAppearances(
  npcId: number,
  sceneId: number,
  stepIds: number[],
  mode: string | null = null,
  exec: DbExecutor = db,
) {
  const resolvedMode = mode || (stepIds.length > 0 ? 'steps' : 'scene');
  if (!['scene', 'steps'].includes(resolvedMode) || (resolvedMode === 'scene' && stepIds.length > 0)) {
    throw new HttpError(400, 'O modo de presença do NPC é inválido.');
  }
  await exec.delete(npcStepAppearances).where(eq(npcStepAppearances.npcId, npcId));
  if (stepIds.length > 0) {
    await exec.insert(npcStepAppearances).values(stepIds.map((stepId) => ({ npcId, stepId })));
  }
  await exec
    .update(npcs)
    .set({ appearanceMode: resolvedMode })
    .where(and(eq(npcs.id, npcId), eq(npcs.sceneId, sceneId)));
}

async function validateBoardToken(
  sceneIdVal: unknown,
  entityType: unknown,
  entityIdVal: unknown,
  exec: DbExecutor = db,
) {
  const sceneId = normalizeId(sceneIdVal, 'Cena');
  const entityId = normalizeId(entityIdVal, 'Ficha');
  if (entityType !== 'agent' && entityType !== 'npc') {
    throw new HttpError(400, 'O tipo de ficha do token é inválido.');
  }
  const [scene] = await exec.select().from(scenes).where(eq(scenes.id, sceneId)).limit(1);
  if (!scene) {
    throw new HttpError(400, 'A ficha selecionada não pertence à cena ou campanha.');
  }
  if (entityType === 'agent') {
    const [agent] = await exec.select().from(agents).where(eq(agents.id, entityId)).limit(1);
    if (!agent || agent.campaignId !== scene.campaignId) {
      throw new HttpError(400, 'A ficha selecionada não pertence à cena ou campanha.');
    }
  } else {
    const [npc] = await exec.select().from(npcs).where(eq(npcs.id, entityId)).limit(1);
    if (!npc || npc.sceneId !== sceneId) {
      throw new HttpError(400, 'A ficha selecionada não pertence à cena ou campanha.');
    }
  }
  return { sceneId, entityId, scene };
}

async function validateBoardMarker(
  sceneIdVal: unknown,
  targetType: unknown,
  targetIdVal: unknown,
  exec: DbExecutor = db,
) {
  const sceneId = normalizeId(sceneIdVal, 'Cena');
  const targetId = normalizeId(targetIdVal, 'Conteúdo');
  const [scene] = await exec.select().from(scenes).where(eq(scenes.id, sceneId)).limit(1);
  if (!scene) {
    throw new HttpError(400, 'O conteúdo selecionado não pertence à mesma cena ou campanha.');
  }
  if (targetType === 'scene') {
    const [targetScene] = await exec.select().from(scenes).where(eq(scenes.id, targetId)).limit(1);
    if (!targetScene || targetScene.id === scene.id || targetScene.campaignId !== scene.campaignId) {
      throw new HttpError(400, 'O conteúdo selecionado não pertence à mesma cena ou campanha.');
    }
  } else if (targetType === 'poi') {
    const [poi] = await exec.select().from(pois).where(eq(pois.id, targetId)).limit(1);
    if (!poi || poi.sceneId !== sceneId) {
      throw new HttpError(400, 'O conteúdo selecionado não pertence à mesma cena ou campanha.');
    }
  } else if (targetType === 'item') {
    const [item] = await exec.select().from(items).where(eq(items.id, targetId)).limit(1);
    if (!item || item.sceneId !== sceneId) {
      throw new HttpError(400, 'O conteúdo selecionado não pertence à mesma cena ou campanha.');
    }
  } else {
    throw new HttpError(400, 'O tipo de conteúdo do marcador é inválido.');
  }
  return { sceneId, targetId, scene };
}

function isUserAssignedToAgent(agent: typeof agents.$inferSelect, user: DbUser): boolean {
  if (agent.playerUserId !== null && agent.playerUserId === user.id) {
    return true;
  }
  const assigned = agent.playerEmail?.trim().toLowerCase() || '';
  if (!assigned) return false;
  const identifiers = [user.username, user.email]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);
  return identifiers.includes(assigned);
}

export async function fetchAllDataForUser(user: DbUser, viewAs?: PortalRole) {
  try {
    const ownedCampaigns = await db
      .select()
      .from(campaigns)
      .where(eq(campaigns.ownerUserId, user.id))
      .orderBy(asc(campaigns.id));

    const memberLinks = await db
      .select()
      .from(campaignMembers)
      .where(eq(campaignMembers.userId, user.id));

    const ownedIds = new Set(ownedCampaigns.map((c) => c.id));
    const joinedIds = memberLinks
      .map((m) => m.campaignId)
      .filter((id) => !ownedIds.has(id));

    const joinedCampaigns =
      joinedIds.length > 0
        ? await db.select().from(campaigns).where(inArray(campaigns.id, joinedIds)).orderBy(asc(campaigns.id))
        : [];

    const allAccessibleCampaigns = [...ownedCampaigns, ...joinedCampaigns];
    if (allAccessibleCampaigns.length === 0) {
      return {
        campaigns: [],
        scenes: [],
        scene_links: [],
        scene_media: [],
        campaign_sounds: [],
        scene_steps: [],
        pois: [],
        tests: [],
        npcs: [],
        npc_step_appearances: [],
        items: [],
        item_tests: [],
        agents: [],
        board_tokens: [],
        board_markers: [],
      };
    }

    const campaignIds = allAccessibleCampaigns.map((c) => c.id);
    const forcePlayerMask = viewAs === 'player';

    // Determine effective GM vs Player visibility per campaign
    const ownerCampaignIdSet = new Set(
      forcePlayerMask ? [] : ownedCampaigns.map((c) => c.id),
    );

    const [
      sceneRows,
      linkRows,
      soundRows,
      agentRows,
    ] = await Promise.all([
      db.select().from(scenes).where(inArray(scenes.campaignId, campaignIds)).orderBy(asc(scenes.position), asc(scenes.id)),
      db.select().from(sceneLinks).where(inArray(sceneLinks.campaignId, campaignIds)).orderBy(asc(sceneLinks.id)),
      db.select({ id: campaignSounds.id, campaignId: campaignSounds.campaignId, title: campaignSounds.title }).from(campaignSounds).where(inArray(campaignSounds.campaignId, campaignIds)).orderBy(asc(campaignSounds.id)),
      db.select().from(agents).where(inArray(agents.campaignId, campaignIds)).orderBy(asc(agents.id)),
    ]);

    const sceneIds = sceneRows.map((s) => s.id);
    const sceneToCampaign = new Map(sceneRows.map((s) => [s.id, s.campaignId]));

    let mediaRows: Array<{ id: number; sceneId: number; title: string; kind: string }> = [];
    let stepRows: Array<typeof sceneSteps.$inferSelect> = [];
    let poiRows: Array<typeof pois.$inferSelect> = [];
    let testRows: Array<typeof tests.$inferSelect> = [];
    let npcRows: Array<typeof npcs.$inferSelect> = [];
    let itemRows: Array<typeof items.$inferSelect> = [];
    let tokenRows: Array<{
      id: number;
      sceneId: number;
      entityType: string;
      entityId: number;
      x: number;
      y: number;
      hasCustomImage: number;
      locked: number;
      isHidden: number;
      imagePosition: string;
    }> = [];
    let markerRows: Array<typeof boardMarkers.$inferSelect> = [];

    if (sceneIds.length > 0) {
      [mediaRows, stepRows, poiRows, testRows, npcRows, itemRows, tokenRows, markerRows] =
        await Promise.all([
          db.select({ id: sceneMedia.id, sceneId: sceneMedia.sceneId, title: sceneMedia.title, kind: sceneMedia.kind }).from(sceneMedia).where(inArray(sceneMedia.sceneId, sceneIds)).orderBy(asc(sceneMedia.id)),
          db.select().from(sceneSteps).where(inArray(sceneSteps.sceneId, sceneIds)).orderBy(asc(sceneSteps.position), asc(sceneSteps.id)),
          db.select().from(pois).where(inArray(pois.sceneId, sceneIds)).orderBy(asc(pois.id)),
          db.select().from(tests).where(inArray(tests.sceneId, sceneIds)).orderBy(asc(tests.id)),
          db.select().from(npcs).where(inArray(npcs.sceneId, sceneIds)).orderBy(asc(npcs.id)),
          db.select().from(items).where(inArray(items.sceneId, sceneIds)).orderBy(asc(items.id)),
          db
            .select({
              id: boardTokens.id,
              sceneId: boardTokens.sceneId,
              entityType: boardTokens.entityType,
              entityId: boardTokens.entityId,
              x: boardTokens.x,
              y: boardTokens.y,
              hasCustomImage: sql<number>`CASE WHEN ${boardTokens.imageData} <> '' THEN 1 ELSE 0 END`,
              locked: boardTokens.locked,
              isHidden: boardTokens.isHidden,
              imagePosition: boardTokens.imagePosition,
            })
            .from(boardTokens)
            .where(inArray(boardTokens.sceneId, sceneIds))
            .orderBy(asc(boardTokens.id)),
          db.select().from(boardMarkers).where(inArray(boardMarkers.sceneId, sceneIds)).orderBy(asc(boardMarkers.id)),
        ]);
    }

    const npcIds = npcRows.map((n) => n.id);
    const itemIds = itemRows.map((i) => i.id);

    const [npcAppRows, itemTestRows] = await Promise.all([
      npcIds.length > 0
        ? db.select().from(npcStepAppearances).where(inArray(npcStepAppearances.npcId, npcIds)).orderBy(asc(npcStepAppearances.npcId), asc(npcStepAppearances.stepId))
        : Promise.resolve([]),
      itemIds.length > 0
        ? db.select().from(itemTests).where(inArray(itemTests.itemId, itemIds)).orderBy(asc(itemTests.itemId), asc(itemTests.testId))
        : Promise.resolve([]),
    ]);

    const visiblePois = poiRows.filter((p) => {
      const campId = sceneToCampaign.get(p.sceneId)!;
      const isGm = ownerCampaignIdSet.has(campId);
      if (!isGm && p.isHidden === 1) return false;
      return isGm || p.discovered === 1;
    });
    const visiblePoiIdSet = new Set(visiblePois.map((p) => p.id));

    const visibleTests = testRows.filter((t) => {
      const campId = sceneToCampaign.get(t.sceneId)!;
      if (ownerCampaignIdSet.has(campId)) return true;
      return t.poiId !== null && visiblePoiIdSet.has(t.poiId);
    });
    const visibleTestIdSet = new Set(visibleTests.map((t) => t.id));

    const visibleItems = itemRows.filter((i) => {
      const campId = sceneToCampaign.get(i.sceneId)!;
      return ownerCampaignIdSet.has(campId) || i.collected === 1;
    });
    const visibleItemIdSet = new Set(visibleItems.map((i) => i.id));

    const visibleMarkers = markerRows.filter((m) => {
      const campId = sceneToCampaign.get(m.sceneId)!;
      const isGm = ownerCampaignIdSet.has(campId);
      if (!isGm && m.isHidden === 1) return false;
      if (isGm) return true;
      if (m.targetType === 'poi') return visiblePoiIdSet.has(m.targetId);
      if (m.targetType === 'item') return visibleItemIdSet.has(m.targetId);
      return true;
    });

    const visibleTokens = tokenRows.filter((t) => {
      const campId = sceneToCampaign.get(t.sceneId)!;
      const isGm = ownerCampaignIdSet.has(campId);
      if (!isGm && t.isHidden === 1) return false;
      return true;
    });

    return {
      campaigns: allAccessibleCampaigns.map((c) => {
        const isGm = ownerCampaignIdSet.has(c.id);
        return {
          id: c.id,
          name: c.name,
          invite_code: isGm ? c.inviteCode : '',
          owner_user_id: c.ownerUserId,
          is_owner: ownedIds.has(c.id),
          member_role: isGm ? 'mestre' : 'player',
          season_mechanics: c.seasonMechanics,
          general_notes: isGm ? c.generalNotes : '',
          created_at: c.createdAt.toISOString(),
        };
      }),
      scenes: sceneRows.map((s) => {
        const isGm = ownerCampaignIdSet.has(s.campaignId);
        return {
          id: s.id,
          campaign_id: s.campaignId,
          position: s.position,
          title: s.title,
          narration: s.narration,
          gm_notes: isGm ? s.gmNotes : '',
          flow_x: s.flowX,
          flow_y: s.flowY,
          grid_enabled: s.gridEnabled,
          grid_size: s.gridSize,
          snap_to_grid: s.snapToGrid,
          has_map: s.mapImageData ? 1 : 0,
        };
      }),
      scene_links: linkRows.map((l) => ({
        id: l.id,
        campaign_id: l.campaignId,
        from_scene_id: l.fromSceneId,
        to_scene_id: l.toSceneId,
        label: l.label,
      })),
      scene_media: mediaRows.map((m) => ({
        id: m.id,
        scene_id: m.sceneId,
        title: m.title,
        kind: m.kind,
      })),
      campaign_sounds: soundRows.map((s) => ({
        id: s.id,
        campaign_id: s.campaignId,
        title: s.title,
      })),
      scene_steps: stepRows.map((st) => {
        const campId = sceneToCampaign.get(st.sceneId)!;
        const isGm = ownerCampaignIdSet.has(campId);
        return {
          id: st.id,
          scene_id: st.sceneId,
          position: st.position,
          title: st.title,
          narration: st.narration,
          gm_notes: isGm ? st.gmNotes : '',
          completed: st.completed,
        };
      }),
      pois: visiblePois.map((p) => {
        const campId = sceneToCampaign.get(p.sceneId)!;
        const isGm = ownerCampaignIdSet.has(campId);
        return {
          id: p.id,
          scene_id: p.sceneId,
          step_id: p.stepId,
          poi_type: p.poiType,
          title: p.title,
          skill: p.skill,
          dt: p.dt,
          info: p.info,
          discovered: p.discovered,
          is_hidden: isGm ? p.isHidden : 0,
        };
      }),
      tests: visibleTests.map((t) => {
        const campId = sceneToCampaign.get(t.sceneId)!;
        const isGm = ownerCampaignIdSet.has(campId);
        return {
          id: t.id,
          scene_id: t.sceneId,
          step_id: t.stepId,
          poi_id: t.poiId,
          situation: t.situation,
          action_description: t.actionDescription,
          mechanic_key: t.mechanicKey,
          mechanic_name: t.mechanicName,
          attribute: t.attribute,
          skill: t.skill,
          dt: isGm ? t.dt : 0,
          mechanic_rules: isGm ? t.mechanicRules : '',
          success_outcome: isGm ? t.successOutcome : '',
          failure_outcome: isGm ? t.failureOutcome : '',
        };
      }),
      npcs: npcRows.map((n) => {
        const campId = sceneToCampaign.get(n.sceneId)!;
        const isGm = ownerCampaignIdSet.has(campId);
        return {
          id: n.id,
          scene_id: n.sceneId,
          appearance_mode: n.appearanceMode,
          name: n.name,
          role: n.role,
          element: n.element,
          location: n.location,
          description: n.description,
          hp_current: isGm ? n.hpCurrent : 0,
          hp_max: isGm ? n.hpMax : 0,
          pd_current: isGm ? n.pdCurrent : 0,
          pd_max: isGm ? n.pdMax : 0,
          rd: isGm ? n.rd : 0,
          attr_fisico: isGm ? n.attrFisico : 4,
          attr_mente: isGm ? n.attrMente : 4,
          attr_emocao: isGm ? n.attrEmocao : 4,
          skills_json: isGm ? n.skillsJson : '{}',
          stats: isGm ? n.stats : '',
          actions: isGm ? n.actions : '',
        };
      }),
      npc_step_appearances: npcAppRows.map((a) => ({
        npc_id: a.npcId,
        step_id: a.stepId,
      })),
      items: visibleItems.map((i) => ({
        id: i.id,
        scene_id: i.sceneId,
        poi_id: i.poiId,
        name: i.name,
        category: i.category,
        description: i.description,
        collected: i.collected,
      })),
      item_tests: itemTestRows
        .filter((l) => visibleItemIdSet.has(l.itemId) && visibleTestIdSet.has(l.testId))
        .map((l) => ({
          item_id: l.itemId,
          test_id: l.testId,
        })),
      agents: agentRows.map((a) => ({
        id: a.id,
        campaign_id: a.campaignId,
        player_user_id: a.playerUserId,
        player_email: ownerCampaignIdSet.has(a.campaignId) || isUserAssignedToAgent(a, user) ? a.playerEmail : '',
        is_mine: isUserAssignedToAgent(a, user),
        name: a.name,
        accent_color: a.accentColor,
        soft_color: a.softColor,
        portrait_data: a.portraitData,
        data_json: a.dataJson,
      })),
      board_tokens: visibleTokens.map((t) => {
        const campId = sceneToCampaign.get(t.sceneId)!;
        const isGm = ownerCampaignIdSet.has(campId);
        return {
          id: t.id,
          scene_id: t.sceneId,
          entity_type: t.entityType,
          entity_id: t.entityId,
          x: t.x,
          y: t.y,
          has_custom_image: Number(t.hasCustomImage) || 0,
          locked: t.locked,
          is_hidden: isGm ? t.isHidden : 0,
          image_position: t.imagePosition || 'center',
        };
      }),
      board_markers: visibleMarkers.map((m) => {
        const campId = sceneToCampaign.get(m.sceneId)!;
        const isGm = ownerCampaignIdSet.has(campId);
        return {
          id: m.id,
          scene_id: m.sceneId,
          target_type: m.targetType,
          target_id: m.targetId,
          x: m.x,
          y: m.y,
          label: m.label,
          locked: m.locked,
          is_hidden: isGm ? m.isHidden : 0,
        };
      }),
    };
  } catch (error) {
    wrapDbError('fetchAllDataForUser', error);
  }
}

export async function joinCampaignByInviteCode(rawCode: unknown, user: DbUser) {
  try {
    if (typeof rawCode !== 'string' || !rawCode.trim()) {
      throw new HttpError(400, 'Informe o código de convite da campanha.');
    }
    const normalizedCode = rawCode.trim().toUpperCase();
    const [campaign] = await db
      .select()
      .from(campaigns)
      .where(eq(campaigns.inviteCode, normalizedCode))
      .limit(1);

    if (!campaign) {
      throw new HttpError(404, 'Código de convite inválido ou campanha não encontrada.');
    }

    if (campaign.ownerUserId !== user.id) {
      await db
        .insert(campaignMembers)
        .values({
          campaignId: campaign.id,
          userId: user.id,
          role: 'player',
        })
        .onConflictDoNothing({
          target: [campaignMembers.campaignId, campaignMembers.userId],
        });
    }

    // Link any pre-assigned agent sheets matching the user's username or email
    const identifiers = Array.from(
      new Set([user.username, user.email].map((v) => String(v || '').trim().toLowerCase()).filter(Boolean)),
    );
    if (identifiers.length > 0) {
      await db
        .update(agents)
        .set({ playerUserId: user.id })
        .where(
          and(
            eq(agents.campaignId, campaign.id),
            inArray(sql`lower(${agents.playerEmail})`, identifiers),
          ),
        );
    }

    return {
      status: 200,
      data: {
        ok: true,
        campaign_id: campaign.id,
        campaign_name: campaign.name,
      },
    };
  } catch (error) {
    wrapDbError('joinCampaignByInviteCode', error);
  }
}

export async function rotateCampaignInviteCode(rawCampaignId: string, user: DbUser) {
  try {
    const campaignId = normalizeId(rawCampaignId, 'Campanha');
    await requireCampaignOwner(campaignId, user);
    const nextCode = generateInviteCode();
    await db.update(campaigns).set({ inviteCode: nextCode }).where(eq(campaigns.id, campaignId));
    return { status: 200, data: { invite_code: nextCode } };
  } catch (error) {
    wrapDbError('rotateCampaignInviteCode', error);
  }
}

export async function fetchSceneMedia(rawMediaId: string, user: DbUser) {
  try {
    const mediaId = normalizeOptionalId(rawMediaId, 'ID de mídia');
    if (mediaId === null) {
      return { data: { error: 'ID de mídia inválido.' }, status: 400 };
    }
    const [media] = await db.select().from(sceneMedia).where(eq(sceneMedia.id, mediaId)).limit(1);
    if (!media) {
      return { data: { error: 'Mídia não encontrada.' }, status: 404 };
    }
    await getSceneWithAccess(media.sceneId, user, false);
    const result: Record<string, unknown> = {
      id: media.id,
      scene_id: media.sceneId,
      title: media.title,
      kind: media.kind,
      data_url: media.dataUrl,
      video_mime: media.videoMime || '',
    };
    if (media.videoMime) {
      result.video_url = `/api/scene_media/${mediaId}/video`;
    }
    return { data: result, status: 200 };
  } catch (error) {
    wrapDbError('fetchSceneMedia', error);
  }
}

export async function fetchBoardSceneAssets(rawSceneId: string, user: DbUser) {
  try {
    const sceneId = normalizeOptionalId(rawSceneId, 'ID de cena');
    if (sceneId === null) {
      return { data: { error: 'ID de cena inválido.' }, status: 400 };
    }
    const scene = await getSceneWithAccess(sceneId, user, false);
    const tokens = await db
      .select({ id: boardTokens.id, imageData: boardTokens.imageData })
      .from(boardTokens)
      .where(eq(boardTokens.sceneId, sceneId));

    const tokenImages: Record<string, string> = {};
    for (const token of tokens) {
      if (token.imageData) {
        tokenImages[String(token.id)] = token.imageData;
      }
    }
    return {
      data: {
        map_image_data: scene.mapImageData || '',
        token_images: tokenImages,
      },
      status: 200,
    };
  } catch (error) {
    wrapDbError('fetchBoardSceneAssets', error);
  }
}

export async function fetchCampaignBoardAssets(rawCampaignId: string, user: DbUser) {
  try {
    const campaignId = normalizeOptionalId(rawCampaignId, 'ID de campanha');
    if (campaignId === null) {
      return { data: { error: 'ID de campanha inválido.' }, status: 400 };
    }
    await requireCampaignOwner(campaignId, user);
    const campScenes = await db.select().from(scenes).where(eq(scenes.campaignId, campaignId));
    const sceneIds: number[] = [];
    const sceneMaps: Record<string, string> = {};
    for (const sc of campScenes) {
      sceneIds.push(sc.id);
      if (sc.mapImageData) {
        sceneMaps[String(sc.id)] = sc.mapImageData;
      }
    }
    const tokenImages: Record<string, string> = {};
    let mediaRows: Array<{
      id: number;
      scene_id: number;
      title: string;
      kind: string;
      data_url: string;
    }> = [];
    if (sceneIds.length > 0) {
      const tokens = await db
        .select({ id: boardTokens.id, imageData: boardTokens.imageData })
        .from(boardTokens)
        .where(inArray(boardTokens.sceneId, sceneIds));
      for (const token of tokens) {
        if (token.imageData) {
          tokenImages[String(token.id)] = token.imageData;
        }
      }
      const images = await db
        .select()
        .from(sceneMedia)
        .where(and(inArray(sceneMedia.sceneId, sceneIds), eq(sceneMedia.kind, 'image')))
        .orderBy(asc(sceneMedia.id));
      mediaRows = images.map((m) => ({
        id: m.id,
        scene_id: m.sceneId,
        title: m.title,
        kind: m.kind,
        data_url: m.dataUrl,
      }));
    }
    return {
      data: {
        scene_maps: sceneMaps,
        token_images: tokenImages,
        scene_media: mediaRows,
      },
      status: 200,
    };
  } catch (error) {
    wrapDbError('fetchCampaignBoardAssets', error);
  }
}

export async function getStreamMedia(kind: 'video' | 'sound', rawMediaId: string, user: DbUser) {
  try {
    const mediaId = normalizeOptionalId(rawMediaId, 'ID de mídia');
    if (mediaId === null) {
      throw new HttpError(400, 'ID de mídia inválido.');
    }
    if (kind === 'video') {
      const [media] = await db.select().from(sceneMedia).where(eq(sceneMedia.id, mediaId)).limit(1);
      if (!media || !media.videoMime || media.videoSize <= 0) {
        throw new HttpError(404, 'Vídeo não encontrado.');
      }
      await getSceneWithAccess(media.sceneId, user, false);
      const chunks = await db
        .select()
        .from(sceneMediaChunks)
        .where(eq(sceneMediaChunks.mediaId, mediaId))
        .orderBy(asc(sceneMediaChunks.position));
      if (!chunks.length) {
        throw new HttpError(404, 'Vídeo não encontrado.');
      }
      const buffer = Buffer.concat(chunks.map((c) => Buffer.from(c.content)));
      return { mime: media.videoMime, size: media.videoSize, buffer };
    }
    const [sound] = await db
      .select()
      .from(campaignSounds)
      .where(eq(campaignSounds.id, mediaId))
      .limit(1);
    if (!sound || !sound.mime || sound.size <= 0) {
      throw new HttpError(404, 'Áudio não encontrado.');
    }
    await getCampaignAccess(sound.campaignId, user);
    const chunks = await db
      .select()
      .from(campaignSoundChunks)
      .where(eq(campaignSoundChunks.soundId, mediaId))
      .orderBy(asc(campaignSoundChunks.position));
    if (!chunks.length) {
      throw new HttpError(404, 'Áudio não encontrado.');
    }
    const buffer = Buffer.concat(chunks.map((c) => Buffer.from(c.content)));
    return { mime: sound.mime, size: sound.size, buffer };
  } catch (error) {
    wrapDbError('getStreamMedia', error);
  }
}

export async function storeSceneVideo(
  sceneIdVal: string,
  title: string,
  mime: string,
  buffer: Buffer,
  user: DbUser,
) {
  try {
    const sceneId = normalizeId(sceneIdVal, 'Cena');
    await getSceneWithAccess(sceneId, user, true);

    if (typeof title !== 'string' || !title.trim() || title.length > 200) {
      throw new HttpError(400, 'O título da mídia deve ter de 1 a 200 caracteres.');
    }
    if (mime !== 'video/mp4' && mime !== 'video/webm') {
      throw new HttpError(400, 'O vídeo deve ser MP4 ou WebM.');
    }
    if (!Buffer.isBuffer(buffer) || buffer.length <= 0 || buffer.length > MAX_STREAMED_VIDEO_BYTES) {
      throw new HttpError(400, 'O vídeo excede o limite suportado e não pode estar vazio.');
    }
    if (!validVideoSignature(mime, buffer)) {
      throw new HttpError(400, 'O conteúdo do vídeo não corresponde ao formato informado.');
    }

    const mediaId = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(sceneMedia)
        .values({
          sceneId,
          title: title.trim(),
          kind: 'video',
          dataUrl: '',
          videoMime: mime,
          videoSize: buffer.length,
        })
        .returning({ id: sceneMedia.id });

      const chunksToInsert: Array<{ mediaId: number; position: number; content: Buffer }> = [];
      for (let offset = 0, pos = 0; offset < buffer.length; offset += VIDEO_CHUNK_BYTES, pos++) {
        chunksToInsert.push({
          mediaId: inserted.id,
          position: pos,
          content: buffer.subarray(offset, offset + VIDEO_CHUNK_BYTES),
        });
      }
      if (chunksToInsert.length > 0) {
        await tx.insert(sceneMediaChunks).values(chunksToInsert);
      }
      return inserted.id;
    });

    return { data: { id: mediaId }, status: 201 };
  } catch (error) {
    wrapDbError('storeSceneVideo', error);
  }
}

export async function storeCampaignSound(
  campaignIdVal: string,
  title: string,
  mime: string,
  buffer: Buffer,
  user: DbUser,
) {
  try {
    const campaignId = normalizeId(campaignIdVal, 'Campanha');
    await requireCampaignOwner(campaignId, user);

    if (typeof title !== 'string' || !title.trim() || title.length > 200) {
      throw new HttpError(400, 'O título do áudio deve ter de 1 a 200 caracteres.');
    }
    if (!['audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4'].includes(mime)) {
      throw new HttpError(400, 'O áudio deve ser MP3, WAV, OGG ou M4A.');
    }
    if (!Buffer.isBuffer(buffer) || buffer.length <= 0 || buffer.length > MAX_STREAMED_VIDEO_BYTES) {
      throw new HttpError(400, 'O áudio excede o limite suportado e não pode estar vazio.');
    }
    if (!validSoundSignature(mime, buffer)) {
      throw new HttpError(400, 'O conteúdo do áudio não corresponde ao formato informado.');
    }

    const soundId = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(campaignSounds)
        .values({
          campaignId,
          title: title.trim(),
          mime,
          size: buffer.length,
        })
        .returning({ id: campaignSounds.id });

      const chunksToInsert: Array<{ soundId: number; position: number; content: Buffer }> = [];
      for (let offset = 0, pos = 0; offset < buffer.length; offset += VIDEO_CHUNK_BYTES, pos++) {
        chunksToInsert.push({
          soundId: inserted.id,
          position: pos,
          content: buffer.subarray(offset, offset + VIDEO_CHUNK_BYTES),
        });
      }
      if (chunksToInsert.length > 0) {
        await tx.insert(campaignSoundChunks).values(chunksToInsert);
      }
      return inserted.id;
    });

    return { data: { id: soundId }, status: 201 };
  } catch (error) {
    wrapDbError('storeCampaignSound', error);
  }
}

export async function handlePost(routePath: string, body: unknown, user: DbUser) {
  try {
    if (!isPlainObject(body)) {
      throw new HttpError(400, 'O corpo da requisição deve ser um objeto JSON.');
    }

    if (routePath === '/api/campaigns') {
      if (typeof body.name !== 'string' || !body.name.trim()) {
        throw new HttpError(400, 'Informe o nome da campanha.');
      }
      const inviteCode = generateInviteCode();
      const [created] = await db
        .insert(campaigns)
        .values({
          ownerUserId: user.id,
          name: body.name.trim(),
          inviteCode,
          seasonMechanics: '',
          generalNotes: '',
        })
        .returning({ id: campaigns.id, inviteCode: campaigns.inviteCode });

      return { data: { id: created.id, invite_code: created.inviteCode }, status: 201 };
    }

    if (routePath === '/api/campaigns/join') {
      return await joinCampaignByInviteCode(body.invite_code ?? body.inviteCode, user);
    }

    if (routePath === '/api/campaigns/import') {
      return await importCampaign(body, user);
    }

    if (routePath === '/api/scenes') {
      const campaignId = normalizeId(body.campaign_id, 'Campanha');
      await requireCampaignOwner(campaignId, user);
      if (typeof body.title !== 'string' || !body.title.trim()) {
        throw new HttpError(400, 'Informe o título da cena.');
      }
      const existingScenes = await db
        .select({ position: scenes.position })
        .from(scenes)
        .where(eq(scenes.campaignId, campaignId));
      const maxPos = existingScenes.reduce((acc, row) => Math.max(acc, row.position), -1);
      const idx = maxPos + 1;
      const defaultX = 60 + (idx % 3) * 320;
      const defaultY = 60 + Math.floor(idx / 3) * 210;

      const [created] = await db
        .insert(scenes)
        .values({
          campaignId,
          position: idx,
          title: body.title.trim(),
          narration: '',
          gmNotes: '',
          flowX: normalizeInt(body.flow_x, defaultX),
          flowY: normalizeInt(body.flow_y, defaultY),
          mapImageData: '',
          gridEnabled: 0,
          gridSize: 48,
          snapToGrid: 0,
        })
        .returning({ id: scenes.id });

      return { data: { id: created.id }, status: 201 };
    }

    if (routePath === '/api/scenes/reorder') {
      const ids = Array.isArray(body.scene_ids) ? body.scene_ids.map((id) => normalizeId(id, 'Cena')) : [];
      if (ids.length > 0) {
        const rows = await db.select().from(scenes).where(inArray(scenes.id, ids));
        const campaignIds = Array.from(new Set(rows.map((r) => r.campaignId)));
        for (const cId of campaignIds) {
          await requireCampaignOwner(cId, user);
        }
        await db.transaction(async (tx) => {
          for (let idx = 0; idx < ids.length; idx++) {
            await tx.update(scenes).set({ position: idx }).where(eq(scenes.id, ids[idx]));
          }
        });
      }
      return { data: { ok: true }, status: 200 };
    }

    if (routePath === '/api/scene_media') {
      const sceneId = normalizeId(body.scene_id, 'Cena');
      await getSceneWithAccess(sceneId, user, true);
      const title = body.title;
      if (typeof title !== 'string' || !title.trim() || title.length > 200) {
        throw new HttpError(400, 'O título da mídia deve ter de 1 a 200 caracteres.');
      }
      const kind = String(body.kind || '');
      const dataUrl = normalizeSceneMedia(kind, body.data_url);
      const [created] = await db
        .insert(sceneMedia)
        .values({
          sceneId,
          title: title.trim(),
          kind,
          dataUrl,
          videoMime: '',
          videoSize: 0,
        })
        .returning({ id: sceneMedia.id });

      return { data: { id: created.id }, status: 201 };
    }

    if (routePath === '/api/scene_links') {
      const campaignId = normalizeId(body.campaign_id, 'Campanha');
      await requireCampaignOwner(campaignId, user);
      const fromSceneId = normalizeId(body.from_scene_id, 'Cena de origem');
      const toSceneId = normalizeId(body.to_scene_id, 'Cena de destino');
      if (fromSceneId === toSceneId) {
        throw new HttpError(400, 'A transição precisa conectar cenas diferentes.');
      }
      const [fromScene] = await db.select().from(scenes).where(eq(scenes.id, fromSceneId)).limit(1);
      const [toScene] = await db.select().from(scenes).where(eq(scenes.id, toSceneId)).limit(1);
      if (!fromScene || !toScene || fromScene.campaignId !== campaignId || toScene.campaignId !== campaignId) {
        throw new HttpError(400, 'As cenas da transição devem pertencer à campanha.');
      }
      const [created] = await db
        .insert(sceneLinks)
        .values({
          campaignId,
          fromSceneId,
          toSceneId,
          label: String(body.label || ''),
        })
        .returning({ id: sceneLinks.id });

      return { data: { id: created.id }, status: 201 };
    }

    if (routePath === '/api/board_tokens') {
      const { sceneId, entityId, scene } = await validateBoardToken(
        body.scene_id,
        body.entity_type,
        body.entity_id,
      );
      await requireCampaignOwner(scene.campaignId, user);

      const existing = await db
        .select({ id: boardTokens.id })
        .from(boardTokens)
        .where(
          and(
            eq(boardTokens.sceneId, sceneId),
            eq(boardTokens.entityType, String(body.entity_type)),
            eq(boardTokens.entityId, entityId),
          ),
        )
        .limit(1);
      if (existing.length > 0) {
        throw new HttpError(409, 'Este token já está posicionado na cena.');
      }
      const x = normalizeCoordinate(body.x ?? 50, 'Posição horizontal');
      const y = normalizeCoordinate(body.y ?? 50, 'Posição vertical');
      const imageData = normalizeImageData(body.image_data || '', 'Imagem do token');
      const [created] = await db
        .insert(boardTokens)
        .values({
          sceneId,
          entityType: String(body.entity_type),
          entityId,
          x,
          y,
          imageData,
          locked: 0,
        })
        .returning({ id: boardTokens.id });

      return { data: { id: created.id }, status: 201 };
    }

    if (routePath === '/api/board_markers') {
      const { sceneId, targetId, scene } = await validateBoardMarker(
        body.scene_id,
        body.target_type,
        body.target_id,
      );
      await requireCampaignOwner(scene.campaignId, user);

      const existing = await db
        .select({ id: boardMarkers.id })
        .from(boardMarkers)
        .where(
          and(
            eq(boardMarkers.sceneId, sceneId),
            eq(boardMarkers.targetType, String(body.target_type)),
            eq(boardMarkers.targetId, targetId),
          ),
        )
        .limit(1);
      if (existing.length > 0) {
        throw new HttpError(409, 'Este marcador já existe nesta cena.');
      }
      const x = normalizeCoordinate(body.x ?? 50, 'Posição horizontal');
      const y = normalizeCoordinate(body.y ?? 50, 'Posição vertical');
      const [created] = await db
        .insert(boardMarkers)
        .values({
          sceneId,
          targetType: String(body.target_type),
          targetId,
          x,
          y,
          label: String(body.label || ''),
          locked: 0,
        })
        .returning({ id: boardMarkers.id });

      return { data: { id: created.id }, status: 201 };
    }

    if (routePath === '/api/scene_steps') {
      const sceneId = normalizeId(body.scene_id, 'Cena');
      await getSceneWithAccess(sceneId, user, true);
      if (typeof body.title !== 'string' || !body.title.trim()) {
        throw new HttpError(400, 'Informe o título da etapa.');
      }
      const existingSteps = await db
        .select({ position: sceneSteps.position })
        .from(sceneSteps)
        .where(eq(sceneSteps.sceneId, sceneId));
      const maxPos = existingSteps.reduce((acc, row) => Math.max(acc, row.position), -1);

      const [created] = await db
        .insert(sceneSteps)
        .values({
          sceneId,
          position: maxPos + 1,
          title: body.title.trim(),
          narration: String(body.narration || ''),
          gmNotes: '',
          completed: normalizeInt(body.completed, 0),
        })
        .returning({ id: sceneSteps.id });

      return { data: { id: created.id }, status: 201 };
    }

    if (routePath === '/api/scene_steps/reorder') {
      const ids = Array.isArray(body.step_ids) ? body.step_ids.map((id) => normalizeId(id, 'Etapa')) : [];
      if (ids.length > 0) {
        const rows = await db.select().from(sceneSteps).where(inArray(sceneSteps.id, ids));
        const sceneIds = Array.from(new Set(rows.map((r) => r.sceneId)));
        for (const scId of sceneIds) {
          await getSceneWithAccess(scId, user, true);
        }
        await db.transaction(async (tx) => {
          for (let idx = 0; idx < ids.length; idx++) {
            await tx.update(sceneSteps).set({ position: idx }).where(eq(sceneSteps.id, ids[idx]));
          }
        });
      }
      return { data: { ok: true }, status: 200 };
    }

    if (routePath === '/api/pois') {
      const sceneId = normalizeId(body.scene_id, 'Cena');
      await getSceneWithAccess(sceneId, user, true);
      const stepId = await validateStepScene(sceneId, body.step_id, true);
      if (typeof body.title !== 'string' || !body.title.trim()) {
        throw new HttpError(400, 'Informe o título do ponto de interesse.');
      }
      const [created] = await db
        .insert(pois)
        .values({
          sceneId,
          stepId,
          poiType: String(body.poi_type || 'Objeto'),
          title: body.title.trim(),
          skill: '',
          dt: 7,
          info: String(body.info || ''),
          discovered: normalizeInt(body.discovered, 0),
        })
        .returning({ id: pois.id });

      return { data: { id: created.id }, status: 201 };
    }

    if (routePath === '/api/tests') {
      const sceneId = normalizeId(body.scene_id, 'Cena');
      await getSceneWithAccess(sceneId, user, true);
      const { stepId, poi } = await validateTestRelations(sceneId, body.step_id, body.poi_id, true);
      if (typeof body.situation !== 'string' || !body.situation.trim()) {
        throw new HttpError(400, 'Informe a situação do teste.');
      }
      const [created] = await db
        .insert(tests)
        .values({
          sceneId,
          stepId,
          poiId: poi!.id,
          situation: body.situation.trim(),
          actionDescription: String(body.action_description || ''),
          mechanicKey: String(body.mechanic_key || 'padrao'),
          mechanicName: String(body.mechanic_name || 'Teste Padrão'),
          attribute: String(body.attribute || ''),
          skill: String(body.skill || ''),
          dt: normalizeInt(body.dt, 7),
          mechanicRules: String(body.mechanic_rules || ''),
          successOutcome: String(body.success_outcome || ''),
          failureOutcome: String(body.failure_outcome || ''),
        })
        .returning({ id: tests.id });

      return { data: { id: created.id }, status: 201 };
    }

    if (routePath === '/api/npcs') {
      const sceneId = normalizeId(body.scene_id, 'Cena');
      await getSceneWithAccess(sceneId, user, true);
      const appearanceMode = (body.appearance_mode ?? null) as string | null;
      if (appearanceMode !== null && appearanceMode !== 'scene' && appearanceMode !== 'steps') {
        throw new HttpError(400, 'O modo de presença do NPC é inválido.');
      }
      if (typeof body.name !== 'string' || !body.name.trim()) {
        throw new HttpError(400, 'Informe o nome do NPC.');
      }
      let skillsRaw: unknown = body.skills_json ?? '{}';
      if (isPlainObject(skillsRaw)) {
        skillsRaw = JSON.stringify(skillsRaw);
      }
      const stepIds = await validateNpcStepIds(sceneId, body.step_ids || []);
      const resolvedMode = appearanceMode || (stepIds.length > 0 ? 'steps' : 'scene');
      if (resolvedMode === 'scene' && stepIds.length > 0) {
        throw new HttpError(400, 'O modo de presença do NPC é inválido.');
      }

      const npcId = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(npcs)
          .values({
            sceneId,
            appearanceMode: resolvedMode,
            name: String(body.name).trim(),
            role: String(body.role || 'Inimigo'),
            element: String(body.element || 'Nenhum'),
            location: String(body.location || ''),
            description: String(body.description || ''),
            hpCurrent: normalizeInt(body.hp_current, 10),
            hpMax: normalizeInt(body.hp_max, 10),
            pdCurrent: normalizeInt(body.pd_current, 10),
            pdMax: normalizeInt(body.pd_max, 10),
            rd: normalizeInt(body.rd, 0),
            attrFisico: normalizeInt(body.attr_fisico, 6),
            attrMente: normalizeInt(body.attr_mente, 6),
            attrEmocao: normalizeInt(body.attr_emocao, 6),
            skillsJson: String(skillsRaw),
            stats: '',
            actions: String(body.actions || ''),
          })
          .returning({ id: npcs.id });
        await replaceNpcStepAppearances(created.id, sceneId, stepIds, resolvedMode, tx);
        return created.id;
      });

      return { data: { id: npcId }, status: 201 };
    }

    if (routePath === '/api/items') {
      const sceneId = normalizeId(body.scene_id, 'Cena');
      await getSceneWithAccess(sceneId, user, true);
      const poi = await validatePoiScene(sceneId, body.poi_id, true);
      const testIds = await validateItemTestIds(sceneId, poi!.id, body.test_ids || []);
      if (typeof body.name !== 'string' || !body.name.trim()) {
        throw new HttpError(400, 'Informe o nome do item.');
      }

      const itemId = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(items)
          .values({
            sceneId,
            poiId: poi!.id,
            name: String(body.name).trim(),
            category: String(body.category || 'Pista / Documento'),
            description: String(body.description || ''),
            collected: normalizeInt(body.collected, 0),
          })
          .returning({ id: items.id });
        await replaceItemTests(created.id, testIds, tx);
        return created.id;
      });

      return { data: { id: itemId }, status: 201 };
    }

    if (routePath === '/api/agents') {
      const campaignId = normalizeId(body.campaign_id, 'Campanha');
      await requireCampaignOwner(campaignId, user);
      let dataRaw: unknown = body.data_json ?? '{}';
      if (isPlainObject(dataRaw)) {
        dataRaw = JSON.stringify(dataRaw);
      }
      const playerEmail = String(body.player_email || '').trim().toLowerCase();
      const [created] = await db
        .insert(agents)
        .values({
          campaignId,
          playerEmail,
          name: String(body.name || 'Nome do Agente'),
          accentColor: String(body.accent_color || '#db2777'),
          softColor: String(body.soft_color || '#fdf2f8'),
          portraitData: String(body.portrait_data || ''),
          dataJson: String(dataRaw),
        })
        .returning({ id: agents.id });

      return { data: { id: created.id }, status: 201 };
    }

    return { data: { error: 'Rota não encontrada' }, status: 404 };
  } catch (error) {
    wrapDbError(`handlePost(${routePath})`, error);
  }
}

async function importCampaign(body: Record<string, unknown>, user: DbUser) {
  const payload = isPlainObject(body.campaign) ? body.campaign : body;
  if (!isPlainObject(payload) || !payload.name) {
    return {
      data: { error: "JSON de campanha inválido: campo 'name' é obrigatório." },
      status: 400,
    };
  }

  return await db.transaction(async (tx) => {
    const inviteCode = generateInviteCode();
    const [newCamp] = await tx
      .insert(campaigns)
      .values({
        ownerUserId: user.id,
        name: String(payload.name || 'Campanha Importada'),
        inviteCode,
        seasonMechanics: String(payload.season_mechanics || ''),
        generalNotes: String(payload.general_notes || ''),
      })
      .returning({ id: campaigns.id });

    const newCampId = newCamp.id;
    const agentIdMap: Record<string, number> = {};
    for (const ag of Array.isArray(payload.agents) ? payload.agents : []) {
      if (!isPlainObject(ag)) continue;
      let dataRaw: unknown = ag.data_json ?? '{}';
      if (isPlainObject(dataRaw)) {
        dataRaw = JSON.stringify(dataRaw);
      }
      const [createdAgent] = await tx
        .insert(agents)
        .values({
          campaignId: newCampId,
          playerEmail: String(ag.player_email || '').trim().toLowerCase(),
          name: String(ag.name || 'Agente'),
          accentColor: String(ag.accent_color || '#db2777'),
          softColor: String(ag.soft_color || '#fdf2f8'),
          portraitData: String(ag.portrait_data || ''),
          dataJson: String(dataRaw),
        })
        .returning({ id: agents.id });
      if (ag.id !== undefined && ag.id !== null) {
        agentIdMap[String(ag.id)] = createdAgent.id;
      }
    }

    const sceneIdMap: Record<string, number> = {};
    const allTestIdMap: Record<string, number> = {};
    const npcIdMap: Record<string, number> = {};
    const allPoiIdMap: Record<string, number> = {};
    const allItemIdMap: Record<string, number> = {};
    const boardSceneRecords: Array<{ sc: Record<string, unknown>; newScId: number }> = [];

    const scenesList = Array.isArray(payload.scenes) ? payload.scenes : [];
    for (let idx = 0; idx < scenesList.length; idx++) {
      const sc = scenesList[idx];
      if (!isPlainObject(sc)) continue;
      const [createdScene] = await tx
        .insert(scenes)
        .values({
          campaignId: newCampId,
          position: normalizeInt(sc.position, idx),
          title: String(sc.title || `Cena ${idx + 1}`),
          narration: String(sc.narration || ''),
          gmNotes: String(sc.gm_notes || ''),
          flowX: normalizeInt(sc.flow_x, 60 + (idx % 3) * 320),
          flowY: normalizeInt(sc.flow_y, 60 + Math.floor(idx / 3) * 210),
          mapImageData: normalizeImageData(sc.map_image_data || '', 'Imagem do mapa'),
          gridEnabled: normalizeBoolean(sc.grid_enabled ?? 0, 'Ativação da grade'),
          gridSize: normalizeGridSize(sc.grid_size ?? 48),
          snapToGrid: normalizeBoolean(sc.snap_to_grid ?? 0, 'Encaixe na grade'),
        })
        .returning({ id: scenes.id });

      const newScId = createdScene.id;
      boardSceneRecords.push({ sc, newScId });
      if (sc.id !== undefined && sc.id !== null) {
        sceneIdMap[String(sc.id)] = newScId;
      }

      const stepIdMap: Record<string, number> = {};
      const testIdMap: Record<string, number> = {};
      const pendingItems: Array<{ itm: Record<string, unknown>; mappedPoi: number | null }> = [];

      const stepsList = Array.isArray(sc.steps) ? sc.steps : [];
      for (let sIdx = 0; sIdx < stepsList.length; sIdx++) {
        const st = stepsList[sIdx];
        if (!isPlainObject(st)) continue;
        const [createdStep] = await tx
          .insert(sceneSteps)
          .values({
            sceneId: newScId,
            position: normalizeInt(st.position, sIdx),
            title: String(st.title || `Etapa ${sIdx + 1}`),
            narration: String(st.narration || ''),
            gmNotes: String(st.gm_notes || ''),
            completed: normalizeInt(st.completed, 0),
          })
          .returning({ id: sceneSteps.id });
        if (st.id !== undefined && st.id !== null) {
          stepIdMap[String(st.id)] = createdStep.id;
        }
      }

      const poiIdMap: Record<string, number> = {};
      const poiStepIdMap: Record<number, number | null> = {};
      for (const poi of Array.isArray(sc.pois) ? sc.pois : []) {
        if (!isPlainObject(poi)) continue;
        const mappedStepId =
          poi.step_id !== undefined &&
          poi.step_id !== null &&
          stepIdMap[String(poi.step_id)] !== undefined
            ? stepIdMap[String(poi.step_id)]
            : null;
        const [createdPoi] = await tx
          .insert(pois)
          .values({
            sceneId: newScId,
            stepId: mappedStepId,
            poiType: String(poi.poi_type || 'Objeto'),
            title: String(poi.title || 'Ponto de Interesse'),
            skill: String(poi.skill || ''),
            dt: normalizeInt(poi.dt, 7),
            info: String(poi.info || ''),
            discovered: normalizeInt(poi.discovered, 0),
          })
          .returning({ id: pois.id });

        const newPoiId = createdPoi.id;
        poiStepIdMap[newPoiId] = mappedStepId;
        if (poi.id !== undefined && poi.id !== null) {
          poiIdMap[String(poi.id)] = newPoiId;
          allPoiIdMap[String(poi.id)] = newPoiId;
        }

        for (const tst of Array.isArray(poi.tests) ? poi.tests : []) {
          if (!isPlainObject(tst)) continue;
          const [createdTest] = await tx
            .insert(tests)
            .values({
              sceneId: newScId,
              stepId: mappedStepId,
              poiId: newPoiId,
              situation: String(tst.situation || 'Teste'),
              actionDescription: String(tst.action_description || ''),
              mechanicKey: String(tst.mechanic_key || 'padrao'),
              mechanicName: String(tst.mechanic_name || 'Teste Padrão'),
              attribute: String(tst.attribute || 'Mente'),
              skill: String(tst.skill || 'Percepção'),
              dt: normalizeInt(tst.dt, 7),
              mechanicRules: String(tst.mechanic_rules || ''),
              successOutcome: String(tst.success_outcome || ''),
              failureOutcome: String(tst.failure_outcome || ''),
            })
            .returning({ id: tests.id });
          if (tst.id !== undefined && tst.id !== null) {
            testIdMap[String(tst.id)] = createdTest.id;
            allTestIdMap[String(tst.id)] = createdTest.id;
          }
        }

        for (const itm of Array.isArray(poi.items) ? poi.items : []) {
          if (!isPlainObject(itm)) continue;
          pendingItems.push({ itm, mappedPoi: newPoiId });
        }
      }

      for (const tst of Array.isArray(sc.tests) ? sc.tests : []) {
        if (!isPlainObject(tst)) continue;
        let mappedStep =
          tst.step_id !== undefined &&
          tst.step_id !== null &&
          stepIdMap[String(tst.step_id)] !== undefined
            ? stepIdMap[String(tst.step_id)]
            : null;
        const mappedPoi =
          tst.poi_id !== undefined &&
          tst.poi_id !== null &&
          poiIdMap[String(tst.poi_id)] !== undefined
            ? poiIdMap[String(tst.poi_id)]
            : null;
        if (mappedPoi !== null) {
          mappedStep = poiStepIdMap[mappedPoi];
        }
        const [createdTest] = await tx
          .insert(tests)
          .values({
            sceneId: newScId,
            stepId: mappedStep,
            poiId: mappedPoi,
            situation: String(tst.situation || 'Teste'),
            actionDescription: String(tst.action_description || ''),
            mechanicKey: String(tst.mechanic_key || 'padrao'),
            mechanicName: String(tst.mechanic_name || 'Teste Padrão'),
            attribute: String(tst.attribute || 'Mente'),
            skill: String(tst.skill || 'Percepção'),
            dt: normalizeInt(tst.dt, 7),
            mechanicRules: String(tst.mechanic_rules || ''),
            successOutcome: String(tst.success_outcome || ''),
            failureOutcome: String(tst.failure_outcome || ''),
          })
          .returning({ id: tests.id });
        if (tst.id !== undefined && tst.id !== null) {
          testIdMap[String(tst.id)] = createdTest.id;
          allTestIdMap[String(tst.id)] = createdTest.id;
        }
      }

      for (const itm of Array.isArray(sc.items) ? sc.items : []) {
        if (!isPlainObject(itm)) continue;
        const mappedPoi =
          itm.poi_id !== undefined &&
          itm.poi_id !== null &&
          poiIdMap[String(itm.poi_id)] !== undefined
            ? poiIdMap[String(itm.poi_id)]
            : null;
        pendingItems.push({ itm, mappedPoi });
      }

      for (const { itm, mappedPoi } of pendingItems) {
        const oldTestIds = itm.test_ids ?? [];
        if (!Array.isArray(oldTestIds)) {
          throw new HttpError(400, 'Os testes vinculados ao item importado são inválidos.');
        }
        const mappedTestIds = oldTestIds.map((oldTestId) => {
          const mapped = testIdMap[String(oldTestId)];
          if (mapped === undefined) {
            throw new HttpError(400, 'Um item está vinculado a um teste inexistente.');
          }
          return mapped;
        });
        const validatedTestIds = await validateItemTestIds(newScId, mappedPoi, mappedTestIds, tx);
        const [createdItem] = await tx
          .insert(items)
          .values({
            sceneId: newScId,
            poiId: mappedPoi,
            name: String(itm.name || 'Item / Pista'),
            category: String(itm.category || 'Pista / Documento'),
            description: String(itm.description || ''),
            collected: normalizeInt(itm.collected, 0),
          })
          .returning({ id: items.id });
        if (itm.id !== undefined && itm.id !== null) {
          allItemIdMap[String(itm.id)] = createdItem.id;
        }
        await replaceItemTests(createdItem.id, validatedTestIds, tx);
      }

      for (const npc of Array.isArray(sc.npcs) ? sc.npcs : []) {
        if (!isPlainObject(npc)) continue;
        const appearanceMode = (npc.appearance_mode ?? null) as string | null;
        if (appearanceMode !== null && appearanceMode !== 'scene' && appearanceMode !== 'steps') {
          throw new HttpError(400, 'O modo de presença do NPC importado é inválido.');
        }
        const oldStepIds = npc.step_ids ?? [];
        if (!Array.isArray(oldStepIds)) {
          throw new HttpError(400, 'As etapas do NPC importado são inválidas.');
        }
        const mappedStepIds = oldStepIds.map((oldStepId) => {
          const mapped = stepIdMap[String(oldStepId)];
          if (mapped === undefined) {
            throw new HttpError(400, 'Um NPC está vinculado a uma etapa inexistente.');
          }
          return mapped;
        });
        let skillsRaw: unknown = npc.skills_json ?? '{}';
        if (isPlainObject(skillsRaw)) {
          skillsRaw = JSON.stringify(skillsRaw);
        }
        const hpMax = normalizeInt(npc.hp_max, 10);
        const pdMax = normalizeInt(npc.pd_max, 10);
        const [createdNpc] = await tx
          .insert(npcs)
          .values({
            sceneId: newScId,
            appearanceMode: appearanceMode || 'scene',
            name: String(npc.name || 'NPC'),
            role: String(npc.role || 'Inimigo'),
            element: String(npc.element || 'Nenhum'),
            location: String(npc.location || ''),
            description: String(npc.description || ''),
            hpCurrent: normalizeInt(npc.hp_current, hpMax),
            hpMax,
            pdCurrent: normalizeInt(npc.pd_current, pdMax),
            pdMax,
            rd: normalizeInt(npc.rd, 0),
            attrFisico: normalizeInt(npc.attr_fisico, 6),
            attrMente: normalizeInt(npc.attr_mente, 6),
            attrEmocao: normalizeInt(npc.attr_emocao, 6),
            skillsJson: String(skillsRaw),
            stats: String(npc.stats || ''),
            actions: String(npc.actions || ''),
          })
          .returning({ id: npcs.id });
        if (npc.id !== undefined && npc.id !== null) {
          npcIdMap[String(npc.id)] = createdNpc.id;
        }
        await replaceNpcStepAppearances(createdNpc.id, newScId, mappedStepIds, appearanceMode, tx);
      }
    }

    for (const { sc, newScId } of boardSceneRecords) {
      const mediaList = sc.scene_media ?? [];
      if (!Array.isArray(mediaList)) {
        throw new HttpError(400, 'As mídias da cena importada são inválidas.');
      }
      for (const media of mediaList) {
        if (!isPlainObject(media)) {
          throw new HttpError(400, 'Uma mídia importada é inválida.');
        }
        const title = media.title;
        if (typeof title !== 'string' || !title.trim() || title.length > 200) {
          throw new HttpError(400, 'O título da mídia importada é inválido.');
        }
        const kind = String(media.kind || '');
        const dataUrl = normalizeSceneMedia(kind, media.data_url);
        await tx.insert(sceneMedia).values({
          sceneId: newScId,
          title: title.trim(),
          kind,
          dataUrl,
          videoMime: '',
          videoSize: 0,
        });
      }

      const importedTokens = sc.board_tokens ?? [];
      if (!Array.isArray(importedTokens)) {
        throw new HttpError(400, 'Os tokens do tabuleiro importados são inválidos.');
      }
      for (const token of importedTokens) {
        if (!isPlainObject(token)) {
          throw new HttpError(400, 'Um token do tabuleiro importado é inválido.');
        }
        const entityType = String(token.entity_type || '');
        const idMap = entityType === 'agent' ? agentIdMap : npcIdMap;
        const entityId = idMap[String(token.entity_id)];
        if (entityId === undefined) {
          throw new HttpError(400, 'Um token está vinculado a uma ficha inexistente.');
        }
        await validateBoardToken(newScId, entityType, entityId, tx);
        await tx.insert(boardTokens).values({
          sceneId: newScId,
          entityType,
          entityId,
          x: normalizeCoordinate(token.x ?? 50, 'Posição horizontal'),
          y: normalizeCoordinate(token.y ?? 50, 'Posição vertical'),
          imageData: normalizeImageData(token.image_data || '', 'Imagem do token'),
          locked: normalizeBoolean(token.locked ?? 0, 'Estado de bloqueio do token'),
        });
      }

      const importedMarkers = sc.board_markers ?? [];
      if (!Array.isArray(importedMarkers)) {
        throw new HttpError(400, 'Os marcadores do tabuleiro importados são inválidos.');
      }
      for (const marker of importedMarkers) {
        if (!isPlainObject(marker)) {
          throw new HttpError(400, 'Um marcador do tabuleiro importado é inválido.');
        }
        const targetType = String(marker.target_type || '');
        let targetId: number | undefined;
        if (targetType === 'scene') {
          targetId = sceneIdMap[String(marker.target_id)];
        } else if (targetType === 'poi') {
          targetId = allPoiIdMap[String(marker.target_id)];
        } else if (targetType === 'item') {
          targetId = allItemIdMap[String(marker.target_id)];
        } else {
          throw new HttpError(400, 'O tipo de destino do marcador é inválido.');
        }
        if (targetId === undefined) {
          throw new HttpError(400, 'Um marcador está vinculado a conteúdo inexistente.');
        }
        await validateBoardMarker(newScId, targetType, targetId, tx);
        await tx.insert(boardMarkers).values({
          sceneId: newScId,
          targetType,
          targetId,
          x: normalizeCoordinate(marker.x ?? 50, 'Posição horizontal'),
          y: normalizeCoordinate(marker.y ?? 50, 'Posição vertical'),
          label: String(marker.label || ''),
          locked: normalizeBoolean(marker.locked ?? 0, 'Estado de bloqueio do marcador'),
        });
      }
    }

    for (const lnk of Array.isArray(payload.scene_links) ? payload.scene_links : []) {
      if (!isPlainObject(lnk)) continue;
      const newFrom = sceneIdMap[String(lnk.from_scene_id)];
      const newTo = sceneIdMap[String(lnk.to_scene_id)];
      if (newFrom && newTo && newFrom !== newTo) {
        await tx.insert(sceneLinks).values({
          campaignId: newCampId,
          fromSceneId: newFrom,
          toSceneId: newTo,
          label: String(lnk.label || ''),
        });
      }
    }

    return {
      data: {
        id: newCampId,
        invite_code: inviteCode,
        id_maps: {
          agents: agentIdMap,
          npcs: npcIdMap,
          tests: allTestIdMap,
        },
      },
      status: 201,
    };
  });
}

function parseRecordRoute(routePath: string) {
  const parts = routePath.split('/').filter(Boolean);
  if (parts.length !== 3 || parts[0] !== 'api') {
    return { error: { data: { error: 'Rota inválida' }, status: 400 } };
  }
  const table = parts[1];
  if (!ALLOWED_TABLES.has(table)) {
    return { error: { data: { error: 'Tabela inválida' }, status: 400 } };
  }
  if (!/^\d+$/.test(parts[2])) {
    return { error: { data: { error: 'ID inválido' }, status: 400 } };
  }
  const recordId = Number(parts[2]);
  if (!Number.isSafeInteger(recordId) || recordId <= 0) {
    return { error: { data: { error: 'ID inválido' }, status: 400 } };
  }
  return { table, recordId };
}

export async function handlePut(routePath: string, body: unknown, user: DbUser) {
  try {
    const parsed = parseRecordRoute(routePath);
    if ('error' in parsed && parsed.error) return parsed.error;
    const { table, recordId } = parsed as { table: string; recordId: number };

    if (!isPlainObject(body)) {
      return { data: { error: 'O corpo da requisição deve ser um objeto JSON.' }, status: 400 };
    }

    const updates: Record<string, unknown> = { ...body };
    const hasStepIds = table === 'npcs' && Object.prototype.hasOwnProperty.call(updates, 'step_ids');
    const hasAppearanceMode =
      table === 'npcs' && Object.prototype.hasOwnProperty.call(updates, 'appearance_mode');
    const hasItemTestIds = table === 'items' && Object.prototype.hasOwnProperty.call(updates, 'test_ids');
    const stepIds = updates.step_ids;
    const appearanceModeInput = updates.appearance_mode as string | undefined;
    const itemTestIdsInput = updates.test_ids;
    delete updates.step_ids;
    delete updates.appearance_mode;
    delete updates.test_ids;

    if (
      Object.keys(updates).length === 0 &&
      !hasStepIds &&
      !hasAppearanceMode &&
      !hasItemTestIds
    ) {
      return { data: { error: 'Informe ao menos um campo para atualizar.' }, status: 400 };
    }
    if (hasAppearanceMode && appearanceModeInput !== 'scene' && appearanceModeInput !== 'steps') {
      return { data: { error: 'O modo de presença do NPC é inválido.' }, status: 400 };
    }

    if (Object.prototype.hasOwnProperty.call(updates, 'skills_json') && isPlainObject(updates.skills_json)) {
      updates.skills_json = JSON.stringify(updates.skills_json);
    }
    if (Object.prototype.hasOwnProperty.call(updates, 'data_json') && isPlainObject(updates.data_json)) {
      updates.data_json = JSON.stringify(updates.data_json);
    }

    const validColumns = TABLE_COLUMNS[table];
    if (
      Object.prototype.hasOwnProperty.call(updates, 'id') ||
      Object.keys(updates).some((key) => !validColumns.has(key))
    ) {
      return { data: { error: 'Um ou mais campos não podem ser atualizados.' }, status: 400 };
    }

    if (table === 'campaigns') {
      await requireCampaignOwner(recordId, user);
      const setPayload: Partial<typeof campaigns.$inferInsert> = {};
      if (updates.name !== undefined) {
        if (typeof updates.name !== 'string' || !updates.name.trim()) {
          throw new HttpError(400, 'Informe o nome da campanha.');
        }
        setPayload.name = updates.name.trim();
      }
      if (updates.season_mechanics !== undefined) {
        setPayload.seasonMechanics = String(updates.season_mechanics || '');
      }
      if (updates.general_notes !== undefined) {
        setPayload.generalNotes = String(updates.general_notes || '');
      }
      await db.update(campaigns).set(setPayload).where(eq(campaigns.id, recordId));
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'scenes') {
      await getSceneWithAccess(recordId, user, true);
      const setPayload: Partial<typeof scenes.$inferInsert> = {};
      if (updates.position !== undefined) setPayload.position = normalizeInt(updates.position, 0);
      if (updates.title !== undefined) setPayload.title = String(updates.title || '').trim() || 'Cena';
      if (updates.narration !== undefined) setPayload.narration = String(updates.narration || '');
      if (updates.gm_notes !== undefined) setPayload.gmNotes = String(updates.gm_notes || '');
      if (updates.flow_x !== undefined) setPayload.flowX = normalizeBoardOffset(updates.flow_x, 'Posição horizontal da cena');
      if (updates.flow_y !== undefined) setPayload.flowY = normalizeBoardOffset(updates.flow_y, 'Posição vertical da cena');
      if (updates.map_image_data !== undefined) setPayload.mapImageData = normalizeImageData(updates.map_image_data, 'Imagem do mapa');
      if (updates.grid_enabled !== undefined) setPayload.gridEnabled = normalizeBoolean(updates.grid_enabled, 'Ativação da grade');
      if (updates.snap_to_grid !== undefined) setPayload.snapToGrid = normalizeBoolean(updates.snap_to_grid, 'Encaixe na grade');
      if (updates.grid_size !== undefined) setPayload.gridSize = normalizeGridSize(updates.grid_size);
      await db.update(scenes).set(setPayload).where(eq(scenes.id, recordId));
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'scene_links') {
      const [existing] = await db.select().from(sceneLinks).where(eq(sceneLinks.id, recordId)).limit(1);
      if (!existing) return { data: { error: 'Registro não encontrado.' }, status: 404 };
      await requireCampaignOwner(existing.campaignId, user);
      const campaignId = normalizeId(updates.campaign_id ?? existing.campaignId, 'Campanha');
      if (campaignId !== existing.campaignId) {
        throw new HttpError(400, 'Não é permitido mover transições entre campanhas.');
      }
      const fromSceneId = normalizeId(updates.from_scene_id ?? existing.fromSceneId, 'Cena de origem');
      const toSceneId = normalizeId(updates.to_scene_id ?? existing.toSceneId, 'Cena de destino');
      const [fromScene] = await db.select().from(scenes).where(eq(scenes.id, fromSceneId)).limit(1);
      const [toScene] = await db.select().from(scenes).where(eq(scenes.id, toSceneId)).limit(1);
      if (fromSceneId === toSceneId || !fromScene || !toScene || fromScene.campaignId !== campaignId || toScene.campaignId !== campaignId) {
        throw new HttpError(400, 'A transição deve conectar cenas diferentes da campanha.');
      }
      await db
        .update(sceneLinks)
        .set({
          fromSceneId,
          toSceneId,
          label: updates.label !== undefined ? String(updates.label || '') : existing.label,
        })
        .where(eq(sceneLinks.id, recordId));
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'scene_steps') {
      const [existing] = await db.select().from(sceneSteps).where(eq(sceneSteps.id, recordId)).limit(1);
      if (!existing) return { data: { error: 'Registro não encontrado.' }, status: 404 };
      await getSceneWithAccess(existing.sceneId, user, true);
      if (updates.scene_id !== undefined && normalizeId(updates.scene_id, 'Cena') !== existing.sceneId) {
        return { data: { error: 'Não é permitido mover registros entre cenas.' }, status: 400 };
      }
      const setPayload: Partial<typeof sceneSteps.$inferInsert> = {};
      if (updates.position !== undefined) setPayload.position = normalizeInt(updates.position, 0);
      if (updates.title !== undefined) setPayload.title = String(updates.title || '').trim() || existing.title;
      if (updates.narration !== undefined) setPayload.narration = String(updates.narration || '');
      if (updates.gm_notes !== undefined) setPayload.gmNotes = String(updates.gm_notes || '');
      if (updates.completed !== undefined) setPayload.completed = normalizeInt(updates.completed, 0);
      await db.update(sceneSteps).set(setPayload).where(eq(sceneSteps.id, recordId));
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'pois') {
      const [existing] = await db.select().from(pois).where(eq(pois.id, recordId)).limit(1);
      if (!existing) return { data: { error: 'Registro não encontrado.' }, status: 404 };
      await getSceneWithAccess(existing.sceneId, user, true);
      if (updates.scene_id !== undefined && normalizeId(updates.scene_id, 'Cena') !== existing.sceneId) {
        return { data: { error: 'Não é permitido mover registros entre cenas.' }, status: 400 };
      }
      const nextStepId =
        updates.step_id !== undefined
          ? await validateStepScene(existing.sceneId, updates.step_id)
          : existing.stepId;
      const stepChanged = nextStepId !== existing.stepId;
      await db.transaction(async (tx) => {
        await tx
          .update(pois)
          .set({
            stepId: nextStepId,
            poiType: updates.poi_type !== undefined ? String(updates.poi_type || 'Objeto') : existing.poiType,
            title: updates.title !== undefined ? String(updates.title || '').trim() || existing.title : existing.title,
            skill: updates.skill !== undefined ? String(updates.skill || '') : existing.skill,
            dt: updates.dt !== undefined ? normalizeInt(updates.dt, 7) : existing.dt,
            info: updates.info !== undefined ? String(updates.info || '') : existing.info,
            discovered: updates.discovered !== undefined ? normalizeInt(updates.discovered, 0) : existing.discovered,
          })
          .where(eq(pois.id, recordId));
        if (stepChanged) {
          await tx.update(tests).set({ stepId: nextStepId }).where(eq(tests.poiId, recordId));
        }
      });
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'tests') {
      const [existing] = await db.select().from(tests).where(eq(tests.id, recordId)).limit(1);
      if (!existing) return { data: { error: 'Registro não encontrado.' }, status: 404 };
      await getSceneWithAccess(existing.sceneId, user, true);
      if (updates.scene_id !== undefined && normalizeId(updates.scene_id, 'Cena') !== existing.sceneId) {
        return { data: { error: 'Não é permitido mover registros entre cenas.' }, status: 400 };
      }
      const effectiveStepId = updates.step_id !== undefined ? updates.step_id : existing.stepId;
      const effectivePoiId = updates.poi_id !== undefined ? updates.poi_id : existing.poiId;
      const { stepId, poi } = await validateTestRelations(existing.sceneId, effectiveStepId, effectivePoiId);
      if (updates.poi_id !== undefined) {
        const targetPoiId = poi ? poi.id : null;
        const linked = await db
          .select({ itemPoiId: items.poiId })
          .from(itemTests)
          .innerJoin(items, eq(itemTests.itemId, items.id))
          .where(eq(itemTests.testId, recordId));
        if (linked.some((row) => row.itemPoiId !== targetPoiId)) {
          throw new HttpError(400, 'Remova ou atualize os itens vinculados antes de mover o teste.');
        }
      }
      await db
        .update(tests)
        .set({
          stepId,
          poiId: poi ? poi.id : null,
          situation: updates.situation !== undefined ? String(updates.situation || '').trim() || existing.situation : existing.situation,
          actionDescription: updates.action_description !== undefined ? String(updates.action_description || '') : existing.actionDescription,
          mechanicKey: updates.mechanic_key !== undefined ? String(updates.mechanic_key || 'padrao') : existing.mechanicKey,
          mechanicName: updates.mechanic_name !== undefined ? String(updates.mechanic_name || 'Teste Padrão') : existing.mechanicName,
          attribute: updates.attribute !== undefined ? String(updates.attribute || '') : existing.attribute,
          skill: updates.skill !== undefined ? String(updates.skill || '') : existing.skill,
          dt: updates.dt !== undefined ? normalizeInt(updates.dt, 7) : existing.dt,
          mechanicRules: updates.mechanic_rules !== undefined ? String(updates.mechanic_rules || '') : existing.mechanicRules,
          successOutcome: updates.success_outcome !== undefined ? String(updates.success_outcome || '') : existing.successOutcome,
          failureOutcome: updates.failure_outcome !== undefined ? String(updates.failure_outcome || '') : existing.failureOutcome,
        })
        .where(eq(tests.id, recordId));
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'items') {
      const [existing] = await db.select().from(items).where(eq(items.id, recordId)).limit(1);
      if (!existing) return { data: { error: 'Registro não encontrado.' }, status: 404 };
      await getSceneWithAccess(existing.sceneId, user, true);
      if (updates.scene_id !== undefined && normalizeId(updates.scene_id, 'Cena') !== existing.sceneId) {
        return { data: { error: 'Não é permitido mover registros entre cenas.' }, status: 400 };
      }
      const poi = await validatePoiScene(
        existing.sceneId,
        updates.poi_id !== undefined ? updates.poi_id : existing.poiId,
      );
      const targetPoiId = poi ? poi.id : null;
      let validatedTestIds: number[] | null = null;
      if (hasItemTestIds) {
        validatedTestIds = await validateItemTestIds(existing.sceneId, targetPoiId, itemTestIdsInput);
      } else {
        const currentLinks = await db.select().from(itemTests).where(eq(itemTests.itemId, recordId));
        await validateItemTestIds(
          existing.sceneId,
          targetPoiId,
          currentLinks.map((l) => l.testId),
        );
      }
      await db.transaction(async (tx) => {
        await tx
          .update(items)
          .set({
            poiId: targetPoiId,
            name: updates.name !== undefined ? String(updates.name || '').trim() || existing.name : existing.name,
            category: updates.category !== undefined ? String(updates.category || 'Pista / Documento') : existing.category,
            description: updates.description !== undefined ? String(updates.description || '') : existing.description,
            collected: updates.collected !== undefined ? normalizeInt(updates.collected, 0) : existing.collected,
          })
          .where(eq(items.id, recordId));
        if (hasItemTestIds && validatedTestIds) {
          await replaceItemTests(recordId, validatedTestIds, tx);
        }
      });
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'npcs') {
      const [existing] = await db.select().from(npcs).where(eq(npcs.id, recordId)).limit(1);
      if (!existing) return { data: { error: 'Registro não encontrado.' }, status: 404 };
      await getSceneWithAccess(existing.sceneId, user, true);
      if (updates.scene_id !== undefined && normalizeId(updates.scene_id, 'Cena') !== existing.sceneId) {
        return { data: { error: 'Não é permitido mover registros entre cenas.' }, status: 400 };
      }
      let resolvedMode = appearanceModeInput || existing.appearanceMode;
      let validatedStepIds: number[] | null = null;
      if (hasStepIds || hasAppearanceMode) {
        let appearanceStepIds: unknown;
        if (hasStepIds) {
          appearanceStepIds = stepIds;
        } else if (appearanceModeInput === 'scene') {
          appearanceStepIds = [];
        } else {
          const apps = await db
            .select()
            .from(npcStepAppearances)
            .where(eq(npcStepAppearances.npcId, recordId));
          appearanceStepIds = apps.map((a) => a.stepId);
        }
        validatedStepIds = await validateNpcStepIds(existing.sceneId, appearanceStepIds);
        if (!hasAppearanceMode) {
          resolvedMode = validatedStepIds.length > 0 ? 'steps' : 'scene';
        }
      }
      await db.transaction(async (tx) => {
        await tx
          .update(npcs)
          .set({
            name: updates.name !== undefined ? String(updates.name || '').trim() || existing.name : existing.name,
            role: updates.role !== undefined ? String(updates.role || 'Inimigo') : existing.role,
            element: updates.element !== undefined ? String(updates.element || 'Nenhum') : existing.element,
            location: updates.location !== undefined ? String(updates.location || '') : existing.location,
            description: updates.description !== undefined ? String(updates.description || '') : existing.description,
            hpCurrent: updates.hp_current !== undefined ? normalizeInt(updates.hp_current, existing.hpCurrent) : existing.hpCurrent,
            hpMax: updates.hp_max !== undefined ? normalizeInt(updates.hp_max, existing.hpMax) : existing.hpMax,
            pdCurrent: updates.pd_current !== undefined ? normalizeInt(updates.pd_current, existing.pdCurrent) : existing.pdCurrent,
            pdMax: updates.pd_max !== undefined ? normalizeInt(updates.pd_max, existing.pdMax) : existing.pdMax,
            rd: updates.rd !== undefined ? normalizeInt(updates.rd, existing.rd) : existing.rd,
            attrFisico: updates.attr_fisico !== undefined ? normalizeInt(updates.attr_fisico, existing.attrFisico) : existing.attrFisico,
            attrMente: updates.attr_mente !== undefined ? normalizeInt(updates.attr_mente, existing.attrMente) : existing.attrMente,
            attrEmocao: updates.attr_emocao !== undefined ? normalizeInt(updates.attr_emocao, existing.attrEmocao) : existing.attrEmocao,
            skillsJson: updates.skills_json !== undefined ? String(updates.skills_json) : existing.skillsJson,
            stats: updates.stats !== undefined ? String(updates.stats || '') : existing.stats,
            actions: updates.actions !== undefined ? String(updates.actions || '') : existing.actions,
          })
          .where(eq(npcs.id, recordId));
        if ((hasStepIds || hasAppearanceMode) && validatedStepIds) {
          await replaceNpcStepAppearances(recordId, existing.sceneId, validatedStepIds, resolvedMode, tx);
        }
      });
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'agents') {
      const [existing] = await db.select().from(agents).where(eq(agents.id, recordId)).limit(1);
      if (!existing) return { data: { error: 'Registro não encontrado.' }, status: 404 };
      const { isOwner } = await getCampaignAccess(existing.campaignId, user);
      const isMine = isUserAssignedToAgent(existing, user);
      if (!isOwner && !isMine) {
        throw new HttpError(403, 'Você só pode editar a sua própria ficha de agente.');
      }
      if (!isOwner && updates.player_email !== undefined) {
        throw new HttpError(403, 'Apenas o Mestre pode atribuir o jogador desta ficha.');
      }
      if (updates.campaign_id !== undefined && normalizeId(updates.campaign_id, 'Campanha') !== existing.campaignId) {
        throw new HttpError(400, 'Não é permitido mover fichas entre campanhas.');
      }
      const nextEmail =
        updates.player_email !== undefined
          ? String(updates.player_email || '').trim().toLowerCase()
          : existing.playerEmail;

      let nextPlayerUserId = existing.playerUserId;
      if (updates.player_email !== undefined && nextEmail !== existing.playerEmail.toLowerCase()) {
        nextPlayerUserId = null;
      } else if (isMine && !nextPlayerUserId) {
        nextPlayerUserId = user.id;
      }

      await db
        .update(agents)
        .set({
          playerEmail: nextEmail,
          playerUserId: nextPlayerUserId,
          name: updates.name !== undefined ? String(updates.name || '').trim() || existing.name : existing.name,
          accentColor: updates.accent_color !== undefined ? String(updates.accent_color || existing.accentColor) : existing.accentColor,
          softColor: updates.soft_color !== undefined ? String(updates.soft_color || existing.softColor) : existing.softColor,
          portraitData: updates.portrait_data !== undefined ? String(updates.portrait_data || '') : existing.portraitData,
          dataJson: updates.data_json !== undefined ? String(updates.data_json) : existing.dataJson,
        })
        .where(eq(agents.id, recordId));
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'board_tokens') {
      const [existing] = await db.select().from(boardTokens).where(eq(boardTokens.id, recordId)).limit(1);
      if (!existing) return { data: { error: 'Registro não encontrado.' }, status: 404 };
      const scene = await getSceneWithAccess(existing.sceneId, user, false);
      const { isOwner } = await getCampaignAccess(scene.campaignId, user);

      if (!isOwner) {
        if (existing.entityType !== 'agent') {
          throw new HttpError(403, 'Apenas o Mestre pode mover tokens de NPCs.');
        }
        const [agent] = await db.select().from(agents).where(eq(agents.id, existing.entityId)).limit(1);
        if (!agent || !isUserAssignedToAgent(agent, user)) {
          throw new HttpError(403, 'Você só pode mover o token do seu próprio agente.');
        }
        const allowedPlayerFields = new Set(['x', 'y']);
        if (Object.keys(updates).some((k) => !allowedPlayerFields.has(k))) {
          throw new HttpError(403, 'Jogadores só podem mover a posição do seu token.');
        }
      }

      const nextSceneId = updates.scene_id !== undefined ? updates.scene_id : existing.sceneId;
      const nextEntityType = updates.entity_type !== undefined ? updates.entity_type : existing.entityType;
      const nextEntityId = updates.entity_id !== undefined ? updates.entity_id : existing.entityId;
      const validated = await validateBoardToken(nextSceneId, nextEntityType, nextEntityId);
      const nextX = updates.x !== undefined ? normalizeCoordinate(updates.x, 'Posição horizontal') : existing.x;
      const nextY = updates.y !== undefined ? normalizeCoordinate(updates.y, 'Posição vertical') : existing.y;
      const nextLocked = updates.locked !== undefined ? normalizeBoolean(updates.locked, 'Estado de bloqueio do token') : existing.locked;

      if (nextLocked === 1) {
        if (
          (updates.x !== undefined && Number(nextX) !== Number(existing.x)) ||
          (updates.y !== undefined && Number(nextY) !== Number(existing.y))
        ) {
          return { data: { error: 'Destrave o elemento antes de mover sua posição.' }, status: 400 };
        }
      }

      await db
        .update(boardTokens)
        .set({
          sceneId: validated.sceneId,
          entityType: String(nextEntityType),
          entityId: validated.entityId,
          x: nextX,
          y: nextY,
          imageData: updates.image_data !== undefined ? normalizeImageData(updates.image_data, 'Imagem do token') : existing.imageData,
          locked: nextLocked,
        })
        .where(eq(boardTokens.id, recordId));
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'board_markers') {
      const [existing] = await db.select().from(boardMarkers).where(eq(boardMarkers.id, recordId)).limit(1);
      if (!existing) return { data: { error: 'Registro não encontrado.' }, status: 404 };
      await getSceneWithAccess(existing.sceneId, user, true);

      const nextSceneId = updates.scene_id !== undefined ? updates.scene_id : existing.sceneId;
      const nextTargetType = updates.target_type !== undefined ? updates.target_type : existing.targetType;
      const nextTargetId = updates.target_id !== undefined ? updates.target_id : existing.targetId;
      const validated = await validateBoardMarker(nextSceneId, nextTargetType, nextTargetId);
      const nextX = updates.x !== undefined ? normalizeCoordinate(updates.x, 'Posição horizontal') : existing.x;
      const nextY = updates.y !== undefined ? normalizeCoordinate(updates.y, 'Posição vertical') : existing.y;
      const nextLocked = updates.locked !== undefined ? normalizeBoolean(updates.locked, 'Estado de bloqueio do marcador') : existing.locked;

      if (nextLocked === 1) {
        if (
          (updates.x !== undefined && Number(nextX) !== Number(existing.x)) ||
          (updates.y !== undefined && Number(nextY) !== Number(existing.y))
        ) {
          return { data: { error: 'Destrave o elemento antes de mover sua posição.' }, status: 400 };
        }
      }

      await db
        .update(boardMarkers)
        .set({
          sceneId: validated.sceneId,
          targetType: String(nextTargetType),
          targetId: validated.targetId,
          x: nextX,
          y: nextY,
          label: updates.label !== undefined ? String(updates.label || '') : existing.label,
          locked: nextLocked,
        })
        .where(eq(boardMarkers.id, recordId));
      return { data: { ok: true }, status: 200 };
    }

    return { data: { error: 'Tabela inválida' }, status: 400 };
  } catch (error) {
    wrapDbError(`handlePut(${routePath})`, error);
  }
}

export async function handleDelete(routePath: string, user: DbUser) {
  try {
    const parts = routePath.split('/').filter(Boolean);
    if (parts.length === 3 && parts[0] === 'api' && parts[1] === 'campaign_sounds') {
      const soundId = normalizeId(parts[2], 'Áudio');
      const [sound] = await db.select().from(campaignSounds).where(eq(campaignSounds.id, soundId)).limit(1);
      if (!sound) return { data: { error: 'Áudio não encontrado.' }, status: 404 };
      await requireCampaignOwner(sound.campaignId, user);
      await db.delete(campaignSounds).where(eq(campaignSounds.id, soundId));
      return { data: { ok: true }, status: 200 };
    }

    if (parts.length === 3 && parts[0] === 'api' && parts[1] === 'scene_media') {
      const mediaId = normalizeId(parts[2], 'Mídia');
      const [media] = await db.select().from(sceneMedia).where(eq(sceneMedia.id, mediaId)).limit(1);
      if (!media) return { data: { error: 'Mídia não encontrada.' }, status: 404 };
      await getSceneWithAccess(media.sceneId, user, true);
      await db.delete(sceneMedia).where(eq(sceneMedia.id, mediaId));
      return { data: { ok: true }, status: 200 };
    }

    const parsed = parseRecordRoute(routePath);
    if ('error' in parsed && parsed.error) return parsed.error;
    const { table, recordId } = parsed as { table: string; recordId: number };

    if (table === 'campaigns') {
      await requireCampaignOwner(recordId, user);
      await db.delete(campaigns).where(eq(campaigns.id, recordId));
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'scenes') {
      await getSceneWithAccess(recordId, user, true);
      await db.transaction(async (tx) => {
        await tx
          .delete(boardMarkers)
          .where(and(eq(boardMarkers.targetType, 'scene'), eq(boardMarkers.targetId, recordId)));
        await tx.delete(scenes).where(eq(scenes.id, recordId));
      });
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'scene_steps') {
      const [step] = await db.select().from(sceneSteps).where(eq(sceneSteps.id, recordId)).limit(1);
      if (!step) return { data: { ok: true }, status: 200 };
      await getSceneWithAccess(step.sceneId, user, true);
      await db.transaction(async (tx) => {
        const stepPois = await tx.select({ id: pois.id }).from(pois).where(eq(pois.stepId, recordId));
        const poiIds = stepPois.map((p) => p.id);
        if (poiIds.length > 0) {
          const poiItems = await tx.select({ id: items.id }).from(items).where(inArray(items.poiId, poiIds));
          const itemIds = poiItems.map((i) => i.id);
          if (itemIds.length > 0) {
            await tx.delete(boardMarkers).where(and(eq(boardMarkers.targetType, 'item'), inArray(boardMarkers.targetId, itemIds)));
            await tx.delete(items).where(inArray(items.id, itemIds));
          }
          await tx.delete(tests).where(inArray(tests.poiId, poiIds));
          await tx.delete(boardMarkers).where(and(eq(boardMarkers.targetType, 'poi'), inArray(boardMarkers.targetId, poiIds)));
          await tx.delete(pois).where(inArray(pois.id, poiIds));
        }
        await tx.delete(tests).where(eq(tests.stepId, recordId));
        await tx.delete(sceneSteps).where(eq(sceneSteps.id, recordId));
      });
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'pois') {
      const [poi] = await db.select().from(pois).where(eq(pois.id, recordId)).limit(1);
      if (!poi) return { data: { ok: true }, status: 200 };
      await getSceneWithAccess(poi.sceneId, user, true);
      await db.transaction(async (tx) => {
        const poiItems = await tx.select({ id: items.id }).from(items).where(eq(items.poiId, recordId));
        const itemIds = poiItems.map((i) => i.id);
        if (itemIds.length > 0) {
          await tx.delete(boardMarkers).where(and(eq(boardMarkers.targetType, 'item'), inArray(boardMarkers.targetId, itemIds)));
          await tx.delete(items).where(inArray(items.id, itemIds));
        }
        await tx.delete(tests).where(eq(tests.poiId, recordId));
        await tx.delete(boardMarkers).where(and(eq(boardMarkers.targetType, 'poi'), eq(boardMarkers.targetId, recordId)));
        await tx.delete(pois).where(eq(pois.id, recordId));
      });
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'tests') {
      const [testRow] = await db.select().from(tests).where(eq(tests.id, recordId)).limit(1);
      if (!testRow) return { data: { ok: true }, status: 200 };
      await getSceneWithAccess(testRow.sceneId, user, true);
      await db.delete(tests).where(eq(tests.id, recordId));
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'items') {
      const [item] = await db.select().from(items).where(eq(items.id, recordId)).limit(1);
      if (!item) return { data: { ok: true }, status: 200 };
      await getSceneWithAccess(item.sceneId, user, true);
      await db.transaction(async (tx) => {
        await tx.delete(boardMarkers).where(and(eq(boardMarkers.targetType, 'item'), eq(boardMarkers.targetId, recordId)));
        await tx.delete(items).where(eq(items.id, recordId));
      });
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'npcs') {
      const [npc] = await db.select().from(npcs).where(eq(npcs.id, recordId)).limit(1);
      if (!npc) return { data: { ok: true }, status: 200 };
      await getSceneWithAccess(npc.sceneId, user, true);
      await db.transaction(async (tx) => {
        await tx.delete(boardTokens).where(and(eq(boardTokens.entityType, 'npc'), eq(boardTokens.entityId, recordId)));
        await tx.delete(npcs).where(eq(npcs.id, recordId));
      });
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'agents') {
      const [agent] = await db.select().from(agents).where(eq(agents.id, recordId)).limit(1);
      if (!agent) return { data: { ok: true }, status: 200 };
      await requireCampaignOwner(agent.campaignId, user);
      await db.transaction(async (tx) => {
        await tx.delete(boardTokens).where(and(eq(boardTokens.entityType, 'agent'), eq(boardTokens.entityId, recordId)));
        await tx.delete(agents).where(eq(agents.id, recordId));
      });
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'scene_links') {
      const [link] = await db.select().from(sceneLinks).where(eq(sceneLinks.id, recordId)).limit(1);
      if (!link) return { data: { ok: true }, status: 200 };
      await requireCampaignOwner(link.campaignId, user);
      await db.delete(sceneLinks).where(eq(sceneLinks.id, recordId));
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'board_tokens') {
      const [token] = await db.select().from(boardTokens).where(eq(boardTokens.id, recordId)).limit(1);
      if (!token) return { data: { ok: true }, status: 200 };
      await getSceneWithAccess(token.sceneId, user, true);
      await db.delete(boardTokens).where(eq(boardTokens.id, recordId));
      return { data: { ok: true }, status: 200 };
    }

    if (table === 'board_markers') {
      const [marker] = await db.select().from(boardMarkers).where(eq(boardMarkers.id, recordId)).limit(1);
      if (!marker) return { data: { ok: true }, status: 200 };
      await getSceneWithAccess(marker.sceneId, user, true);
      await db.delete(boardMarkers).where(eq(boardMarkers.id, recordId));
      return { data: { ok: true }, status: 200 };
    }

    return { data: { error: 'Tabela inválida' }, status: 400 };
  } catch (error) {
    wrapDbError(`handleDelete(${routePath})`, error);
  }
}
