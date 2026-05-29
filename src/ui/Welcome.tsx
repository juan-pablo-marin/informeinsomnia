import { useRef } from 'preact/hooks';
import type { ColeccionInterna } from '../domain/types';

export interface WelcomeProps {
  /** Llamado cuando el QA elige un archivo. */
  onPickArchivo: (archivo: File) => void;
  /** Mensaje opcional sobre el botón de importar (último error/info). */
  mensaje?: { texto: string; tono: 'error' | 'info' | 'warning' } | undefined;
  /** Coleccion previamente importada y persistida, si existe. */
  coleccionGuardada?: ColeccionInterna | null;
  /** Llamado cuando el QA pulsa "Retomar coleccion actual". */
  onRetomarColeccion?: () => void;
  /** Llamado cuando el QA pulsa "Olvidar coleccion guardada". */
  onOlvidarColeccion?: () => void;
  /** Indica si el usuario tiene la clave de edicion. */
  puedeEditar?: boolean;
}

function formatearFecha(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

/**
 * Pantalla de bienvenida. Si hay una colección previamente importada
 * persistida en `localStorage`, se muestra un botón para retomarla
 * directamente sin volver a cargar el archivo. El botón de importar
 * sigue disponible para cuando lleguen versiones nuevas de la
 * colección.
 */
export function Welcome(props: WelcomeProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  function abrirSelector() {
    inputRef.current?.click();
  }

  function manejarCambio(e: Event) {
    const target = e.currentTarget as HTMLInputElement;
    const archivo = target.files?.[0];
    if (archivo) props.onPickArchivo(archivo);
    target.value = '';
  }

  const guardada = props.coleccionGuardada ?? null;

  return (
    <section class="welcome" aria-labelledby="welcome-title">
      <h2 id="welcome-title">API Status Tracker</h2>
      <p>
        Importa una coleccion exportada desde Insomnia (formato JSON Insomnia
        Export v4, o YAML Insomnia v5) para visualizar todos sus endpoints y
        registrar su estado en produccion y en local.
      </p>
      <p>
        Toda la informacion se procesa y se guarda localmente en tu navegador.
        No se envia ningun dato a servidores externos.
      </p>
      {props.mensaje !== undefined && (
        <div class={`banner ${props.mensaje.tono}`} role="alert">
          {props.mensaje.texto}
        </div>
      )}

      {guardada !== null && (
        <div class="resume-card" aria-labelledby="resume-title">
          <div class="resume-info">
            <div id="resume-title" class="resume-title">
              Coleccion guardada
            </div>
            <div class="resume-meta">
              {guardada.endpoints.length} endpoints · importada el{' '}
              {formatearFecha(guardada.importadaEn)}
            </div>
          </div>
          <div class="resume-actions">
            <button
              type="button"
              class="primary"
              onClick={() => props.onRetomarColeccion?.()}
            >
              Retomar coleccion actual
            </button>
            {props.puedeEditar && (
              <button
                type="button"
                class="ghost"
                onClick={() => props.onOlvidarColeccion?.()}
              >
                Olvidar
              </button>
            )}
          </div>
        </div>
      )}

      <div class="import-actions">
        {props.puedeEditar ? (
          <button
            class={guardada ? '' : 'primary'}
            type="button"
            onClick={abrirSelector}
          >
            {guardada ? 'Importar otra coleccion' : 'Importar coleccion'}
          </button>
        ) : (
          <div class="banner info" role="status" style={{ marginTop: 0 }}>
            Estás en modo solo lectura. Activa el modo edicion (esquina superior
            derecha) con la clave para importar una nueva coleccion.
          </div>
        )}
        <input
          ref={inputRef}
          type="file"
          accept=".json,.yaml,.yml,application/json,application/x-yaml,text/yaml"
          onChange={manejarCambio}
          style={{ display: 'none' }}
          aria-label="Seleccionar archivo de coleccion"
        />
        {props.puedeEditar && (
          <small style={{ color: 'var(--muted)' }}>
            Acepta JSON Insomnia v4 o YAML Insomnia v5 (hasta 50 MB)
          </small>
        )}
      </div>
    </section>
  );
}
