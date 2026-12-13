import { marca } from '@e24/config';
import { clases } from './clases';

/**
 * Símbolo y nombre de la marca (provisional, D-94): una cruz de esquinas redondeadas dentro de un
 * cuadrado suave, con un punto de acento (las 24 horas). El nombre sale siempre de la configuración.
 */
export function Marca({
  claro = false,
  compacta = false,
  className,
}: {
  claro?: boolean;
  compacta?: boolean;
  className?: string;
}) {
  return (
    <span className={clases('e24-marca', claro && 'e24-marca--claro', className)}>
      <svg
        className="e24-marca__simbolo"
        viewBox="0 0 40 40"
        width="40"
        height="40"
        aria-hidden="true"
        focusable="false"
      >
        <rect width="40" height="40" rx="12" className="e24-marca__fondo" />
        <path
          d="M17 10.5h6a1.5 1.5 0 0 1 1.5 1.5v5h5a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-5v5a1.5 1.5 0 0 1-1.5 1.5h-6a1.5 1.5 0 0 1-1.5-1.5v-5h-5A1.5 1.5 0 0 1 9 24.5v-6A1.5 1.5 0 0 1 10.5 17h5v-5a1.5 1.5 0 0 1 1.5-1.5Z"
          className="e24-marca__cruz"
          transform="translate(0 -1.5)"
        />
        <circle cx="31" cy="9" r="3.5" className="e24-marca__punto" />
      </svg>
      {compacta ? (
        <span className="e24-solo-lector">{marca.nombre}</span>
      ) : (
        <span className="e24-marca__nombre">{marca.nombre}</span>
      )}
    </span>
  );
}
