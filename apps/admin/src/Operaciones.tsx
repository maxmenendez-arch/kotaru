import type { Idioma } from '@e24/config';
import { type ClaveTexto, t } from '@e24/textos';
import { Aviso, Boton, Campo, Selector, Tarjeta } from '@e24/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type Api, ErrorApi } from './api';
import { type FormularioAlta, SEGUNDOS_REFRESCO, altaVacia, cuerpoAlta, horaCuba, relativo, usd } from './logica';

export interface FilaTurno {
  turnoId?: string;
  solicitudId: string;
  servicio: string;
  modalidad: string;
  municipio: string;
  urgente: boolean;
  estado: string;
  inicio: string | null;
  paciente: string;
  telefonoCliente: string | null;
  minutosTarde?: number;
}

export interface DatosMonitor {
  generado: string;
  sinAsignar: FilaTurno[];
  sinConfirmar: FilaTurno[];
  checkinTardio: FilaTurno[];
  llamadasPendientes: FilaTurno[];
  incidenciasAbiertas: { disponible: boolean; elementos: unknown[] };
}

export interface FilaCola extends Omit<FilaTurno, 'solicitudId'> {
  id: string;
  formaPago: string;
  precioCentavos: number;
  turnos: number;
  turnosSinAsignar: number;
}

const estadoLegible = (e: string) => e.replace(/_/g, ' ');

function Fila({ f, idioma, extra }: { f: FilaTurno; idioma: Idioma; extra?: string }) {
  return (
    <li className="fila-monitor">
      <div>
        {f.urgente && <span className="etiqueta etiqueta--urgente">{t(idioma, 'panel.urgente')}</span>}
        <strong>{f.paciente}</strong> · {f.servicio} · {f.modalidad} · {f.municipio}
      </div>
      <div className="detalle">
        {f.inicio && (
          <>
            {horaCuba(f.inicio)} ({relativo(f.inicio, idioma)})
          </>
        )}
        {' · '}
        {estadoLegible(f.estado)}
        {f.telefonoCliente && (
          <>
            {' · '}
            <a href={`tel:${f.telefonoCliente}`}>{f.telefonoCliente}</a>
          </>
        )}
        {extra && (
          <>
            {' '}
            · <strong>{extra}</strong>
          </>
        )}
      </div>
    </li>
  );
}

function Grupo({
  titulo,
  filas,
  idioma,
  extra,
}: {
  titulo: string;
  filas: FilaTurno[];
  idioma: Idioma;
  extra?: (f: FilaTurno) => string | undefined;
}) {
  return (
    <Tarjeta
      titulo={`${titulo} (${filas.length})`}
      nivel={3}
      className={filas.length ? 'grupo grupo--activo' : 'grupo'}
    >
      {filas.length === 0 ? (
        <p className="vacio">{t(idioma, 'panel.nadaAqui')}</p>
      ) : (
        <ul className="lista-monitor">
          {filas.map((f) => (
            <Fila key={f.turnoId ?? f.solicitudId} f={f} idioma={idioma} extra={extra?.(f)} />
          ))}
        </ul>
      )}
    </Tarjeta>
  );
}

/** Vista del monitor (sin estado propio: se puede pintar en pruebas con datos fijos). */
export function VistaMonitor({ datos, idioma }: { datos: DatosMonitor; idioma: Idioma }) {
  return (
    <div className="monitor">
      <Grupo
        titulo={t(idioma, 'panel.checkinTardio')}
        filas={datos.checkinTardio}
        idioma={idioma}
        extra={(f) =>
          f.minutosTarde !== undefined ? t(idioma, 'panel.tarde', { minutos: f.minutosTarde }) : undefined
        }
      />
      <Grupo titulo={t(idioma, 'panel.sinAsignar')} filas={datos.sinAsignar} idioma={idioma} />
      <Grupo titulo={t(idioma, 'panel.sinConfirmar')} filas={datos.sinConfirmar} idioma={idioma} />
      <Grupo titulo={t(idioma, 'panel.llamadasPendientes')} filas={datos.llamadasPendientes} idioma={idioma} />
      <Tarjeta titulo={t(idioma, 'panel.incidenciasAbiertas')} nivel={3} className="grupo">
        {datos.incidenciasAbiertas.disponible ? (
          <p>{datos.incidenciasAbiertas.elementos.length}</p>
        ) : (
          <p className="vacio">{t(idioma, 'panel.incidenciasPronto')}</p>
        )}
      </Tarjeta>
    </div>
  );
}

/** Monitor en «tiempo real»: se refresca cada 20 s mientras la pestaña está visible (D-37). */
export function Monitor({ api, idioma }: { api: Api; idioma: Idioma }) {
  const [datos, setDatos] = useState<DatosMonitor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cargar = useCallback(() => {
    api
      .pedir<DatosMonitor>('GET', '/panel/monitor')
      .then((d) => {
        setDatos(d);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof ErrorApi ? e.codigo : 'desconocido'));
  }, [api]);

  useEffect(() => {
    cargar();
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') cargar();
    }, SEGUNDOS_REFRESCO * 1000);
    const alVolver = () => document.visibilityState === 'visible' && cargar();
    document.addEventListener('visibilitychange', alVolver);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', alVolver);
    };
  }, [cargar]);

  return (
    <section aria-labelledby="titulo-monitor">
      <h2 id="titulo-monitor">{t(idioma, 'panel.monitor')}</h2>
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {datos && (
        <p role="status" className="detalle">
          {t(idioma, 'panel.actualizado', { hora: horaCuba(datos.generado).slice(6), segundos: SEGUNDOS_REFRESCO })}{' '}
          <Boton variante="texto" onClick={cargar}>
            {t(idioma, 'panel.actualizarAhora')}
          </Boton>
        </p>
      )}
      {!datos && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {datos && <VistaMonitor datos={datos} idioma={idioma} />}
    </section>
  );
}

const ESTADOS_FILTRO = [
  'pendiente_pago',
  'buscando',
  'ofertada',
  'asignada',
  'confirmada',
  'en_curso',
  'sin_cobertura',
  'en_disputa',
  'completada',
  'cancelada_cliente',
  'cancelada_plataforma',
];

export function VistaCola({
  filas,
  idioma,
  alVerAsignacion,
}: {
  filas: FilaCola[];
  idioma: Idioma;
  alVerAsignacion?: (solicitudId: string) => void;
}) {
  if (!filas.length) return <p className="vacio">{t(idioma, 'panel.colaVacia')}</p>;
  return (
    <div className="tabla-envoltura">
      <table className="tabla">
        <thead>
          <tr>
            <th scope="col">{t(idioma, 'panel.inicio')}</th>
            <th scope="col">{t(idioma, 'panel.paciente')}</th>
            <th scope="col">{t(idioma, 'panel.servicio')}</th>
            <th scope="col">{t(idioma, 'panel.zona')}</th>
            <th scope="col">{t(idioma, 'panel.filtrarEstado')}</th>
            <th scope="col">{t(idioma, 'panel.precio')}</th>
            <th scope="col">{t(idioma, 'panel.telefono')}</th>
            {alVerAsignacion && <th scope="col">{t(idioma, 'panel.asignacion')}</th>}
          </tr>
        </thead>
        <tbody>
          {filas.map((s) => (
            <tr key={s.id}>
              <td>
                {s.urgente && <span className="etiqueta etiqueta--urgente">{t(idioma, 'panel.urgente')}</span>}{' '}
                {s.inicio ? horaCuba(s.inicio) : '—'}
              </td>
              <td>{s.paciente}</td>
              <td>
                {s.servicio} · {s.modalidad}
                {s.turnosSinAsignar > 0 && s.turnos > 1 && (
                  <div className="detalle">
                    {t(idioma, 'panel.turnosSinAsignar', { n: s.turnosSinAsignar, total: s.turnos })}
                  </div>
                )}
              </td>
              <td>{s.municipio}</td>
              <td>{estadoLegible(s.estado)}</td>
              <td>
                {usd(s.precioCentavos)} · {s.formaPago}
              </td>
              <td>{s.telefonoCliente && <a href={`tel:${s.telefonoCliente}`}>{s.telefonoCliente}</a>}</td>
              {alVerAsignacion && (
                <td>
                  <Boton variante="texto" onClick={() => alVerAsignacion(s.id)}>
                    {t(idioma, 'panel.verAsignacion')}
                  </Boton>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Cola({
  api,
  idioma,
  alVerAsignacion,
}: {
  api: Api;
  idioma: Idioma;
  alVerAsignacion?: (solicitudId: string) => void;
}) {
  const [estado, setEstado] = useState('');
  const [filas, setFilas] = useState<FilaCola[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setFilas(null);
    api
      .pedir<FilaCola[]>('GET', `/panel/cola${estado ? `?estado=${estado}` : ''}`)
      .then(setFilas)
      .catch((e: unknown) => setError(e instanceof ErrorApi ? e.codigo : 'desconocido'));
  }, [api, estado]);
  return (
    <section aria-labelledby="titulo-cola">
      <h2 id="titulo-cola">{t(idioma, 'panel.cola')}</h2>
      <Selector
        etiqueta={t(idioma, 'panel.filtrarEstado')}
        value={estado}
        onChange={(e) => setEstado(e.target.value)}
        opciones={[
          { valor: '', etiqueta: t(idioma, 'panel.todosActivos') },
          ...ESTADOS_FILTRO.map((v) => ({ valor: v, etiqueta: estadoLegible(v) })),
        ]}
      />
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {!filas && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {filas && <VistaCola filas={filas} idioma={idioma} alVerAsignacion={alVerAsignacion} />}
    </section>
  );
}

interface ClienteEncontrado {
  id: string;
  telefono: string | null;
  email: string | null;
  pacientes: Array<{ id: string; nombre: string }>;
}

/** Alta de una solicitud por teléfono en nombre del cliente (solo coordinación). */
export function AltaTelefono({ api, idioma }: { api: Api; idioma: Idioma }) {
  const [busqueda, setBusqueda] = useState('');
  const [cliente, setCliente] = useState<ClienteEncontrado | null>(null);
  const [f, setF] = useState<FormularioAlta>(altaVacia());
  const [faltan, setFaltan] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creada, setCreada] = useState<{ estado: string; precio: { totalCentavos: number } } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const cambiar = <K extends keyof FormularioAlta>(k: K, v: FormularioAlta[K]) => setF((p) => ({ ...p, [k]: v }));

  const buscar = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setCliente(null);
    setCreada(null);
    try {
      const c = await api.pedir<ClienteEncontrado>('GET', `/panel/clientes?destino=${encodeURIComponent(busqueda)}`);
      setCliente(c);
      setF(altaVacia(c.id, c.pacientes[0]?.id ?? ''));
    } catch (err) {
      setError(
        err instanceof ErrorApi && err.estado === 404
          ? 'cliente_no_encontrado'
          : err instanceof ErrorApi
            ? err.codigo
            : 'desconocido',
      );
    }
  };

  const crear = async (e: FormEvent) => {
    e.preventDefault();
    const r = cuerpoAlta(f);
    if ('faltan' in r) {
      setFaltan(r.faltan);
      return;
    }
    setFaltan([]);
    setError(null);
    setOcupado(true);
    try {
      setCreada(await api.pedir('POST', '/panel/solicitudes', r.cuerpo));
    } catch (err) {
      setError(err instanceof ErrorApi ? err.codigo : 'desconocido');
    } finally {
      setOcupado(false);
    }
  };

  const campo = (k: keyof FormularioAlta, etiqueta: ClaveTexto, extra: object = {}) => (
    <Campo
      etiqueta={t(idioma, etiqueta)}
      value={f[k]}
      onChange={(e) => cambiar(k, e.target.value as never)}
      {...extra}
    />
  );

  return (
    <section aria-labelledby="titulo-alta">
      <h2 id="titulo-alta">{t(idioma, 'panel.altaTelefono')}</h2>
      <form onSubmit={buscar} className="formulario formulario--fila">
        <Campo
          etiqueta={t(idioma, 'panel.buscarCliente')}
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          required
        />
        <Boton type="submit" variante="secundario">
          {t(idioma, 'panel.buscar')}
        </Boton>
      </form>
      {error === 'cliente_no_encontrado' ? (
        <Aviso tipo="atencion">{t(idioma, 'panel.clienteNoEncontrado')}</Aviso>
      ) : (
        error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>
      )}
      {creada && (
        <Aviso tipo="exito">
          {t(idioma, 'panel.creada', {
            estado: estadoLegible(creada.estado),
            precio: usd(creada.precio.totalCentavos),
          })}{' '}
          {creada.estado === 'pendiente_pago' && t(idioma, 'panel.creadaTarjeta')}
        </Aviso>
      )}
      {cliente && cliente.pacientes.length === 0 && (
        <Aviso tipo="atencion">{t(idioma, 'panel.clienteSinPacientes')}</Aviso>
      )}
      {cliente && cliente.pacientes.length > 0 && (
        <form onSubmit={crear} className="formulario">
          <p>
            <strong>{cliente.telefono ?? cliente.email}</strong>
          </p>
          <Selector
            etiqueta={t(idioma, 'panel.paciente')}
            value={f.pacienteId}
            onChange={(e) => cambiar('pacienteId', e.target.value)}
            opciones={cliente.pacientes.map((p) => ({ valor: p.id, etiqueta: p.nombre }))}
          />
          {campo('motivo', 'panel.motivoLlamada', { ayuda: t(idioma, 'panel.motivoAyuda'), required: true })}
          <Selector
            etiqueta={t(idioma, 'panel.modalidad')}
            value={f.modalidad}
            onChange={(e) => cambiar('modalidad', e.target.value as FormularioAlta['modalidad'])}
            opciones={['visita', 'turno_8', 'turno_12', 'turno_24'].map((v) => ({
              valor: v,
              etiqueta: estadoLegible(v),
            }))}
          />
          {f.modalidad === 'visita' &&
            campo('duracionHoras', 'panel.duracion', { type: 'number', min: 1, max: 3, step: 0.25 })}
          {campo('inicioLocal', 'panel.inicioCuba', { type: 'datetime-local', required: true })}
          <Selector
            etiqueta={t(idioma, 'panel.formaPago')}
            value={f.formaPago}
            onChange={(e) => cambiar('formaPago', e.target.value as FormularioAlta['formaPago'])}
            opciones={[
              { valor: 'tarjeta', etiqueta: t(idioma, 'pago.tarjeta') },
              { valor: 'efectivo', etiqueta: t(idioma, 'pago.efectivo') },
            ]}
          />
          <Selector
            etiqueta={t(idioma, 'panel.preferencia')}
            value={f.preferenciaSexo}
            onChange={(e) => cambiar('preferenciaSexo', e.target.value as FormularioAlta['preferenciaSexo'])}
            opciones={['indiferente', 'mujer', 'hombre'].map((v) => ({ valor: v, etiqueta: v }))}
          />
          {campo('calle', 'panel.calle', { required: true })}
          {campo('numero', 'panel.numero')}
          {campo('entreCalle1', 'panel.entreCalle1', { required: true })}
          {campo('entreCalle2', 'panel.entreCalle2', { required: true })}
          {campo('reparto', 'panel.reparto', { required: true })}
          {campo('municipio', 'panel.municipio', { required: true })}
          {campo('provincia', 'panel.provincia', { required: true })}
          {campo('referencias', 'panel.referencias')}
          {faltan.length > 0 && (
            <Aviso tipo="atencion">{faltan.map((k) => t(idioma, `panel.${k}` as ClaveTexto)).join(' ')}</Aviso>
          )}
          <Boton type="submit" cargando={ocupado}>
            {t(idioma, 'panel.crearSolicitud')}
          </Boton>
        </form>
      )}
    </section>
  );
}
