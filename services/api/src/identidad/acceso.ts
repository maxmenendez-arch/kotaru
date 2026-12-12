import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FIRMA_TOKENS } from '../db/tokens';
import { type FirmaTokens, type Identidad, ROLES_PERSONAL, type Rol } from './tokens';
import { registro } from '../comun/registro';

/**
 * Control de acceso por defecto CERRADO: cada endpoint debe declarar quién puede usarlo
 * con @Publico(), @Autenticado() o @Roles(...). Un endpoint sin declarar se rechaza.
 */
export type Acceso = { tipo: 'publico' } | { tipo: 'autenticado' } | { tipo: 'roles'; roles: Rol[] };
const CLAVE_ACCESO = 'e24:acceso';

/** Lo declarado para un manejador, con la misma prioridad que la guardia (el método manda sobre la clase). */
export function accesoDeclarado(clase: object, manejador: object): Acceso | undefined {
  return (Reflect.getMetadata(CLAVE_ACCESO, manejador) ?? Reflect.getMetadata(CLAVE_ACCESO, clase)) as
    Acceso | undefined;
}

export const Publico = () => SetMetadata(CLAVE_ACCESO, { tipo: 'publico' } satisfies Acceso);
export const Autenticado = () => SetMetadata(CLAVE_ACCESO, { tipo: 'autenticado' } satisfies Acceso);
export const Roles = (...roles: Rol[]) => SetMetadata(CLAVE_ACCESO, { tipo: 'roles', roles } satisfies Acceso);

interface PeticionConIdentidad {
  headers: Record<string, string | string[] | undefined>;
  identidad?: Identidad;
}

/** Identidad de quien llama (solo en endpoints no públicos). */
export const Yo = createParamDecorator((_: unknown, ctx: ExecutionContext): Identidad => {
  return ctx.switchToHttp().getRequest<PeticionConIdentidad>().identidad!;
});

@Injectable()
export class GuardiaAcceso implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(FIRMA_TOKENS) private readonly firma: FirmaTokens,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    const acceso = this.reflector.getAllAndOverride<Acceso | undefined>(CLAVE_ACCESO, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!acceso) {
      registro('acceso').error(
        `Endpoint sin control de acceso declarado: ${ctx.getClass().name}.${ctx.getHandler().name}`,
      );
      throw new ForbiddenException({ error: 'acceso_no_declarado' });
    }
    if (acceso.tipo === 'publico') return true;

    const peticion = ctx.switchToHttp().getRequest<PeticionConIdentidad>();
    const cabecera = peticion.headers.authorization;
    const token = typeof cabecera === 'string' && cabecera.startsWith('Bearer ') ? cabecera.slice(7) : null;
    const identidad = token ? this.firma.verificar(token) : null;
    if (!identidad) throw new UnauthorizedException({ error: 'no_autenticado' });
    peticion.identidad = identidad;

    if (acceso.tipo === 'roles') {
      const permitidos = acceso.roles.filter((r) => identidad.roles.includes(r));
      if (!permitidos.length) throw new ForbiddenException({ error: 'rol_insuficiente' });
      // Si solo entra por un rol del personal, la sesión tiene que venir con doble factor.
      if (!identidad.mfa && permitidos.every((r) => ROLES_PERSONAL.includes(r))) {
        throw new ForbiddenException({ error: 'requiere_2fa' });
      }
    }
    return true;
  }
}
