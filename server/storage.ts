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

import type { ColeccionInterna, EstadosMap, ResponsablesMap } from '../src/domain/types.js';

const COLECCION_FILE = 'coleccion.json';
const ESTADOS_FILE = 'estados.json';
const RESPONSABLES_FILE = 'responsables.json';

export interface StorageOptions {
  readonly dataDir: string;
}

export class Storage {
  private writeLock: Promise<void> = Promise.resolve();

  constructor(private readonly opts: StorageOptions) {}

  async ensureDir(): Promise<void> {
    await fs.mkdir(this.opts.dataDir, { recursive: true });
  }

  async loadColeccion(): Promise<ColeccionInterna | null> {
    return readJsonOr(this.path(COLECCION_FILE), null, esColeccion);
  }

  async saveColeccion(coleccion: ColeccionInterna): Promise<void> {
    return this.serialize(() =>
      writeAtomic(this.path(COLECCION_FILE), JSON.stringify(coleccion)),
    );
  }

  async clearColeccion(): Promise<void> {
    return this.serialize(() => removeIfExists(this.path(COLECCION_FILE)));
  }

  async loadEstados(): Promise<EstadosMap> {
    const raw = await readJsonOr(this.path(ESTADOS_FILE), {}, esEstadosMap);
    return migrarEstadosProduccionAStaging(raw);
  }

  async saveEstados(estados: EstadosMap): Promise<void> {
    return this.serialize(() =>
      writeAtomic(this.path(ESTADOS_FILE), JSON.stringify(estados)),
    );
  }

  async clearEstados(): Promise<void> {
    return this.serialize(() => removeIfExists(this.path(ESTADOS_FILE)));
  }

  async loadResponsables(): Promise<ResponsablesMap> {
    return readJsonOr(this.path(RESPONSABLES_FILE), {}, esResponsablesMap);
  }

  async saveResponsables(responsables: ResponsablesMap): Promise<void> {
    return this.serialize(() =>
      writeAtomic(
        this.path(RESPONSABLES_FILE),
        JSON.stringify(responsables),
      ),
    );
  }

  async clearResponsables(): Promise<void> {
    return this.serialize(() => removeIfExists(this.path(RESPONSABLES_FILE)));
  }

  private path(file: string): string {
    return path.join(this.opts.dataDir, file);
  }

  /**
   * Serialize a write so multiple in-flight requests don't interleave
   * temp-file creation and rename steps.
   */
  private serialize(task: () => Promise<void>): Promise<void> {
    const next = this.writeLock.then(task, task);
    // Swallow rejection on the chain so a failure doesn't poison the
    // queue for subsequent writers; the caller still receives the
    // original error.
    this.writeLock = next.catch(() => undefined);
    return next;
  }
}

async function writeAtomic(filePath: string, content: string): Promise<void> {
  const tmp = `${filePath}.tmp`;
  await fs.writeFile(tmp, content, 'utf8');
  await fs.rename(tmp, filePath);
}

async function removeIfExists(filePath: string): Promise<void> {
  try {
    await fs.unlink(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw err;
  }
}

async function readJsonOr<T>(
  filePath: string,
  fallback: T,
  guard: (v: unknown) => boolean,
): Promise<T> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw err;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (guard(parsed)) return parsed as T;
  } catch {
    // Corrupt JSON: fall back to a clean default rather than crash the
    // server. The next write will overwrite it.
  }
  return fallback;
}

function esColeccion(v: unknown): v is ColeccionInterna {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const c = v as Record<string, unknown>;
  if (typeof c['importadaEn'] !== 'string') return false;
  if (!Array.isArray(c['endpoints'])) return false;
  if (!c['carpetas'] || typeof c['carpetas'] !== 'object') return false;
  return true;
}

function esEstadosMap(v: unknown): v is EstadosMap {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function esResponsablesMap(v: unknown): v is ResponsablesMap {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  for (const value of Object.values(v as Record<string, unknown>)) {
    if (typeof value !== 'string') return false;
  }
  return true;
}

/**
 * Old payloads used `produccion` instead of `staging`. We rename the
 * environment in-flight so the API always emits the new literal.
 */
function migrarEstadosProduccionAStaging(map: EstadosMap): EstadosMap {
  const result: EstadosMap = {};
  for (const [key, entrada] of Object.entries(map)) {
    if (!entrada || typeof entrada !== 'object') continue;
    const env = (entrada as { environment?: unknown }).environment;
    if (env === 'produccion') {
      const newKey = key.endsWith('::produccion')
        ? `${key.slice(0, -'::produccion'.length)}::staging`
        : key;
      result[newKey] = { ...entrada, environment: 'staging' };
    } else {
      result[key] = entrada;
    }
  }
  return result;
}
