import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createApiRouter, type ApiDependencies } from './src/routes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const STATIC_DIR = path.resolve(__dirname, 'web');
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

export function createApp(deps?: Partial<ApiDependencies>) {
  const app = express();
  app.set('trust proxy', 1);

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use('/api', createApiRouter(deps));

  app.get('/', (_req: Request, res: Response) => {
    res.sendFile(path.join(STATIC_DIR, 'index.html'));
  });

  app.get('/index.html', (_req: Request, res: Response) => {
    res.sendFile(path.join(STATIC_DIR, 'index.html'));
  });

  for (const dir of ['assets', 'css', 'js']) {
    app.use(`/${dir}`, express.static(path.join(STATIC_DIR, dir), { fallthrough: false }));
  }

  app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    if (err && err.status === 404) {
      res.status(404).end();
      return;
    }
    res.status(500).json({ error: 'Erro interno no servidor.' });
  });

  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = createApp();
  app.listen(PORT, HOST, () => {
    console.log(`Escudo do Mestre ativo em http://${HOST}:${PORT}`);
  });
}
