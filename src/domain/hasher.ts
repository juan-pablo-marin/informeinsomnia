/**
 * Hasher: generador de Endpoint_ID estable.
 *
 * Asigna a cada Endpoint un identificador determinista que sobrevive a
 * reimportaciones de la Coleccion. Si Insomnia provee un `_id`
 * no vacio se reutiliza tal cual; en caso contrario se computa un hash
 * SHA-256 truncado de `(method, url, folderPath)` para que dos archivos
 * con los mismos atributos produzcan siempre el mismo Endpoint_ID.
 *
 * Traceability: Requirements 3.1, 3.2.
 *
 * @see design.md "Hasher (generador de Endpoint_ID)"
 */

import type { HttpMethod } from './types';

/**
 * Entrada minima necesaria para resolver el Endpoint_ID. Se modela como
 * un objeto con `readonly` para reflejar que el Hasher es una funcion
 * pura (modulo la llamada a `crypto.subtle.digest`).
 */
export interface EnsureEndpointIdInput {
  /** `_id` original tal como viene del archivo Insomnia, si existe. */
  readonly _id?: string;
  /** Metodo HTTP del request. */
  readonly method: HttpMethod;
  /** URL textual con variables `{{...}}` preservadas. */
  readonly url: string;
  /** Ruta jerarquica de carpetas del request. */
  readonly folderPath: readonly string[];
}

/** Prefijo aplicado a los IDs generados para distinguirlos de los nativos. */
const GENERATED_ID_PREFIX = 'gen_';

/** Numero de bytes del digest SHA-256 que se conservan tras truncar. */
const HASH_BYTES = 16;

/**
 * Codifica un `Uint8Array` como cadena hexadecimal en minusculas, con
 * dos caracteres por byte (sin separadores). Una vista de 16 bytes
 * produce 32 caracteres hex.
 */
function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    // `toString(16)` no zero-pad; necesitamos exactamente 2 chars por byte.
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Construye la representacion canonica de un Endpoint para hashing.
 * El metodo se normaliza a mayusculas; las carpetas se unen con `/`.
 * Los separadores `\n` evitan colisiones triviales entre componentes.
 */
function buildCanonicalString(
  method: HttpMethod,
  url: string,
  folderPath: readonly string[],
): string {
  return `${method.toUpperCase()}\n${url}\n${folderPath.join('/')}`;
}

/**
 * Resuelve el Endpoint_ID para un Endpoint extraido de la Coleccion.
 *
 * - Si `_id` esta definido y `_id.trim().length > 0` → se retorna el
 *   `_id` literal (sin recortar) para preservar la identidad asignada
 *   por Insomnia (Requirement 3.1).
 * - En caso contrario → se calcula `SHA-256(canonical)` con
 *   `crypto.subtle.digest`, se conservan los primeros 16 bytes y se
 *   codifican en hex, prefijando con `gen_`. La funcion es
 *   determinista: las mismas entradas producen siempre el mismo
 *   resultado (Requirement 3.2).
 *
 * @param input Datos minimos del Endpoint a identificar.
 * @returns Endpoint_ID estable.
 */
export async function ensureEndpointId(
  input: EnsureEndpointIdInput,
): Promise<string> {
  const { _id, method, url, folderPath } = input;

  if (typeof _id === 'string' && _id.trim().length > 0) {
    return _id;
  }

  const canonical = buildCanonicalString(method, url, folderPath);
  const data = new TextEncoder().encode(canonical);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const truncated = new Uint8Array(digest, 0, HASH_BYTES);
  return `${GENERATED_ID_PREFIX}${bytesToHex(truncated)}`;
}
