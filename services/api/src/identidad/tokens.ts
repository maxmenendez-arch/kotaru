import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Token de acceso: JWT HS256 de 15 minutos firmado con E24_SECRETO_JWT. Se implementa a mano
 * (pocas líneas, sin dependencias) y se verifica de forma estricta: algoritmo fijo, emisor,
 * audiencia y caducidad.
 */

export const ROLES = [
  'cliente',
  'observador',
  'prestador',
  'coordinador',
  'verificador',
  'soporte',
  'finanzas',
  'administrador',
] as const;
export type Rol = (typeof ROLES)[number];

export const ROLES_PERSONAL: readonly Rol[] = ['coordinador', 'verificador', 'soporte', 'finanzas', 'administrador'];

export interface Identidad {
  usuarioId: string;
  roles: Rol[];
  /** Familia de sesión (para revocar). */
  sesion: string;
  /** La sesión se abrió con doble factor (obligatorio para usar los roles del personal). */
  mfa: boolean;
}

const EMISOR = 'enfermera24';
const AUDIENCIA = 'e24-api';
export const SEGUNDOS_TOKEN_ACCESO = 15 * 60;

const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
const CABECERA = b64({ alg: 'HS256', typ: 'JWT' });

export class FirmaTokens {
  private readonly clave: Buffer;

  constructor(secreto: string) {
    if (secreto.length < 32) throw new Error('E24_SECRETO_JWT debe tener al menos 32 caracteres');
    this.clave = createHmac('sha256', 'e24-jwt').update(secreto).digest();
  }

  private firmar(datos: string): string {
    return createHmac('sha256', this.clave).update(datos).digest('base64url');
  }

  emitir(identidad: Identidad, ahoraSegundos = Math.floor(Date.now() / 1000)): string {
    const cuerpo = b64({
      iss: EMISOR,
      aud: AUDIENCIA,
      sub: identidad.usuarioId,
      roles: identidad.roles,
      sid: identidad.sesion,
      mfa: identidad.mfa,
      iat: ahoraSegundos,
      exp: ahoraSegundos + SEGUNDOS_TOKEN_ACCESO,
    });
    return `${CABECERA}.${cuerpo}.${this.firmar(`${CABECERA}.${cuerpo}`)}`;
  }

  /** Devuelve la identidad o null si el token no es válido por cualquier motivo. */
  verificar(token: string, ahoraSegundos = Math.floor(Date.now() / 1000)): Identidad | null {
    const partes = token.split('.');
    if (partes.length !== 3) return null;
    const [cabecera, cuerpo, firma] = partes as [string, string, string];
    if (cabecera !== CABECERA) return null; // algoritmo fijo: rechaza «none» y cualquier otro
    const esperada = Buffer.from(this.firmar(`${cabecera}.${cuerpo}`));
    const recibida = Buffer.from(firma);
    if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) return null;
    try {
      const d = JSON.parse(Buffer.from(cuerpo, 'base64url').toString('utf8')) as Record<string, unknown>;
      if (d.iss !== EMISOR || d.aud !== AUDIENCIA) return null;
      if (typeof d.exp !== 'number' || d.exp <= ahoraSegundos) return null;
      if (typeof d.sub !== 'string' || typeof d.sid !== 'string' || !Array.isArray(d.roles)) return null;
      const roles = d.roles.filter((r): r is Rol => (ROLES as readonly string[]).includes(r as string));
      return { usuarioId: d.sub, roles, sesion: d.sid, mfa: d.mfa === true };
    } catch {
      return null;
    }
  }
}
