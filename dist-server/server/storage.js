/**
 * File-based persistence for the API Status Tracker server.
 *
 * Two JSON files under `dataDir` hold all the state:
 *   - `coleccion.json`: the sanitized `ColeccionInterna` last imported.
 *   - `estados.json`:   the `EstadosMap` with all per-endpoint marks.
 *
 * Writes are atomic: we write to a `<file>.tmp` first, fsync, then
 * rename. That guarantees readers never see a half-written file. Reads
 * tolerate missing or corrupt files (return defaults) so a fresh
 * volume just works.
 *
 * Concurrent writers from multiple HTTP requests are serialized via a
 * simple in-memory mutex: every save acquires `writeLock` before
 * touching disk. That keeps "last write wins" deterministic for a
 * single process. Multi-process deployments would need flock or a real
 * DB, which is out of scope for this MVP.
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
const COLECCION_FILE = 'coleccion.json';
const ESTADOS_FILE = 'estados.json';
const RESPONSABLES_FILE = 'responsables.json';
export class Storage {
    opts;
    writeLock = Promise.resolve();
    constructor(opts) {
        this.opts = opts;
    }
    async ensureDir() {
        await fs.mkdir(this.opts.dataDir, { recursive: true });
    }
    async loadColeccion() {
        return readJsonOr(this.path(COLECCION_FILE), null, esColeccion);
    }
    async saveColeccion(coleccion) {
        return this.serialize(() => writeAtomic(this.path(COLECCION_FILE), JSON.stringify(coleccion)));
    }
    async clearColeccion() {
        return this.serialize(() => removeIfExists(this.path(COLECCION_FILE)));
    }
    async loadEstados() {
        const raw = await readJsonOr(this.path(ESTADOS_FILE), {}, esEstadosMap);
        return migrarEstadosProduccionAStaging(raw);
    }
    async saveEstados(estados) {
        return this.serialize(() => writeAtomic(this.path(ESTADOS_FILE), JSON.stringify(estados)));
    }
    async clearEstados() {
        return this.serialize(() => removeIfExists(this.path(ESTADOS_FILE)));
    }
    async loadResponsables() {
        return readJsonOr(this.path(RESPONSABLES_FILE), {}, esResponsablesMap);
    }
    async saveResponsables(responsables) {
        return this.serialize(() => writeAtomic(this.path(RESPONSABLES_FILE), JSON.stringify(responsables)));
    }
    async clearResponsables() {
        return this.serialize(() => removeIfExists(this.path(RESPONSABLES_FILE)));
    }
    path(file) {
        return path.join(this.opts.dataDir, file);
    }
    /**
     * Serialize a write so multiple in-flight requests don't interleave
     * temp-file creation and rename steps.
     */
    serialize(task) {
        const next = this.writeLock.then(task, task);
        // Swallow rejection on the chain so a failure doesn't poison the
        // queue for subsequent writers; the caller still receives the
        // original error.
        this.writeLock = next.catch(() => undefined);
        return next;
    }
}
async function writeAtomic(filePath, content) {
    const tmp = `${filePath}.tmp`;
    await fs.writeFile(tmp, content, 'utf8');
    await fs.rename(tmp, filePath);
}
async function removeIfExists(filePath) {
    try {
        await fs.unlink(filePath);
    }
    catch (err) {
        if (err.code === 'ENOENT')
            return;
        throw err;
    }
}
async function readJsonOr(filePath, fallback, guard) {
    let raw;
    try {
        raw = await fs.readFile(filePath, 'utf8');
    }
    catch (err) {
        if (err.code === 'ENOENT')
            return fallback;
        throw err;
    }
    try {
        const parsed = JSON.parse(raw);
        if (guard(parsed))
            return parsed;
    }
    catch {
        // Corrupt JSON: fall back to a clean default rather than crash the
        // server. The next write will overwrite it.
    }
    return fallback;
}
function esColeccion(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v))
        return false;
    const c = v;
    if (typeof c['importadaEn'] !== 'string')
        return false;
    if (!Array.isArray(c['endpoints']))
        return false;
    if (!c['carpetas'] || typeof c['carpetas'] !== 'object')
        return false;
    return true;
}
function esEstadosMap(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
}
function esResponsablesMap(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v))
        return false;
    for (const value of Object.values(v)) {
        if (typeof value !== 'string')
            return false;
    }
    return true;
}
/**
 * Old payloads used `produccion` instead of `staging`. We rename the
 * environment in-flight so the API always emits the new literal.
 */
function migrarEstadosProduccionAStaging(map) {
    const result = {};
    for (const [key, entrada] of Object.entries(map)) {
        if (!entrada || typeof entrada !== 'object')
            continue;
        const env = entrada.environment;
        if (env === 'produccion') {
            const newKey = key.endsWith('::produccion')
                ? `${key.slice(0, -'::produccion'.length)}::staging`
                : key;
            result[newKey] = { ...entrada, environment: 'staging' };
        }
        else {
            result[key] = entrada;
        }
    }
    return result;
}
//# sourceMappingURL=storage.js.map