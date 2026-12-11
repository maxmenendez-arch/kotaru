// Uso: (cd apps/admin && pnpm build && npx vite preview --port 4417) y luego
//   node scripts/recorrido-panel2.mjs <carpeta para capturas>
// Recorrido del panel 2 (F1-33) a 360 px, normal y con letra al 200 %, con la API simulada y datos sintéticos:
// la asignación manual sin motivo no envía nada; con motivo envía el cuerpo esperado; el cambio de estado de un
// prestador tampoco se envía sin motivo; el catálogo no deja activar sin base legal; sin desbordes.
/* global document */
// Playwright no es dependencia del repo: viene instalado en el entorno de las pasadas.
import { createRequire } from 'node:module';

// require (no import) para que encuentre la instalación global por NODE_PATH.
const { chromium } = createRequire(import.meta.url)('playwright');
const SAL = process.argv[2] ?? '.';
const S = '00000000-0000-4000-8000-000000000001';
const turno = {
  turnoId: '00000000-0000-4000-8000-0000000000aa',
  inicio: '2026-12-12T13:00:00.000Z',
  fin: '2026-12-12T21:00:00.000Z',
  prestadorId: null,
  manual: false,
  escaladoEn: '2026-12-11T12:00:00.000Z',
  motivoEscalado: 'sin_candidatos_tras_rechazos_y_vencimientos',
  evaluaciones: [
    {
      evaluadoEn: '2026-12-11T11:00:00.000Z',
      modo: 'horas',
      semilla: 1234567890,
      mediana: 8,
      orden: [
        {
          prestadorId: 'a',
          horasVentana: 0,
          indice: 8,
          nuevoConMediana: true,
          turnoConsumido: false,
          esFavorito: true,
          distanciaKm: 2.3,
        },
      ],
      descartes: [{ prestadorId: 'c', motivos: ['fuera_de_zona', 'deuda_efectivo', 'supera_maximo_semanal'] }],
    },
  ],
  ofertas: [
    {
      prestadorId: 'a',
      orden: 1,
      enviadaEn: '2026-12-11T11:00:00.000Z',
      venceEn: '2026-12-11T12:00:00.000Z',
      respuesta: 'rechazada',
      motivo: 'enfermedad',
    },
  ],
  nombres: { a: 'Ana María Sintética Pérez', c: 'Carla Sintética' },
};
const config = [
  { clave: 'moneda.tasa_cup', valor: { cupPorUsd: 365 }, version: 3, modificadoEn: '2026-12-10T10:00:00.000Z' },
  { clave: 'flag.registro_prestadores', valor: true, version: 1, modificadoEn: '2026-12-10T10:00:00.000Z' },
  {
    clave: 'comision',
    valor: { general: 0.2, fidelidad: 0.15, plan: 0.12, turnosParaFidelidad: 3 },
    version: 1,
    modificadoEn: '2026-12-10T10:00:00.000Z',
  },
];
const P = '00000000-0000-4000-8000-0000000000bb';
const expediente = {
  id: P,
  nombre: 'Beatriz Sintética Hernández de la Caridad',
  tipo: 'enfermeria',
  estado: 'solicitud',
  motivoEstado: null,
  municipios: ['plaza_de_la_revolucion', 'centro_habana'],
  servicios: ['curas_simples', 'toma_signos_vitales', 'acompanamiento_hospitalario'],
  certificaciones: ['titulo_enfermeria'],
  antecedentesVerificados: null,
  codigoConductaAceptado: true,
  entrevistaOk: null,
  pruebaOk: null,
  documentos: [
    {
      id: 'd1',
      tipo: 'carne_identidad',
      estado: 'pendiente',
      tipoMime: 'image/jpeg',
      tamano: 1,
      vencimiento: null,
      borrado: false,
      nota: null,
    },
    {
      id: 'd2',
      tipo: 'titulo_enfermeria',
      estado: 'aprobado',
      tipoMime: 'application/pdf',
      tamano: 1,
      vencimiento: '2030-01-01',
      borrado: false,
      nota: 'Legible',
    },
  ],
};
const catalogo = [
  {
    codigo: 'acompanamiento_hospitalario',
    activo: false,
    categoria: 'acompanamiento_cuidado',
    nombre: { 'es-CU': 'Acompañamiento en el hospital', en: 'Hospital companionship' },
    descripcion: { 'es-CU': 'x', en: 'x' },
    certificacionesAceptadas: [],
    modalidades: ['turno'],
    admiteUrgente: false,
    admiteEfectivo: true,
    baseLegal: null,
    autorizacionNumero: null,
    autorizacionVence: null,
  },
];
let asignado = false,
  cuerpoAsignar = null,
  cuerpoEstado = null;
const b = await chromium.launch();
let fallos = 0;
for (const escala of [1, 2]) {
  const ctx = await b.newContext({ viewport: { width: 360, height: 740 }, locale: 'es-ES' });
  const p = await ctx.newPage();
  await p.addInitScript(() => sessionStorage.setItem('e24.panel.renovacion', 'r'));
  await p.route('**/api/v1/**', async (r) => {
    const u = new URL(r.request().url());
    const m = r.request().method();
    const json = (d, s = 200) => r.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(d) });
    if (u.pathname.endsWith('/auth/renovar')) return json({ acceso: 'a', renovacion: 'r' });
    if (u.pathname.endsWith('/yo'))
      return json({ usuarioId: 'u', roles: ['coordinador', 'administrador', 'verificador'], mfa: true });
    if (u.pathname.endsWith(`/solicitudes/${S}/asignacion`))
      return json([{ ...turno, prestadorId: asignado ? 'a' : null, manual: asignado }]);
    if (u.pathname.includes('/turnos/') && m === 'POST') {
      cuerpoAsignar = JSON.parse(r.request().postData());
      asignado = true;
      return json({ estado: 'asignado' });
    }
    if (u.pathname.endsWith('/configuracion')) return json(config);
    if (u.pathname.endsWith('/verificacion/cola'))
      return json([
        {
          id: P,
          nombre: expediente.nombre,
          tipo: 'enfermeria',
          estado: 'solicitud',
          creadoEn: '2026-12-10T15:00:00.000Z',
          documentosPendientes: 1,
        },
      ]);
    if (u.pathname.endsWith('/verificacion/por-vencer'))
      return json({
        documentos: [],
        reverificacion: [{ id: P, nombre: expediente.nombre, reverificarAntes: '2026-12-31' }],
      });
    if (u.pathname.endsWith(`/prestadores/${P}/estado`) && m === 'POST') {
      cuerpoEstado = JSON.parse(r.request().postData());
      return json({ estado: cuerpoEstado.estado });
    }
    if (u.pathname.endsWith(`/prestadores/${P}`)) return json(expediente);
    if (u.pathname.endsWith('/catalogo/todos')) return json(catalogo);
    if (u.pathname.endsWith('/catalogo/por-vencer')) return json([]);
    return json({ error: 'no_simulado' }, 503);
  });
  await p.goto('http://localhost:4417/');
  if (escala === 2) await p.addStyleTag({ content: 'html{font-size:200%}' });
  await p.getByRole('button', { name: 'Asignación', exact: true }).click();
  await p.getByLabel('Identificador de la solicitud').fill(S);
  await p.getByRole('button', { name: 'Ver', exact: true }).click();
  await p.getByText('Ana María Sintética Pérez').first().waitFor();
  // Sin motivo: no se envía nada.
  await p.getByLabel('Quién atiende').selectOption('a');
  await p.getByRole('button', { name: 'Asignar' }).click();
  await p.getByText('Sin motivo no se puede asignar a mano.').waitFor();
  if (cuerpoAsignar) {
    console.log('FALLO: se envió sin motivo');
    fallos++;
  }
  const desborde = async (donde) => {
    const w = await p.evaluate(() => document.documentElement.scrollWidth);
    if (w > 360) {
      console.log(`FALLO desborde ${donde} al ${escala * 100}%: ${w}px`);
      fallos++;
    }
  };
  await desborde('asignación');
  await p.screenshot({ path: `${SAL}/asignacion-${escala}.png`, fullPage: true });
  await p.getByLabel(/Motivo de la asignación manual/).fill('Conoce a la paciente; aceptó por teléfono');
  await p.getByRole('button', { name: 'Asignar' }).click();
  await p.getByText('Turno asignado').waitFor();
  if (!cuerpoAsignar || cuerpoAsignar.motivo !== 'Conoce a la paciente; aceptó por teléfono') {
    console.log('FALLO cuerpo', cuerpoAsignar);
    fallos++;
  }
  await p.getByRole('button', { name: 'Configuración' }).click();
  await p.getByLabel('Tasa de cambio (CUP por 1 USD)').waitFor();
  await desborde('configuración');
  await p.screenshot({ path: `${SAL}/configuracion-${escala}.png`, fullPage: true });
  // Verificación: el cambio de estado sin motivo no se envía; con motivo, sí.
  await p.getByRole('button', { name: 'Verificación' }).click();
  await p.getByRole('button', { name: 'Abrir expediente' }).first().click();
  await p.getByText(`Expediente de ${expediente.nombre}`).waitFor();
  await p.getByLabel('Nuevo estado').selectOption('entrevista');
  await p.getByRole('button', { name: 'Cambiar estado' }).click();
  await p.getByText('Escribe el motivo (al menos 3 caracteres).').waitFor();
  if (cuerpoEstado) {
    console.log('FALLO: cambio de estado enviado sin motivo');
    fallos++;
  }
  await desborde('verificación');
  await p.screenshot({ path: `${SAL}/verificacion-${escala}.png`, fullPage: true });
  await p.getByLabel(/^Motivo \(obligatorio\)/).fill('Citada a entrevista el lunes');
  await p.getByRole('button', { name: 'Cambiar estado' }).click();
  await p.getByText('Estado cambiado').waitFor();
  if (cuerpoEstado?.estado !== 'entrevista' || cuerpoEstado?.motivo !== 'Citada a entrevista el lunes') {
    console.log('FALLO cuerpo del estado', cuerpoEstado);
    fallos++;
  }
  // Catálogo: sin base legal, «Activar» está desactivado y lo dice.
  await p.getByRole('button', { name: 'Catálogo' }).click();
  await p.getByText('No se puede activar sin base legal registrada.').waitFor();
  if (!(await p.getByRole('button', { name: 'Activar', exact: true }).isDisabled())) {
    console.log('FALLO: se puede activar sin base legal');
    fallos++;
  }
  await desborde('catálogo');
  await p.screenshot({ path: `${SAL}/catalogo-${escala}.png`, fullPage: true });
  asignado = false;
  cuerpoAsignar = null;
  cuerpoEstado = null;
  await ctx.close();
}
await b.close();
console.log(fallos ? `${fallos} fallos` : 'recorrido panel 2: sin fallos ni desbordes (100 % y 200 %)');
process.exit(fallos ? 1 : 0);
