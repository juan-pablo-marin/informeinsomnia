/**
 * Core domain types for the API Status Tracker.
 *
 * These types model the pure-domain layer described in `design.md`
 * (sections "Components and Interfaces" and "Data Models") and are
 * shared across the importers, persistence adapter, reporter and UI.
 *
 * Traceability: Requirements 2.1, 3.1, 3.2, 5.1, 5.3, 6.4, 8.1.
 */

// ---------------------------------------------------------------------------
// Primitive enumerations
// ---------------------------------------------------------------------------

/**
 * HTTP methods accepted by the Importador_Coleccion when extracting
 * endpoints from an Insomnia v4 export file.
 *
 * Traceability: Requirement 2.1.
 */
export type HttpMethod =
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'PATCH'
  | 'DELETE'
  | 'OPTIONS'
  | 'HEAD';

/**
 * Functional state assigned by the QA to an Endpoint in a given
 * Entorno_Tracking. Mapped 1:1 to the visual indicators on the Tablero
 * (`✅`, `❌`, `⚠️`).
 *
 * Traceability: Requirement 5.3.
 */
export type Estado = 'funcionando' | 'fallando' | 'parcial';

/**
 * Tracking environment. Distinct from Insomnia's own "environments"
 * (Insomnia_Environment); see Glossary in the requirements document.
 *
 * Traceability: Requirement 5.1.
 */
export type Entorno_Tracking = 'staging' | 'local';

// ---------------------------------------------------------------------------
// Coleccion model
// ---------------------------------------------------------------------------

/**
 * Internal representation of a single endpoint extracted from an
 * Insomnia v4 export. Only the five "safe" fields enumerated by the
 * Scrubber are kept; sensitive fields (headers, body, authentication,
 * parameters, environment) are dropped at import time.
 *
 * The `endpointId` is either the original Insomnia `_id` (when present
 * and non-empty after `trim`) or a deterministic `gen_<hex32>` produced
 * by the Hasher.
 *
 * Traceability: Requirements 3.1, 3.2, 8.1.
 */
export interface Endpoint {
  /** `_id` from Insomnia if non-empty after `trim`, else `gen_<hex32>`. */
  readonly endpointId: string;
  /** `name` field of the original Insomnia request. */
  readonly nombre: string;
  /** HTTP method from the Insomnia request. */
  readonly metodo: HttpMethod;
  /** Original URL text, with `{{...}}` variables preserved (never resolved). */
  readonly url: string;
  /** Hierarchical folder path, e.g. `["API", "Auth"]`. Empty for root-level requests. */
  readonly folderPath: readonly string[];
}

/**
 * Hierarchical tree of folders preserving the original Insomnia
 * structure. The root node uses an empty `nombre` (`''`).
 *
 * Traceability: Requirement 2.8.
 */
export interface CarpetaArbol {
  readonly nombre: string;
  readonly endpoints: readonly Endpoint[];
  readonly hijos: readonly CarpetaArbol[];
}

/**
 * Internal collection produced by the Importador_Coleccion. Contains
 * both a flat ordered list of endpoints (stable order of appearance,
 * useful for reporting) and the folder tree (used by the Tablero for
 * grouped rendering).
 *
 * Traceability: Requirements 2.1, 2.6, 2.8.
 */
export interface ColeccionInterna {
  /** ISO 8601 UTC timestamp of when the collection was imported. */
  readonly importadaEn: string;
  /** Flat list of endpoints in original appearance order. */
  readonly endpoints: readonly Endpoint[];
  /** Folder tree mirroring the Insomnia hierarchy. */
  readonly carpetas: CarpetaArbol;
}

// ---------------------------------------------------------------------------
// Estados model
// ---------------------------------------------------------------------------

/**
 * A single state entry attached to a `(endpointId, environment)` pair.
 *
 * `nota` is `''` when no note has been recorded; its length is bounded
 * to 500 characters by the application layer (Requirement 5.7, 5.9).
 * `timestamp` is an ISO 8601 UTC string updated on every state or note
 * change (Requirement 5.10).
 *
 * Traceability: Requirements 5.1, 5.3, 5.7, 5.10, 6.4.
 */
export interface EstadoEntrada {
  readonly endpointId: string;
  readonly environment: Entorno_Tracking;
  readonly status: Estado;
  /** Free-text note; `''` when absent. Max length enforced upstream. */
  readonly nota: string;
  /** ISO 8601 UTC timestamp of the last status/note change. */
  readonly timestamp: string;
}

/**
 * Map of all state entries keyed by the composite key
 * `${endpointId}::${environment}` produced by {@link keyOf}.
 *
 * Note: with `noUncheckedIndexedAccess`, indexed reads return
 * `EstadoEntrada | undefined`, which is the desired behavior since a
 * given endpoint may not yet have a state in a given environment.
 *
 * Traceability: Requirements 5.1, 5.2.
 */
export type EstadosMap = Record<string, EstadoEntrada>;

/**
 * Composes the canonical {@link EstadosMap} key for a given endpoint
 * and tracking environment.
 *
 * The separator `'::'` is chosen because it cannot collide with the
 * `gen_<hex32>` IDs produced by the Hasher and is unlikely to appear in
 * Insomnia-native `_id` values (which use `<prefix>_<hash>` form).
 *
 * Traceability: Requirements 5.1, 5.2.
 */
export function keyOf(
  endpointId: string,
  env: Entorno_Tracking,
): string {
  return `${endpointId}::${env}`;
}

// ---------------------------------------------------------------------------
// Importer error codes
// ---------------------------------------------------------------------------

/**
 * Discrete error codes produced by the Importador_Coleccion. Each maps
 * to a specific user-facing message (see "Error Handling" in design.md).
 *
 * Traceability:
 * - `TAMANO_EXCEDIDO`               → Requirement 2.3
 * - `JSON_INVALIDO`                 → Requirement 2.4
 * - `FORMATO_NO_INSOMNIA_V4`        → Requirement 2.5
 * - `SIN_ENDPOINTS`                 → Requirement 2.9
 * - `LECTURA_LOCAL_FALLO`           → Requirement 1.7
 * - `DATOS_SENSIBLES_NO_EXCLUIDOS`  → Requirement 8.3
 */
export type CodigoErrorImport =
  | 'TAMANO_EXCEDIDO'
  | 'JSON_INVALIDO'
  | 'FORMATO_NO_INSOMNIA_V4'
  | 'SIN_ENDPOINTS'
  | 'LECTURA_LOCAL_FALLO'
  | 'DATOS_SENSIBLES_NO_EXCLUIDOS';

/**
 * Discrete error codes produced by the Importador_Estados.
 *
 * Traceability:
 * - `JSON_INVALIDO`        → Requirement 6.5
 * - `FORMATO_INESPERADO`   → Requirement 6.6
 * - `LECTURA_LOCAL_FALLO`  → Requirement 1.7
 */
export type CodigoErrorEstados =
  | 'JSON_INVALIDO'
  | 'FORMATO_INESPERADO'
  | 'LECTURA_LOCAL_FALLO';

// ---------------------------------------------------------------------------
// Importer warnings and result envelopes
// ---------------------------------------------------------------------------

/**
 * Non-fatal warning emitted by the Importador_Coleccion when individual
 * resources are skipped. The shape is a discriminated union over
 * `codigo` so additional warning categories can be introduced without
 * breaking existing consumers.
 *
 * Traceability: Requirement 2.7.
 */
export type AdvertenciaImport = {
  readonly codigo: 'ENDPOINT_OMITIDO_SIN_METODO_O_URL';
  /** How many endpoints were skipped for this reason. */
  readonly cantidad: number;
  /** Human-readable Spanish message ready to render in the UI. */
  readonly mensaje: string;
};

/**
 * Result envelope returned by `Importador_Coleccion.importar`.
 *
 * Discriminated by `ok` so consumers can narrow with a single check.
 * On success, `advertencias` may be empty.
 *
 * Traceability: Requirement 2.12 (the `coleccion` is the validated
 * internal representation).
 */
export type ResultadoImportacionColeccion =
  | {
      readonly ok: true;
      readonly coleccion: ColeccionInterna;
      readonly advertencias: readonly AdvertenciaImport[];
    }
  | {
      readonly ok: false;
      readonly codigoError: CodigoErrorImport;
      readonly mensaje: string;
    };

/**
 * Result envelope returned by `Importador_Estados.importar`.
 *
 * Traceability: Requirements 6.4, 6.5, 6.6.
 */
export type ResultadoImportacionEstados =
  | {
      readonly ok: true;
      readonly estados: EstadosMap;
    }
  | {
      readonly ok: false;
      readonly codigoError: CodigoErrorEstados;
      readonly mensaje: string;
    };


// ---------------------------------------------------------------------------
// Responsables
// ---------------------------------------------------------------------------

/**
 * Mapa de responsable por Endpoint_ID. El responsable es independiente
 * del Entorno_Tracking: una sola persona suele encargarse de un
 * endpoint completo (en staging y en local). Se almacena como
 * `Record<endpointId, string>` para mantener la simetría con
 * `EstadosMap`.
 */
export type ResponsablesMap = Record<string, string>;
