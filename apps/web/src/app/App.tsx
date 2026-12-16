import { CONDICIONES_MEDICAS, type Idioma, marca } from '@e24/config';
import { type ClaveTexto, idiomaPreferido, t as traducir, textoError } from '@e24/textos';
import { Aviso, Boton, Campo, Marca, Selector, Tarjeta } from '@e24/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { almacen, Api, ErrorApi, type Sesion } from './api';
import { iniciales, type Pedido, pagoDeRuta, pasoParaRepetir, pedidoContinuacion, pedidoRepetido } from './pedido';

export { iniciales };
import { MiCuenta } from './MiCuenta';
import { MisSolicitudes, PagoVuelta, Pedir, type Resultado, type ServicioCatalogo, type SolicitudBreve } from './Pedir';
import './app.css';

/** Dominio de las direcciones de demostración (D-32): el código se ve en pantalla solo con ellas. */
export const DOMINIO_DEMO = 'demo.enfermera24.com';

export interface Preferencias {
  idioma: Idioma;
  ahorro: boolean;
}

export function preferenciasIniciales(): Preferencias {
  const idioma = almacen.leer('e24.idioma');
  const ahorro = almacen.leer('e24.ahorro');
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  const ahorroNavegador = Boolean((nav as { connection?: { saveData?: boolean } } | undefined)?.connection?.saveData);
  return {
    idioma: idioma === 'en' || idioma === 'es-CU' ? idioma : idiomaPreferido(nav?.languages),
    ahorro: ahorro === null ? ahorroNavegador : ahorro === '1',
  };
}

type T = (clave: ClaveTexto, vars?: Record<string, string | number>) => string;

const mensajeError = (idioma: Idioma, e: unknown) =>
  e instanceof ErrorApi && e.codigo === 'sin_conexion'
    ? traducir(idioma, 'comun.sinConexion')
    : textoError(idioma, e instanceof ErrorApi ? e.codigo : undefined);

export function App(props: { api?: Api }) {
  // Una sola instancia por pestaña: crearla en cada render perdería el acceso y forzaría
  // renovaciones repetidas (que la API trata como reutilización y cierran la sesión).
  const [api] = useState(() => props.api ?? new Api());
  const [prefs, setPrefs] = useState<Preferencias>(preferenciasIniciales);
  const [dentro, setDentro] = useState(api.conSesion);
  /** Tras darse de baja (D-80): se vuelve a la entrada con el mensaje de despedida. */
  const [despedida, setDespedida] = useState(false);
  // Vuelta de la pasarela de pago: /app/pago/<id>. Tras verlo, se vuelve a /app.
  const [pagoId, setPagoId] = useState(() =>
    typeof window === 'undefined' ? null : pagoDeRuta(window.location.pathname),
  );
  const t: T = (clave, vars) => traducir(prefs.idioma, clave, vars);
  const aError = useCallback((e: unknown) => mensajeError(prefs.idioma, e), [prefs.idioma]);

  const cambiar = (p: Partial<Preferencias>) => {
    const nuevas = { ...prefs, ...p };
    setPrefs(nuevas);
    almacen.escribir('e24.idioma', nuevas.idioma);
    almacen.escribir('e24.ahorro', nuevas.ahorro ? '1' : '0');
  };

  useEffect(() => {
    document.documentElement.lang = prefs.idioma;
  }, [prefs.idioma]);

  return (
    <div className="app-marco" lang={prefs.idioma}>
      <p className="app-previa">{t('comun.vistaPrevia')}</p>
      <header className="app-cabecera">
        <div className="app-cabecera__fila">
          <a href="/app" className="app-cabecera__marca" aria-label={marca.nombre}>
            <Marca />
          </a>
          <button
            type="button"
            className="app-cabecera__idioma"
            onClick={() => cambiar({ idioma: prefs.idioma === 'en' ? 'es-CU' : 'en' })}
            lang={prefs.idioma === 'en' ? 'es' : 'en'}
          >
            {prefs.idioma === 'en' ? 'Español' : 'English'}
          </button>
        </div>
      </header>
      <main className="pagina app">
        {dentro && pagoId ? (
          <PagoVuelta
            api={api}
            t={t}
            pagoId={pagoId}
            error={aError}
            irInicio={() => {
              window.history.replaceState(null, '', '/app');
              setPagoId(null);
            }}
          />
        ) : dentro ? (
          <Inicio
            api={api}
            t={t}
            idioma={prefs.idioma}
            ahorro={prefs.ahorro}
            salir={() => api.salir().then(() => setDentro(false))}
            sesionCaducada={() => setDentro(false)}
            deBaja={() => {
              setDespedida(true);
              setDentro(false);
            }}
          />
        ) : (
          <>
            {despedida && <Aviso tipo="exito">{t('cuenta.hecha')}</Aviso>}
            <Entrar
              api={api}
              t={t}
              idioma={prefs.idioma}
              entrar={() => {
                setDespedida(false);
                setDentro(true);
              }}
            />
          </>
        )}
        <PanelPreferencias prefs={prefs} cambiar={cambiar} t={t} />
        <footer className="app-pie">{t('sitio.pie')}</footer>
      </main>
    </div>
  );
}

function PanelPreferencias({
  prefs,
  cambiar,
  t,
}: {
  prefs: Preferencias;
  cambiar: (p: Partial<Preferencias>) => void;
  t: T;
}) {
  return (
    <section className="app-preferencias" aria-label={`${t('cliente.idioma')} · ${t('cliente.ahorroDatos')}`}>
      <Selector
        etiqueta={t('cliente.idioma')}
        value={prefs.idioma}
        onChange={(e) => cambiar({ idioma: e.target.value as Idioma })}
        opciones={[
          { valor: 'es-CU', etiqueta: 'Español' },
          { valor: 'en', etiqueta: 'English' },
        ]}
      />
      <label className="app-interruptor">
        <input type="checkbox" checked={prefs.ahorro} onChange={(e) => cambiar({ ahorro: e.target.checked })} />
        <span>
          <strong>{t('cliente.ahorroDatos')}</strong>
          <br />
          {t('cliente.ahorroDatosAyuda')}
        </span>
      </label>
    </section>
  );
}

// ——— Entrar con código ———

export function Entrar({ api, t, idioma, entrar }: { api: Api; t: T; idioma: Idioma; entrar: () => void }) {
  const [destino, setDestino] = useState('');
  const [enviado, setEnviado] = useState<{ codigoDemo?: string; vistaPrevia?: boolean } | null>(null);
  const [codigo, setCodigo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const pedirCodigo = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setOcupado(true);
    try {
      const r = await api.publica<{ codigoDemo?: string; vistaPrevia?: boolean }>('POST', '/auth/codigo', {
        destino,
        idioma,
      });
      setEnviado(r);
      setCodigo('');
    } catch (err) {
      setError(mensajeError(idioma, err));
    } finally {
      setOcupado(false);
    }
  };

  const verificar = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setOcupado(true);
    try {
      api.abrir(await api.publica<Sesion>('POST', '/auth/verificar', { destino, codigo: codigo.trim() }));
      entrar();
    } catch (err) {
      setError(mensajeError(idioma, err));
    } finally {
      setOcupado(false);
    }
  };

  if (!enviado)
    return (
      <form onSubmit={pedirCodigo} noValidate className="app-entrar">
        <h1 className="app-titulo">{t('cliente.entrarTitulo')}</h1>
        <p className="app-subtitulo">{t('cliente.entrarAyuda')}</p>
        <Aviso tipo="info">{t('cliente.demoAviso', { dominio: DOMINIO_DEMO })}</Aviso>
        <Campo
          etiqueta={t('acceso.tuTelefonoOEmail')}
          value={destino}
          onChange={(e) => setDestino(e.target.value)}
          autoComplete="username"
          inputMode="email"
          required
          marcaObligatorio={t('cliente.obligatorio')}
          error={error ?? undefined}
        />
        <Boton type="submit" ancho grande cargando={ocupado} disabled={destino.trim().length < 3}>
          {t('acceso.enviarCodigo')}
        </Boton>
      </form>
    );

  return (
    <form onSubmit={verificar} noValidate className="app-entrar">
      <h1 className="app-titulo">{t('acceso.escribeCodigo')}</h1>
      {enviado.vistaPrevia && !enviado.codigoDemo ? (
        <Aviso tipo="atencion">{t('cliente.sinCodigoDemo', { dominio: DOMINIO_DEMO })}</Aviso>
      ) : (
        <p className="app-subtitulo">{t('acceso.codigoEnviado')}</p>
      )}
      {enviado.codigoDemo && <Aviso tipo="info">{t('cliente.codigoDemo', { codigo: enviado.codigoDemo })}</Aviso>}
      <Campo
        etiqueta={t('acceso.escribeCodigo')}
        value={codigo}
        onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))}
        autoComplete="one-time-code"
        inputMode="numeric"
        required
        marcaObligatorio={t('cliente.obligatorio')}
        error={error ?? undefined}
      />
      <Boton type="submit" ancho grande cargando={ocupado} disabled={codigo.length !== 6}>
        {t('acceso.entrar')}
      </Boton>
      <Boton variante="texto" ancho onClick={() => setEnviado(null)}>
        {t('cliente.otroDestino')}
      </Boton>
    </form>
  );
}

// ——— Inicio: personas cuidadas y familia ———

interface Paciente {
  id: string;
  nombre: string;
  anioNacimiento: number | null;
  sexo: string;
}

interface Invitacion {
  id: string;
  paciente: string;
}

function Inicio({
  api,
  t,
  idioma,
  ahorro,
  salir,
  sesionCaducada,
  deBaja,
}: {
  api: Api;
  t: T;
  idioma: Idioma;
  ahorro: boolean;
  salir: () => void;
  sesionCaducada: () => void;
  deBaja: () => void;
}) {
  const [pacientes, setPacientes] = useState<Paciente[] | null>(null);
  const [invitaciones, setInvitaciones] = useState<Invitacion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [anadiendo, setAnadiendo] = useState(false);
  const [editando, setEditando] = useState<string | null>(null);
  const [solicitudes, setSolicitudes] = useState<SolicitudBreve[]>([]);
  const [catalogo, setCatalogo] = useState<ServicioCatalogo[]>([]);
  /** undefined: no se está pidiendo; '' o un id: pidiendo (con la persona ya elegida o no). */
  const [pidiendo, setPidiendo] = useState<string | undefined>(undefined);
  /** «Volver a pedir a [nombre]» (D-55): el pedido ya armado desde una solicitud anterior. */
  const [repetir, setRepetir] = useState<Pedido | null>(null);

  const aError = useCallback((e: unknown) => mensajeError(idioma, e), [idioma]);
  const fallo = useCallback(
    (e: unknown) => {
      if (e instanceof ErrorApi && e.estado === 401) return sesionCaducada();
      setError(mensajeError(idioma, e));
    },
    [idioma, sesionCaducada],
  );

  const cargar = useCallback(async () => {
    try {
      const [p, i, s, c] = await Promise.all([
        api.pedir<Paciente[]>('GET', '/pacientes'),
        api.pedir<Invitacion[]>('GET', '/invitaciones'),
        api.pedir<SolicitudBreve[]>('GET', '/solicitudes'),
        api.publica<ServicioCatalogo[]>('GET', `/catalogo?idioma=${encodeURIComponent(idioma)}`).catch(() => []),
      ]);
      setPacientes(p);
      setInvitaciones(i);
      setSolicitudes(s);
      setCatalogo(c);
      setError(null);
    } catch (e) {
      fallo(e);
    }
  }, [api, fallo, idioma]);

  useEffect(() => {
    void cargar();
    if (ahorro) return;
    // Sin ahorro de datos, la lista se pone al día al volver a la pestaña.
    const alVolver = () => document.visibilityState === 'visible' && void cargar();
    document.addEventListener('visibilitychange', alVolver);
    return () => document.removeEventListener('visibilitychange', alVolver);
  }, [cargar, ahorro]);

  const aceptar = async (inv: Invitacion) => {
    try {
      await api.pedir('POST', `/invitaciones/${inv.id}/aceptar`);
      setAviso(t('cliente.aceptada', { nombre: inv.paciente }));
      await cargar();
    } catch (e) {
      fallo(e);
    }
  };

  if (pidiendo !== undefined || repetir)
    return (
      <Pedir
        api={api}
        t={t}
        idioma={idioma}
        pacientes={pacientes ?? []}
        pacienteInicial={pidiendo || undefined}
        pedidoInicial={repetir ?? undefined}
        pasoInicial={repetir ? pasoParaRepetir(repetir) : 0}
        error={aError}
        anadirPaciente={() => {
          setPidiendo(undefined);
          setRepetir(null);
          setAnadiendo(true);
        }}
        cerrar={(r?: Resultado) => {
          setPidiendo(undefined);
          setRepetir(null);
          if (r)
            setAviso(`${t('pedir.confirmado')} ${t(r.requiereLlamada ? 'pago.efectivoLlamada' : 'pedir.buscando')}`);
          void cargar();
        }}
      />
    );

  return (
    <>
      <section className="app-saludo">
        <h1 className="app-saludo__titulo">{t('cliente.bienvenida')}</h1>
        {pacientes && pacientes.length > 0 && (
          <Boton ancho grande className="app-saludo__accion" onClick={() => setPidiendo('')}>
            {t('pedir.boton')}
          </Boton>
        )}
      </section>
      {aviso && <Aviso tipo="exito">{aviso}</Aviso>}
      {error && (
        <Aviso tipo="peligro">
          {error}{' '}
          <Boton variante="texto" onClick={() => void cargar()}>
            {t('comun.reintentar')}
          </Boton>
        </Aviso>
      )}
      {invitaciones.length > 0 && (
        <Tarjeta titulo={t('cliente.invitaciones')}>
          <ul className="app-lista">
            {invitaciones.map((inv) => (
              <li key={inv.id}>
                <span>{inv.paciente}</span>
                <Boton onClick={() => void aceptar(inv)}>{t('cliente.aceptar')}</Boton>
              </li>
            ))}
          </ul>
        </Tarjeta>
      )}
      <h2 className="app-seccion">{t('cliente.tusPacientes')}</h2>
      {pacientes === null && !error && <p role="status">{t('comun.cargando')}</p>}
      {pacientes?.length === 0 && !anadiendo && <p>{t('cliente.sinPacientes')}</p>}
      {pacientes?.map((p) =>
        editando === p.id ? (
          <FormularioPaciente
            key={p.id}
            api={api}
            t={t}
            idioma={idioma}
            pacienteId={p.id}
            cerrar={(guardado) => {
              setEditando(null);
              if (guardado) {
                setAviso(t('cliente.guardado'));
                void cargar();
              }
            }}
          />
        ) : (
          <TarjetaPaciente
            key={p.id}
            p={p}
            api={api}
            t={t}
            fallo={fallo}
            pedir={() => setPidiendo(p.id)}
            editar={() => setEditando(p.id)}
          />
        ),
      )}
      {anadiendo ? (
        <FormularioPaciente
          api={api}
          t={t}
          idioma={idioma}
          cerrar={(guardado) => {
            setAnadiendo(false);
            if (guardado) {
              setAviso(t('cliente.guardado'));
              void cargar();
            }
          }}
        />
      ) : (
        <Boton variante="secundario" ancho grande onClick={() => setAnadiendo(true)}>
          + {t('cliente.anadirPaciente')}
        </Boton>
      )}
      <h2 className="app-seccion">{t('pedir.tusSolicitudes')}</h2>
      <MisSolicitudes
        api={api}
        t={t}
        idioma={idioma}
        solicitudes={solicitudes}
        catalogo={catalogo}
        error={aError}
        volverAPedir={(anterior, favorito) =>
          setRepetir(
            pedidoRepetido(
              anterior,
              favorito,
              (pacientes ?? []).map((x) => x.id),
            ),
          )
        }
        otraSemana={(anterior, favorito) => {
          const siguiente = pedidoContinuacion(
            anterior,
            favorito,
            (pacientes ?? []).map((x) => x.id),
          );
          if (siguiente) setRepetir(siguiente);
        }}
      />
      <MiCuenta api={api} t={t} idioma={idioma} error={aError} deBaja={deBaja} />
      <Boton variante="texto" ancho onClick={salir}>
        {t('cliente.salir')}
      </Boton>
    </>
  );
}

function TarjetaPaciente({
  p,
  api,
  t,
  fallo,
  pedir,
  editar,
}: {
  p: Paciente;
  api: Api;
  t: T;
  fallo: (e: unknown) => void;
  pedir: () => void;
  editar: () => void;
}) {
  const [destino, setDestino] = useState('');
  const [invitado, setInvitado] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const invitar = async (e: FormEvent) => {
    e.preventDefault();
    setOcupado(true);
    try {
      await api.pedir('POST', `/pacientes/${p.id}/familiares`, { destino });
      setInvitado(true);
      setDestino('');
    } catch (err) {
      fallo(err);
    } finally {
      setOcupado(false);
    }
  };

  return (
    <Tarjeta className="app-paciente">
      <div className="app-paciente__cabecera">
        <span className="app-avatar" aria-hidden="true">
          {iniciales(p.nombre)}
        </span>
        <div>
          <h3 className="app-paciente__nombre">{p.nombre}</h3>
          {p.anioNacimiento && (
            <p className="app-paciente__dato">
              {t('cliente.anioNacimiento')}: {p.anioNacimiento}
            </p>
          )}
        </div>
      </div>
      <Boton ancho grande onClick={pedir}>
        {t('pedir.botonPara', { nombre: p.nombre })}
      </Boton>
      <Boton variante="secundario" ancho onClick={editar}>
        {t('cliente.editar')}
      </Boton>
      <form onSubmit={invitar} noValidate className="app-familia">
        <h4 className="app-familia__titulo">
          <span className="app-familia__icono" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="9" cy="8" r="3.5" />
              <path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5" strokeLinecap="round" />
              <path d="M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.8c2 .7 3.2 2.4 3.5 5.2" strokeLinecap="round" />
            </svg>
          </span>
          {t('cliente.familia')}
        </h4>
        <p className="app-ayuda">{t('cliente.familiaAyuda')}</p>
        <div className="app-familia__fila">
          <Campo
            etiqueta={t('cliente.destinoFamiliar')}
            value={destino}
            onChange={(e) => {
              setDestino(e.target.value);
              setInvitado(false);
            }}
            inputMode="email"
            autoComplete="off"
          />
          <Boton type="submit" variante="secundario" cargando={ocupado} disabled={destino.trim().length < 3}>
            {t('cliente.invitar')}
          </Boton>
        </div>
        {invitado && <Aviso tipo="exito">{t('cliente.invitado')}</Aviso>}
      </form>
    </Tarjeta>
  );
}

const MOVILIDAD = ['autonomo', 'con_ayuda', 'silla_de_ruedas', 'encamado'] as const;

/** Lo que se escribe en el formulario de una persona (todo texto, como llega de los campos). */
export interface FormPaciente {
  nombre: string;
  anio: string;
  sexo: string;
  movilidad: string;
  condiciones: string[];
  otrasCondiciones: string;
  alergias: string;
  medicacion: string;
  notas: string;
}

export const formPacienteVacio = (): FormPaciente => ({
  nombre: '',
  anio: '',
  sexo: '',
  movilidad: '',
  condiciones: [],
  otrasCondiciones: '',
  alergias: '',
  medicacion: '',
  notas: '',
});

/** La ficha como la devuelve `GET /pacientes/:id`. */
export interface FichaPaciente {
  nombre: string;
  anioNacimiento: number | null;
  sexo: string;
  salud: Record<string, unknown> & { movilidad: string };
  contactoEmergencia: { nombre: string; telefono: string; parentesco?: string } | null;
}

/** Del servidor al formulario. Lo que el formulario no enseña (peso, estado general) se conserva aparte. */
export function formDeFicha(f: FichaPaciente): FormPaciente {
  const txt = (k: string) => (typeof f.salud[k] === 'string' ? (f.salud[k] as string) : '');
  return {
    nombre: f.nombre,
    anio: f.anioNacimiento ? String(f.anioNacimiento) : '',
    sexo: f.sexo,
    movilidad: f.salud.movilidad,
    condiciones: Array.isArray(f.salud.condiciones)
      ? (f.salud.condiciones as string[]).filter((c) => (CONDICIONES_MEDICAS as readonly string[]).includes(c))
      : [],
    otrasCondiciones: txt('otrasCondiciones'),
    alergias: txt('alergias'),
    medicacion: txt('medicacion'),
    notas: txt('notas'),
  };
}

/**
 * Cuerpo de `POST /pacientes` o `PUT /pacientes/:id` (D-116). Al editar se manda todo lo que ya había
 * y el formulario no enseña (peso, estado general, contacto de emergencia): el PUT reemplaza la ficha.
 */
export function cuerpoPaciente(f: FormPaciente, anterior?: FichaPaciente | null) {
  const opcional = (k: string, v: string) => (v.trim() ? { [k]: v.trim() } : {});
  const conservado = anterior
    ? Object.fromEntries(
        (['pesoAproximadoKg', 'estadoGeneral'] as const)
          .filter((k) => anterior.salud[k] !== undefined && anterior.salud[k] !== null)
          .map((k) => [k, anterior.salud[k]]),
      )
    : {};
  const condiciones = CONDICIONES_MEDICAS.filter((c) => f.condiciones.includes(c));
  return {
    nombre: f.nombre.trim(),
    ...(f.anio ? { anioNacimiento: Number(f.anio) } : {}),
    sexo: f.sexo,
    salud: {
      ...conservado,
      movilidad: f.movilidad,
      ...(condiciones.length ? { condiciones } : {}),
      ...opcional('otrasCondiciones', f.otrasCondiciones),
      ...opcional('alergias', f.alergias),
      ...opcional('medicacion', f.medicacion),
      ...opcional('notas', f.notas),
    },
    ...(anterior?.contactoEmergencia ? { contactoEmergencia: anterior.contactoEmergencia } : {}),
  };
}

/** Añadir una persona o, con `pacienteId`, editar sus datos (incluidas condiciones y medicación). */
export function FormularioPaciente({
  api,
  t,
  idioma,
  cerrar,
  pacienteId,
  inicial,
}: {
  api: Api;
  t: T;
  idioma: Idioma;
  cerrar: (guardado: boolean) => void;
  pacienteId?: string;
  /** Solo para probar la pantalla sin red: la ficha ya cargada. */
  inicial?: FichaPaciente;
}) {
  const [f, setF] = useState<FormPaciente>(() => (inicial ? formDeFicha(inicial) : formPacienteVacio()));
  const [anterior, setAnterior] = useState<FichaPaciente | null>(inicial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const cargando = !!pacienteId && !anterior && !error;

  useEffect(() => {
    if (!pacienteId || inicial) return;
    let vivo = true;
    api
      .pedir<FichaPaciente>('GET', `/pacientes/${pacienteId}`)
      .then((ficha) => {
        if (!vivo) return;
        setAnterior(ficha);
        setF(formDeFicha(ficha));
      })
      .catch((e: unknown) => vivo && setError(mensajeError(idioma, e)));
    return () => {
      vivo = false;
    };
  }, [api, pacienteId, inicial, idioma]);

  const campo = (k: Exclude<keyof FormPaciente, 'condiciones'>) => ({
    value: f[k],
    onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }),
  });
  const alternar = (c: string) =>
    setF({
      ...f,
      condiciones: f.condiciones.includes(c) ? f.condiciones.filter((x) => x !== c) : [...f.condiciones, c],
    });
  const listo = f.nombre.trim().length >= 2 && f.sexo && f.movilidad && !cargando;

  const guardar = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setOcupado(true);
    try {
      if (pacienteId) await api.pedir('PUT', `/pacientes/${pacienteId}`, cuerpoPaciente(f, anterior));
      else await api.pedir('POST', '/pacientes', cuerpoPaciente(f));
      cerrar(true);
    } catch (err) {
      setError(mensajeError(idioma, err));
    } finally {
      setOcupado(false);
    }
  };

  const obligatorio = t('cliente.obligatorio');
  const opcional = t('cliente.opcional');
  return (
    <form onSubmit={guardar} noValidate className="app-formulario">
      <h2>{pacienteId ? t('cliente.editarPaciente', { nombre: f.nombre || '…' }) : t('cliente.anadirPaciente')}</h2>
      {cargando && <p role="status">{t('comun.cargando')}</p>}
      <Campo
        etiqueta={t('cliente.nombre')}
        required
        marcaObligatorio={obligatorio}
        autoComplete="off"
        {...campo('nombre')}
      />
      <Campo
        etiqueta={`${t('cliente.anioNacimiento')} ${opcional}`}
        inputMode="numeric"
        maxLength={4}
        {...campo('anio')}
      />
      <Selector
        etiqueta={t('cliente.sexo')}
        required
        marcaObligatorio={obligatorio}
        textoVacio="—"
        opciones={(['mujer', 'hombre', 'otro'] as const).map((v) => ({ valor: v, etiqueta: t(`cliente.${v}`) }))}
        {...campo('sexo')}
      />
      <Selector
        etiqueta={t('cliente.movilidad')}
        required
        marcaObligatorio={obligatorio}
        textoVacio="—"
        opciones={MOVILIDAD.map((v) => ({ valor: v, etiqueta: t(`cliente.${v}`) }))}
        {...campo('movilidad')}
      />
      <fieldset className="app-condiciones">
        <legend>
          {t('cliente.condiciones')} {opcional}
        </legend>
        <p className="app-ayuda">{t('cliente.condicionesAyuda')}</p>
        <div className="app-condiciones__lista calificar-etiquetas">
          {CONDICIONES_MEDICAS.map((c) => (
            <label key={c} className="app-condicion calificar-etiqueta">
              <input type="checkbox" checked={f.condiciones.includes(c)} onChange={() => alternar(c)} />{' '}
              {t(`condiciones.${c}` as ClaveTexto)}
            </label>
          ))}
        </div>
      </fieldset>
      <Campo etiqueta={`${t('cliente.otrasCondiciones')} ${opcional}`} maxLength={500} {...campo('otrasCondiciones')} />
      <Campo
        etiqueta={`${t('cliente.medicacion')} ${opcional}`}
        ayuda={t('cliente.medicacionAyuda')}
        maxLength={1000}
        {...campo('medicacion')}
      />
      <Campo etiqueta={`${t('cliente.alergias')} ${opcional}`} maxLength={500} {...campo('alergias')} />
      <Campo etiqueta={`${t('cliente.notas')} ${opcional}`} maxLength={1000} {...campo('notas')} />
      <p className="app-ayuda">{t('cliente.saludCifrada')}</p>
      {error && <Aviso tipo="peligro">{error}</Aviso>}
      <Boton type="submit" ancho grande cargando={ocupado} disabled={!listo}>
        {t('cliente.guardar')}
      </Boton>
      <Boton variante="texto" ancho onClick={() => cerrar(false)}>
        {t('cliente.cancelar')}
      </Boton>
    </form>
  );
}
