import type { Idioma } from '@e24/config';
import type { ClaveTexto } from '@e24/textos';
import { Aviso, Boton, Campo, PantallaDecision, PasoAPaso, Selector, Tarjeta } from '@e24/ui';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { type Api, ErrorApi } from './api';
import { Seguimiento } from './Seguimiento';
import {
  DURACIONES_VISITA,
  HORAS_TURNO_PLAN,
  type Lugar,
  MODALIDADES,
  MUNICIPIOS,
  type Modalidad,
  PASOS,
  type Pedido,
  type SolicitudAnterior,
  type TramoCancelacion,
  cuerpoCotizacion,
  cuerpoSolicitud,
  fechaHabana,
  importe,
  instanteHabana,
  lineasPolitica,
  pasoListo,
  pedidoNuevo,
  textoLugar,
} from './pedido';

type T = (clave: ClaveTexto, vars?: Record<string, string | number>) => string;

export interface ServicioCatalogo {
  codigo: string;
  nombre: string;
  descripcion: string;
  modalidades: string[];
  admiteUrgente: boolean;
}

export interface PacienteBreve {
  id: string;
  nombre: string;
}

type Efectivo =
  | { disponible: false; motivo: string; variables: Record<string, number> }
  | { disponible: true; requiereLlamada: boolean | null; importes: { moneda: string; importe: number }[] };

export interface Cotizacion {
  urgente: boolean;
  precio: { totalCentavos: number; referenciaCup: number | null };
  formasPago: { tarjeta: { disponible: true }; efectivo: Efectivo };
  politicaCancelacion: TramoCancelacion[];
}

/** Lo que pasa tras confirmar: en tarjeta, la app sale a la pasarela; en efectivo, se queda aquí. */
export type Resultado = { estado: string; requiereLlamada: boolean };

/** Va a la página de pago. Separado para poder probarlo sin navegar. */
export type Navegar = (url: string) => void;
const navegarDeVerdad: Navegar = (url) => window.location.assign(url);

/**
 * Solicitud guiada en cinco pantallas (qué, para quién, cuándo, dónde, revisar y pagar), una
 * decisión por pantalla y el precio cerrado a la vista desde que se sabe el cuándo.
 */
export function Pedir({
  api,
  t,
  idioma,
  pacientes,
  pacienteInicial,
  error: aError,
  cerrar,
  anadirPaciente,
  navegar = navegarDeVerdad,
  pedidoInicial,
  pasoInicial = 0,
}: {
  api: Api;
  t: T;
  idioma: Idioma;
  pacientes: readonly PacienteBreve[];
  pacienteInicial?: string;
  error: (e: unknown) => string;
  cerrar: (hecho?: Resultado) => void;
  anadirPaciente: () => void;
  navegar?: Navegar;
  /** Solo para pruebas y para retomar: el pedido y la pantalla de partida. */
  pedidoInicial?: Pedido;
  pasoInicial?: number;
}) {
  const [p, setP] = useState<Pedido>(() => pedidoInicial ?? pedidoNuevo(pacienteInicial));
  const [paso, setPaso] = useState(pasoInicial);
  const [catalogo, setCatalogo] = useState<ServicioCatalogo[] | null>(null);
  const [cotizacion, setCotizacion] = useState<Cotizacion | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  // El traductor de errores puede cambiar en cada render: se lee por referencia para no repetir peticiones.
  const traducirError = useRef(aError);
  traducirError.current = aError;

  const cambiar = (c: Partial<Pedido>) => setP((x) => ({ ...x, ...c }));
  const cambiarLugar = (c: Partial<Lugar>) => setP((x) => ({ ...x, lugar: { ...x.lugar, ...c } }));
  const ir = (n: number) => {
    setFallo(null);
    setPaso(n);
    window.scrollTo?.(0, 0);
  };

  useEffect(() => {
    let vivo = true;
    api
      .publica<ServicioCatalogo[]>('GET', `/catalogo?idioma=${encodeURIComponent(idioma)}`)
      .then((c) => vivo && setCatalogo(c))
      .catch((e) => vivo && setFallo(traducirError.current(e)));
    return () => {
      vivo = false;
    };
  }, [api, idioma]);

  // Precio al instante: se pide de nuevo cada vez que cambia algo que lo mueve. En el resumen,
  // con sesión, para que el efectivo tenga en cuenta a este cliente.
  const cuerpo = cuerpoCotizacion(p);
  const claveCotizacion = cuerpo ? JSON.stringify(cuerpo) : '';
  const enResumen = PASOS[paso] === 'resumen';
  useEffect(() => {
    if (!claveCotizacion) return setCotizacion(null);
    let vivo = true;
    const datos = JSON.parse(claveCotizacion) as unknown;
    const peticion = enResumen
      ? api.pedir<Cotizacion>('POST', '/solicitudes/formas-pago', datos)
      : api.publica<Cotizacion>('POST', '/solicitudes/cotizar', datos);
    peticion
      .then((c) => {
        if (!vivo) return;
        setCotizacion(c);
        if (!c.formasPago.efectivo.disponible)
          setP((x) => (x.formaPago === 'tarjeta' ? x : { ...x, formaPago: 'tarjeta' }));
      })
      .catch((e) => vivo && setFallo(traducirError.current(e)));
    return () => {
      vivo = false;
    };
  }, [api, claveCotizacion, enResumen]);

  const servicio = catalogo?.find((s) => s.codigo === p.servicio);
  const paciente = pacientes.find((x) => x.id === p.pacienteId);
  const pasos = PASOS.map((x) => t(`pedir.pasos.${x}`));
  const volver = { etiqueta: t('pedir.volver'), alPulsar: () => (paso === 0 ? cerrar() : ir(paso - 1)) };

  const precio = cotizacion && cuerpo && (
    <div className="pedir-precio" role="status" aria-live="polite">
      <strong>{t('pedir.precio', { usd: importe(cotizacion.precio.totalCentavos, idioma) })}</strong>
      {cotizacion.precio.referenciaCup !== null && (
        <span>{t('pedir.precioCup', { cup: cotizacion.precio.referenciaCup.toLocaleString(idioma) })}</span>
      )}
      {cotizacion.urgente && <span>{t('pedir.urgente')}</span>}
    </div>
  );
  const avisoFallo = fallo && <Aviso tipo="peligro">{fallo}</Aviso>;
  const cabecera = (
    <PasoAPaso
      pasos={pasos}
      actual={paso}
      etiqueta={t('pedir.progreso')}
      resumen={t('pedir.pasoDe', { n: paso + 1, total: PASOS.length })}
    />
  );
  const seguir = (listo: boolean) => (
    <Boton type="submit" ancho grande disabled={!listo}>
      {t('pedir.seguir')}
    </Boton>
  );
  const atras = (
    <Boton variante="texto" ancho onClick={volver.alPulsar}>
      {t('pedir.volver')}
    </Boton>
  );
  const enviar = (siguiente: number) => (e: FormEvent) => {
    e.preventDefault();
    ir(siguiente);
  };

  // ——— 1. Qué ———
  if (PASOS[paso] === 'servicio')
    return (
      <div className="pedir">
        {cabecera}
        {avisoFallo}
        {catalogo === null && !fallo && <p role="status">{t('comun.cargando')}</p>}
        {catalogo?.length === 0 && <Aviso tipo="info">{t('pedir.sinServicios')}</Aviso>}
        <PantallaDecision
          pregunta={t('pedir.queNecesita')}
          opciones={(catalogo ?? []).map((s) => ({ valor: s.codigo, etiqueta: s.nombre, detalle: s.descripcion }))}
          seleccionado={p.servicio || undefined}
          alElegir={(codigo) => {
            const s = catalogo?.find((x) => x.codigo === codigo);
            const modalidad =
              p.modalidad && s?.modalidades.includes(p.modalidad)
                ? p.modalidad
                : ((s?.modalidades[0] ?? '') as Modalidad);
            cambiar({ servicio: codigo, modalidad });
            ir(p.pacienteId ? 2 : 1);
          }}
          volver={{ etiqueta: t('pedir.salir'), alPulsar: () => cerrar() }}
        />
      </div>
    );

  // ——— 2. Para quién ———
  if (PASOS[paso] === 'paciente')
    return (
      <div className="pedir">
        {cabecera}
        <PantallaDecision
          pregunta={t('pedir.paraQuien')}
          opciones={[
            ...pacientes.map((x) => ({ valor: x.id, etiqueta: x.nombre })),
            { valor: '', etiqueta: t('pedir.otraPersona'), detalle: t('pedir.otraPersonaDetalle') },
          ]}
          seleccionado={p.pacienteId || undefined}
          alElegir={(id) => {
            if (!id) return anadirPaciente();
            cambiar({ pacienteId: id });
            ir(2);
          }}
          volver={volver}
        />
      </div>
    );

  // ——— 3. Cuándo ———
  if (PASOS[paso] === 'cuando') {
    const modalidades = MODALIDADES.filter((m) => servicio?.modalidades.includes(m) ?? true);
    return (
      <form className="pedir" onSubmit={enviar(3)} noValidate>
        {cabecera}
        <h2>{t('pedir.cuando')}</h2>
        <Selector
          etiqueta={t('pedir.modalidad')}
          value={p.modalidad}
          onChange={(e) => cambiar({ modalidad: e.target.value as Modalidad })}
          opciones={modalidades.map((m) => ({ valor: m, etiqueta: t(`pedir.modalidades.${m}`) }))}
        />
        <Campo
          etiqueta={t('pedir.inicio')}
          type="datetime-local"
          step={900}
          value={p.inicioLocal}
          onChange={(e) => cambiar({ inicioLocal: e.target.value })}
          error={p.inicioLocal && !instanteHabana(p.inicioLocal) ? t('errores.datos_invalidos') : undefined}
        />
        {p.modalidad === 'visita' && (
          <Selector
            etiqueta={t('pedir.duracion')}
            value={String(p.duracionHoras)}
            onChange={(e) => cambiar({ duracionHoras: Number(e.target.value) })}
            opciones={DURACIONES_VISITA.map((h) => ({
              valor: String(h),
              etiqueta: t('pedir.horas', { horas: h.toLocaleString(idioma) }),
            }))}
          />
        )}
        {p.modalidad.startsWith('plan_') && (
          <Selector
            etiqueta={t('pedir.turnoDiario')}
            value={String(p.turnoHoras)}
            onChange={(e) => cambiar({ turnoHoras: Number(e.target.value) as 8 | 12 | 24 })}
            opciones={HORAS_TURNO_PLAN.map((h) => ({ valor: String(h), etiqueta: t('pedir.horas', { horas: h }) }))}
          />
        )}
        {precio ?? (cuerpo && !fallo && <p role="status">{t('pedir.calculando')}</p>)}
        {avisoFallo}
        {seguir(pasoListo(p, 'cuando'))}
        {atras}
      </form>
    );
  }

  // ——— 4. Dónde ———
  if (PASOS[paso] === 'lugar') {
    const l = p.lugar;
    const campo = (k: keyof Lugar) => ({
      value: l[k],
      onChange: (e: { target: { value: string } }) => cambiarLugar({ [k]: e.target.value }),
    });
    const obligatorio = t('cliente.obligatorio');
    return (
      <form className="pedir" onSubmit={enviar(4)} noValidate>
        {cabecera}
        <fieldset className="pedir-lugar">
          <legend>
            <h2>{t('pedir.donde')}</h2>
          </legend>
          <div className="pedir-alternativa" role="radiogroup" aria-label={t('pedir.donde')}>
            {(['domicilio', 'hospital'] as const).map((tipo) => (
              <label key={tipo}>
                <input type="radio" name="tipo" checked={l.tipo === tipo} onChange={() => cambiarLugar({ tipo })} />
                <span>{t(tipo === 'domicilio' ? 'pedir.enCasa' : 'pedir.enHospital')}</span>
              </label>
            ))}
          </div>
          {l.tipo === 'hospital' && (
            <>
              <Campo etiqueta={t('pedir.hospital')} required marcaObligatorio={obligatorio} {...campo('hospital')} />
              <Campo etiqueta={t('pedir.sala')} required marcaObligatorio={obligatorio} {...campo('sala')} />
              <Campo etiqueta={t('pedir.cama')} required marcaObligatorio={obligatorio} {...campo('cama')} />
            </>
          )}
          <Campo
            etiqueta={t('pedir.calle')}
            required
            marcaObligatorio={obligatorio}
            autoComplete="address-line1"
            {...campo('calle')}
          />
          <Campo etiqueta={`${t('pedir.numero')} ${t('cliente.opcional')}`} {...campo('numero')} />
          <Campo etiqueta={`${t('pedir.entreCalle')} ${t('cliente.opcional')}`} {...campo('entre1')} />
          <Campo etiqueta={`${t('pedir.yCalle')} ${t('cliente.opcional')}`} {...campo('entre2')} />
          <Campo etiqueta={`${t('pedir.reparto')} ${t('cliente.opcional')}`} {...campo('reparto')} />
          <Selector
            etiqueta={t('pedir.municipio')}
            required
            marcaObligatorio={obligatorio}
            textoVacio="—"
            opciones={MUNICIPIOS.map((m) => ({ valor: m, etiqueta: m }))}
            {...campo('municipio')}
          />
          <p className="app-ayuda">{t('pedir.soloLaHabana')}</p>
        </fieldset>
        {precio}
        {seguir(pasoListo(p, 'lugar'))}
        {atras}
      </form>
    );
  }

  // ——— 5. Revisar y pagar ———
  const efectivo = cotizacion?.formasPago.efectivo;
  const confirmar = async (e: FormEvent) => {
    e.preventDefault();
    const datos = cuerpoSolicitud(p);
    if (!datos) return;
    setFallo(null);
    setOcupado(true);
    try {
      const s = await api.pedir<{ id: string }>('POST', '/solicitudes', datos);
      const r = await api.pedir<Resultado>('POST', `/solicitudes/${s.id}/confirmar`);
      if (p.formaPago === 'tarjeta') {
        const pago = await api.pedir<{ url: string }>('POST', `/solicitudes/${s.id}/pago`);
        return navegar(pago.url);
      }
      cerrar(r);
    } catch (err) {
      if (err instanceof ErrorApi && err.estado === 401) return cerrar();
      setFallo(aError(err));
    } finally {
      setOcupado(false);
    }
  };
  const inicio = instanteHabana(p.inicioLocal);
  return (
    <form className="pedir" onSubmit={confirmar} noValidate>
      {cabecera}
      <h2>{t('pedir.revisar')}</h2>
      <Tarjeta>
        <dl className="pedir-resumen">
          <dt>{t('pedir.servicio')}</dt>
          <dd>
            {servicio?.nombre}
            {p.modalidad && ` · ${t(`pedir.modalidades.${p.modalidad}`)}`}
          </dd>
          <dt>{t('pedir.para')}</dt>
          <dd>{paciente?.nombre}</dd>
          <dt>{t('pedir.fecha')}</dt>
          <dd>{inicio && fechaHabana(inicio, idioma)}</dd>
          <dt>{t('pedir.lugar')}</dt>
          <dd>{textoLugar(p.lugar)}</dd>
          {p.favoritoId && (
            <>
              <dt>{t('pedir.favorito')}</dt>
              <dd>
                <strong>{p.favoritoNombre}</strong>
                <br />
                <small>{t('pedir.favoritoAyuda', { nombre: p.favoritoNombre })}</small>
              </dd>
            </>
          )}
          <dt>{t('pedir.total')}</dt>
          <dd>
            <strong>
              {cotizacion ? `${importe(cotizacion.precio.totalCentavos, idioma)} USD` : t('pedir.calculando')}
            </strong>
            {cotizacion?.urgente && <> · {t('pedir.urgente')}</>}
          </dd>
        </dl>
        {p.favoritoId && (
          <Boton variante="texto" onClick={() => cambiar({ favoritoId: '', favoritoNombre: '' })}>
            {t('pedir.favoritoQuitar')}
          </Boton>
        )}
      </Tarjeta>
      <Selector
        etiqueta={t('pedir.preferencia')}
        value={p.preferenciaSexo}
        onChange={(e) => cambiar({ preferenciaSexo: e.target.value as Pedido['preferenciaSexo'] })}
        opciones={(['indiferente', 'mujer', 'hombre'] as const).map((v) => ({
          valor: v,
          etiqueta: t(`pedir.preferencias.${v}`),
        }))}
      />
      <fieldset className="pedir-pago">
        <legend>{t('pedir.formaPago')}</legend>
        <label>
          <input
            type="radio"
            name="formaPago"
            checked={p.formaPago === 'tarjeta'}
            onChange={() => cambiar({ formaPago: 'tarjeta' })}
          />
          <span>{t('pago.tarjeta')}</span>
        </label>
        {efectivo?.disponible ? (
          <label>
            <input
              type="radio"
              name="formaPago"
              checked={p.formaPago === 'efectivo'}
              onChange={() => cambiar({ formaPago: 'efectivo' })}
            />
            <span>
              {t('pago.efectivo')}
              <br />
              {efectivo.importes
                .map((i) => t('pago.efectivoImporte', { importe: i.importe.toLocaleString(idioma), moneda: i.moneda }))
                .join(' ')}
              {efectivo.requiereLlamada && (
                <>
                  <br />
                  {t('pago.efectivoLlamada')}
                </>
              )}
            </span>
          </label>
        ) : (
          efectivo && (
            <p className="app-ayuda">{t(`pago.sinEfectivo.${efectivo.motivo}` as ClaveTexto, efectivo.variables)}</p>
          )
        )}
      </fieldset>
      {cotizacion && (
        <section className="pedir-politica" aria-label={t('pedir.politica')}>
          <h3>{t('pedir.politica')}</h3>
          <ul>
            {lineasPolitica(cotizacion.politicaCancelacion).map((l) => (
              <li key={l.clave + JSON.stringify(l.vars)}>{t(l.clave, l.vars)}</li>
            ))}
          </ul>
        </section>
      )}
      {p.formaPago === 'tarjeta' && <Aviso tipo="info">{t('pedir.simulado')}</Aviso>}
      {avisoFallo}
      <Boton type="submit" ancho grande cargando={ocupado} disabled={!cotizacion || !pasoListo(p, 'resumen')}>
        {t(p.formaPago === 'tarjeta' ? 'pedir.confirmarTarjeta' : 'pedir.confirmarEfectivo')}
      </Boton>
      {atras}
    </form>
  );
}

// ——— Vuelta de la pasarela: el resultado lo dice la API, nunca la redirección ———

/** Texto de la vuelta del pago según su estado y si era el servicio o una propina (D-57). */
export function textoPago(estado: string, tipo: string): ClaveTexto {
  if (estado === 'cobrado') return tipo === 'propina' ? 'pedir.pagoPropina' : 'pedir.pagoCobrado';
  const texto: Record<string, ClaveTexto> = {
    fallido: 'pedir.pagoFallido',
    expirado: 'pedir.pagoExpirado',
    pendiente: 'pedir.pagoPendiente',
  };
  return texto[estado] ?? 'pedir.pagoPendiente';
}

export function PagoVuelta({
  api,
  t,
  pagoId,
  error: aError,
  irInicio,
  intervaloMs = 3000,
}: {
  api: Api;
  t: T;
  pagoId: string;
  error: (e: unknown) => string;
  irInicio: () => void;
  intervaloMs?: number;
}) {
  const [estado, setEstado] = useState<string | null>(null);
  const [tipo, setTipo] = useState<string>('servicio');
  const [fallo, setFallo] = useState<string | null>(null);
  const traducirError = useRef(aError);
  traducirError.current = aError;

  useEffect(() => {
    let vivo = true;
    let intentos = 0;
    let reloj: ReturnType<typeof setTimeout> | undefined;
    const mirar = async () => {
      try {
        const r = await api.pedir<{ estado: string; tipo?: string }>('GET', `/pagos/${pagoId}`);
        if (!vivo) return;
        setEstado(r.estado);
        if (r.tipo) setTipo(r.tipo);
        // La notificación de la pasarela puede llegar unos segundos después: se mira unas veces más.
        if (r.estado === 'pendiente' && ++intentos < 5) reloj = setTimeout(() => void mirar(), intervaloMs);
      } catch (e) {
        if (vivo) setFallo(traducirError.current(e));
      }
    };
    void mirar();
    return () => {
      vivo = false;
      clearTimeout(reloj);
    };
  }, [api, pagoId, intervaloMs]);

  return (
    <section className="pedir">
      <h2>{t('pedir.pagoTitulo')}</h2>
      {fallo ? (
        <Aviso tipo="peligro">{fallo}</Aviso>
      ) : estado === null ? (
        <p role="status">{t('pedir.pagoComprobando')}</p>
      ) : (
        <Aviso tipo={estado === 'cobrado' ? 'exito' : estado === 'pendiente' ? 'info' : 'atencion'}>
          {t(textoPago(estado, tipo))}
        </Aviso>
      )}
      <Boton ancho grande onClick={irInicio}>
        {t('pedir.irInicio')}
      </Boton>
    </section>
  );
}

// ——— Tus solicitudes, con su estado ———

export interface SolicitudBreve {
  id: string;
  servicio: string;
  modalidad: string;
  estado: string;
  precioCentavos: number;
  formaPago: string;
  paciente: string;
  inicio: string | null;
}

/** Si el servicio ya no está en el catálogo público, su código en palabras («acompanamiento_cuidado» → «Acompanamiento cuidado»). */
export const nombreLegible = (codigo: string) => {
  const texto = codigo.replace(/_/g, ' ').trim();
  return texto.charAt(0).toLocaleUpperCase() + texto.slice(1);
};

/** Color de la etiqueta de estado (siempre con su texto): en marcha, hecho, atención o cerrado. */
export function grupoEstado(estado: string): 'activo' | 'hecho' | 'atencion' | 'cerrado' {
  if (['buscando', 'ofertada', 'asignada', 'confirmada', 'en_curso'].includes(estado)) return 'activo';
  if (['completada', 'calificada'].includes(estado)) return 'hecho';
  if (['pendiente_pago', 'sin_cobertura', 'en_disputa', 'no_presentado'].includes(estado)) return 'atencion';
  return 'cerrado';
}

export function MisSolicitudes({
  api,
  t,
  idioma,
  solicitudes,
  catalogo,
  error: aError,
  navegar = navegarDeVerdad,
  volverAPedir,
}: {
  api: Api;
  t: T;
  idioma: Idioma;
  solicitudes: readonly SolicitudBreve[];
  catalogo: readonly ServicioCatalogo[];
  error: (e: unknown) => string;
  navegar?: Navegar;
  /** «Volver a pedir a [nombre]» desde el seguimiento (D-55). */
  volverAPedir?: (anterior: SolicitudAnterior, favorito: { prestadorId: string; nombre: string }) => void;
}) {
  const [fallo, setFallo] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const pagar = async (id: string) => {
    setFallo(null);
    setOcupado(id);
    try {
      navegar((await api.pedir<{ url: string }>('POST', `/solicitudes/${id}/pago`)).url);
    } catch (e) {
      setFallo(aError(e));
    } finally {
      setOcupado(null);
    }
  };
  const [siguiendo, setSiguiendo] = useState<string | null>(null);
  const nombreServicio = (codigo: string) => catalogo.find((c) => c.codigo === codigo)?.nombre ?? nombreLegible(codigo);
  if (solicitudes.length === 0) return <p>{t('pedir.sinSolicitudes')}</p>;
  const seguida = solicitudes.find((s) => s.id === siguiendo);
  if (seguida)
    return (
      <Seguimiento
        api={api}
        t={t}
        idioma={idioma}
        solicitudId={seguida.id}
        nombreServicio={nombreServicio(seguida.servicio)}
        volver={() => setSiguiendo(null)}
        error={aError}
        volverAPedir={volverAPedir}
      />
    );
  return (
    <>
      {fallo && <Aviso tipo="peligro">{fallo}</Aviso>}
      <ul className="app-lista pedir-solicitudes">
        {solicitudes.map((s) => (
          <li key={s.id} className="solicitud">
            <div className="solicitud__cabecera">
              <strong className="solicitud__servicio">{nombreServicio(s.servicio)}</strong>
              <span className={`e24-chip pedir-estado pedir-estado--${s.estado} estado--${grupoEstado(s.estado)}`}>
                {t(`estados.${s.estado}` as ClaveTexto)}
              </span>
            </div>
            <p className="solicitud__detalle">
              {s.paciente}
              {s.inicio && ` · ${fechaHabana(s.inicio, idioma)}`}
            </p>
            <p className="solicitud__precio">{importe(s.precioCentavos, idioma)} USD</p>
            {s.estado === 'pendiente_pago' && s.formaPago === 'tarjeta' && (
              <Boton cargando={ocupado === s.id} onClick={() => void pagar(s.id)}>
                {t('pedir.pagar')}
              </Boton>
            )}
            {s.estado !== 'borrador' && s.estado !== 'pendiente_pago' && (
              <Boton variante="secundario" onClick={() => setSiguiendo(s.id)}>
                {t('seguimiento.ver')}
              </Boton>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
