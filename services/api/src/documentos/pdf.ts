/**
 * Generador mínimo de PDF (una o más páginas A4 de texto con Helvetica), sin dependencias: el
 * VPS es pequeño y los comprobantes solo necesitan texto. El texto va en WinAnsi (latín 1), que
 * cubre el español y el inglés; lo que no cabe se cambia por «?».
 */

export interface LineaPdf {
  texto: string;
  /** Tamaño de letra en puntos (por defecto 11). */
  tam?: number;
  negrita?: boolean;
  /** Espacio extra antes de la línea, en puntos. */
  antes?: number;
}

const ANCHO = 595;
const ALTO = 842;
const MARGEN = 56;

/** Escapa el texto para un literal de PDF y lo limita a latín 1. */
export function escaparTextoPdf(texto: string): string {
  let r = '';
  for (const ch of texto) {
    const cp = ch.codePointAt(0)!;
    const c = cp === 0x2022 ? '-' : cp === 0x2013 || cp === 0x2014 ? '-' : cp > 0xff || cp < 0x20 ? '?' : ch;
    r += c === '\\' || c === '(' || c === ')' ? `\\${c}` : c;
  }
  return r;
}

/** Reparte las líneas en páginas según el alto disponible. */
function paginar(lineas: LineaPdf[]): LineaPdf[][] {
  const paginas: LineaPdf[][] = [[]];
  let y = ALTO - MARGEN;
  for (const l of lineas) {
    const alto = (l.tam ?? 11) * 1.4 + (l.antes ?? 0);
    if (y - alto < MARGEN && paginas.at(-1)!.length) {
      paginas.push([]);
      y = ALTO - MARGEN;
    }
    paginas.at(-1)!.push(l);
    y -= alto;
  }
  return paginas;
}

function contenidoPagina(lineas: LineaPdf[]): string {
  let y = ALTO - MARGEN;
  const ops: string[] = [];
  for (const l of lineas) {
    const tam = l.tam ?? 11;
    y -= tam * 1.4 + (l.antes ?? 0);
    ops.push(
      `BT /${l.negrita ? 'F2' : 'F1'} ${tam} Tf ${MARGEN} ${y.toFixed(1)} Td (${escaparTextoPdf(l.texto)}) Tj ET`,
    );
  }
  return ops.join('\n');
}

/** Construye el PDF completo (cabecera, objetos, tabla xref con desplazamientos exactos y trailer). */
export function generarPdf(lineas: LineaPdf[], titulo = 'enfermera24'): Buffer {
  const paginas = paginar(lineas);
  // 1 catálogo, 2 páginas, 3 Helvetica, 4 Helvetica-Bold, 5 info; luego (página, contenido) por cada una.
  const objetos: string[] = [];
  const idsPagina = paginas.map((_, i) => 6 + i * 2);
  objetos[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objetos[2] = `<< /Type /Pages /Kids [${idsPagina.map((n) => `${n} 0 R`).join(' ')}] /Count ${paginas.length} >>`;
  objetos[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objetos[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objetos[5] = `<< /Title (${escaparTextoPdf(titulo)}) /Producer (enfermera24) >>`;
  paginas.forEach((p, i) => {
    const contenido = contenidoPagina(p);
    objetos[idsPagina[i]!] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ANCHO} ${ALTO}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${idsPagina[i]! + 1} 0 R >>`;
    objetos[idsPagina[i]! + 1] =
      `<< /Length ${Buffer.byteLength(contenido, 'latin1')} >>\nstream\n${contenido}\nendstream`;
  });

  let pdf = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const desplazamientos: number[] = [];
  for (let n = 1; n < objetos.length; n++) {
    desplazamientos[n] = Buffer.byteLength(pdf, 'latin1');
    pdf += `${n} 0 obj\n${objetos[n]}\nendobj\n`;
  }
  const inicioXref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objetos.length}\n0000000000 65535 f \n`;
  for (let n = 1; n < objetos.length; n++) pdf += `${String(desplazamientos[n]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objetos.length} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${inicioXref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
