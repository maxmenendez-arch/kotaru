import type { ReactNode } from 'react';
import { clases } from './clases';

type Nivel = 2 | 3 | 4;

/** Tarjeta: un bloque con título opcional. El nivel de título lo decide la pantalla. */
export function Tarjeta({
  titulo,
  nivel = 2,
  children,
  className,
}: {
  titulo?: ReactNode;
  nivel?: Nivel;
  children: ReactNode;
  className?: string;
}) {
  const Titulo = `h${nivel}` as const;
  return (
    <section className={clases('e24-tarjeta', className)}>
      {titulo && <Titulo className="e24-tarjeta__titulo">{titulo}</Titulo>}
      {children}
    </section>
  );
}

export type TipoAviso = 'info' | 'exito' | 'atencion' | 'peligro';

/**
 * Aviso. Los de peligro usan `role="alert"` (se leen al aparecer); el resto `role="status"`.
 * El color nunca es la única señal: cada tipo lleva un título o texto que lo dice.
 */
export function Aviso({
  tipo = 'info',
  titulo,
  children,
}: {
  tipo?: TipoAviso;
  titulo?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={`e24-aviso e24-aviso--${tipo}`} role={tipo === 'peligro' ? 'alert' : 'status'}>
      {titulo && <p className="e24-aviso__titulo">{titulo}</p>}
      <div className="e24-aviso__cuerpo">{children}</div>
    </div>
  );
}

/**
 * Paso a paso: dónde está la persona en un proceso largo. `resumen` es el texto visible
 * («Paso 2 de 4»), traducido por quien lo usa.
 */
export function PasoAPaso({
  pasos,
  actual,
  etiqueta,
  resumen,
}: {
  pasos: readonly string[];
  /** Índice desde 0. */
  actual: number;
  /** Nombre del bloque para lectores de pantalla, p. ej. «Progreso de la solicitud». */
  etiqueta: string;
  resumen?: string;
}) {
  return (
    <nav className="e24-pasos" aria-label={etiqueta}>
      {resumen && <p className="e24-pasos__resumen">{resumen}</p>}
      <ol className="e24-pasos__lista">
        {pasos.map((p, i) => (
          <li
            key={p}
            className={clases(
              'e24-pasos__paso',
              i < actual && 'e24-pasos__paso--hecho',
              i === actual && 'e24-pasos__paso--actual',
            )}
            aria-current={i === actual ? 'step' : undefined}
          >
            {p}
          </li>
        ))}
      </ol>
    </nav>
  );
}
