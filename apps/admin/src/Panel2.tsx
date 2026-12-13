import type { Idioma } from '@e24/config';
import { type ClaveTexto, t } from '@e24/textos';
import { Aviso, Boton, Campo, Selector, Tarjeta } from '@e24/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type Api, ErrorApi } from './api';
import {
  type TurnoExplicado,
  cuerpoAsignacion,
  elegiblesAMano,
  esFlag,
  esUuid,
  grupoRespuesta,
  horaCuba,
  tasaDesdeTexto,
  textoRespuesta,
} from './logica';

/* Panel 2 (F1-33): explicación de cada asignación, asignación manual con motivo y configuración. */

const codigoDe = (e: unknown) => (e instanceof ErrorApi ? e.codigo : 'desconocido');

const descarte = (idioma: Idioma, motivo: string) => {
  const clave = `panel.descarte.${motivo}` as ClaveTexto;
  const texto = t(idioma, clave);
  return texto === clave ? motivo : texto;
};

/** Explicación de un turno: estado, candidatos en orden con su índice, descartes con motivo y ofertas. */
export function VistaTurnoExplicado({ turno, idioma }: { turno: TurnoExplicado; idioma: Idioma }) {
  const nombre = (id: string) => turno.nombres[id] ?? id.slice(0, 8);
  const ultima = turno.evaluaciones.at(-1);
  return (
    <>
      <p>
        {turno.prestadorId ? (
          <strong>
            {t(idioma, 'panel.asignadoA', { nombre: nombre(turno.prestadorId) })}
            {turno.manual && <span className="etiqueta"> {t(idioma, 'panel.marcaManual')}</span>}
          </strong>
        ) : (
          <strong>{t(idioma, 'panel.sinAsignarAun')}</strong>
        )}
      </p>
      {turno.escaladoEn && (
        <Aviso tipo="atencion">{t(idioma, 'panel.escalado', { motivo: turno.motivoEscalado ?? '—' })}</Aviso>
      )}
      {ultima && (
        <>
          <p className="detalle">
            {t(idioma, 'panel.evaluacion', {
              hora: horaCuba(ultima.evaluadoEn),
              modo: ultima.modo,
              mediana: ultima.mediana ?? '—',
              semilla: String(ultima.semilla),
            })}
          </p>
          <h4>{t(idioma, 'panel.candidatos')}</h4>
          {ultima.orden.length ? (
            <ol className="lista-explicacion explicacion-filas explicacion-filas--orden">
              {ultima.orden.map((c) => (
                <li key={c.prestadorId}>
                  <strong className="explicacion__nombre">{nombre(c.prestadorId)}</strong>
                  <span className="explicacion__datos">
                    {t(idioma, 'panel.indice', {
                      indice: Math.round(c.indice * 100) / 100,
                      horas: Math.round(c.horasVentana * 10) / 10,
                    })}
                    {c.distanciaKm !== null &&
                      ` · ${t(idioma, 'panel.distancia', { km: Math.round(c.distanciaKm * 10) / 10 })}`}
                  </span>
                  {(c.esFavorito || c.nuevoConMediana || c.turnoConsumido) && (
                    <span className="explicacion__marcas">
                      {c.esFavorito && (
                        <span className="e24-chip estado-panel estado-panel--hecho">{t(idioma, 'panel.favorito')}</span>
                      )}
                      {c.nuevoConMediana && (
                        <span className="e24-chip estado-panel estado-panel--activo">
                          {t(idioma, 'panel.nuevoMediana')}
                        </span>
                      )}
                      {c.turnoConsumido && (
                        <span className="e24-chip estado-panel estado-panel--cerrado">
                          {t(idioma, 'panel.turnoConsumido')}
                        </span>
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p className="vacio">{t(idioma, 'panel.sinCandidatos')}</p>
          )}
          {ultima.descartes.length > 0 && (
            <>
              <h4>{t(idioma, 'panel.descartados')}</h4>
              <ul className="lista-explicacion explicacion-filas explicacion-filas--descartes">
                {ultima.descartes.map((d) => (
                  <li key={d.prestadorId}>
                    <strong className="explicacion__nombre">{nombre(d.prestadorId)}</strong>
                    <span className="explicacion__datos">{d.motivos.map((m) => descarte(idioma, m)).join(', ')}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <h4>{t(idioma, 'panel.ofertas')}</h4>
      {turno.ofertas.length ? (
        <ol className="lista-explicacion explicacion-filas explicacion-filas--ofertas">
          {turno.ofertas.map((o) => (
            <li key={`${o.prestadorId}-${o.orden}`}>
              <strong className="explicacion__nombre">{nombre(o.prestadorId)}</strong>
              <span className="explicacion__datos">{horaCuba(o.enviadaEn)}</span>
              <span className="explicacion__marcas">
                <span className={`e24-chip estado-panel estado-panel--${grupoRespuesta(o.respuesta)}`}>
                  {o.respuesta
                    ? textoRespuesta(idioma, o.respuesta, o.motivo)
                    : t(idioma, 'panel.respuestaPendiente', { hora: horaCuba(o.venceEn) })}
                </span>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="vacio">{t(idioma, 'panel.sinOfertas')}</p>
      )}
    </>
  );
}

/** Asignación manual: el botón no envía nada sin motivo, y la API tampoco lo acepta (400). */
export function FormularioManual({
  api,
  idioma,
  turno,
  alAsignar,
}: {
  api: Api;
  idioma: Idioma;
  turno: TurnoExplicado;
  alAsignar: () => void;
}) {
  const elegibles = elegiblesAMano(turno);
  const [prestadorId, setPrestadorId] = useState('');
  const [motivo, setMotivo] = useState('');
  const [faltan, setFaltan] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const r = cuerpoAsignacion(prestadorId, motivo);
    if ('faltan' in r) {
      setFaltan(r.faltan);
      return;
    }
    setFaltan([]);
    setOcupado(true);
    try {
      await api.pedir('POST', `/turnos/${turno.turnoId}/asignar`, r.cuerpo);
      alAsignar();
    } catch (err) {
      setError(codigoDe(err));
    } finally {
      setOcupado(false);
    }
  };

  return (
    <form className="formulario" onSubmit={(e) => void enviar(e)} noValidate>
      <h4>{t(idioma, 'panel.asignarAMano')}</h4>
      <p className="detalle">{t(idioma, 'panel.asignarAyuda')}</p>
      <Selector
        etiqueta={t(idioma, 'panel.prestadorElegido')}
        value={prestadorId}
        onChange={(e) => setPrestadorId(e.target.value)}
        textoVacio="—"
        opciones={elegibles.map((p) => ({ valor: p.id, etiqueta: p.nombre }))}
        error={faltan.includes('faltaPrestador') ? t(idioma, 'panel.faltaPrestador') : undefined}
      />
      <Campo
        etiqueta={t(idioma, 'panel.motivoManual')}
        ayuda={t(idioma, 'panel.motivoManualAyuda')}
        value={motivo}
        onChange={(e) => setMotivo(e.target.value)}
        required
        minLength={5}
        maxLength={500}
        error={faltan.includes('faltaMotivoManual') ? t(idioma, 'panel.faltaMotivoManual') : undefined}
      />
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      <Boton type="submit" variante="primario" cargando={ocupado}>
        {t(idioma, 'panel.asignar')}
      </Boton>
    </form>
  );
}

/** Pestaña «Asignación»: busca una solicitud por su identificador (o llega desde la cola). */
export function Asignacion({
  api,
  idioma,
  puedeAsignar,
  solicitudInicial = '',
}: {
  api: Api;
  idioma: Idioma;
  puedeAsignar: boolean;
  solicitudInicial?: string;
}) {
  const [id, setId] = useState(solicitudInicial);
  const [turnos, setTurnos] = useState<TurnoExplicado[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState(false);

  const cargar = useCallback(
    async (solicitud: string) => {
      setError(null);
      setTurnos(null);
      if (!esUuid(solicitud)) {
        setError('solicitud_no_encontrada');
        return;
      }
      try {
        setTurnos(await api.pedir<TurnoExplicado[]>('GET', `/solicitudes/${solicitud.trim()}/asignacion`));
      } catch (err) {
        setError(codigoDe(err));
      }
    },
    [api],
  );

  useEffect(() => {
    if (solicitudInicial) void cargar(solicitudInicial);
  }, [cargar, solicitudInicial]);

  return (
    <section aria-labelledby="titulo-asignacion">
      <h2 id="titulo-asignacion">{t(idioma, 'panel.explicacionTitulo')}</h2>
      <form
        className="formulario formulario--fila"
        onSubmit={(e) => {
          e.preventDefault();
          setAviso(false);
          void cargar(id);
        }}
      >
        <Campo etiqueta={t(idioma, 'panel.solicitudId')} value={id} onChange={(e) => setId(e.target.value)} />
        <Boton type="submit" variante="secundario">
          {t(idioma, 'panel.ver')}
        </Boton>
      </form>
      {aviso && <Aviso tipo="exito">{t(idioma, 'panel.asignadoOk')}</Aviso>}
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {turnos?.map((turno) => (
        <Tarjeta
          key={turno.turnoId}
          titulo={t(idioma, 'panel.turnoDe', { inicio: horaCuba(turno.inicio), fin: horaCuba(turno.fin) })}
        >
          <VistaTurnoExplicado turno={turno} idioma={idioma} />
          {puedeAsignar && !turno.prestadorId && (
            <FormularioManual
              api={api}
              idioma={idioma}
              turno={turno}
              alAsignar={() => {
                setAviso(true);
                void cargar(id);
              }}
            />
          )}
        </Tarjeta>
      ))}
    </section>
  );
}

interface Entrada {
  clave: string;
  valor: unknown;
  version: number;
  modificadoEn: string;
}

/** Una clave de configuración: tasa con su campo, flags como interruptor y el resto como JSON validado por la API. */
function EditorClave({
  api,
  idioma,
  entrada,
  editable,
  alGuardar,
}: {
  api: Api;
  idioma: Idioma;
  entrada: Entrada;
  editable: boolean;
  alGuardar: (e: Entrada) => void;
}) {
  const esTasa = entrada.clave === 'moneda.tasa_cup';
  const inicial = esTasa
    ? String((entrada.valor as { cupPorUsd: number | null }).cupPorUsd ?? '')
    : JSON.stringify(entrada.valor, null, 2);
  const [texto, setTexto] = useState(inicial);
  const [mensaje, setMensaje] = useState<{ tipo: 'exito' | 'peligro'; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const guardar = async (valor: unknown) => {
    setOcupado(true);
    setMensaje(null);
    try {
      const nueva = await api.pedir<Entrada>('PUT', `/configuracion/${encodeURIComponent(entrada.clave)}`, {
        valor,
        version: entrada.version,
      });
      alGuardar(nueva);
      setMensaje({ tipo: 'exito', texto: t(idioma, 'panel.guardado', { version: nueva.version }) });
    } catch (err) {
      const conflicto = err instanceof ErrorApi && err.estado === 409;
      setMensaje({
        tipo: 'peligro',
        texto: conflicto ? t(idioma, 'panel.conflicto') : t(idioma, 'panel.errorApi', { codigo: codigoDe(err) }),
      });
    } finally {
      setOcupado(false);
    }
  };

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (esTasa) {
      const valor = tasaDesdeTexto(texto);
      if (!valor) return setMensaje({ tipo: 'peligro', texto: t(idioma, 'panel.tasaInvalida') });
      return void guardar(valor);
    }
    try {
      void guardar(JSON.parse(texto));
    } catch {
      setMensaje({ tipo: 'peligro', texto: t(idioma, 'panel.jsonInvalido') });
    }
  };

  const pie = t(idioma, 'panel.versionDe', { version: entrada.version, fecha: horaCuba(entrada.modificadoEn) });

  if (esFlag(entrada.clave)) {
    const activo = entrada.valor === true;
    return (
      <li className="fila-flag">
        {/* D-106: la clave en su fila, el estado en una etiqueta con texto y la versión en gris debajo. */}
        <span className="fila-flag__texto">
          <span className="fila-flag__clave">
            <code>{entrada.clave}</code>{' '}
            <span className={`e24-chip estado-panel estado-panel--${activo ? 'hecho' : 'cerrado'}`}>
              {t(idioma, activo ? 'panel.activado' : 'panel.desactivado')}
            </span>
          </span>
          <span className="detalle">{pie}</span>
        </span>
        {editable && (
          <Boton variante="secundario" cargando={ocupado} onClick={() => void guardar(!activo)}>
            {t(idioma, activo ? 'panel.desactivar' : 'panel.activar')}
          </Boton>
        )}
        {mensaje && <Aviso tipo={mensaje.tipo}>{mensaje.texto}</Aviso>}
      </li>
    );
  }

  return (
    <form className="formulario" onSubmit={enviar} noValidate>
      {esTasa ? (
        <Campo
          etiqueta={t(idioma, 'panel.tasaCup')}
          ayuda={t(idioma, 'panel.tasaAyuda')}
          inputMode="decimal"
          value={texto}
          readOnly={!editable}
          onChange={(e) => setTexto(e.target.value)}
        />
      ) : (
        <label className="campo-json">
          <code>{entrada.clave}</code>
          <textarea
            value={texto}
            readOnly={!editable}
            spellCheck={false}
            rows={Math.min(14, texto.split('\n').length)}
            onChange={(e) => setTexto(e.target.value)}
          />
        </label>
      )}
      <p className="detalle">{pie}</p>
      {mensaje && <Aviso tipo={mensaje.tipo}>{mensaje.texto}</Aviso>}
      {editable && (
        <Boton type="submit" variante="primario" cargando={ocupado}>
          {t(idioma, 'panel.guardar')}
        </Boton>
      )}
    </form>
  );
}

/** Pestaña «Configuración»: la ve coordinación, finanzas y administración; solo la administración cambia. */
export function Configuracion({ api, idioma, editable }: { api: Api; idioma: Idioma; editable: boolean }) {
  const [entradas, setEntradas] = useState<Entrada[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .pedir<Entrada[]>('GET', '/configuracion')
      .then(setEntradas)
      .catch((e: unknown) => setError(codigoDe(e)));
  }, [api]);
  const reemplazar = (nueva: Entrada) =>
    setEntradas((prev) => prev?.map((e) => (e.clave === nueva.clave ? nueva : e)) ?? prev);

  const tasa = entradas?.find((e) => e.clave === 'moneda.tasa_cup');
  const flags = entradas?.filter((e) => esFlag(e.clave)) ?? [];
  const reglas = entradas?.filter((e) => !esFlag(e.clave) && e.clave !== 'moneda.tasa_cup') ?? [];
  return (
    <section aria-labelledby="titulo-configuracion">
      <h2 id="titulo-configuracion">{t(idioma, 'panel.configuracion')}</h2>
      {!editable && <p className="detalle">{t(idioma, 'panel.soloLectura')}</p>}
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {!entradas && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {tasa && (
        <Tarjeta titulo={t(idioma, 'panel.tasaCup')}>
          <EditorClave
            key={tasa.clave}
            api={api}
            idioma={idioma}
            entrada={tasa}
            editable={editable}
            alGuardar={reemplazar}
          />
        </Tarjeta>
      )}
      {flags.length > 0 && (
        <Tarjeta titulo={t(idioma, 'panel.flags')}>
          <ul className="lista-flags">
            {flags.map((e) => (
              <EditorClave
                key={e.clave}
                api={api}
                idioma={idioma}
                entrada={e}
                editable={editable}
                alGuardar={reemplazar}
              />
            ))}
          </ul>
        </Tarjeta>
      )}
      {reglas.length > 0 && (
        <Tarjeta titulo={t(idioma, 'panel.reglas')}>
          <p className="detalle">{t(idioma, 'panel.reglasAyuda')}</p>
          <div className="reglas-config">
            {reglas.map((e) => (
              <EditorClave
                key={e.clave}
                api={api}
                idioma={idioma}
                entrada={e}
                editable={editable}
                alGuardar={reemplazar}
              />
            ))}
          </div>
        </Tarjeta>
      )}
    </section>
  );
}
