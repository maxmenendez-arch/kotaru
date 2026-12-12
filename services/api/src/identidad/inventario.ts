import { RequestMethod, type Type } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { type Acceso, accesoDeclarado } from './acceso';
import { ROLES_PERSONAL } from './tokens';

/**
 * Inventario de rutas de la API con su control de acceso (F1-39, ASVS V4). Se lee de los
 * mismos metadatos que usan Nest y GuardiaAcceso, así que no puede desfasarse del código.
 */
export interface RutaInventario {
  metodo: string;
  ruta: string;
  controlador: string;
  manejador: string;
  acceso: Acceso | undefined;
}

function unir(...partes: (string | undefined)[]): string {
  const limpio = partes
    .flatMap((p) => (p ?? '').split('/'))
    .filter(Boolean)
    .join('/');
  return `/${limpio}`;
}

export function inventarioRutas(controladores: readonly Type[]): RutaInventario[] {
  const rutas: RutaInventario[] = [];
  for (const clase of controladores) {
    const base = Reflect.getMetadata(PATH_METADATA, clase) as string | string[] | undefined;
    const bases = Array.isArray(base) ? base : [base];
    const proto = clase.prototype as Record<string, unknown>;
    for (const nombre of Object.getOwnPropertyNames(proto)) {
      if (nombre === 'constructor') continue;
      const manejador = Object.getOwnPropertyDescriptor(proto, nombre)?.value as object | undefined;
      if (typeof manejador !== 'function') continue;
      const camino = Reflect.getMetadata(PATH_METADATA, manejador) as string | string[] | undefined;
      const metodo = Reflect.getMetadata(METHOD_METADATA, manejador) as RequestMethod | undefined;
      if (camino === undefined || metodo === undefined) continue;
      for (const b of bases) {
        for (const c of Array.isArray(camino) ? camino : [camino]) {
          rutas.push({
            metodo: RequestMethod[metodo],
            ruta: unir(b, c),
            controlador: clase.name,
            manejador: nombre,
            acceso: accesoDeclarado(clase, manejador),
          });
        }
      }
    }
  }
  return rutas.sort((a, b) => a.ruta.localeCompare(b.ruta) || a.metodo.localeCompare(b.metodo));
}

/** Texto corto del acceso: `público`, `con sesión` o la lista de roles. */
export function textoAcceso(acceso: Acceso | undefined): string {
  if (!acceso) return 'SIN DECLARAR';
  if (acceso.tipo === 'publico') return 'público';
  if (acceso.tipo === 'autenticado') return 'con sesión';
  return acceso.roles.join(', ');
}

/** Solo personal (y por tanto con doble factor): ninguno de los roles es de cliente, observador o prestador. */
export function soloPersonal(acceso: Acceso | undefined): boolean {
  return acceso?.tipo === 'roles' && acceso.roles.every((r) => ROLES_PERSONAL.includes(r));
}

/** Rutas con identificador en el camino abiertas a cuentas que no son del personal: necesitan comprobar pertenencia. */
export function necesitaPertenencia(r: RutaInventario): boolean {
  return /:(id|\w+Id)\b/.test(r.ruta) && r.acceso?.tipo !== 'publico' && !soloPersonal(r.acceso);
}
