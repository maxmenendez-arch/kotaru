import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { type Algorithm, hash, verify } from '@node-rs/argon2';
import { createHmac, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { Entorno } from '../config/entorno';
import { ENTORNO, PG_POOL } from '../db/tokens';
import { IdentidadServicio, normalizarDestino, type UsuarioPublico } from './identidad.servicio';
import { esContrasenaComun } from './contrasenas-comunes';
import type { Identidad } from './tokens';

/**
 * Parámetros Argon2id recomendados por OWASP (Password Storage Cheat Sheet): 19 MiB de memoria,
 * 2 iteraciones, 1 hilo. Unos 30-60 ms por intento en el VPS: caro para un atacante, barato para entrar.
 */
export const PARAMETROS_ARGON2 = {
  algorithm: 2 as Algorithm, // Argon2id (enum const del paquete: no existe en tiempo de ejecución)
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

// Mínimo 12 (OWASP ASVS 2.1.1, nivel 2; D-73). Antes 10 (D-28): las ya fijadas siguen sirviendo para entrar.
export const REGLAS_CONTRASENA = { minimo: 12, maximo: 128, intentosFallidos: 5, minutosVentana: 15 } as const;

export const contrasena = z
  .string()
  .min(REGLAS_CONTRASENA.minimo)
  .max(REGLAS_CONTRASENA.maximo)
  // Lista local de formas comunes (A-03, D-75) y al menos 4 caracteres distintos.
  .refine((c) => !esContrasenaComun(c) && new Set(c).size >= 4, { message: 'contrasena_debil' });

export const fijarContrasena = z.object({
  destino: z.string().trim().min(3).max(254),
  codigo: z.string().regex(/^\d{6}$/),
  contrasena,
});
export const entrarConContrasena = z.object({
  identificador: z.string().trim().min(3).max(254),
  contrasena: z.string().min(1).max(REGLAS_CONTRASENA.maximo),
});

/**
 * Contraseña opcional (sobre todo para el personal). Nunca sustituye al doble factor: quien
 * entra con contraseña recibe la misma sesión que con el código de un solo uso, y el personal
 * sigue necesitando /auth/2fa para usar sus roles.
 */
@Injectable()
export class ContrasenaServicio {
  private hashFicticio: Promise<string> | null = null;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENTORNO) private readonly entorno: Entorno,
    private readonly identidad: IdentidadServicio,
  ) {}

  private huella(destino: string): string {
    const clave = this.entorno.E24_SECRETO_JWT ?? 'e24-contrasena';
    return createHmac('sha256', clave).update(`contrasena:${destino}`).digest('base64url').slice(0, 32);
  }

  /** Para que una cuenta sin contraseña tarde lo mismo que una con contraseña incorrecta. */
  private ficticio(): Promise<string> {
    this.hashFicticio ??= hash(randomBytes(16).toString('hex'), PARAMETROS_ARGON2);
    return this.hashFicticio;
  }

  /** Comprueba (y gasta) un código de un solo uso recién pedido para un teléfono o email PROPIO. */
  async comprobarCodigoPropio(yo: Identidad, entrada: string, codigo: string): Promise<void> {
    const destino = normalizarDestino(entrada);
    if (!destino) throw new BadRequestException({ error: 'destino_invalido' });
    const columna = destino.canal === 'sms' ? 'telefono' : 'email';
    const propio = await this.pool.query(`SELECT 1 FROM usuario WHERE id = $1 AND ${columna} = $2`, [
      yo.usuarioId,
      destino.destino,
    ]);
    if (!propio.rows[0]) throw new ForbiddenException({ error: 'destino_ajeno' });
    const r = await this.identidad.verificarCodigo(entrada, codigo);
    if (r.usuario.id !== yo.usuarioId) throw new ForbiddenException({ error: 'destino_ajeno' });
  }

  /** Fijar o cambiar: exige un código de un solo uso recién pedido para un teléfono o email PROPIO. */
  async fijar(yo: Identidad, d: z.infer<typeof fijarContrasena>, ip?: string) {
    await this.comprobarCodigoPropio(yo, d.destino, d.codigo);
    const h = await hash(d.contrasena, PARAMETROS_ARGON2);
    await this.pool.query(
      `INSERT INTO usuario_contrasena (usuario_id, hash) VALUES ($1, $2)
       ON CONFLICT (usuario_id) DO UPDATE SET hash = excluded.hash, actualizada_en = now()`,
      [yo.usuarioId, h],
    );
    await this.pool.query(
      `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, ip) VALUES ($1, $2, 'contrasena_fijada', 'usuario', $4, $3)`,
      [yo.usuarioId, yo.roles[0] ?? 'cliente', ip ?? null, yo.usuarioId],
    );
    return { fijada: true };
  }

  async quitar(yo: Identidad, ip?: string) {
    const r = await this.pool.query('DELETE FROM usuario_contrasena WHERE usuario_id = $1', [yo.usuarioId]);
    if (r.rowCount) {
      await this.pool.query(
        `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, ip) VALUES ($1, $2, 'contrasena_quitada', 'usuario', $4, $3)`,
        [yo.usuarioId, yo.roles[0] ?? 'cliente', ip ?? null, yo.usuarioId],
      );
    }
    return { quitada: !!r.rowCount };
  }

  async tiene(usuarioId: string): Promise<boolean> {
    return !!(await this.pool.query('SELECT 1 FROM usuario_contrasena WHERE usuario_id = $1', [usuarioId])).rows[0];
  }

  /**
   * Entrar con teléfono o email y contraseña. Máximo 5 intentos fallidos por cuenta cada 15 min;
   * el intento se anota ANTES de verificar, así los intentos en paralelo también cuentan.
   * Misma respuesta y tiempo parecido exista o no la cuenta.
   */
  async entrar(identificador: string, clave: string): Promise<UsuarioPublico> {
    const destino = normalizarDestino(identificador);
    if (!destino) throw new UnauthorizedException({ error: 'credenciales_invalidas' });
    const huella = this.huella(destino.destino);
    const fallidos = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM intento_contrasena
        WHERE identificador = $1 AND NOT exito AND creado_en > now() - make_interval(mins => $2)`,
      [huella, REGLAS_CONTRASENA.minutosVentana],
    );
    if (fallidos.rows[0]!.n >= REGLAS_CONTRASENA.intentosFallidos)
      throw new HttpException({ error: 'demasiados_intentos' }, HttpStatus.TOO_MANY_REQUESTS);
    const intento = await this.pool.query<{ id: string }>(
      'INSERT INTO intento_contrasena (identificador) VALUES ($1) RETURNING id',
      [huella],
    );
    const columna = destino.canal === 'sms' ? 'telefono' : 'email';
    const fila = (
      await this.pool.query<UsuarioPublico & { estado: string; hash: string | null }>(
        `SELECT u.id, u.roles, u.idioma, u.estado, c.hash
           FROM usuario u LEFT JOIN usuario_contrasena c ON c.usuario_id = u.id WHERE u.${columna} = $1`,
        [destino.destino],
      )
    ).rows[0];
    const correcta = fila?.hash
      ? await verify(fila.hash, clave).catch(() => false)
      : (await verify(await this.ficticio(), clave).catch(() => false), false);
    if (!correcta || fila!.estado !== 'activo') throw new UnauthorizedException({ error: 'credenciales_invalidas' });
    await this.pool.query('UPDATE intento_contrasena SET exito = true WHERE id = $1', [intento.rows[0]!.id]);
    return { id: fila!.id, roles: fila!.roles, idioma: fila!.idioma };
  }
}
