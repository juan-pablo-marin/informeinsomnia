import { useMemo, useState } from 'preact/hooks';
import { enmascararVariablesSensibles } from '../domain/scrubber';
import { keyOf } from '../domain/types';
import type {
  CarpetaArbol,
  ColeccionInterna,
  Endpoint,
  Entorno_Tracking,
  Estado,
  EstadosMap,
  ResponsablesMap,
} from '../domain/types';
import { EstadoControl } from './EstadoControl';
import { MetricasPanel } from './MetricasPanel';
import { ResponsableInput } from './ResponsableInput';

export interface TableroProps {
  coleccion: ColeccionInterna;
  estados: EstadosMap;
  responsables: ResponsablesMap;
  puedeEditar: boolean;
  onChangeEstado: (
    endpointId: string,
    env: Entorno_Tracking,
    next: Estado | null,
  ) => void;
  onChangeResponsable: (endpointId: string, nombre: string) => void;
}

/**
 * Estados que el usuario puede seleccionar en el filtro. `sin` representa
 * "endpoint sin estado registrado en ninguno de los dos entornos".
 */
type EstadoFiltro = Estado | 'sin';

const FILTROS_ESTADO: ReadonlyArray<{
  key: EstadoFiltro;
  label: string;
  className: string;
}> = [
  { key: 'funcionando', label: 'OK', className: 'ok' },
  { key: 'parcial', label: 'Parcial', className: 'partial' },
  { key: 'fallando', label: 'Falla', className: 'fail' },
  { key: 'sin', label: 'Sin estado', className: 'neutral' },
];

// ---------------------------------------------------------------------------
// Helpers de árbol
// ---------------------------------------------------------------------------

function totalEndpointsRecursivo(c: CarpetaArbol): number {
  let total = c.endpoints.length;
  for (const h of c.hijos) total += totalEndpointsRecursivo(h);
  return total;
}

function recolectarRutas(
  c: CarpetaArbol,
  prefijo: string[] = [],
  out: string[] = [],
): string[] {
  const ruta = c.nombre === '' ? prefijo : [...prefijo, c.nombre];
  if (c.nombre !== '') out.push(ruta.join(' / '));
  for (const h of c.hijos) recolectarRutas(h, ruta, out);
  return out;
}

function endpointCoincideTexto(
  e: Endpoint,
  q: string,
  responsables: ResponsablesMap,
): boolean {
  if (q.length === 0) return true;
  if (e.nombre.toLowerCase().includes(q)) return true;
  if (e.url.toLowerCase().includes(q)) return true;
  if (e.metodo.toLowerCase().includes(q)) return true;
  const responsable = responsables[e.endpointId];
  if (responsable && responsable.toLowerCase().includes(q)) return true;
  return false;
}

/**
 * Devuelve `true` si el endpoint cumple con los filtros de estado
 * seleccionados. Un set vacio significa "no filtrar". Un endpoint pasa
 * si **al menos uno** de sus dos entornos (staging/local) cae en el set.
 * El estado `sin` aplica cuando ese entorno no tiene entrada.
 */
function endpointCoincideEstado(
  e: Endpoint,
  estados: EstadosMap,
  filtro: ReadonlySet<EstadoFiltro>,
): boolean {
  if (filtro.size === 0) return true;
  for (const env of ['staging', 'local'] as const) {
    const entrada = estados[keyOf(e.endpointId, env)];
    const estadoActual: EstadoFiltro =
      entrada === undefined ? 'sin' : entrada.status;
    if (filtro.has(estadoActual)) return true;
  }
  return false;
}

function endpointCoincide(
  e: Endpoint,
  q: string,
  responsables: ResponsablesMap,
  estados: EstadosMap,
  filtroEstado: ReadonlySet<EstadoFiltro>,
): boolean {
  if (!endpointCoincideTexto(e, q, responsables)) return false;
  if (!endpointCoincideEstado(e, estados, filtroEstado)) return false;
  return true;
}

function carpetaTieneCoincidencias(
  c: CarpetaArbol,
  q: string,
  responsables: ResponsablesMap,
  estados: EstadosMap,
  filtroEstado: ReadonlySet<EstadoFiltro>,
): boolean {
  if (q.length === 0 && filtroEstado.size === 0) return true;
  if (
    c.endpoints.some((e) =>
      endpointCoincide(e, q, responsables, estados, filtroEstado),
    )
  )
    return true;
  return c.hijos.some((h) =>
    carpetaTieneCoincidencias(h, q, responsables, estados, filtroEstado),
  );
}

function contarResumen(
  endpoints: readonly Endpoint[],
  estados: EstadosMap,
  env: Entorno_Tracking,
) {
  let funcionando = 0;
  let fallando = 0;
  let parcial = 0;
  let sin = 0;
  for (const e of endpoints) {
    const entrada = estados[keyOf(e.endpointId, env)];
    if (entrada === undefined) sin += 1;
    else if (entrada.status === 'funcionando') funcionando += 1;
    else if (entrada.status === 'fallando') fallando += 1;
    else parcial += 1;
  }
  return { funcionando, fallando, parcial, sin };
}

function carpetaCompletaRecursiva(
  c: CarpetaArbol,
  estados: EstadosMap,
): boolean {
  for (const e of c.endpoints) {
    if (estados[keyOf(e.endpointId, 'staging')] === undefined) return false;
    if (estados[keyOf(e.endpointId, 'local')] === undefined) return false;
  }
  for (const h of c.hijos) {
    if (!carpetaCompletaRecursiva(h, estados)) return false;
  }
  return totalEndpointsRecursivo(c) > 0;
}

function aplanarEndpoints(c: CarpetaArbol, out: Endpoint[] = []): Endpoint[] {
  for (const e of c.endpoints) out.push(e);
  for (const h of c.hijos) aplanarEndpoints(h, out);
  return out;
}

function aplanarEndpointsFiltrados(
  c: CarpetaArbol,
  q: string,
  responsables: ResponsablesMap,
  estados: EstadosMap,
  filtroEstado: ReadonlySet<EstadoFiltro>,
  out: Endpoint[] = [],
): Endpoint[] {
  for (const e of c.endpoints) {
    if (endpointCoincide(e, q, responsables, estados, filtroEstado)) out.push(e);
  }
  for (const h of c.hijos) {
    aplanarEndpointsFiltrados(h, q, responsables, estados, filtroEstado, out);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Tablero
// ---------------------------------------------------------------------------

export function Tablero(props: TableroProps) {
  const [busqueda, setBusqueda] = useState('');
  const [filtroEstado, setFiltroEstado] = useState<Set<EstadoFiltro>>(new Set());
  const [colapsadas, setColapsadas] = useState<Set<string>>(new Set());
  const [metricasVisibles, setMetricasVisibles] = useState<Set<string>>(() => {
    if (typeof localStorage === 'undefined') return new Set();
    try {
      const raw = localStorage.getItem('apiTracker:ui:metricas');
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr.filter((s) => typeof s === 'string'));
    } catch {
      // ignore
    }
    return new Set();
  });

  const queryNormal = busqueda.trim().toLowerCase();
  const enBusqueda = queryNormal.length > 0 || filtroEstado.size > 0;

  const todasLasRutas = useMemo(
    () => recolectarRutas(props.coleccion.carpetas),
    [props.coleccion],
  );

  const endpointsTotalesFiltrados = useMemo(
    () =>
      enBusqueda
        ? props.coleccion.endpoints.filter((e) =>
            endpointCoincide(
              e,
              queryNormal,
              props.responsables,
              props.estados,
              filtroEstado,
            ),
          )
        : props.coleccion.endpoints,
    [
      props.coleccion,
      props.responsables,
      props.estados,
      queryNormal,
      filtroEstado,
      enBusqueda,
    ],
  );

  const resumenStaging = useMemo(
    () => contarResumen(endpointsTotalesFiltrados, props.estados, 'staging'),
    [endpointsTotalesFiltrados, props.estados],
  );
  const resumenLocal = useMemo(
    () => contarResumen(endpointsTotalesFiltrados, props.estados, 'local'),
    [endpointsTotalesFiltrados, props.estados],
  );

  function toggleCarpeta(rutaKey: string) {
    const next = new Set(colapsadas);
    if (next.has(rutaKey)) next.delete(rutaKey);
    else next.add(rutaKey);
    setColapsadas(next);
  }

  function toggleMetricas(rutaKey: string) {
    const next = new Set(metricasVisibles);
    if (next.has(rutaKey)) next.delete(rutaKey);
    else next.add(rutaKey);
    setMetricasVisibles(next);
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(
          'apiTracker:ui:metricas',
          JSON.stringify(Array.from(next)),
        );
      } catch {
        // quota — ignore.
      }
    }
  }

  function toggleFiltroEstado(key: EstadoFiltro) {
    const next = new Set(filtroEstado);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setFiltroEstado(next);
  }

  function limpiarFiltroEstado() {
    setFiltroEstado(new Set());
  }

  function expandirTodo() {
    setColapsadas(new Set());
  }

  function colapsarTodo() {
    setColapsadas(new Set(todasLasRutas));
  }

  const totalVisible = endpointsTotalesFiltrados.length;

  return (
    <div>
      <div class="toolbar">
        <input
          type="search"
          class="search-input"
          placeholder="Buscar por nombre, URL, metodo o responsable"
          maxLength={200}
          value={busqueda}
          onInput={(e) =>
            setBusqueda((e.currentTarget as HTMLInputElement).value)
          }
          aria-label="Buscar endpoints"
        />
        <div class="tree-actions">
          <button type="button" onClick={expandirTodo}>
            Expandir todo
          </button>
          <button type="button" onClick={colapsarTodo}>
            Colapsar todo
          </button>
        </div>
        <div class="summary" aria-live="polite">
          <span class="group" title="Resumen en staging">
            <strong>Staging</strong> · OK {resumenStaging.funcionando} ·
            Parcial {resumenStaging.parcial} · Falla {resumenStaging.fallando} ·
            Sin {resumenStaging.sin}
          </span>
          <span class="group" title="Resumen en local">
            <strong>Local</strong> · OK {resumenLocal.funcionando} · Parcial{' '}
            {resumenLocal.parcial} · Falla {resumenLocal.fallando} · Sin{' '}
            {resumenLocal.sin}
          </span>
          <span class="group">
            <strong>{endpointsTotalesFiltrados.length}</strong>{' '}
            {enBusqueda
              ? `de ${props.coleccion.endpoints.length} endpoints`
              : 'endpoints'}
          </span>
        </div>
      </div>

      <div class="filtro-estado" role="group" aria-label="Filtrar por estado">
        <span class="filtro-estado-label">Estado:</span>
        {FILTROS_ESTADO.map((opt) => {
          const activo = filtroEstado.has(opt.key);
          return (
            <button
              key={opt.key}
              type="button"
              class={`filtro-chip ${opt.className}${activo ? ' is-active' : ''}`}
              aria-pressed={activo}
              onClick={() => toggleFiltroEstado(opt.key)}
            >
              {opt.label}
            </button>
          );
        })}
        {filtroEstado.size > 0 && (
          <button
            type="button"
            class="ghost filtro-clear"
            onClick={limpiarFiltroEstado}
          >
            Limpiar
          </button>
        )}
      </div>

      {enBusqueda && totalVisible === 0 && (
        <div class="empty">
          No se encontraron endpoints que coincidan con los filtros aplicados
        </div>
      )}

      <CarpetaNodo
        carpeta={props.coleccion.carpetas}
        prefijo={[]}
        nivel={0}
        busqueda={queryNormal}
        filtroEstado={filtroEstado}
        colapsadas={colapsadas}
        toggleCarpeta={toggleCarpeta}
        metricasVisibles={metricasVisibles}
        toggleMetricas={toggleMetricas}
        estados={props.estados}
        responsables={props.responsables}
        puedeEditar={props.puedeEditar}
        onChangeEstado={props.onChangeEstado}
        onChangeResponsable={props.onChangeResponsable}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// CarpetaNodo (recursivo)
// ---------------------------------------------------------------------------

interface CarpetaNodoProps {
  carpeta: CarpetaArbol;
  prefijo: string[];
  nivel: number;
  busqueda: string;
  filtroEstado: ReadonlySet<EstadoFiltro>;
  colapsadas: Set<string>;
  toggleCarpeta: (rutaKey: string) => void;
  metricasVisibles: Set<string>;
  toggleMetricas: (rutaKey: string) => void;
  estados: EstadosMap;
  responsables: ResponsablesMap;
  puedeEditar: boolean;
  onChangeEstado: (
    endpointId: string,
    env: Entorno_Tracking,
    next: Estado | null,
  ) => void;
  onChangeResponsable: (endpointId: string, nombre: string) => void;
}

function CarpetaNodo(props: CarpetaNodoProps) {
  const { carpeta, prefijo, nivel, busqueda, filtroEstado } = props;
  const esRaiz = carpeta.nombre === '';
  const ruta = esRaiz ? prefijo : [...prefijo, carpeta.nombre];
  const rutaKey = ruta.join(' / ');

  if (
    !carpetaTieneCoincidencias(
      carpeta,
      busqueda,
      props.responsables,
      props.estados,
      filtroEstado,
    )
  )
    return null;

  const enBusqueda = busqueda.length > 0 || filtroEstado.size > 0;
  const expandida = enBusqueda || !props.colapsadas.has(rutaKey);

  const endpointsDirectos = enBusqueda
    ? carpeta.endpoints.filter((e) =>
        endpointCoincide(
          e,
          busqueda,
          props.responsables,
          props.estados,
          filtroEstado,
        ),
      )
    : carpeta.endpoints;

  const hijosVisibles = enBusqueda
    ? carpeta.hijos.filter((h) =>
        carpetaTieneCoincidencias(
          h,
          busqueda,
          props.responsables,
          props.estados,
          filtroEstado,
        ),
      )
    : carpeta.hijos;

  if (esRaiz) {
    return (
      <>
        {endpointsDirectos.length > 0 && (
          <section class="carpeta nivel-0 sin-carpeta">
            <header class="carpeta-header carpeta-header-static">
              <span>(Sin carpeta)</span>
            </header>
            <TablaEndpoints
              endpoints={endpointsDirectos}
              estados={props.estados}
              responsables={props.responsables}
              puedeEditar={props.puedeEditar}
              onChangeEstado={props.onChangeEstado}
              onChangeResponsable={props.onChangeResponsable}
            />
          </section>
        )}
        {hijosVisibles.map((h) => (
          <CarpetaNodo
            key={h.nombre}
            carpeta={h}
            prefijo={ruta}
            nivel={0}
            busqueda={busqueda}
            filtroEstado={filtroEstado}
            colapsadas={props.colapsadas}
            toggleCarpeta={props.toggleCarpeta}
            metricasVisibles={props.metricasVisibles}
            toggleMetricas={props.toggleMetricas}
            estados={props.estados}
            responsables={props.responsables}
            puedeEditar={props.puedeEditar}
            onChangeEstado={props.onChangeEstado}
            onChangeResponsable={props.onChangeResponsable}
          />
        ))}
      </>
    );
  }

  const totalRecursivo = totalEndpointsRecursivo(carpeta);
  const completa = carpetaCompletaRecursiva(carpeta, props.estados);
  const endpointsParaMetricas = enBusqueda
    ? aplanarEndpointsFiltrados(
        carpeta,
        busqueda,
        props.responsables,
        props.estados,
        filtroEstado,
      )
    : aplanarEndpoints(carpeta);
  const totalParaMetricas = endpointsParaMetricas.length;
  const resumenStaging = contarResumen(
    endpointsParaMetricas,
    props.estados,
    'staging',
  );
  const resumenLocal = contarResumen(
    endpointsParaMetricas,
    props.estados,
    'local',
  );
  const metricasVisible = props.metricasVisibles.has(rutaKey);

  return (
    <section class={`carpeta nivel-${Math.min(nivel, 4)}`}>
      <div class="carpeta-header-row">
        <button
          type="button"
          class="carpeta-header"
          aria-expanded={expandida}
          onClick={() => props.toggleCarpeta(rutaKey)}
        >
          <span class="carpeta-titulo">
            <span class="carpeta-toggle">{expandida ? '▾' : '▸'}</span>{' '}
            <span class="carpeta-nombre">{carpeta.nombre}</span>{' '}
            <span class="carpeta-conteo">
              {enBusqueda
                ? `(${totalParaMetricas} de ${totalRecursivo})`
                : `(${totalRecursivo})`}
            </span>
          </span>
          <span class="carpeta-resumen">
            <ResumenChips label="Staging" resumen={resumenStaging} />
            <ResumenChips label="Local" resumen={resumenLocal} />
            {completa && <span class="completo">✓ Completo</span>}
          </span>
        </button>
        <button
          type="button"
          class="metricas-toggle metricas-toggle-inline"
          aria-expanded={metricasVisible}
          aria-label={
            metricasVisible
              ? `Ocultar metricas de ${carpeta.nombre}`
              : `Mostrar metricas de ${carpeta.nombre}`
          }
          title={metricasVisible ? 'Ocultar metricas' : 'Mostrar metricas'}
          onClick={(e) => {
            e.stopPropagation();
            // Al activar la vista de metricas, abrir la carpeta para
            // que el panel sea visible sin un segundo click.
            if (!expandida && !metricasVisible) {
              props.toggleCarpeta(rutaKey);
            }
            props.toggleMetricas(rutaKey);
          }}
        >
          {metricasVisible ? 'Ocultar metricas' : 'Mostrar metricas'}
        </button>
      </div>
      {expandida && (
        <div class="carpeta-body">
          {metricasVisible && (
            <MetricasPanel
              totalEndpoints={totalParaMetricas}
              staging={resumenStaging}
              local={resumenLocal}
            />
          )}
          {endpointsDirectos.length > 0 && (
            <TablaEndpoints
              endpoints={endpointsDirectos}
              estados={props.estados}
              responsables={props.responsables}
              puedeEditar={props.puedeEditar}
              onChangeEstado={props.onChangeEstado}
              onChangeResponsable={props.onChangeResponsable}
            />
          )}
          {hijosVisibles.map((h) => (
            <CarpetaNodo
              key={h.nombre}
              carpeta={h}
              prefijo={ruta}
              nivel={nivel + 1}
              busqueda={busqueda}
              filtroEstado={filtroEstado}
              colapsadas={props.colapsadas}
              toggleCarpeta={props.toggleCarpeta}
              metricasVisibles={props.metricasVisibles}
              toggleMetricas={props.toggleMetricas}
              estados={props.estados}
              responsables={props.responsables}
              puedeEditar={props.puedeEditar}
              onChangeEstado={props.onChangeEstado}
              onChangeResponsable={props.onChangeResponsable}
            />
          ))}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Tabla de endpoints
// ---------------------------------------------------------------------------

interface TablaEndpointsProps {
  endpoints: readonly Endpoint[];
  estados: EstadosMap;
  responsables: ResponsablesMap;
  puedeEditar: boolean;
  onChangeEstado: (
    endpointId: string,
    env: Entorno_Tracking,
    next: Estado | null,
  ) => void;
  onChangeResponsable: (endpointId: string, nombre: string) => void;
}

function TablaEndpoints(props: TablaEndpointsProps) {
  return (
    <table class="endpoint-table">
      <thead>
        <tr>
          <th class="col-metodo">Metodo</th>
          <th class="col-endpoint">Endpoint</th>
          <th class="col-responsable">Responsable</th>
          <th class="col-estado">Staging</th>
          <th class="col-estado">Local</th>
        </tr>
      </thead>
      <tbody>
        {props.endpoints.map((endpoint) => (
          <FilaEndpoint
            key={endpoint.endpointId}
            endpoint={endpoint}
            estados={props.estados}
            responsable={props.responsables[endpoint.endpointId] ?? ''}
            puedeEditar={props.puedeEditar}
            onChangeEstado={props.onChangeEstado}
            onChangeResponsable={props.onChangeResponsable}
          />
        ))}
      </tbody>
    </table>
  );
}

interface FilaEndpointProps {
  endpoint: Endpoint;
  estados: EstadosMap;
  responsable: string;
  puedeEditar: boolean;
  onChangeEstado: (
    endpointId: string,
    env: Entorno_Tracking,
    next: Estado | null,
  ) => void;
  onChangeResponsable: (endpointId: string, nombre: string) => void;
}

function FilaEndpoint(props: FilaEndpointProps) {
  const { endpoint } = props;
  const staging = props.estados[keyOf(endpoint.endpointId, 'staging')];
  const local = props.estados[keyOf(endpoint.endpointId, 'local')];
  const urlMostrada = enmascararVariablesSensibles(endpoint.url);
  return (
    <tr>
      <td class="col-metodo">
        <span class={`method ${endpoint.metodo}`}>{endpoint.metodo}</span>
      </td>
      <td class="col-endpoint">
        <div class="endpoint-nombre">{endpoint.nombre}</div>
        <div class="url">{urlMostrada}</div>
      </td>
      <td class="col-responsable">
        <ResponsableInput
          endpointId={endpoint.endpointId}
          value={props.responsable}
          disabled={!props.puedeEditar}
          onCommit={props.onChangeResponsable}
        />
      </td>
      <td class="col-estado">
        <EstadoControl
          endpointId={endpoint.endpointId}
          env="staging"
          current={staging?.status ?? null}
          disabled={!props.puedeEditar}
          onChange={props.onChangeEstado}
        />
      </td>
      <td class="col-estado">
        <EstadoControl
          endpointId={endpoint.endpointId}
          env="local"
          current={local?.status ?? null}
          disabled={!props.puedeEditar}
          onChange={props.onChangeEstado}
        />
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Resumen por carpeta
// ---------------------------------------------------------------------------

interface ResumenContado {
  funcionando: number;
  parcial: number;
  fallando: number;
  sin: number;
}

interface ResumenChipsProps {
  label: string;
  resumen: ResumenContado;
}

function ResumenChips(props: ResumenChipsProps) {
  return (
    <span class="chips" title={`Resumen ${props.label}`}>
      <span class="chip-label">{props.label}</span>
      <span class="chip ok" title="Funcionando">
        {props.resumen.funcionando}
      </span>
      <span class="chip partial" title="Parcial">
        {props.resumen.parcial}
      </span>
      <span class="chip fail" title="Fallando">
        {props.resumen.fallando}
      </span>
      <span class="chip neutral" title="Sin estado">
        {props.resumen.sin}
      </span>
    </span>
  );
}
