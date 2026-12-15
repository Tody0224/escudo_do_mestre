import express, { type NextFunction, type Request, type Response } from 'express';
import {
  fetchAllDataForUser,
  fetchBoardSceneAssets,
  fetchCampaignBoardAssets,
  fetchSceneMedia,
  getStreamMedia,
  handleDelete,
  handlePost,
  handlePut,
  joinCampaignByInviteCode,
  rotateCampaignInviteCode,
  storeCampaignSound,
  storeSceneVideo,
} from './db/repository.ts';
import { updateUserRole, type DbUser, type PortalRole } from './db/users.ts';
import { requireAuth as defaultRequireAuth, type AuthRequest } from './middleware/auth.ts';
import { HttpError, MAX_STREAMED_VIDEO_BYTES } from './validation.ts';

export interface MediaStreamPayload {
  mime: string;
  size: number;
  buffer: Buffer;
}

export interface ApiResult {
  status: number;
  data: unknown;
}

export interface ApiDependencies {
  requireAuth: (options?: { allowQueryToken?: boolean }) => (
    req: AuthRequest,
    res: Response,
    next: NextFunction,
  ) => Promise<void> | void;
  updateUserRole: (userId: number, role: PortalRole) => Promise<DbUser>;
  fetchAllDataForUser: (user: DbUser, viewAs?: PortalRole) => Promise<unknown>;
  joinCampaignByInviteCode: (rawCode: unknown, user: DbUser) => Promise<ApiResult>;
  rotateCampaignInviteCode: (rawCampaignId: string, user: DbUser) => Promise<ApiResult>;
  fetchSceneMedia: (rawMediaId: string, user: DbUser) => Promise<ApiResult>;
  fetchBoardSceneAssets: (rawSceneId: string, user: DbUser) => Promise<ApiResult>;
  fetchCampaignBoardAssets: (rawCampaignId: string, user: DbUser) => Promise<ApiResult>;
  getStreamMedia: (
    kind: 'video' | 'sound',
    rawMediaId: string,
    user: DbUser,
  ) => Promise<MediaStreamPayload>;
  storeSceneVideo: (
    sceneIdVal: string,
    title: string,
    mime: string,
    buffer: Buffer,
    user: DbUser,
  ) => Promise<ApiResult>;
  storeCampaignSound: (
    campaignIdVal: string,
    title: string,
    mime: string,
    buffer: Buffer,
    user: DbUser,
  ) => Promise<ApiResult>;
  handlePost: (routePath: string, body: unknown, user: DbUser) => Promise<ApiResult>;
  handlePut: (routePath: string, body: unknown, user: DbUser) => Promise<ApiResult>;
  handleDelete: (routePath: string, user: DbUser) => Promise<ApiResult>;
}

const DEFAULT_DEPS: ApiDependencies = {
  requireAuth: defaultRequireAuth,
  updateUserRole,
  fetchAllDataForUser,
  joinCampaignByInviteCode,
  rotateCampaignInviteCode,
  fetchSceneMedia,
  fetchBoardSceneAssets,
  fetchCampaignBoardAssets,
  getStreamMedia,
  storeSceneVideo,
  storeCampaignSound,
  handlePost,
  handlePut,
  handleDelete,
};

function sendMediaStream(req: Request, res: Response, media: MediaStreamPayload): void {
  const { mime, size, buffer } = media;
  const rangeHeader = req.headers.range;

  let start = 0;
  let end = size - 1;

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
    if (!match || (!match[1] && !match[2])) {
      start = size;
    } else if (!match[1]) {
      const suffix = Number(match[2]);
      start = suffix ? Math.max(size - suffix, 0) : size;
    } else {
      start = Number(match[1]);
      if (match[2]) {
        end = Math.min(Number(match[2]), end);
      }
    }

    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= size || start > end) {
      res.status(416);
      res.setHeader('Content-Range', `bytes */${size}`);
      res.setHeader('Content-Length', '0');
      res.end();
      return;
    }

    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  } else {
    res.status(200);
  }

  res.setHeader('Content-Type', mime);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Length', String(end - start + 1));
  res.send(buffer.subarray(start, end + 1));
}

function readRawBody(req: Request, maxBytes = MAX_STREAMED_VIDEO_BYTES): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new HttpError(400, 'O arquivo enviado excede o limite suportado em memória.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', (err) => reject(err));
  });
}

export function createApiRouter(overrides: Partial<ApiDependencies> = {}) {
  const deps: ApiDependencies = { ...DEFAULT_DEPS, ...overrides };
  const router = express.Router();
  const jsonParser = express.json({ limit: '350mb', strict: false });

  const authStrict = deps.requireAuth({ allowQueryToken: false });
  const authMediaStream = deps.requireAuth({ allowQueryToken: true });

  function requireJsonBody(req: Request, res: Response, next: NextFunction): void {
    const contentType = String(req.headers['content-type'] || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (contentType !== 'application/json') {
      res.status(415).json({ error: 'O corpo da requisição deve ser JSON.' });
      return;
    }
    jsonParser(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: 'JSON inválido no corpo da requisição.' });
        return;
      }
      if (
        req.body === undefined ||
        req.body === null ||
        typeof req.body !== 'object' ||
        Array.isArray(req.body)
      ) {
        res.status(400).json({ error: 'O corpo da requisição deve ser um objeto JSON.' });
        return;
      }
      next();
    });
  }

  function wrap(
    handler: (req: AuthRequest, res: Response) => Promise<ApiResult | void> | ApiResult | void,
  ) {
    return async (req: AuthRequest, res: Response) => {
      try {
        const result = await handler(req, res);
        if (result && !res.headersSent) {
          res.status(result.status).json(result.data);
        }
      } catch (err) {
        if (res.headersSent) return;
        if (err instanceof HttpError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        console.error('API route error:', err);
        res.status(500).json({ error: 'Falha interna ao acessar os dados.' });
      }
    };
  }

  // Authenticated streaming routes (supports ?token= for <video> and Audio() elements)
  router.get(
    '/scene_media/:id/video',
    authMediaStream,
    wrap(async (req, res) => {
      const media = await deps.getStreamMedia('video', String(req.params.id), req.dbUser!);
      sendMediaStream(req, res, media);
    }),
  );

  router.get(
    '/campaign_sounds/:id/audio',
    authMediaStream,
    wrap(async (req, res) => {
      const media = await deps.getStreamMedia('sound', String(req.params.id), req.dbUser!);
      sendMediaStream(req, res, media);
    }),
  );

  // All remaining API routes require Authorization: Bearer <token>
  router.use(authStrict);

  router.get(
    '/auth/me',
    wrap((req) => ({
      status: 200,
      data: { user: req.dbUser },
    })),
  );

  router.post(
    '/auth/session',
    requireJsonBody,
    wrap(async (req) => {
      const rawRole = (req.body as Record<string, unknown>).role;
      if (rawRole !== 'mestre' && rawRole !== 'player') {
        throw new HttpError(400, 'Escolha um perfil válido: mestre ou player.');
      }
      const user = await deps.updateUserRole(req.dbUser!.id, rawRole);
      return { status: 200, data: { user } };
    }),
  );

  router.get(
    '/data',
    wrap(async (req) => {
      const user = req.dbUser!;
      const requestedView = req.query.viewAs === 'player' ? 'player' : undefined;
      const viewAs: PortalRole | undefined = user.role === 'player' ? 'player' : requestedView;
      const data = await deps.fetchAllDataForUser(user, viewAs);
      return { data, status: 200 };
    }),
  );

  router.post(
    '/campaigns/:id/rotate_invite',
    wrap((req) => deps.rotateCampaignInviteCode(String(req.params.id), req.dbUser!)),
  );

  router.get(
    '/scene_media/:id',
    wrap((req) => deps.fetchSceneMedia(String(req.params.id), req.dbUser!)),
  );

  router.get(
    '/board/scenes/:id/assets',
    wrap((req) => deps.fetchBoardSceneAssets(String(req.params.id), req.dbUser!)),
  );

  router.get(
    '/campaigns/:id/board_assets',
    wrap((req) => deps.fetchCampaignBoardAssets(String(req.params.id), req.dbUser!)),
  );

  router.post(
    '/scene_media/video',
    wrap(async (req) => {
      const sceneId = req.query.scene_id;
      const title = req.query.title;
      if (typeof sceneId !== 'string' || typeof title !== 'string') {
        throw new HttpError(400, 'Informe a associação e o título da mídia.');
      }
      const mime = String(req.headers['content-type'] || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      const buffer = await readRawBody(req);
      return deps.storeSceneVideo(sceneId, title, mime, buffer, req.dbUser!);
    }),
  );

  router.post(
    '/campaign_sounds/audio',
    wrap(async (req) => {
      const campaignId = req.query.campaign_id;
      const title = req.query.title;
      if (typeof campaignId !== 'string' || typeof title !== 'string') {
        throw new HttpError(400, 'Informe a associação e o título da mídia.');
      }
      const mime = String(req.headers['content-type'] || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      const buffer = await readRawBody(req);
      return deps.storeCampaignSound(campaignId, title, mime, buffer, req.dbUser!);
    }),
  );

  router.use((req: AuthRequest, res: Response, next: NextFunction) => {
    if (req.method === 'POST') {
      requireJsonBody(req, res, () => {
        void wrap((r) => deps.handlePost(`/api${r.path}`, r.body, r.dbUser!))(req, res);
      });
      return;
    }
    if (req.method === 'PUT') {
      requireJsonBody(req, res, () => {
        void wrap((r) => deps.handlePut(`/api${r.path}`, r.body, r.dbUser!))(req, res);
      });
      return;
    }
    if (req.method === 'DELETE') {
      void wrap((r) => deps.handleDelete(`/api${r.path}`, r.dbUser!))(req, res);
      return;
    }
    next();
  });

  return router;
}
