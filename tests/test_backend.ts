import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { NextFunction, Response } from 'express';
import { createApp } from '../server.ts';
import { createRequireAuth, type AuthRequest } from '../src/middleware/auth.ts';
import type { ApiDependencies } from '../src/routes.ts';
import type { DbUser, PortalRole } from '../src/db/users.ts';
import {
  HttpError,
  normalizeBoardOffset,
  normalizeBoolean,
  normalizeCoordinate,
  normalizeGridSize,
  normalizeId,
  normalizeImageData,
  normalizeOptionalId,
  validSoundSignature,
  validVideoSignature,
} from '../src/validation.ts';

const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j/9sAAAAASUVORK5CYII=';

function request(
  server: http.Server,
  method: string,
  routePath: string,
  body: string | Buffer | null = null,
  headers: Record<string, string> = {},
): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  json: Record<string, unknown> | null;
}> {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      reject(new Error('Server address unavailable'));
      return;
    }
    const opts: http.RequestOptions = {
      hostname: '127.0.0.1',
      port: addr.port,
      path: routePath,
      method,
      headers: { ...headers },
    };
    const req = http.request(opts, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const ct = String(res.headers['content-type'] || '');
        let parsed: Record<string, unknown> | null = null;
        if (ct.includes('application/json')) {
          try {
            parsed = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
          } catch {
            parsed = null;
          }
        }
        resolve({
          status: res.statusCode || 0,
          headers: res.headers,
          body: raw,
          json: parsed,
        });
      });
    });
    req.on('error', reject);
    if (body !== null && body !== undefined) {
      req.write(body);
    }
    req.end();
  });
}

function makeFakeDeps(usersByToken: Record<string, DbUser>, overrides: Partial<ApiDependencies> = {}): Partial<ApiDependencies> {
  const requireAuth = createRequireAuth(
    async (token) => {
      const u = usersByToken[token];
      if (!u) {
        throw new Error('Invalid token');
      }
      return {
        uid: u.uid,
        email: u.email,
        name: u.displayName,
      } as never;
    },
    async (uid) => {
      const found = Object.values(usersByToken).find((u) => u.uid === uid);
      if (!found) {
        throw new Error('User not found');
      }
      return { ...found };
    },
  );

  return {
    requireAuth,
    updateUserRole: async (userId, role) => {
      const found = Object.values(usersByToken).find((u) => u.id === userId);
      if (!found) throw new HttpError(404, 'Usuário não encontrado.');
      found.role = role;
      return { ...found };
    },
    fetchAllDataForUser: async (user, viewAs) => ({
      user,
      effectiveView: viewAs || user.role,
      campaigns: [],
    }),
    joinCampaignByInviteCode: async () => ({ status: 200, data: { joined: true } }),
    rotateCampaignInviteCode: async (campaignId) => ({
      status: 200,
      data: { id: Number(campaignId), invite_code: 'NEW999' },
    }),
    fetchSceneMedia: async (id) => ({
      status: 200,
      data: { id: Number(id), scene_id: 1, kind: 'video', video_url: `/api/scene_media/${id}/video` },
    }),
    fetchBoardSceneAssets: async () => ({
      status: 200,
      data: { map_image_data: '', token_images: {} },
    }),
    fetchCampaignBoardAssets: async () => ({
      status: 200,
      data: { scenes: {} },
    }),
    getStreamMedia: async (kind) => ({
      mime: kind === 'video' ? 'video/mp4' : 'audio/mpeg',
      size: 10,
      buffer: Buffer.from('0123456789'),
    }),
    storeSceneVideo: async () => ({ status: 201, data: { id: 1 } }),
    storeCampaignSound: async () => ({ status: 201, data: { id: 1 } }),
    handlePost: async (_path, _body, user) => {
      if (user.role === 'player') {
        throw new HttpError(403, 'Apenas o Mestre pode realizar esta ação.');
      }
      return { status: 201, data: { id: 1 } };
    },
    handlePut: async () => ({ status: 200, data: { ok: true } }),
    handleDelete: async (_path, user) => {
      if (user.role === 'player') {
        throw new HttpError(403, 'Apenas o Mestre pode excluir registros.');
      }
      return { status: 200, data: { ok: true } };
    },
    ...overrides,
  };
}

test('requireAuth rejects missing tokens, enforces allowQueryToken strictly, and verifies Bearer tokens', async () => {
  const mestre: DbUser = {
    id: 1,
    uid: 'uid-mestre',
    email: 'mestre@example.com',
    displayName: 'Mestre',
    role: 'mestre',
  };
  const customAuth = createRequireAuth(
    async (token) => {
      if (token === 'valid') {
        return { uid: 'uid-mestre', email: 'mestre@example.com', name: 'Mestre' } as never;
      }
      if (token === 'no-email') {
        return { uid: 'uid-no-email', email: '', name: 'SemEmail' } as never;
      }
      throw new Error('Bad token');
    },
    async () => mestre,
  );

  const runMiddleware = (
    mw: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>,
    req: Partial<AuthRequest>,
  ) =>
    new Promise<{ status: number; json: unknown; nextCalled: boolean; dbUser?: DbUser }>((resolve) => {
      let statusCode = 200;
      let payload: unknown = null;
      let nextCalled = false;
      const res = {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(data: unknown) {
          payload = data;
          resolve({ status: statusCode, json: payload, nextCalled });
          return this;
        },
      } as unknown as Response;

      void mw(req as AuthRequest, res, () => {
        nextCalled = true;
        resolve({ status: statusCode, json: payload, nextCalled, dbUser: req.dbUser });
      });
    });

  // 1. Missing token
  const missingRes = await runMiddleware(customAuth({ allowQueryToken: false }), {
    method: 'GET',
    headers: {},
    query: {},
  });
  assert.equal(missingRes.status, 401);
  assert.equal(missingRes.nextCalled, false);

  // 2. Query token rejected when allowQueryToken=false
  const queryBlocked = await runMiddleware(customAuth({ allowQueryToken: false }), {
    method: 'GET',
    headers: {},
    query: { token: 'valid' },
  });
  assert.equal(queryBlocked.status, 401);

  // 3. Query token rejected on POST even when allowQueryToken=true
  const queryPostBlocked = await runMiddleware(customAuth({ allowQueryToken: true }), {
    method: 'POST',
    headers: {},
    query: { token: 'valid' },
  });
  assert.equal(queryPostBlocked.status, 401);

  // 4. Query token accepted on GET when allowQueryToken=true
  const queryAllowed = await runMiddleware(customAuth({ allowQueryToken: true }), {
    method: 'GET',
    headers: {},
    query: { token: 'valid' },
  });
  assert.equal(queryAllowed.nextCalled, true);
  assert.equal(queryAllowed.dbUser?.uid, 'uid-mestre');

  // 5. Missing email rejected
  const noEmail = await runMiddleware(customAuth({ allowQueryToken: false }), {
    method: 'GET',
    headers: { authorization: 'Bearer no-email' },
    query: {},
  });
  assert.equal(noEmail.status, 401);

  // 6. Invalid Bearer rejected
  const badBearer = await runMiddleware(customAuth({ allowQueryToken: false }), {
    method: 'GET',
    headers: { authorization: 'Bearer bad' },
    query: {},
  });
  assert.equal(badBearer.status, 401);
});

test('API enforces auth, session roles, viewAs isolation, and HTTP error mapping', async () => {
  const mestre: DbUser = {
    id: 1,
    uid: 'uid-m',
    email: 'mestre@ordem.test',
    displayName: 'Mestre',
    role: 'mestre',
  };
  const player: DbUser = {
    id: 2,
    uid: 'uid-p',
    email: 'player@ordem.test',
    displayName: 'Jogador',
    role: 'player',
  };

  let lastViewAs: PortalRole | undefined;
  const app = createApp(
    makeFakeDeps(
      { 'tok-m': mestre, 'tok-p': player },
      {
        fetchAllDataForUser: async (user, viewAs) => {
          lastViewAs = viewAs;
          return { user, effectiveView: viewAs || user.role };
        },
      },
    ),
  );
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));

  try {
    // Unauthenticated API calls must return 401
    assert.equal((await request(server, 'GET', '/api/data')).status, 401);
    assert.equal(
      (
        await request(server, 'POST', '/api/campaigns', JSON.stringify({ name: 'X' }), {
          'Content-Type': 'application/json',
        })
      ).status,
      401,
    );
    assert.equal((await request(server, 'GET', '/api/scene_media/1/video')).status, 401);

    // /api/auth/me returns the authenticated user
    const meRes = await request(server, 'GET', '/api/auth/me', null, {
      Authorization: 'Bearer tok-m',
    });
    assert.equal(meRes.status, 200);
    assert.equal((meRes.json?.user as DbUser)?.role, 'mestre');

    // /api/data respects viewAs=player for Mestre and forces player view for Player
    await request(server, 'GET', '/api/data', null, { Authorization: 'Bearer tok-m' });
    assert.equal(lastViewAs, undefined);

    await request(server, 'GET', '/api/data?viewAs=player', null, { Authorization: 'Bearer tok-m' });
    assert.equal(lastViewAs, 'player');

    await request(server, 'GET', '/api/data?viewAs=mestre', null, { Authorization: 'Bearer tok-p' });
    assert.equal(lastViewAs, 'player');

    // /api/auth/session validation and role switching
    const plainRes = await request(server, 'POST', '/api/auth/session', '{"role":"player"}', {
      Authorization: 'Bearer tok-m',
      'Content-Type': 'text/plain',
    });
    assert.equal(plainRes.status, 415);

    const invalidRoleRes = await request(
      server,
      'POST',
      '/api/auth/session',
      JSON.stringify({ role: 'admin' }),
      { Authorization: 'Bearer tok-m', 'Content-Type': 'application/json' },
    );
    assert.equal(invalidRoleRes.status, 400);

    const switchRes = await request(
      server,
      'POST',
      '/api/auth/session',
      JSON.stringify({ role: 'player' }),
      { Authorization: 'Bearer tok-m', 'Content-Type': 'application/json' },
    );
    assert.equal(switchRes.status, 200);
    assert.equal((switchRes.json?.user as DbUser)?.role, 'player');

    // Player gets 403 on GM-only CRUD actions
    const forbiddenPost = await request(
      server,
      'POST',
      '/api/campaigns',
      JSON.stringify({ name: 'Invasão' }),
      { Authorization: 'Bearer tok-p', 'Content-Type': 'application/json' },
    );
    assert.equal(forbiddenPost.status, 403);

    const forbiddenDel = await request(server, 'DELETE', '/api/campaigns/1', null, {
      Authorization: 'Bearer tok-p',
    });
    assert.equal(forbiddenDel.status, 403);

    // Invite code rotation endpoint
    const rotateRes = await request(server, 'POST', '/api/campaigns/7/rotate_invite', null, {
      Authorization: 'Bearer tok-m',
    });
    assert.equal(rotateRes.status, 200);
    assert.equal(rotateRes.json?.invite_code, 'NEW999');

    // Media streaming accepts ?token= and supports Range requests (200, 206, 416)
    const fullStream = await request(server, 'GET', '/api/scene_media/1/video?token=tok-p');
    assert.equal(fullStream.status, 200);
    assert.equal(fullStream.body.toString('utf8'), '0123456789');

    const partialStream = await request(server, 'GET', '/api/campaign_sounds/1/audio?token=tok-p', null, {
      Range: 'bytes=2-5',
    });
    assert.equal(partialStream.status, 206);
    assert.equal(partialStream.headers['content-range'], 'bytes 2-5/10');
    assert.equal(partialStream.body.toString('utf8'), '2345');

    const badRange = await request(server, 'GET', '/api/scene_media/1/video?token=tok-p', null, {
      Range: 'bytes=50-90',
    });
    assert.equal(badRange.status, 416);
  } finally {
    server.close();
  }
});

test('static handler serves only web/ assets and hides server source, config, and secrets', async () => {
  const app = createApp(makeFakeDeps({}));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));

  try {
    assert.equal((await request(server, 'GET', '/')).status, 200);
    assert.equal((await request(server, 'GET', '/index.html')).status, 200);
    assert.equal((await request(server, 'GET', '/css/layout.css')).status, 200);
    assert.equal((await request(server, 'GET', '/js/state.js')).status, 200);

    for (const sensitive of [
      '/server.ts',
      '/package.json',
      '/firebase-applet-config.json',
      '/.env.example',
      '/src/routes.ts',
      '/src/db/schema.ts',
      '/../package.json',
    ]) {
      assert.equal((await request(server, 'GET', sensitive)).status, 404, `${sensitive} should be 404`);
    }
  } finally {
    server.close();
  }
});

test('validation helpers verify media magic bytes and numeric bounds', () => {
  assert.equal(normalizeImageData(''), '');
  assert.equal(normalizeImageData(PNG_DATA_URL), PNG_DATA_URL);
  assert.throws(() => normalizeImageData('data:image/png;base64,ZmFrZQ=='), HttpError);
  assert.throws(() => normalizeImageData('data:image/gif;base64,R0lGODlh'), HttpError);

  assert.equal(
    validVideoSignature('video/mp4', Buffer.from([0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0])),
    true,
  );
  assert.equal(validVideoSignature('video/webm', Buffer.from([0x1a, 0x45, 0xdf, 0xa3])), true);
  assert.equal(validVideoSignature('video/mp4', Buffer.from('not-mp4')), false);

  assert.equal(validSoundSignature('audio/ogg', Buffer.from('OggS\x00')), true);
  assert.equal(validSoundSignature('audio/wav', Buffer.from('RIFF\x00\x00\x00\x00WAVE')), true);
  assert.equal(validSoundSignature('audio/mpeg', Buffer.from('ID3\x04')), true);
  assert.equal(validSoundSignature('audio/mpeg', Buffer.from('bad')), false);

  assert.equal(normalizeCoordinate('42.5', 'Posição'), 42.5);
  assert.throws(() => normalizeCoordinate(-1, 'Posição'), HttpError);
  assert.throws(() => normalizeCoordinate(101, 'Posição'), HttpError);

  assert.equal(normalizeGridSize(64), 64);
  assert.throws(() => normalizeGridSize(4), HttpError);
  assert.throws(() => normalizeGridSize(300), HttpError);

  assert.equal(normalizeBoardOffset(250, 'Offset'), 250);
  assert.throws(() => normalizeBoardOffset(-5, 'Offset'), HttpError);

  assert.equal(normalizeId('12', 'Cena'), 12);
  assert.throws(() => normalizeId('0', 'Cena'), HttpError);
  assert.equal(normalizeOptionalId('', 'Etapa'), null);
  assert.equal(normalizeBoolean(true, 'Grade'), 1);
  assert.equal(normalizeBoolean('0', 'Grade'), 0);
  assert.throws(() => normalizeBoolean('yes', 'Grade'), HttpError);
});
