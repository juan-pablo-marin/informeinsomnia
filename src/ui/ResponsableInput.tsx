import { useEffect, useState } from 'preact/hooks';

export interface ResponsableInputProps {
  endpointId: string;
  value: string;
  disabled?: boolean;
  onCommit: (endpointId: string, nombre: string) => void;
}

const MAX_LEN = 100;

/**
 * Input inline para asignar un responsable al endpoint. Confirma el
 * valor en `blur` o cuando el usuario presiona Enter, evitando una
 * tormenta de requests al backend en cada tecla.
 */
export function ResponsableInput(props: ResponsableInputProps) {
  const [valor, setValor] = useState(props.value);

  // Si llega un valor distinto desde el padre (ej. sync inicial con el
  // backend), reflejarlo cuando el campo no está siendo editado.
  useEffect(() => {
    setValor(props.value);
  }, [props.value, props.endpointId]);

  function commit(siguiente: string) {
    const limpio = siguiente.trim();
    if (limpio === props.value.trim()) return;
    props.onCommit(props.endpointId, limpio);
  }

  return (
    <input
      class="responsable-input"
      type="text"
      maxLength={MAX_LEN}
      placeholder={props.disabled ? '—' : 'Asignar...'}
      value={valor}
      readOnly={props.disabled}
      title={
        props.disabled
          ? 'Activa el modo edicion para asignar un responsable'
          : 'Asignar responsable'
      }
      onInput={(e) => setValor((e.currentTarget as HTMLInputElement).value)}
      onBlur={(e) => {
        if (props.disabled) return;
        commit((e.currentTarget as HTMLInputElement).value);
      }}
      onKeyDown={(e) => {
        if (props.disabled) {
          if (e.key === 'Enter' || e.key === 'Escape') {
            (e.currentTarget as HTMLInputElement).blur();
          }
          return;
        }
        if (e.key === 'Enter') {
          (e.currentTarget as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          setValor(props.value);
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
      aria-label="Responsable del endpoint"
    />
  );
}
