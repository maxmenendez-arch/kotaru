/** Sistema de diseño de la app: letra grande, alto contraste y objetivos táctiles de 48 px. */
export const tema = {
  color: {
    fondo: '#ffffff',
    texto: '#14213d',
    suave: '#4a5568',
    primario: '#0b6e4f',
    sobrePrimario: '#ffffff',
    peligro: '#9b1c1c',
    aviso: '#8a4b00',
    borde: '#9aa5b1',
    tarjeta: '#f4f7f6',
  },
  letra: { base: 18, titulo: 24, grande: 28 },
  espacio: (n: number) => n * 8,
  tactil: 48,
} as const;
