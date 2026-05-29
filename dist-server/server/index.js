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
import { Storage } from './storage.js';
import { keyOf } from '../src/domain/types.js';
const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const PORT = Number(process.env['PORT'] ?? 9091);
const DATA_DIR = process.env['DATA_DIR'] ?? path.resolve(__dirname, '../data');
const STATIC_DIR = process.env['STATIC_DIR'] ?? path.resolve(__dirname, '../dist');
const ENTORNOS = ['produccion', 'local'];
const ESTADOS_VALIDOS = [
    'funcionando',
    'fallando',
    'parcial',
];
const storage = new Storage({ dataDir: DATA_DIR });
async function main() {
    await storage.ensureDir();
    const app = express();
    app.use(express.json({ limit: '60mb' }));
    app.get('/api/health', (_req, res) => {
        res.json({ ok: true });
    });
    // ----- Coleccion -----
    app.get('/api/coleccion', async (_req, res) => {
        const coleccion = await storage.loadColeccion();
        res.json({ coleccion });
    });
    app.put('/api/coleccion', async (req, res) => {
        const body = req.body;
        if (!body || typeof body !== 'object') {
            res.status(400).json({ error: 'Body must be a Coleccion object' });
            return;
        }
        // Trust the client's already-sanitized model: the Scrubber ran in
        // the browser before posting.
        await storage.saveColeccion(body);
        res.status(204).end();
    });
    app.delete('/api/coleccion', async (_req, res) => {
        await storage.clearColeccion();
        res.status(204).end();
    });
    // ----- Estados -----
    app.get('/api/estados', async (_req, res) => {
        const estados = await storage.loadEstados();
        res.json({ estados });
    });
    app.put('/api/estados/:endpointId/:env', async (req, res) => {
        const endpointId = String(req.params['endpointId'] ?? '');
        const env = String(req.params['env'] ?? '');
        if (!endpointId) {
            res.status(400).json({ error: 'endpointId required' });
            return;
        }
        if (!ENTORNOS.includes(env)) {
            res.status(400).json({ error: `env must be one of ${ENTORNOS.join(', ')}` });
            return;
        }
        const body = (req.body ?? {});
        if (!ESTADOS_VALIDOS.includes(body.status)) {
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
        const estados = await storage.loadEstados();
        const k = keyOf(endpointId, env);
        const next = {
            ...estados,
            [k]: {
                endpointId,
                environment: env,
                status: body.status,
                nota,
                timestamp: new Date().toISOString(),
            },
        };
        await storage.saveEstados(next);
        res.json({ estados: next });
    });
    app.delete('/api/estados/:endpointId/:env', async (req, res) => {
        const endpointId = String(req.params['endpointId'] ?? '');
        const env = String(req.params['env'] ?? '');
        if (!endpointId || !ENTORNOS.includes(env)) {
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
    });
    app.delete('/api/estados', async (_req, res) => {
        await storage.clearEstados();
        res.status(204).end();
    });
    // ----- Static frontend -----
    // Only serve the static bundle when the dist directory exists. In
    // dev we typically run Vite separately on its own port.
    app.use(express.static(STATIC_DIR, { maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (_req, res) => {
        res.sendFile(path.join(STATIC_DIR, 'index.html'), (err) => {
            if (err)
                res.status(404).send('Not found');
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
//# sourceMappingURL=index.js.map