import { type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, useId } from 'react';
import { clases } from './clases';

interface Etiquetado {
  etiqueta: ReactNode;
  /** Texto de ayuda bajo la etiqueta (formato esperado, ejemplo). */
  ayuda?: ReactNode;
  /** Mensaje de error; si existe, el campo queda `aria-invalid` y el lector de pantalla lo lee. */
  error?: ReactNode;
  /** Texto visible junto a la etiqueta de un campo obligatorio, p. ej. «(obligatorio)». */
  marcaObligatorio?: string;
}

function useIds(id: string | undefined, ayuda: unknown, error: unknown) {
  const generado = useId();
  const base = id ?? `e24-${generado.replace(/:/g, '')}`;
  const describe = [ayuda ? `${base}-ayuda` : '', error ? `${base}-error` : ''].filter(Boolean).join(' ') || undefined;
  return { base, describe };
}

function Envoltura({
  base,
  etiqueta,
  ayuda,
  error,
  marca,
  children,
}: {
  base: string;
  etiqueta: ReactNode;
  ayuda?: ReactNode;
  error?: ReactNode;
  marca?: string;
  children: ReactNode;
}) {
  return (
    <div className={clases('e24-campo', error ? 'e24-campo--error' : false)}>
      <label className="e24-campo__etiqueta" htmlFor={base}>
        {etiqueta}
        {marca && <span className="e24-campo__obligatorio"> {marca}</span>}
      </label>
      {ayuda && (
        <p className="e24-campo__ayuda" id={`${base}-ayuda`}>
          {ayuda}
        </p>
      )}
      {children}
      {error && (
        <p className="e24-campo__error" id={`${base}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Campo de texto con etiqueta siempre visible (nunca solo «placeholder»), ayuda y error enlazados. */
export function Campo({
  etiqueta,
  ayuda,
  error,
  marcaObligatorio,
  id,
  className,
  ...resto
}: Etiquetado & InputHTMLAttributes<HTMLInputElement>) {
  const { base, describe } = useIds(id, ayuda, error);
  return (
    <Envoltura
      base={base}
      etiqueta={etiqueta}
      ayuda={ayuda}
      error={error}
      marca={resto.required ? marcaObligatorio : undefined}
    >
      <input
        {...resto}
        id={base}
        className={clases('e24-campo__control', className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describe}
      />
    </Envoltura>
  );
}

export interface OpcionSelector {
  valor: string;
  etiqueta: string;
}

/** Lista desplegable nativa (la más fiable con lectores de pantalla y teléfonos modestos). */
export function Selector({
  etiqueta,
  ayuda,
  error,
  marcaObligatorio,
  opciones,
  textoVacio,
  id,
  className,
  ...resto
}: Etiquetado &
  SelectHTMLAttributes<HTMLSelectElement> & { opciones: readonly OpcionSelector[]; textoVacio?: string }) {
  const { base, describe } = useIds(id, ayuda, error);
  return (
    <Envoltura
      base={base}
      etiqueta={etiqueta}
      ayuda={ayuda}
      error={error}
      marca={resto.required ? marcaObligatorio : undefined}
    >
      <select
        {...resto}
        id={base}
        className={clases('e24-campo__control', 'e24-campo__control--selector', className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describe}
      >
        {textoVacio !== undefined && <option value="">{textoVacio}</option>}
        {opciones.map((o) => (
          <option key={o.valor} value={o.valor}>
            {o.etiqueta}
          </option>
        ))}
      </select>
    </Envoltura>
  );
}
