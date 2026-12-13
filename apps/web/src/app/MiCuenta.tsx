import type { Idioma } from '@e24/config';
import type { ClaveTexto } from '@e24/textos';
import { Aviso, Boton, Campo, Tarjeta } from '@e24/ui';
import { type FormEvent, useState } from 'react';
import { type Api, ErrorApi } from './api';
import { guardarArchivo } from './BitacoraSolicitud';

/**
 * «Tu cuenta y tus datos» (A-11, D-78, D-79, D-80): descargar los datos propios (`GET /yo/datos`) y
 * darse de baja (`POST /yo/baja`). La app no decide nada: la API comprueba la confirmación y lo que
 * impide la baja (409 con `motivos`). Qué se borra y qué se conserva: pendiente de validación legal.
 */

type T = (clave: ClaveTexto, vars?: Record<string, string | number>) => string;

/** Nombre del archivo que se guarda (el mismo que propone la API en `Content-Disposition`). */
export const ARCHIVO_DATOS = 'enfermera24-mis-datos.json';

export const MOTIVOS_BAJA = [
  'turnos_pendientes',
  'pagos_pendientes',
  'efectivo_pendiente',
  'creditos_pendientes',
  'saldo_pendiente',
] as const;
export type MotivoBaja = (typeof MOTIVOS_BAJA)[number];

/** Los motivos de un 409 `baja_no_permitida` (solo los conocidos; vacío si el error es otro). */
export function motivosBaja(e: unknown): MotivoBaja[] {
  if (!(e instanceof ErrorApi) || e.estado !== 409 || e.codigo !== 'baja_no_permitida') return [];
  const lista = Array.isArray(e.detalle.motivos) ? (e.detalle.motivos as unknown[]) : [];
  return MOTIVOS_BAJA.filter((m) => lista.includes(m));
}

export type ModoBaja = 'contrasena' | 'codigo';
export interface DatosBaja {
  contrasena: string;
  destino: string;
  codigo: string;
}

/** Cuerpo de `POST /yo/baja` (solo uno de los dos modos), o `null` si falta algo. */
export function cuerpoBaja(
  modo: ModoBaja,
  d: DatosBaja,
): { contrasena: string } | { destino: string; codigo: string } | null {
  if (modo === 'contrasena') return d.contrasena ? { contrasena: d.contrasena } : null;
  const destino = d.destino.trim();
  const codigo = d.codigo.replace(/\s/g, '');
  return destino.length >= 3 && /^\d{6}$/.test(codigo) ? { destino, codigo } : null;
}

export function MiCuenta({
  api,
  t,
  idioma,
  error,
  ayudaBaja = 'cuenta.bajaAyuda',
  deBaja,
}: {
  api: Api;
  t: T;
  idioma: Idioma;
  error: (e: unknown) => string;
  ayudaBaja?: ClaveTexto;
  deBaja: () => void;
}) {
  const [aviso, setAviso] = useState<string | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const [motivos, setMotivos] = useState<MotivoBaja[]>([]);
  const [abierta, setAbierta] = useState(false);
  const [modo, setModo] = useState<ModoBaja>('contrasena');
  const [datos, setDatos] = useState<DatosBaja>({ contrasena: '', destino: '', codigo: '' });
  const [codigoEnviado, setCodigoEnviado] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const mostrarError = (e: unknown) => {
    const m = motivosBaja(e);
    setMotivos(m);
    setFallo(m.length ? null : error(e));
  };

  const descargar = async () => {
    setOcupado(true);
    setFallo(null);
    try {
      guardarArchivo(await api.descargar('/yo/datos'), ARCHIVO_DATOS);
      setAviso(t('cuenta.descargado', { archivo: ARCHIVO_DATOS }));
    } catch (e) {
      mostrarError(e);
    } finally {
      setOcupado(false);
    }
  };

  const pedirCodigo = async () => {
    setOcupado(true);
    setFallo(null);
    try {
      await api.publica('POST', '/auth/codigo', { destino: datos.destino.trim(), idioma });
      setCodigoEnviado(true);
    } catch (e) {
      mostrarError(e);
    } finally {
      setOcupado(false);
    }
  };

  const confirmar = async (e: FormEvent) => {
    e.preventDefault();
    const cuerpo = cuerpoBaja(modo, datos);
    if (!cuerpo) return setFallo(t('errores.datos_invalidos'));
    setOcupado(true);
    setFallo(null);
    setMotivos([]);
    try {
      await api.pedir('POST', '/yo/baja', cuerpo);
      // La API ya revocó las sesiones: solo queda olvidar la renovación guardada.
      api.cerrarLocal();
      deBaja();
    } catch (err) {
      mostrarError(err);
    } finally {
      setOcupado(false);
    }
  };

  const campo = (k: keyof DatosBaja) => (ev: { target: { value: string } }) =>
    setDatos((d) => ({ ...d, [k]: ev.target.value }));

  return (
    <Tarjeta titulo={t('cuenta.titulo')} className="cuenta">
      {aviso && <Aviso tipo="exito">{aviso}</Aviso>}
      {fallo && <Aviso tipo="peligro">{fallo}</Aviso>}
      {motivos.length > 0 && (
        <Aviso tipo="atencion">
          {t('cuenta.noSePuede')}
          <ul className="app-motivos">
            {motivos.map((m) => (
              <li key={m}>{t(`cuenta.motivos.${m}`)}</li>
            ))}
          </ul>
        </Aviso>
      )}
      <div className="cuenta-bloque">
        <span className="cuenta-icono" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19h14" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <div className="cuenta-bloque__texto">
          <p>{t('cuenta.descargarAyuda')}</p>
          <Boton variante="secundario" ancho disabled={ocupado} onClick={() => void descargar()}>
            {t('cuenta.descargar')}
          </Boton>
        </div>
      </div>
      {!abierta ? (
        <div className="cuenta-baja">
          <Boton
            variante="secundario"
            ancho
            className="cuenta-baja-boton"
            disabled={ocupado}
            onClick={() => setAbierta(true)}
          >
            {t('cuenta.baja')}
          </Boton>
        </div>
      ) : (
        <form className="app-baja" onSubmit={(ev) => void confirmar(ev)} aria-label={t('cuenta.baja')}>
          <h3>{t('cuenta.baja')}</h3>
          <p>{t(ayudaBaja)}</p>
          <p>
            <strong>{t('cuenta.bajaIrreversible')}</strong>
          </p>
          <fieldset>
            <legend className="app-oculto">{t('cuenta.baja')}</legend>
            <label className="app-opcion">
              <input
                type="radio"
                name="modo-baja"
                checked={modo === 'contrasena'}
                onChange={() => setModo('contrasena')}
              />
              {t('cuenta.conContrasena')}
            </label>
            <label className="app-opcion">
              <input type="radio" name="modo-baja" checked={modo === 'codigo'} onChange={() => setModo('codigo')} />
              {t('cuenta.conCodigo')}
            </label>
          </fieldset>
          {modo === 'contrasena' ? (
            <Campo
              etiqueta={t('cuenta.contrasena')}
              type="password"
              autoComplete="current-password"
              value={datos.contrasena}
              onChange={campo('contrasena')}
            />
          ) : (
            <>
              <Campo
                etiqueta={t('cuenta.destino')}
                autoComplete="username"
                value={datos.destino}
                onChange={campo('destino')}
              />
              <Boton
                variante="secundario"
                disabled={ocupado || datos.destino.trim().length < 3}
                onClick={() => void pedirCodigo()}
              >
                {t('cuenta.pedirCodigo')}
              </Boton>
              {codigoEnviado && <p role="status">{t('cuenta.codigoEnviado')}</p>}
              <Campo
                etiqueta={t('cuenta.codigo')}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={datos.codigo}
                onChange={campo('codigo')}
              />
            </>
          )}
          <Boton type="submit" variante="peligro" ancho disabled={ocupado || !cuerpoBaja(modo, datos)}>
            {t('cuenta.confirmar')}
          </Boton>
          <Boton
            variante="texto"
            ancho
            onClick={() => {
              setAbierta(false);
              setDatos({ contrasena: '', destino: '', codigo: '' });
              setMotivos([]);
              setFallo(null);
            }}
          >
            {t('cuenta.cancelar')}
          </Boton>
        </form>
      )}
    </Tarjeta>
  );
}
