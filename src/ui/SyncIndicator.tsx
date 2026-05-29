import { useEffect, useState } from 'preact/hooks';

export interface SyncIndicatorProps {
  /** Timestamp en ms del ultimo refresco exitoso. `null` si aun no hay. */
  ultimaSync: number | null;
  /** Intervalo de polling para mostrar la barra de progreso "vive". */
  intervaloMs: number;
  /** True cuando el polling esta pausado por inactividad. */
  inactivo?: boolean;
}

/**
 * Pildora discreta en la barra superior. Muestra "hace Xs" basado en
 * el ultimo polling exitoso y se redibuja cada segundo. Cuando el dato
 * envejece mas que el intervalo (ej. el navegador estaba en background
 * o la red cayo), pasa a tono de advertencia para que el QA lo note.
 */
export function SyncIndicator(props: SyncIndicatorProps) {
  const [, force] = useState(0);

  // Tick cada segundo solo para refrescar el "hace Xs". Es 1 setState
  // por segundo y solo afecta a este componente; el resto del arbol
  // no rerenderiza.
  useEffect(() => {
    const id = setInterval(() => {
      force((n) => n + 1);
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, []);

  if (props.ultimaSync === null) {
    return (
      <span class="sync-indicator pendiente" title="Sincronizando con servidor">
        Sincronizando...
      </span>
    );
  }

  const elapsedMs = Date.now() - props.ultimaSync;
  const elapsedS = Math.max(0, Math.round(elapsedMs / 1000));

  if (props.inactivo === true) {
    return (
      <span
        class="sync-indicator pausado"
        title="Polling pausado por inactividad. Mueve el mouse o haz click para reanudar."
      >
        En pausa · sin actividad
      </span>
    );
  }

  const stale = elapsedMs > props.intervaloMs * 2;
  const texto = elapsedS < 5 ? 'recién' : `hace ${elapsedS}s`;

  return (
    <span
      class={`sync-indicator ${stale ? 'stale' : 'fresco'}`}
      title="Ultima sincronizacion con el servidor"
    >
      <span class="sync-dot" aria-hidden="true" />
      Sincronizado {texto}
    </span>
  );
}
