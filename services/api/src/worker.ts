import 'reflect-metadata';
import { realpathSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { AppModule } from './app.module';
import { vigilarConexiones } from './comun/conexiones';
import { LIMPIEZA_TAREAS, purgarTerminadas } from './comun/limpieza-cola';
import { RegistroNest, registro } from './comun/registro';
import { AsignacionServicio } from './asignacion/asignacion.servicio';
import { EjecucionServicio } from './ejecucion/ejecucion.servicio';
import { SustitucionServicio } from './sustitucion/sustitucion.servicio';
import { ConciliacionServicio, ayerHabana } from './conciliacion/conciliacion.servicio';
import { leerEntorno } from './config/entorno';
import { NotificacionesServicio } from './notificaciones/notificaciones.servicio';
import { CalificacionesServicio } from './incidencias/calificaciones.servicio';
import { CopiasServicio, errorSeguro } from './copias/copias.servicio';
import { hoyEnLaHabana } from './catalogo/catalogo.servicio';
import { CLAVE_TAREAS, COLA_TAREAS, SistemaServicio, type ResultadoTarea } from './panel/sistema.servicio';

/**
 * Worker de tareas asíncronas (BullMQ). Cada minuto: latido y paso de asignación (vencer
 * ofertas, ofrecer turnos que esperan, escalar). Cada 10 segundos, entrega del outbox de
 * notificaciones (objetivo: aviso crítico en < 2 min). Cada día a las 4:00 de La Habana, conciliación
 * del día anterior contra la pasarela; a las 3:30, copia de seguridad cifrada con prueba de restauración.
 * Usa los mismos servicios que la API.
 */
const COLA = COLA_TAREAS;
const log = registro('worker');

async function arrancar(): Promise<void> {
  const entorno = leerEntorno();
  if (!entorno.REDIS_URL) throw new Error('El worker necesita REDIS_URL');
  const conexion = new Redis(entorno.REDIS_URL, { maxRetriesPerRequest: null });
  const pool = new Pool({ connectionString: entorno.DATABASE_URL, max: 5 });
  vigilarConexiones('worker', { pool, redis: conexion });
  const app = await NestFactory.createApplicationContext(AppModule.registrar(entorno, pool, conexion), {
    logger: new RegistroNest('worker'),
  });
  const asignacion = app.get(AsignacionServicio);
  const sustitucion = app.get(SustitucionServicio);
  const ejecucion = app.get(EjecucionServicio);
  const conciliacion = app.get(ConciliacionServicio);
  const notificaciones = app.get(NotificacionesServicio);
  const calificaciones = app.get(CalificacionesServicio);
  const copias = app.get(CopiasServicio);
  const sistema = app.get(SistemaServicio);

  // Primero se borran las tareas terminadas que sobran (D-120): con Redis lleno, nada más arranca.
  const purga = await purgarTerminadas(conexion, COLA);
  if (purga.completed || purga.failed)
    log.info(`cola: borradas ${purga.completed} tareas terminadas y ${purga.failed} fallidas que sobraban`, purga);
  const cola = new Queue(COLA, { connection: conexion });
  const plantilla = (name: string) => ({ name, data: {}, opts: LIMPIEZA_TAREAS });
  await cola.upsertJobScheduler('latido-minuto', { every: 60_000 }, plantilla('latido'));
  await cola.upsertJobScheduler('asignacion-minuto', { every: 60_000 }, plantilla('asignacion'));
  await cola.upsertJobScheduler('notificaciones-10s', { every: 10_000 }, plantilla('notificaciones'));
  await cola.upsertJobScheduler(
    'conciliacion-diaria',
    { pattern: '0 4 * * *', tz: 'America/Havana' },
    plantilla('conciliacion'),
  );
  // Copia de seguridad diaria con prueba de restauración (F1-40, D-81), antes de la conciliación.
  await cola.upsertJobScheduler('copia-diaria', { pattern: '30 3 * * *', tz: 'America/Havana' }, plantilla('copia'));
  // Tras desplegar (o si una noche falló): sin copia buena en las últimas 26 h, una a los 2 minutos.
  // El jobId por día evita repetirla en cada reinicio.
  const reciente = await pool.query(
    `SELECT 1 FROM copia_seguridad WHERE restauracion = 'ok' AND creada_en > now() - interval '26 hours'`,
  );
  if (!reciente.rowCount)
    await cola.add('copia', {}, { delay: 120_000, jobId: `copia-arranque-${hoyEnLaHabana()}`, ...LIMPIEZA_TAREAS });
  const trabajador = new Worker(
    COLA,
    async (trabajo) => {
      if (trabajo.name === 'latido') {
        await conexion.set('e24:worker:ultimo_latido', new Date().toISOString(), 'EX', 300);
        // Alertas del sistema a la coordinación, una vez al día por alerta (D-84). Si falla, solo se registra.
        try {
          await sistema.avisarCoordinacion();
        } catch (e) {
          log.error(`alertas a la coordinación: no se pudieron encolar (${errorSeguro(e)})`);
        }
      }
      if (trabajo.name === 'asignacion') {
        // Primero confirmación previa y sustituciones (F1-24): un turno sustituido se ofrece en la misma vuelta.
        const p = await sustitucion.procesar();
        if (p.recordatorios || p.autoconfirmados || p.sustituidos) log.info('confirmación previa', { ...p });
        // Más de 15 min sin check-in: alerta a la coordinación y aviso al cliente (F1-25).
        const retrasos = await ejecucion.alertarRetrasos();
        if (retrasos.alertas)
          log.alerta(`check-in: ${retrasos.alertas} turno(s) con retraso sin check-in`, { turnos: retrasos.alertas });
        const r = await asignacion.procesar();
        if (r.vencidas || r.ofrecidas || r.escaladas) log.info('asignación', { ...r });
        // Calificaciones con 7 días desde el fin del servicio sin la otra parte: se publican (F1-28).
        const cal = await calificaciones.publicarVencidas();
        if (cal.publicadas) log.info(`calificaciones publicadas: ${cal.publicadas}`, { publicadas: cal.publicadas });
      }
      if (trabajo.name === 'notificaciones') {
        const r = await notificaciones.procesar();
        if (r.enviadas || r.reintentos || r.fallidas || r.sinDestino) log.info('notificaciones', { ...r });
        if (r.fallidas)
          log.alerta(`notificaciones: ${r.fallidas} aviso(s) sin entregar tras los reintentos`, {
            fallidas: r.fallidas,
          });
      }
      if (trabajo.name === 'conciliacion') {
        const r = await conciliacion.conciliar(ayerHabana(Date.now()));
        const linea = `conciliación ${r.fecha}: ${r.revisados} pago(s), ${r.diferencias} diferencia(s)`;
        if (r.diferencias) log.alerta(linea, { diferencias: r.diferencias });
        else log.info(linea);
      }
      if (trabajo.name === 'copia') {
        try {
          const r = await copias.copiaDiaria();
          const linea = `copia ${r.archivo}: ${r.tablas} tablas, ${r.filas} filas, ${r.bytes} bytes, restauración ${r.restauracion}`;
          if (r.restauracion === 'ok')
            log.info(`${linea}${r.borradas.length ? `, ${r.borradas.length} borrada(s)` : ''}`);
          else log.alerta(`${linea}: ${r.error}`);
        } catch (e) {
          log.alerta(`copia de seguridad: no se pudo hacer (${errorSeguro(e)})`);
        }
      }
    },
    { connection: conexion, concurrency: 1, ...LIMPIEZA_TAREAS },
  );
  // Última vuelta de cada tarea y su resultado, para el estado del sistema en el panel (D-83).
  const anotar = (nombre: string, resultado: ResultadoTarea) =>
    conexion.hset(CLAVE_TAREAS, nombre, JSON.stringify({ en: new Date().toISOString(), resultado })).catch(() => {});
  trabajador.on('completed', (trabajo) => void anotar(trabajo.name, 'ok'));
  trabajador.on('failed', (trabajo, e) => {
    if (trabajo) void anotar(trabajo.name, 'fallida');
    log.error(`tarea ${trabajo?.name ?? '?'} fallida (${errorSeguro(e)})`);
  });
  log.info(`worker ${entorno.version} en marcha`);
  vigilarVersion();
}

/**
 * En el VPS el código vive en /opt/e24/actual (un enlace a la versión instalada). Si el
 * contenedor de la API instala una versión nueva, el worker sale y Docker lo reinicia con ella.
 */
function vigilarVersion(): void {
  const enlace = process.env.E24_ENLACE_ACTUAL ?? '/opt/e24/actual';
  let inicial: string;
  try {
    inicial = realpathSync(enlace);
  } catch {
    return; // en desarrollo no hay enlace
  }
  setInterval(() => {
    try {
      if (realpathSync(enlace) !== inicial) {
        log.info('versión nueva instalada: reinicio el worker');
        process.exit(0);
      }
    } catch {
      /* el enlace se está cambiando: se vuelve a mirar en la siguiente vuelta */
    }
  }, 30_000).unref();
}

arrancar().catch((error: unknown) => {
  log.error(`No pude arrancar el worker: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
