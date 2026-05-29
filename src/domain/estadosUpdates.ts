/**
 * Estados update operations.
 *
 * Pure functions that produce a new `EstadosMap` from an existing one
 * by replacing exactly one `(endpointId, environment)` entry. Inputs
 * are never mutated; every other key in the result is the same
 * reference as in the input map, so locality holds (Property 7 in
 * design.md):
 *
 *     for k != (endpointId, env): result[k] === M[k]
 *
 * Traceability: Requirements 5.1, 5.2, 5.3, 5.7, 5.8, 5.9, 5.10.
 *
 * @see design.md "Panel de detalle de Endpoint" and "Property 7"
 */

import { keyOf } from './types';
import type {
  Entorno_Tracking,
  Estado,
  EstadoEntrada,
  EstadosMap,
} from './types';

// ---------------------------------------------------------------------------
// Public constants and result types
// ---------------------------------------------------------------------------

/**
 * Maximum allowed length of a free-form note, in JavaScript string
 * units (UTF-16 code units, matching `String.prototype.length`).
 *
 * Traceability: Requirement 5.7.
 */
export const NOTA_MAX_LENGTH = 500;

/**
 * Reasons why {@link updateNota} may reject a write.
 *
 * - `NOTA_DEMASIADO_LARGA` — `nota.length > NOTA_MAX_LENGTH`
 *   (Requirement 5.9).
 * - `SIN_ESTADO_PREVIO`    — no prior `EstadoEntrada` exists for the
 *   `(endpointId, environment)` pair, and the persisted entry shape
 *   requires a `status`. The Detalle panel surfaces a status control
 *   alongside the note field, so this case is reached only by callers
 *   that bypass that flow.
 */
export type CodigoErrorNota =
  | 'NOTA_DEMASIADO_LARGA'
  | 'SIN_ESTADO_PREVIO';

/**
 * Result envelope returned by {@link updateNota}. The `estados` field
 * is always present so the caller never has to switch on `ok` to read
 * the current state: on success it contains the new map; on failure
 * it returns the original map by reference (Requirement 5.9).
 */
export type ResultadoUpdateNota =
  | {
      readonly ok: true;
      readonly estados: EstadosMap;
    }
  | {
      readonly ok: false;
      readonly codigoError: CodigoErrorNota;
      readonly mensaje: string;
      readonly estados: EstadosMap;
    };

/**
 * Optional dependencies for the update functions. The `now` injector
 * exists to keep these functions deterministic in tests; production
 * callers should omit it so the default `new Date().toISOString()` is
 * used.
 *
 * Traceability: Requirement 5.10.
 */
export interface UpdateOptions {
  readonly now?: () => string;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Default clock: ISO 8601 UTC timestamp at the time of the call. */
function defaultNow(): string {
  return new Date().toISOString();
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Update the Estado for a single `(endpointId, environment)` pair.
 *
 * The returned map:
 *  - holds, at `keyOf(endpointId, env)`, a fresh {@link EstadoEntrada}
 *    with the new `status`, an ISO 8601 UTC `timestamp` and the
 *    previously saved `nota` (or `''` when no prior entry existed);
 *  - keeps every other key as the same reference as the input map
 *    (Property 7 — locality of changes).
 *
 * The input map is never mutated.
 *
 * Traceability: Requirements 5.1, 5.2, 5.3, 5.10.
 *
 * @param M           Current `EstadosMap`.
 * @param endpointId  Endpoint_ID of the target pair.
 * @param env         `Entorno_Tracking` of the target pair.
 * @param status      New `Estado` to assign.
 * @param options     Optional clock injector for tests.
 * @returns A new `EstadosMap` with exactly one entry replaced.
 */
export function updateEstado(
  M: EstadosMap,
  endpointId: string,
  env: Entorno_Tracking,
  status: Estado,
  options: UpdateOptions = {},
): EstadosMap {
  const now = options.now ?? defaultNow;
  const key = keyOf(endpointId, env);
  const previo = M[key];
  const entry: EstadoEntrada = {
    endpointId,
    environment: env,
    status,
    nota: previo?.nota ?? '',
    timestamp: now(),
  };
  return { ...M, [key]: entry };
}

/**
 * Update the nota for a single `(endpointId, environment)` pair.
 *
 * Validation order matches the requirements:
 *  1. If `nota.length > NOTA_MAX_LENGTH` → reject with
 *     `NOTA_DEMASIADO_LARGA` and return the original map unchanged
 *     (Requirement 5.9).
 *  2. If no prior `EstadoEntrada` exists for the pair → reject with
 *     `SIN_ESTADO_PREVIO` and return the original map unchanged. The
 *     persisted entry shape requires a `status`, and the Detalle panel
 *     gates note input behind a status control.
 *  3. Otherwise → produce a new map with the updated `nota` and a
 *     fresh ISO 8601 UTC `timestamp`; the previous `status` is
 *     preserved (Requirement 5.8, 5.10).
 *
 * Locality (Property 7) is preserved: only the targeted key changes;
 * every other key references the same entry as the input map.
 *
 * The input map is never mutated.
 *
 * Traceability: Requirements 5.7, 5.8, 5.9, 5.10.
 *
 * @param M           Current `EstadosMap`.
 * @param endpointId  Endpoint_ID of the target pair.
 * @param env         `Entorno_Tracking` of the target pair.
 * @param nota        New free-form note (max 500 characters).
 * @param options     Optional clock injector for tests.
 */
export function updateNota(
  M: EstadosMap,
  endpointId: string,
  env: Entorno_Tracking,
  nota: string,
  options: UpdateOptions = {},
): ResultadoUpdateNota {
  if (nota.length > NOTA_MAX_LENGTH) {
    return {
      ok: false,
      codigoError: 'NOTA_DEMASIADO_LARGA',
      mensaje: 'La nota supera el limite de 500 caracteres',
      estados: M,
    };
  }

  const key = keyOf(endpointId, env);
  const previo = M[key];
  if (!previo) {
    return {
      ok: false,
      codigoError: 'SIN_ESTADO_PREVIO',
      mensaje:
        'Debe registrar un Estado antes de guardar una nota para este Endpoint y Entorno',
      estados: M,
    };
  }

  const now = options.now ?? defaultNow;
  const entry: EstadoEntrada = {
    endpointId: previo.endpointId,
    environment: previo.environment,
    status: previo.status,
    nota,
    timestamp: now(),
  };
  return {
    ok: true,
    estados: { ...M, [key]: entry },
  };
}
