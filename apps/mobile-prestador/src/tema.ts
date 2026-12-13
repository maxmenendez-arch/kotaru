/**
 * Sistema de diseño de la app: letra grande, alto contraste y objetivos táctiles de 48 px.
 * Mismos colores que @e24/ui (marca provisional, D-94): petróleo, marfil y un acento cálido.
 */
export const tema = {
  color: {
    fondo: '#FAF8F4',
    texto: '#14242A',
    suave: '#55615E',
    primario: '#0B5D5A',
    primarioOscuro: '#073E3C',
    primarioSuave: '#E3EFEC',
    sobrePrimario: '#FFFFFF',
    acento: '#B07A22',
    tinta: '#0F2B2C',
    sobreTinta: '#F4EFE6',
    sobreTintaSuave: '#B9C7C4',
    peligro: '#9B1C1C',
    aviso: '#8A4B00',
    borde: '#7E8885',
    bordeSuave: '#E5DFD4',
    tarjeta: '#FFFFFF',
    fondoSuave: '#F2EEE6',
    // Etiquetas de estado (D-107): los mismos pares que `paresDeContraste` de @e24/ui, comprobados
    // también en `presentacion.test.ts`.
    exitoFondo: '#E7F3EA',
    exitoTexto: '#23683A',
    atencionFondo: '#FBF1DD',
    atencionTexto: '#9C5C00',
    peligroFondo: '#FBEAE7',
    peligroTexto: '#B3261E',
    infoFondo: '#E6F0EE',
  },
  letra: { base: 18, titulo: 24, grande: 28 },
  espacio: (n: number) => n * 8,
  tactil: 48,
  radio: { pequeno: 10, medio: 14, grande: 20, pildora: 999 },
} as const;
