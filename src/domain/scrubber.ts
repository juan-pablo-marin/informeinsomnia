/**
 * Scrubber de datos sensibles.
 *
 * Construye una representación segura de un `request` bruto extraído de un
 * archivo Insomnia v4. Los campos potencialmente sensibles (`headers`, `body`,
 * `authentication`, `parameters`, bloques de Insomnia_Environment, etc.) se
 * ignoran completamente: nunca se copian al objeto literal que esta función
 * produce, ni siquiera transitivamente. Esa garantía es estructural — los
 * campos seguros se enumeran a mano en el literal final, en lugar de fusionar
 * la entrada con `Object.assign`, `Object.create`, spread, etc.
 *
 * Diseño: ver `design.md` § "Scrubber de datos sensibles".
 *
 * Traceability: Requirements 8.1, 8.2, 8.3.
 */

import type { HttpMethod } from './types';

// ---------------------------------------------------------------------------
// Tipo expuesto por el Scrubber
// ---------------------------------------------------------------------------

/**
 * Conjunto cerrado de los 5 campos que el Importador_Coleccion está autorizado
 * a propagar desde el archivo Insomnia hasta el modelo interno. Cualquier otro
 * campo del recurso bruto queda descartado en el origen.
 *
 * Esta forma intencionalmente difiere de {@link import('./types').Endpoint}:
 * el `Endpoint` final lleva `endpointId` (resuelto por el Hasher) y renombra
 * los campos al castellano del modelo interno, mientras que `CamposSeguros`
 * preserva la nomenclatura del archivo de origen para que el resto del
 * pipeline pueda hacer el mapeo y el hashing en pasos separados.
 *
 * Traceability: Requirements 8.1, 8.2.
 */
export interface CamposSeguros {
  readonly name: string;
  readonly method: HttpMethod;
  /** Texto crudo de la URL, con `{{...}}` preservado (nunca se evalúa). */
  readonly url: string;
  /** Ruta jerárquica resuelta por el importador desde `parentId`. */
  readonly folderPath: readonly string[];
  /** `_id` original de Insomnia, si el archivo lo provee. */
  readonly _id?: string;
}

// ---------------------------------------------------------------------------
// Constantes internas
// ---------------------------------------------------------------------------

/**
 * Verbos HTTP soportados por el Importador_Coleccion. La verificación se hace
 * sobre la cadena ya normalizada a mayúsculas para tolerar archivos exportados
 * con `method` en minúsculas o capitalizado, sin perder la garantía de que el
 * tipo final sea un literal de {@link HttpMethod}.
 *
 * Traceability: Requirement 2.1.
 */
const METODOS_HTTP_SOPORTADOS: ReadonlySet<string> = new Set<HttpMethod>([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
  'HEAD',
]);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * `true` si `valor` es un objeto plano (literal `{}` o resultado directo de
 * `JSON.parse`). Rechaza:
 *
 * - `null`
 * - arrays
 * - instancias de clases del runtime (`Date`, `Map`, `Set`, `URL`, etc.)
 * - proxies cuyo prototipo no sea `Object.prototype` ni `null`
 *
 * Esta restricción evita que estructuras "tipo-objeto" pero con comportamiento
 * dinámico (getters con efectos secundarios sobre `Date.prototype`, métodos de
 * `Map`, etc.) se cuelen al pipeline.
 */
function esObjetoPlano(valor: unknown): valor is Record<string, unknown> {
  if (typeof valor !== 'object' || valor === null) return false;
  if (Array.isArray(valor)) return false;
  const proto: unknown = Object.getPrototypeOf(valor);
  return proto === Object.prototype || proto === null;
}

// ---------------------------------------------------------------------------
// API pública
// ---------------------------------------------------------------------------

/**
 * Extrae únicamente los 5 campos seguros desde el `request` bruto provisto
 * por el Importador_Coleccion. La función:
 *
 * - Construye un objeto literal completamente nuevo. Nunca usa `Object.assign`,
 *   `Object.create` ni spread sobre la entrada cruda, por lo que ningún campo
 *   sensible (cabeceras, cuerpos, autenticación, parámetros, bloques de
 *   entorno) puede colarse por accidente al modelo interno (Requirements 8.1,
 *   8.2).
 * - Devuelve `null` si la entrada no es un objeto plano, o si alguno de los
 *   campos requeridos (`name`, `method`, `url`) tiene tipo inesperado, lo que
 *   provoca que el Importador_Coleccion descarte el recurso (Requirement 2.7).
 * - Acepta `method` en mayúsculas o minúsculas y lo normaliza a mayúsculas;
 *   si tras la normalización no coincide con ningún verbo soportado, retorna
 *   `null`.
 * - Acepta `_id` opcional: si está presente debe ser `string` (de lo contrario
 *   retorna `null`); si está ausente, la propiedad se omite del literal final
 *   (necesario bajo `exactOptionalPropertyTypes: true`).
 *
 * El `folderPath` lo aporta el Importador_Coleccion: no aparece en el recurso
 * bruto de Insomnia, se resuelve recorriendo `parentId` hasta la raíz. Se
 * copia defensivamente para desacoplar la representación interna de cualquier
 * mutación posterior sobre la estructura del importador.
 *
 * @param rawRequest Recurso `request` tal como viene del archivo Insomnia v4.
 * @param folderPath Ruta jerárquica resuelta por el Importador_Coleccion.
 * @returns Campos seguros, o `null` cuando la entrada es inválida.
 *
 * Traceability: Requirements 8.1, 8.2, 8.3.
 */
export function extraerCamposSeguros(
  rawRequest: unknown,
  folderPath: readonly string[],
): CamposSeguros | null {
  if (!esObjetoPlano(rawRequest)) return null;

  // Lecturas explícitas — nunca propagamos referencias a otros campos.
  const nombreRaw = rawRequest.name;
  const metodoRaw = rawRequest.method;
  const urlRaw = rawRequest.url;
  const idRaw = rawRequest._id;

  if (typeof nombreRaw !== 'string') return null;
  if (typeof metodoRaw !== 'string') return null;
  if (typeof urlRaw !== 'string') return null;

  const metodoNormalizado = metodoRaw.toUpperCase();
  if (!METODOS_HTTP_SOPORTADOS.has(metodoNormalizado)) return null;

  // `_id` opcional: ausencia es válida; presencia con tipo no-string invalida
  // el recurso. No usamos `_id: undefined` para respetar
  // `exactOptionalPropertyTypes: true`.
  let idSeguro: string | undefined;
  if (idRaw !== undefined) {
    if (typeof idRaw !== 'string') return null;
    idSeguro = idRaw;
  }

  // Copia defensiva del folderPath: el modelo interno no debe compartir
  // referencia con la estructura mutable del importador.
  const folderPathSeguro: readonly string[] = folderPath.slice();

  // Construcción explícita del literal: enumeramos los 5 campos seguros, sin
  // spread ni `Object.assign` sobre `rawRequest`. Esto es la garantía
  // estructural exigida por Requirement 8.2.
  if (idSeguro === undefined) {
    return {
      name: nombreRaw,
      method: metodoNormalizado as HttpMethod,
      url: urlRaw,
      folderPath: folderPathSeguro,
    };
  }

  return {
    name: nombreRaw,
    method: metodoNormalizado as HttpMethod,
    url: urlRaw,
    folderPath: folderPathSeguro,
    _id: idSeguro,
  };
}

// ---------------------------------------------------------------------------
// Enmascarado de variables sensibles en URLs
// ---------------------------------------------------------------------------

/**
 * Lista negra de subcadenas case-insensitive que, si aparecen dentro del
 * nombre de una variable `{{...}}` de Insomnia, marcan a esa variable como
 * sensible y obligan a enmascararla en la UI. La comparación es por
 * subcadena (no por palabra completa), por lo que `apikey`, `mysecret_token`
 * o `bearerToken` también disparan el enmascarado.
 *
 * Traceability: Requirement 8.5.
 */
const TOKENS_SENSIBLES: readonly string[] = [
  'token',
  'password',
  'secret',
  'key',
  'auth',
  'credential',
  'bearer',
];

/**
 * Captura una referencia de variable de Insomnia con la forma `{{ nombre }}`.
 *
 * - Acepta espacios en blanco opcionales entre las llaves y el nombre
 *   (Insomnia los tolera al exportar).
 * - El nombre admite caracteres de palabra (`\w` = `[A-Za-z0-9_]`) además de
 *   puntos y guiones para soportar namespacing del estilo `auth.token` o
 *   `service-key`.
 * - Requiere al menos un carácter en el nombre, por lo que `{{}}` y `{{ }}`
 *   no hacen match y se preservan literalmente, tal como exige el contrato.
 * - El flag global garantiza que todas las ocurrencias de la URL se procesen
 *   en una sola pasada de `String.prototype.replace`.
 */
const REGEX_VARIABLE_INSOMNIA = /\{\{\s*([\w.-]+)\s*\}\}/g;

/**
 * Reemplaza cada referencia `{{ nombreVar }}` cuya `nombreVar.toLowerCase()`
 * contenga como subcadena alguno de los tokens sensibles
 * (`token`, `password`, `secret`, `key`, `auth`, `credential`, `bearer`)
 * por el marcador literal `{{oculto}}`. El resto de la URL — incluyendo
 * variables benignas, segmentos de path, query strings y texto fuera de
 * llaves — se preserva sin cambios.
 *
 * La función nunca evalúa la variable: solo decide si su nombre coincide con
 * la lista negra y, en ese caso, sustituye el match completo (incluidos los
 * espacios y las llaves originales) por la cadena fija `{{oculto}}`. Esto
 * cumple con los Requirements 8.4 (preservar la sintaxis textual original
 * cuando no hay coincidencia) y 8.5 (enmascarar variables sensibles).
 *
 * Casos cubiertos:
 *
 * - `{{}}` y `{{ }}` → sin nombre, no hay match, se preservan tal cual.
 * - `{{my_var}}` → nombre benigno, se preserva.
 * - `{{API_TOKEN}}` → contiene `token`, se reemplaza por `{{oculto}}`.
 * - `{{user.password}}` → contiene `password`, se reemplaza por `{{oculto}}`.
 * - Múltiples ocurrencias en la misma URL se procesan independientemente.
 *
 * @param url Texto crudo de URL tal como viene del archivo de Insomnia.
 * @returns Misma URL con las variables sensibles sustituidas por `{{oculto}}`.
 *
 * Traceability: Requirements 8.4, 8.5.
 */
export function enmascararVariablesSensibles(url: string): string {
  return url.replace(REGEX_VARIABLE_INSOMNIA, (match, nombreVar: string) => {
    const nombreLower = nombreVar.toLowerCase();
    const esSensible = TOKENS_SENSIBLES.some((token) =>
      nombreLower.includes(token),
    );
    return esSensible ? '{{oculto}}' : match;
  });
}
