/**
 * HTTP server for the API Status Tracker.
 *
 * Exposes a small REST API for collection + estados state, and serves
 * the bundled frontend at the root. Designed to run inside a Docker
 * container with a persistent volume mounted at `/app/data`.
 */

import * as path from 'node:path';
import * as url from 'node:url';

import express from 'express';
import type { Request, Response } from 'express';

import { Storage } from './storage.js';
import type { Estado, EstadosMap, Entorno_Tracking, ResponsablesMap } from '../src/domain/types.js';
import { keyOf } from '../src/domain/types.js';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));

const PORT = Number(process.env['PORT'] ?? 9091);
const DATA_DIR = process.env['DATA_DIR'] ?? path.resolve(__dirname, '../data');
const STATIC_DIR =
  process.env['STATIC_DIR'] ?? path.resolve(__dirname, '../dist');
const EDIT_KEY = process.env['EDIT_KEY'] ?? 'ApeSena123';

const ENTORNOS: ReadonlyArray<Entorno_Tracking> = ['staging', 'local'];
/** Aliases accepted on input for backward compatibility. */
const ENTORNO_ALIASES: Record<string, Entorno_Tracking> = {
  staging: 'staging',
  local: 'local',
  produccion: 'staging',
};
const ESTADOS_VALIDOS: ReadonlyArray<Estado> = [
  'funcionando',
  'fallando',
  'parcial',
];

const storage = new Storage({ dataDir: DATA_DIR });

async function main(): Promise<void> {
  await storage.ensureDir();

  const app = express();
  app.use(express.json({ limit: '60mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Middleware: only allow write operations when a valid edit key is
  // supplied. The key may travel either as `X-Edit-Key` header (used by
  // the SPA) or as a JSON `_editKey` field on the body (fallback for
  // tooling like curl). Read endpoints stay public.
  function requireEditKey(req: Request, res: Response, next: () => void): void {
    const headerKey = req.header('x-edit-key');
    const bodyKey =
      req.body && typeof req.body === 'object'
        ? (req.body as { _editKey?: unknown })._editKey
        : undefined;
    const provided = headerKey ?? (typeof bodyKey === 'string' ? bodyKey : '');
    if (provided === EDIT_KEY && EDIT_KEY.length > 0) {
      next();
      return;
    }
    res.status(401).json({ error: 'Edit key required' });
  }

  // Auth probe: clients call this once to validate the key. Returns
  // 200 on success and 401 on failure; nothing is stored server-side
  // because the key itself is the credential carried per request.
  app.post('/api/auth', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { key?: unknown };
    const key = typeof body.key === 'string' ? body.key : '';
    if (key === EDIT_KEY && EDIT_KEY.length > 0) {
      res.json({ ok: true });
      return;
    }
    res.status(401).json({ error: 'Invalid key' });
  });

  // ----- Coleccion -----
  app.get('/api/coleccion', async (_req: Request, res: Response) => {
    const coleccion = await storage.loadColeccion();
    res.json({ coleccion });
  });

  app.put('/api/coleccion', requireEditKey, async (req: Request, res: Response) => {
    const body: unknown = req.body;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Body must be a Coleccion object' });
      return;
    }
    // Trust the client's already-sanitized model: the Scrubber ran in
    // the browser before posting.
    await storage.saveColeccion(body as never);
    res.status(204).end();
  });

  app.delete('/api/coleccion', requireEditKey, async (_req: Request, res: Response) => {
    await storage.clearColeccion();
    res.status(204).end();
  });

  // ----- Estados -----
  app.get('/api/estados', async (_req: Request, res: Response) => {
    const estados = await storage.loadEstados();
    res.json({ estados });
  });

  app.put('/api/estados/:endpointId/:env', requireEditKey, async (req: Request, res: Response) => {
    const endpointId = String(req.params['endpointId'] ?? '');
    const rawEnv = String(req.params['env'] ?? '').toLowerCase();
    if (!endpointId) {
      res.status(400).json({ error: 'endpointId required' });
      return;
    }
    const env = ENTORNO_ALIASES[rawEnv];
    if (!env) {
      res.status(400).json({ error: `env must be one of ${ENTORNOS.join(', ')}` });
      return;
    }
    const body = (req.body ?? {}) as { status?: unknown; nota?: unknown };
    if (!ESTADOS_VALIDOS.includes(body.status as Estado)) {
      res.status(400).json({
        error: `status must be one of ${ESTADOS_VALIDOS.join(', ')}`,
      });
      return;
    }
    const nota = typeof body.nota === 'string' ? body.nota : '';
    if (nota.length > 500) {
      res.status(400).json({ error: 'nota max length is 500' });
      return;
    }

    const estados: EstadosMap = await storage.loadEstados();
    const k = keyOf(endpointId, env);
    const next: EstadosMap = {
      ...estados,
      [k]: {
        endpointId,
        environment: env,
        status: body.status as Estado,
        nota,
        timestamp: new Date().toISOString(),
      },
    };
    await storage.saveEstados(next);
    res.json({ estados: next });
  });

  app.delete(
    '/api/estados/:endpointId/:env',
    requireEditKey,
    async (req: Request, res: Response) => {
      const endpointId = String(req.params['endpointId'] ?? '');
      const rawEnv = String(req.params['env'] ?? '').toLowerCase();
      const env = ENTORNO_ALIASES[rawEnv];
      if (!endpointId || !env) {
        res.status(400).json({ error: 'invalid endpointId or env' });
        return;
      }
      const estados = await storage.loadEstados();
      const k = keyOf(endpointId, env);
      if (!(k in estados)) {
        res.json({ estados });
        return;
      }
      const next = { ...estados };
      delete next[k];
      await storage.saveEstados(next);
      res.json({ estados: next });
    },
  );

  app.delete('/api/estados', requireEditKey, async (_req: Request, res: Response) => {
    await storage.clearEstados();
    res.status(204).end();
  });

  // ----- Responsables -----
  app.get('/api/responsables', async (_req: Request, res: Response) => {
    const responsables = await storage.loadResponsables();
    res.json({ responsables });
  });

  app.put('/api/responsables/:endpointId', requireEditKey, async (req: Request, res: Response) => {
    const endpointId = String(req.params['endpointId'] ?? '');
    if (!endpointId) {
      res.status(400).json({ error: 'endpointId required' });
      return;
    }
    const body = (req.body ?? {}) as { nombre?: unknown };
    const nombre = typeof body.nombre === 'string' ? body.nombre.trim() : '';
    if (nombre.length > 100) {
      res.status(400).json({ error: 'nombre max length is 100' });
      return;
    }
    const responsables: ResponsablesMap = await storage.loadResponsables();
    const next: ResponsablesMap = { ...responsables };
    if (nombre.length === 0) delete next[endpointId];
    else next[endpointId] = nombre;
    await storage.saveResponsables(next);
    res.json({ responsables: next });
  });

  app.delete(
    '/api/responsables/:endpointId',
    requireEditKey,
    async (req: Request, res: Response) => {
      const endpointId = String(req.params['endpointId'] ?? '');
      if (!endpointId) {
        res.status(400).json({ error: 'endpointId required' });
        return;
      }
      const responsables = await storage.loadResponsables();
      if (!(endpointId in responsables)) {
        res.json({ responsables });
        return;
      }
      const next = { ...responsables };
      delete next[endpointId];
      await storage.saveResponsables(next);
      res.json({ responsables: next });
    },
  );

  // ----- Static frontend -----
  // Only serve the static bundle when the dist directory exists. In
  // dev we typically run Vite separately on its own port.
  app.use(express.static(STATIC_DIR, { maxAge: '1h' }));
  app.get(/^\/(?!api\/).*/, (_req: Request, res: Response) => {
    res.sendFile(path.join(STATIC_DIR, 'index.html'), (err) => {
      if (err) res.status(404).send('Not found');
    });
  });

  app.listen(PORT, () => {
    console.log(`[api-status-tracker] listening on :${PORT}`);
    console.log(`[api-status-tracker] data dir: ${DATA_DIR}`);
    console.log(`[api-status-tracker] static dir: ${STATIC_DIR}`);
  });
}

main().catch((err) => {
  console.error('Fatal error starting server:', err);
  process.exit(1);
});
