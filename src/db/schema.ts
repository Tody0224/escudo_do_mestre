import { relations } from 'drizzle-orm';
import {
  customType,
  doublePrecision,
  integer,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  username: text('username').unique(),
  email: text('email').notNull(),
  passwordHash: text('password_hash').notNull().default(''),
  displayName: text('display_name').notNull().default(''),
  role: text('role').notNull().default('mestre'), // 'mestre' | 'player'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const campaigns = pgTable('campaigns', {
  id: serial('id').primaryKey(),
  ownerUserId: integer('owner_user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  inviteCode: text('invite_code').notNull().unique(),
  seasonMechanics: text('season_mechanics').notNull().default(''),
  generalNotes: text('general_notes').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const campaignMembers = pgTable(
  'campaign_members',
  {
    id: serial('id').primaryKey(),
    campaignId: integer('campaign_id')
      .references(() => campaigns.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull().default('player'), // 'mestre' | 'player'
    joinedAt: timestamp('joined_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('idx_campaign_members_unique').on(table.campaignId, table.userId)],
);

export const scenes = pgTable('scenes', {
  id: serial('id').primaryKey(),
  campaignId: integer('campaign_id')
    .references(() => campaigns.id, { onDelete: 'cascade' })
    .notNull(),
  position: integer('position').notNull().default(0),
  title: text('title').notNull(),
  narration: text('narration').notNull().default(''),
  gmNotes: text('gm_notes').notNull().default(''),
  flowX: integer('flow_x').notNull().default(0),
  flowY: integer('flow_y').notNull().default(0),
  mapImageData: text('map_image_data').notNull().default(''),
  gridEnabled: integer('grid_enabled').notNull().default(0),
  gridSize: integer('grid_size').notNull().default(48),
  snapToGrid: integer('snap_to_grid').notNull().default(0),
});

export const sceneLinks = pgTable('scene_links', {
  id: serial('id').primaryKey(),
  campaignId: integer('campaign_id')
    .references(() => campaigns.id, { onDelete: 'cascade' })
    .notNull(),
  fromSceneId: integer('from_scene_id')
    .references(() => scenes.id, { onDelete: 'cascade' })
    .notNull(),
  toSceneId: integer('to_scene_id')
    .references(() => scenes.id, { onDelete: 'cascade' })
    .notNull(),
  label: text('label').notNull().default(''),
});

export const sceneMedia = pgTable('scene_media', {
  id: serial('id').primaryKey(),
  sceneId: integer('scene_id')
    .references(() => scenes.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  kind: text('kind').notNull(),
  dataUrl: text('data_url').notNull().default(''),
  videoMime: text('video_mime').notNull().default(''),
  videoSize: integer('video_size').notNull().default(0),
});

export const sceneMediaChunks = pgTable(
  'scene_media_chunks',
  {
    mediaId: integer('media_id')
      .references(() => sceneMedia.id, { onDelete: 'cascade' })
      .notNull(),
    position: integer('position').notNull(),
    content: bytea('content').notNull(),
  },
  (table) => [primaryKey({ columns: [table.mediaId, table.position] })],
);

export const campaignSounds = pgTable('campaign_sounds', {
  id: serial('id').primaryKey(),
  campaignId: integer('campaign_id')
    .references(() => campaigns.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
});

export const campaignSoundChunks = pgTable(
  'campaign_sound_chunks',
  {
    soundId: integer('sound_id')
      .references(() => campaignSounds.id, { onDelete: 'cascade' })
      .notNull(),
    position: integer('position').notNull(),
    content: bytea('content').notNull(),
  },
  (table) => [primaryKey({ columns: [table.soundId, table.position] })],
);

export const sceneSteps = pgTable('scene_steps', {
  id: serial('id').primaryKey(),
  sceneId: integer('scene_id')
    .references(() => scenes.id, { onDelete: 'cascade' })
    .notNull(),
  position: integer('position').notNull().default(0),
  title: text('title').notNull(),
  narration: text('narration').notNull().default(''),
  gmNotes: text('gm_notes').notNull().default(''),
  completed: integer('completed').notNull().default(0),
});

export const pois = pgTable('pois', {
  id: serial('id').primaryKey(),
  sceneId: integer('scene_id')
    .references(() => scenes.id, { onDelete: 'cascade' })
    .notNull(),
  stepId: integer('step_id'),
  poiType: text('poi_type').notNull().default('Objeto'),
  title: text('title').notNull(),
  skill: text('skill').notNull().default(''),
  dt: integer('dt').notNull().default(7),
  info: text('info').notNull().default(''),
  discovered: integer('discovered').notNull().default(0),
  isHidden: integer('is_hidden').notNull().default(0),
});

export const tests = pgTable('tests', {
  id: serial('id').primaryKey(),
  sceneId: integer('scene_id')
    .references(() => scenes.id, { onDelete: 'cascade' })
    .notNull(),
  stepId: integer('step_id'),
  poiId: integer('poi_id'),
  situation: text('situation').notNull(),
  actionDescription: text('action_description').notNull().default(''),
  mechanicKey: text('mechanic_key').notNull().default('padrao'),
  mechanicName: text('mechanic_name').notNull().default('Teste Padrão'),
  attribute: text('attribute').notNull().default(''),
  skill: text('skill').notNull().default(''),
  dt: integer('dt').notNull().default(7),
  mechanicRules: text('mechanic_rules').notNull().default(''),
  successOutcome: text('success_outcome').notNull().default(''),
  failureOutcome: text('failure_outcome').notNull().default(''),
});

export const npcs = pgTable('npcs', {
  id: serial('id').primaryKey(),
  sceneId: integer('scene_id')
    .references(() => scenes.id, { onDelete: 'cascade' })
    .notNull(),
  appearanceMode: text('appearance_mode').notNull().default('scene'),
  name: text('name').notNull(),
  role: text('role').notNull().default('Inimigo'),
  element: text('element').notNull().default('Nenhum'),
  location: text('location').notNull().default(''),
  description: text('description').notNull().default(''),
  hpCurrent: integer('hp_current').notNull().default(10),
  hpMax: integer('hp_max').notNull().default(10),
  pdCurrent: integer('pd_current').notNull().default(10),
  pdMax: integer('pd_max').notNull().default(10),
  rd: integer('rd').notNull().default(0),
  attrFisico: integer('attr_fisico').notNull().default(6),
  attrMente: integer('attr_mente').notNull().default(6),
  attrEmocao: integer('attr_emocao').notNull().default(6),
  skillsJson: text('skills_json').notNull().default('{}'),
  stats: text('stats').notNull().default(''),
  actions: text('actions').notNull().default(''),
});

export const npcStepAppearances = pgTable(
  'npc_step_appearances',
  {
    npcId: integer('npc_id')
      .references(() => npcs.id, { onDelete: 'cascade' })
      .notNull(),
    stepId: integer('step_id')
      .references(() => sceneSteps.id, { onDelete: 'cascade' })
      .notNull(),
  },
  (table) => [primaryKey({ columns: [table.npcId, table.stepId] })],
);

export const items = pgTable('items', {
  id: serial('id').primaryKey(),
  sceneId: integer('scene_id')
    .references(() => scenes.id, { onDelete: 'cascade' })
    .notNull(),
  poiId: integer('poi_id'),
  name: text('name').notNull(),
  category: text('category').notNull().default('Pista / Documento'),
  description: text('description').notNull().default(''),
  collected: integer('collected').notNull().default(0),
});

export const itemTests = pgTable(
  'item_tests',
  {
    itemId: integer('item_id')
      .references(() => items.id, { onDelete: 'cascade' })
      .notNull(),
    testId: integer('test_id')
      .references(() => tests.id, { onDelete: 'cascade' })
      .notNull(),
  },
  (table) => [primaryKey({ columns: [table.itemId, table.testId] })],
);

export const agents = pgTable('agents', {
  id: serial('id').primaryKey(),
  campaignId: integer('campaign_id')
    .references(() => campaigns.id, { onDelete: 'cascade' })
    .notNull(),
  playerUserId: integer('player_user_id').references(() => users.id, { onDelete: 'set null' }),
  playerEmail: text('player_email').notNull().default(''),
  name: text('name').notNull().default('Nome do Agente'),
  accentColor: text('accent_color').notNull().default('#db2777'),
  softColor: text('soft_color').notNull().default('#fdf2f8'),
  portraitData: text('portrait_data').notNull().default(''),
  dataJson: text('data_json').notNull().default('{}'),
});

export const boardTokens = pgTable(
  'board_tokens',
  {
    id: serial('id').primaryKey(),
    sceneId: integer('scene_id')
      .references(() => scenes.id, { onDelete: 'cascade' })
      .notNull(),
    entityType: text('entity_type').notNull(), // 'agent' | 'npc'
    entityId: integer('entity_id').notNull(),
    x: doublePrecision('x').notNull().default(50),
    y: doublePrecision('y').notNull().default(50),
    imageData: text('image_data').notNull().default(''),
    locked: integer('locked').notNull().default(0),
    isHidden: integer('is_hidden').notNull().default(0),
    imagePosition: text('image_position').notNull().default('center'),
  },
  (table) => [
    uniqueIndex('idx_board_tokens_unique').on(table.sceneId, table.entityType, table.entityId),
  ],
);

export const boardMarkers = pgTable(
  'board_markers',
  {
    id: serial('id').primaryKey(),
    sceneId: integer('scene_id')
      .references(() => scenes.id, { onDelete: 'cascade' })
      .notNull(),
    targetType: text('target_type').notNull(), // 'scene' | 'poi' | 'item'
    targetId: integer('target_id').notNull(),
    x: doublePrecision('x').notNull().default(50),
    y: doublePrecision('y').notNull().default(50),
    label: text('label').notNull().default(''),
    locked: integer('locked').notNull().default(0),
    isHidden: integer('is_hidden').notNull().default(0),
  },
  (table) => [
    uniqueIndex('idx_board_markers_unique').on(table.sceneId, table.targetType, table.targetId),
  ],
);

export const usersRelations = relations(users, ({ many }) => ({
  ownedCampaigns: many(campaigns),
  memberships: many(campaignMembers),
}));

export const campaignsRelations = relations(campaigns, ({ one, many }) => ({
  owner: one(users, {
    fields: [campaigns.ownerUserId],
    references: [users.id],
  }),
  members: many(campaignMembers),
  scenes: many(scenes),
  agents: many(agents),
}));
