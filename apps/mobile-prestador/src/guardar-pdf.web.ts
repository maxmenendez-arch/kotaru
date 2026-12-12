/** Simulador web: descarga el archivo con un enlace temporal, como el panel (D-70). */
function descargar(datos: ArrayBuffer, nombre: string, tipo: string): boolean {
  const url = URL.createObjectURL(new Blob([datos], { type: tipo }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

export async function guardarPdf(datos: ArrayBuffer, nombre: string): Promise<boolean> {
  return descargar(datos, nombre, 'application/pdf');
}

/** La exportación de los datos propios (A-11, D-80). */
export async function guardarJson(datos: ArrayBuffer, nombre: string): Promise<boolean> {
  return descargar(datos, nombre, 'application/json');
}
