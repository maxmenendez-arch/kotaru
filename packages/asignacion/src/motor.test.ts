import { describe, expect, it } from 'vitest';
import { conflictosDeHorario, evaluarFiltros } from './filtros';
import { asignar, reglasAsignacionPorDefecto } from './motor';
import type { Prestador, Solicitud } from './tipos';
import { DIA, HORA } from './utiles';

const AHORA = Date.UTC(2027, 2, 1, 12);
const INICIO = AHORA + DIA; // el servicio empieza mañana a las 12:00 UTC

function prestador(id: string, cambios: Partial<Prestador> = {}): Prestador {
  return {
    id,
    activo: true,
    verificado: true,
    documentosVigentesHasta: AHORA + 365 * DIA,
    sexo: 'mujer',
    servicios: ['cuidados_basicos_enfermeria'],
    certificaciones: ['titulo_enfermeria'],
    municipios: ['Plaza de la Revolución'],
    capacidades: ['demencia'],
    calificacionMedia: 4.7,
    serviciosCompletados: 20,
    enPeriodoPrueba: false,
    fechaAlta: AHORA - 400 * DIA,
    deudaEfectivoUsd: 0,
    incidenciaGraveAbierta: false,
    bloqueadoPorClientes: [],
    disponibilidad: [{ inicio: AHORA - 60 * DIA, fin: AHORA + 60 * DIA }],
    turnos: [],
    ultimaAsignacion: null,
    ultimoRechazo: null,
    ...cambios,
  };
}

function solicitud(cambios: Partial<Solicitud> = {}): Solicitud {
  return {
    id: 'sol-1',
    clienteId: 'cli-1',
    servicio: 'cuidados_basicos_enfermeria',
    certificacionesAceptadas: ['titulo_enfermeria'],
    municipio: 'Plaza de la Revolución',
    intervalo: { inicio: INICIO, fin: INICIO + 12 * HORA },
    preferenciaSexo: 'indiferente',
    requisitosObligatorios: [],
    urgente: false,
    efectivo: false,
    ...cambios,
  };
}

const filtros = (p: Prestador, s: Solicitud = solicitud()) => evaluarFiltros(p, s, reglasAsignacionPorDefecto);

describe('paso 1: filtros obligatorios, cada descarte con su motivo', () => {
  it('deja pasar a quien cumple todo', () => {
    expect(filtros(prestador('a'))).toEqual([]);
  });

  it.each([
    ['cuenta_inactiva', { activo: false }],
    ['sin_verificar', { verificado: false }],
    ['documentos_vencidos', { documentosVigentesHasta: INICIO + HORA }],
    ['documentos_vencidos', { documentosVigentesHasta: null }],
    ['antecedentes_sin_presentar', { antecedentesSinPresentar: true }],
    ['servicio_no_habilitado', { servicios: ['acompanamiento_cuidado'] }],
    ['sin_certificacion', { certificaciones: ['escuela_cuidadores'] }],
    ['no_disponible', { disponibilidad: [{ inicio: INICIO, fin: INICIO + 6 * HORA }] }],
    ['solapa_turno', { turnos: [{ inicio: INICIO + 11 * HORA, fin: INICIO + 15 * HORA }] }],
    ['sin_descanso', { turnos: [{ inicio: INICIO - 16 * HORA, fin: INICIO - 2 * HORA }] }],
    ['incidencia_grave', { incidenciaGraveAbierta: true }],
    ['calificacion_baja', { calificacionMedia: 3.6 }],
    ['fuera_de_zona', { municipios: ['Cotorro'] }],
  ] as const)('descarta por %s', (motivo, cambios) => {
    expect(filtros(prestador('a', cambios as Partial<Prestador>))).toContain(motivo);
  });

  it('respeta la preferencia de sexo salvo «indiferente»', () => {
    const hombre = prestador('h', { sexo: 'hombre' });
    expect(filtros(hombre, solicitud({ preferenciaSexo: 'mujer' }))).toContain('sexo_no_coincide');
    expect(filtros(hombre, solicitud({ preferenciaSexo: 'indiferente' }))).toEqual([]);
  });

  it('acepta fuera del municipio si está dentro de su distancia máxima', () => {
    const vedado = { lat: 23.1365, lon: -82.3836 };
    const centroHabana = { lat: 23.1388, lon: -82.3628 };
    const p = prestador('a', { municipios: ['Centro Habana'], ubicacion: centroHabana, distanciaMaximaKm: 5 });
    expect(filtros(p, solicitud({ ubicacion: vedado }))).toEqual([]);
    expect(filtros({ ...p, distanciaMaximaKm: 1 }, solicitud({ ubicacion: vedado }))).toContain('fuera_de_zona');
  });

  it('exige 8 h de descanso después de un turno de 12 h o más, y no después de uno corto', () => {
    const tras12 = prestador('a', { turnos: [{ inicio: INICIO - 18 * HORA, fin: INICIO - 6 * HORA }] });
    const tras4 = prestador('b', { turnos: [{ inicio: INICIO - 6 * HORA, fin: INICIO - 2 * HORA }] });
    expect(filtros(tras12)).toContain('sin_descanso');
    expect(filtros(tras4)).toEqual([]);
    // Y el turno nuevo de 12 h también necesita descanso antes del siguiente ya asignado.
    const antesDeOtro = prestador('c', { turnos: [{ inicio: INICIO + 15 * HORA, fin: INICIO + 19 * HORA }] });
    expect(filtros(antesDeOtro)).toContain('sin_descanso');
  });

  it('no deja pasar del máximo semanal de horas (60 h por defecto, configurable)', () => {
    const doceHoras = (dias: number) => ({ inicio: INICIO - dias * DIA, fin: INICIO - dias * DIA + 12 * HORA });
    const cuatro = [2, 3, 4, 5].map(doceHoras); // 48 h + 12 h nuevas = 60 h: justo en el límite
    const cinco = [2, 3, 4, 5, 6].map(doceHoras); // 60 h + 12 h nuevas = 72 h
    expect(filtros(prestador('a', { turnos: cuatro }))).toEqual([]);
    expect(filtros(prestador('a', { turnos: cinco }))).toContain('supera_maximo_semanal');
    const reglas = { ...reglasAsignacionPorDefecto, maxHorasSemana: 50 };
    expect(evaluarFiltros(prestador('a', { turnos: cuatro }), solicitud(), reglas)).toContain('supera_maximo_semanal');
  });

  it('exige los requisitos obligatorios del cliente', () => {
    const s = solicitud({ requisitosObligatorios: ['demencia', 'movilizar_peso'] });
    expect(filtros(prestador('a'), s)).toContain('no_cumple_requisitos');
    expect(filtros(prestador('a', { capacidades: ['demencia', 'movilizar_peso'] }), s)).toEqual([]);
  });

  it('respeta los bloqueos y exclusiones del cliente', () => {
    expect(filtros(prestador('a', { bloqueadoPorClientes: ['cli-1'] }))).toContain('bloqueado_por_cliente');
    expect(filtros(prestador('a'), solicitud({ excluidos: ['a'] }))).toContain('bloqueado_por_cliente');
  });

  it('no exige calificación a los nuevos en periodo de prueba ni antes de 5 servicios', () => {
    expect(filtros(prestador('a', { calificacionMedia: 3, enPeriodoPrueba: true }))).toEqual([]);
    expect(filtros(prestador('a', { calificacionMedia: 3, serviciosCompletados: 4 }))).toEqual([]);
  });

  it('con deuda de efectivo en el límite solo deja fuera los servicios en efectivo', () => {
    const p = prestador('a', { deudaEfectivoUsd: 50 });
    expect(filtros(p, solicitud({ efectivo: true }))).toContain('deuda_efectivo');
    expect(filtros(p, solicitud({ efectivo: false }))).toEqual([]);
    expect(filtros(prestador('b', { deudaEfectivoUsd: 49.99 }), solicitud({ efectivo: true }))).toEqual([]);
  });

  it('acepta cualquiera de las certificaciones del servicio (cuidado: escuela de cuidadores o enfermería)', () => {
    const cuidado = solicitud({
      servicio: 'cuidados_basicos_enfermeria',
      certificacionesAceptadas: ['escuela_cuidadores', 'titulo_enfermeria'],
    });
    expect(filtros(prestador('a', { certificaciones: ['escuela_cuidadores'] }), cuidado)).toEqual([]);
    expect(filtros(prestador('a', { certificaciones: [] }), cuidado)).toContain('sin_certificacion');
    expect(filtros(prestador('a', { certificaciones: [] }), solicitud({ certificacionesAceptadas: [] }))).toEqual([]);
  });

  it('devuelve todos los motivos a la vez', () => {
    expect(filtros(prestador('a', { activo: false, sexo: 'hombre' }), solicitud({ preferenciaSexo: 'mujer' }))).toEqual(
      ['cuenta_inactiva', 'sexo_no_coincide'],
    );
  });
});

const turno = (diasAtras: number, horas: number) => ({
  inicio: AHORA - diasAtras * DIA,
  fin: AHORA - diasAtras * DIA + horas * HORA,
});
const ids = (r: ReturnType<typeof asignar>) => r.orden.map((c) => c.prestadorId);

describe('paso 2: orden por turno justo', () => {
  it('pone primero a quien menos HORAS tiene en 30 días (no menos trabajos)', () => {
    const unaVisitaLarga = prestador('a', { turnos: [turno(5, 24)] });
    const tresVisitasCortas = prestador('b', { turnos: [turno(5, 1), turno(6, 1), turno(7, 1)] });
    const r = asignar([unaVisitaLarga, tresVisitasCortas], solicitud(), { ahora: AHORA, semilla: 'x' });
    expect(ids(r)).toEqual(['b', 'a']);
  });

  it('no cuenta los turnos de hace más de 30 días', () => {
    const viejo = prestador('a', { turnos: [turno(40, 24)] });
    const reciente = prestador('b', { turnos: [turno(3, 8)] });
    expect(ids(asignar([reciente, viejo], solicitud(), { ahora: AHORA, semilla: 'x' }))).toEqual(['a', 'b']);
  });

  it('desempata por más tiempo desde la última asignación, luego por distancia', () => {
    const vedado = { lat: 23.1365, lon: -82.3836 };
    const a = prestador('a', { ultimaAsignacion: AHORA - 2 * DIA });
    const b = prestador('b', { ultimaAsignacion: AHORA - 9 * DIA });
    expect(ids(asignar([a, b], solicitud(), { ahora: AHORA, semilla: 'x' }))).toEqual(['b', 'a']);
    const lejos = prestador('c', { ubicacion: { lat: 23.05, lon: -82.3 } });
    const cerca = prestador('d', { ubicacion: { lat: 23.137, lon: -82.384 } });
    expect(ids(asignar([lejos, cerca], solicitud({ ubicacion: vedado }), { ahora: AHORA, semilla: 'x' }))).toEqual([
      'd',
      'c',
    ]);
  });

  it('desempata por sorteo reproducible con la semilla registrada', () => {
    const grupo = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => prestador(id));
    const uno = ids(asignar(grupo, solicitud(), { ahora: AHORA, semilla: 'semilla-1' }));
    const otraVez = ids(asignar([...grupo].reverse(), solicitud(), { ahora: AHORA, semilla: 'semilla-1' }));
    expect(otraVez).toEqual(uno);
    const resultado = asignar(grupo, solicitud(), { ahora: AHORA });
    expect(resultado.semilla).toMatch(/^sol-1:/);
    expect(ids(asignar(grupo, solicitud(), { ahora: AHORA, semilla: resultado.semilla }))).toEqual(ids(resultado));
  });

  it('hace entrar al prestador nuevo con la mediana del grupo, no con cero', () => {
    const veteranos = [10, 20, 30].map((h, i) => prestador(`v${i}`, { turnos: [turno(3, h)] }));
    const nuevo = prestador('n', { fechaAlta: AHORA - 5 * DIA });
    const r = asignar([...veteranos, nuevo], solicitud(), { ahora: AHORA, semilla: 'x' });
    expect(r.medianaHorasGrupo).toBe(20);
    const n = r.orden.find((c) => c.prestadorId === 'n')!;
    expect(n).toMatchObject({ indice: 20, nuevoConMediana: true, horasVentana: 0 });
    expect(ids(r)[0]).toBe('v0'); // 10 h va antes que el nuevo
  });

  it('la calidad no da prioridad: solo funciona como suelo', () => {
    const excelente = prestador('a', { calificacionMedia: 5, turnos: [turno(2, 8)] });
    const correcto = prestador('b', { calificacionMedia: 4.1, turnos: [turno(2, 4)] });
    expect(ids(asignar([excelente, correcto], solicitud(), { ahora: AHORA, semilla: 'x' }))).toEqual(['b', 'a']);
  });

  it('el favorito del cliente va primero si pasa los filtros, y sus horas cuentan igual', () => {
    const favorito = prestador('f', { turnos: [turno(2, 40)] });
    const otro = prestador('o');
    const r = asignar([otro, favorito], solicitud({ favoritoId: 'f' }), { ahora: AHORA, semilla: 'x' });
    expect(ids(r)).toEqual(['f', 'o']);
    expect(r.orden[0]!.horasVentana).toBe(40);
    const noDisponible = { ...favorito, activo: false };
    expect(ids(asignar([otro, noDisponible], solicitud({ favoritoId: 'f' }), { ahora: AHORA, semilla: 'x' }))).toEqual([
      'o',
    ]);
  });

  it('rechazar consume el turno: pasa al final aunque tenga menos horas, sin sumarle horas', () => {
    const rechazo = prestador('r', { ultimoRechazo: AHORA - HORA });
    const otro = prestador('o', { turnos: [turno(2, 30)] });
    const r = asignar([rechazo, otro], solicitud(), { ahora: AHORA, semilla: 'x' });
    expect(ids(r)).toEqual(['o', 'r']);
    expect(r.orden[1]).toMatchObject({ turnoConsumido: true, horasVentana: 0 });
    // Pasado el ciclo, o tras recibir otro trabajo, recupera su lugar.
    const pasado = prestador('r', { ultimoRechazo: AHORA - 30 * HORA });
    expect(ids(asignar([pasado, otro], solicitud(), { ahora: AHORA, semilla: 'x' }))).toEqual(['r', 'o']);
    const conTrabajo = prestador('r', { ultimoRechazo: AHORA - 2 * HORA, ultimaAsignacion: AHORA - HORA });
    expect(ids(asignar([conTrabajo, otro], solicitud(), { ahora: AHORA, semilla: 'x' }))[0]).toBe('r');
  });

  it('modo proporcional: horas asignadas divididas entre horas disponibles declaradas', () => {
    const muchaDisponibilidad = prestador('a', { turnos: [turno(2, 40)], horasDisponiblesVentana: 400 });
    const pocaDisponibilidad = prestador('b', { turnos: [turno(2, 20)], horasDisponiblesVentana: 100 });
    const reglas = { modoEquidad: 'proporcional_disponibilidad' as const };
    expect(
      ids(asignar([pocaDisponibilidad, muchaDisponibilidad], solicitud(), { ahora: AHORA, semilla: 'x', reglas })),
    ).toEqual(['a', 'b']);
    expect(
      ids(asignar([pocaDisponibilidad, muchaDisponibilidad], solicitud(), { ahora: AHORA, semilla: 'x' })),
    ).toEqual(['b', 'a']);
  });

  it('guarda la explicación completa: descartes con motivo, índices, semilla y orden', () => {
    const r = asignar([prestador('a'), prestador('b', { activo: false })], solicitud(), { ahora: AHORA, semilla: 'x' });
    expect(r).toMatchObject({ solicitudId: 'sol-1', evaluadoEn: AHORA, modo: 'igualdad_horas', semilla: 'x' });
    expect(r.descartes).toEqual([{ prestadorId: 'b', motivos: ['cuenta_inactiva'] }]);
    expect(r.orden[0]).toMatchObject({ prestadorId: 'a', horasVentana: 0, esFavorito: false });
    expect(JSON.parse(JSON.stringify(r))).toEqual(r); // serializable para registro_asignacion
  });
});

describe('conflictosDeHorario (también se usa al aceptar)', () => {
  const H = 3_600_000;
  const reglas = { umbralTurnoLargoHoras: 12, descansoMinimoHorasTrasTurnoLargo: 8, maxHorasSemana: 60 };
  const dia = (d: number, desde: number, horas: number) => ({
    inicio: (d * 24 + desde) * H,
    fin: (d * 24 + desde + horas) * H,
  });

  it('dos bloques de 12 h seguidos el mismo día exigen rotación (sin descanso)', () => {
    expect(conflictosDeHorario([dia(0, 8, 12)], dia(0, 20, 12), reglas)).toEqual(['sin_descanso']);
    expect(conflictosDeHorario([dia(0, 20, 12)], dia(0, 8, 12), reglas)).toEqual(['sin_descanso']);
    expect(conflictosDeHorario([dia(0, 8, 12)], dia(1, 8, 12), reglas)).toEqual([]);
  });

  it('cinco días de 12 h llenan la semana: el sexto excede; tras dos días libres vuelve a caber', () => {
    const cinco = [0, 1, 2, 3, 4].map((d) => dia(d, 8, 12));
    expect(conflictosDeHorario(cinco, dia(5, 8, 12), reglas)).toEqual(['supera_maximo_semanal']);
    expect(conflictosDeHorario(cinco, dia(7, 8, 12), reglas)).toEqual([]);
    expect(conflictosDeHorario(cinco, dia(2, 9, 2), reglas)).toContain('solapa_turno');
  });
});
