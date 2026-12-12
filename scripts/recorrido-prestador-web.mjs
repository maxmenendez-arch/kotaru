// Uso: (cd apps/mobile-prestador && CI=1 npx expo start --web --port 8099) y luego
//   node scripts/recorrido-prestador-web.mjs <carpeta para capturas>
// Recorrido de la app del prestador (F1-35) en el simulador web de Expo, a 360 px con letra al 100 % y al 200 %
// (React Native Web fija la letra en px, así que el 200 % se emula como el zoom del navegador: 180 px de ancho),
// con la API simulada y datos sintéticos: entrar con código (demo), ofertas con cuenta atrás que baja,
// rechazar envía el motivo, agenda agrupada por día, sin desbordes y sin errores en la consola.
// F1-36: sin red, el check-in, una nota de la bitácora y el check-out se guardan en el teléfono («pendientes de envío»), salir avisa,
// y al volver la red («Enviar ahora» a 100 %, el evento «online» a 200 %) llega cada uno una vez y en orden.
// F1-37: «Disponibilidad»: la semana tipo con sus horas, añadir una franja de noche, un solape que impide guardar,
// quitarlo, guardar la semana entera (PUT), un día suelto mal escrito que no se envía, uno bueno (POST) y quitar otro (DELETE).
/* global document */
// Playwright no es dependencia del repo: viene instalado en el entorno de las pasadas.
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const SAL = process.argv[2] ?? '.';
const URL_APP = process.env.URL_APP ?? 'http://localhost:8099';
const fallos = [];
const comprobar = (ok, que) => {
  if (!ok) fallos.push(que);
  console.log(`${ok ? 'ok ' : 'MAL'} ${que}`);
};

const navegador = await chromium.launch();
for (const zoom of [1, 2]) {
  const pag = await navegador.newPage({
    viewport: { width: 360 / zoom, height: 760 / zoom },
    deviceScaleFactor: zoom,
    locale: 'es-CU',
  });
  const errores = [];
  pag.on('console', (m) => m.type() === 'error' && errores.push(m.text()));
  pag.on('pageerror', (x) => errores.push(String(x)));
  const enviados = [];
  const claves = [];
  let sinRed = false;
  const ahora = Date.now();
  // Disponibilidad simulada (F1-37).
  let reglas = [{ dia: 1, desde: '08:00', hasta: '14:00' }];
  let excepciones = [
    {
      id: 'e1',
      tipo: 'bloqueo',
      inicio: new Date(ahora + 24 * 3600_000).toISOString(),
      fin: new Date(ahora + 48 * 3600_000).toISOString(),
      motivo: 'Consulta médica',
    },
  ];
  const disp = [];
  await pag.route('**/api/v1/**', async (ruta) => {
    const req = ruta.request();
    const camino = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
    const json = (estado, cuerpo) =>
      ruta.fulfill({
        status: estado,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
        body: JSON.stringify(cuerpo),
      });
    if (req.method() === 'OPTIONS')
      return ruta.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
          'access-control-allow-methods': '*',
        },
      });
    if (sinRed && req.method() !== 'GET') return ruta.abort('internetdisconnected');
    if (camino === '/prestadores/yo/disponibilidad') {
      if (req.method() === 'PUT') {
        disp.push(['PUT', req.postDataJSON()]);
        reglas = req.postDataJSON().reglas;
        return json(200, { ok: true });
      }
      return json(200, { reglas, excepciones, ventanas: [] });
    }
    if (camino === '/prestadores/yo/disponibilidad/excepciones' && req.method() === 'POST') {
      const cuerpo = req.postDataJSON();
      disp.push(['POST', cuerpo]);
      excepciones = [...excepciones, { id: `e${excepciones.length + 2}`, motivo: null, ...cuerpo }];
      return json(201, { id: 'nueva' });
    }
    const quitar = /^\/prestadores\/yo\/disponibilidad\/excepciones\/(.+)$/.exec(camino);
    if (quitar && req.method() === 'DELETE') {
      disp.push(['DELETE', quitar[1]]);
      excepciones = excepciones.filter((x) => x.id !== quitar[1]);
      return ruta.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
    }
    if (req.method() === 'POST') enviados.push([camino, req.postDataJSON?.() ?? null]);
    if (/^\/prestadores\/yo\/turnos\/t1\/check(in|out)$/.test(camino)) {
      claves.push(req.headers()['idempotency-key'] ?? null);
      return json(200, { ok: true });
    }
    if (camino === '/prestadores/yo/bitacora') {
      const { entradas } = req.postDataJSON();
      return json(200, { resultados: entradas.map((x) => ({ idLocal: x.idLocal, estado: 'creada' })) });
    }
    if (camino === '/auth/codigo')
      return json(202, { enviado: true, canal: 'email', expiraEnSegundos: 600, codigoDemo: '123456' });
    if (camino === '/auth/verificar')
      return json(200, { acceso: 'acceso-sintetico', renovacion: 'renovacion-sintetica' });
    if (camino === '/ofertas')
      return json(200, [
        {
          id: 'o1',
          solicitudId: 's1',
          venceEn: new Date(ahora + 9 * 60_000).toISOString(),
          inicio: '2026-12-12T13:00:00Z',
          fin: '2026-12-12T17:00:00Z',
          servicio: 'acompanamiento',
          modalidad: 'por_horas',
          municipio: 'Plaza de la Revolución',
          urgente: false,
          sexoPaciente: 'F',
          edadPaciente: 84,
        },
        {
          id: 'o2',
          solicitudId: 's2',
          venceEn: new Date(ahora + 90_000).toISOString(),
          inicio: '2026-12-11T20:00:00Z',
          fin: '2026-12-11T23:00:00Z',
          servicio: 'acompanamiento',
          modalidad: 'por_horas',
          municipio: 'Centro Habana',
          urgente: true,
          sexoPaciente: 'M',
          edadPaciente: 77,
        },
      ]);
    if (camino.startsWith('/ofertas/')) return json(200, { ok: true });
    if (camino === '/prestadores/yo/agenda')
      return json(200, [
        {
          id: 't1',
          inicio: new Date(ahora + 2 * 3600_000).toISOString(),
          fin: new Date(ahora + 6 * 3600_000).toISOString(),
          servicio: 'acompanamiento',
          servicioNombre: { 'es-CU': 'Acompañamiento de prueba', en: 'Test companionship' },
          estado: 'confirmado',
          municipio: 'Plaza de la Revolución',
          direccion: 'Calle Ficticia 123, Vedado',
        },
        {
          id: 't2',
          inicio: new Date(ahora + 50 * 3600_000).toISOString(),
          fin: new Date(ahora + 54 * 3600_000).toISOString(),
          servicio: 'acompanamiento',
          estado: 'asignado',
        },
      ]);
    return json(404, { error: 'no_encontrado' });
  });
  await pag.goto(URL_APP, { waitUntil: 'networkidle' });
  // Devuelve los elementos que se salen por la derecha (vacío = sin desbordes).
  const desborda = () =>
    pag.evaluate(() => {
      const ancho = document.documentElement.clientWidth;
      return [...document.querySelectorAll('body *')]
        .filter((x) => x.getBoundingClientRect().right > ancho + 1)
        .slice(0, 3)
        .map(
          (x) => `${x.tagName}:${(x.textContent ?? '').slice(0, 25)}:${Math.round(x.getBoundingClientRect().right)}`,
        );
    });

  await pag.getByLabel('Tu teléfono o email').fill('prestador@demo.enfermera24.com');
  await pag.getByRole('button', { name: 'Enviar código' }).click();
  await pag.getByText('123456').first().waitFor();
  await pag.getByLabel('Escribe el código').fill('123456');
  await pag.getByRole('button', { name: 'Entrar', exact: true }).click();
  await pag
    .getByText(/Vence en \d+:/)
    .first()
    .waitFor();
  const antes = await pag
    .getByText(/Vence en \d+:/)
    .first()
    .textContent();
  await pag.waitForTimeout(2100);
  const despues = await pag
    .getByText(/Vence en \d+:/)
    .first()
    .textContent();
  comprobar(antes !== despues, `zoom ${zoom}: la cuenta atrás baja (${antes} → ${despues})`);
  comprobar((await pag.getByText('Urgente').count()) === 1, `zoom ${zoom}: la urgente que vence antes va primero`);
  await pag.screenshot({ path: `${SAL}/prestador-ofertas-${zoom}.png`, fullPage: true });
  const dOfertas = await desborda();
  comprobar(dOfertas.length === 0, `zoom ${zoom}: ofertas sin desbordes ${dOfertas.join(' | ')}`);

  await pag.getByRole('button', { name: 'Rechazar' }).first().click();
  await pag.getByRole('button', { name: 'Me queda muy lejos' }).click();
  await pag.waitForTimeout(300);
  const rechazo = enviados.find(([c]) => c.endsWith('/rechazar'));
  comprobar(
    rechazo?.[0] === '/ofertas/o2/rechazar' && rechazo?.[1]?.motivo === 'distancia',
    `zoom ${zoom}: rechazar envía el motivo`,
  );

  await pag.getByRole('button', { name: 'Agenda' }).click();
  await pag.getByText('Calle Ficticia 123, Vedado').waitFor();
  comprobar((await pag.getByText('Hoy', { exact: true }).count()) === 1, `zoom ${zoom}: la agenda agrupa por día`);
  comprobar(
    (await pag.getByText('Acompañamiento de prueba', { exact: true }).count()) === 1,
    `zoom ${zoom}: la agenda muestra el nombre del servicio`,
  );
  await pag.screenshot({ path: `${SAL}/prestador-agenda-${zoom}.png`, fullPage: true });
  const dAgenda = await desborda();
  comprobar(dAgenda.length === 0, `zoom ${zoom}: agenda sin desbordes ${dAgenda.join(' | ')}`);

  // Sin red: check-in y check-out se guardan en el teléfono.
  sinRed = true;
  await pag.getByRole('button', { name: 'Hacer check-in' }).click();
  await pag.getByLabel('Código de 4 dígitos que te da el paciente o su familia').fill('4821');
  await pag.getByRole('button', { name: 'Registrar' }).click();
  await pag.getByText('1 registros pendientes de envío').waitFor();
  comprobar(
    (await pag.getByText(/Check-in · .* · Pendiente de envío/).count()) === 1,
    `zoom ${zoom}: sin red, el check-in queda «Pendiente de envío»`,
  );
  await pag.getByRole('button', { name: 'Añadir nota a la bitácora' }).click();
  comprobar(
    (await pag.getByText(/enfermera24 no da consejo médico ni prescribe/).count()) === 1,
    `zoom ${zoom}: la bitácora muestra el aviso también sin red`,
  );
  await pag.getByLabel('Nota de la bitácora (lo observado y lo hecho)').fill('Merendó bien y caminó por el pasillo.');
  await pag.getByRole('button', { name: 'Registrar' }).click();
  await pag.getByText('2 registros pendientes de envío').waitFor();
  await pag.getByRole('button', { name: 'Hacer check-out' }).click();
  await pag.getByLabel('Resumen del servicio').fill('Acompañamiento sin novedades; cenó y descansó.');
  await pag.getByRole('checkbox', { name: /Cobré el servicio en efectivo/ }).click();
  await pag.getByRole('button', { name: 'Registrar' }).click();
  await pag.getByText('3 registros pendientes de envío').waitFor();
  comprobar(
    (await pag.getByText('Guardado en el teléfono. Se enviará solo cuando haya conexión.').count()) === 1,
    `zoom ${zoom}: avisa de que se guardó en el teléfono`,
  );
  await pag.screenshot({ path: `${SAL}/prestador-sin-red-${zoom}.png`, fullPage: true });
  const dSinRed = await desborda();
  comprobar(dSinRed.length === 0, `zoom ${zoom}: sin red, sin desbordes ${dSinRed.join(' | ')}`);
  await pag.getByRole('button', { name: 'Salir' }).click();
  await pag.getByText(/Tienes 3 registros sin enviar/).waitFor();
  await pag.getByRole('button', { name: 'Seguir en la app' }).click();
  comprobar(
    (await pag.getByText('3 registros pendientes de envío').count()) === 1,
    `zoom ${zoom}: salir con pendientes avisa y no borra nada`,
  );
  comprobar(
    !enviados.some(([c]) => c.includes('/turnos/t1/') || c.endsWith('/bitacora')),
    `zoom ${zoom}: sin red no llega nada a la API`,
  );

  // Vuelve la red.
  sinRed = false;
  if (zoom === 1) await pag.getByRole('button', { name: 'Enviar ahora' }).click();
  else await pag.evaluate(() => globalThis.dispatchEvent(new Event('online')));
  await pag.getByText('Todo enviado').waitFor({ timeout: 10_000 });
  const turno = enviados.filter(([c]) => c.includes('/turnos/t1/') || c.endsWith('/bitacora'));
  const entrada = turno[1]?.[1]?.entradas?.[0];
  comprobar(
    turno.length === 3 &&
      turno[0][0].endsWith('/checkin') &&
      turno[0][1]?.codigo === '4821' &&
      typeof turno[0][1]?.registradoEn === 'string' &&
      turno[1][0] === '/prestadores/yo/bitacora' &&
      entrada?.tipo === 'nota' &&
      entrada?.turnoId === 't1' &&
      typeof entrada?.idLocal === 'string' &&
      typeof entrada?.registradoEn === 'string' &&
      turno[2][0].endsWith('/checkout') &&
      turno[2][1]?.cobradoEfectivo === true,
    `zoom ${zoom}: al volver la red llegan check-in, nota y check-out una vez, en orden y con la hora del teléfono`,
  );
  comprobar(
    claves.length === 2 && claves.every((c) => typeof c === 'string' && c.length >= 8) && claves[0] !== claves[1],
    `zoom ${zoom}: cada envío lleva su clave de idempotencia`,
  );
  comprobar((await pag.getByText(/ · Enviado$/).count()) === 3, `zoom ${zoom}: los tres registros dicen «Enviado»`);
  await pag.screenshot({ path: `${SAL}/prestador-enviado-${zoom}.png`, fullPage: true });

  // F1-37: «Disponibilidad».
  await pag.getByRole('button', { name: 'Disponibilidad' }).click();
  await pag.getByText('Mi disponibilidad').waitFor();
  await pag.getByText('Lunes, de 08:00 a 14:00').waitFor();
  comprobar((await pag.getByText('6 h por semana').count()) === 1, `zoom ${zoom}: la semana tipo con sus horas`);
  comprobar(
    (await pag
      .getByText(/^No puedo \(enfermedad, viaje…\): del \d{4}-\d{2}-\d{2} a las \d{2}:\d{2} al .* · Consulta médica$/)
      .count()) === 1,
    `zoom ${zoom}: el día suelto en hora de La Habana con su motivo`,
  );
  const guardarSemana = pag.getByRole('button', { name: 'Guardar la semana' });
  comprobar(await guardarSemana.isDisabled(), `zoom ${zoom}: sin cambios no se puede guardar`);
  await pag.getByRole('radio', { name: 'Viernes' }).click();
  await pag.getByLabel('Desde · Hora (HH:MM)').first().fill('20:00');
  await pag.getByLabel('Hasta · Hora (HH:MM)').first().fill('8:00');
  await pag.getByRole('button', { name: 'Añadir horario' }).click();
  await pag.getByText('Viernes, de 20:00 a 08:00 del día siguiente').waitFor();
  comprobar(
    (await pag.getByText('18 h por semana').count()) === 1 &&
      (await pag.getByText('Hay cambios sin guardar.').count()) === 1,
    `zoom ${zoom}: una franja de noche se añade («8:00» → 08:00), suma 12 h y avisa de que no está guardada`,
  );
  await pag.getByRole('radio', { name: 'Lunes' }).click();
  await pag.getByLabel('Desde · Hora (HH:MM)').first().fill('13:00');
  await pag.getByLabel('Hasta · Hora (HH:MM)').first().fill('15:00');
  await pag.getByRole('button', { name: 'Añadir horario' }).click();
  await pag.getByText('Dos horarios se pisan: únelos o cambia uno.').waitFor();
  comprobar(await guardarSemana.isDisabled(), `zoom ${zoom}: con un solape no se puede guardar`);
  await pag.getByRole('button', { name: 'Quitar: Lunes, de 13:00 a 15:00' }).click();
  comprobar(
    (await pag.getByText('Dos horarios se pisan: únelos o cambia uno.').count()) === 0,
    `zoom ${zoom}: quitar la franja que se pisa quita el aviso`,
  );
  await guardarSemana.click();
  await pag.getByText('Semana guardada.').waitFor();
  const put = disp.filter(([m]) => m === 'PUT');
  comprobar(
    put.length === 1 &&
      JSON.stringify(put[0][1]) ===
        JSON.stringify({
          reglas: [
            { dia: 1, desde: '08:00', hasta: '14:00' },
            { dia: 5, desde: '20:00', hasta: '08:00' },
          ],
        }),
    `zoom ${zoom}: guardar envía la semana entera ordenada, una vez`,
  );
  comprobar(
    (await pag.getByText('Hay cambios sin guardar.').count()) === 0,
    `zoom ${zoom}: tras guardar ya no hay cambios pendientes`,
  );
  await pag.screenshot({ path: `${SAL}/prestador-disponibilidad-${zoom}.png`, fullPage: true });

  const dia = (n) => new Date(ahora + n * 86_400_000).toISOString().slice(0, 10);
  await pag.getByRole('radio', { name: 'Puedo además' }).click();
  await pag.getByLabel('Desde · Fecha (AAAA-MM-DD)').fill(dia(5));
  await pag.getByLabel('Desde · Hora (HH:MM)').last().fill('18:00');
  await pag.getByLabel('Hasta · Fecha (AAAA-MM-DD)').fill(dia(5));
  await pag.getByLabel('Hasta · Hora (HH:MM)').last().fill('10:00');
  await pag.getByRole('button', { name: 'Añadir día suelto' }).click();
  await pag.getByText('El final tiene que ser después del inicio.').waitFor();
  comprobar(!disp.some(([m]) => m === 'POST'), `zoom ${zoom}: un día suelto al revés no se envía`);
  await pag.getByLabel('Hasta · Hora (HH:MM)').last().fill('22:00');
  await pag.getByLabel('Motivo (opcional)').fill('Cubro a una compañera');
  await pag.getByRole('button', { name: 'Añadir día suelto' }).click();
  await pag.getByText('Día suelto guardado.').waitFor();
  const post = disp.filter(([m]) => m === 'POST');
  comprobar(
    post.length === 1 &&
      post[0][1].tipo === 'extra' &&
      Date.parse(post[0][1].fin) - Date.parse(post[0][1].inicio) === 4 * 3600_000 &&
      post[0][1].motivo === 'Cubro a una compañera',
    `zoom ${zoom}: el día suelto bueno se envía una vez con inicio y fin en ISO y su motivo`,
  );
  await pag.getByText(/^Puedo además: del .* · Cubro a una compañera$/).waitFor();
  await pag.getByRole('button', { name: 'Quitar', exact: true }).first().click();
  await pag.getByText(/Consulta médica/).waitFor({ state: 'detached' });
  comprobar(
    JSON.stringify(disp.filter(([m]) => m === 'DELETE')) === JSON.stringify([['DELETE', 'e1']]),
    `zoom ${zoom}: quitar un día suelto lo borra en la API`,
  );
  await pag.screenshot({ path: `${SAL}/prestador-dias-sueltos-${zoom}.png`, fullPage: true });
  const dDisp = await desborda();
  comprobar(dDisp.length === 0, `zoom ${zoom}: disponibilidad sin desbordes ${dDisp.join(' | ')}`);
  // Los envíos cortados a propósito (sin red) dejan su traza de red; cualquier otro error cuenta.
  const inesperados = errores.filter((x) => !/ERR_INTERNET_DISCONNECTED/.test(x));
  comprobar(
    inesperados.length === 0,
    `zoom ${zoom}: sin errores en la consola${inesperados.length ? ': ' + inesperados.join(' | ') : ''}`,
  );
  await pag.close();
}
await navegador.close();
if (fallos.length) {
  console.error(`${fallos.length} comprobaciones fallaron`);
  process.exit(1);
}
