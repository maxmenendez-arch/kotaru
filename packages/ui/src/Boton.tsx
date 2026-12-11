import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react';
import { clases } from './clases';

export type VarianteBoton = 'primario' | 'secundario' | 'peligro' | 'texto';

interface Comunes {
  variante?: VarianteBoton;
  /** Ocupa todo el ancho: lo normal en el móvil para la acción principal. */
  ancho?: boolean;
  /** Botón aún más alto (56 px) para la acción principal de una pantalla. */
  grande?: boolean;
  children: ReactNode;
}

const clasesBoton = ({ variante = 'primario', ancho, grande }: Omit<Comunes, 'children'>, extra?: string) =>
  clases('e24-boton', `e24-boton--${variante}`, ancho && 'e24-boton--ancho', grande && 'e24-boton--grande', extra);

/** Botón accesible: 48 px de alto como mínimo, foco visible y `type="button"` por defecto. */
export function Boton({
  variante,
  ancho,
  grande,
  className,
  type = 'button',
  cargando,
  disabled,
  children,
  ...resto
}: Comunes & ButtonHTMLAttributes<HTMLButtonElement> & { cargando?: boolean }) {
  return (
    <button
      {...resto}
      type={type}
      disabled={disabled || cargando}
      aria-busy={cargando || undefined}
      className={clasesBoton({ variante, ancho, grande }, className)}
    >
      {children}
    </button>
  );
}

/** Enlace con aspecto de botón (para navegar; para acciones usa `Boton`). */
export function EnlaceBoton({
  variante,
  ancho,
  grande,
  className,
  children,
  ...resto
}: Comunes & AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a {...resto} className={clasesBoton({ variante, ancho, grande }, className)}>
      {children}
    </a>
  );
}
