import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

/**
 * Guarda un PDF en la caché de la app y abre el menú de compartir del teléfono para abrirlo,
 * guardarlo en Descargas o mandarlo (D-70). Devuelve false si el teléfono no puede compartir:
 * el archivo queda en la caché, que el sistema limpia solo.
 */
export async function guardarPdf(datos: ArrayBuffer, nombre: string): Promise<boolean> {
  const archivo = new File(Paths.cache, nombre);
  if (archivo.exists) archivo.delete();
  archivo.create();
  await archivo.write(new Uint8Array(datos));
  if (!(await Sharing.isAvailableAsync())) return false;
  await Sharing.shareAsync(archivo.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
  return true;
}
