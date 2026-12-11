import { instanteHabana, localHabana } from '@e24/config';

/**
 * Lógica pura del panel (sin React), para probarla sin navegador. El panel no decide nada:
 * la API valida roles, doble factor, precios y transiciones; aquí solo se ordena lo que se ve.
 */

/** Respuesta de /auth/verificar o /auth/entrar que importa para el acceso al panel. */
export interface RespuestaEntrada {
  requiere2fa: boolean;
  tiene2fa: boolean;
}

export type PasoAcceso = 'sin_permiso' | 'codigo_2fa' | 'configurar_2fa';

/** Tras el código de un solo uso: quien no es del personal no entra; el resto pasa por el 2FA. */
export function pasoTrasEntrar(r: RespuestaEntrada): PasoAcceso {
  if (!r.requiere2fa) return 'sin_permiso';
  return r.tiene2fa ? 'codigo_2fa' : 'configurar_2fa';
}

export const ROLES_PANEL = ['coordinador', 'verificador', 'soporte', 'finanzas', 'administrador'] as const;

/** El panel solo se muestra con una sesión de personal abierta con doble factor (lo mismo exige la API). */
export function puedeVerPanel(yo: { roles: readonly string[]; mfa: boolean } | null): boolean {
  return !!yo && yo.mfa && yo.roles.some((r) => (ROLES_PANEL as readonly string[]).includes(r));
}

/** Quién puede dar de alta por teléfono (la API lo vuelve a comprobar). */
export const puedeDarDeAlta = (roles: readonly string[]) => roles.includes('coordinador');

/** Hora de Cuba de un instante ISO, «dd/mm hh:mm». */
export function horaCuba(iso: string): string {
  const l = localHabana(Date.parse(iso));
  const [, mes, dia] = l.fecha.split('-');
  return `${dia}/${mes} ${String(l.hora).padStart(2, '0')}:${String(l.minuto).padStart(2, '0')}`;
}

/** Minutos desde ahora hasta un instante (negativos si ya pasó). */
export function minutosHasta(iso: string, ahora = Date.now()): number {
  return Math.round((Date.parse(iso) - ahora) / 60_000);
}

/** «en 2 h 5 min» / «hace 40 min», corto y en el idioma del panel. */
export function relativo(iso: string, idioma: 'es-CU' | 'en', ahora = Date.now()): string {
  const m = minutosHasta(iso, ahora);
  const abs = Math.abs(m);
  const texto = abs >= 60 ? `${Math.floor(abs / 60)} h ${abs % 60} min` : `${abs} min`;
  if (idioma === 'en') return m >= 0 ? `in ${texto}` : `${texto} ago`;
  return m >= 0 ? `en ${texto}` : `hace ${texto}`;
}

/** Cada cuánto se refresca el monitor (D-37: sondeo corto en vez de conexión abierta). */
export const SEGUNDOS_REFRESCO = 20;

export interface FormularioAlta {
  clienteId: string;
  pacienteId: string;
  motivo: string;
  servicio: string;
  modalidad: 'visita' | 'turno_8' | 'turno_12' | 'turno_24';
  duracionHoras: string;
  /** «AAAA-MM-DDThh:mm» en hora de Cuba (input datetime-local). */
  inicioLocal: string;
  formaPago: 'tarjeta' | 'efectivo';
  preferenciaSexo: 'mujer' | 'hombre' | 'indiferente';
  calle: string;
  numero: string;
  entreCalle1: string;
  entreCalle2: string;
  reparto: string;
  municipio: string;
  provincia: string;
  referencias: string;
}

export const altaVacia = (clienteId = '', pacienteId = ''): FormularioAlta => ({
  clienteId,
  pacienteId,
  motivo: '',
  servicio: 'cuidados_basicos_enfermeria',
  modalidad: 'turno_8',
  duracionHoras: '2',
  inicioLocal: '',
  formaPago: 'tarjeta',
  preferenciaSexo: 'indiferente',
  calle: '',
  numero: '',
  entreCalle1: '',
  entreCalle2: '',
  reparto: '',
  municipio: 'Plaza de la Revolución',
  provincia: 'La Habana',
  referencias: '',
});

/** Instante ISO de una hora local de Cuba «AAAA-MM-DDThh:mm», o null si no es válida. */
export function instanteDeCuba(local: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const hora = Number(m[2]);
  const minuto = Number(m[3]);
  if (hora > 23 || minuto > 59) return null;
  const ms = instanteHabana(m[1]!, hora, minuto);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export type ErrorAlta = 'faltaCliente' | 'faltaPaciente' | 'faltaMotivo' | 'faltaInicio' | 'faltaDireccion';

/** Cuerpo de POST /panel/solicitudes, o la lista de lo que falta para poder enviarlo. */
export function cuerpoAlta(f: FormularioAlta): { cuerpo: object } | { faltan: ErrorAlta[] } {
  const faltan: ErrorAlta[] = [];
  if (!f.clienteId) faltan.push('faltaCliente');
  if (!f.pacienteId) faltan.push('faltaPaciente');
  if (f.motivo.trim().length < 3) faltan.push('faltaMotivo');
  const inicio = instanteDeCuba(f.inicioLocal);
  if (!inicio) faltan.push('faltaInicio');
  if (!f.calle.trim() || !f.entreCalle1.trim() || !f.entreCalle2.trim() || !f.reparto.trim())
    faltan.push('faltaDireccion');
  if (faltan.length) return { faltan };
  const direccion: Record<string, unknown> = {
    calle: f.calle.trim(),
    entreCalles: [f.entreCalle1.trim(), f.entreCalle2.trim()],
    reparto: f.reparto.trim(),
    municipio: f.municipio,
    provincia: f.provincia,
  };
  if (f.numero.trim()) direccion.numero = f.numero.trim();
  if (f.referencias.trim()) direccion.referencia = f.referencias.trim();
  return {
    cuerpo: {
      clienteId: f.clienteId,
      motivo: f.motivo.trim(),
      solicitud: {
        pacienteId: f.pacienteId,
        servicio: f.servicio,
        modalidad: f.modalidad,
        inicio,
        ...(f.modalidad === 'visita' ? { duracionHoras: Number(f.duracionHoras) } : {}),
        lugar: { tipo: 'domicilio', direccion },
        preferenciaSexo: f.preferenciaSexo,
        requisitos: [],
        formaPago: f.formaPago,
      },
    },
  };
}

/** Precio en dólares con dos decimales a partir de centavos. */
export const usd = (centavos: number) => `${(centavos / 100).toFixed(2)} USD`;
