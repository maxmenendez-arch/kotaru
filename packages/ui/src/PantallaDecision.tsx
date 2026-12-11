import type { ReactNode } from 'react';
import { Boton } from './Boton';

export interface OpcionDecision {
  valor: string;
  etiqueta: string;
  detalle?: string;
}

/**
 * Pantalla de una sola decisión: una pregunta, opciones grandes y, si hace falta, volver.
 * Pensada para familias con poca práctica digital y conexiones lentas: nada más en pantalla.
 */
export function PantallaDecision({
  pregunta,
  descripcion,
  opciones,
  alElegir,
  seleccionado,
  volver,
  pie,
}: {
  pregunta: ReactNode;
  descripcion?: ReactNode;
  opciones: readonly OpcionDecision[];
  alElegir: (valor: string) => void;
  seleccionado?: string;
  volver?: { etiqueta: string; alPulsar: () => void };
  pie?: ReactNode;
}) {
  return (
    <section className="e24-decision">
      <h1 className="e24-decision__pregunta">{pregunta}</h1>
      {descripcion && <p className="e24-decision__descripcion">{descripcion}</p>}
      <ul className="e24-decision__opciones">
        {opciones.map((o) => (
          <li key={o.valor}>
            <button
              type="button"
              className="e24-decision__opcion"
              aria-pressed={seleccionado === undefined ? undefined : seleccionado === o.valor}
              onClick={() => alElegir(o.valor)}
            >
              <span className="e24-decision__etiqueta">{o.etiqueta}</span>
              {o.detalle && <span className="e24-decision__detalle">{o.detalle}</span>}
            </button>
          </li>
        ))}
      </ul>
      {volver && (
        <Boton variante="texto" onClick={volver.alPulsar}>
          {volver.etiqueta}
        </Boton>
      )}
      {pie}
    </section>
  );
}
