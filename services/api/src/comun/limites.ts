import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

/**
 * Límites de frecuencia por grupo de endpoints (D-71). Ventana fija en memoria del proceso:
 * la API corre en un solo contenedor. Se cuenta por IP y, si hay sesión, también por usuario.
 * Los datos móviles de ETECSA salen por pocas IP compartidas (CGNAT), así que el límite por IP
 * es amplio y el fino es por usuario o por destino (los códigos ya tienen el suyo en la base).
 */
export type GrupoLimite = 'codigo' | 'acceso' | 'registro' | 'ofertas' | 'pagos' | 'notificacion_pago' | 'exportacion';

export interface Ventana {
  max: number;
  segundos: number;
}
export interface Politica {
  porIp: Ventana;
  porUsuario?: Ventana;
}
export type Politicas = Record<GrupoLimite, Politica>;

export const POLITICAS: Politicas = {
  // Pedir un código (alta y entrada): además, 3 por destino cada 15 min en IdentidadServicio.
  codigo: { porIp: { max: 60, segundos: 900 } },
  // Verificar código, contraseña, doble factor y renovar: además, intentos por código y por cuenta.
  acceso: { porIp: { max: 120, segundos: 900 } },
  // Solicitudes nuevas, alta de prestador y subida de documentos.
  registro: { porIp: { max: 120, segundos: 3600 }, porUsuario: { max: 20, segundos: 3600 } },
  // Aceptar o rechazar ofertas: un prestador no necesita más de una por segundo.
  ofertas: { porIp: { max: 300, segundos: 60 }, porUsuario: { max: 30, segundos: 60 } },
  // Iniciar un pago o una propina.
  pagos: { porIp: { max: 120, segundos: 600 }, porUsuario: { max: 10, segundos: 600 } },
  // Avisos de la pasarela (firmados y verificados contra su API): solo frena inundaciones.
  notificacion_pago: { porIp: { max: 300, segundos: 60 } },
  // Exportar los datos propios (GET /yo/datos): consulta pesada, no hace falta más de unas pocas por hora.
  exportacion: { porIp: { max: 30, segundos: 3600 }, porUsuario: { max: 5, segundos: 3600 } },
};

const CLAVE_LIMITE = 'e24:limite';
/** Marca un endpoint con su grupo de límite de frecuencia. */
export const LimiteFrecuencia = (grupo: GrupoLimite) => SetMetadata(CLAVE_LIMITE, grupo);

/** Contador de ventana fija. `ahora` en milisegundos para poder probarlo sin esperar. */
export class ContadorVentanas {
  private readonly cuentas = new Map<string, { n: number; fin: number }>();
  private llamadas = 0;

  constructor(private readonly maxClaves = 50_000) {}

  /** Suma una petición; devuelve los segundos que faltan si se pasa del límite, o null si cabe. */
  contar(clave: string, v: Ventana, ahora: number): number | null {
    if (++this.llamadas % 1000 === 0 || this.cuentas.size > this.maxClaves) this.purgar(ahora);
    let c = this.cuentas.get(clave);
    if (!c || c.fin <= ahora) {
      c = { n: 0, fin: ahora + v.segundos * 1000 };
      this.cuentas.set(clave, c);
    }
    c.n += 1;
    return c.n > v.max ? Math.max(1, Math.ceil((c.fin - ahora) / 1000)) : null;
  }

  get tamano(): number {
    return this.cuentas.size;
  }

  private purgar(ahora: number): void {
    for (const [k, c] of this.cuentas) if (c.fin <= ahora) this.cuentas.delete(k);
  }
}

export const POLITICAS_LIMITE = Symbol('POLITICAS_LIMITE');
/** null = límites apagados (pruebas que no los ejercitan). */
export type ConfigLimites = Politicas | null;

interface PeticionLimitada {
  ip?: string;
  identidad?: { usuarioId: string };
}
interface RespuestaConCabeceras {
  header(nombre: string, valor: string): unknown;
}

/** Va después de GuardiaAcceso: así sabe quién llama. La clave nunca lleva datos personales. */
@Injectable()
export class GuardiaLimites implements CanActivate {
  private readonly contador = new ContadorVentanas();

  constructor(
    private readonly reflector: Reflector,
    @Inject(POLITICAS_LIMITE) private readonly politicas: ConfigLimites,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (!this.politicas) return true;
    const grupo = this.reflector.getAllAndOverride<GrupoLimite | undefined>(CLAVE_LIMITE, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!grupo) return true;
    const politica = this.politicas[grupo];
    const http = ctx.switchToHttp();
    const peticion = http.getRequest<PeticionLimitada>();
    const ahora = Date.now();

    let espera = this.contador.contar(`${grupo}|ip|${peticion.ip ?? '?'}`, politica.porIp, ahora);
    const usuario = peticion.identidad?.usuarioId;
    if (espera === null && politica.porUsuario && usuario) {
      espera = this.contador.contar(`${grupo}|u|${usuario}`, politica.porUsuario, ahora);
    }
    if (espera === null) return true;
    http.getResponse<RespuestaConCabeceras>().header('Retry-After', String(espera));
    throw new HttpException(
      { error: 'demasiadas_peticiones', reintentarEnSegundos: espera },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
