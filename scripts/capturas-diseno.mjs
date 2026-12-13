// Capturas para revisar el diseño contra el stack local con semillas (docs/DISENO.md).
// Uso: node scripts/capturas-diseno.mjs <carpeta> [web|pedir|seguimiento|tras|cuenta|bitacora|chat|panel|prestador|todo]
// Necesita: API en :3000, web (Vite) en :5173, panel (Vite) en :5174 y, para la app del prestador,
// su exportación web servida en :5175 con /api hacia :3000. Solo datos sintéticos; nada sale de la máquina.
/* global window, document */
import { createHmac } from 'node:crypto';
import { mkdirSync } from 'node:fs';

const playwright = await import('playwright').catch(() => import('/opt/npm-tools/node_modules/playwright/index.js'));
const chromium = playwright.chromium ?? playwright.default.chromium;

const salida = process.argv[2] ?? 'capturas';
const que = process.argv[3] ?? 'todo';
mkdirSync(salida, { recursive: true });
const WEB = process.env.E24_WEB ?? 'http://127.0.0.1:5173';
const PANEL = process.env.E24_PANEL ?? 'http://127.0.0.1:5174';
const PRESTADOR = process.env.E24_PRESTADOR ?? 'http://127.0.0.1:5175';
const DEMO = 'demo.enfermera24.com';

/** Código TOTP (RFC 6238) para el 2FA del panel, a partir del secreto que muestra al configurarlo. */
function totp(secreto, t = Date.now()) {
  const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of secreto.replace(/=+$/, '').toUpperCase()) bits += alfabeto.indexOf(c).toString(2).padStart(5, '0');
  const clave = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const paso = Buffer.alloc(8);
  paso.writeBigUInt64BE(BigInt(Math.floor(t / 30_000)));
  const h = createHmac('sha1', clave).update(paso).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

const navegador = await chromium.launch();
const foto = (p, nombre, completa = true) => p.screenshot({ path: `${salida}/${nombre}.png`, fullPage: completa });
const nombreArchivo = (s) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 24);

async function codigoDemo(p, destino, boton) {
  const respuesta = p.waitForResponse((r) => r.url().includes('/auth/codigo'));
  await boton.click();
  const cuerpo = await (await respuesta).json();
  if (!cuerpo.codigoDemo) throw new Error(`Sin código de demostración para ${destino} (¿demasiados códigos?)`);
  return cuerpo.codigoDemo;
}

if (que === 'web' || que === 'todo') {
  for (const [disp, vp] of [
    ['movil', { width: 390, height: 844 }],
    ['escritorio', { width: 1280, height: 860 }],
  ]) {
    const p = await (await navegador.newContext({ viewport: vp, deviceScaleFactor: 1, locale: 'es-ES' })).newPage();
    await p.goto(`${WEB}/`);
    await p.waitForTimeout(800);
    await foto(p, `web-${disp}-1-sitio`);
    await p.goto(`${WEB}/app`);
    await p.waitForSelector('input');
    await foto(p, `web-${disp}-2-entrar`);
    await p.fill('input[autocomplete="username"]', `cliente@${DEMO}`);
    const codigo = await codigoDemo(p, 'cliente', p.locator('button[type="submit"]'));
    await p.fill('input[autocomplete="one-time-code"]', codigo);
    await p.click('button[type="submit"]');
    await p.waitForTimeout(1500);
    await foto(p, `web-${disp}-3-inicio`);
    const pedir = p.getByRole('button', { name: /^(Pedir un cuidado|Request care)$/ }).first();
    if (await pedir.count()) {
      await pedir.click();
      await p.waitForTimeout(800);
      await foto(p, `web-${disp}-4-pedir`);
      await p.goto(`${WEB}/app`);
      await p.waitForTimeout(1200);
    }
    const seguir = p.getByRole('button', { name: /seguimiento|tracking/i }).first();
    if (await seguir.count()) {
      await seguir.click();
      await p.waitForTimeout(1500);
      await foto(p, `web-${disp}-5-seguimiento`);
    }
    await p.context().close();
  }
}

// Los cinco pasos de Pedir (F1-48): una sola entrada; cambia el ancho y el idioma en la misma página.
if (que === 'pedir') {
  const p = await (
    await navegador.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'es-ES' })
  ).newPage();
  await p.goto(`${WEB}/app`);
  await p.waitForSelector('input');
  await p.fill('input[autocomplete="username"]', `cliente@${DEMO}`);
  const codigo = await codigoDemo(p, 'cliente', p.locator('button[type="submit"]'));
  await p.fill('input[autocomplete="one-time-code"]', codigo);
  await p.click('button[type="submit"]');
  await p.waitForTimeout(1500);
  const manana = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  for (const idioma of ['es', 'en']) {
    if (idioma === 'en') {
      await p.locator('.app-cabecera__idioma').click();
      await p.waitForTimeout(600);
    }
    for (const [disp, vp] of [
      ['movil', { width: 390, height: 844 }],
      ['escritorio', { width: 1280, height: 860 }],
    ]) {
      await p.setViewportSize(vp);
      const n = (paso) => `pedir-${idioma}-${disp}-${paso}`;
      await p
        .getByRole('button', { name: /^(Pedir un cuidado|Request care)$/ })
        .first()
        .click();
      await p.waitForTimeout(900);
      await foto(p, n('1-servicio'));
      await p.locator('.e24-decision__opcion').first().click();
      await p.waitForTimeout(600);
      if (await p.locator('.e24-decision__opcion').count()) {
        await foto(p, n('2-paciente'));
        await p.locator('.e24-decision__opcion').first().click();
        await p.waitForTimeout(600);
      }
      await p.fill('input[type="datetime-local"]', `${manana}T09:00`);
      await p.waitForTimeout(1500);
      await foto(p, n('3-cuando'));
      await p.locator('form button[type="submit"]').click();
      await p.waitForTimeout(600);
      await p.locator('.pedir-alternativa input').nth(1).check();
      await foto(p, n('4-donde-hospital'));
      await p.locator('.pedir-alternativa input').first().check();
      await p.fill('input[autocomplete="address-line1"]', 'Calle 23');
      await p.locator('.pedir-lugar select').selectOption({ index: 1 });
      await p.waitForTimeout(400);
      await foto(p, n('4-donde'));
      await p.locator('form button[type="submit"]').click();
      await p.waitForTimeout(1500);
      await foto(p, n('5-revisar'));
      await p.goto(`${WEB}/app`);
      await p.waitForTimeout(1500);
    }
  }
  await p.context().close();
}

// Seguimiento de la primera solicitud con seguimiento (F1-48), con el código de llegada a la vista.
if (que === 'seguimiento') {
  const p = await (
    await navegador.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'es-ES' })
  ).newPage();
  await p.goto(`${WEB}/app`);
  await p.waitForSelector('input');
  await p.fill('input[autocomplete="username"]', `cliente@${DEMO}`);
  const codigo = await codigoDemo(p, 'cliente', p.locator('button[type="submit"]'));
  await p.fill('input[autocomplete="one-time-code"]', codigo);
  await p.click('button[type="submit"]');
  await p.waitForTimeout(1500);
  for (const idioma of ['es', 'en']) {
    if (idioma === 'en') {
      await p.locator('.app-cabecera__idioma').click();
      await p.waitForTimeout(600);
    }
    for (const [disp, vp] of [
      ['movil', { width: 390, height: 844 }],
      ['escritorio', { width: 1280, height: 860 }],
    ]) {
      await p.setViewportSize(vp);
      const botones = p.getByRole('button', { name: /^(Ver seguimiento|Track)$/ });
      const total = await botones.count();
      for (let i = 0; i < Math.min(total, 2); i++) {
        await botones.nth(i).click();
        await p.waitForTimeout(1500);
        const ver = p.getByRole('button', { name: /código de llegada|arrival code/i }).first();
        if (await ver.count()) {
          await ver.click();
          await p.waitForTimeout(800);
        }
        await foto(p, `seguimiento-${idioma}-${disp}-${i + 1}`);
        await p.goto(`${WEB}/app`);
        await p.waitForTimeout(1500);
      }
    }
  }
  await p.context().close();
}

// Tras el turno (F1-48): el primer turno completado que se pueda calificar, con estrellas y chips
// marcados, el formulario de «Reportar un problema» y la bitácora; a 390 y 1280 px en es y en, y a
// 360 px con la letra al 200 % midiendo desbordes (scrollWidth mayor que el ancho).
if (que === 'tras') {
  const p = await (
    await navegador.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'es-ES' })
  ).newPage();
  await p.goto(`${WEB}/app`);
  await p.waitForSelector('input');
  await p.fill('input[autocomplete="username"]', `cliente@${DEMO}`);
  const codigo = await codigoDemo(p, 'cliente', p.locator('button[type="submit"]'));
  await p.fill('input[autocomplete="one-time-code"]', codigo);
  await p.click('button[type="submit"]');
  await p.waitForTimeout(1500);
  /** Abre seguimientos hasta dar con uno que tenga «Calificar a …»; devuelve si lo encontró. */
  const abrirCalificable = async () => {
    const botones = p.getByRole('button', { name: /^(Ver seguimiento|Track)$/ });
    const total = await botones.count();
    for (let i = 0; i < total; i++) {
      await p
        .getByRole('button', { name: /^(Ver seguimiento|Track)$/ })
        .nth(i)
        .click();
      await p.waitForTimeout(1200);
      if (await p.getByRole('button', { name: /^(Calificar a|Rate) / }).count()) return true;
      await p.goto(`${WEB}/app`);
      await p.waitForTimeout(1200);
    }
    return false;
  };
  const desborde = () => p.evaluate(() => ({ ancho: window.innerWidth, scroll: document.documentElement.scrollWidth }));
  for (const idioma of ['es', 'en']) {
    if (idioma === 'en') {
      await p.locator('.app-cabecera__idioma').click();
      await p.waitForTimeout(600);
    }
    for (const [disp, vp, letra] of [
      ['movil', { width: 390, height: 844 }, '100%'],
      ['escritorio', { width: 1280, height: 860 }, '100%'],
      ['360-200', { width: 360, height: 780 }, '200%'],
    ]) {
      await p.setViewportSize(vp);
      await p.goto(`${WEB}/app`);
      await p.waitForTimeout(1200);
      if (!(await abrirCalificable())) {
        console.log(`tras ${idioma} ${disp}: no hay turno que calificar`);
        continue;
      }
      await p.evaluate((l) => (document.documentElement.style.fontSize = l), letra);
      await p
        .getByRole('button', { name: /^(Calificar a|Rate) / })
        .first()
        .click();
      await p.waitForTimeout(500);
      await p.locator('.calificar-nota').nth(3).click();
      const chips = p.locator('.calificar-etiqueta');
      if ((await chips.count()) > 1) {
        await chips.nth(0).click();
        await chips.nth(2).click();
      }
      const reportar = p.getByRole('button', { name: /^(Reportar un problema|Report a problem)$/ });
      if (await reportar.count()) {
        await reportar.click();
        await p.waitForTimeout(300);
      }
      const bitacora = p.getByRole('button', { name: /bitácora de cuidados|care log/i }).first();
      if (await bitacora.count()) {
        await bitacora.click();
        await p.waitForTimeout(1000);
      }
      const m = await desborde();
      console.log(
        `tras ${idioma} ${disp}: ancho ${m.ancho}, scrollWidth ${m.scroll}${m.scroll > m.ancho ? ' DESBORDA' : ''}`,
      );
      await foto(p, `tras-${idioma}-${disp}`);
    }
  }
  await p.context().close();
}

/** Entra como cliente de demostración en una página nueva (para los modos `cuenta` y `bitacora`). */
async function entrarCliente() {
  const p = await (
    await navegador.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'es-ES' })
  ).newPage();
  await p.goto(`${WEB}/app`);
  await p.waitForSelector('input');
  await p.fill('input[autocomplete="username"]', `cliente@${DEMO}`);
  const codigo = await codigoDemo(p, 'cliente', p.locator('button[type="submit"]'));
  await p.fill('input[autocomplete="one-time-code"]', codigo);
  await p.click('button[type="submit"]');
  await p.waitForTimeout(1500);
  // La cabecera fija taparía parte de las capturas de un solo elemento.
  await p.addInitScript(() =>
    document.addEventListener('DOMContentLoaded', () => {
      const e = document.createElement('style');
      e.textContent = '.app-cabecera{position:static!important}';
      document.head.append(e);
    }),
  );
  return p;
}
const VISTAS = [
  ['movil', { width: 390, height: 844 }, '100%'],
  ['escritorio', { width: 1280, height: 860 }, '100%'],
  ['360-200', { width: 360, height: 780 }, '200%'],
];
const medirDesborde = (p) =>
  p.evaluate(() => ({ ancho: window.innerWidth, scroll: document.documentElement.scrollWidth }));

// Mi cuenta (con la baja abierta) y la invitación de familiares de la primera persona cuidada.
if (que === 'cuenta') {
  const p = await entrarCliente();
  for (const idioma of ['es', 'en']) {
    if (idioma === 'en') {
      await p.locator('.app-cabecera__idioma').click();
      await p.waitForTimeout(600);
    }
    for (const [disp, vp, letra] of VISTAS) {
      await p.setViewportSize(vp);
      await p.goto(`${WEB}/app`);
      await p.waitForTimeout(1200);
      await p.evaluate((l) => (document.documentElement.style.fontSize = l), letra);
      await p.waitForTimeout(200);
      const familia = p.locator('.app-paciente').first();
      if (await familia.count()) await familia.screenshot({ path: `${salida}/familia-${idioma}-${disp}.png` });
      await p.getByRole('button', { name: /^(Darme de baja|Delete my account)$/ }).click();
      await p.waitForTimeout(300);
      await p.locator('.app-opcion').nth(1).click();
      await p.waitForTimeout(200);
      const m = await medirDesborde(p);
      console.log(
        `cuenta ${idioma} ${disp}: ancho ${m.ancho}, scrollWidth ${m.scroll}${m.scroll > m.ancho ? ' DESBORDA' : ''}`,
      );
      await p.locator('.cuenta').screenshot({ path: `${salida}/cuenta-${idioma}-${disp}.png` });
    }
  }
  await p.context().close();
}

// Bitácora con entradas o chat con mensajes: abre seguimientos hasta dar con uno que los tenga.
const CON_CONTENIDO = {
  bitacora: {
    boton: /^(Ver la bitácora de cuidados|See the care log)$/,
    item: '.bitacora-entrada',
    bloque: '.bitacora',
  },
  chat: { boton: /^(Abrir el chat|Open the chat)$/, item: '.chat-mensaje', bloque: '.chat' },
};
if (que in CON_CONTENIDO) {
  const { boton, item, bloque } = CON_CONTENIDO[que];
  const p = await entrarCliente();
  const abrirConContenido = async () => {
    const total = await p.getByRole('button', { name: /^(Ver seguimiento|Track)$/ }).count();
    for (let i = 0; i < total; i++) {
      await p
        .getByRole('button', { name: /^(Ver seguimiento|Track)$/ })
        .nth(i)
        .click();
      await p.waitForTimeout(1200);
      const ver = p.getByRole('button', { name: boton }).first();
      if (await ver.count()) {
        await ver.click();
        await p.waitForTimeout(1000);
        if (await p.locator(item).count()) return true;
      }
      await p.goto(`${WEB}/app`);
      await p.waitForTimeout(1200);
    }
    return false;
  };
  for (const idioma of ['es', 'en']) {
    if (idioma === 'en') {
      await p.locator('.app-cabecera__idioma').click();
      await p.waitForTimeout(600);
    }
    for (const [disp, vp, letra] of VISTAS) {
      await p.setViewportSize(vp);
      await p.goto(`${WEB}/app`);
      await p.waitForTimeout(1200);
      if (!(await abrirConContenido())) {
        console.log(`${que} ${idioma} ${disp}: ninguna solicitud con contenido`);
        continue;
      }
      await p.evaluate((l) => (document.documentElement.style.fontSize = l), letra);
      await p.waitForTimeout(300);
      const m = await medirDesborde(p);
      console.log(
        `${que} ${idioma} ${disp}: ancho ${m.ancho}, scrollWidth ${m.scroll}${m.scroll > m.ancho ? ' DESBORDA' : ''}`,
      );
      await p
        .locator(bloque)
        .first()
        .screenshot({ path: `${salida}/${que}-${idioma}-${disp}.png` });
    }
  }
  await p.context().close();
}

if (que === 'panel' || que === 'todo') {
  const p = await (
    await navegador.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'es-ES' })
  ).newPage();
  await p.goto(`${PANEL}/`);
  await p.waitForSelector('input');
  await foto(p, 'panel-0-entrar');
  await p.fill('input[autocomplete="username"]', `coordinacion@${DEMO}`);
  const codigo = await codigoDemo(p, 'coordinación', p.locator('button[type="submit"]'));
  await p.fill('input[autocomplete="one-time-code"]', codigo);
  await p.click('button[type="submit"]');
  await p.waitForTimeout(1200);
  const secreto = await p
    .locator('code.clave')
    .textContent({ timeout: 2000 })
    .catch(() => null);
  if (!secreto)
    throw new Error('El usuario ya tiene 2FA: borra su fila de usuario_totp en la base local (docs/DISENO.md)');
  await p.fill('input[autocomplete="one-time-code"]', totp(secreto.trim()));
  await p.click('button[type="submit"]');
  await p.waitForTimeout(800);
  await p.getByRole('button').first().click();
  await p.waitForTimeout(1500);
  const pestanas = p.locator('.pestanas button');
  const nombres = await pestanas.allTextContents();
  for (const [i, nombre] of nombres.entries()) {
    await pestanas.filter({ hasText: nombre }).first().click();
    await p.waitForTimeout(1200);
    await foto(p, `panel-${String(i + 1).padStart(2, '0')}-${nombreArchivo(nombre)}`);
  }
  await p.context().close();
}

if (que === 'prestador' || que === 'todo') {
  const p = await (
    await navegador.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'es-ES' })
  ).newPage();
  await p.goto(`${PRESTADOR}/`);
  await p.waitForTimeout(1500);
  await foto(p, 'prestador-0-entrar', false);
  await p.locator('input').first().fill(`prestador@${DEMO}`);
  const codigo = await codigoDemo(p, 'prestador', p.getByRole('button', { name: /código|code/i }).first());
  await p.locator('input').nth(1).fill(codigo);
  await p.getByRole('button', { name: /^(Entrar|Sign in)$/ }).click();
  await p.waitForTimeout(2500);
  const pestanas = p.getByRole('tab');
  const nombres = await pestanas.allTextContents();
  for (const [i, nombre] of nombres.entries()) {
    await pestanas.filter({ hasText: nombre }).first().click();
    await p.waitForTimeout(1500);
    await foto(p, `prestador-${i + 1}-${nombreArchivo(nombre)}`);
  }
  await p.context().close();
}

await navegador.close();
console.log(`capturas en ${salida}`);
