/**
 * Persistencia_Local: thin adapter over `localStorage` for the API
 * Status Tracker.
 *
 * Stored keys:
 *  - `apiTracker:version`        — schema version (string).
 *  - `apiTracker:estados`        — `EstadosMap` (per-endpoint state).
 *  - `apiTracker:huerfanos`      — orphan `EstadosMap` after reimports.
 *  - `apiTracker:coleccionMeta`  — non-sensitive metadata about the
 *                                  imported collection.
 *  - `apiTracker:coleccion`      — the sanitized `ColeccionInterna`.
 *
 * What we persist about the collection:
 *  - Only the 5 safe fields per endpoint (`endpointId`, `nombre`,
 *    `metodo`, `url`, `folderPath`). The Scrubber already filtered
 *    headers, bodies, authentication and Insomnia_Environment blocks
 *    at import time, so the internal model is free of sensitive data
 *    and is safe to persist (Requirement 8.7).
 *
 * Traceability: Requirements 1.4, 6.1, 6.2, 6.8, 6.10, 8.7.
 */

import type { ColeccionInterna, EstadosMap, ResponsablesMap } from './types';

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

/**
 * Storage keys used by the adapter. All keys are namespaced under
 * `apiTracker:` so the adapter never collides with other apps sharing
 * the same origin.
 */
export const STORAGE_KEYS = {
  version: 'apiTracker:version',
  estados: 'apiTracker:estados',
  huerfanos: 'apiTracker:huerfanos',
  coleccionMeta: 'apiTracker:coleccionMeta',
  coleccion: 'apiTracker:coleccion',
  responsables: 'apiTracker:responsables',
} as const;

/** Current persistence schema version. Stored as a string for forward-compat. */
export const SCHEMA_VERSION = '1';

// ---------------------------------------------------------------------------
// Event API
// ---------------------------------------------------------------------------

/**
 * Why a `cuotaAgotada` event fired:
 * - `quota`        — write failed with `QuotaExceededError` /
 *                    `NS_ERROR_DOM_QUOTA_REACHED`.
 * - `unavailable`  — `localStorage` is missing or threw on access
 *                    (server-side render, sandboxed iframe, browser
 *                    privacy mode).
 */
export type CuotaAgotadaReason = 'quota' | 'unavailable';

/**
 * Payload delivered to subscribers of the `cuotaAgotada` event. The
 * optional `cause` is the underlying error caught by the adapter and is
 * exposed for diagnostics only; it is never persisted.
 */
export interface CuotaAgotadaEvent {
  readonly reason: CuotaAgotadaReason;
  readonly cause?: unknown;
}

export type CuotaAgotadaHandler = (event: CuotaAgotadaEvent) => void;
export type Unsubscribe = () => void;

// ---------------------------------------------------------------------------
// Public interface
// ---------------------------------------------------------------------------

/**
 * Adapter over the browser's `localStorage`. All write paths are
 * atomic: on a quota or platform error, any partial writes already
 * applied are rolled back so the previous state survives intact and a
 * `cuotaAgotada` event is emitted (Requirement 6.10).
 */
export interface LocalStore {
  /** Read the current `EstadosMap`. Returns `{}` when absent or unreadable. */
  loadEstados(): EstadosMap;
  /** Persist the current `EstadosMap`. No-op (with event) if storage is unusable. */
  saveEstados(estados: EstadosMap): void;
  /** Replace the `EstadosMap`. Used by Importador_Estados (Requirement 6.4). */
  replaceEstados(estados: EstadosMap): void;
  /** Remove the `EstadosMap` and the orphan map from storage (Requirement 6.8). */
  clearEstados(): void;
  /** Read the persisted `ColeccionInterna`, or `null` when absent/unreadable. */
  loadColeccion(): ColeccionInterna | null;
  /** Persist the sanitized `ColeccionInterna`. No-op on storage failure. */
  saveColeccion(coleccion: ColeccionInterna): void;
  /** Remove the persisted collection. */
  clearColeccion(): void;
  /** Read the responsables map (endpointId → name). */
  loadResponsables(): ResponsablesMap;
  /** Persist the responsables map. */
  saveResponsables(responsables: ResponsablesMap): void;
  /** Whether `localStorage` is currently usable in this context. */
  isAvailable(): boolean;
  /** Subscribe to `cuotaAgotada` events. Returns an unsubscribe function. */
  onCuotaAgotada(handler: CuotaAgotadaHandler): Unsubscribe;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

/**
 * Options for {@link createLocalStore}. The `storage` override exists
 * to ease unit testing; production callers should invoke
 * `createLocalStore()` with no arguments.
 */
export interface CreateLocalStoreOptions {
  readonly storage?: Storage | null;
}

const PROBE_KEY = 'apiTracker:__probe__';

/**
 * Detects whether an error represents a quota-exceeded condition. Both
 * the standard `QuotaExceededError` (DOMException code 22) and the
 * Firefox-specific `NS_ERROR_DOM_QUOTA_REACHED` (code 1014) are
 * recognised.
 */
function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { readonly name?: unknown; readonly code?: unknown };
  if (typeof e.name === 'string') {
    if (e.name === 'QuotaExceededError') return true;
    if (e.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
  }
  if (typeof e.code === 'number') {
    if (e.code === 22) return true;
    if (e.code === 1014) return true;
  }
  return false;
}

/** Safely resolves the global `localStorage` reference, never throwing. */
function resolveStorage(): Storage | null {
  try {
    if (typeof globalThis === 'undefined') return null;
    const candidate = (globalThis as { readonly localStorage?: Storage })
      .localStorage;
    return candidate ?? null;
  } catch {
    return null;
  }
}

/** Round-trips a probe value to confirm `setItem`/`removeItem` actually work. */
function probeStorage(storage: Storage): boolean {
  try {
    storage.setItem(PROBE_KEY, '1');
    storage.removeItem(PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * Build a new `LocalStore`. The `options.storage` override is intended
 * for unit tests where a stubbed `Storage` implementation is supplied.
 */
function pickStorage(options: CreateLocalStoreOptions): Storage | null {
  // We deliberately avoid `??` here: a caller passing `null` is signalling
  // "no storage" (used by unit tests) and must not be collapsed back to the
  // global `localStorage` resolution path.
  if (options.storage !== undefined) return options.storage;
  return resolveStorage();
}

export function createLocalStore(
  options: CreateLocalStoreOptions = {},
): LocalStore {
  const storage: Storage | null = pickStorage(options);

  const handlers = new Set<CuotaAgotadaHandler>();

  function emitCuotaAgotada(event: CuotaAgotadaEvent): void {
    // Snapshot the subscribers so a handler unsubscribing itself
    // mid-iteration cannot perturb dispatch.
    const snapshot = Array.from(handlers);
    for (const handler of snapshot) {
      try {
        handler(event);
      } catch {
        // Subscriber failures must not break the adapter.
      }
    }
  }

  function isAvailable(): boolean {
    if (!storage) return false;
    return probeStorage(storage);
  }

  /**
   * Snapshot previous values for every key we are about to touch so we
   * can revert atomically if any subsequent `setItem` throws. Returns
   * `null` when the read itself failed (storage transiently unusable),
   * in which case a `cuotaAgotada` event has already been emitted.
   */
  function snapshot(
    s: Storage,
    keys: readonly string[],
  ): Map<string, string | null> | null {
    const previous = new Map<string, string | null>();
    try {
      for (const key of keys) {
        previous.set(key, s.getItem(key));
      }
      return previous;
    } catch (err) {
      const reason: CuotaAgotadaReason = isQuotaError(err)
        ? 'quota'
        : 'unavailable';
      emitCuotaAgotada({ reason, cause: err });
      return null;
    }
  }

  /** Apply a single `[key, value]` write; `value === null` removes the key. */
  function writeEntry(
    s: Storage,
    key: string,
    value: string | null,
  ): void {
    if (value === null) s.removeItem(key);
    else s.setItem(key, value);
  }

  /** Best-effort rollback of writes already applied during a failed commit. */
  function rollback(
    s: Storage,
    written: readonly string[],
    previous: ReadonlyMap<string, string | null>,
  ): void {
    for (const key of written) {
      const prevValue = previous.get(key) ?? null;
      try {
        writeEntry(s, key, prevValue);
      } catch {
        // Best-effort rollback: even if reverting fails we still emit
        // `cuotaAgotada` so the UI can surface the issue (banner) and
        // prompt the QA to export manually.
      }
    }
  }

  /**
   * Atomically apply a list of writes. Each entry is `[key, value]`
   * where `value === null` means "remove this key". On any failure,
   * already-applied writes are reverted and a `cuotaAgotada` event is
   * emitted. Returns `true` only when every write committed.
   */
  function commit(
    entries: ReadonlyArray<readonly [string, string | null]>,
  ): boolean {
    if (!storage) {
      emitCuotaAgotada({ reason: 'unavailable' });
      return false;
    }
    const previous = snapshot(
      storage,
      entries.map(([k]) => k),
    );
    if (previous === null) return false;

    const written: string[] = [];
    try {
      for (const [key, value] of entries) {
        writeEntry(storage, key, value);
        written.push(key);
      }
      return true;
    } catch (err) {
      rollback(storage, written, previous);
      const reason: CuotaAgotadaReason = isQuotaError(err)
        ? 'quota'
        : 'unavailable';
      emitCuotaAgotada({ reason, cause: err });
      return false;
    }
  }

  function loadEstados(): EstadosMap {
    if (!storage) return {};
    let raw: string | null;
    try {
      raw = storage.getItem(STORAGE_KEYS.estados);
    } catch (err) {
      emitCuotaAgotada({ reason: 'unavailable', cause: err });
      return {};
    }
    if (raw === null) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return migrarEstados(parsed as EstadosMap);
      }
    } catch {
      // Corrupt payload: fall through to the empty map so the app can
      // continue from a clean slate without crashing the QA's session.
    }
    return {};
  }

  function persistEstados(estados: EstadosMap): void {
    const payload = JSON.stringify(estados);
    commit([
      [STORAGE_KEYS.version, SCHEMA_VERSION],
      [STORAGE_KEYS.estados, payload],
    ]);
  }

  function saveEstados(estados: EstadosMap): void {
    persistEstados(estados);
  }

  function replaceEstados(estados: EstadosMap): void {
    persistEstados(estados);
  }

  function clearEstados(): void {
    commit([
      [STORAGE_KEYS.estados, null],
      [STORAGE_KEYS.huerfanos, null],
    ]);
  }

  function loadColeccion(): ColeccionInterna | null {
    if (!storage) return null;
    let raw: string | null;
    try {
      raw = storage.getItem(STORAGE_KEYS.coleccion);
    } catch (err) {
      emitCuotaAgotada({ reason: 'unavailable', cause: err });
      return null;
    }
    if (raw === null) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (esColeccionPersistible(parsed)) return parsed;
    } catch {
      // Corrupt payload: fall through to null so the app prompts for a
      // fresh import instead of crashing.
    }
    return null;
  }

  function saveColeccion(coleccion: ColeccionInterna): void {
    const payload = JSON.stringify(coleccion);
    commit([
      [STORAGE_KEYS.version, SCHEMA_VERSION],
      [STORAGE_KEYS.coleccion, payload],
    ]);
  }

  function clearColeccion(): void {
    commit([[STORAGE_KEYS.coleccion, null]]);
  }

  function loadResponsables(): ResponsablesMap {
    if (!storage) return {};
    let raw: string | null;
    try {
      raw = storage.getItem(STORAGE_KEYS.responsables);
    } catch (err) {
      emitCuotaAgotada({ reason: 'unavailable', cause: err });
      return {};
    }
    if (raw === null) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const result: ResponsablesMap = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string') result[k] = v;
        }
        return result;
      }
    } catch {
      // ignore corrupt payload
    }
    return {};
  }

  function saveResponsables(responsables: ResponsablesMap): void {
    const payload = JSON.stringify(responsables);
    commit([
      [STORAGE_KEYS.version, SCHEMA_VERSION],
      [STORAGE_KEYS.responsables, payload],
    ]);
  }

  function onCuotaAgotada(handler: CuotaAgotadaHandler): Unsubscribe {
    handlers.add(handler);
    return () => {
      handlers.delete(handler);
    };
  }

  return {
    loadEstados,
    saveEstados,
    replaceEstados,
    clearEstados,
    loadColeccion,
    saveColeccion,
    clearColeccion,
    loadResponsables,
    saveResponsables,
    isAvailable,
    onCuotaAgotada,
  };
}

/**
 * Backward-compat migration. Older storage payloads used the literal
 * `produccion` for the staging environment. Rewrites those entries to
 * the new `staging` literal and rebuilds the composite keys so the
 * client never sees a mixed-format map.
 */
function migrarEstados(map: EstadosMap): EstadosMap {
  const result: EstadosMap = {};
  for (const [key, entrada] of Object.entries(map)) {
    if (!entrada || typeof entrada !== 'object') continue;
    const oldEnv = (entrada as { environment?: unknown }).environment;
    if (oldEnv === 'produccion') {
      const fixedKey = key.endsWith('::produccion')
        ? `${key.slice(0, -'::produccion'.length)}::staging`
        : key;
      result[fixedKey] = { ...entrada, environment: 'staging' };
    } else {
      result[key] = entrada;
    }
  }
  return result;
}

/**
 * Defensive shape check for a persisted `ColeccionInterna`. Validates
 * the basic shape so a corrupt or tampered payload is rejected and the
 * app falls back to a fresh import.
 */
function esColeccionPersistible(valor: unknown): valor is ColeccionInterna {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return false;
  const v = valor as Record<string, unknown>;
  if (typeof v['importadaEn'] !== 'string') return false;
  if (!Array.isArray(v['endpoints'])) return false;
  if (!v['carpetas'] || typeof v['carpetas'] !== 'object') return false;
  return true;
}
