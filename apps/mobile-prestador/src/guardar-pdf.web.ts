/** Simulador web: descarga el PDF con un enlace temporal, como el panel (D-70). */
export async function guardarPdf(datos: ArrayBuffer, nombre: string): Promise<boolean> {
  const url = URL.createObjectURL(new Blob([datos], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}
