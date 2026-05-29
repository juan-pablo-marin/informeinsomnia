import { useEffect, useRef, useState } from 'preact/hooks';

export interface ModoEdicionProps {
  /** True cuando ya tenemos una clave validada en sesion. */
  edicionActiva: boolean;
  /** Verifica la clave contra el backend; resuelve true si es valida. */
  onActivar: (clave: string) => Promise<boolean>;
  /** Limpia la clave en memoria y vuelve a modo solo-lectura. */
  onDesactivar: () => void;
}

/**
 * Pildora en la barra superior. Sin clave: invita a desbloquear.
 * Con clave validada: muestra "Modo edicion" en verde y permite cerrar.
 */
export function ModoEdicion(props: ModoEdicionProps) {
  const [abierto, setAbierto] = useState(false);
  const [clave, setClave] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [verificando, setVerificando] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (abierto) {
      setError(null);
      setClave('');
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [abierto]);

  if (props.edicionActiva) {
    return (
      <span class="modo-edicion modo-edicion-activo" role="status">
        <span aria-hidden="true">🔓</span>
        <span>Modo edicion</span>
        <button
          type="button"
          class="ghost"
          onClick={props.onDesactivar}
          aria-label="Salir del modo edicion"
          title="Salir del modo edicion"
        >
          Cerrar
        </button>
      </span>
    );
  }

  async function handleSubmit(e: Event) {
    e.preventDefault();
    if (clave.length === 0) return;
    setVerificando(true);
    setError(null);
    try {
      const ok = await props.onActivar(clave);
      if (ok) {
        setAbierto(false);
        setClave('');
      } else {
        setError('Clave incorrecta');
      }
    } catch {
      setError('No se pudo verificar la clave');
    } finally {
      setVerificando(false);
    }
  }

  return (
    <span class="modo-edicion modo-edicion-bloqueado">
      <button
        type="button"
        class="modo-edicion-btn"
        onClick={() => setAbierto((prev) => !prev)}
        aria-expanded={abierto}
      >
        <span aria-hidden="true">🔒</span> Solo lectura
      </button>
      {abierto && (
        <form class="modo-edicion-popover" onSubmit={handleSubmit} role="dialog">
          <label class="modo-edicion-label">
            Clave de edicion
            <input
              ref={inputRef}
              type="password"
              autoComplete="current-password"
              value={clave}
              onInput={(e) =>
                setClave((e.currentTarget as HTMLInputElement).value)
              }
              maxLength={64}
              disabled={verificando}
            />
          </label>
          {error !== null && <div class="modo-edicion-error">{error}</div>}
          <div class="modo-edicion-actions">
            <button
              type="button"
              class="ghost"
              onClick={() => setAbierto(false)}
              disabled={verificando}
            >
              Cancelar
            </button>
            <button
              type="submit"
              class="primary"
              disabled={verificando || clave.length === 0}
            >
              {verificando ? 'Verificando...' : 'Activar'}
            </button>
          </div>
        </form>
      )}
    </span>
  );
}
