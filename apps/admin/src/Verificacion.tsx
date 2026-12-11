import type { Idioma } from '@e24/config';
import { type ClaveTexto, t } from '@e24/textos';
import { Aviso, Boton, Campo, Selector, Tarjeta } from '@e24/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type Api, ErrorApi } from './api';
import {
  type CandidatoVerificacion,
  type DocumentoExpediente,
  type Expediente,
  type PorVencer,
  cuerpoCambioEstado,
  cuerpoRevision,
  estadosPermitidos,
  horaCuba,
} from './logica';

/* Panel 2 (F1-33): verificación de prestadores. El panel no decide nada: la API valida roles y requisitos. */

const codigoDe = (e: unknown) => (e instanceof ErrorApi ? e.codigo : 'desconocido');

const estadoEnPalabras = (idioma: Idioma, estado: string) => {
  const clave = `panel.estadoPrestador.${estado}` as ClaveTexto;
  const texto = t(idioma, clave);
  return texto === clave ? estado : texto;
};

const siNo = (idioma: Idioma, v: boolean | null | undefined) => t(idioma, v ? 'panel.si' : 'panel.no');

type Mensaje = { tipo: 'exito' | 'peligro'; texto: string } | null;

/** Un documento del expediente: ver por enlace firmado (auditado) y, para quien verifica, aprobar o rechazar. */
export function FilaDocumento({
  api,
  idioma,
  documento,
  puedeRevisar,
  alCambiar,
}: {
  api: Api;
  idioma: Idioma;
  documento: DocumentoExpediente;
  puedeRevisar: boolean;
  alCambiar: () => void;
}) {
  const [nota, setNota] = useState('');
  const [vencimiento, setVencimiento] = useState(documento.vencimiento ?? '');
  const [mensaje, setMensaje] = useState<Mensaje>(null);
  const [ocupado, setOcupado] = useState(false);

  const ver = async () => {
    setMensaje(null);
    try {
      const { url } = await api.pedir<{ url: string }>('GET', `/documentos/${documento.id}/enlace`);
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      setMensaje({ tipo: 'peligro', texto: t(idioma, 'panel.errorApi', { codigo: codigoDe(e) }) });
    }
  };

  const revisar = async (decision: 'aprobado' | 'rechazado') => {
    const cuerpo = cuerpoRevision(decision, nota, vencimiento);
    if (!cuerpo) {
      setMensaje({ tipo: 'peligro', texto: t(idioma, 'panel.fechaInvalida') });
      return;
    }
    setOcupado(true);
    setMensaje(null);
    try {
      await api.pedir('POST', `/documentos/${documento.id}/revision`, cuerpo);
      setMensaje({ tipo: 'exito', texto: t(idioma, 'panel.revisado') });
      alCambiar();
    } catch (e) {
      setMensaje({ tipo: 'peligro', texto: t(idioma, 'panel.errorApi', { codigo: codigoDe(e) }) });
    } finally {
      setOcupado(false);
    }
  };

  return (
    <li>
      <p>
        <strong>{documento.tipo}</strong> · {estadoEnPalabras(idioma, documento.estado)}
        {documento.vencimiento && <> · {t(idioma, 'panel.venceEl', { fecha: documento.vencimiento })}</>}
      </p>
      {documento.nota && <p className="detalle">{documento.nota}</p>}
      {!documento.borrado && (
        <Boton variante="secundario" onClick={() => void ver()}>
          {t(idioma, 'panel.verDocumento')}
        </Boton>
      )}
      {puedeRevisar && !documento.borrado && documento.estado === 'pendiente' && (
        <div className="formulario">
          <Campo etiqueta={t(idioma, 'panel.notaRevision')} value={nota} onChange={(e) => setNota(e.target.value)} />
          <Campo
            etiqueta={t(idioma, 'panel.vencimientoDocumento')}
            inputMode="numeric"
            value={vencimiento}
            onChange={(e) => setVencimiento(e.target.value)}
          />
          <div className="acciones">
            <Boton variante="primario" cargando={ocupado} onClick={() => void revisar('aprobado')}>
              {t(idioma, 'panel.aprobar')}
            </Boton>
            <Boton variante="secundario" cargando={ocupado} onClick={() => void revisar('rechazado')}>
              {t(idioma, 'panel.rechazar')}
            </Boton>
          </div>
        </div>
      )}
      {mensaje && <Aviso tipo={mensaje.tipo}>{mensaje.texto}</Aviso>}
    </li>
  );
}

/** Cambio de estado con motivo obligatorio: sin motivo el panel no envía nada (y la API respondería 400). */
export function FormularioEstado({
  api,
  idioma,
  prestadorId,
  roles,
  alCambiar,
}: {
  api: Api;
  idioma: Idioma;
  prestadorId: string;
  roles: readonly string[];
  alCambiar: () => void;
}) {
  const [estado, setEstado] = useState('');
  const [motivo, setMotivo] = useState('');
  const [entrevistaOk, setEntrevistaOk] = useState(false);
  const [pruebaOk, setPruebaOk] = useState(false);
  const [faltan, setFaltan] = useState<ClaveTexto[]>([]);
  const [mensaje, setMensaje] = useState<Mensaje>(null);
  const [ocupado, setOcupado] = useState(false);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    setMensaje(null);
    const r = cuerpoCambioEstado(estado, motivo, { entrevistaOk, pruebaOk });
    if ('faltan' in r) {
      setFaltan(r.faltan.map((f) => `panel.${f}` as ClaveTexto));
      return;
    }
    setFaltan([]);
    setOcupado(true);
    try {
      await api.pedir('POST', `/prestadores/${prestadorId}/estado`, r.cuerpo);
      setMensaje({ tipo: 'exito', texto: t(idioma, 'panel.estadoCambiado') });
      setMotivo('');
      alCambiar();
    } catch (err) {
      const codigo = codigoDe(err);
      setMensaje({
        tipo: 'peligro',
        texto:
          codigo === 'faltan_requisitos'
            ? t(idioma, 'panel.faltanRequisitos')
            : t(idioma, 'panel.errorApi', { codigo }),
      });
    } finally {
      setOcupado(false);
    }
  };

  return (
    <form className="formulario" onSubmit={enviar} noValidate>
      <Selector
        etiqueta={t(idioma, 'panel.nuevoEstado')}
        value={estado}
        textoVacio="—"
        opciones={estadosPermitidos(roles).map((v) => ({ valor: v, etiqueta: estadoEnPalabras(idioma, v) }))}
        onChange={(e) => setEstado(e.target.value)}
        error={faltan.includes('panel.faltaEstado') ? t(idioma, 'panel.faltaEstado') : undefined}
      />
      <Campo
        etiqueta={t(idioma, 'panel.motivoEstado')}
        value={motivo}
        required
        onChange={(e) => setMotivo(e.target.value)}
        error={faltan.includes('panel.faltaMotivoEstado') ? t(idioma, 'panel.faltaMotivoEstado') : undefined}
      />
      <label className="casilla">
        <input type="checkbox" checked={entrevistaOk} onChange={(e) => setEntrevistaOk(e.target.checked)} />{' '}
        {t(idioma, 'panel.entrevistaOk')}
      </label>
      <label className="casilla">
        <input type="checkbox" checked={pruebaOk} onChange={(e) => setPruebaOk(e.target.checked)} />{' '}
        {t(idioma, 'panel.pruebaOk')}
      </label>
      {mensaje && <Aviso tipo={mensaje.tipo}>{mensaje.texto}</Aviso>}
      <Boton type="submit" variante="primario" cargando={ocupado}>
        {t(idioma, 'panel.cambiarEstado')}
      </Boton>
    </form>
  );
}

/** Expediente de un prestador: datos, documentos y cambio de estado. */
export function VistaExpediente({
  api,
  idioma,
  expediente,
  roles,
  alCambiar,
}: {
  api: Api;
  idioma: Idioma;
  expediente: Expediente;
  roles: readonly string[];
  alCambiar: () => void;
}) {
  const puedeRevisar = roles.includes('verificador');
  return (
    <Tarjeta titulo={t(idioma, 'panel.expediente', { nombre: expediente.nombre })}>
      <p>
        <strong>{t(idioma, 'panel.estadoActual', { estado: estadoEnPalabras(idioma, expediente.estado) })}</strong>
        {expediente.motivoEstado && <> · {expediente.motivoEstado}</>}
      </p>
      <ul className="lista-explicacion">
        <li>
          {expediente.tipo} · {expediente.municipios.join(', ')}
        </li>
        <li>{expediente.servicios.join(', ')}</li>
        {expediente.certificaciones.length > 0 && <li>{expediente.certificaciones.join(', ')}</li>}
        <li>
          {t(idioma, 'panel.codigoConducta')}: {siNo(idioma, expediente.codigoConductaAceptado)} ·{' '}
          {t(idioma, 'panel.antecedentes')}: {siNo(idioma, expediente.antecedentesVerificados)} ·{' '}
          {t(idioma, 'panel.entrevistaOk')}: {siNo(idioma, expediente.entrevistaOk)} · {t(idioma, 'panel.pruebaOk')}:{' '}
          {siNo(idioma, expediente.pruebaOk)}
        </li>
      </ul>
      <h3>{t(idioma, 'panel.documentos')}</h3>
      <p className="detalle">{t(idioma, 'panel.enlaceAyuda')}</p>
      {expediente.documentos.length === 0 ? (
        <p>{t(idioma, 'panel.sinDocumentos')}</p>
      ) : (
        <ul className="lista-explicacion">
          {expediente.documentos.map((d) => (
            <FilaDocumento
              key={`${d.id}-${d.estado}`}
              api={api}
              idioma={idioma}
              documento={d}
              puedeRevisar={puedeRevisar}
              alCambiar={alCambiar}
            />
          ))}
        </ul>
      )}
      {estadosPermitidos(roles).length > 0 && (
        <>
          <h3>{t(idioma, 'panel.cambiarEstado')}</h3>
          <FormularioEstado api={api} idioma={idioma} prestadorId={expediente.id} roles={roles} alCambiar={alCambiar} />
        </>
      )}
    </Tarjeta>
  );
}

/** Pestaña «Verificación»: cola de candidatos, lo que vence pronto y el expediente elegido. */
export function Verificacion({ api, idioma, roles }: { api: Api; idioma: Idioma; roles: readonly string[] }) {
  const [cola, setCola] = useState<CandidatoVerificacion[] | null>(null);
  const [porVencer, setPorVencer] = useState<PorVencer | null>(null);
  const [elegido, setElegido] = useState('');
  const [expediente, setExpediente] = useState<Expediente | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(() => {
    api
      .pedir<CandidatoVerificacion[]>('GET', '/verificacion/cola')
      .then(setCola)
      .catch((e: unknown) => setError(codigoDe(e)));
    api
      .pedir<PorVencer>('GET', '/verificacion/por-vencer?dias=30')
      .then(setPorVencer)
      .catch(() => setPorVencer({ documentos: [], reverificacion: [] }));
  }, [api]);
  useEffect(cargar, [cargar]);

  const abrir = useCallback(
    (id: string) => {
      setElegido(id);
      api
        .pedir<Expediente>('GET', `/prestadores/${id}`)
        .then(setExpediente)
        .catch((e: unknown) => setError(codigoDe(e)));
    },
    [api],
  );
  const recargar = () => {
    cargar();
    if (elegido) abrir(elegido);
  };

  const vacio = porVencer && porVencer.documentos.length === 0 && porVencer.reverificacion.length === 0;
  return (
    <section aria-labelledby="titulo-verificacion">
      <h2 id="titulo-verificacion">{t(idioma, 'panel.verificacion')}</h2>
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      <Tarjeta titulo={t(idioma, 'panel.colaVerificacion')}>
        {!cola && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
        {cola && cola.length === 0 && <p>{t(idioma, 'panel.sinCandidatosVerificacion')}</p>}
        {cola && cola.length > 0 && (
          <ul className="lista-explicacion">
            {cola.map((c) => (
              <li key={c.id}>
                <p>
                  <strong>{c.nombre}</strong> · {c.tipo} · {estadoEnPalabras(idioma, c.estado)} ·{' '}
                  {t(idioma, 'panel.documentosPendientes', { n: String(c.documentosPendientes) })} ·{' '}
                  {horaCuba(c.creadoEn)}
                </p>
                <Boton variante="secundario" onClick={() => abrir(c.id)}>
                  {t(idioma, 'panel.abrirExpediente')}
                </Boton>
              </li>
            ))}
          </ul>
        )}
      </Tarjeta>
      <Tarjeta titulo={t(idioma, 'panel.porVencerTitulo')}>
        {vacio && <p>{t(idioma, 'panel.sinPorVencer')}</p>}
        {porVencer && !vacio && (
          <ul className="lista-explicacion">
            {porVencer.reverificacion.map((p) => (
              <li key={`r-${p.id}`}>
                <strong>{p.nombre}</strong> · {t(idioma, 'panel.reverificarAntes', { fecha: p.reverificarAntes })}{' '}
                <Boton variante="texto" onClick={() => abrir(p.id)}>
                  {t(idioma, 'panel.abrirExpediente')}
                </Boton>
              </li>
            ))}
            {porVencer.documentos.map((d) => (
              <li key={`d-${d.id}`}>
                {d.tipo} · {t(idioma, 'panel.venceEl', { fecha: d.vencimiento })}{' '}
                <Boton variante="texto" onClick={() => abrir(d.prestadorId)}>
                  {t(idioma, 'panel.abrirExpediente')}
                </Boton>
              </li>
            ))}
          </ul>
        )}
      </Tarjeta>
      {expediente && (
        <VistaExpediente
          key={expediente.id}
          api={api}
          idioma={idioma}
          expediente={expediente}
          roles={roles}
          alCambiar={recargar}
        />
      )}
    </section>
  );
}
