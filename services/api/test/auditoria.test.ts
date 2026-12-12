import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import {
  OCULTO,
  enmascarar,
  enmascararIp,
  filtroAuditoria,
  rangoValido,
  resumenHash,
} from '../src/auditoria/auditoria';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;

describe('auditoría: reglas puras', () => {
  it('tapa las claves sensibles a cualquier profundidad y deja lo demás', () => {
    expect(
      enmascarar({
        telefono: '+5351234567',
        motivo: 'llamó la hija',
        cliente: { email: 'a@b.cu', nombre: 'Ana', direccionTexto: 'Calle 23' },
        lista: [{ documentoNumero: '123' }, 4],
        notaSalud: null,
        importeCentavos: 7550,
      }),
    ).toEqual({
      telefono: OCULTO,
      motivo: 'llamó la hija',
      cliente: { email: OCULTO, nombre: 'Ana', direccionTexto: OCULTO },
      lista: [{ documentoNumero: OCULTO }, 4],
      notaSalud: null,
      importeCentavos: 7550,
    });
    expect(enmascarar(null)).toBeNull();
    expect(enmascarar('texto')).toBe('texto');
    expect(enmascarar([1, 'a'])).toEqual([1, 'a']);
  });

  it('IP a medias, hash corto, rango y filtros', () => {
    expect(enmascararIp('200.55.143.10')).toBe('200.55.x.x');
    expect(enmascararIp('::ffff:10.0.0.7')).toBe('10.0.x.x');
    expect(enmascararIp('2001:db8:85a3::8a2e:370:7334')).toBe('2001:db8:…');
    expect(enmascararIp(null)).toBeNull();
    expect(enmascararIp('raro')).toBe(OCULTO);
    expect(resumenHash(Buffer.from('abcdef0123456789', 'hex'))).toBe('abcdef012345');
    expect(resumenHash(null)).toBeNull();
    expect(rangoValido({ desde: '2027-01-02T00:00:00Z', hasta: '2027-01-01T00:00:00Z' })).toBe(false);
    expect(rangoValido({ desde: '2027-01-01T00:00:00Z' })).toBe(true);
    expect(filtroAuditoria.safeParse({ limite: '20', antesDe: '9', entidad: 'reembolso' }).success).toBe(true);
    expect(filtroAuditoria.safeParse({ limite: '500' }).success).toBe(false);
    expect(filtroAuditoria.safeParse({ entidad: "x' OR 1=1" }).success).toBe(false);
    expect(filtroAuditoria.safeParse({ otra: 'cosa' }).success).toBe(false);
  });
});

describe.skipIf(!url)('auditoría en el panel (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};

  const pedir = (ruta: string, quien?: string) =>
    app.inject({
      method: 'GET',
      url: `/api/v1${ruta}`,
      headers: quien ? { authorization: `Bearer ${t[quien]}` } : {},
    });

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 's'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const usuarios: Array<[string, string[], boolean]> = [
      ['admin', ['administrador'], true],
      ['adminSin2fa', ['administrador'], false],
      ['finanzas', ['finanzas'], true],
      ['coord', ['coordinador'], true],
    ];
    let n = 0;
    for (const [nombre, roles, mfa] of usuarios) {
      const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, telefono) VALUES ($1, $2) RETURNING id', [
        roles,
        `+53514400${String(n++).padStart(2, '0')}`,
      ]);
      id[nombre] = r.rows[0]!.id;
      t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, roles as never, { mfa })).acceso;
    }
    const entrada = (accion: string, entidad: string, entidadId: string, nuevo: unknown, ip: string | null = null) =>
      pool.query(
        `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_nuevo, ip)
         VALUES ($1, 'coordinador', $2, $3, $4, $5::jsonb, $6)`,
        [id.coord, accion, entidad, entidadId, JSON.stringify(nuevo), ip],
      );
    await entrada(
      'alta_por_telefono',
      'solicitud',
      's-1',
      { clienteId: 'c-1', motivo: 'llamó', telefono: '+5351111111' },
      '200.55.143.10',
    );
    await entrada('asignacion_manual', 'turno', 't-1', { prestadorId: 'p-1', motivo: 'urgente' });
    await entrada('pedir', 'reembolso', 'r-1', { importeCentavos: 7550 });
    await entrada('aprobar', 'reembolso', 'r-1', { nota: 'conforme' });
    await entrada('liquidar', 'liquidacion', 'a-1', { prestadorId: 'p-1', pagadoCentavos: 12000 });
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('solo administración y con doble factor', async () => {
    expect((await pedir('/auditoria')).statusCode).toBe(401);
    expect((await pedir('/auditoria', 'finanzas')).statusCode).toBe(403);
    expect((await pedir('/auditoria', 'coord')).statusCode).toBe(403);
    const sin2fa = await pedir('/auditoria', 'adminSin2fa');
    expect(sin2fa.statusCode).toBe(403);
    expect(sin2fa.json().error).toBe('requiere_2fa');
    expect((await pedir('/auditoria/opciones', 'finanzas')).statusCode).toBe(403);
  });

  it('lista de la más reciente a la más antigua, con datos sensibles tapados y la cadena íntegra', async () => {
    const r = await pedir('/auditoria', 'admin');
    expect(r.statusCode).toBe(200);
    const { elementos, siguiente } = r.json();
    expect(siguiente).toBeNull();
    expect(elementos.map((e: { accion: string }) => e.accion)).toEqual([
      'liquidar',
      'aprobar',
      'pedir',
      'asignacion_manual',
      'alta_por_telefono',
    ]);
    const alta = elementos[4];
    expect(alta).toMatchObject({
      actorId: id.coord,
      actorRol: 'coordinador',
      entidad: 'solicitud',
      entidadId: 's-1',
      valorAnterior: null,
      valorNuevo: { clienteId: 'c-1', motivo: 'llamó', telefono: OCULTO },
      ip: '200.55.x.x',
      hashAnterior: null,
      integra: true,
    });
    expect(alta.hash).toMatch(/^[0-9a-f]{12}$/);
    expect(JSON.stringify(elementos)).not.toContain('+5351111111');
    expect(elementos.every((e: { integra: boolean }) => e.integra)).toBe(true);
    expect(elementos[3].hashAnterior).toBe(alta.hash);
  });

  it('filtros y páginas', async () => {
    const reembolsos = (await pedir('/auditoria?entidad=reembolso', 'admin')).json();
    expect(reembolsos.elementos.map((e: { accion: string }) => e.accion)).toEqual(['aprobar', 'pedir']);
    expect((await pedir('/auditoria?accion=liquidar', 'admin')).json().elementos).toHaveLength(1);
    expect((await pedir('/auditoria?entidadId=t-1', 'admin')).json().elementos[0].accion).toBe('asignacion_manual');
    expect((await pedir(`/auditoria?actor=${id.admin}`, 'admin')).json().elementos).toHaveLength(0);
    expect(
      (await pedir('/auditoria?desde=2000-01-01T00:00:00Z&hasta=2000-01-02T00:00:00Z', 'admin')).json().elementos,
    ).toEqual([]);

    const p1 = (await pedir('/auditoria?limite=2', 'admin')).json();
    expect(p1.elementos).toHaveLength(2);
    expect(p1.siguiente).toBe(p1.elementos[1].id);
    const p2 = (await pedir(`/auditoria?limite=2&antesDe=${p1.siguiente}`, 'admin')).json();
    expect(p2.elementos.map((e: { accion: string }) => e.accion)).toEqual(['pedir', 'asignacion_manual']);
    const p3 = (await pedir(`/auditoria?limite=2&antesDe=${p2.siguiente}`, 'admin')).json();
    expect(p3.elementos.map((e: { accion: string }) => e.accion)).toEqual(['alta_por_telefono']);
    expect(p3.siguiente).toBeNull();

    expect((await pedir('/auditoria?desde=2027-01-02T00:00:00Z&hasta=2027-01-01T00:00:00Z', 'admin')).statusCode).toBe(
      400,
    );
    expect((await pedir('/auditoria?limite=0', 'admin')).statusCode).toBe(400);
    expect((await pedir('/auditoria?entidad=Mal-Nombre', 'admin')).statusCode).toBe(400);
  });

  it('opciones para los filtros', async () => {
    const r = await pedir('/auditoria/opciones', 'admin');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({
      entidades: ['liquidacion', 'reembolso', 'solicitud', 'turno'],
      acciones: ['alta_por_telefono', 'aprobar', 'asignacion_manual', 'liquidar', 'pedir'],
    });
  });
});
