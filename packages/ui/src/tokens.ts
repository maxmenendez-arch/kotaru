import { marca } from '@e24/config';

/**
 * Tokens del sistema de diseño. Los colores de marca salen de @e24/config; el resto se eligió
 * para cumplir WCAG 2.2 AA (comprobado por prueba en `contraste.test.ts`). Público mayor:
 * letra base de 18 px y objetivos táctiles de al menos 48 px.
 */
export const colores = {
  primario: marca.colores.primario,
  primarioOscuro: marca.colores.primarioOscuro,
  sobrePrimario: '#FFFFFF',
  acento: marca.colores.acento,
  fondo: marca.colores.fondo,
  fondoSuave: '#F4F7F7',
  superficie: '#FFFFFF',
  texto: marca.colores.texto,
  textoSecundario: '#4A5558',
  borde: '#6B7A7D',
  bordeSuave: '#D5DDDE',
  foco: '#084F4F',
  peligro: marca.colores.peligro,
  sobrePeligro: '#FFFFFF',
  infoFondo: '#E6F2F2',
  infoBorde: '#0B6E6E',
  exitoFondo: '#E7F4EA',
  exitoBorde: '#2E7D32',
  atencionFondo: '#FFF4E0',
  atencionBorde: '#A65C00',
  peligroFondo: '#FDECEA',
  peligroBorde: '#B3261E',
  deshabilitadoFondo: '#E3E8E9',
  deshabilitadoTexto: '#4A5558',
} as const;

export type Color = keyof typeof colores;

export const medidas = {
  letraBase: marca.tipografia.tamanoBase,
  letraPequena: '0.9rem',
  letraGrande: '1.2rem',
  titulo1: '2rem',
  titulo2: '1.5rem',
  interlineado: '1.5',
  objetivoTactil: '48px',
  objetivoTactilGrande: '56px',
  radio: '0.75rem',
  radioPequeno: '0.5rem',
  espacio1: '0.25rem',
  espacio2: '0.5rem',
  espacio3: '0.75rem',
  espacio4: '1rem',
  espacio5: '1.5rem',
  espacio6: '2rem',
  anchoLectura: '40rem',
  grosorFoco: '3px',
  grosorBorde: '2px',
} as const;

export const tipografia = { familia: marca.tipografia.familia } as const;

const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

/** Variables CSS `--e24-*` generadas desde los tokens: la hoja de estilos nunca repite valores. */
export function cssDeTokens(): string {
  const lineas = [
    ...Object.entries(colores).map(([k, v]) => `  --e24-${kebab(k)}: ${v};`),
    ...Object.entries(medidas).map(([k, v]) => `  --e24-${kebab(k)}: ${v};`),
    `  --e24-familia: ${tipografia.familia};`,
  ];
  return `:root {\n${lineas.join('\n')}\n}\n`;
}

/** Luminancia relativa (WCAG 2.x). */
export function luminancia(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`Color no válido: ${hex}`);
  const n = parseInt(m[1]!, 16);
  const canal = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * canal((n >> 16) & 255) + 0.7152 * canal((n >> 8) & 255) + 0.0722 * canal(n & 255);
}

/** Razón de contraste WCAG entre dos colores (1 a 21). */
export function contraste(a: string, b: string): number {
  const [l1, l2] = [luminancia(a), luminancia(b)].sort((x, y) => y - x) as [number, number];
  return (l1 + 0.05) / (l2 + 0.05);
}

/** Mínimos WCAG AA: 4,5 para texto normal; 3 para texto grande y para bordes y focos de controles. */
export const AA_TEXTO = 4.5;
export const AA_NO_TEXTO = 3;

/** Toda combinación que usa la hoja de estilos. Una prueba exige que cada una cumpla su mínimo. */
export const paresDeContraste: ReadonlyArray<{ uso: string; frente: Color; fondo: Color; minimo: number }> = [
  { uso: 'texto sobre fondo', frente: 'texto', fondo: 'fondo', minimo: AA_TEXTO },
  { uso: 'texto sobre fondo suave', frente: 'texto', fondo: 'fondoSuave', minimo: AA_TEXTO },
  { uso: 'texto de campos y opciones', frente: 'texto', fondo: 'superficie', minimo: AA_TEXTO },
  { uso: 'botón secundario (texto)', frente: 'primario', fondo: 'superficie', minimo: AA_TEXTO },
  { uso: 'texto secundario sobre fondo', frente: 'textoSecundario', fondo: 'fondo', minimo: AA_TEXTO },
  { uso: 'texto secundario sobre fondo suave', frente: 'textoSecundario', fondo: 'fondoSuave', minimo: AA_TEXTO },
  { uso: 'títulos y enlaces', frente: 'primario', fondo: 'fondo', minimo: AA_TEXTO },
  { uso: 'enlaces sobre fondo suave', frente: 'primario', fondo: 'fondoSuave', minimo: AA_TEXTO },
  { uso: 'botón primario', frente: 'sobrePrimario', fondo: 'primario', minimo: AA_TEXTO },
  { uso: 'botón primario pulsado', frente: 'sobrePrimario', fondo: 'primarioOscuro', minimo: AA_TEXTO },
  { uso: 'botón de peligro', frente: 'sobrePeligro', fondo: 'peligro', minimo: AA_TEXTO },
  { uso: 'mensaje de error', frente: 'peligro', fondo: 'fondo', minimo: AA_TEXTO },
  { uso: 'botón deshabilitado', frente: 'deshabilitadoTexto', fondo: 'deshabilitadoFondo', minimo: AA_TEXTO },
  { uso: 'aviso informativo', frente: 'texto', fondo: 'infoFondo', minimo: AA_TEXTO },
  { uso: 'aviso de éxito', frente: 'texto', fondo: 'exitoFondo', minimo: AA_TEXTO },
  { uso: 'aviso de atención', frente: 'texto', fondo: 'atencionFondo', minimo: AA_TEXTO },
  { uso: 'aviso de peligro', frente: 'texto', fondo: 'peligroFondo', minimo: AA_TEXTO },
  { uso: 'borde de campos', frente: 'borde', fondo: 'fondo', minimo: AA_NO_TEXTO },
  { uso: 'foco sobre fondo', frente: 'foco', fondo: 'fondo', minimo: AA_NO_TEXTO },
  { uso: 'foco sobre fondo suave', frente: 'foco', fondo: 'fondoSuave', minimo: AA_NO_TEXTO },
  { uso: 'borde de aviso informativo', frente: 'infoBorde', fondo: 'infoFondo', minimo: AA_NO_TEXTO },
  { uso: 'borde de aviso de éxito', frente: 'exitoBorde', fondo: 'exitoFondo', minimo: AA_NO_TEXTO },
  { uso: 'borde de aviso de atención', frente: 'atencionBorde', fondo: 'atencionFondo', minimo: AA_NO_TEXTO },
  { uso: 'borde de aviso de peligro', frente: 'peligroBorde', fondo: 'peligroFondo', minimo: AA_NO_TEXTO },
  { uso: 'botón secundario (borde)', frente: 'primario', fondo: 'superficie', minimo: AA_NO_TEXTO },
];
