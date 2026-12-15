import type { Idioma } from '@e24/config';
import { t } from '@e24/textos';
import { Aviso, Boton, Campo, Tarjeta } from '@e24/ui';
import { type FormEvent, useState } from 'react';
import { type Api, ErrorApi, type Sesion } from './api';
import { type PasoAcceso, type RespuestaEntrada, pasoTrasEntrar } from './logica';

type Paso = 'destino' | 'codigo' | PasoAcceso | 'recuperacion';

/**
 * Entrada del personal: código de un solo uso → doble factor (o su configuración la primera vez).
 * Hasta que el 2FA no se completa no hay panel: la API tampoco responde sin él.
 */
export function Acceso({ api, idioma, alEntrar }: { api: Api; idioma: Idioma; alEntrar: () => void }) {
  const [paso, setPaso] = useState<Paso>('destino');
  const [destino, setDestino] = useState('');
  const [codigo, setCodigo] = useState('');
  const [codigo2fa, setCodigo2fa] = useState('');
  const [config, setConfig] = useState<{ secreto: string; uri: string } | null>(null);
  const [recuperacion, setRecuperacion] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [codigoDemo, setCodigoDemo] = useState<string | null>(null);
  /** Vista previa con un destino que no es de prueba: el código no va a llegar (D-114). */
  const [sinCodigoDemo, setSinCodigoDemo] = useState(false);
  const [altaAbierta, setAltaAbierta] = useState(false);
  const [codigoAlta, setCodigoAlta] = useState('');

  const intentar = async (fn: () => Promise<void>) => {
    setOcupado(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ErrorApi ? e.codigo : 'desconocido');
    } finally {
      setOcupado(false);
    }
  };

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    void intentar(async () => {
      if (paso === 'destino' || paso === 'sin_permiso') {
        if (paso === 'sin_permiso') await api.salir();
        // En la vista previa, las direcciones de demo.enfermera24.com reciben el código en pantalla (D-32).
        const r = await api.publica<{ codigoDemo?: string; vistaPrevia?: boolean }>('POST', '/auth/codigo', {
          destino,
          idioma,
        });
        setCodigoDemo(r.codigoDemo ?? null);
        setSinCodigoDemo(!!r.vistaPrevia && !r.codigoDemo);
        setPaso('codigo');
      } else if (paso === 'codigo') {
        const r = await api.publica<Sesion & RespuestaEntrada>('POST', '/auth/verificar', { destino, codigo });
        api.abrir(r);
        const siguiente = pasoTrasEntrar(r);
        setCodigoDemo(null);
        // Sin rol del personal la sesión sigue abierta solo para canjear un código de alta de administrador
        // (D-96); se cierra al cambiar de cuenta.
        if (siguiente === 'configurar_2fa') setConfig(await api.pedir('POST', '/yo/2fa/iniciar'));
        setPaso(siguiente);
      } else if (paso === 'codigo_2fa') {
        api.abrir(await api.pedir<Sesion>('POST', '/auth/2fa', { codigo: codigo2fa }));
        alEntrar();
      } else if (paso === 'configurar_2fa') {
        const r = await api.pedir<Sesion & { codigosRecuperacion: string[] }>('POST', '/yo/2fa/confirmar', {
          codigo: codigo2fa,
        });
        api.abrir(r);
        setRecuperacion(r.codigosRecuperacion);
        setPaso('recuperacion');
      }
    });
  };

  const canjearAlta = (e: FormEvent) => {
    e.preventDefault();
    void intentar(async () => {
      const r = await api.pedir<Sesion & RespuestaEntrada>('POST', '/auth/administrador-inicial', {
        codigo: codigoAlta,
      });
      api.abrir(r);
      setAltaAbierta(false);
      setCodigoAlta('');
      if (r.tiene2fa) setPaso('codigo_2fa');
      else {
        setConfig(await api.pedir('POST', '/yo/2fa/iniciar'));
        setPaso('configurar_2fa');
      }
    });
  };

  return (
    <Tarjeta titulo={t(idioma, 'panel.entrarTitulo')}>
      <p>{t(idioma, 'panel.entrarAyuda')}</p>
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {paso === 'sin_permiso' && <Aviso tipo="atencion">{t(idioma, 'panel.sinPermiso')}</Aviso>}
      {paso === 'codigo' && codigoDemo && (
        <Aviso tipo="info">{t(idioma, 'cliente.codigoDemo', { codigo: codigoDemo })}</Aviso>
      )}
      {paso === 'codigo' && sinCodigoDemo && (
        <Aviso tipo="atencion">{t(idioma, 'cliente.sinCodigoDemo', { dominio: 'demo.enfermera24.com' })}</Aviso>
      )}
      {paso === 'sin_permiso' &&
        (altaAbierta ? (
          <form onSubmit={canjearAlta} className="formulario">
            <Campo
              etiqueta={t(idioma, 'panel.altaAdmin.codigo')}
              ayuda={t(idioma, 'panel.altaAdmin.ayuda')}
              value={codigoAlta}
              onChange={(e) => setCodigoAlta(e.target.value)}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              required
            />
            <Boton type="submit" cargando={ocupado}>
              {t(idioma, 'panel.altaAdmin.activar')}
            </Boton>
          </form>
        ) : (
          <Boton variante="texto" onClick={() => setAltaAbierta(true)}>
            {t(idioma, 'panel.altaAdmin.tengoCodigo')}
          </Boton>
        ))}
      {paso === 'recuperacion' ? (
        <>
          <Aviso tipo="atencion">{t(idioma, 'panel.codigosRecuperacion')}</Aviso>
          <ul className="codigos">
            {recuperacion.map((c) => (
              <li key={c}>
                <code>{c}</code>
              </li>
            ))}
          </ul>
          <Boton onClick={alEntrar}>{t(idioma, 'panel.yaLosGuarde')}</Boton>
        </>
      ) : (
        <form onSubmit={enviar} className="formulario">
          {(paso === 'destino' || paso === 'sin_permiso') && (
            <Campo
              etiqueta={t(idioma, 'acceso.tuTelefonoOEmail')}
              value={destino}
              onChange={(e) => {
                setDestino(e.target.value);
                if (paso === 'sin_permiso') {
                  void api.salir();
                  setAltaAbierta(false);
                  setPaso('destino');
                }
              }}
              autoComplete="username"
              required
            />
          )}
          {paso === 'codigo' && (
            <Campo
              etiqueta={t(idioma, 'acceso.escribeCodigo')}
              ayuda={t(idioma, 'acceso.codigoEnviado')}
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              required
            />
          )}
          {paso === 'configurar_2fa' && config && (
            <div>
              <h3>{t(idioma, 'panel.configurar2fa')}</h3>
              <p>{t(idioma, 'panel.configurar2faAyuda')}</p>
              <p>
                {t(idioma, 'panel.claveSecreta')}: <code className="clave">{config.secreto}</code>
              </p>
              <p>
                <a href={config.uri}>{t(idioma, 'panel.abrirEnApp')}</a>
              </p>
            </div>
          )}
          {(paso === 'codigo_2fa' || paso === 'configurar_2fa') && (
            <Campo
              etiqueta={t(idioma, 'panel.codigo2fa')}
              value={codigo2fa}
              onChange={(e) => setCodigo2fa(e.target.value)}
              autoComplete="one-time-code"
              required
            />
          )}
          <Boton type="submit" cargando={ocupado}>
            {paso === 'destino' || paso === 'sin_permiso'
              ? t(idioma, 'acceso.enviarCodigo')
              : paso === 'codigo'
                ? t(idioma, 'acceso.entrar')
                : t(idioma, 'panel.verificar2fa')}
          </Boton>
          {paso === 'codigo' && (
            <Boton
              variante="texto"
              onClick={() => {
                setPaso('destino');
                setCodigoDemo(null);
                setSinCodigoDemo(false);
              }}
            >
              {t(idioma, 'cliente.otroDestino')}
            </Boton>
          )}
        </form>
      )}
    </Tarjeta>
  );
}
