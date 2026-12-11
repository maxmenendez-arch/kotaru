// Uso: (cd apps/web && pnpm build && npx vite preview --port 4173) y luego
//   node scripts/recorrido-app-movil.mjs <carpeta para capturas>
// Recorrido de la web app a 360 px, normal y con letra al 200 %, con la API simulada.
/* global document */
// Playwright no es dependencia del repo: viene instalado en el entorno de las pasadas.
import { createRequire } from 'node:module';

// require (no import) para que encuentre la instalación global por NODE_PATH.
const { chromium } = createRequire(import.meta.url)('playwright');
const SAL = process.argv[2];
(async () => {
  const navegador = await chromium.launch();
  const fallos = [];
  for (const letra of ['100%', '200%']) {
    const ctx = await navegador.newContext({
      viewport: { width: 360, height: 740 },
      locale: 'es-CU',
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => fallos.push(`${letra} error de página: ${e.message}`));
    const pacientes = [];
    await page.route('**/api/v1/**', async (route) => {
      const u = new URL(route.request().url());
      const m = route.request().method();
      const j = (s, b) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(b) });
      if (u.pathname.endsWith('/auth/codigo'))
        return j(202, { enviado: true, canal: 'email', expiraEnSegundos: 600, codigoDemo: '123456' });
      if (u.pathname.endsWith('/auth/verificar')) return j(200, { acceso: 'a', renovacion: 'r', nuevo: true });
      if (u.pathname.endsWith('/invitaciones')) return j(200, [{ id: 'i1', paciente: 'Rosa Pérez Díaz' }]);
      if (u.pathname.endsWith('/pacientes') && m === 'GET') return j(200, pacientes);
      if (u.pathname.endsWith('/pacientes') && m === 'POST') {
        const b = route.request().postDataJSON();
        pacientes.push({
          id: 'p' + pacientes.length,
          nombre: b.nombre,
          anioNacimiento: b.anioNacimiento ?? null,
          sexo: b.sexo,
        });
        return j(201, { id: 'p' });
      }
      if (u.pathname.includes('/familiares')) return j(201, { id: 'f', estado: 'invitado' });
      return j(404, { error: 'no' });
    });
    await page.goto('http://127.0.0.1:4173/app');
    await page.addStyleTag({ content: `html{font-size:${letra} !important}` });
    const revisar = async (paso) => {
      const ancho = await page.evaluate(() => document.documentElement.scrollWidth);
      if (ancho > 360) fallos.push(`${letra} ${paso}: desborda (${ancho} px)`);
      await page.screenshot({ path: `${SAL}/${letra.replace('%', '')}-${paso}.png`, fullPage: true });
    };
    await page.getByLabel(/teléfono o email/i).fill('ana@demo.enfermera24.com');
    await revisar('1-entrar');
    await page.getByRole('button', { name: 'Enviar código' }).click();
    await page.getByText('Código de demostración: 123456').waitFor();
    await page.getByLabel(/Escribe el código/).fill('123456');
    await revisar('2-codigo');
    await page.getByRole('button', { name: 'Entrar' }).click();

    await page.getByText('Rosa Pérez Díaz').waitFor();
    await page.getByRole('button', { name: 'Añadir una persona' }).click();
    await page.getByLabel(/Nombre y apellidos/).fill('Josefa Martínez Hernández');
    await page.getByLabel(/^Sexo/).selectOption('mujer');
    await page.getByLabel(/^Movilidad/).selectOption('con_ayuda');
    await revisar('3-formulario');
    await page.getByRole('button', { name: 'Guardar' }).click();
    await page.getByRole('heading', { name: 'Josefa Martínez Hernández' }).waitFor();
    await page.getByLabel(/Teléfono o email del familiar/).fill('+53 5 123 4567');
    await page.getByRole('button', { name: 'Invitar' }).click();
    await page.getByText('Invitación guardada').waitFor();
    await revisar('4-inicio');
    await ctx.close();
  }
  await navegador.close();
  console.log(fallos.length ? 'FALLOS:\n' + fallos.join('\n') : 'recorrido 360 px OK (100 % y 200 %)');
  process.exit(fallos.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
