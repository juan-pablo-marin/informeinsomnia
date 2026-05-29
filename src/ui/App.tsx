import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { importar } from '../domain/importadorColeccion';
import { createLocalStore } from '../domain/localStore';
import type { CuotaAgotadaEvent } from '../domain/localStore';
import { createRemoteStore } from '../domain/remoteStore';
import type {
  AdvertenciaImport,
  ColeccionInterna,
  Entorno_Tracking,
  Estado,
  EstadosMap,
  ResponsablesMap,
} from '../domain/types';
import { Welcome } from './Welcome';
import { Tablero } from './Tablero';
import { ModoEdicion } from './ModoEdicion';
import { SyncIndicator } from './SyncIndicator';

interface MensajeUI {
  texto: string;
  tono: 'error' | 'info' | 'warning';
}

const fallback = createLocalStore();
// La clave se guarda en sessionStorage para que sobreviva refrescos en
// la misma pestaña pero no se filtre a otras pestañas / sesiones.
const editKeyRef = { current: readEditKeyFromSession() };
const remote = createRemoteStore({
  fallback,
  getEditKey: () => editKeyRef.current,
});

const SESSION_KEY = 'apiTracker:editKey';

function readEditKeyFromSession(): string {
  try {
    return sessionStorage.getItem(SESSION_KEY) ?? '';
  } catch {
    return '';
  }
}

function persistEditKey(key: string) {
  try {
    if (key.length === 0) sessionStorage.removeItem(SESSION_KEY);
    else sessionStorage.setItem(SESSION_KEY, key);
  } catch {
    // sessionStorage may be blocked; the in-memory value still works
    // for the current page load.
  }
}

export function App() {
  const [coleccionGuardada, setColeccionGuardada] =
    useState<ColeccionInterna | null>(() => fallback.loadColeccion());
  const [coleccion, setColeccion] = useState<ColeccionInterna | null>(null);
  const [estados, setEstados] = useState<EstadosMap>(() => fallback.loadEstados());
  const [responsables, setResponsables] = useState<ResponsablesMap>(() =>
    fallback.loadResponsables(),
  );
  const [mensaje, setMensaje] = useState<MensajeUI | undefined>(undefined);
  const [advertencias, setAdvertencias] = useState<readonly AdvertenciaImport[]>(
    [],
  );
  const [cuotaAgotada, setCuotaAgotada] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [online, setOnline] = useState(false);
  const [puedeEditar, setPuedeEditar] = useState<boolean>(
    () => editKeyRef.current.length > 0,
  );
  const [ultimaSync, setUltimaSync] = useState<number | null>(null);
  const [inactivo, setInactivo] = useState(false);
  // Re-verificar al arrancar si hay una clave persistida.
  const verificadaInicialRef = useRef(false);

  useEffect(() => {
    if (!fallback.isAvailable()) {
      setCuotaAgotada(true);
    }
    return remote.onCuotaAgotada((_e: CuotaAgotadaEvent) => {
      setCuotaAgotada(true);
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const ok = await remote.ping();
      if (cancelled) return;
      setOnline(ok);
      if (!ok) return;
      // Si traemos una clave persistida, validar contra backend; si
      // ya no es valida (rotaron la clave), bajar a solo-lectura.
      if (!verificadaInicialRef.current && editKeyRef.current.length > 0) {
        verificadaInicialRef.current = true;
        const valida = await remote.verifyEditKey(editKeyRef.current);
        if (cancelled) return;
        if (!valida) {
          editKeyRef.current = '';
          persistEditKey('');
          setPuedeEditar(false);
        }
      }
      const [c, e, r] = await Promise.all([
        remote.loadColeccion(),
        remote.loadEstados(),
        remote.loadResponsables(),
      ]);
      if (cancelled) return;
      setColeccionGuardada(c);
      setEstados(e);
      setResponsables(r);
      setUltimaSync(Date.now());
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Refresco periodico para que los cambios de otros usuarios se vean
  // sin tener que recargar la pagina. El servidor es la fuente de
  // verdad: traemos estados, responsables y la coleccion guardada.
  // Ojo: los cambios locales optimisticos viajan al backend en cada
  // accion; el polling solo añade los cambios que vienen de OTROS.
  //
  // Comportamiento ahorrativo:
  //  - Pausa cuando la pestaña no esta visible.
  //  - Pausa cuando no hay actividad (mouse/teclado/scroll/touch) por
  //    INACTIVITY_MS. Cualquier interaccion del usuario reanuda el
  //    polling con un refresh inmediato.
  useEffect(() => {
    if (!online) return undefined;
    const POLL_MS = 10_000;
    const INACTIVITY_MS = 5 * 60_000; // 5 minutos.

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
    let pausedByInactivity = false;

    function clearTick() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    }

    async function tick() {
      timer = null;
      if (cancelled) return;
      if (pausedByInactivity) return;
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        scheduleNext();
        return;
      }
      try {
        const [e, r, c] = await Promise.all([
          remote.loadEstados(),
          remote.loadResponsables(),
          remote.loadColeccion(),
        ]);
        if (cancelled) return;
        setEstados(e);
        setResponsables(r);
        setColeccionGuardada(c);
        setUltimaSync(Date.now());
      } catch {
        // ignorar; el siguiente tick reintenta.
      } finally {
        scheduleNext();
      }
    }

    function scheduleNext() {
      if (cancelled || pausedByInactivity) return;
      timer = setTimeout(() => {
        void tick();
      }, POLL_MS);
    }

    function onVisibility() {
      if (document.visibilityState === 'visible') {
        clearTick();
        if (!pausedByInactivity) void tick();
      }
    }

    function pausarPorInactividad() {
      if (pausedByInactivity) return;
      pausedByInactivity = true;
      setInactivo(true);
      clearTick();
    }

    function reanudarPorActividad() {
      if (pausedByInactivity) {
        pausedByInactivity = false;
        setInactivo(false);
        clearTick();
        void tick();
      }
      resetInactivityTimer();
    }

    function resetInactivityTimer() {
      if (inactivityTimer !== null) clearTimeout(inactivityTimer);
      inactivityTimer = setTimeout(pausarPorInactividad, INACTIVITY_MS);
    }

    const eventos: ReadonlyArray<keyof DocumentEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
      'wheel',
    ];
    for (const evt of eventos) {
      document.addEventListener(evt, reanudarPorActividad, { passive: true });
    }
    document.addEventListener('visibilitychange', onVisibility);
    resetInactivityTimer();
    scheduleNext();

    return () => {
      cancelled = true;
      clearTick();
      if (inactivityTimer !== null) clearTimeout(inactivityTimer);
      for (const evt of eventos) {
        document.removeEventListener(evt, reanudarPorActividad);
      }
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [online]);

  async function activarModoEdicion(clave: string): Promise<boolean> {
    const valida = await remote.verifyEditKey(clave);
    if (!valida) return false;
    editKeyRef.current = clave;
    persistEditKey(clave);
    setPuedeEditar(true);
    return true;
  }

  function desactivarModoEdicion() {
    editKeyRef.current = '';
    persistEditKey('');
    setPuedeEditar(false);
  }

  async function manejarImportacion(archivo: File) {
    if (!puedeEditar) {
      setMensaje({
        texto: 'Activa el modo edicion para importar una coleccion.',
        tono: 'warning',
      });
      return;
    }
    setCargando(true);
    setMensaje(undefined);
    try {
      const resultado = await importar(archivo);
      if (!resultado.ok) {
        setMensaje({ texto: resultado.mensaje, tono: 'error' });
        return;
      }
      if (coleccion !== null) {
        const ok = confirm(
          'Ya hay una coleccion cargada. ¿Reemplazarla? Los estados existentes se conservaran cuando los Endpoint_ID coincidan.',
        );
        if (!ok) return;
      }
      setColeccion(resultado.coleccion);
      setColeccionGuardada(resultado.coleccion);
      setAdvertencias(resultado.advertencias);
      setMensaje(undefined);
      try {
        await remote.saveColeccion(resultado.coleccion);
      } catch {
        // remote / fallback ya manejan cuota.
      }
    } finally {
      setCargando(false);
    }
  }

  function retomarColeccion() {
    if (coleccionGuardada !== null) {
      setColeccion(coleccionGuardada);
      setAdvertencias([]);
      setMensaje(undefined);
    }
  }

  async function manejarCambioEstado(
    endpointId: string,
    env: Entorno_Tracking,
    next: Estado | null,
  ) {
    if (!puedeEditar) {
      setMensaje({
        texto: 'Activa el modo edicion para cambiar estados.',
        tono: 'warning',
      });
      return;
    }
    setEstados((prev) => {
      if (next === null) {
        const k = `${endpointId}::${env}`;
        if (prev[k] === undefined) return prev;
        const copia = { ...prev };
        delete copia[k];
        return copia;
      }
      return {
        ...prev,
        [`${endpointId}::${env}`]: {
          endpointId,
          environment: env,
          status: next,
          nota: prev[`${endpointId}::${env}`]?.nota ?? '',
          timestamp: new Date().toISOString(),
        },
      };
    });

    try {
      const actualizados =
        next === null
          ? await remote.clearEstado(endpointId, env)
          : await remote.setEstado(endpointId, env, next);
      setEstados(actualizados);
    } catch {
      // Ya manejado por remote/fallback.
    }
  }

  async function manejarCambioResponsable(endpointId: string, nombre: string) {
    if (!puedeEditar) {
      setMensaje({
        texto: 'Activa el modo edicion para asignar responsables.',
        tono: 'warning',
      });
      return;
    }
    const trimmed = nombre.trim();
    setResponsables((prev) => {
      const copia = { ...prev };
      if (trimmed.length === 0) delete copia[endpointId];
      else copia[endpointId] = trimmed;
      return copia;
    });
    try {
      const actualizados = await remote.setResponsable(endpointId, trimmed);
      setResponsables(actualizados);
    } catch {
      // Ya manejado por fallback.
    }
  }

  function cerrarColeccion() {
    setColeccion(null);
    setAdvertencias([]);
    setMensaje({
      texto:
        'Coleccion cerrada. Puedes retomarla mas tarde sin volver a importarla.',
      tono: 'info',
    });
  }

  function olvidarColeccionGuardada() {
    if (!puedeEditar) {
      setMensaje({
        texto: 'Activa el modo edicion para eliminar la coleccion guardada.',
        tono: 'warning',
      });
      return;
    }
    if (
      !confirm(
        'Esto eliminara la coleccion guardada en el servidor. Tendras que volver a importarla. ¿Continuar?',
      )
    ) {
      return;
    }
    setColeccion(null);
    setColeccionGuardada(null);
    setAdvertencias([]);
    fallback.clearColeccion();
    void fetch('/api/coleccion', {
      method: 'DELETE',
      headers: { 'X-Edit-Key': editKeyRef.current },
    }).catch(() => undefined);
    setMensaje({
      texto: 'Coleccion guardada eliminada. Importa una nueva para continuar.',
      tono: 'info',
    });
  }

  const totalEndpoints = useMemo(
    () => coleccion?.endpoints.length ?? 0,
    [coleccion],
  );

  return (
    <div class="app-shell">
      {cuotaAgotada && (
        <div class="banner error" role="alert">
          El navegador no esta guardando los estados (cuota agotada o
          almacenamiento no disponible).
        </div>
      )}
      <header class="app-header">
        <h1>API Status Tracker</h1>
        <div class="actions">
          <ModoEdicion
            edicionActiva={puedeEditar}
            onActivar={activarModoEdicion}
            onDesactivar={desactivarModoEdicion}
          />
          <span class={`net-status ${online ? 'online' : 'offline'}`}>
            {online ? 'Sincronizado con servidor' : 'Solo este navegador'}
          </span>
          {online && (
            <SyncIndicator
              ultimaSync={ultimaSync}
              intervaloMs={10_000}
              inactivo={inactivo}
            />
          )}
          {coleccion !== null && (
            <>
              <span style={{ color: 'var(--muted)', fontSize: '13px' }}>
                {totalEndpoints} endpoints
              </span>
              <button type="button" onClick={cerrarColeccion}>
                Cerrar coleccion
              </button>
              {puedeEditar && (
                <label class="primary" style={{ cursor: 'pointer' }}>
                  Reemplazar coleccion
                  <input
                    type="file"
                    accept=".json,.yaml,.yml,application/json,application/x-yaml,text/yaml"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const target = e.currentTarget as HTMLInputElement;
                      const f = target.files?.[0];
                      if (f) void manejarImportacion(f);
                      target.value = '';
                    }}
                  />
                </label>
              )}
            </>
          )}
        </div>
      </header>

      <main class="app-main">
        {cargando && (
          <div class="banner info" role="status">
            Procesando archivo...
          </div>
        )}

        {coleccion === null ? (
          <Welcome
            onPickArchivo={manejarImportacion}
            mensaje={mensaje}
            coleccionGuardada={coleccionGuardada}
            onRetomarColeccion={retomarColeccion}
            onOlvidarColeccion={olvidarColeccionGuardada}
            puedeEditar={puedeEditar}
          />
        ) : (
          <>
            {mensaje !== undefined && (
              <div class={`banner ${mensaje.tono} warnings`} role="status">
                {mensaje.texto}
              </div>
            )}
            {advertencias.length > 0 && (
              <div class="banner warning warnings" role="status">
                {advertencias.map((a) => (
                  <div key={a.codigo}>{a.mensaje}</div>
                ))}
              </div>
            )}
            <Tablero
              coleccion={coleccion}
              estados={estados}
              responsables={responsables}
              puedeEditar={puedeEditar}
              onChangeEstado={manejarCambioEstado}
              onChangeResponsable={manejarCambioResponsable}
            />
          </>
        )}
      </main>
    </div>
  );
}
