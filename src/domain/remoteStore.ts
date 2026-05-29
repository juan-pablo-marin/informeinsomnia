/**
 * Remote storage client.
 *
 * Talks to the local Express API (see `server/index.ts`) so multiple
 * QAs sharing the same Docker container see the same coleccion and
 * estados. Falls back to `localStorage` automatically if the API is
 * unreachable, keeping the app usable in offline scenarios.
 */

import type { ColeccionInterna, EstadosMap, Entorno_Tracking, Estado, ResponsablesMap } from './types';
import type { LocalStore, CuotaAgotadaHandler, Unsubscribe } from './localStore';

interface FetchLike {
  (input: string, init?: RequestInit): Promise<Response>;
}

export interface RemoteStoreOptions {
  /** Base URL of the API. Defaults to same origin (`/api`). */
  readonly baseUrl?: string;
  /** Override fetch (used by tests). */
  readonly fetchImpl?: FetchLike;
  /** Local fallback used when the API is unreachable. */
  readonly fallback: LocalStore;
  /** Provider for the current edit key (returns '' when in read-only mode). */
  readonly getEditKey?: () => string;
}

export interface RemoteStore {
  /** Whether the API responded successfully on the last health check. */
  isOnline(): boolean;
  /** Probe `/api/health`; returns true when reachable. */
  ping(): Promise<boolean>;
  /** Verify an edit key against the server. */
  verifyEditKey(key: string): Promise<boolean>;
  /** Read estados from the API (or fallback when offline). */
  loadEstados(): Promise<EstadosMap>;
  /** Persist a single status change. Updates fallback as a write-through cache. */
  setEstado(
    endpointId: string,
    env: Entorno_Tracking,
    status: Estado,
    nota?: string,
  ): Promise<EstadosMap>;
  /** Remove a single state entry. */
  clearEstado(endpointId: string, env: Entorno_Tracking): Promise<EstadosMap>;
  /** Read the persisted coleccion, or null if none. */
  loadColeccion(): Promise<ColeccionInterna | null>;
  /** Persist the imported coleccion. */
  saveColeccion(coleccion: ColeccionInterna): Promise<void>;
  /** Read the responsables map. */
  loadResponsables(): Promise<ResponsablesMap>;
  /** Persist a single responsable. Empty string clears the entry. */
  setResponsable(endpointId: string, nombre: string): Promise<ResponsablesMap>;
  /** Subscribe to cuota / unavailability events from the fallback. */
  onCuotaAgotada(handler: CuotaAgotadaHandler): Unsubscribe;
}

const DEFAULT_BASE = '/api';

export function createRemoteStore(opts: RemoteStoreOptions): RemoteStore {
  const base = opts.baseUrl ?? DEFAULT_BASE;
  const fetchImpl: FetchLike = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const getEditKey = opts.getEditKey ?? (() => '');
  let online = false;

  /** Build headers with the edit key when present. */
  function authHeaders(extra?: HeadersInit): HeadersInit {
    const key = getEditKey();
    const base: Record<string, string> = key.length > 0 ? { 'X-Edit-Key': key } : {};
    if (!extra) return base;
    return { ...base, ...(extra as Record<string, string>) };
  }

  async function ping(): Promise<boolean> {
    try {
      const res = await fetchImpl(`${base}/health`, { method: 'GET' });
      online = res.ok;
      return online;
    } catch {
      online = false;
      return false;
    }
  }

  async function verifyEditKey(key: string): Promise<boolean> {
    try {
      const res = await fetchImpl(`${base}/auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function loadEstados(): Promise<EstadosMap> {
    if (!online) return opts.fallback.loadEstados();
    try {
      const res = await fetchImpl(`${base}/estados`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { estados?: EstadosMap };
      const estados = body.estados ?? {};
      // Write-through cache so the UI keeps working if the network
      // dies later in the session.
      opts.fallback.replaceEstados(estados);
      return estados;
    } catch {
      online = false;
      return opts.fallback.loadEstados();
    }
  }

  async function setEstado(
    endpointId: string,
    env: Entorno_Tracking,
    status: Estado,
    nota = '',
  ): Promise<EstadosMap> {
    if (!online) {
      // Optimistic local update only; we cannot reach the server.
      const current = opts.fallback.loadEstados();
      const next: EstadosMap = {
        ...current,
        [`${endpointId}::${env}`]: {
          endpointId,
          environment: env,
          status,
          nota,
          timestamp: new Date().toISOString(),
        },
      };
      opts.fallback.saveEstados(next);
      return next;
    }
    try {
      const res = await fetchImpl(
        `${base}/estados/${encodeURIComponent(endpointId)}/${env}`,
        {
          method: 'PUT',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ status, nota }),
        },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { estados: EstadosMap };
      opts.fallback.replaceEstados(body.estados);
      return body.estados;
    } catch {
      online = false;
      // Fall back to local-only update.
      return setEstado(endpointId, env, status, nota);
    }
  }

  async function clearEstado(
    endpointId: string,
    env: Entorno_Tracking,
  ): Promise<EstadosMap> {
    if (!online) {
      const current = opts.fallback.loadEstados();
      const k = `${endpointId}::${env}`;
      if (!(k in current)) return current;
      const next = { ...current };
      delete next[k];
      opts.fallback.saveEstados(next);
      return next;
    }
    try {
      const res = await fetchImpl(
        `${base}/estados/${encodeURIComponent(endpointId)}/${env}`,
        { method: 'DELETE', headers: authHeaders() },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { estados: EstadosMap };
      opts.fallback.replaceEstados(body.estados);
      return body.estados;
    } catch {
      online = false;
      return clearEstado(endpointId, env);
    }
  }

  async function loadColeccion(): Promise<ColeccionInterna | null> {
    if (!online) return opts.fallback.loadColeccion();
    try {
      const res = await fetchImpl(`${base}/coleccion`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { coleccion: ColeccionInterna | null };
      const coleccion = body.coleccion ?? null;
      if (coleccion) opts.fallback.saveColeccion(coleccion);
      else opts.fallback.clearColeccion();
      return coleccion;
    } catch {
      online = false;
      return opts.fallback.loadColeccion();
    }
  }

  async function saveColeccion(coleccion: ColeccionInterna): Promise<void> {
    opts.fallback.saveColeccion(coleccion); // optimistic local cache
    if (!online) return;
    try {
      const res = await fetchImpl(`${base}/coleccion`, {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(coleccion),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch {
      online = false;
    }
  }

  function isOnline(): boolean {
    return online;
  }

  async function loadResponsables(): Promise<ResponsablesMap> {
    if (!online) return opts.fallback.loadResponsables();
    try {
      const res = await fetchImpl(`${base}/responsables`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { responsables?: ResponsablesMap };
      const responsables = body.responsables ?? {};
      opts.fallback.saveResponsables(responsables);
      return responsables;
    } catch {
      online = false;
      return opts.fallback.loadResponsables();
    }
  }

  async function setResponsable(
    endpointId: string,
    nombre: string,
  ): Promise<ResponsablesMap> {
    const trimmed = nombre.trim();
    // Optimistic local update.
    const current = opts.fallback.loadResponsables();
    const optimistic: ResponsablesMap = { ...current };
    if (trimmed.length === 0) delete optimistic[endpointId];
    else optimistic[endpointId] = trimmed;
    opts.fallback.saveResponsables(optimistic);

    if (!online) return optimistic;
    try {
      const res = await fetchImpl(
        `${base}/responsables/${encodeURIComponent(endpointId)}`,
        {
          method: 'PUT',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ nombre: trimmed }),
        },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { responsables: ResponsablesMap };
      opts.fallback.saveResponsables(body.responsables);
      return body.responsables;
    } catch {
      online = false;
      return optimistic;
    }
  }

  function onCuotaAgotada(handler: CuotaAgotadaHandler): Unsubscribe {
    return opts.fallback.onCuotaAgotada(handler);
  }

  return {
    isOnline,
    ping,
    verifyEditKey,
    loadEstados,
    setEstado,
    clearEstado,
    loadColeccion,
    saveColeccion,
    loadResponsables,
    setResponsable,
    onCuotaAgotada,
  };
}
