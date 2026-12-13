import { marca } from '@e24/config';

/**
 * Tokens del sistema de diseño. Los colores de marca salen de @e24/config; el resto se eligió
 * para cumplir WCAG 2.2 AA (comprobado por prueba en `contraste.test.ts`). Público mayor:
 * letra base de 18 px y objetivos táctiles de al menos 48 px.
 */
export const colores = {
  primario: marca.colores.primario,
  primarioOscuro: marca.colores.primarioOscuro,
  /** Fondo de chips, avatares y opciones elegidas. */
  primarioSuave: '#E3EFEC',
  sobrePrimario: '#FFFFFF',
  acento: marca.colores.acento,
  fondo: marca.colores.fondo,
  fondoSuave: '#F2EEE6',
  superficie: '#FFFFFF',
  texto: marca.colores.texto,
  textoSecundario: '#55615E',
  borde: '#7E8885',
  bordeSuave: '#E5DFD4',
  foco: marca.colores.primario,
  /** Bloques oscuros (cabecera del sitio, barra del panel). */
  tinta: '#0F2B2C',
  sobreTinta: '#F4EFE6',
  sobreTintaSuave: '#B9C7C4',
  peligro: marca.colores.peligro,
  sobrePeligro: '#FFFFFF',
  infoFondo: '#E6F0EE',
  infoBorde: '#0B5D5A',
  exitoFondo: '#E7F3EA',
  exitoBorde: '#23683A',
  atencionFondo: '#FBF1DD',
  atencionBorde: '#9C5C00',
  peligroFondo: '#FBEAE7',
  peligroBorde: '#B3261E',
  deshabilitadoFondo: '#EAE6DE',
  deshabilitadoTexto: '#55615E',
} as const;

export type Color = keyof typeof colores;

export const medidas = {
  letraBase: marca.tipografia.tamanoBase,
  letraPequena: '0.875rem',
  letraGrande: '1.2rem',
  titulo1: '2.25rem',
  titulo2: '1.6rem',
  interlineado: '1.55',
  objetivoTactil: '48px',
  objetivoTactilGrande: '56px',
  radio: '0.875rem',
  radioPequeno: '0.625rem',
  radioGrande: '1.25rem',
  radioPildora: '999px',
  espacio1: '0.25rem',
  espacio2: '0.5rem',
  espacio3: '0.75rem',
  espacio4: '1rem',
  espacio5: '1.5rem',
  espacio6: '2rem',
  espacio7: '3rem',
  anchoLectura: '40rem',
  anchoPagina: '72rem',
  grosorFoco: '3px',
  grosorBorde: '2px',
  /** Sombras suaves y cálidas: la profundidad no depende del color del borde. */
  sombra1: '0 1px 2px rgba(20, 36, 42, 0.05), 0 1px 3px rgba(20, 36, 42, 0.06)',
  sombra2: '0 1px 2px rgba(20, 36, 42, 0.04), 0 10px 28px -14px rgba(20, 36, 42, 0.18)',
  sombra3: '0 2px 6px rgba(20, 36, 42, 0.06), 0 24px 48px -20px rgba(20, 36, 42, 0.28)',
  sombraPrimario: '0 1px 2px rgba(7, 62, 60, 0.25), 0 6px 16px -6px rgba(11, 93, 90, 0.45)',
  transicion: '160ms cubic-bezier(0.2, 0.7, 0.2, 1)',
} as const;

export const tipografia = {
  familia: marca.tipografia.familia,
  familiaTitulos: marca.tipografia.familiaTitulos,
} as const;

const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

/** Variables CSS `--e24-*` generadas desde los tokens: la hoja de estilos nunca repite valores. */
export function cssDeTokens(): string {
  const lineas = [
    ...Object.entries(colores).map(([k, v]) => `  --e24-${kebab(k)}: ${v};`),
    ...Object.entries(medidas).map(([k, v]) => `  --e24-${kebab(k)}: ${v};`),
    `  --e24-familia: ${tipografia.familia};`,
    `  --e24-familia-titulos: ${tipografia.familiaTitulos};`,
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
  {
    uso: 'barra de fila que espera una decisión (panel, finanzas)',
    frente: 'atencionBorde',
    fondo: 'superficie',
    minimo: AA_NO_TEXTO,
  },
  { uso: 'borde de aviso de peligro', frente: 'peligroBorde', fondo: 'peligroFondo', minimo: AA_NO_TEXTO },
  { uso: 'botón secundario (borde)', frente: 'primario', fondo: 'superficie', minimo: AA_NO_TEXTO },
  { uso: 'chips y avatares', frente: 'primarioOscuro', fondo: 'primarioSuave', minimo: AA_TEXTO },
  { uso: 'opción elegida', frente: 'texto', fondo: 'primarioSuave', minimo: AA_TEXTO },
  { uso: 'texto sobre bloque oscuro', frente: 'sobreTinta', fondo: 'tinta', minimo: AA_TEXTO },
  { uso: 'texto suave sobre bloque oscuro', frente: 'sobreTintaSuave', fondo: 'tinta', minimo: AA_TEXTO },
  { uso: 'texto secundario sobre superficie', frente: 'textoSecundario', fondo: 'superficie', minimo: AA_TEXTO },
  { uso: 'texto de aviso de éxito (estado)', frente: 'exitoBorde', fondo: 'exitoFondo', minimo: AA_TEXTO },
  { uso: 'texto de aviso de atención (estado)', frente: 'atencionBorde', fondo: 'atencionFondo', minimo: AA_TEXTO },
  { uso: 'texto de aviso de peligro (estado)', frente: 'peligroBorde', fondo: 'peligroFondo', minimo: AA_TEXTO },
  { uso: 'texto informativo (estado)', frente: 'primarioOscuro', fondo: 'infoFondo', minimo: AA_TEXTO },
  { uso: 'texto secundario en estado neutro', frente: 'textoSecundario', fondo: 'fondoSuave', minimo: AA_TEXTO },
  { uso: 'acento (gráficos) sobre superficie', frente: 'acento', fondo: 'superficie', minimo: AA_NO_TEXTO },
  { uso: 'foco sobre bloque oscuro', frente: 'sobreTinta', fondo: 'tinta', minimo: AA_NO_TEXTO },
  { uso: 'estrella sin marcar sobre superficie', frente: 'borde', fondo: 'superficie', minimo: AA_NO_TEXTO },
  { uso: 'botón «Reportar un problema»', frente: 'peligro', fondo: 'superficie', minimo: AA_TEXTO },
  { uso: 'texto de chip sobre superficie', frente: 'texto', fondo: 'superficie', minimo: AA_TEXTO },
  { uso: 'casilla del chip y borde del chip elegido', frente: 'primario', fondo: 'primarioSuave', minimo: AA_NO_TEXTO },
  { uso: 'botón «Darme de baja» (texto y borde)', frente: 'peligro', fondo: 'superficie', minimo: AA_TEXTO },
  { uso: 'borde izquierdo de la baja', frente: 'peligroBorde', fondo: 'superficie', minimo: AA_NO_TEXTO },
  { uso: 'texto del bloque de familia', frente: 'texto', fondo: 'fondoSuave', minimo: AA_TEXTO },
  { uso: 'icono de familia sobre superficie', frente: 'primario', fondo: 'superficie', minimo: AA_NO_TEXTO },
  { uso: 'icono de descarga', frente: 'primarioOscuro', fondo: 'primarioSuave', minimo: AA_NO_TEXTO },
  { uso: 'barra de indicador que cumple la meta', frente: 'exitoBorde', fondo: 'superficie', minimo: AA_NO_TEXTO },
];
