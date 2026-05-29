/**
 * Normalizador de Insomnia v5 (YAML) a la forma plana de v4.
 *
 * Insomnia v5 exporta una estructura jerárquica:
 *
 *   type: collection.insomnia.rest/5.0
 *   collection:
 *     - name: Folder A
 *       meta: { id: fld_xxx, ... }
 *       children:
 *         - url: ...
 *           name: ...
 *           meta: { id: req_xxx, ... }
 *           method: GET
 *
 * Para reutilizar el pipeline ya existente del Importador_Coleccion
 * (indexado por `_id`, resolución de `parentId`, construcción del
 * `CarpetaArbol`), aquí convertimos esa estructura jerárquica en la
 * misma forma plana que produce v4: un objeto con `_type: 'export'`,
 * `__export_format: 4`, y un `resources` array donde cada item declara
 * su `_id`, `_type`, `parentId` y demás campos.
 *
 * El árbol se aplana en preorden, asignando como `parentId`:
 *   - el `_id` del workspace para los items del nivel raíz,
 *   - el `_id` del folder padre para items anidados.
 *
 * Esto permite que el Scrubber, el Hasher y el resto del flujo trabajen
 * exactamente igual sin ramas v4/v5.
 */

const PREFIJO_FOLDER = 'fld_';

/**
 * `true` si el JSON/YAML parseado tiene el discriminante v5 al nivel
 * raíz (`type: collection.insomnia.rest/5.x`).
 */
export function esInsomniaV5(valor: unknown): boolean {
  if (!esObjetoPlano(valor)) return false;
  const tipo = valor['type'];
  return (
    typeof tipo === 'string' && tipo.startsWith('collection.insomnia.rest/5')
  );
}

/**
 * Convierte un documento Insomnia v5 a la forma `{ _type: 'export',
 * __export_format: 4, resources: [...] }`. El llamador puede pasar el
 * resultado al pipeline ya existente sin más cambios.
 */
export function normalizarV5AV4(
  raiz: Record<string, unknown>,
): {
  readonly _type: 'export';
  readonly __export_format: 4;
  readonly resources: ReadonlyArray<Record<string, unknown>>;
} {
  const resources: Array<Record<string, unknown>> = [];

  const workspaceId =
    leerId(raiz['meta']) ?? `wrk_${seudoIdEstable('workspace', 'root')}`;
  const workspaceName =
    typeof raiz['name'] === 'string' ? raiz['name'] : 'Workspace';

  resources.push({
    _id: workspaceId,
    _type: 'workspace',
    name: workspaceName,
  });

  const coleccion = raiz['collection'];
  if (Array.isArray(coleccion)) {
    for (const item of coleccion) {
      visitarNodo(item, workspaceId, resources);
    }
  }

  return {
    _type: 'export',
    __export_format: 4,
    resources,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function esObjetoPlano(valor: unknown): valor is Record<string, unknown> {
  if (typeof valor !== 'object' || valor === null) return false;
  if (Array.isArray(valor)) return false;
  const proto: unknown = Object.getPrototypeOf(valor);
  return proto === Object.prototype || proto === null;
}

function leerId(meta: unknown): string | undefined {
  if (!esObjetoPlano(meta)) return undefined;
  const id = meta['id'];
  if (typeof id !== 'string' || id.length === 0) return undefined;
  return id;
}

/**
 * Genera un id determinista de respaldo cuando un nodo carece de
 * `meta.id` (caso poco común pero defensivo). El id incluye el
 * `parentId` y un descriptor del nodo para evitar colisiones entre
 * nodos hermanos.
 */
function seudoIdEstable(parentId: string, descriptor: string): string {
  return `${parentId}_${descriptor}`.replace(/[^a-zA-Z0-9_]/g, '_');
}

function visitarNodo(
  nodo: unknown,
  parentId: string,
  resources: Array<Record<string, unknown>>,
): void {
  if (!esObjetoPlano(nodo)) return;

  const idResuelto =
    leerId(nodo['meta']) ??
    `gen5_${seudoIdEstable(parentId, String(nodo['name'] ?? 'unnamed'))}`;
  const nombre = typeof nodo['name'] === 'string' ? nodo['name'] : '';

  // Carpeta: tiene `children` (array) o el `_id` empieza por `fld_`.
  const tieneHijos = Array.isArray(nodo['children']);
  const esCarpeta = tieneHijos || idResuelto.startsWith(PREFIJO_FOLDER);

  if (esCarpeta) {
    resources.push({
      _id: idResuelto,
      _type: 'request_group',
      parentId,
      name: nombre,
    });
    if (tieneHijos) {
      for (const hijo of nodo['children'] as unknown[]) {
        visitarNodo(hijo, idResuelto, resources);
      }
    }
    return;
  }

  // Petición HTTP: tiene `method` y `url` strings. Otros tipos
  // (Socket.IO, WebSocket, gRPC) carecen de `method` HTTP y se
  // ignoran silenciosamente: el Scrubber/Importer también los
  // descartaría más adelante.
  const metodo = nodo['method'];
  const url = nodo['url'];
  if (typeof metodo === 'string' && typeof url === 'string') {
    resources.push({
      _id: idResuelto,
      _type: 'request',
      parentId,
      name: nombre,
      method: metodo,
      url,
    });
    return;
  }

  // Nodo desconocido — se omite. No es un error fatal.
}
