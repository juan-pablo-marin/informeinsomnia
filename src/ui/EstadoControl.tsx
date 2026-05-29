import type { Estado, Entorno_Tracking } from '../domain/types';

export interface EstadoControlProps {
  endpointId: string;
  env: Entorno_Tracking;
  current: Estado | null;
  disabled?: boolean;
  onChange: (
    endpointId: string,
    env: Entorno_Tracking,
    next: Estado | null,
  ) => void;
}

const OPCIONES: ReadonlyArray<{
  key: Estado;
  label: string;
  ariaLabel: string;
}> = [
  { key: 'funcionando', label: 'OK', ariaLabel: 'Marcar como funcionando' },
  { key: 'parcial', label: 'Parcial', ariaLabel: 'Marcar como parcial' },
  { key: 'fallando', label: 'Falla', ariaLabel: 'Marcar como fallando' },
];

/**
 * Grupo de botones para registrar el estado de un Endpoint en un
 * Entorno_Tracking. El rectángulo del grupo se pinta del color del
 * estado seleccionado: verde (`funcionando`), naranja (`parcial`),
 * rojo (`fallando`), o neutro cuando no hay selección. Click sobre el
 * botón activo limpia el estado.
 */
export function EstadoControl(props: EstadoControlProps) {
  function handle(next: Estado) {
    if (props.disabled) return;
    const efectivo = props.current === next ? null : next;
    props.onChange(props.endpointId, props.env, efectivo);
  }

  const dataEstado = props.current ?? 'sin';

  return (
    <div
      class={`estado-control${props.disabled ? ' is-disabled' : ''}`}
      data-estado={dataEstado}
      role="group"
      aria-label={`Estado en ${props.env}`}
    >
      {OPCIONES.map((opt) => (
        <button
          key={opt.key}
          type="button"
          class={`estado-btn ${opt.key}`}
          aria-pressed={props.current === opt.key}
          aria-label={opt.ariaLabel}
          title={
            props.disabled
              ? 'Activa el modo edicion para cambiar el estado'
              : opt.ariaLabel
          }
          disabled={props.disabled}
          onClick={() => handle(opt.key)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
