/**
 * Importador_Coleccion.
 *
 * Lee un archivo exportado manualmente desde Insomnia (formato JSON
 * Insomnia Export v4) y produce una `ColeccionInterna` segura para el
 * resto del pipeline. La construcción del importador se reparte en tres
 * tareas incrementales:
 *
 * 1. **Tarea 5.1 — Validación de archivo** *(implementada)*
 *    - Tamaño máximo de 50 MB (Requirement 2.2, 2.3).
 *    - Lectura local con `FileReader.readAsText` en UTF-8 (Requirement
 *      1.7, 2.1).
 *    - Parseo JSON sintáctico (Requirement 2.4).
 *    - Verificación del formato Insomnia Export v4
 *      (`_type === 'export'` y `__export_format === 4`)
 *      (Requirement 2.5).
 * 2. **Tarea 5.2 — Estructura interna** *(implementada)*
 *    - Indexa `resources` por `_id`.
 *    - Clasifica `request` y `request_group`; ignora workspaces,
 *      environments, cookie_jars, etc.
 *    - Resuelve `folderPath` recorriendo la cadena `parentId` con
 *      detección de ciclos y un límite duro de 50 niveles para
 *      protegerse de archivos maliciosos (Requirement 2.6).
 *    - Construye un esqueleto del `CarpetaArbol` que preserva la
 *      jerarquía de carpetas (Requirement 2.8). Los endpoints se
 *      materializan en la tarea 5.3 sobre los mismos nodos.
 * 3. **Tarea 5.3 — Scrubber + Hasher + ensamblado** *(esta entrega)*
 *    - Convierte cada `request` crudo en un `Endpoint` saneado vía
 *      `extraerCamposSeguros` (Scrubber) + `ensureEndpointId` (Hasher).
 *    - Cancela la importación con `DATOS_SENSIBLES_NO_EXCLUIDOS` si el
 *      Scrubber lanza al copiar los campos seguros — el caso defensivo
 *      del `Proxy` malicioso (Requirement 8.3).
 *    - Cuenta y emite una `AdvertenciaImport` agregada cuando el
 *      Scrubber descarta un `request` por carecer de `method`, `url` o
 *      tener tipos inesperados (Requirement 2.7).
 *    - Inserta cada `Endpoint` en el nodo correcto del `CarpetaArbol`
 *      construido en 5.2.
 *    - Devuelve la `ColeccionInterna` final con `importadaEn` y
 *      `endpoints` en orden de aparición. Si el resultado neto es 0
 *      endpoints, retorna `SIN_ENDPOINTS` (Requirement 2.9).
 *
 * Diseño: ver `design.md` § "Importador_Coleccion".
 *
 * Traceability: Requirements 1.7, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7,
 * 2.8, 2.9, 2.12, 8.1, 8.2, 8.3.
 */

import * as yaml from 'js-yaml';
import { ensureEndpointId } from './hasher';
import { esInsomniaV5, normalizarV5AV4 } from './normalizadorV5';
import { extraerCamposSeguros } from './scrubber';
import type {
  AdvertenciaImport,
  ColeccionInterna,
  Endpoint,
  ResultadoImportacionColeccion,
} from './types';

// ---------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------

/**
 * Tamaño máximo aceptado para un archivo de Coleccion: 50 MiB exactos.
 * Definido en bytes (`50 * 1024 * 1024`) porque es la unidad que
 * `File.size` reporta en todos los navegadores soportados.
 *
 * Traceability: Requirement 2.2.
 */
const MAX_FILE_BYTES = 50 * 1024 * 1024;

/**
 * Profundidad máxima admitida al recorrer la cadena `parentId` de un
 * recurso de Insomnia. La cota es defensiva: evita bucles infinitos
 * frente a archivos maliciosos o corruptos cuyas `request_group`
 * formen ciclos directos o indirectos. La detección de ciclos por
 * `Set` cubre la corrección lógica; el límite cubre el caso patológico
 * de cadenas extremadamente largas que aún sean acíclicas.
 *
 * Traceability: Requirement 2.6 (resolución del árbol de carpetas).
 */
const MAX_DEPTH_PARENT_CHAIN = 50;

/**
 * Mensajes localizados al español que la UI muestra al QA. Se centralizan
 * aquí para que el módulo sea autocontenido y la cadena exacta exigida
 * por los Acceptance Criteria viva junto a su código de error.
 */
const MENSAJES = {
  TAMANO_EXCEDIDO:
    'El archivo supera el tamaño maximo permitido de 50 MB',
  LECTURA_LOCAL_FALLO: 'No se pudo leer el archivo localmente',
  JSON_INVALIDO: 'El archivo no es un JSON o YAML valido',
  FORMATO_NO_INSOMNIA_V4:
    'El archivo no corresponde al formato de Insomnia (v4 JSON o v5 YAML)',
  SIN_ENDPOINTS: 'No se encontraron endpoints en el archivo',
  DATOS_SENSIBLES_NO_EXCLUIDOS:
    'La importacion se cancelo porque no fue posible excluir datos sensibles',
} as const;

/**
 * Plantilla del mensaje de advertencia agregado para los `request`s
 * descartados por carecer de `method`, `url`, o por tener `_id` con
 * tipo inesperado. La cadena se construye dinámicamente con la cantidad
 * efectiva en `construirAdvertencias`.
 *
 * Traceability: Requirement 2.7.
 */
function mensajeAdvertenciaOmitidos(cantidad: number): string {
  return `Se omitieron ${cantidad} endpoints porque no tienen metodo HTTP o URL valida`;
}

// ---------------------------------------------------------------------------
// Lectura local del archivo
// ---------------------------------------------------------------------------

/**
 * Resultado tipado de `leerArchivoComoTexto`. El éxito viene como
 * `{ ok: true, texto }`; cualquier fallo de lectura local (errores de
 * `FileReader`, abort por parte del usuario, resultado en formato
 * inesperado) se traduce a `{ ok: false }` para que el llamador devuelva
 * el código `LECTURA_LOCAL_FALLO` (Requirement 1.7).
 */
type ResultadoLectura =
  | { readonly ok: true; readonly texto: string }
  | { readonly ok: false };

/**
 * Lee el archivo localmente como texto UTF-8 usando `FileReader`. Envuelve
 * la API basada en eventos (`onload`, `onerror`, `onabort`) en una promesa
 * que **siempre resuelve** — nunca rechaza — para que el flujo principal
 * pueda mantenerse libre de `try/catch` y trate los fallos como un código
 * de error tipado más.
 *
 * Razones por las que esta promesa nunca rechaza:
 *
 * - Un `reject` propagaría una excepción al llamador, mientras que el
 *   contrato del Importador_Coleccion exige producir un
 *   `ResultadoImportacionColeccion` con `codigoError === 'LECTURA_LOCAL_FALLO'`
 *   en cualquier fallo de lectura (Requirement 1.7).
 * - Centralizar el mapeo aquí evita ramas de manejo de errores
 *   redundantes en `importar`.
 *
 * @param archivo Instancia `File` provista por el QA al disparar el control
 *   de carga.
 */
function leerArchivoComoTexto(archivo: File): Promise<ResultadoLectura> {
  return new Promise<ResultadoLectura>((resolve) => {
    const reader = new FileReader();

    reader.onload = () => {
      const resultado = reader.result;
      // `readAsText` siempre debería producir una cadena, pero el tipo
      // declarado por el DOM admite `string | ArrayBuffer | null`.
      // Defendemos el contrato y degradamos cualquier otra forma a fallo
      // de lectura.
      if (typeof resultado === 'string') {
        resolve({ ok: true, texto: resultado });
      } else {
        resolve({ ok: false });
      }
    };

    reader.onerror = () => resolve({ ok: false });
    reader.onabort = () => resolve({ ok: false });

    try {
      reader.readAsText(archivo, 'UTF-8');
    } catch {
      // Algunos navegadores lanzan síncronamente si el `File` ya fue
      // invalidado (p.ej. por revocación del input). Esto cuenta como
      // fallo de lectura local.
      resolve({ ok: false });
    }
  });
}

// ---------------------------------------------------------------------------
// Validación del formato Insomnia v4
// ---------------------------------------------------------------------------

/**
 * `true` si `valor` es un objeto plano (no `null`, no array, prototipo
 * limitado a `Object.prototype` o `null`). Replica intencionalmente la
 * misma comprobación que el Scrubber para mantener consistencia entre
 * ambos módulos sin introducir un acoplamiento entre ellos.
 */
function esObjetoPlano(valor: unknown): valor is Record<string, unknown> {
  if (typeof valor !== 'object' || valor === null) return false;
  if (Array.isArray(valor)) return false;
  const proto: unknown = Object.getPrototypeOf(valor);
  return proto === Object.prototype || proto === null;
}

/**
 * Valida que la raíz del JSON cumpla con el contrato de Insomnia Export
 * v4. Solo se inspeccionan los dos campos discriminantes definidos por
 * el formato:
 *
 * - `_type === 'export'`
 * - `__export_format === 4`
 *
 * El resto de la estructura (`resources`, `__export_date`,
 * `__export_source`, etc.) se valida en pasos posteriores del pipeline
 * (tareas 5.2 y 5.3).
 *
 * Traceability: Requirement 2.5.
 */
function esInsomniaExportV4(valor: unknown): valor is Record<string, unknown> {
  if (!esObjetoPlano(valor)) return false;
  return valor['_type'] === 'export' && valor['__export_format'] === 4;
}

// ---------------------------------------------------------------------------
// Estructura interna (tarea 5.2)
// ---------------------------------------------------------------------------

/**
 * `_type` literal de los recursos relevantes para el Importador_Coleccion.
 * Cualquier otro `_type` (por ejemplo `workspace`, `environment`,
 * `cookie_jar`, `unit_test_suite`, `proto_file`, etc.) se ignora a la
 * hora de extraer endpoints, aunque esos recursos sí pueden aparecer
 * como ancestros en la cadena `parentId` de un `request_group` —en cuyo
 * caso se tratan como raíces que **no** contribuyen a `folderPath`.
 */
const TIPO_REQUEST = 'request';
const TIPO_REQUEST_GROUP = 'request_group';

/**
 * Forma cruda mínima de un recurso de Insomnia tras el indexado. Solo
 * se preservan los campos que el Importador necesita para clasificar
 * y resolver carpetas; los demás campos del JSON original se mantienen
 * en `raw` para que la fase 5.3 (Scrubber + Hasher) pueda procesarlos
 * sin volver a recorrer todo `resources`.
 *
 * Importante: el Scrubber recibe `raw` (no este objeto envoltorio), de
 * modo que la garantía estructural de "solo se copian los 5 campos
 * seguros al modelo interno" sigue centralizada en el Scrubber.
 */
interface RecursoCrudo {
  readonly id: string;
  readonly tipo: string;
  readonly parentId: string | null;
  readonly nombre: string;
  readonly raw: Record<string, unknown>;
}

/**
 * Nodo del árbol de carpetas mientras se construye. Se usa una versión
 * mutable para poder ir empujando hijos en orden de aparición; al final
 * el `CarpetaArbol` público es `readonly` (los arrays se exponen como
 * tales gracias a las firmas de `types.ts`).
 *
 * El nodo raíz se modela con `requestGroupId === null`. Los demás nodos
 * se identifican por el `_id` de su `request_group`.
 */
interface NodoCarpetaMutable {
  /** `_id` del `request_group` que origina la carpeta, o `null` para la raíz. */
  readonly requestGroupId: string | null;
  readonly nombre: string;
  readonly endpoints: Endpoint[];
  readonly hijos: NodoCarpetaMutable[];
}

/**
 * Item resultante de `extraerEstructuraInterna`: cada `request` extraido
 * se acompaña de su `folderPath` ya resuelto y, opcionalmente, del
 * `_id` del `request_group` padre, necesario en la tarea 5.3 para
 * insertar el `Endpoint` en el nodo correcto del árbol.
 */
interface RequestCrudoConRuta {
  readonly raw: Record<string, unknown>;
  readonly folderPath: readonly string[];
  /**
   * `_id` del `request_group` padre (o `null` si el `request` cuelga
   * directamente de un `workspace` o no tiene padre reconocible).
   * Permite a la tarea 5.3 insertar el endpoint en el nodo correcto
   * del `CarpetaArbol` sin recalcular la cadena `parentId`.
   */
  readonly parentRequestGroupId: string | null;
}

/**
 * Información sobre cada `request_group` ya resuelto: su nombre, su
 * `folderPath` desde la raíz y su `parentId` original. Se expone como
 * `Map` para que el llamador pueda navegar la jerarquía por `_id` sin
 * volver a recorrer la cadena.
 */
interface GrupoResuelto {
  readonly nombre: string;
  readonly folderPath: readonly string[];
  readonly parentRequestGroupId: string | null;
}

/**
 * Resultado público de la fase de extracción de estructura. La forma se
 * elige para que la tarea 5.3 reciba toda la información que necesita
 * sin volver a recorrer `resources`:
 *
 * - `requestsCrudos`: lista plana de `request`s, en orden de aparición,
 *   con su `folderPath` ya resuelto y referencia a su `request_group`
 *   padre.
 * - `gruposPorId`: índice de `request_group`s resueltos por `_id`,
 *   usado por 5.3 para insertar endpoints en el `CarpetaArbol` correcto.
 * - `nodosPorId`: índice de los nodos mutables del árbol por
 *   `request_group._id`. Permite a 5.3 empujar `Endpoint`s al campo
 *   `endpoints` del nodo correspondiente sin recorrer el árbol.
 * - `raiz`: nodo raíz mutable del árbol, con todos los `request_group`s
 *   ya enlazados como descendientes. La tarea 5.3 solo agrega los
 *   `Endpoint`s al campo `endpoints` del nodo correspondiente.
 */
export interface EstructuraInterna {
  readonly requestsCrudos: readonly RequestCrudoConRuta[];
  readonly gruposPorId: ReadonlyMap<string, GrupoResuelto>;
  readonly nodosPorId: ReadonlyMap<string, NodoCarpetaMutable>;
  readonly raiz: NodoCarpetaMutable;
}

/**
 * `true` si el valor es un `string` no vacío. Útil para validar `_id`
 * y `parentId` antes de indexarlos.
 */
function esStringNoVacio(valor: unknown): valor is string {
  return typeof valor === 'string' && valor.length > 0;
}

/**
 * Construye un `Map<_id, RecursoCrudo>` recorriendo `resources`. Solo
 * se indexan recursos con `_id` válido (string no vacío). Se descartan
 * silenciosamente entradas inválidas: el formato Insomnia v4 las trata
 * como datos espurios, no como error fatal del archivo.
 *
 * El `nombre` se normaliza a `string` (cadena vacía si falta o no es
 * `string`) para que el árbol de carpetas pueda construirse sin ramas
 * de error adicionales en pasos posteriores.
 */
function indexarRecursosPorId(
  resources: readonly unknown[],
): Map<string, RecursoCrudo> {
  const indice = new Map<string, RecursoCrudo>();
  for (const resource of resources) {
    if (!esObjetoPlano(resource)) continue;

    const id = resource['_id'];
    if (!esStringNoVacio(id)) continue;

    const tipo = resource['_type'];
    if (typeof tipo !== 'string') continue;

    const parentIdRaw = resource['parentId'];
    const parentId = esStringNoVacio(parentIdRaw) ? parentIdRaw : null;

    const nombreRaw = resource['name'];
    const nombre = typeof nombreRaw === 'string' ? nombreRaw : '';

    indice.set(id, {
      id,
      tipo,
      parentId,
      nombre,
      raw: resource,
    });
  }
  return indice;
}

/**
 * Recorre la cadena `parentId` desde `inicioParentId` hasta la raíz,
 * acumulando los nombres de cada `request_group` encontrado. Resuelve
 * adicionalmente el `_id` del `request_group` directo (si lo hay) para
 * que la tarea 5.3 pueda insertar el endpoint en el nodo correcto.
 *
 * Reglas:
 *
 * - Solo los `request_group` contribuyen al `folderPath`. Workspaces
 *   y cualquier otro tipo se tratan como raíces silenciosas: cortan
 *   la cadena pero no añaden segmentos.
 * - El recorrido se detiene si encuentra un ciclo (`Set` de visitados)
 *   o si supera `MAX_DEPTH_PARENT_CHAIN`. En ambos casos el camino
 *   acumulado hasta el momento se conserva: aún representa la mejor
 *   aproximación del `folderPath` real.
 * - El orden final del array se invierte para que la raíz aparezca
 *   primero: `["API", "Auth"]` representa "API > Auth" en la UI.
 *
 * Traceability: Requirement 2.6.
 *
 * @param inicioParentId `_id` del `parentId` del `request` (o `null` si el
 *   `request` no tiene padre reconocible).
 * @param indice Mapa de `_id` → `RecursoCrudo` producido por
 *   `indexarRecursosPorId`.
 * @returns El `folderPath` resuelto y, si existe, el `_id` del
 *   `request_group` directo.
 */
function resolverFolderPath(
  inicioParentId: string | null,
  indice: ReadonlyMap<string, RecursoCrudo>,
): {
  readonly folderPath: readonly string[];
  readonly parentRequestGroupId: string | null;
} {
  if (inicioParentId === null) {
    return { folderPath: [], parentRequestGroupId: null };
  }

  const segmentos: string[] = [];
  const visitados = new Set<string>();
  let cursor: string | null = inicioParentId;
  let parentRequestGroupId: string | null = null;
  let pasos = 0;

  while (cursor !== null && pasos < MAX_DEPTH_PARENT_CHAIN) {
    if (visitados.has(cursor)) break; // Ciclo detectado.
    visitados.add(cursor);

    const recurso = indice.get(cursor);
    if (recurso === undefined) break; // Padre desconocido (workspace ausente, etc.).

    if (recurso.tipo === TIPO_REQUEST_GROUP) {
      // Recordamos el primer (y más profundo) `request_group` para que la
      // fase de ensamblado del árbol sepa dónde insertar el endpoint.
      parentRequestGroupId ??= recurso.id;
      segmentos.push(recurso.nombre);
      cursor = recurso.parentId;
    } else {
      // Workspaces y otros tipos no contribuyen al folderPath y cortan
      // el recorrido: son raíces lógicas dentro del archivo Insomnia.
      break;
    }
    pasos += 1;
  }

  // El recorrido va de hoja a raíz; invertimos para presentar el camino
  // de raíz a hoja, que es el formato esperado por el modelo interno.
  segmentos.reverse();

  return { folderPath: segmentos, parentRequestGroupId };
}

/**
 * Construye el `CarpetaArbol` (en su forma mutable) a partir del índice
 * de recursos y de los `request_group` ya resueltos. El árbol se arma
 * en dos pasadas:
 *
 * 1. Crear un nodo por cada `request_group` resuelto (los inalcanzables
 *    desde algún `request` se omiten para no inflar el árbol con ramas
 *    huérfanas).
 * 2. Enlazar cada nodo a su padre: si el padre es otro `request_group`
 *    presente en el índice, se añade como `hijo`; de lo contrario el
 *    nodo cuelga directamente del nodo raíz.
 *
 * El orden de los hijos respeta el orden de aparición de los
 * `request_group` en el índice (que a su vez respeta el orden del
 * archivo). La tarea 5.3 no necesita reordenar nada: solo poblar
 * `endpoints` en el nodo correcto.
 */
function construirArbolCarpetas(
  gruposPorId: ReadonlyMap<string, GrupoResuelto>,
  indice: ReadonlyMap<string, RecursoCrudo>,
): {
  readonly raiz: NodoCarpetaMutable;
  readonly nodosPorId: ReadonlyMap<string, NodoCarpetaMutable>;
} {
  const raiz: NodoCarpetaMutable = {
    requestGroupId: null,
    nombre: '',
    endpoints: [],
    hijos: [],
  };
  const nodosPorId = new Map<string, NodoCarpetaMutable>();

  // 1. Crear un nodo por `request_group` alcanzado por algún `request`.
  for (const [id, grupo] of gruposPorId) {
    nodosPorId.set(id, {
      requestGroupId: id,
      nombre: grupo.nombre,
      endpoints: [],
      hijos: [],
    });
  }

  // 2. Enlazar cada nodo a su padre.
  for (const [id, nodo] of nodosPorId) {
    const grupoInfo = gruposPorId.get(id);
    // `grupoInfo` siempre existe (lo acabamos de iterar), pero TS lo ve
    // como `GrupoResuelto | undefined` por `noUncheckedIndexedAccess`.
    if (grupoInfo === undefined) continue;

    const padreId = grupoInfo.parentRequestGroupId;
    // Solo se enlaza como hijo de otro nodo si:
    //  - el padre es un `request_group` (lo dice `parentRequestGroupId`)
    //  - y ese padre está incluido en `nodosPorId` (es decir, también es
    //    alcanzable). Si no, cuelga directamente del nodo raíz.
    let nodoPadre: NodoCarpetaMutable | undefined;
    if (padreId !== null) {
      // Verificamos también que el padre exista como `request_group` en
      // el índice; si no, lo tratamos como huérfano y lo colgamos de
      // la raíz.
      const recursoPadre = indice.get(padreId);
      if (recursoPadre?.tipo === TIPO_REQUEST_GROUP) {
        nodoPadre = nodosPorId.get(padreId);
      }
    }

    (nodoPadre ?? raiz).hijos.push(nodo);
  }

  return { raiz, nodosPorId };
}

/**
 * Registra en `gruposPorId` todos los `request_group` ancestros del
 * `request` cuyo `parentId` directo es `inicioParentId`. Se reutiliza
 * la misma lógica de detección de ciclos y profundidad máxima que
 * `resolverFolderPath`. Solo se persiste cada grupo la primera vez que
 * se encuentra; las siguientes ocurrencias respetan el `folderPath`
 * original (los `request_group` son inmutables dentro del archivo).
 */
function registrarGruposAncestros(
  inicioParentId: string | null,
  indice: ReadonlyMap<string, RecursoCrudo>,
  gruposPorId: Map<string, GrupoResuelto>,
): void {
  if (inicioParentId === null) return;

  const visitados = new Set<string>();
  let cursor: string | null = inicioParentId;
  let pasos = 0;

  while (cursor !== null && pasos < MAX_DEPTH_PARENT_CHAIN) {
    if (visitados.has(cursor)) break;
    visitados.add(cursor);

    const ancestro = indice.get(cursor);
    if (ancestro === undefined) break;
    if (ancestro.tipo !== TIPO_REQUEST_GROUP) break;

    if (!gruposPorId.has(ancestro.id)) {
      const resuelto = resolverFolderPath(ancestro.parentId, indice);
      gruposPorId.set(ancestro.id, {
        nombre: ancestro.nombre,
        folderPath: resuelto.folderPath,
        parentRequestGroupId: resuelto.parentRequestGroupId,
      });
    }

    cursor = ancestro.parentId;
    pasos += 1;
  }
}

/**
 * Extrae la estructura interna de la Coleccion: lista plana de
 * `request`s con su `folderPath` resuelto, índice de `request_group`s
 * resueltos y esqueleto del `CarpetaArbol`. La tarea 5.3 consume este
 * resultado para llamar al Scrubber y al Hasher y poblar el árbol con
 * los `Endpoint`s saneados.
 *
 * Defensivo: si `parsed.resources` no es un array, se devuelve una
 * estructura vacía. El llamador interpreta este caso como `SIN_ENDPOINTS`
 * (Requirement 2.9), idéntico al de un archivo sin `request`s.
 *
 * Traceability: Requirements 2.6, 2.8, 2.9.
 */
export function extraerEstructuraInterna(
  parsed: Record<string, unknown>,
): EstructuraInterna {
  const resourcesRaw = parsed['resources'];

  if (!Array.isArray(resourcesRaw)) {
    return {
      requestsCrudos: [],
      gruposPorId: new Map(),
      nodosPorId: new Map(),
      raiz: { requestGroupId: null, nombre: '', endpoints: [], hijos: [] },
    };
  }

  const indice = indexarRecursosPorId(resourcesRaw);

  // Recogemos todos los `request`s en orden de aparición. Para cada uno
  // resolvemos su `folderPath` y registramos el `request_group` directo,
  // de manera que la tarea 5.3 pueda producir el `Endpoint` final sin
  // releer la cadena `parentId`.
  const requestsCrudos: RequestCrudoConRuta[] = [];
  const gruposPorId = new Map<string, GrupoResuelto>();

  for (const resource of resourcesRaw) {
    if (!esObjetoPlano(resource)) continue;

    const tipo = resource['_type'];
    if (tipo !== TIPO_REQUEST) continue;

    const parentIdRaw = resource['parentId'];
    const parentId = esStringNoVacio(parentIdRaw) ? parentIdRaw : null;

    const { folderPath, parentRequestGroupId } = resolverFolderPath(
      parentId,
      indice,
    );

    requestsCrudos.push({
      raw: resource,
      folderPath,
      parentRequestGroupId,
    });

    // Registrar todos los `request_group` ancestros del `request` para
    // que el árbol incluya solo carpetas alcanzables desde algún
    // endpoint.
    registrarGruposAncestros(parentId, indice, gruposPorId);
  }

  const { raiz, nodosPorId } = construirArbolCarpetas(gruposPorId, indice);

  return { requestsCrudos, gruposPorId, nodosPorId, raiz };
}

// ---------------------------------------------------------------------------
// Ensamblado final (tarea 5.3)
// ---------------------------------------------------------------------------

/**
 * Resultado privado del bucle de ensamblado: lista plana ordenada de
 * `Endpoint`s saneados, conteo de `request`s descartados por carecer
 * de `method`/`url` (o por tener `_id`/tipos inesperados según las
 * reglas del Scrubber), o un fallo terminal por exposición de datos
 * sensibles que aborta toda la importación.
 *
 * Modelado como discriminated union para que la rama de error termine
 * la importación de forma atómica: si el Scrubber lanza al copiar los
 * campos seguros, *todos* los endpoints procesados hasta ese momento
 * se descartan (Requirement 8.3).
 */
type ResultadoEnsamblado =
  | {
      readonly tipo: 'ok';
      readonly endpoints: readonly Endpoint[];
      /** Pares `(endpoint, parentRequestGroupId)` para insertar en el árbol. */
      readonly ubicaciones: ReadonlyArray<{
        readonly endpoint: Endpoint;
        readonly parentRequestGroupId: string | null;
      }>;
      readonly omitidosCount: number;
    }
  | { readonly tipo: 'datos_sensibles' };

/**
 * Recorre los `request`s extraídos por la fase 5.2 y, para cada uno,
 * intenta producir un `Endpoint` seguro. La separación entre "Scrubber
 * devuelve null" (omisión silenciosa) y "Scrubber lanza" (cancelación
 * total) es deliberada y refleja la diferencia entre los Requirements
 * 2.7 y 8.3:
 *
 * - **Null** del Scrubber: el `request` carece de `method`/`url`
 *   (o presenta tipos inesperados). Se incrementa `omitidosCount` y
 *   se continúa con el resto. La UI verá una `AdvertenciaImport`
 *   agregada al final (Requirement 2.7).
 * - **Throw** del Scrubber: caso defensivo en el que el JSON cargado
 *   contiene un `Proxy` u objeto con getters maliciosos que impiden
 *   copiar de forma confiable los 5 campos seguros. Como ya no se
 *   puede garantizar la exclusión de datos sensibles, se aborta la
 *   importación entera y se descarta el resultado parcial generado
 *   hasta ese punto (Requirement 8.3).
 * - **Throw / rejection** del Hasher: el Hasher delega en
 *   `crypto.subtle.digest`, que puede rechazar (entornos sin Web
 *   Crypto, agentes con políticas restrictivas, fallo interno del
 *   runtime). En ese escenario tampoco podemos garantizar que la
 *   importación termine sin filtrar datos sensibles a un Endpoint
 *   parcial, así que la tratamos exactamente igual que un throw del
 *   Scrubber: descartamos el resultado parcial y propagamos
 *   `DATOS_SENSIBLES_NO_EXCLUIDOS` (Requirement 8.3).
 *
 * Nota sobre orden: los `endpoints` se devuelven en el mismo orden
 * en que aparecen los `request`s en el archivo (Requirement 2.12),
 * porque iteramos `requestsCrudos` linealmente.
 */
async function ensamblarEndpoints(
  estructura: EstructuraInterna,
): Promise<ResultadoEnsamblado> {
  const endpoints: Endpoint[] = [];
  const ubicaciones: Array<{
    readonly endpoint: Endpoint;
    readonly parentRequestGroupId: string | null;
  }> = [];
  let omitidosCount = 0;

  for (const requestCrudo of estructura.requestsCrudos) {
    let camposSeguros;
    try {
      camposSeguros = extraerCamposSeguros(
        requestCrudo.raw,
        requestCrudo.folderPath,
      );
    } catch {
      // El Scrubber lanzó al leer un campo: típicamente un getter
      // malicioso o un `Proxy` que falla intencionalmente. La garantía
      // de exclusión de datos sensibles ya no se sostiene → abortamos
      // la importación entera (Requirement 8.3).
      return { tipo: 'datos_sensibles' };
    }

    if (camposSeguros === null) {
      omitidosCount += 1;
      continue;
    }

    // Hasher: usa `_id` literal si está presente, o calcula
    // `gen_<hex32>` determinista. La rama opcional respeta
    // `exactOptionalPropertyTypes`. Cualquier rechazo de la promesa
    // (p.ej. `crypto.subtle.digest` no disponible o falla interna)
    // se trata como caso defensivo equivalente al del Scrubber:
    // descartamos el resultado parcial y abortamos con
    // `DATOS_SENSIBLES_NO_EXCLUIDOS` (Requirement 8.3).
    let endpointId: string;
    try {
      endpointId =
        camposSeguros._id === undefined
          ? await ensureEndpointId({
              method: camposSeguros.method,
              url: camposSeguros.url,
              folderPath: camposSeguros.folderPath,
            })
          : await ensureEndpointId({
              _id: camposSeguros._id,
              method: camposSeguros.method,
              url: camposSeguros.url,
              folderPath: camposSeguros.folderPath,
            });
    } catch {
      return { tipo: 'datos_sensibles' };
    }

    const endpoint: Endpoint = {
      endpointId,
      nombre: camposSeguros.name,
      metodo: camposSeguros.method,
      url: camposSeguros.url,
      folderPath: camposSeguros.folderPath,
    };

    endpoints.push(endpoint);
    ubicaciones.push({
      endpoint,
      parentRequestGroupId: requestCrudo.parentRequestGroupId,
    });
  }

  return { tipo: 'ok', endpoints, ubicaciones, omitidosCount };
}

/**
 * Inserta cada `Endpoint` en el nodo del árbol de carpetas que le
 * corresponde. Si el `request` no tiene `parentRequestGroupId` (cuelga
 * directamente de un `workspace`), o si el padre no figura en el
 * índice de nodos (caso raro de archivos huérfanos que aún así
 * mencionan grupos sin definirlos), el endpoint se inserta en el nodo
 * raíz del árbol.
 *
 * El orden de inserción dentro de cada nodo respeta el orden de
 * aparición de los `request`s en el archivo (Requirement 2.12), porque
 * iteramos `ubicaciones` en orden.
 *
 * Esta función muta los nodos creados en la fase 5.2 — son `mutable`
 * por construcción precisamente para soportar esta inserción tardía
 * sin clonar el árbol.
 */
function poblarArbolConEndpoints(
  raiz: NodoCarpetaMutable,
  nodosPorId: ReadonlyMap<string, NodoCarpetaMutable>,
  ubicaciones: ReadonlyArray<{
    readonly endpoint: Endpoint;
    readonly parentRequestGroupId: string | null;
  }>,
): void {
  for (const { endpoint, parentRequestGroupId } of ubicaciones) {
    const nodo =
      parentRequestGroupId === null
        ? raiz
        : nodosPorId.get(parentRequestGroupId) ?? raiz;
    nodo.endpoints.push(endpoint);
  }
}

/**
 * Construye el array de `AdvertenciaImport`s a emitir en el resultado
 * exitoso. Por ahora solo existe una categoría de advertencia
 * (Requirement 2.7); cuando `omitidosCount === 0` se devuelve un array
 * vacío para no contaminar la UI con avisos vacíos.
 */
function construirAdvertencias(
  omitidosCount: number,
): readonly AdvertenciaImport[] {
  if (omitidosCount === 0) return [];
  return [
    {
      codigo: 'ENDPOINT_OMITIDO_SIN_METODO_O_URL',
      cantidad: omitidosCount,
      mensaje: mensajeAdvertenciaOmitidos(omitidosCount),
    },
  ];
}

// ---------------------------------------------------------------------------
// API pública
// ---------------------------------------------------------------------------

/**
 * Importa una Coleccion a partir del archivo provisto por el QA.
 *
 * El flujo se ejecuta en orden estricto y se detiene en el primer
 * fallo, devolviendo el código y mensaje correspondientes:
 *
 * 1. **Tamaño** (`archivo.size > 50 MB`) → `TAMANO_EXCEDIDO`
 *    (Requirement 2.3).
 * 2. **Lectura local** (`FileReader.readAsText` UTF-8) → `LECTURA_LOCAL_FALLO`
 *    si el reader emite `error`/`abort` o el resultado no es texto
 *    (Requirement 1.7).
 * 3. **JSON sintáctico** (`JSON.parse`) → `JSON_INVALIDO` si el parser
 *    lanza (Requirement 2.4).
 * 4. **Formato Insomnia v4** (`_type === 'export'` y
 *    `__export_format === 4`) → `FORMATO_NO_INSOMNIA_V4` si la raíz no
 *    cumple (Requirement 2.5).
 * 5. **Estructura interna** (tarea 5.2): `request`s + esqueleto de
 *    `CarpetaArbol` (Requirement 2.6, 2.8).
 * 6. **Scrubber + Hasher** (tarea 5.3): produce `Endpoint`s saneados
 *    y los inserta en el árbol. Si el Scrubber lanza →
 *    `DATOS_SENSIBLES_NO_EXCLUIDOS` (Requirement 8.3); los `null`s
 *    del Scrubber suman al contador de advertencias agregadas
 *    (Requirement 2.7).
 * 7. **Cero endpoints** → `SIN_ENDPOINTS` (Requirement 2.9).
 *
 * @param archivo `File` seleccionado por el QA.
 * @returns Promesa que resuelve con un `ResultadoImportacionColeccion`
 *   discriminado por `ok`. Esta promesa nunca rechaza: cualquier fallo
 *   se mapea a un código de error tipado.
 *
 * Traceability: Requirements 1.7, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7,
 * 2.8, 2.9, 2.12, 8.1, 8.2, 8.3.
 */
export async function importar(
  archivo: File,
): Promise<ResultadoImportacionColeccion> {
  // 1. Tamaño máximo (Requirement 2.3).
  if (archivo.size > MAX_FILE_BYTES) {
    return {
      ok: false,
      codigoError: 'TAMANO_EXCEDIDO',
      mensaje: MENSAJES.TAMANO_EXCEDIDO,
    };
  }

  // 2. Lectura local (Requirement 1.7).
  const lectura = await leerArchivoComoTexto(archivo);
  if (!lectura.ok) {
    return {
      ok: false,
      codigoError: 'LECTURA_LOCAL_FALLO',
      mensaje: MENSAJES.LECTURA_LOCAL_FALLO,
    };
  }

  // 3. Parseo (JSON o YAML) y normalización a la forma v4 (Requirement
  //    2.4). Aceptamos archivos exportados por Insomnia v4 (JSON) o
  //    Insomnia v5 (YAML jerárquico). YAML también es un superconjunto
  //    de JSON, así que `yaml.load` cubre ambos. Si el parser lanza,
  //    devolvemos `JSON_INVALIDO` con un mensaje genérico.
  let parsed: unknown;
  try {
    parsed = yaml.load(lectura.texto, { schema: yaml.JSON_SCHEMA });
  } catch {
    return {
      ok: false,
      codigoError: 'JSON_INVALIDO',
      mensaje: MENSAJES.JSON_INVALIDO,
    };
  }

  // 4. Detección de formato Insomnia (v4 JSON o v5 YAML) y
  //    normalización al shape plano que el resto del pipeline espera
  //    (Requirement 2.5).
  let parsedV4: Record<string, unknown>;
  if (esInsomniaV5(parsed)) {
    parsedV4 = normalizarV5AV4(parsed as Record<string, unknown>);
  } else if (esInsomniaExportV4(parsed)) {
    parsedV4 = parsed;
  } else {
    return {
      ok: false,
      codigoError: 'FORMATO_NO_INSOMNIA_V4',
      mensaje: MENSAJES.FORMATO_NO_INSOMNIA_V4,
    };
  }

  // 5. Extracción de estructura interna (tarea 5.2): índice de
  //    `request`s con `folderPath` resuelto + esqueleto del
  //    `CarpetaArbol` con los `request_group`s ya enlazados.
  const estructura = extraerEstructuraInterna(parsedV4);

  // 6. Ensamblado final (tarea 5.3): Scrubber + Hasher por cada
  //    `request`. Si el Scrubber lanza al copiar campos seguros se
  //    aborta toda la importación con `DATOS_SENSIBLES_NO_EXCLUIDOS`
  //    (Requirement 8.3); los nulls del Scrubber se cuentan como
  //    omitidos para emitir una `AdvertenciaImport` agregada
  //    (Requirement 2.7).
  const ensamblado = await ensamblarEndpoints(estructura);
  if (ensamblado.tipo === 'datos_sensibles') {
    return {
      ok: false,
      codigoError: 'DATOS_SENSIBLES_NO_EXCLUIDOS',
      mensaje: MENSAJES.DATOS_SENSIBLES_NO_EXCLUIDOS,
    };
  }

  // 7. Cero endpoints extraídos → `SIN_ENDPOINTS` (Requirement 2.9).
  //    Cubre tanto el caso "archivo sin `request`s" como "todos los
  //    `request`s fueron descartados por el Scrubber".
  if (ensamblado.endpoints.length === 0) {
    return {
      ok: false,
      codigoError: 'SIN_ENDPOINTS',
      mensaje: MENSAJES.SIN_ENDPOINTS,
    };
  }

  // 8. Inserción de cada `Endpoint` en el nodo correcto del árbol de
  //    carpetas. La mutación es deliberada: `NodoCarpetaMutable` se
  //    diseñó para ello en la fase 5.2.
  poblarArbolConEndpoints(
    estructura.raiz,
    estructura.nodosPorId,
    ensamblado.ubicaciones,
  );

  // 9. Construcción del resultado público. La asignación de
  //    `NodoCarpetaMutable` a `CarpetaArbol` es estructuralmente
  //    segura: el nodo declara los mismos campos (más
  //    `requestGroupId`, un excedente que los consumidores ignoran),
  //    y los arrays mutables satisfacen las firmas `readonly` del
  //    tipo público.
  const coleccion: ColeccionInterna = {
    importadaEn: new Date().toISOString(),
    endpoints: ensamblado.endpoints,
    carpetas: estructura.raiz,
  };

  return {
    ok: true,
    coleccion,
    advertencias: construirAdvertencias(ensamblado.omitidosCount),
  };
}
