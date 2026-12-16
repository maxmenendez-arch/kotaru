import { randomBytes } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { comprobarPresupuesto, type Pieza, primeraCarga } from '../../presupuesto';
import { Api, ErrorApi } from './api';
import {
  App,
  cuerpoPaciente,
  DOMINIO_DEMO,
  Entrar,
  type FichaPaciente,
  formDeFicha,
  FormularioPaciente,
  preferenciasIniciales,
} from './App';
import { t as traducir } from '@e24/textos';
import { MisSolicitudes, PagoVuelta, Pedir, textoPago } from './Pedir';
import { pedidoNuevo } from './pedido';
import { ARCHIVO_DATOS, cuerpoBaja, MiCuenta, MOTIVOS_BAJA, motivosBaja } from './MiCuenta';
import {
  ConfirmarSalida,
  type FichaPrestador,
  necesitaConfirmar,
  notaLegible,
  quienAtiende,
  Seguimiento,
  semanaContinuable,
  TarjetaTurno,
  turnoActivo,
} from './Seguimiento';
import {
  autorMensaje,
  ChatTurno,
  chatDisponible,
  horaMensaje,
  idLocalNuevo,
  ListaMensajes,
  type MensajeChat,
} from './ChatTurno';
import {
  BitacoraSolicitud,
  bitacoraDisponible,
  CAMPOS_BITACORA,
  type EntradaBitacora,
  filasEntrada,
  ListaBitacora,
  nombrePdf,
  rutaBitacora,
  TIPOS_BITACORA,
  valorLegible,
  VALORES_BITACORA,
} from './BitacoraSolicitud';
import {
  Calificar,
  ETIQUETAS_CLIENTE,
  plazoRespuestaHoras,
  Propina,
  puedeReportar,
  ReportarIncidencia,
  TIPOS_INCIDENCIA,
  vistaPropina,
} from './TrasElTurno';

/** Texto casi incompresible: gzip apenas lo reduce, así se puede pasar del presupuesto a propósito. */
const aleatorio = (kb: number) => randomBytes(kb * 1024).toString('base64');

describe('presupuesto de la primera carga (D-07)', () => {
  const html: Pieza = { tipo: 'asset', nombre: 'index.html', contenido: '<!doctype html>' };

  it('el build falla si se pasa de 300 KB comprimidos', () => {
    const grande: Pieza = { tipo: 'chunk', nombre: 'index.js', contenido: aleatorio(400), esEntrada: true };
    expect(() => comprobarPresupuesto([html, grande])).toThrow(/Presupuesto superado/);
  });

  it('cuenta lo que importa la entrada (y su CSS) pero no los fragmentos con import()', () => {
    const piezas: Pieza[] = [
      html,
      {
        tipo: 'chunk',
        nombre: 'index.js',
        contenido: 'x',
        esEntrada: true,
        importaciones: ['comun.js'],
        cssImportado: ['index.css'],
      },
      { tipo: 'chunk', nombre: 'comun.js', contenido: 'y' },
      { tipo: 'asset', nombre: 'index.css', contenido: 'z' },
      { tipo: 'chunk', nombre: 'app.js', contenido: aleatorio(400) },
    ];
    expect(primeraCarga(piezas).map((p) => p.nombre)).toEqual(['index.html', 'index.js', 'comun.js', 'index.css']);
    expect(comprobarPresupuesto(piezas)).toBeLessThan(1);
  });
});

/** fetch falso que responde por ruta y anota las llamadas. */
function fetchFalso(rutas: Record<string, (n: number, cuerpo: unknown) => [number, unknown]>) {
  const llamadas: { ruta: string; auth: string | null }[] = [];
  const cuenta: Record<string, number> = {};
  const f = (async (url: string, init?: RequestInit) => {
    const ruta = `${init?.method ?? 'GET'} ${url}`;
    cuenta[ruta] = (cuenta[ruta] ?? 0) + 1;
    llamadas.push({ ruta, auth: (init?.headers as Record<string, string>)?.authorization ?? null });
    const r = rutas[ruta];
    if (!r) return new Response('{}', { status: 404 });
    const [estado, json] = r(cuenta[ruta]!, init?.body ? JSON.parse(String(init.body)) : undefined);
    return new Response(estado === 204 ? null : JSON.stringify(json), { status: estado });
  }) as unknown as typeof fetch;
  return { f, llamadas };
}

describe('cliente de la API', () => {
  it('renueva el acceso una vez cuando vence y repite la petición', async () => {
    const { f, llamadas } = fetchFalso({
      'GET /api/v1/pacientes': (n) => (n === 1 ? [401, { error: 'no_autenticado' }] : [200, []]),
      'POST /api/v1/auth/renovar': () => [200, { acceso: 'acc-2', renovacion: 'ren-2' }],
    });
    const api = new Api('/api/v1', f);
    api.abrir({ acceso: 'acc-1', renovacion: 'ren-1' });
    expect(await api.pedir('GET', '/pacientes')).toEqual([]);
    expect(llamadas.map((l) => `${l.ruta} ${l.auth ?? ''}`.trim())).toEqual([
      'GET /api/v1/pacientes Bearer acc-1',
      'POST /api/v1/auth/renovar',
      'GET /api/v1/pacientes Bearer acc-2',
    ]);
  });

  it('si la renovación se rechaza, cierra la sesión', async () => {
    const { f } = fetchFalso({
      'GET /api/v1/pacientes': () => [401, { error: 'no_autenticado' }],
      'POST /api/v1/auth/renovar': () => [401, { error: 'renovacion_invalida' }],
    });
    const api = new Api('/api/v1', f);
    api.abrir({ acceso: 'a', renovacion: 'r' });
    await expect(api.pedir('GET', '/pacientes')).rejects.toBeInstanceOf(ErrorApi);
    expect(api.conSesion).toBe(false);
  });

  it('descarga un archivo con la sesión (renovándola si venció) y traduce los errores de la API', async () => {
    const { f, llamadas } = fetchFalso({
      'GET /api/v1/pacientes/p1/bitacora/pdf': (n) => (n === 1 ? [401, { error: 'no_autenticado' }] : [200, 'PDF']),
      'GET /api/v1/pacientes/p2/bitacora/pdf': () => [403, { error: 'rol_insuficiente' }],
      'POST /api/v1/auth/renovar': () => [200, { acceso: 'acc-2', renovacion: 'ren-2' }],
    });
    const api = new Api('/api/v1', f);
    api.abrir({ acceso: 'acc-1', renovacion: 'ren-1' });
    const blob = await api.descargar('/pacientes/p1/bitacora/pdf');
    expect(await blob.text()).toBe('"PDF"');
    expect(llamadas.map((l) => `${l.ruta} ${l.auth ?? ''}`.trim())).toEqual([
      'GET /api/v1/pacientes/p1/bitacora/pdf Bearer acc-1',
      'POST /api/v1/auth/renovar',
      'GET /api/v1/pacientes/p1/bitacora/pdf Bearer acc-2',
    ]);
    await expect(api.descargar('/pacientes/p2/bitacora/pdf')).rejects.toMatchObject({
      estado: 403,
      codigo: 'rol_insuficiente',
    });
    await expect(new Api('/api/v1', f).descargar('/x')).rejects.toMatchObject({ codigo: 'no_autenticado' });
  });

  it('sin red da un error propio (no una excepción del navegador)', async () => {
    const api = new Api('/api/v1', (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch);
    await expect(api.publica('POST', '/auth/codigo', {})).rejects.toMatchObject({ codigo: 'sin_conexion' });
  });
});

describe('pantallas de la web app', () => {
  const sinRed = new Api('/api/v1', (async () => new Response('{}')) as unknown as typeof fetch);

  it('sin sesión pide teléfono o email y explica el modo demostración', () => {
    const html = renderToStaticMarkup(<App api={sinRed} />);
    // El idioma inicial sale del navegador (aquí, el de Node).
    expect(html).toContain(traducir(preferenciasIniciales().idioma, 'acceso.tuTelefonoOEmail'));
    expect(html).toContain(DOMINIO_DEMO);
    expect(html.toLowerCase()).toContain('autocomplete="username"');
    // Etiqueta siempre visible y ligada al campo.
    expect(html).toMatch(/<label[^>]*for="[^"]+"/);
  });

  it('en inglés, todo el texto cambia de idioma', () => {
    const t = (c: Parameters<typeof traducir>[1], v?: Record<string, string | number>) => traducir('en', c, v);
    const html = renderToStaticMarkup(<Entrar api={sinRed} t={t} idioma="en" entrar={() => undefined} />);
    expect(html).toContain('Your phone or email');
    expect(html).not.toContain('Tu teléfono');
  });

  it('el formulario de la persona cuidada marca lo obligatorio y avisa del cifrado', () => {
    const t = (c: Parameters<typeof traducir>[1], v?: Record<string, string | number>) => traducir('es-CU', c, v);
    const html = renderToStaticMarkup(
      <FormularioPaciente api={sinRed} t={t} idioma="es-CU" cerrar={() => undefined} />,
    );
    expect(html.match(/\(obligatorio\)/g)).toHaveLength(3);
    expect(html).toContain(traducir('es-CU', 'cliente.saludCifrada'));
    expect(html).toContain('Está encamada');
    // D-116: condiciones médicas para marcar, otras y la medicación que toma.
    expect(html).toContain('Condiciones médicas');
    expect(html).toContain('Hipertensión (presión alta)');
    expect(html).toContain('Demencia o Alzheimer');
    expect(html).toContain('Otras condiciones');
    expect(html).toContain('Medicación que toma');
    expect(html.match(/type="checkbox"/g)).toHaveLength(18);
  });

  it('editar una persona: carga sus datos, marca sus condiciones y no pierde lo que el formulario no enseña (D-116)', () => {
    const t = (c: Parameters<typeof traducir>[1], v?: Record<string, string | number>) => traducir('es-CU', c, v);
    const ficha: FichaPaciente = {
      nombre: 'Caridad Pérez',
      anioNacimiento: 1941,
      sexo: 'mujer',
      salud: {
        movilidad: 'encamado',
        pesoAproximadoKg: 58,
        estadoGeneral: 'Estable',
        condiciones: ['diabetes', 'hipertension', 'inventada'],
        medicacion: 'Metformina 850 mg en el almuerzo',
      },
      contactoEmergencia: { nombre: 'Lázaro', telefono: '+5351234567' },
    };
    const f = formDeFicha(ficha);
    expect(f).toMatchObject({ anio: '1941', movilidad: 'encamado', condiciones: ['diabetes', 'hipertension'] });
    const html = renderToStaticMarkup(
      <FormularioPaciente api={sinRed} t={t} idioma="es-CU" cerrar={() => undefined} pacienteId="p1" inicial={ficha} />,
    );
    expect(html).toContain('Editar los datos de Caridad Pérez');
    expect(html.match(/checked=""/g)).toHaveLength(2);
    expect(html).toContain('Metformina 850 mg en el almuerzo');

    const cuerpo = cuerpoPaciente(
      { ...f, condiciones: ['hipertension', 'diabetes', 'demencia'], alergias: ' ' },
      ficha,
    );
    expect(cuerpo).toEqual({
      nombre: 'Caridad Pérez',
      anioNacimiento: 1941,
      sexo: 'mujer',
      salud: {
        pesoAproximadoKg: 58,
        estadoGeneral: 'Estable',
        movilidad: 'encamado',
        // En el orden de la lista, sin repetidas ni inventadas.
        condiciones: ['hipertension', 'diabetes', 'demencia'],
        medicacion: 'Metformina 850 mg en el almuerzo',
      },
      contactoEmergencia: { nombre: 'Lázaro', telefono: '+5351234567' },
    });
    // Al crear no hay nada que conservar.
    expect(cuerpoPaciente({ ...f, condiciones: [] })).not.toHaveProperty('contactoEmergencia');
    expect(cuerpoPaciente({ ...f, condiciones: [] }).salud).not.toHaveProperty('condiciones');
  });
});

describe('pedir y pagar (F1-30)', () => {
  const sinRed = new Api('/api/v1', (async () => new Response('{}')) as unknown as typeof fetch);
  const t = (c: Parameters<typeof traducir>[1], v?: Record<string, string | number>) => traducir('es-CU', c, v);
  const comun = {
    api: sinRed,
    t,
    idioma: 'es-CU' as const,
    pacientes: [{ id: 'p1', nombre: 'Caridad' }],
    error: () => 'error',
    cerrar: () => undefined,
    anadirPaciente: () => undefined,
  };
  const pedido = () => {
    const p = pedidoNuevo('p1', Date.parse('2026-12-11T12:00:00Z'));
    p.servicio = 'cuidados_basicos_enfermeria';
    p.modalidad = 'turno_12';
    p.lugar = { ...p.lugar, calle: 'Calle 23', municipio: 'Plaza de la Revolución' };
    return p;
  };

  it('cinco pasos a la vista, con el actual marcado', () => {
    const html = renderToStaticMarkup(<Pedir {...comun} />);
    expect(html).toContain('Paso 1 de 5');
    for (const paso of ['Qué', 'Para quién', 'Cuándo', 'Dónde', 'Revisar y pagar']) expect(html).toContain(paso);
    expect(html).toContain('aria-current="step"');
    expect(html).toContain('¿Qué necesita?');
  });

  it('para quién: las personas cuidadas y «otra persona»', () => {
    const html = renderToStaticMarkup(<Pedir {...comun} pasoInicial={1} pedidoInicial={pedido()} />);
    expect(html).toContain('¿Para quién es?');
    expect(html).toContain('Caridad');
    expect(html).toContain('Otra persona');
  });

  it('cuándo: hora de Cuba; horas al día y la nota de dos semanas solo en planes (D-112)', () => {
    const html = renderToStaticMarkup(<Pedir {...comun} pasoInicial={2} pedidoInicial={pedido()} />);
    expect(html).toContain('hora de Cuba');
    expect(html).toContain('type="datetime-local"');
    expect(html).not.toContain('Horas de cuidado cada día');
    expect(html).not.toContain('Duración de la visita');
    const semana = renderToStaticMarkup(
      <Pedir {...comun} pasoInicial={2} pedidoInicial={{ ...pedido(), modalidad: 'plan_7' }} />,
    );
    expect(semana).toContain('Horas de cuidado cada día');
    expect(semana).toContain('¿Necesitas dos semanas?');
  });

  it('dónde: casa u hospital, municipio de La Habana obligatorio', () => {
    const html = renderToStaticMarkup(<Pedir {...comun} pasoInicial={3} pedidoInicial={pedido()} />);
    expect(html).toContain('En la casa');
    expect(html).toContain('En un hospital');
    expect(html).toContain('Plaza de la Revolución');
    expect(html).toContain('solo en La Habana');
  });

  it('el resumen muestra lo elegido, la tarjeta primero y el aviso de pago simulado', () => {
    const html = renderToStaticMarkup(<Pedir {...comun} pasoInicial={4} pedidoInicial={pedido()} />);
    expect(html).toContain('Revisa y confirma');
    expect(html).toContain('Caridad');
    expect(html).toContain('Calle 23, Plaza de la Revolución');
    expect(html).toContain(traducir('es-CU', 'pago.tarjeta'));
    expect(html).toContain('el pago es simulado');
    expect(html).toContain('Confirmar y pagar con tarjeta');
  });

  it('volver a pedir (D-55): el resumen dice a quién se ofrece primero y deja quitarlo', () => {
    const p = { ...pedido(), favoritoId: '7f000000-0000-4000-8000-000000000001', favoritoNombre: 'Ana' };
    const html = renderToStaticMarkup(<Pedir {...comun} pasoInicial={4} pedidoInicial={p} />);
    expect(html).toContain('Se ofrece primero a');
    expect(html).toContain('<strong>Ana</strong>');
    expect(html).toContain('Si Ana no puede ese día, se lo ofrecemos a otra persona verificada.');
    expect(html).toContain('Ofrecerlo a cualquier persona');
    const sin = renderToStaticMarkup(<Pedir {...comun} pasoInicial={4} pedidoInicial={pedido()} />);
    expect(sin).not.toContain('Se ofrece primero a');
    expect(sin).not.toContain('Ofrecerlo a cualquier persona');
    const en = renderToStaticMarkup(
      <Pedir {...comun} idioma="en" t={(c, v) => traducir('en', c, v)} pasoInicial={4} pedidoInicial={p} />,
    );
    expect(en).toContain('Offered first to');
    expect(en).toContain('Offer it to anyone');
    expect(traducir('es-CU', 'seguimiento.volverAPedir', { nombre: 'Ana' })).toBe('Volver a pedir a Ana');
    expect(traducir('en', 'seguimiento.volverAPedir', { nombre: 'Ana' })).toBe('Book Ana again');
    expect(traducir('es-CU', 'errores.favorito_no_valido')).toContain('ya no está disponible');
  });

  it('la vuelta del pago no se fía de la URL: espera a la API', () => {
    const html = renderToStaticMarkup(
      <PagoVuelta api={sinRed} t={t} pagoId="x" error={() => 'error'} irInicio={() => undefined} />,
    );
    expect(html).toContain('Comprobando el pago');
  });

  it('tus solicitudes enseñan el estado y, si falta el pago con tarjeta, el botón de pagar', () => {
    const html = renderToStaticMarkup(
      <MisSolicitudes
        api={sinRed}
        t={t}
        idioma="es-CU"
        error={() => 'error'}
        catalogo={[
          {
            codigo: 'cuidados_basicos_enfermeria',
            nombre: 'Cuidados básicos',
            descripcion: '',
            modalidades: [],
            admiteUrgente: true,
          },
        ]}
        solicitudes={[
          {
            id: 's1',
            servicio: 'cuidados_basicos_enfermeria',
            modalidad: 'turno_12',
            estado: 'pendiente_pago',
            precioCentavos: 5400,
            formaPago: 'tarjeta',
            paciente: 'Caridad',
            inicio: '2026-12-12T13:00:00.000Z',
          },
          {
            id: 's2',
            servicio: 'cuidados_basicos_enfermeria',
            modalidad: 'visita',
            estado: 'buscando',
            precioCentavos: 1800,
            formaPago: 'efectivo',
            paciente: 'Caridad',
            inicio: null,
          },
        ]}
      />,
    );
    expect(html).toContain('Cuidados básicos');
    expect(html).toContain('54,00 USD');
    expect(html).toContain('Falta el pago');
    expect(html).toContain('Buscando prestador');
    expect(html.match(/Pagar ahora/g)).toHaveLength(1);
  });
});

describe('seguimiento (F1-31)', () => {
  const sinRed = new Api('/api/v1', (async () => new Response('{}')) as unknown as typeof fetch);
  const t = (c: Parameters<typeof traducir>[1], v?: Record<string, string | number>) => traducir('es-CU', c, v);
  const ficha: FichaPrestador = {
    nombre: 'Mayra',
    tipo: 'enfermeria',
    certificaciones: ['titulo_enfermeria'],
    calificacionMedia: 4.75,
    serviciosCompletados: 12,
    antecedentesVerificados: true,
  };

  it('otra semana a continuación: solo en una semana viva que aún puede seguir a tiempo (D-112)', () => {
    const ahora = Date.parse('2026-12-15T12:00:00Z');
    const dias = (n: number, prestadorId: string | null, estado = 'asignado') =>
      Array.from({ length: n }, (_, d) => ({
        id: `t${d}`,
        inicio: new Date(Date.parse('2026-12-14T12:00:00Z') + d * 86_400_000).toISOString(),
        fin: new Date(Date.parse('2026-12-15T00:00:00Z') + d * 86_400_000).toISOString(),
        estado,
        prestadorId,
        prestador: prestadorId ? ficha : null,
      }));
    const semana = { id: 's1', estado: 'asignada', servicio: 'x', modalidad: 'plan_7', turnos: dias(7, 'p1') };
    expect(semanaContinuable(semana, ahora)).toBe(true);
    expect(quienAtiende(semana.turnos)).toEqual({ prestadorId: 'p1', nombre: 'Mayra' });
    expect(quienAtiende(dias(7, null))).toBeNull();
    expect(semanaContinuable({ ...semana, estado: 'cancelada_cliente' }, ahora)).toBe(false);
    expect(semanaContinuable({ ...semana, modalidad: 'plan_30' }, ahora)).toBe(false);
    expect(semanaContinuable(semana, Date.parse('2026-12-21T12:00:00Z'))).toBe(false);
  });
  const turno = (
    estado: string,
    prestador: FichaPrestador | null = ficha,
    salida: { checkoutEn?: string | null; checkoutConfirmado?: boolean } = {},
  ) => ({
    id: 't1',
    inicio: '2026-12-12T12:00:00Z',
    fin: '2026-12-12T16:00:00Z',
    estado,
    prestador,
    ...salida,
  });
  const tarjeta = (
    estado: string,
    prestador: FichaPrestador | null = ficha,
    salida: { checkoutEn?: string | null; checkoutConfirmado?: boolean } = {},
  ) =>
    renderToStaticMarkup(
      <TarjetaTurno api={sinRed} t={t} idioma="es-CU" turno={turno(estado, prestador, salida)} error={() => 'error'} />,
    );

  it('«Ver seguimiento» solo en solicitudes ya pagadas o en marcha', () => {
    const base = { paciente: 'Caridad', inicio: '2026-12-12T12:00:00Z', precioCentavos: 2000, modalidad: 'visita' };
    const html = renderToStaticMarkup(
      <MisSolicitudes
        api={sinRed}
        t={t}
        idioma="es-CU"
        catalogo={[]}
        error={() => 'error'}
        solicitudes={[
          { ...base, id: 's1', servicio: 'a', estado: 'asignada', formaPago: 'tarjeta' },
          { ...base, id: 's2', servicio: 'b', estado: 'pendiente_pago', formaPago: 'tarjeta' },
        ]}
      />,
    );
    expect(html.match(/Ver seguimiento/g)).toHaveLength(1);
    expect(html).toContain('Pagar ahora');
  });

  it('ficha del prestador asignado: nombre, tipo, nota, servicios y verificación; sin teléfono', () => {
    const html = tarjeta('confirmado');
    expect(html).toContain('<strong>Mayra</strong>');
    expect(html).toContain('Enfermera o enfermero');
    expect(html).toContain('4,8 de 5');
    expect(html).toContain('12 servicios hechos');
    expect(html).toContain('Antecedentes verificados');
    expect(html).toContain('no compartimos teléfonos');
    expect(html).toContain('Ver código de llegada');
    expect(html).toContain('SOS: emergencia');
    expect(html).not.toMatch(/tel:/);
  });

  it('sin nota publicada dice «Nuevo»; sin asignar no hay código ni SOS; en curso ya no pide código', () => {
    expect(tarjeta('asignado', { ...ficha, calificacionMedia: null })).toContain('Nuevo en enfermera24');
    const libre = tarjeta('pendiente', null);
    expect(libre).toContain('Aún sin asignar');
    expect(libre).not.toContain('SOS');
    const enCurso = tarjeta('en_curso');
    expect(enCurso).toContain('En curso');
    expect(enCurso).not.toContain('Ver código de llegada');
    expect(enCurso).toContain('SOS: emergencia');
    expect(tarjeta('completado')).not.toContain('SOS');
  });

  it('la vista carga el detalle y ofrece volver', () => {
    const html = renderToStaticMarkup(
      <Seguimiento
        api={sinRed}
        t={t}
        idioma="es-CU"
        solicitudId="s1"
        nombreServicio="Cuidados básicos"
        volver={() => undefined}
        error={() => 'error'}
      />,
    );
    expect(html).toContain('Seguimiento · Cuidados básicos');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Volver a tus solicitudes');
  });

  it('chat del turno: botón para abrirlo con prestador asignado, nunca sin asignar ni cancelado', () => {
    expect(tarjeta('confirmado')).toContain('Abrir el chat');
    expect(tarjeta('completado')).toContain('Abrir el chat');
    expect(tarjeta('pendiente', null)).not.toContain('chat');
    expect(tarjeta('cancelado')).not.toContain('Abrir el chat');
    const abierto = renderToStaticMarkup(
      <ChatTurno
        api={sinRed}
        t={t}
        idioma="es-CU"
        turnoId="t1"
        nombrePrestador="Mayra"
        error={() => 'error'}
        abiertoAlInicio
      />,
    );
    expect(abierto).toContain('Chat del turno');
    expect(abierto).toContain('Aquí hablan tú, Mayra y la coordinación');
    expect(abierto).toContain('aria-busy="true"');
    expect(abierto).toContain('Ver mensajes nuevos');
  });

  it('mensajes del chat: autor, hora de La Habana, propios a la derecha y aviso de datos ocultos', () => {
    const mensajes: MensajeChat[] = [
      { id: 'm1', autorRol: 'cliente', propio: true, texto: 'Hola', oculto: false, creadoEn: '2026-12-12T13:05:00Z' },
      {
        id: 'm2',
        autorRol: 'prestador',
        propio: false,
        texto: 'Llámame al [•••]',
        oculto: true,
        creadoEn: '2026-12-12T13:06:00Z',
      },
      {
        id: 'm3',
        autorRol: 'coordinacion',
        propio: false,
        texto: 'Usen el chat, por favor',
        oculto: false,
        creadoEn: '2026-12-12T13:07:00Z',
      },
    ];
    const html = renderToStaticMarkup(
      <ListaMensajes mensajes={mensajes} t={t} idioma="es-CU" nombrePrestador="Mayra" />,
    );
    expect(html).toContain('chat-mensaje--propio');
    expect(html.match(/chat-mensaje--propio/g)).toHaveLength(1);
    expect(html).toContain('Tú · <time dateTime="2026-12-12T13:05:00Z">12 dic, 9:05</time>');
    expect(html).toContain('Mayra · ');
    expect(html).toContain('Coordinación · ');
    expect(html).toContain('Llámame al [•••]');
    expect(html.match(/Se ocultaron datos de contacto/g)).toHaveLength(1);
    expect(renderToStaticMarkup(<ListaMensajes mensajes={[]} t={t} idioma="es-CU" nombrePrestador="M" />)).toContain(
      'Aún no hay mensajes',
    );
    const ten = (c: Parameters<typeof traducir>[1], v?: Record<string, string | number>) => traducir('en', c, v);
    expect(autorMensaje({ ...mensajes[0]!, propio: false }, 'Mayra', ten)).toBe('Client');
    expect(horaMensaje('2026-12-12T13:05:00Z', 'en')).toBe('Dec 12, 9:05 AM');
  });

  it('confirmar el check-out: solo terminado, con check-out y sin confirmar', () => {
    const conSalida = { checkoutEn: '2026-12-12T16:02:00Z', checkoutConfirmado: false };
    const html = tarjeta('completado', ficha, conSalida);
    expect(html).toContain('Mayra marcó el turno como terminado. ¿Todo salió bien?');
    expect(html).toContain('Sí, todo bien');
    expect(html).toContain('No, hubo un problema');
    expect(tarjeta('completado', ficha, { ...conSalida, checkoutConfirmado: true })).not.toContain('¿Todo salió bien?');
    expect(tarjeta('completado')).not.toContain('¿Todo salió bien?');
    expect(tarjeta('en_curso', ficha, conSalida)).not.toContain('¿Todo salió bien?');
    expect(necesitaConfirmar({ estado: 'completado', ...conSalida })).toBe(true);
    expect(necesitaConfirmar({ estado: 'completado', checkoutEn: null })).toBe(false);
    const en = renderToStaticMarkup(
      <ConfirmarSalida
        api={sinRed}
        t={(c, v) => traducir('en', c, v)}
        turnoId="t1"
        nombre="Mayra"
        error={() => 'error'}
      />,
    );
    expect(en).toContain('Mayra marked the shift as finished. Did everything go well?');
  });

  it('reglas del chat: estados con chat e idLocal válido para la API', () => {
    expect(['asignado', 'confirmado', 'en_curso', 'completado'].every((e) => chatDisponible(e, true))).toBe(true);
    expect(chatDisponible('confirmado', false)).toBe(false);
    expect(['pendiente', 'cancelado', 'no_presentado'].some((e) => chatDisponible(e, true))).toBe(false);
    const id = idLocalNuevo('chat', 1_765_500_000_000, 0.5);
    expect(id).toMatch(/^[A-Za-z0-9_.:-]{8,100}$/);
    expect(id).toBe(idLocalNuevo('chat', 1_765_500_000_000, 0.5));
    expect(idLocalNuevo('chat', 1_765_500_000_000, 0)).not.toBe(id);
    expect(idLocalNuevo('chat', 1, 0)).toMatch(/^chat-1-0{6}$/);
  });

  it('calificar y reportar un problema: solo con prestador y en sus estados', () => {
    expect(tarjeta('completado')).toContain('Calificar a Mayra');
    expect(tarjeta('en_curso')).not.toContain('Calificar a Mayra');
    expect(tarjeta('completado', null)).not.toContain('Calificar');
    for (const e of ['asignado', 'confirmado', 'en_curso', 'completado']) {
      expect(tarjeta(e)).toContain('Reportar un problema');
    }
    expect(tarjeta('cancelado')).not.toContain('Reportar un problema');
    expect(tarjeta('pendiente', null)).not.toContain('Reportar un problema');
    expect(['pendiente', 'cancelado', 'no_presentado'].some(puedeReportar)).toBe(false);
    const en = (c: Parameters<typeof traducir>[1], v?: Record<string, string | number>) => traducir('en', c, v);
    expect(
      renderToStaticMarkup(<Calificar api={sinRed} t={en} turnoId="t1" nombre="Mayra" error={() => 'error'} />),
    ).toContain('Rate Mayra');
    expect(
      renderToStaticMarkup(<ReportarIncidencia api={sinRed} t={en} turnoId="t1" error={() => 'error'} />),
    ).toContain('Report a problem');
  });

  it('propina (D-57): solo con el turno completado, qué se ve al abrirla y la vuelta del pago', () => {
    expect(tarjeta('completado')).toContain('Dejar una propina a Mayra');
    for (const e of ['asignado', 'confirmado', 'en_curso']) expect(tarjeta(e)).not.toContain('propina');
    expect(tarjeta('completado', null)).not.toContain('propina');
    const base = { hasta: '2026-12-18T12:00:00Z', sugeridosCentavos: [200, 500, 1000] };
    expect(vistaPropina({ ...base, propina: null, sePuede: true })).toBe('formulario');
    expect(vistaPropina({ ...base, propina: { importeCentavos: 500 }, sePuede: false })).toBe('dada');
    expect(vistaPropina({ ...base, propina: null, sePuede: false })).toBe('no_disponible');
    expect(textoPago('cobrado', 'propina')).toBe('pedir.pagoPropina');
    expect(textoPago('cobrado', 'servicio')).toBe('pedir.pagoCobrado');
    expect(textoPago('fallido', 'propina')).toBe('pedir.pagoFallido');
    expect(textoPago('raro', 'servicio')).toBe('pedir.pagoPendiente');
    const en = (c: Parameters<typeof traducir>[1], v?: Record<string, string | number>) => traducir('en', c, v);
    expect(
      renderToStaticMarkup(
        <Propina api={sinRed} t={en} idioma="en" turnoId="t1" nombre="Mayra" error={() => 'error'} />,
      ),
    ).toContain('Leave a tip for Mayra');
    expect(traducir('es-CU', 'propina.dada', { nombre: 'Mayra', importe: '5,00' })).toBe(
      'Le dejaste a Mayra una propina de 5,00 USD. ¡Gracias!',
    );
    for (const idioma of ['es-CU', 'en'] as const) {
      for (const k of [
        'propina_importe_invalido',
        'propina_ya_dada',
        'propina_fuera_de_plazo',
        'turno_no_completado',
      ]) {
        const clave = `errores.${k}` as Parameters<typeof traducir>[1];
        expect(traducir(idioma, clave)).not.toBe(clave);
      }
    }
  });

  it('reglas de incidencias y calificaciones: plazos de D-50 y textos para cada tipo y etiqueta', () => {
    expect(plazoRespuestaHoras('acoso', false)).toBe(2);
    expect(plazoRespuestaHoras('seguridad', false)).toBe(2);
    expect(plazoRespuestaHoras('retraso', true)).toBe(2);
    expect(plazoRespuestaHoras('retraso', false)).toBe(24);
    expect(TIPOS_INCIDENCIA).toHaveLength(7);
    for (const idioma of ['es-CU', 'en'] as const) {
      for (const x of TIPOS_INCIDENCIA) {
        const clave = `incidencia.t_${x}` as Parameters<typeof traducir>[1];
        expect(traducir(idioma, clave)).not.toBe(clave);
      }
      for (const x of ETIQUETAS_CLIENTE) {
        const clave = `calificar.e_${x}` as Parameters<typeof traducir>[1];
        expect(traducir(idioma, clave)).not.toBe(clave);
      }
    }
  });

  const entradas: EntradaBitacora[] = [
    {
      id: 'b1',
      turnoId: 't1',
      solicitudId: 's1',
      tipo: 'signos_vitales',
      datos: { tensionSistolica: 120, tensionDiastolica: 80, temperatura: 36.6, nota: 'Tranquila' },
      creadoEn: '2026-12-12T13:00:00Z',
      autor: { id: 'u1', nombre: 'Mayra' },
    },
    {
      id: 'b2',
      turnoId: 't1',
      solicitudId: 's1',
      tipo: 'medicacion',
      datos: { medicamento: 'Enalapril', dosis: '10 mg', indicadaPor: 'Dra. Pérez', administrada: true },
      creadoEn: '2026-12-12T14:05:00Z',
      autor: { id: 'u1', nombre: 'Mayra' },
    },
    {
      id: 'b3',
      turnoId: 't1',
      solicitudId: 's1',
      tipo: 'alimentacion',
      datos: { comida: 'almuerzo', cantidad: 'casi_todo', liquidosMl: 250 },
      creadoEn: '2026-12-12T13:30:00Z',
      autor: { id: 'u1', nombre: 'Mayra' },
    },
  ];
  const aviso = 'Registro de cuidados. enfermera24 no da consejo médico ni prescribe.';

  it('bitácora: aviso siempre visible, lo más reciente arriba y cada campo en palabras', () => {
    const html = renderToStaticMarkup(<ListaBitacora respuesta={{ aviso, entradas }} idioma="es-CU" t={t} />);
    expect(html).toContain(aviso);
    expect(html.indexOf('Medicación (según indicación médica)')).toBeLessThan(html.indexOf('Alimentación'));
    expect(html.indexOf('Alimentación')).toBeLessThan(html.indexOf('Signos vitales'));
    for (const trozo of [
      'Tensión sistólica (mmHg)</dt><dd>120',
      'Temperatura (°C)</dt><dd>36,6',
      'Nota</dt><dd>Tranquila',
      'Indicada por</dt><dd>Dra. Pérez',
      'Administrada</dt><dd>Sí',
      'Comida</dt><dd>Almuerzo',
      'Cantidad</dt><dd>Casi todo',
      'Líquidos (ml)</dt><dd>250',
      'Anotó Mayra',
      '12 dic, 10:05',
    ]) {
      expect(html).toContain(trozo);
    }
    expect(html).not.toContain('casi_todo');
    const vacia = renderToStaticMarkup(<ListaBitacora respuesta={{ aviso, entradas: [] }} idioma="es-CU" t={t} />);
    expect(vacia).toContain(aviso);
    expect(vacia).toContain('Aún no hay anotaciones en esta solicitud.');
    const en = (c: Parameters<typeof traducir>[1], v?: Record<string, string | number>) => traducir('en', c, v);
    const ingles = renderToStaticMarkup(
      <ListaBitacora respuesta={{ aviso: 'Care log.', entradas }} idioma="en" t={en} />,
    );
    for (const trozo of [
      'Medication (as prescribed)',
      'Given</dt><dd>Yes',
      'Temperature (°C)</dt><dd>36.6',
      'Almost all',
      'Dec 12, 10:05 AM',
    ]) {
      expect(ingles).toContain(trozo);
    }
  });

  it('bitácora: botón para abrirla, solo cuando algún turno empezó', () => {
    const html = renderToStaticMarkup(
      <BitacoraSolicitud api={sinRed} t={t} idioma="es-CU" pacienteId="p1" solicitudId="s1" error={() => 'error'} />,
    );
    expect(html).toContain('Bitácora de cuidados');
    expect(html).toContain('Ver la bitácora de cuidados');
    expect(html).not.toContain('Descargar PDF');
    expect(bitacoraDisponible(['asignado', 'en_curso'])).toBe(true);
    expect(bitacoraDisponible(['completado'])).toBe(true);
    expect(bitacoraDisponible(['pendiente', 'asignado', 'confirmado', 'cancelado'])).toBe(false);
  });

  it('reglas de la bitácora: rutas filtradas por solicitud e idioma, valores y textos para cada plantilla', () => {
    expect(rutaBitacora('p1', 's1', 'es-CU')).toBe('/pacientes/p1/bitacora?solicitudId=s1&idioma=es');
    expect(rutaBitacora('p1', 's1', 'en', true)).toBe('/pacientes/p1/bitacora/pdf?solicitudId=s1&idioma=en');
    expect(nombrePdf('0f1e2d3c-aaaa-bbbb')).toBe('bitacora-0f1e2d3c.pdf');
    expect(valorLegible('administrada', false, 'es-CU', t)).toBe('No');
    expect(valorLegible('ayuda', 'parcial', 'es-CU', t)).toBe('Parcial');
    expect(valorLegible('nota', 'todo', 'es-CU', t)).toBe('todo');
    expect(valorLegible('glucemia', 98.25, 'es-CU', t)).toBe('98,3');
    expect(filasEntrada({ datos: { via: 'oral', nota: '', x: null } }, 'es-CU', t)).toEqual([
      { campo: 'via', etiqueta: 'Vía', valor: 'oral' },
    ]);
    for (const idioma of ['es-CU', 'en'] as const) {
      for (const [prefijo, lista] of [
        ['t', TIPOS_BITACORA],
        ['c', CAMPOS_BITACORA],
        ['v', VALORES_BITACORA],
      ] as const) {
        for (const x of lista) {
          const clave = `bitacora.${prefijo}_${x}` as Parameters<typeof traducir>[1];
          expect(traducir(idioma, clave)).not.toBe(clave);
        }
      }
    }
  });

  it('reglas: turnos activos y nota con un decimal', () => {
    expect(['asignado', 'confirmado', 'en_curso'].every(turnoActivo)).toBe(true);
    expect(['pendiente', 'completado', 'cancelado', 'no_presentado'].some(turnoActivo)).toBe(false);
    expect(notaLegible(4.75, 'en')).toBe('4.8');
    expect(notaLegible(5, 'es-CU')).toBe('5');
  });
});

describe('tu cuenta y tus datos (A-11, D-80)', () => {
  const sinRed = new Api('/api/v1', (async () => new Response('{}')) as unknown as typeof fetch);
  const tEs = (clave: Parameters<typeof traducir>[1], v?: Record<string, string | number>) =>
    traducir('es-CU', clave, v);
  const tEn = (clave: Parameters<typeof traducir>[1], v?: Record<string, string | number>) => traducir('en', clave, v);
  const pieza = (t: typeof tEs, idioma: 'es-CU' | 'en') =>
    renderToStaticMarkup(<MiCuenta api={sinRed} t={t} idioma={idioma} error={() => 'x'} deBaja={() => undefined} />);

  it('ofrece descargar los datos y darse de baja, en los dos idiomas', () => {
    const es = pieza(tEs, 'es-CU');
    expect(es).toContain('Tu cuenta y tus datos');
    expect(es).toContain('Descargar mis datos');
    expect(es).toContain('Darme de baja');
    const en = pieza(tEn, 'en');
    expect(en).toContain('Download my data');
    expect(en).toContain('Delete my account');
    expect(ARCHIVO_DATOS).toBe('enfermera24-mis-datos.json');
  });

  it('lo que se borra y lo que se conserva lleva «pendiente de validación legal»', () => {
    expect(tEs('cuenta.bajaAyuda')).toContain('pendiente de validación legal');
    expect(tEs('cuenta.bajaPrestador')).toContain('pendiente de validación legal');
    expect(tEn('cuenta.bajaAyuda')).toContain('pending legal validation');
    expect(tEs('cuenta.hecha')).toContain('enfermera24');
  });

  it('cada motivo del 409 tiene su frase en español y en inglés', () => {
    for (const m of MOTIVOS_BAJA) {
      expect(tEs(`cuenta.motivos.${m}`)).not.toContain('cuenta.');
      expect(tEn(`cuenta.motivos.${m}`)).not.toContain('cuenta.');
    }
    for (const c of ['confirmacion_invalida', 'destino_ajeno', 'baja_no_permitida', 'cuenta_ya_de_baja'])
      expect(traducir('es-CU', `errores.${c}` as Parameters<typeof traducir>[1])).not.toContain('errores.');
  });

  it('el 409 de la baja llega con sus motivos (solo los conocidos); otros errores no tienen', async () => {
    const { f, llamadas } = fetchFalso({
      'POST /api/v1/yo/baja': () => [
        409,
        { error: 'baja_no_permitida', motivos: ['turnos_pendientes', 'raro', 'saldo_pendiente'] },
      ],
    });
    const api = new Api('/api/v1', f);
    api.abrir({ acceso: 'a', renovacion: 'r' });
    const e = await api.pedir('POST', '/yo/baja', { contrasena: 'x' }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErrorApi);
    expect(motivosBaja(e)).toEqual(['turnos_pendientes', 'saldo_pendiente']);
    expect(llamadas[0]!.ruta).toBe('POST /api/v1/yo/baja');
    expect(motivosBaja(new ErrorApi(403, 'confirmacion_invalida', {}))).toEqual([]);
    expect(motivosBaja(new ErrorApi(409, 'otra_cosa', { motivos: ['turnos_pendientes'] }))).toEqual([]);
    expect(motivosBaja(new Error('x'))).toEqual([]);
  });

  it('el cuerpo de la baja lleva un solo modo y solo si está completo', () => {
    const vacio = { contrasena: '', destino: '', codigo: '' };
    expect(cuerpoBaja('contrasena', vacio)).toBeNull();
    expect(cuerpoBaja('contrasena', { ...vacio, contrasena: 'una frase larga', destino: '+5355555555' })).toEqual({
      contrasena: 'una frase larga',
    });
    expect(cuerpoBaja('codigo', { ...vacio, destino: ' +5355555555 ', codigo: '123 456' })).toEqual({
      destino: '+5355555555',
      codigo: '123456',
    });
    expect(cuerpoBaja('codigo', { ...vacio, destino: '+5355555555', codigo: '12345' })).toBeNull();
    expect(cuerpoBaja('codigo', { ...vacio, destino: '', codigo: '123456' })).toBeNull();
  });
});
