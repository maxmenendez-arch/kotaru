import { CONDICIONES_MEDICAS, type Idioma, localHabana as localHabanaConfig } from '@e24/config';
import { idiomaPreferido, t as traducir, textoError, type ClaveTexto } from '@e24/textos';
import { randomUUID } from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import { getLocales } from 'expo-localization';
import * as SecureStore from 'expo-secure-store';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  accionTurno,
  codigoCheckinValido,
  resumenCheckoutValido,
  turnosPorCerrar,
  type AccionTurno,
} from './acciones-turno';
import { agruparAgenda, type DiaAgenda, nombreServicio, type TurnoAgenda } from './agenda';
import {
  alternar,
  CAPACIDADES,
  cuerpoAlta,
  type FasePrestador,
  faseDe,
  faltaEnAlta,
  type FormularioAlta,
  formularioAltaVacio,
  MUNICIPIOS,
  serviciosPorTipo,
} from './alta';
import {
  type CampoOpciones,
  datosEntrada,
  type Formulario,
  formularioInicial,
  MEDIDAS,
  type Medida,
  OPCIONES,
  TIPOS_RAPIDOS,
  type TipoRapido,
  ultimaMedicacion,
} from './bitacora';
import {
  confirmarAntesDe,
  confirmarTurno,
  dejarTurno,
  detalleCancelacionValido,
  MOTIVOS_CANCELACION,
  type MotivoCancelacion,
  penalizaCancelacion,
  puedeConfirmar,
  puedeDejar,
} from './confirmacion';
import { Api, CuerpoBinario, ErrorApi, type Sesion } from './api';
import {
  descripcionValida,
  DESCRIPCION_MAX,
  EMERGENCIAS_SIN_RED,
  enviarSos,
  idLocalNuevo,
  plazoRespuestaHoras,
  puedeReportar,
  puedeSos,
  reportarIncidencia,
  suspendeOtraParte,
  TIPOS_INCIDENCIA,
  type Emergencias,
  type TipoIncidencia,
} from './incidencias';
import {
  claveDia,
  cruzaMedianoche,
  cuerpoSemana,
  DIAS,
  excepcionesVigentes,
  excepcionNueva,
  franjaNueva,
  horasSemana,
  problemasSemana,
  semanaCambiada,
  semanaDeApi,
  textoExcepcion,
  textoFranja,
  type Franja,
  type ProblemaExcepcion,
  type ResumenDisponibilidad,
} from './disponibilidad';
import type { ColaAbierta } from './cola-cifrada';
import {
  AVISOS_GRAVES,
  avisoAntecedentesUrgente,
  avisosDocumentos,
  documentosEnPantalla,
  hoyHabana,
  problemaSubida,
  rutaSubida,
  textoTamano,
  TIPOS_DOCUMENTO,
  type Aviso,
  type DocumentoEnPantalla,
  type PerfilPropio,
  requisitosPendientes,
  situacionAntecedentes,
  type TipoDocumento,
} from './documentos';
import { abrirColaDelDispositivo } from './cola-dispositivo';
import {
  archivoComprobante,
  compararConMedia,
  fechaHabana,
  hayAnterior,
  haySiguiente,
  liquidacionesEnOrden,
  mesHabana,
  moverMes,
  nombreMes,
  rutaComprobante,
  rutaGanancias,
  textoHoras,
  usd,
  type GananciasMes,
  type LiquidacionPropia,
} from './ganancias';
import {
  ARCHIVO_DATOS,
  cuerpoBaja,
  motivosBaja,
  RUTA_BAJA,
  RUTA_DATOS,
  type DatosBaja,
  type ModoBaja,
  type MotivoBaja,
} from './cuenta';
import { guardarJson, guardarPdf } from './guardar-pdf';
import { cuentaAtras, MOTIVOS_RECHAZO, ofertasVigentes, type MotivoRechazo, type Oferta } from './ofertas';
import { almacenEnMemoria, almacenTolerante, type AlmacenSeguro } from './sesion';
import {
  claveEstado,
  ColaSincronizacion,
  MONEDAS_EFECTIVO,
  type MonedaEfectivo,
  resumir,
  type Operacion,
  type TipoOperacion,
} from './sincronizacion';
import {
  claveSexo,
  conMayuscula,
  esEstadoTurno,
  fechaEnPalabras,
  grupoDocumento,
  type GrupoEtiqueta,
  grupoEstadoTurno,
  grupoExcepcion,
} from './presentacion';
import { tema } from './tema';

// En la web (enfermera24.com/prestador, D-117) la API está en el mismo origen; en el teléfono, la pública.
const BASE = process.env.EXPO_PUBLIC_API_URL ?? (Platform.OS === 'web' ? '/api/v1' : 'https://enfermera24.com/api/v1');

/** Keystore/Keychain en el teléfono; en el simulador web, solo memoria (nunca localStorage). */
function almacenDelDispositivo(): AlmacenSeguro {
  if (Platform.OS === 'web') return almacenEnMemoria();
  return almacenTolerante({
    leer: (c) => SecureStore.getItemAsync(c),
    escribir: (c, v) => (v === null ? SecureStore.deleteItemAsync(c) : SecureStore.setItemAsync(c, v)),
  });
}

type T = (clave: ClaveTexto, variables?: Record<string, string | number>) => string;
type Registrar = (tipo: TipoOperacion, turnoId: string, datos: Record<string, unknown>) => Promise<void>;

type Pestana = 'solicitud' | 'ofertas' | 'agenda' | 'disponibilidad' | 'documentos' | 'ganancias' | 'cuenta';
const PESTANAS_APROBADA: readonly Pestana[] = [
  'ofertas',
  'agenda',
  'disponibilidad',
  'documentos',
  'ganancias',
  'cuenta',
];
const PESTANAS_CANDIDATA: readonly Pestana[] = ['solicitud', 'documentos', 'disponibilidad', 'cuenta'];

/** Pestañas según en qué punto está (D-119): sin solicitud, solo el alta; candidata, su solicitud y documentos. */
function pestanasDe(fase: FasePrestador | null): readonly Pestana[] {
  if (fase === 'aprobada') return PESTANAS_APROBADA;
  if (fase === 'candidata' || fase === 'cerrada') return PESTANAS_CANDIDATA;
  return [];
}

export default function App() {
  const api = useMemo(() => new Api(almacenDelDispositivo(), BASE), []);
  const [idioma, setIdioma] = useState<Idioma>(() => idiomaPreferido(getLocales().map((l) => l.languageTag)));
  const [estado, setEstado] = useState<'cargando' | 'fuera' | 'dentro'>('cargando');
  const [pestana, setPestana] = useState<Pestana>('ofertas');
  const t: T = useCallback((c, v) => traducir(idioma, c, v), [idioma]);
  // Pantalla estrecha o letra muy grande: las pestañas van una debajo de otra.
  const estrecho = useWindowDimensions().width < 260;

  useEffect(() => {
    void api.cargar().then((hay) => setEstado(hay ? 'dentro' : 'fuera'));
  }, [api]);

  const alPerderSesion = useCallback(() => setEstado('fuera'), []);

  // Quien aún no es prestador ve primero el alta y su solicitud (D-119). undefined = cargando.
  const [perfil, setPerfil] = useState<PerfilPropio | null | undefined>(undefined);
  const [fase, setFase] = useState<FasePrestador | null>(null);
  const cargarPerfil = useCallback(async () => {
    try {
      const p = await api.pedir<PerfilPropio>('GET', '/prestadores/yo');
      setPerfil(p);
      setFase(faseDe(p));
    } catch (x) {
      if (x instanceof ErrorApi && x.estado === 404) {
        setPerfil(null);
        setFase('sin_solicitud');
      } else if (x instanceof ErrorApi && x.estado === 401) alPerderSesion();
      // Sin red o con otro fallo, las pestañas de siempre (cada una explica su error).
      else setFase((f) => f ?? 'aprobada');
    }
  }, [api, alPerderSesion]);
  useEffect(() => {
    if (estado === 'dentro') void cargarPerfil();
    else {
      setPerfil(undefined);
      setFase(null);
    }
  }, [estado, cargarPerfil]);
  // Al volver a «Ofertas» o «Agenda» se relee el perfil: el aviso de antecedentes (D-121) cambia al subirlos.
  useEffect(() => {
    if (estado === 'dentro' && fase === 'aprobada' && (pestana === 'ofertas' || pestana === 'agenda'))
      void cargarPerfil();
  }, [estado, fase, pestana, cargarPerfil]);
  const pestanas = pestanasDe(fase);
  useEffect(() => {
    if (pestanas.length && !pestanas.includes(pestana)) setPestana(pestanas[0]!);
  }, [pestanas, pestana]);

  // Cola sin conexión (D-64, D-65): check-in, check-out y bitácora se guardan primero en el teléfono.
  const [cola, setCola] = useState<{ cola: ColaSincronizacion; abierta: ColaAbierta } | null>(null);
  const [ops, setOps] = useState<Operacion[]>([]);
  const [confirmarSalida, setConfirmarSalida] = useState(0);
  useEffect(() => {
    void abrirColaDelDispositivo().then((abierta) =>
      setCola({ cola: new ColaSincronizacion(abierta.almacen, randomUUID), abierta }),
    );
  }, []);
  const refrescar = useCallback(async () => {
    if (cola) setOps(await cola.cola.operaciones());
  }, [cola]);
  const sincronizar = useCallback(
    async (forzar = false) => {
      if (!cola || estado !== 'dentro') return;
      await cola.cola.sincronizar((m, r, c, h) => api.pedir(m, r, c, h), Date.now(), forzar).catch(() => undefined);
      await refrescar();
    },
    [cola, estado, api, refrescar],
  );
  // Una ronda al abrir la app, otra cada 60 s (respetando la espera tras un fallo) y al volver la red.
  useEffect(() => {
    if (!cola || estado !== 'dentro') return;
    void refrescar().then(() => sincronizar());
    const id = setInterval(() => void sincronizar(), 60_000);
    const web = Platform.OS === 'web' && typeof window !== 'undefined';
    const alVolverRed = () => void sincronizar(true);
    if (web) window.addEventListener('online', alVolverRed);
    return () => {
      clearInterval(id);
      if (web) window.removeEventListener('online', alVolverRed);
    };
  }, [cola, estado, refrescar, sincronizar]);
  const registrar: Registrar = useCallback(
    async (tipo, turnoId, datos) => {
      if (!cola) return;
      await cola.cola.registrar(tipo, turnoId, datos, Date.now());
      await refrescar();
      void sincronizar(true);
    },
    [cola, refrescar, sincronizar],
  );
  // Al salir se borra la cola del teléfono; con algo pendiente, solo tras confirmarlo.
  const salir = async (confirmado = false) => {
    if (cola && !(await cola.cola.borrarAlCerrarSesion(confirmado))) {
      setConfirmarSalida(resumir(await cola.cola.operaciones()).pendientes);
      return;
    }
    setConfirmarSalida(0);
    setOps([]);
    await api.salir();
    setEstado('fuera');
  };
  // Tras la baja (D-80) la API ya revocó las sesiones: se borra la cola y la sesión del teléfono.
  const [despedida, setDespedida] = useState(false);
  const alDarseDeBaja = async () => {
    if (cola) await cola.cola.borrarAlCerrarSesion(true);
    setOps([]);
    await api.cerrarLocal();
    setDespedida(true);
    setEstado('fuera');
  };

  return (
    <ScrollView style={e.raiz} contentContainerStyle={e.pagina}>
      <StatusBar style="light" />
      <View style={e.cabecera}>
        <View style={e.marca}>
          <View style={e.marcaSimbolo} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={e.marcaBarraV} />
            <View style={e.marcaBarraH} />
            <View style={e.marcaPunto} />
          </View>
          <View style={e.marcaTextos} accessibilityRole="header" accessibilityLabel={t('prestador.titulo')}>
            {t('prestador.titulo')
              .split(' · ')
              .map((parte, i) => (
                <Text key={parte} style={i === 0 ? e.titulo : e.tituloZona} numberOfLines={1}>
                  {parte}
                </Text>
              ))}
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => setIdioma(idioma === 'en' ? 'es-CU' : 'en')}
          style={({ pressed }) => [e.idioma, pressed && e.pulsado]}
        >
          <Text style={e.idiomaTexto}>{t('prestador.idioma')}</Text>
        </Pressable>
      </View>
      {estado === 'fuera' && despedida && (
        <Text style={[e.aviso, e.pie]} accessibilityLiveRegion="polite">
          {t('cuenta.hecha')}
        </Text>
      )}
      {estado === 'fuera' && (
        <Entrar
          api={api}
          idioma={idioma}
          t={t}
          alEntrar={() => {
            setDespedida(false);
            setEstado('dentro');
          }}
        />
      )}
      {estado === 'dentro' && (
        <>
          <EstadoEnvio
            ops={ops}
            abierta={cola?.abierta ?? null}
            idioma={idioma}
            t={t}
            alEnviar={() => void sincronizar(true)}
          />
          <ScrollView
            horizontal={!estrecho}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[e.pestanas, estrecho && e.pestanasEnColumna]}
            accessibilityRole="tablist"
          >
            {pestanas.map((p) => (
              <Pressable
                key={p}
                accessibilityRole="tab"
                accessibilityState={{ selected: pestana === p }}
                onPress={() => setPestana(p)}
                style={({ pressed }) => [e.pestana, pestana === p && e.pestanaActiva, pressed && e.pulsado]}
              >
                <Text style={[e.pestanaTexto, pestana === p && e.pestanaTextoActiva]}>
                  {p === 'solicitud' ? t('prestador.solicitud.pestana') : t(`prestador.${p}`)}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
          {fase === null && <Text style={[e.suave, e.pie]}>…</Text>}
          {fase === 'aprobada' && perfil && (pestana === 'ofertas' || pestana === 'agenda') && (
            <AvisoAntecedentes perfil={perfil} t={t} irADocumentos={() => setPestana('documentos')} />
          )}
          {fase === 'sin_solicitud' && (
            <QuieroTrabajar api={api} idioma={idioma} t={t} alEnviar={() => void cargarPerfil()} />
          )}
          {pestanas.includes('solicitud') && pestana === 'solicitud' && perfil && (
            <MiSolicitud
              api={api}
              idioma={idioma}
              t={t}
              perfil={perfil}
              recargar={() => void cargarPerfil()}
              irADocumentos={() => setPestana('documentos')}
            />
          )}
          {pestanas.includes('ofertas') && pestana === 'ofertas' && (
            <Ofertas api={api} idioma={idioma} t={t} alPerderSesion={alPerderSesion} />
          )}
          {pestanas.includes('agenda') && pestana === 'agenda' && (
            <Agenda api={api} idioma={idioma} t={t} alPerderSesion={alPerderSesion} ops={ops} registrar={registrar} />
          )}
          {pestanas.includes('disponibilidad') && pestana === 'disponibilidad' && (
            <Disponibilidad api={api} idioma={idioma} t={t} alPerderSesion={alPerderSesion} />
          )}
          {pestanas.includes('documentos') && pestana === 'documentos' && (
            <Documentos api={api} idioma={idioma} t={t} alPerderSesion={alPerderSesion} />
          )}
          {pestanas.includes('ganancias') && pestana === 'ganancias' && (
            <Ganancias api={api} idioma={idioma} t={t} alPerderSesion={alPerderSesion} />
          )}
          {pestanas.includes('cuenta') && pestana === 'cuenta' && (
            <Cuenta
              api={api}
              idioma={idioma}
              t={t}
              alPerderSesion={alPerderSesion}
              alDarseDeBaja={() => void alDarseDeBaja()}
            />
          )}
          <View style={e.pie}>
            {confirmarSalida > 0 ? (
              <View style={e.tarjeta}>
                <Text style={e.aviso} accessibilityLiveRegion="polite">
                  {t('prestador.sync.avisoCierre', { n: confirmarSalida })}
                </Text>
                <View style={e.fila}>
                  <Boton onPress={() => setConfirmarSalida(0)}>{t('prestador.sync.seguirAqui')}</Boton>
                  <Boton variante="secundario" onPress={() => void salir(true)}>
                    {t('prestador.sync.salirIgual')}
                  </Boton>
                </View>
              </View>
            ) : (
              <Boton variante="secundario" onPress={() => void salir()}>
                {t('prestador.salir')}
              </Boton>
            )}
          </View>
        </>
      )}
    </ScrollView>
  );
}

interface Props {
  api: Api;
  idioma: Idioma;
  t: T;
}

function Entrar({ api, idioma, t, alEntrar }: Props & { alEntrar: () => void }) {
  const [destino, setDestino] = useState('');
  const [codigo, setCodigo] = useState('');
  const [enviado, setEnviado] = useState<{ codigoDemo?: string; vistaPrevia?: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pedir = async () => {
    setError(null);
    try {
      setEnviado(await api.publica('POST', '/auth/codigo', { destino: destino.trim(), idioma }));
    } catch (x) {
      setError(textoError(idioma, x instanceof ErrorApi ? x.codigo : undefined));
    }
  };
  const verificar = async () => {
    setError(null);
    try {
      await api.abrir(
        await api.publica<Sesion>('POST', '/auth/verificar', { destino: destino.trim(), codigo: codigo.trim() }),
      );
      alEntrar();
    } catch (x) {
      setError(textoError(idioma, x instanceof ErrorApi ? x.codigo : undefined));
    }
  };

  return (
    <View style={e.contenido}>
      <Text style={e.etiqueta}>{t('acceso.tuTelefonoOEmail')}</Text>
      <TextInput
        style={e.campo}
        value={destino}
        onChangeText={setDestino}
        autoComplete="tel"
        accessibilityLabel={t('acceso.tuTelefonoOEmail')}
      />
      {!enviado ? (
        <Boton onPress={pedir} desactivado={destino.trim().length < 5}>
          {t('acceso.enviarCodigo')}
        </Boton>
      ) : (
        <>
          <Text style={e.texto}>{t('acceso.codigoEnviado')}</Text>
          {enviado.codigoDemo && <Text style={e.aviso}>{t('cliente.codigoDemo', { codigo: enviado.codigoDemo })}</Text>}
          {enviado.vistaPrevia && !enviado.codigoDemo && (
            <Text style={e.aviso}>{t('cliente.sinCodigoDemo', { dominio: 'demo.enfermera24.com' })}</Text>
          )}
          <Text style={e.etiqueta}>{t('acceso.escribeCodigo')}</Text>
          <TextInput
            style={e.campo}
            value={codigo}
            onChangeText={setCodigo}
            keyboardType="number-pad"
            maxLength={6}
            accessibilityLabel={t('acceso.escribeCodigo')}
          />
          <Boton onPress={verificar} desactivado={codigo.trim().length !== 6}>
            {t('acceso.entrar')}
          </Boton>
          <Boton
            variante="secundario"
            onPress={() => {
              setEnviado(null);
              setCodigo('');
            }}
          >
            {t('cliente.otroDestino')}
          </Boton>
        </>
      )}
      {error && (
        <Text style={e.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}
    </View>
  );
}

function useCargar<D>(cargar: () => Promise<D>, cada: number, alPerderSesion: () => void, idioma: Idioma) {
  const [datos, setDatos] = useState<D | null>(null);
  const [error, setError] = useState<ErrorApi | null>(null);
  const recargar = useCallback(async () => {
    try {
      setDatos(await cargar());
      setError(null);
    } catch (x) {
      const err = x instanceof ErrorApi ? x : new ErrorApi(0, 'desconocido');
      if (err.estado === 401) alPerderSesion();
      setError(err);
    }
  }, [cargar, alPerderSesion]);
  useEffect(() => {
    void recargar();
    const id = setInterval(() => void recargar(), cada);
    return () => clearInterval(id);
  }, [recargar, cada]);
  return { datos, error, recargar, textoDeError: error ? textoError(idioma, error.codigo) : null };
}

function Ofertas({ api, idioma, t, alPerderSesion }: Props & { alPerderSesion: () => void }) {
  const cargar = useCallback(() => api.pedir<Oferta[]>('GET', '/ofertas'), [api]);
  const { datos, recargar, textoDeError } = useCargar(cargar, 30_000, alPerderSesion, idioma);
  const [ahora, setAhora] = useState(Date.now());
  const [rechazando, setRechazando] = useState<string | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  useEffect(() => {
    const id = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const responder = async (ruta: string, cuerpo?: { motivo: MotivoRechazo }) => {
    setFallo(null);
    try {
      await api.pedir('POST', ruta, cuerpo);
    } catch (x) {
      setFallo(textoError(idioma, x instanceof ErrorApi ? x.codigo : undefined));
    }
    setRechazando(null);
    await recargar();
  };

  const lista = ofertasVigentes(datos ?? [], ahora);
  return (
    <View style={e.contenido}>
      {textoDeError && <Text style={e.error}>{textoDeError}</Text>}
      {fallo && <Text style={e.error}>{fallo}</Text>}
      {datos && lista.length === 0 && <Text style={e.texto}>{t('prestador.sinOfertas')}</Text>}
      {lista.map((o) => {
        const c = cuentaAtras(o.venceEn, ahora);
        return (
          <View key={o.id} style={[e.tarjeta, o.urgente && e.tarjetaUrgente]}>
            <View style={e.fila}>
              {o.urgente && <Etiqueta grupo="peligro">{t('prestador.urgente')}</Etiqueta>}
              <View style={[e.cuentaAtras, (c.apurada || c.vencida) && e.cuentaAtrasApurada]}>
                <Text
                  style={[e.cuentaAtrasTexto, (c.apurada || c.vencida) && e.cuentaAtrasTextoApurada]}
                  accessibilityLiveRegion="polite"
                >
                  {c.vencida ? t('prestador.vencida') : t('prestador.venceEn', { tiempo: c.texto })}
                </Text>
              </View>
            </View>
            <Text style={e.franja}>{conMayuscula(franja(o.inicio, o.fin, idioma))}</Text>
            <View style={e.datos}>
              <Text style={e.texto}>{t('prestador.municipio', { municipio: o.municipio })}</Text>
              {o.edadPaciente !== null && (
                <Text style={e.texto}>
                  {t('prestador.paciente', { sexo: textoSexo(o.sexoPaciente, t), edad: o.edadPaciente })}
                </Text>
              )}
            </View>
            <Text style={e.suave}>{t('prestador.sinDireccion')}</Text>
            {rechazando === o.id ? (
              <View>
                <Text style={e.etiqueta}>{t('prestador.motivoRechazo')}</Text>
                {MOTIVOS_RECHAZO.map((m) => (
                  <Boton
                    key={m}
                    variante="secundario"
                    onPress={() => responder(`/ofertas/${o.id}/rechazar`, { motivo: m })}
                  >
                    {t(`prestador.motivos.${m}`)}
                  </Boton>
                ))}
              </View>
            ) : (
              <View style={e.fila}>
                <Boton onPress={() => responder(`/ofertas/${o.id}/aceptar`)} desactivado={c.vencida}>
                  {t('prestador.aceptar')}
                </Boton>
                <Boton variante="secundario" onPress={() => setRechazando(o.id)} desactivado={c.vencida}>
                  {t('prestador.rechazar')}
                </Boton>
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

function Agenda({
  api,
  idioma,
  t,
  alPerderSesion,
  ops,
  registrar,
}: Props & { alPerderSesion: () => void; ops: Operacion[]; registrar: Registrar }) {
  const cargar = useCallback(() => api.pedir<TurnoAgenda[]>('GET', '/prestadores/yo/agenda'), [api]);
  const { datos, error, recargar, textoDeError } = useCargar(cargar, 60_000, alPerderSesion, idioma);
  const ahora = Date.now();
  const dias: DiaAgenda[] = agruparAgenda(datos ?? [], ahora, turnosPorCerrar(datos ?? [], ops));
  return (
    <View style={e.contenido}>
      {error?.estado === 404 ? (
        <Text style={e.texto}>{t('prestador.agendaPronto')}</Text>
      ) : (
        textoDeError && <Text style={e.error}>{textoDeError}</Text>
      )}
      {datos && dias.length === 0 && <Text style={e.texto}>{t('prestador.sinAgenda')}</Text>}
      {dias.map((d) => (
        <View key={d.fecha}>
          <View style={e.dia}>
            <Text style={e.subtitulo} accessibilityRole="header">
              {d.etiqueta === 'hoy'
                ? t('prestador.hoy')
                : d.etiqueta === 'manana'
                  ? t('prestador.manana')
                  : conMayuscula(fechaEnPalabras(d.fecha, idioma))}
            </Text>
            {(d.etiqueta === 'hoy' || d.etiqueta === 'manana') && (
              <Text style={e.suave}>{fechaEnPalabras(d.fecha, idioma)}</Text>
            )}
          </View>
          {d.turnos.map((x) => (
            <View key={x.id} style={e.tarjeta}>
              <View style={e.fila}>
                <Text style={e.horaTurno}>
                  {x.desde}–{x.hasta}
                </Text>
                {esEstadoTurno(x.estado) && (
                  <Etiqueta grupo={grupoEstadoTurno(x.estado)}>{t(`prestador.estadoTurno.${x.estado}`)}</Etiqueta>
                )}
              </View>
              <Text style={e.etiqueta}>{nombreServicio(x, idioma)}</Text>
              {x.direccion && <Text style={e.suave}>{x.direccion}</Text>}
              <GestionTurno api={api} idioma={idioma} t={t} turno={x} ahora={ahora} alCambiar={recargar} />
              <SeguridadTurno api={api} idioma={idioma} t={t} turno={x} ahora={ahora} />
              {x.pacienteId && (
                <FichaSalud api={api} idioma={idioma} t={t} pacienteId={x.pacienteId} turno={x} ahora={ahora} />
              )}
              <AccionesTurno
                turnoId={x.id}
                accion={accionTurno(x, ops, ahora)}
                idioma={idioma}
                t={t}
                ops={ops}
                registrar={registrar}
              />
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

/**
 * Confirmar el turno o dejarlo antes de que empiece (F1-46, D-92). Directo a la API, sin la cola:
 * sin red se muestra el error y la prestadora llama a la coordinación.
 */
function GestionTurno({
  api,
  idioma,
  t,
  turno,
  ahora,
  alCambiar,
}: Props & { turno: TurnoAgenda; ahora: number; alCambiar: () => Promise<void> }) {
  const [dejando, setDejando] = useState(false);
  const [motivo, setMotivo] = useState<MotivoCancelacion | null>(null);
  const [detalle, setDetalle] = useState('');
  const [aviso, setAviso] = useState<string | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const confirmable = puedeConfirmar(turno, ahora);
  const dejable = puedeDejar(turno, ahora);
  const limite = confirmarAntesDe(turno, ahora);
  const hora = (iso: string) =>
    new Intl.DateTimeFormat(idioma, { timeZone: 'America/Havana', hour: '2-digit', minute: '2-digit' }).format(
      new Date(iso),
    );
  const hacer = async (accion: () => Promise<unknown>, ok: string) => {
    setOcupado(true);
    setFallo(null);
    try {
      await accion();
      setAviso(ok);
      setDejando(false);
      setMotivo(null);
      setDetalle('');
      await alCambiar();
    } catch (x) {
      setFallo(textoError(idioma, x instanceof ErrorApi ? x.codigo : undefined));
    } finally {
      setOcupado(false);
    }
  };
  const avisos = (
    <>
      {aviso && (
        <Text style={e.texto} accessibilityLiveRegion="polite">
          {aviso}
        </Text>
      )}
      {fallo && <Text style={e.error}>{fallo}</Text>}
    </>
  );
  if (dejando)
    return (
      <View>
        {avisos}
        <Text style={e.etiqueta}>{t('prestador.turno.motivoDejar')}</Text>
        {MOTIVOS_CANCELACION.map((m) => (
          <Pressable
            key={m}
            accessibilityRole="radio"
            accessibilityState={{ checked: motivo === m }}
            onPress={() => setMotivo(m)}
            style={e.casilla}
          >
            <Text style={e.texto}>
              {motivo === m ? '◉' : '○'} {t(`prestador.turno.motivos.${m}`)}
            </Text>
          </Pressable>
        ))}
        {motivo && (
          <Text style={e.suave}>
            {t(penalizaCancelacion(motivo) ? 'prestador.turno.avisoPenaliza' : 'prestador.turno.avisoNoPenaliza')}
          </Text>
        )}
        <Text style={e.etiqueta}>{t('prestador.turno.detalleDejar')}</Text>
        <TextInput
          style={e.campo}
          value={detalle}
          onChangeText={setDetalle}
          maxLength={300}
          accessibilityLabel={t('prestador.turno.detalleDejar')}
        />
        <View style={e.fila}>
          <Boton
            onPress={() =>
              motivo && void hacer(() => dejarTurno(api, turno.id, motivo, detalle), t('prestador.turno.dejado'))
            }
            desactivado={!motivo || !detalleCancelacionValido(detalle) || ocupado}
          >
            {t('prestador.turno.dejar')}
          </Boton>
          <Boton variante="secundario" onPress={() => setDejando(false)}>
            {t('prestador.turno.volver')}
          </Boton>
        </View>
      </View>
    );
  return (
    <View>
      {avisos}
      {confirmable && (
        <Text style={e.avisoFuerte}>
          {limite && Date.parse(limite) > ahora
            ? t('prestador.turno.porConfirmar', { hora: hora(limite) })
            : t('prestador.turno.porConfirmarYa')}
        </Text>
      )}
      {(confirmable || dejable) && (
        <View style={e.fila}>
          {confirmable && (
            <Boton
              onPress={() => void hacer(() => confirmarTurno(api, turno.id), t('prestador.turno.confirmadoAhora'))}
              desactivado={ocupado}
            >
              {t('prestador.turno.confirmar')}
            </Boton>
          )}
          {dejable && (
            <Boton variante="secundario" onPress={() => setDejando(true)} desactivado={ocupado}>
              {t('prestador.turno.noPuedoIr')}
            </Boton>
          )}
        </View>
      )}
    </View>
  );
}

/**
 * SOS y «Reportar un problema» en la tarjeta del turno (F1-46, D-93). Directos a la API con una clave
 * local que se reutiliza al reintentar; sin red, el SOS muestra los números de emergencia (pendientes
 * de verificar) y pide llamar a la coordinación.
 */
function SeguridadTurno({ api, idioma, t, turno, ahora }: Props & { turno: TurnoAgenda; ahora: number }) {
  const [vista, setVista] = useState<'nada' | 'sos' | 'incidencia'>('nada');
  const [emergencias, setEmergencias] = useState<{ datos: Emergencias; enviado: boolean } | null>(null);
  const [claveSos, setClaveSos] = useState<string | null>(null);
  const [tipo, setTipo] = useState<TipoIncidencia | null>(null);
  const [descripcion, setDescripcion] = useState('');
  const [grave, setGrave] = useState(false);
  const [claveIncidencia, setClaveIncidencia] = useState(() => idLocalNuevo('inc'));
  const [enviada, setEnviada] = useState<number | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const sosPosible = puedeSos(turno, ahora);
  const reportable = puedeReportar(turno);
  if (!sosPosible && !reportable && !emergencias) return null;

  const sos = async () => {
    const clave = claveSos ?? idLocalNuevo('sos');
    setClaveSos(clave);
    setOcupado(true);
    setFallo(null);
    try {
      setEmergencias({ datos: await enviarSos(api, turno.id, clave), enviado: true });
      setVista('nada');
    } catch (x) {
      if (x instanceof ErrorApi && x.estado === 0) {
        setEmergencias({ datos: EMERGENCIAS_SIN_RED, enviado: false });
        setVista('nada');
      } else setFallo(textoError(idioma, x instanceof ErrorApi ? x.codigo : undefined));
    } finally {
      setOcupado(false);
    }
  };

  const reportar = async () => {
    if (!tipo || !descripcionValida(descripcion)) {
      setFallo(t('prestador.seguridad.falta'));
      return;
    }
    setOcupado(true);
    setFallo(null);
    try {
      await reportarIncidencia(api, turno.id, { tipo, descripcion, grave, idLocal: claveIncidencia });
      setEnviada(plazoRespuestaHoras(tipo, grave));
      setVista('nada');
      setTipo(null);
      setDescripcion('');
      setGrave(false);
      setClaveIncidencia(idLocalNuevo('inc'));
    } catch (x) {
      setFallo(textoError(idioma, x instanceof ErrorApi ? x.codigo : undefined));
    } finally {
      setOcupado(false);
    }
  };

  const numeros = emergencias && (
    <View accessibilityRole="alert">
      <Text style={emergencias.enviado ? e.texto : e.urgente}>
        {emergencias.enviado ? t('prestador.seguridad.sosEnviado') : t('prestador.seguridad.sinRed')}
      </Text>
      <Text style={e.texto}>{emergencias.datos.protocolo[idioma === 'en' ? 'en' : 'es']}</Text>
      <View style={e.fila}>
        {emergencias.datos.numeros.map((n) => (
          <Boton
            key={n.numero}
            variante="peligro"
            onPress={() => void Linking.openURL(`tel:${n.numero}`).catch(() => undefined)}
          >
            {t('prestador.seguridad.llamar', {
              numero: n.numero,
              servicio: t(`prestador.seguridad.servicios.${n.servicio}`),
            })}
          </Boton>
        ))}
      </View>
      {!emergencias.datos.verificados && <Text style={e.suave}>{t('prestador.seguridad.numerosSinVerificar')}</Text>}
      <View style={e.fila}>
        {!emergencias.enviado && (
          <Boton onPress={() => void sos()} desactivado={ocupado}>
            {t('prestador.seguridad.reintentar')}
          </Boton>
        )}
        <Boton variante="secundario" onPress={() => setEmergencias(null)}>
          {t('prestador.seguridad.cerrar')}
        </Boton>
      </View>
    </View>
  );

  if (vista === 'sos')
    return (
      <View accessibilityRole="alert">
        <Text style={e.urgente}>{t('prestador.seguridad.sosConfirmar')}</Text>
        {fallo && <Text style={e.error}>{fallo}</Text>}
        <View style={e.fila}>
          <Boton variante="peligro" onPress={() => void sos()} desactivado={ocupado}>
            {t('prestador.seguridad.sosSi')}
          </Boton>
          <Boton variante="secundario" onPress={() => setVista('nada')}>
            {t('prestador.turno.volver')}
          </Boton>
        </View>
      </View>
    );

  if (vista === 'incidencia')
    return (
      <View>
        <Text style={e.subtitulo} accessibilityRole="header">
          {t('prestador.seguridad.reportar')}
        </Text>
        <Text style={e.suave}>{t('prestador.seguridad.ayuda')}</Text>
        <Text style={e.etiqueta}>{t('prestador.seguridad.tipo')}</Text>
        {TIPOS_INCIDENCIA.map((x) => (
          <Pressable
            key={x}
            accessibilityRole="radio"
            accessibilityState={{ checked: tipo === x }}
            onPress={() => setTipo(x)}
            style={e.casilla}
          >
            <Text style={e.texto}>
              {tipo === x ? '◉' : '○'} {t(`prestador.seguridad.tipos.${x}`)}
            </Text>
          </Pressable>
        ))}
        {tipo && suspendeOtraParte(tipo) && <Text style={e.suave}>{t('prestador.seguridad.avisoSuspension')}</Text>}
        <Text style={e.etiqueta}>{t('prestador.seguridad.descripcion')}</Text>
        <TextInput
          style={e.campo}
          value={descripcion}
          onChangeText={setDescripcion}
          maxLength={DESCRIPCION_MAX}
          multiline
          accessibilityLabel={t('prestador.seguridad.descripcion')}
        />
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: grave }}
          onPress={() => setGrave(!grave)}
          style={e.casilla}
        >
          <Text style={e.texto}>
            {grave ? '☑' : '☐'} {t('prestador.seguridad.grave')}
          </Text>
        </Pressable>
        {fallo && <Text style={e.error}>{fallo}</Text>}
        <View style={e.fila}>
          <Boton onPress={() => void reportar()} desactivado={ocupado}>
            {t('prestador.seguridad.enviar')}
          </Boton>
          <Boton variante="secundario" onPress={() => setVista('nada')}>
            {t('prestador.turno.volver')}
          </Boton>
        </View>
      </View>
    );

  return (
    <View>
      {numeros}
      {enviada !== null && (
        <Text style={e.texto} accessibilityLiveRegion="polite">
          {t('prestador.seguridad.enviada', { horas: enviada })}
        </Text>
      )}
      {fallo && <Text style={e.error}>{fallo}</Text>}
      {(sosPosible || reportable) && (
        <View style={e.fila}>
          {sosPosible && (
            <Boton variante="peligro" onPress={() => setVista('sos')}>
              {t('prestador.seguridad.sos')}
            </Boton>
          )}
          {reportable && (
            <Boton variante="secundario" onPress={() => setVista('incidencia')}>
              {t('prestador.seguridad.reportar')}
            </Boton>
          )}
        </View>
      )}
    </View>
  );
}

/** Pendientes de envío, «Enviar ahora» y el estado de los últimos registros, en palabras. */
function EstadoEnvio({
  ops,
  abierta,
  idioma,
  t,
  alEnviar,
}: {
  ops: Operacion[];
  abierta: ColaAbierta | null;
  idioma: Idioma;
  t: T;
  alEnviar: () => void;
}) {
  if (!ops.length && !abierta?.motivo && !abierta?.reiniciada) return null;
  const r = resumir(ops);
  const hora = new Intl.DateTimeFormat(idioma, { timeZone: 'America/Havana', hour: '2-digit', minute: '2-digit' });
  return (
    <View style={e.contenido}>
      {abierta?.motivo && <Text style={e.aviso}>{t('prestador.sync.soloMemoria')}</Text>}
      {abierta?.reiniciada && <Text style={e.aviso}>{t('prestador.sync.reiniciada')}</Text>}
      {ops.length > 0 && (
        <View style={e.tarjeta}>
          <Text style={e.etiqueta} accessibilityLiveRegion="polite">
            {r.pendientes > 0
              ? t('prestador.sync.resumenPendientes', { n: r.pendientes })
              : t('prestador.sync.sinPendientes')}
          </Text>
          {r.pendientes > 0 && <Boton onPress={alEnviar}>{t('prestador.sync.enviarAhora')}</Boton>}
          {ops
            .slice(-8)
            .reverse()
            .map((o) => (
              <Text key={o.id} style={o.estado === 'rechazada' ? e.error : e.texto}>
                {nombreOperacion(o, t)} · {hora.format(new Date(o.creadaEn))} · {t(claveEstado(o))}
                {o.tipo === 'checkout' && o.estado === 'enviada' && o.error
                  ? ` · ${t('prestador.sync.efectivoNoRegistrado')}`
                  : ''}
              </Text>
            ))}
        </View>
      )}
    </View>
  );
}

/**
 * «Llegué» (check-in con el código de 4 dígitos), la bitácora de un toque durante el turno (D-115) y
 * «Me voy» (check-out con resumen y efectivo), con o sin red.
 */
function AccionesTurno({
  turnoId,
  accion,
  idioma,
  t,
  ops,
  registrar,
}: {
  turnoId: string;
  accion: AccionTurno;
  idioma: Idioma;
  t: T;
  ops: Operacion[];
  registrar: Registrar;
}) {
  const [abierto, setAbierto] = useState(false);
  const [codigo, setCodigo] = useState('');
  const [resumen, setResumen] = useState('');
  const [efectivo, setEfectivo] = useState(false);
  const [moneda, setMoneda] = useState<MonedaEfectivo>('USD');
  const [guardado, setGuardado] = useState(false);
  const aviso = guardado && (
    <Text style={e.suave} accessibilityLiveRegion="polite">
      {t('prestador.sync.registrado')}
    </Text>
  );
  if (!accion) return aviso || null;
  if (!abierto)
    return (
      <View>
        {aviso}
        {accion === 'checkout' && (
          <AnotarBitacora turnoId={turnoId} idioma={idioma} t={t} ops={ops} registrar={registrar} />
        )}
        <Boton onPress={() => setAbierto(true)}>
          {t(accion === 'checkin' ? 'prestador.sync.hacerCheckin' : 'prestador.sync.hacerCheckout')}
        </Boton>
      </View>
    );
  const guardar = async () => {
    await registrar(
      accion,
      turnoId,
      accion === 'checkin'
        ? { codigo: codigo.trim() }
        : { resumen: resumen.trim(), ...(efectivo ? { cobradoEfectivo: true, moneda } : {}) },
    );
    setAbierto(false);
    setCodigo('');
    setResumen('');
    setEfectivo(false);
    setMoneda('USD');
    setGuardado(true);
  };
  const cancelar = (
    <Boton variante="secundario" onPress={() => setAbierto(false)}>
      {t('prestador.sync.cancelar')}
    </Boton>
  );
  if (accion === 'checkin')
    return (
      <View>
        <Text style={e.etiqueta}>{t('prestador.sync.codigoCheckin')}</Text>
        <TextInput
          style={e.campo}
          value={codigo}
          onChangeText={setCodigo}
          keyboardType="number-pad"
          maxLength={4}
          accessibilityLabel={t('prestador.sync.codigoCheckin')}
        />
        <View style={e.fila}>
          <Boton onPress={() => void guardar()} desactivado={!codigoCheckinValido(codigo)}>
            {t('prestador.sync.registrar')}
          </Boton>
          {cancelar}
        </View>
      </View>
    );
  return (
    <View>
      <Text style={e.etiqueta}>{t('prestador.sync.resumenCheckout')}</Text>
      <TextInput
        style={[e.campo, e.campoLargo]}
        value={resumen}
        onChangeText={setResumen}
        multiline
        maxLength={2000}
        accessibilityLabel={t('prestador.sync.resumenCheckout')}
      />
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: efectivo }}
        onPress={() => setEfectivo(!efectivo)}
        style={e.casilla}
      >
        <Text style={e.texto}>
          {efectivo ? '☑' : '☐'} {t('prestador.sync.cobradoEfectivo')}
        </Text>
      </Pressable>
      {efectivo && (
        <View>
          <Text style={e.etiqueta}>{t('prestador.sync.monedaEfectivo')}</Text>
          <View style={e.fila}>
            {MONEDAS_EFECTIVO.map((m) => (
              <Pressable
                key={m}
                accessibilityRole="radio"
                accessibilityState={{ checked: moneda === m }}
                onPress={() => setMoneda(m)}
                style={e.casilla}
              >
                <Text style={e.texto}>
                  {moneda === m ? '◉' : '○'} {m}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}
      <View style={e.fila}>
        <Boton onPress={() => void guardar()} desactivado={!resumenCheckoutValido(resumen)}>
          {t('prestador.sync.registrar')}
        </Boton>
        {cancelar}
      </View>
    </View>
  );
}

/** Casillas de opción múltiple como píldoras (municipios, servicios, capacidades). */
function Casillas({
  etiqueta,
  valores,
  textoDe,
  marcados,
  alternarValor,
}: {
  etiqueta: string;
  valores: readonly string[];
  textoDe: (v: string) => string;
  marcados: readonly string[];
  alternarValor: (v: string) => void;
}) {
  return (
    <View accessibilityLabel={etiqueta}>
      <Text style={e.etiqueta}>{etiqueta}</Text>
      <View style={e.fila}>
        {valores.map((v) => {
          const si = marcados.includes(v);
          return (
            <Pressable
              key={v}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: si }}
              onPress={() => alternarValor(v)}
              style={[e.opcion, si && e.opcionMarcada]}
            >
              <Text style={si ? e.opcionTextoMarcada : e.opcionTexto}>
                {si ? '✓ ' : ''}
                {textoDe(v)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/**
 * «Quiero trabajar con enfermera24» (D-119): datos, qué hace, dónde, qué servicios, qué más sabe hacer y
 * dos referencias. Se envía a `POST /prestadores/solicitud`; después, «Mi solicitud» guía el resto.
 */
function QuieroTrabajar({ api, idioma, t, alEnviar }: Props & { alEnviar: () => void }) {
  const [f, setF] = useState<FormularioAlta>(formularioAltaVacio);
  const [catalogo, setCatalogo] = useState<{ codigo: string; nombre: string; categoria?: string }[] | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [intentado, setIntentado] = useState(false);
  useEffect(() => {
    void api
      .publica<{ codigo: string; nombre: string; categoria?: string }[]>(
        'GET',
        `/catalogo?idioma=${encodeURIComponent(idioma)}`,
      )
      .then(setCatalogo)
      .catch(() => setCatalogo([]));
  }, [api, idioma]);
  const faltan = faltaEnAlta(f);
  const cuerpo = cuerpoAlta(f);
  const enviar = async () => {
    setIntentado(true);
    if (!cuerpo) return;
    setOcupado(true);
    setFallo(null);
    try {
      await api.pedir('POST', '/prestadores/solicitud', cuerpo);
      alEnviar();
    } catch (x) {
      if (x instanceof ErrorApi && x.codigo === 'solicitud_existente') alEnviar();
      else setFallo(textoError(idioma, x instanceof ErrorApi ? x.codigo : undefined));
    } finally {
      setOcupado(false);
    }
  };
  const campo = (etiqueta: string, valor: string, cambiar: (v: string) => void, tel = false) => (
    <View>
      <Text style={e.etiqueta}>{etiqueta}</Text>
      <TextInput
        style={e.campo}
        value={valor}
        onChangeText={cambiar}
        keyboardType={tel ? 'phone-pad' : 'default'}
        maxLength={120}
        accessibilityLabel={etiqueta}
      />
    </View>
  );
  const ref = (i: 0 | 1, k: 'nombre' | 'telefono' | 'relacion') => (v: string) => {
    const referencias = [...f.referencias] as FormularioAlta['referencias'];
    referencias[i] = { ...referencias[i], [k]: v };
    setF({ ...f, referencias });
  };
  return (
    <View style={e.contenido}>
      <Text style={e.subtitulo} accessibilityRole="header">
        {t('prestador.alta.titulo')}
      </Text>
      <Text style={e.suave}>{t('prestador.alta.intro')}</Text>
      {campo(t('prestador.alta.nombre'), f.nombre, (nombre) => setF({ ...f, nombre }))}
      <Opciones
        etiqueta={t('prestador.alta.sexo')}
        valores={['mujer', 'hombre']}
        textoDe={(v) => t(`cliente.${v}` as ClaveTexto)}
        valor={f.sexo}
        cambiar={(v) => setF({ ...f, sexo: v as FormularioAlta['sexo'] })}
      />
      <Opciones
        etiqueta={t('prestador.alta.tipo')}
        valores={['enfermeria', 'cuidado']}
        textoDe={(v) => t(v === 'enfermeria' ? 'prestador.alta.tipoEnfermeria' : 'prestador.alta.tipoCuidado')}
        valor={f.tipo}
        cambiar={(v) => {
          const tipo = v as 'enfermeria' | 'cuidado';
          setF({ ...f, tipo, servicios: serviciosPorTipo(tipo, catalogo ?? []) });
        }}
      />
      <Casillas
        etiqueta={t('prestador.alta.municipios')}
        valores={MUNICIPIOS}
        textoDe={(v) => v}
        marcados={f.municipios}
        alternarValor={(v) => setF({ ...f, municipios: alternar(f.municipios, v) })}
      />
      {catalogo && catalogo.length === 0 ? (
        <Text style={e.aviso}>{t('prestador.alta.sinServicios')}</Text>
      ) : (
        <Casillas
          etiqueta={t('prestador.alta.servicios')}
          valores={(catalogo ?? []).map((c) => c.codigo)}
          textoDe={(v) => catalogo?.find((c) => c.codigo === v)?.nombre ?? v}
          marcados={f.servicios}
          alternarValor={(v) => setF({ ...f, servicios: alternar(f.servicios, v) })}
        />
      )}
      <Casillas
        etiqueta={t('prestador.alta.capacidades')}
        valores={CAPACIDADES}
        textoDe={(v) => t(`prestador.alta.capacidadesOpciones.${v}` as ClaveTexto)}
        marcados={f.capacidades}
        alternarValor={(v) =>
          setF({ ...f, capacidades: alternar(f.capacidades, v as FormularioAlta['capacidades'][number]) })
        }
      />
      {campo(t('prestador.alta.figuraLegal'), f.figuraLegal, (figuraLegal) => setF({ ...f, figuraLegal }))}
      <Text style={e.etiqueta}>{t('prestador.alta.referencias')}</Text>
      <Text style={e.suave}>{t('prestador.alta.referenciasAyuda')}</Text>
      {([0, 1] as const).map((i) => (
        <View key={i} style={e.ficha}>
          <Text style={e.etiqueta}>{t('prestador.alta.referencia', { n: i + 1 })}</Text>
          {campo(t('prestador.alta.refNombre'), f.referencias[i].nombre, ref(i, 'nombre'))}
          {campo(t('prestador.alta.refTelefono'), f.referencias[i].telefono, ref(i, 'telefono'), true)}
          {campo(t('prestador.alta.refRelacion'), f.referencias[i].relacion, ref(i, 'relacion'))}
        </View>
      ))}
      {intentado && faltan.length > 0 && (
        <Text style={e.error} accessibilityLiveRegion="polite">
          {t('prestador.alta.falta', {
            lista: faltan.map((x) => t(`prestador.alta.faltas.${x}` as ClaveTexto)).join(', '),
          })}
        </Text>
      )}
      {fallo && <Text style={e.error}>{fallo}</Text>}
      <Boton onPress={() => void enviar()} desactivado={ocupado}>
        {t('prestador.alta.enviar')}
      </Boton>
    </View>
  );
}

/** El código de conducta y el botón para aceptarlo (borrador pendiente de validación legal). */
function CodigoConducta({ api, idioma, t, alAceptar }: Props & { alAceptar: () => void }) {
  const [fallo, setFallo] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const aceptar = async () => {
    setOcupado(true);
    setFallo(null);
    try {
      await api.pedir('POST', '/prestadores/yo/codigo-conducta');
      alAceptar();
    } catch (x) {
      setFallo(textoError(idioma, x instanceof ErrorApi ? x.codigo : undefined));
    } finally {
      setOcupado(false);
    }
  };
  return (
    <View style={e.ficha}>
      <Text style={e.etiqueta} accessibilityRole="header">
        {t('prestador.conducta.titulo')}
      </Text>
      <Text style={e.suave}>{t('prestador.conducta.borrador')}</Text>
      {(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9'] as const).map((k) => (
        <Text key={k} style={e.texto}>
          • {t(`prestador.conducta.puntos.${k}`)}
        </Text>
      ))}
      {fallo && <Text style={e.error}>{fallo}</Text>}
      <Boton onPress={() => void aceptar()} desactivado={ocupado}>
        {t('prestador.conducta.aceptar')}
      </Boton>
    </View>
  );
}

/** «Mi solicitud» (D-119): en qué punto está y qué falta, con los documentos y el código de conducta a mano. */
function MiSolicitud({
  api,
  idioma,
  t,
  perfil,
  recargar,
  irADocumentos,
}: Props & { perfil: PerfilPropio; recargar: () => void; irADocumentos: () => void }) {
  const faltan = requisitosPendientes(perfil);
  const documentos = faltan.filter((x): x is TipoDocumento => x !== 'codigo_conducta');
  const antecedentes = situacionAntecedentes(perfil, hoyHabana()).clave;
  const estado = (['solicitud', 'entrevista', 'rechazado', 'suspendido', 'baja'] as const).find(
    (x) => x === perfil.estado,
  );
  const paso = (hecho: boolean, texto: string, extra?: ReactNode) => (
    <View style={e.tarjeta}>
      <View style={e.fila}>
        <Etiqueta grupo={hecho ? 'exito' : 'atencion'}>
          {t(hecho ? 'prestador.solicitud.hecho' : 'prestador.solicitud.pendiente')}
        </Etiqueta>
      </View>
      <Text style={e.texto}>{texto}</Text>
      {extra}
    </View>
  );
  return (
    <View style={e.contenido}>
      <Text style={e.subtitulo} accessibilityRole="header">
        {t('prestador.solicitud.titulo')}
      </Text>
      {estado && (
        <Text style={estado === 'solicitud' || estado === 'entrevista' ? e.texto : e.error}>
          {t(`prestador.solicitud.estado.${estado}`)}
        </Text>
      )}
      <Text style={e.etiqueta}>{t('prestador.solicitud.pasos')}</Text>
      {paso(true, t('prestador.solicitud.paso1'))}
      {paso(
        documentos.length === 0,
        t('prestador.solicitud.paso2'),
        documentos.length > 0 && (
          <>
            <Text style={e.suave}>
              {t('prestador.solicitud.paso2Falta', {
                lista: documentos.map((d) => t(`prestador.docs.tipos.${d}`)).join(', '),
              })}
            </Text>
            <Boton variante="secundario" onPress={irADocumentos}>
              {t('prestador.solicitud.irDocumentos')}
            </Boton>
          </>
        ),
      )}
      <View style={e.tarjeta}>
        <View style={e.fila}>
          <Etiqueta
            grupo={antecedentes === 'verificados' ? 'exito' : antecedentes === 'enRevision' ? 'activo' : 'neutro'}
          >
            {t(
              antecedentes === 'verificados'
                ? 'prestador.solicitud.hecho'
                : antecedentes === 'enRevision'
                  ? 'prestador.solicitud.enRevision'
                  : 'prestador.solicitud.puedeEsperar',
            )}
          </Etiqueta>
        </View>
        <Text style={e.texto}>
          {t(
            antecedentes === 'verificados'
              ? 'prestador.solicitud.antecedentesHecho'
              : antecedentes === 'enRevision'
                ? 'prestador.solicitud.antecedentesEnRevision'
                : 'prestador.solicitud.antecedentes',
          )}
        </Text>
        {antecedentes !== 'verificados' && antecedentes !== 'enRevision' && documentos.length === 0 && (
          <Boton variante="secundario" onPress={irADocumentos}>
            {t('prestador.solicitud.irDocumentos')}
          </Boton>
        )}
      </View>
      {paso(
        perfil.codigoConductaAceptado,
        t(perfil.codigoConductaAceptado ? 'prestador.conducta.aceptado' : 'prestador.solicitud.paso3'),
        !perfil.codigoConductaAceptado && <CodigoConducta api={api} idioma={idioma} t={t} alAceptar={recargar} />,
      )}
      {paso(false, t('prestador.solicitud.paso4'))}
      {paso(false, t('prestador.solicitud.paso5'))}
    </View>
  );
}

/** «Bitácora · Comida» en vez de solo «Bitácora» (D-115). */
function nombreOperacion(o: Operacion, t: T): string {
  const tipo = o.cuerpo.tipo;
  if (o.tipo === 'bitacora' && typeof tipo === 'string' && (TIPOS_RAPIDOS as readonly string[]).includes(tipo))
    return t(`prestador.bit.corto_${tipo}` as ClaveTexto);
  return t(`prestador.sync.${o.tipo}`);
}

/** Opciones cerradas como botones de radio (lo más habitual ya marcado). */
function Opciones({
  etiqueta,
  valores,
  textoDe,
  valor,
  cambiar,
}: {
  etiqueta: string;
  valores: readonly string[];
  textoDe: (v: string) => string;
  valor: string | undefined;
  cambiar: (v: string) => void;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={etiqueta}>
      <Text style={e.etiqueta}>{etiqueta}</Text>
      <View style={e.fila}>
        {valores.map((v) => (
          <Pressable
            key={v}
            accessibilityRole="radio"
            accessibilityState={{ checked: valor === v }}
            onPress={() => cambiar(v)}
            style={[e.opcion, valor === v && e.opcionMarcada]}
          >
            <Text style={valor === v ? e.opcionTextoMarcada : e.opcionTexto}>{textoDe(v)}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/**
 * Bitácora de un toque durante el turno (D-115): medicina, comida, baño, sueño, aseo, signos vitales,
 * movilidad, ánimo, cura y nota. Cada anotación va a la cola del teléfono con su hora (también sin red)
 * y la familia la ve en su seguimiento. Lo habitual ya viene marcado.
 */
function AnotarBitacora({
  turnoId,
  idioma,
  t,
  ops,
  registrar,
}: {
  turnoId: string;
  idioma: Idioma;
  t: T;
  ops: Operacion[];
  registrar: Registrar;
}) {
  const [tipo, setTipo] = useState<TipoRapido | null>(null);
  const [f, setF] = useState<Formulario>({});
  const [hecho, setHecho] = useState<string | null>(null);
  const hora = new Intl.DateTimeFormat(idioma, { timeZone: 'America/Havana', hour: '2-digit', minute: '2-digit' });
  const v = (c: string) => t(`bitacora.v_${c}` as ClaveTexto);
  const c = (k: string) => t(`bitacora.c_${k}` as ClaveTexto);
  const abrir = (x: TipoRapido) => {
    setTipo(x);
    setHecho(null);
    setF(
      formularioInicial(
        x,
        localHabanaConfig(Date.now()).hora,
        x === 'medicacion' ? ultimaMedicacion(ops, turnoId) : undefined,
      ),
    );
  };
  const delTurno = ops
    .filter((o) => o.tipo === 'bitacora' && o.turnoId === turnoId)
    .slice(-10)
    .reverse();
  if (!tipo)
    return (
      <View style={e.bitacora}>
        <Text style={e.etiqueta} accessibilityRole="header">
          {t('prestador.bit.titulo')}
        </Text>
        <Text style={e.suave}>{t('prestador.bit.ayuda')}</Text>
        {hecho && (
          <Text style={e.anotado} accessibilityLiveRegion="polite">
            {hecho}
          </Text>
        )}
        <View style={e.rejilla}>
          {TIPOS_RAPIDOS.map((x) => (
            <Pressable
              key={x}
              accessibilityRole="button"
              onPress={() => abrir(x)}
              style={({ pressed }) => [e.botonRapido, pressed && e.pulsado]}
            >
              <Text style={e.textoRapido}>{t(`prestador.bit.corto_${x}` as ClaveTexto)}</Text>
            </Pressable>
          ))}
        </View>
        {delTurno.length > 0 && (
          <View>
            <Text style={e.etiqueta}>{t('prestador.bit.enEsteTurno')}</Text>
            {delTurno.map((o) => (
              <Text key={o.id} style={o.estado === 'rechazada' ? e.error : e.suave}>
                {hora.format(new Date(o.creadaEn))} · {nombreOperacion(o, t)} · {t(claveEstado(o))}
              </Text>
            ))}
          </View>
        )}
      </View>
    );

  const poner = (k: string) => (x: string) => setF({ ...f, [k]: x });
  const campo = (k: string, etiqueta: string, opciones: { numero?: boolean; largo?: boolean } = {}) => (
    <View key={k}>
      <Text style={e.etiqueta}>{etiqueta}</Text>
      <TextInput
        style={[e.campo, opciones.largo && e.campoLargo]}
        value={f[k] ?? ''}
        onChangeText={poner(k)}
        keyboardType={opciones.numero ? 'decimal-pad' : 'default'}
        multiline={opciones.largo}
        maxLength={opciones.largo ? 1000 : 120}
        accessibilityLabel={etiqueta}
      />
    </View>
  );
  const elegir = (k: CampoOpciones, etiqueta = c(k)) => (
    <Opciones key={k} etiqueta={etiqueta} valores={OPCIONES[k]} textoDe={v} valor={f[k]} cambiar={poner(k)} />
  );
  const campos: Record<TipoRapido, ReactNode> = {
    medicacion: (
      <>
        {campo('medicamento', c('medicamento'))}
        {campo('dosis', c('dosis'))}
        {campo('via', t('prestador.bit.viaAyuda'))}
        {campo('indicadaPor', t('prestador.bit.indicadaPorAyuda'))}
        <Opciones
          etiqueta={c('administrada')}
          valores={['si', 'no']}
          textoDe={(x) => t(x === 'si' ? 'prestador.bit.administradaSi' : 'prestador.bit.administradaNo')}
          valor={f.administrada}
          cambiar={poner('administrada')}
        />
      </>
    ),
    alimentacion: (
      <>
        {elegir('comida')}
        {elegir('cantidad')}
        {campo('liquidosMl', t('prestador.bit.liquidos'), { numero: true })}
      </>
    ),
    eliminacion: (
      <>
        {elegir('que')}
        {elegir('como')}
      </>
    ),
    sueno: (
      <>
        {elegir('calidad')}
        {campo('horas', t('prestador.bit.horasSueno'), { numero: true })}
      </>
    ),
    higiene: elegir('tipo'),
    signos_vitales: (
      <>
        {(Object.keys(MEDIDAS) as Medida[]).map((m) =>
          campo(m, `${c(m)} ${t('prestador.bit.opcional')}`, { numero: true }),
        )}
      </>
    ),
    movilidad: (
      <>
        {campo('actividad', t('prestador.bit.actividad'))}
        {elegir('ayuda')}
      </>
    ),
    animo: elegir('estado'),
    curas: (
      <>
        {campo('zona', c('zona'))}
        {campo('descripcion', c('descripcion'), { largo: true })}
      </>
    ),
    nota: campo('texto', t('prestador.sync.notaBitacora'), { largo: true }),
  };
  const datos = datosEntrada(tipo, f);
  const anotar = async () => {
    if (!datos) return;
    await registrar('bitacora', turnoId, { tipo, datos });
    setHecho(
      t('prestador.bit.anotado', {
        tipo: t(`prestador.bit.corto_${tipo}` as ClaveTexto),
        hora: hora.format(new Date()),
      }),
    );
    setTipo(null);
  };
  return (
    <View style={e.bitacora}>
      <Text style={e.subtitulo} accessibilityRole="header">
        {t(`bitacora.t_${tipo}` as ClaveTexto)}
      </Text>
      <Text style={e.suave}>{t('prestador.sync.avisoBitacora')}</Text>
      {campos[tipo]}
      {tipo !== 'nota' && campo('nota', t('prestador.bit.nota'), { largo: true })}
      {!datos && <Text style={e.suave}>{t('prestador.bit.revisar')}</Text>}
      <View style={e.fila}>
        <Boton onPress={() => void anotar()} desactivado={!datos}>
          {t('prestador.bit.anotar')}
        </Boton>
        <Boton variante="secundario" onPress={() => setTipo(null)}>
          {t('prestador.sync.cancelar')}
        </Boton>
      </View>
    </View>
  );
}

/** La ficha de salud de quien se cuida, solo durante el turno y a petición (cada lectura queda auditada). */
interface FichaPaciente {
  nombre: string;
  anioNacimiento: number | null;
  salud: Record<string, unknown>;
  contactoEmergencia: { nombre: string; telefono: string; parentesco?: string } | null;
}

function FichaSalud({
  api,
  idioma,
  t,
  pacienteId,
  turno,
  ahora,
}: Props & { pacienteId: string; turno: TurnoAgenda; ahora: number }) {
  const [ficha, setFicha] = useState<FichaPaciente | null>(null);
  const [abierta, setAbierta] = useState(false);
  const [fallo, setFallo] = useState<string | null>(null);
  // Solo el día del turno: antes no hace falta y la API tampoco la da sin un turno vivo.
  if (Date.parse(turno.inicio) - ahora > 24 * 3_600_000) return null;
  const abrir = async () => {
    setAbierta(true);
    if (ficha) return;
    setFallo(null);
    try {
      setFicha(await api.pedir<FichaPaciente>('GET', `/pacientes/${pacienteId}`));
    } catch (x) {
      setFallo(textoError(idioma, x instanceof ErrorApi ? x.codigo : undefined));
    }
  };
  if (!abierta)
    return (
      <Boton variante="secundario" onPress={() => void abrir()}>
        {t('prestador.ficha.ver')}
      </Boton>
    );
  const s = ficha?.salud ?? {};
  const texto = (k: string) => (typeof s[k] === 'string' && s[k] ? (s[k] as string) : null);
  const condiciones = Array.isArray(s.condiciones)
    ? (s.condiciones as string[]).filter((x) => (CONDICIONES_MEDICAS as readonly string[]).includes(x))
    : [];
  const fila = (etiqueta: string, valor: string | null) => (
    <View key={etiqueta}>
      <Text style={e.etiqueta}>{etiqueta}</Text>
      <Text style={valor ? e.texto : e.suave}>{valor ?? t('prestador.ficha.nada')}</Text>
    </View>
  );
  const anioActual = Number(localHabanaConfig(ahora).fecha.slice(0, 4));
  return (
    <View style={e.ficha}>
      {fallo && <Text style={e.error}>{fallo}</Text>}
      {!ficha && !fallo && <Text style={e.suave}>…</Text>}
      {ficha && (
        <>
          <Text style={e.subtitulo} accessibilityRole="header">
            {t('prestador.ficha.titulo', { nombre: ficha.nombre })}
          </Text>
          {ficha.anioNacimiento && (
            <Text style={e.suave}>{t('prestador.ficha.anios', { anios: anioActual - ficha.anioNacimiento })}</Text>
          )}
          <Text style={e.suave}>{t('prestador.ficha.aviso')}</Text>
          {fila(
            t('prestador.ficha.movilidad'),
            typeof s.movilidad === 'string' ? t(`cliente.${s.movilidad}` as ClaveTexto) : null,
          )}
          {fila(
            t('prestador.ficha.condiciones'),
            condiciones.length ? condiciones.map((x) => t(`condiciones.${x}` as ClaveTexto)).join(' · ') : null,
          )}
          {texto('otrasCondiciones') && fila(t('prestador.ficha.otrasCondiciones'), texto('otrasCondiciones'))}
          {fila(t('prestador.ficha.alergias'), texto('alergias'))}
          {fila(t('prestador.ficha.medicacion'), texto('medicacion'))}
          {texto('estadoGeneral') && fila(t('prestador.ficha.estadoGeneral'), texto('estadoGeneral'))}
          {typeof s.pesoAproximadoKg === 'number' &&
            fila(t('prestador.ficha.peso'), t('prestador.ficha.kg', { kg: s.pesoAproximadoKg }))}
          {texto('notas') && fila(t('prestador.ficha.notas'), texto('notas'))}
          {ficha.contactoEmergencia &&
            fila(
              t('prestador.ficha.contacto'),
              [ficha.contactoEmergencia.nombre, ficha.contactoEmergencia.parentesco, ficha.contactoEmergencia.telefono]
                .filter(Boolean)
                .join(' · '),
            )}
        </>
      )}
      <Boton variante="secundario" onPress={() => setAbierta(false)}>
        {t('prestador.ficha.ocultar')}
      </Boton>
    </View>
  );
}

/** Nombre del día de una franja (D-109: va en negrita encima de las horas). */
function nombreDia(f: Franja, t: T): string {
  const dia = textoFranja(f).dia;
  return dia ? t(dia) : '—';
}

/** Texto de una franja de la semana tipo en el idioma de la app. */
function textoDeFranja(f: Franja, t: T): string {
  const x = textoFranja(f);
  return t(x.clave, { dia: x.dia ? t(x.dia) : '—', desde: x.desde, hasta: x.hasta });
}

/**
 * «Mi disponibilidad» (F1-37, D-67): la semana tipo se edita en el teléfono y se guarda entera con
 * «Guardar la semana» (`PUT`); los días sueltos se añaden y se quitan uno a uno (`POST`/`DELETE`).
 * Todo en hora de La Habana. La API vuelve a comprobarlo todo.
 */
function Disponibilidad({ api, idioma, t, alPerderSesion }: Props & { alPerderSesion: () => void }) {
  const cargar = useCallback(() => api.pedir<ResumenDisponibilidad>('GET', '/prestadores/yo/disponibilidad'), [api]);
  const { datos, recargar, textoDeError } = useCargar(cargar, 300_000, alPerderSesion, idioma);
  const guardada = useMemo(() => semanaDeApi(datos?.reglas), [datos]);
  // Lo que se edita; null = igual que lo guardado (se sigue lo que llega de la API).
  const [editada, setEditada] = useState<Franja[] | null>(null);
  const semana = editada ?? guardada;
  const [dia, setDia] = useState<number | null>(null);
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [aviso, setAviso] = useState<string | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const { width, fontScale } = useWindowDimensions();
  // Con poco ancho o letra grande la cifra de horas baja de tamaño para no partirse (D-109).
  const estrecho = width / Math.max(1, fontScale) < 320;

  const nueva = franjaNueva(dia, desde, hasta);
  const problemas = problemasSemana(semana);
  const cambiada = semanaCambiada(guardada, semana);

  const fallar = (x: unknown) => {
    const err = x instanceof ErrorApi ? x : new ErrorApi(0, 'desconocido');
    if (err.estado === 401) alPerderSesion();
    setFallo(textoError(idioma, err.codigo));
  };
  const anadir = () => {
    if (!nueva) return;
    setEditada(semanaDeApi([...semana, nueva]));
    setDesde('');
    setHasta('');
    setAviso(null);
  };
  const quitar = (i: number) => {
    setEditada(semana.filter((_, j) => j !== i));
    setAviso(null);
  };
  const guardar = async () => {
    setFallo(null);
    setAviso(null);
    setOcupado(true);
    try {
      await api.pedir('PUT', '/prestadores/yo/disponibilidad', cuerpoSemana(semana));
      await recargar();
      setEditada(null);
      setAviso(t('prestador.disp.guardada'));
    } catch (x) {
      fallar(x);
    }
    setOcupado(false);
  };

  return (
    <View style={e.contenido}>
      <Text style={e.subtitulo} accessibilityRole="header">
        {t('prestador.disp.titulo')}
      </Text>
      {textoDeError && <Text style={e.error}>{textoDeError}</Text>}
      {fallo && (
        <Text style={e.error} accessibilityLiveRegion="polite">
          {fallo}
        </Text>
      )}
      {aviso && (
        <Text style={e.aviso} accessibilityLiveRegion="polite">
          {aviso}
        </Text>
      )}
      {datos && (
        <>
          <View style={e.tarjeta}>
            <Text style={e.tituloTarjeta} accessibilityRole="header">
              {t('prestador.disp.semana')}
            </Text>
            <View style={e.cifraBloque}>
              <Text style={[e.cifraMedia, estrecho && e.cifraMediaEstrecha]}>
                {t('prestador.disp.horasSemana', { horas: horasSemana(semana) })}
              </Text>
            </View>
            {semana.length === 0 && <Text style={e.suave}>{t('prestador.disp.sinFranjas')}</Text>}
            {semana.map((f, i) => (
              <View key={`${f.dia}-${f.desde}-${f.hasta}-${i}`} style={[e.fila, e.filaLista]}>
                <View style={e.crece} accessible accessibilityLabel={textoDeFranja(f, t)}>
                  <Text style={e.etiqueta}>{nombreDia(f, t)}</Text>
                  <Text style={[e.suave, e.cifrasTabulares]}>
                    {t(cruzaMedianoche(f) ? 'prestador.disp.horasNoche' : 'prestador.disp.horas', {
                      desde: f.desde,
                      hasta: f.hasta,
                    })}
                  </Text>
                </View>
                <Boton
                  variante="secundario"
                  onPress={() => quitar(i)}
                  etiqueta={t('prestador.disp.quitarFranja', { franja: textoDeFranja(f, t) })}
                >
                  {t('prestador.disp.quitar')}
                </Boton>
              </View>
            ))}
            {problemas.map((p) => (
              <Text key={p} style={e.error} accessibilityLiveRegion="polite">
                {t(`prestador.disp.problemas.${p}`)}
              </Text>
            ))}
            {cambiada && <Etiqueta grupo="atencion">{t('prestador.disp.sinGuardar')}</Etiqueta>}
            <Boton onPress={() => void guardar()} desactivado={!cambiada || problemas.length > 0 || ocupado}>
              {t('prestador.disp.guardarSemana')}
            </Boton>
          </View>
          <View style={e.tarjeta}>
            <Text style={e.tituloTarjeta} accessibilityRole="header">
              {t('prestador.disp.anadirFranja')}
            </Text>
            <Text style={e.suave}>{t('prestador.disp.dia')}</Text>
            <View style={e.fila} accessibilityRole="radiogroup">
              {DIAS.map((_, i) => {
                const clave = claveDia(i + 1);
                return (
                  <Boton
                    key={i}
                    variante={dia === i + 1 ? 'primario' : 'secundario'}
                    onPress={() => setDia(i + 1)}
                    rol="radio"
                    marcado={dia === i + 1}
                  >
                    {clave ? t(clave) : ''}
                  </Boton>
                );
              })}
            </View>
            <View style={e.fila}>
              <View style={e.campoEnFila}>
                <CampoHora
                  etiqueta={`${t('prestador.disp.desde')} · ${t('prestador.disp.hora')}`}
                  valor={desde}
                  alCambiar={setDesde}
                />
              </View>
              <View style={e.campoEnFila}>
                <CampoHora
                  etiqueta={`${t('prestador.disp.hasta')} · ${t('prestador.disp.hora')}`}
                  valor={hasta}
                  alCambiar={setHasta}
                />
              </View>
            </View>
            {nueva && (
              <View style={e.datos}>
                <Text style={e.texto}>{textoDeFranja(nueva, t)}</Text>
              </View>
            )}
            {Boolean(desde.trim() || hasta.trim()) && dia !== null && !nueva && (
              <Text style={e.error}>{t('prestador.disp.problemas.hora')}</Text>
            )}
            <Boton variante="secundario" onPress={anadir} desactivado={!nueva}>
              {t('prestador.disp.anadirFranja')}
            </Boton>
          </View>
          <DiasSueltos
            api={api}
            idioma={idioma}
            t={t}
            datos={datos}
            recargar={recargar}
            fallar={fallar}
            limpiarFallo={() => setFallo(null)}
          />
        </>
      )}
    </View>
  );
}

/** Sexo del paciente en el idioma de la app (la API lo manda en español, D-108). */
function textoSexo(sexo: string | null, t: T): string {
  const clave = claveSexo(sexo);
  return clave ? t(`prestador.sexo.${clave}`) : (sexo ?? '—');
}

function textoAviso(a: Aviso, t: T): string {
  if (a.clave === 'requisitos')
    return t('prestador.docs.avisos.requisitos', {
      lista: a.faltan.map((f) => t(`prestador.docs.tipos.${f}`)).join(', '),
    });
  const variables: Record<string, string | number> = {};
  if ('n' in a) variables.n = a.n;
  if ('fecha' in a) variables.fecha = a.fecha;
  return t(`prestador.docs.avisos.${a.clave}`, variables);
}

/**
 * Aviso de arriba de «Ofertas» y «Agenda» (D-121): el plazo del certificado de antecedentes penales vence en
 * 30 días o menos, ya venció o el certificado no es válido. Lleva a «Documentos» para subirlo.
 */
function AvisoAntecedentes({ perfil, t, irADocumentos }: { perfil: PerfilPropio; t: T; irADocumentos: () => void }) {
  const a = avisoAntecedentesUrgente(perfil, hoyHabana());
  if (!a) return null;
  const grave = AVISOS_GRAVES.has(a.clave);
  return (
    <View style={[e.avisoBloque, grave ? e.barraPeligro : e.barraAtencion, e.pie]}>
      <Text style={grave ? e.error : e.avisoFuerte} accessibilityLiveRegion="polite">
        {textoAviso(a, t)}
      </Text>
      <Boton variante="secundario" onPress={irADocumentos}>
        {t('prestador.docs.avisos.subirAntecedentes')}
      </Boton>
    </View>
  );
}

function textoVencimiento(d: DocumentoEnPantalla, t: T): string | null {
  if (!d.vencimiento || d.dias === null) return null;
  if (d.dias < 0) return t('prestador.docs.vencioEl', { fecha: d.vencimiento });
  if (d.dias === 0) return t('prestador.docs.venceHoy');
  if (d.dias === 1) return t('prestador.docs.venceManana');
  if (d.dias <= 30)
    return `${t('prestador.docs.venceEl', { fecha: d.vencimiento })} · ${t('prestador.docs.venceEnDias', { n: d.dias })}`;
  return t('prestador.docs.venceEl', { fecha: d.vencimiento });
}

/** Documentos del prestador (F1-37, D-68): estado de cada uno, vencimientos y lo que falta, desde `GET /prestadores/yo`. */
function Documentos({ api, idioma, t, alPerderSesion }: Props & { alPerderSesion: () => void }) {
  const cargar = useCallback(() => api.pedir<PerfilPropio>('GET', '/prestadores/yo'), [api]);
  const { datos, recargar, textoDeError } = useCargar(cargar, 300_000, alPerderSesion, idioma);
  const hoy = hoyHabana();
  const docs = useMemo(() => documentosEnPantalla(datos?.documentos, hoy), [datos, hoy]);
  const avisos = useMemo(() => (datos ? avisosDocumentos(datos, hoy) : []), [datos, hoy]);

  return (
    <View style={e.contenido}>
      <Text style={e.subtitulo} accessibilityRole="header">
        {t('prestador.docs.titulo')}
      </Text>
      {textoDeError && <Text style={e.error}>{textoDeError}</Text>}
      {avisos.map((a) => {
        const grave = AVISOS_GRAVES.has(a.clave);
        return (
          <View key={a.clave} style={[e.avisoBloque, grave ? e.barraPeligro : e.barraAtencion]}>
            <Text style={grave ? e.error : e.avisoFuerte} accessibilityLiveRegion="polite">
              {textoAviso(a, t)}
            </Text>
          </View>
        );
      })}
      {datos && docs.length === 0 && <Text style={e.texto}>{t('prestador.docs.sinDocumentos')}</Text>}
      {docs.map((d) => {
        const vence = textoVencimiento(d, t);
        const mal = d.situacion === 'vencido' || d.situacion === 'rechazado';
        const grupo = grupoDocumento(d.situacion);
        return (
          <View
            key={d.id}
            style={[e.tarjeta, mal ? e.barraPeligro : d.situacion === 'vencePronto' ? e.barraAtencion : null]}
          >
            <Text style={e.tituloTarjeta}>{t(`prestador.docs.tipos.${d.tipo}`)}</Text>
            <View style={e.fila}>
              <Etiqueta grupo={grupo}>{t(`prestador.docs.situacion.${d.situacion}`)}</Etiqueta>
            </View>
            {vence && <Text style={mal ? e.error : e.suave}>{vence}</Text>}
            {d.nota && (
              <View style={e.datos}>
                <Text style={e.texto}>{t('prestador.docs.nota', { nota: d.nota })}</Text>
              </View>
            )}
            {d.tamano !== null && <Text style={e.suave}>{textoTamano(d.tamano, idioma)}</Text>}
          </View>
        );
      })}
      {datos && <SubirDocumento api={api} idioma={idioma} t={t} alPerderSesion={alPerderSesion} alSubir={recargar} />}
    </View>
  );
}

/** Subida de un documento como cuerpo binario (`POST /prestadores/yo/documentos?tipo=&vencimiento=`, D-68). */
function SubirDocumento({
  api,
  idioma,
  t,
  alPerderSesion,
  alSubir,
}: Props & { alPerderSesion: () => void; alSubir: () => Promise<void> }) {
  const [tipo, setTipo] = useState<TipoDocumento | null>(null);
  const [vencimiento, setVencimiento] = useState('');
  const [archivo, setArchivo] = useState<DocumentPicker.DocumentPickerAsset | null>(null);
  const [intento, setIntento] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const problema = problemaSubida(
    tipo,
    vencimiento,
    archivo ? { tamano: archivo.size ?? null, mime: archivo.mimeType ?? null } : null,
    hoyHabana(),
  );

  const elegir = async () => {
    setAviso(null);
    const r = await DocumentPicker.getDocumentAsync({
      type: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (!r.canceled && r.assets[0]) setArchivo(r.assets[0]);
  };
  const subir = async () => {
    setIntento(true);
    setFallo(null);
    setAviso(null);
    if (problema || !tipo || !archivo?.mimeType) return;
    setOcupado(true);
    try {
      const datos = await (await fetch(archivo.uri)).blob();
      await api.pedir('POST', rutaSubida(tipo, vencimiento), new CuerpoBinario(datos, archivo.mimeType));
      setTipo(null);
      setVencimiento('');
      setArchivo(null);
      setIntento(false);
      setAviso(t('prestador.docs.subir.enviado'));
      await alSubir();
    } catch (x) {
      const err = x instanceof ErrorApi ? x : new ErrorApi(0, 'desconocido');
      if (err.estado === 401) alPerderSesion();
      setFallo(textoError(idioma, err.codigo));
    }
    setOcupado(false);
  };

  return (
    <View style={e.tarjeta}>
      <Text style={e.etiqueta} accessibilityRole="header">
        {t('prestador.docs.subir.titulo')}
      </Text>
      <Text style={e.suave}>{t('prestador.docs.subir.ayuda')}</Text>
      <Text style={e.texto}>{t('prestador.docs.subir.tipo')}</Text>
      <View style={e.fila} accessibilityRole="radiogroup">
        {TIPOS_DOCUMENTO.map((x) => (
          <Boton
            key={x}
            variante={tipo === x ? 'primario' : 'secundario'}
            onPress={() => setTipo(x)}
            rol="radio"
            marcado={tipo === x}
          >
            {t(`prestador.docs.tipos.${x}`)}
          </Boton>
        ))}
      </View>
      <Text style={e.texto}>{t('prestador.docs.subir.vencimiento')}</Text>
      <TextInput
        style={e.campo}
        value={vencimiento}
        onChangeText={setVencimiento}
        accessibilityLabel={t('prestador.docs.subir.vencimiento')}
        placeholder="2027-12-31"
        inputMode="numeric"
      />
      <Boton variante="secundario" onPress={() => void elegir()}>
        {t('prestador.docs.subir.elegir')}
      </Boton>
      {archivo && (
        <Text style={e.texto}>
          {t('prestador.docs.subir.elegido', {
            nombre: archivo.name,
            tamano: textoTamano(archivo.size ?? null, idioma),
          })}
        </Text>
      )}
      {intento && problema && (
        <Text style={e.error} accessibilityLiveRegion="polite">
          {t(`prestador.docs.subir.problemas.${problema}`)}
        </Text>
      )}
      {fallo && (
        <Text style={e.error} accessibilityLiveRegion="polite">
          {fallo}
        </Text>
      )}
      {aviso && (
        <Text style={e.aviso} accessibilityLiveRegion="polite">
          {aviso}
        </Text>
      )}
      <Boton onPress={() => void subir()} desactivado={ocupado}>
        {t('prestador.docs.subir.enviar')}
      </Boton>
    </View>
  );
}

function CampoHora({
  etiqueta,
  valor,
  alCambiar,
}: {
  etiqueta: string;
  valor: string;
  alCambiar: (v: string) => void;
}) {
  return (
    <>
      <Text style={e.suave}>{etiqueta}</Text>
      <TextInput
        style={e.campo}
        value={valor}
        onChangeText={alCambiar}
        placeholder="08:00"
        keyboardType="numbers-and-punctuation"
        maxLength={5}
        accessibilityLabel={etiqueta}
      />
    </>
  );
}

/** Días sueltos: «No puedo» (bloqueo) o «Puedo además» (extra), con fecha y hora de La Habana. */
function DiasSueltos({
  api,
  t,
  datos,
  recargar,
  fallar,
  limpiarFallo,
}: Props & {
  datos: ResumenDisponibilidad;
  recargar: () => Promise<void>;
  fallar: (x: unknown) => void;
  limpiarFallo: () => void;
}) {
  const [tipo, setTipo] = useState<'bloqueo' | 'extra'>('bloqueo');
  const [fechaInicio, setFechaInicio] = useState('');
  const [horaInicio, setHoraInicio] = useState('');
  const [fechaFin, setFechaFin] = useState('');
  const [horaFin, setHoraFin] = useState('');
  const [motivo, setMotivo] = useState('');
  const [problema, setProblema] = useState<ProblemaExcepcion | null>(null);
  const [aviso, setAviso] = useState(false);
  const vigentes = excepcionesVigentes(datos.excepciones);

  const anadir = async () => {
    limpiarFallo();
    setAviso(false);
    const r = excepcionNueva({ tipo, fechaInicio, horaInicio, fechaFin, horaFin, motivo });
    if ('problema' in r) {
      setProblema(r.problema);
      return;
    }
    setProblema(null);
    try {
      await api.pedir('POST', '/prestadores/yo/disponibilidad/excepciones', r.cuerpo);
      setFechaInicio('');
      setHoraInicio('');
      setFechaFin('');
      setHoraFin('');
      setMotivo('');
      setAviso(true);
      await recargar();
    } catch (x) {
      fallar(x);
    }
  };
  const quitar = async (id: string) => {
    limpiarFallo();
    setAviso(false);
    try {
      await api.pedir('DELETE', `/prestadores/yo/disponibilidad/excepciones/${id}`);
      await recargar();
    } catch (x) {
      fallar(x);
    }
  };

  return (
    <View style={e.tarjeta}>
      <Text style={e.tituloTarjeta} accessibilityRole="header">
        {t('prestador.disp.excepciones')}
      </Text>
      {vigentes.length === 0 && <Text style={e.suave}>{t('prestador.disp.sinExcepciones')}</Text>}
      {vigentes.map((x) => {
        const v = textoExcepcion(x);
        const leido = `${t(v.clave, { ...v, tipo: t(v.tipo) })}${x.motivo ? ` · ${x.motivo}` : ''}`;
        return (
          <View key={x.id} style={[e.fila, e.filaLista]}>
            <View style={[e.crece, e.bloqueExcepcion]} accessible accessibilityLabel={leido}>
              <Etiqueta grupo={grupoExcepcion(x.tipo)}>{t(v.tipo)}</Etiqueta>
              <Text style={[e.texto, e.cifrasTabulares]}>{t('prestador.disp.periodo', v)}</Text>
              {x.motivo ? <Text style={e.suave}>{x.motivo}</Text> : null}
            </View>
            <Boton variante="secundario" onPress={() => void quitar(x.id)}>
              {t('prestador.disp.quitar')}
            </Boton>
          </View>
        );
      })}
      <Text style={[e.suave, e.separado]}>{t('prestador.disp.anadirExcepcion')}</Text>
      <View style={e.fila} accessibilityRole="radiogroup">
        {(['bloqueo', 'extra'] as const).map((x) => (
          <Boton
            key={x}
            variante={tipo === x ? 'primario' : 'secundario'}
            onPress={() => setTipo(x)}
            rol="radio"
            marcado={tipo === x}
          >
            {t(`prestador.disp.${x}`)}
          </Boton>
        ))}
      </View>
      {(
        [
          ['desde', fechaInicio, setFechaInicio, horaInicio, setHoraInicio],
          ['hasta', fechaFin, setFechaFin, horaFin, setHoraFin],
        ] as const
      ).map(([cual, fecha, setFecha, hora, setHora]) => (
        <View key={cual} style={e.fila}>
          <View style={e.campoEnFila}>
            <Text style={e.suave}>{`${t(`prestador.disp.${cual}`)} · ${t('prestador.disp.fecha')}`}</Text>
            <TextInput
              style={e.campo}
              value={fecha}
              onChangeText={setFecha}
              placeholder="2027-01-31"
              keyboardType="numbers-and-punctuation"
              maxLength={10}
              accessibilityLabel={`${t(`prestador.disp.${cual}`)} · ${t('prestador.disp.fecha')}`}
            />
          </View>
          <View style={e.campoEnFila}>
            <CampoHora
              etiqueta={`${t(`prestador.disp.${cual}`)} · ${t('prestador.disp.hora')}`}
              valor={hora}
              alCambiar={setHora}
            />
          </View>
        </View>
      ))}
      <Text style={e.suave}>{t('prestador.disp.motivo')}</Text>
      <TextInput
        style={e.campo}
        value={motivo}
        onChangeText={setMotivo}
        maxLength={200}
        accessibilityLabel={t('prestador.disp.motivo')}
      />
      {problema && (
        <Text style={e.error} accessibilityLiveRegion="polite">
          {t(`prestador.disp.problemas.${problema}`)}
        </Text>
      )}
      {aviso && (
        <Text style={e.aviso} accessibilityLiveRegion="polite">
          {t('prestador.disp.excepcionGuardada')}
        </Text>
      )}
      <Boton onPress={() => void anadir()}>{t('prestador.disp.anadirExcepcion')}</Boton>
    </View>
  );
}

function franja(inicio: string, fin: string, idioma: Idioma) {
  const f = new Intl.DateTimeFormat(idioma, {
    timeZone: 'America/Havana',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });
  const h = new Intl.DateTimeFormat(idioma, { timeZone: 'America/Havana', hour: '2-digit', minute: '2-digit' });
  return `${f.format(new Date(inicio))}–${h.format(new Date(fin))}`;
}

/** Ganancias y pagos del prestador (F1-37, D-70) desde `GET /prestadores/yo/ganancias?mes=` (D-69). */
function Ganancias({ api, idioma, t, alPerderSesion }: Props & { alPerderSesion: () => void }) {
  const [mes, setMes] = useState(() => mesHabana());
  const cargar = useCallback(() => api.pedir<GananciasMes>('GET', rutaGanancias(mes)), [api, mes]);
  const { datos, textoDeError } = useCargar(cargar, 300_000, alPerderSesion, idioma);
  const g = datos?.mes === mes ? datos : null;
  const nombre = nombreMes(mes, idioma);
  const liquidaciones = useMemo(() => liquidacionesEnOrden(g?.liquidaciones ?? []), [g]);
  const media = g ? compararConMedia(g.horas.minutos, g.horas.mediaRedMinutos) : null;
  // Con poco ancho o letra grande, el nombre del mes va encima de las flechas y la cifra es algo
  // menor, para que no se parta por dentro (D-108).
  const { width, fontScale } = useWindowDimensions();
  const mesEncima = width / Math.max(1, fontScale) < 320;
  const textoMes = (
    <Text style={e.mesNombre} accessibilityLiveRegion="polite">
      {conMayuscula(nombre)}
    </Text>
  );

  return (
    <View style={e.contenido}>
      <Text style={e.subtitulo} accessibilityRole="header">
        {t('prestador.gan.titulo')}
      </Text>
      {mesEncima && textoMes}
      <View style={[e.selectorMes, mesEncima && e.selectorMesEstrecho]}>
        <Boton
          variante="secundario"
          desactivado={!hayAnterior(mes)}
          etiqueta={t('prestador.gan.mesAnterior')}
          onPress={() => setMes(moverMes(mes, -1))}
        >
          ‹
        </Boton>
        {!mesEncima && textoMes}
        <Boton
          variante="secundario"
          desactivado={!haySiguiente(mes)}
          etiqueta={t('prestador.gan.mesSiguiente')}
          onPress={() => setMes(moverMes(mes, 1))}
        >
          ›
        </Boton>
      </View>
      {textoDeError && <Text style={e.error}>{textoDeError}</Text>}
      {g && (
        <>
          <View style={e.tarjeta}>
            <Text style={e.tituloTarjeta} accessibilityRole="header">
              {t('prestador.gan.saldo')}
            </Text>
            <View
              style={[e.cifraBloque, mesEncima && e.cifraBloqueEstrecho]}
              accessible
              accessibilityLabel={t('prestador.gan.liquidable', { importe: usd(g.saldo.liquidable) })}
            >
              <Text style={e.cifraEtiqueta}>{t('prestador.gan.cifra')}</Text>
              <Text style={[e.cifra, mesEncima && e.cifraEstrecha]}>{usd(g.saldo.liquidable)}</Text>
            </View>
            <FilaImporte
              etiqueta={t('prestador.gan.l.porPagar')}
              importe={usd(g.saldo.porPagar)}
              leido={t('prestador.gan.porPagar', { importe: usd(g.saldo.porPagar) })}
            />
            <FilaImporte
              etiqueta={t('prestador.gan.l.retenido')}
              importe={usd(g.saldo.retenido)}
              leido={t('prestador.gan.retenido', { importe: usd(g.saldo.retenido) })}
            />
            <FilaImporte
              etiqueta={t('prestador.gan.l.disponible')}
              importe={usd(g.saldo.disponible)}
              leido={t('prestador.gan.disponible', { importe: usd(g.saldo.disponible) })}
            />
            {g.saldo.deuda > 0 && (
              <>
                <FilaImporte
                  etiqueta={t('prestador.gan.l.deuda')}
                  importe={usd(g.saldo.deuda)}
                  leido={t('prestador.gan.deuda', { importe: usd(g.saldo.deuda) })}
                  aviso
                />
                <Text style={e.suave}>{t('prestador.gan.deudaAyuda')}</Text>
              </>
            )}
          </View>
          <View style={e.tarjeta}>
            <Text style={e.tituloTarjeta} accessibilityRole="header">
              {t('prestador.gan.ingresos', { mes: nombre })}
            </Text>
            <FilaImporte
              etiqueta={t('prestador.gan.l.servicios')}
              importe={usd(g.ingresos.servicios)}
              leido={t('prestador.gan.servicios', { importe: usd(g.ingresos.servicios) })}
            />
            <FilaImporte
              etiqueta={t('prestador.gan.l.propinas')}
              importe={usd(g.ingresos.propinas)}
              leido={t('prestador.gan.propinas', { importe: usd(g.ingresos.propinas) })}
            />
            <FilaImporte
              etiqueta={t('prestador.gan.l.cancelaciones')}
              importe={usd(g.ingresos.cancelaciones)}
              leido={t('prestador.gan.cancelaciones', { importe: usd(g.ingresos.cancelaciones) })}
            />
            <FilaImporte
              etiqueta={t('prestador.gan.l.total')}
              importe={usd(g.ingresos.total)}
              leido={t('prestador.gan.total', { importe: usd(g.ingresos.total) })}
              total
            />
          </View>
          <View style={e.tarjeta}>
            <Text style={e.tituloTarjeta} accessibilityRole="header">
              {t('prestador.gan.pagos', { mes: nombre })}
            </Text>
            {liquidaciones.length === 0 && <Text style={e.suave}>{t('prestador.gan.sinPagos')}</Text>}
            {liquidaciones.map((l) => (
              <Liquidacion key={l.asientoId} l={l} api={api} idioma={idioma} t={t} alPerderSesion={alPerderSesion} />
            ))}
          </View>
          <View style={e.tarjeta}>
            <Text style={e.tituloTarjeta} accessibilityRole="header">
              {t('prestador.gan.horas', { mes: nombre })}
            </Text>
            <Text style={e.etiqueta}>
              {t('prestador.gan.horasPropias', { horas: textoHoras(g.horas.minutos), n: g.horas.turnos })}
            </Text>
            {media && (
              <Text style={e.texto}>
                {media.clave === 'sinMedia'
                  ? t('prestador.gan.sinMedia')
                  : media.clave === 'comoMedia'
                    ? t('prestador.gan.comoMedia', { media: textoHoras(g.horas.mediaRedMinutos ?? 0) })
                    : t(`prestador.gan.${media.clave}`, {
                        diferencia: textoHoras(media.diferencia),
                        media: textoHoras(g.horas.mediaRedMinutos ?? 0),
                      })}
              </Text>
            )}
            <Text style={e.suave}>{t('prestador.gan.mediaAyuda')}</Text>
          </View>
        </>
      )}
    </View>
  );
}

/** Una liquidación del mes con su comprobante en PDF (`GET /liquidaciones/:id/comprobante`). */
function Liquidacion({
  l,
  api,
  idioma,
  t,
  alPerderSesion,
}: Props & { l: LiquidacionPropia; alPerderSesion: () => void }) {
  const [ocupado, setOcupado] = useState(false);
  const [mensaje, setMensaje] = useState<{ error: boolean; texto: string } | null>(null);
  const descargar = async () => {
    setOcupado(true);
    setMensaje(null);
    const archivo = archivoComprobante(l.asientoId);
    try {
      const ok = await guardarPdf(await api.descargar(rutaComprobante(l.asientoId, idioma)), archivo);
      setMensaje(
        ok
          ? { error: false, texto: t('prestador.gan.descargado', { archivo }) }
          : { error: true, texto: t('prestador.gan.noCompartir') },
      );
    } catch (x) {
      const err = x instanceof ErrorApi ? x : new ErrorApi(0, 'desconocido');
      if (err.estado === 401) alPerderSesion();
      setMensaje({ error: true, texto: textoError(idioma, err.codigo) });
    } finally {
      setOcupado(false);
    }
  };
  return (
    <View style={e.datos}>
      {l.semana && <Text style={e.etiqueta}>{t('prestador.gan.semana', { fecha: l.semana })}</Text>}
      <Text style={e.texto}>
        {t('prestador.gan.pagadoEl', { fecha: fechaHabana(l.fecha), importe: usd(l.pagado) })}
      </Text>
      {l.compensado > 0 && <Text style={e.texto}>{t('prestador.gan.compensado', { importe: usd(l.compensado) })}</Text>}
      <Boton variante="secundario" desactivado={ocupado} onPress={() => void descargar()}>
        {ocupado ? t('prestador.gan.descargando') : t('prestador.gan.descargar')}
      </Boton>
      {mensaje && (
        <Text style={mensaje.error ? e.error : e.texto} accessibilityLiveRegion="polite">
          {mensaje.texto}
        </Text>
      )}
    </View>
  );
}

/** Mi cuenta (A-11, D-80): descargar mis datos y darme de baja. Lo que impide la baja lo dice la API. */
function Cuenta({
  api,
  idioma,
  t,
  alPerderSesion,
  alDarseDeBaja,
}: Props & { alPerderSesion: () => void; alDarseDeBaja: () => void }) {
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [motivos, setMotivos] = useState<MotivoBaja[]>([]);
  const [abierta, setAbierta] = useState(false);
  const [modo, setModo] = useState<ModoBaja>('contrasena');
  const [datos, setDatos] = useState<DatosBaja>({ contrasena: '', destino: '', codigo: '' });
  const [codigoEnviado, setCodigoEnviado] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const cuerpo = cuerpoBaja(modo, datos);

  const conEspera = async (accion: () => Promise<void>) => {
    setOcupado(true);
    setError(null);
    setMotivos([]);
    try {
      await accion();
    } catch (x) {
      if (x instanceof ErrorApi && x.estado === 401 && x.codigo === 'no_autenticado') return alPerderSesion();
      const m = motivosBaja(x);
      setMotivos(m);
      if (!m.length)
        setError(
          x instanceof ErrorApi && x.codigo === 'sin_conexion'
            ? t('comun.sinConexion')
            : textoError(idioma, x instanceof ErrorApi ? x.codigo : undefined),
        );
    } finally {
      setOcupado(false);
    }
  };
  const descargar = () =>
    conEspera(async () => {
      await guardarJson(await api.descargar(RUTA_DATOS), ARCHIVO_DATOS);
      setAviso(t('cuenta.descargado', { archivo: ARCHIVO_DATOS }));
    });
  const pedirCodigo = () =>
    conEspera(async () => {
      await api.publica('POST', '/auth/codigo', { destino: datos.destino.trim(), idioma });
      setCodigoEnviado(true);
    });
  const confirmar = () =>
    conEspera(async () => {
      if (!cuerpo) return;
      await api.pedir('POST', RUTA_BAJA, cuerpo);
      alDarseDeBaja();
    });
  const cambiar = (k: keyof DatosBaja) => (v: string) => setDatos((d) => ({ ...d, [k]: v }));

  return (
    <View style={e.contenido}>
      <Text style={e.subtitulo} accessibilityRole="header">
        {t('cuenta.titulo')}
      </Text>
      {aviso && (
        <Text style={e.aviso} accessibilityLiveRegion="polite">
          {aviso}
        </Text>
      )}
      {error && (
        <Text style={e.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}
      {motivos.length > 0 && (
        <View style={[e.avisoBloque, e.barraPeligro]} accessibilityLiveRegion="polite">
          <Text style={e.error}>{t('cuenta.noSePuede')}</Text>
          {motivos.map((m) => (
            <Text key={m} style={e.texto}>
              {`• ${t(`cuenta.motivos.${m}`)}`}
            </Text>
          ))}
        </View>
      )}
      <View style={e.tarjeta}>
        <Text style={e.tituloTarjeta} accessibilityRole="header">
          {t('cuenta.descargar')}
        </Text>
        <Text style={e.suave}>{t('cuenta.descargarAyuda')}</Text>
        <Boton variante="secundario" desactivado={ocupado} onPress={() => void descargar()}>
          {t('cuenta.descargar')}
        </Boton>
      </View>
      {!abierta ? (
        <Boton variante="secundario" desactivado={ocupado} onPress={() => setAbierta(true)}>
          {t('cuenta.baja')}
        </Boton>
      ) : (
        <View style={[e.tarjeta, e.barraPeligro]}>
          <Text style={e.tituloTarjeta} accessibilityRole="header">
            {t('cuenta.baja')}
          </Text>
          <Text style={e.suave}>{t('cuenta.bajaPrestador')}</Text>
          <View style={[e.avisoBloque, e.barraAtencion]}>
            <Text style={e.avisoFuerte}>{t('cuenta.bajaIrreversible')}</Text>
          </View>
          <View style={e.fila} accessibilityRole="radiogroup">
            <Boton
              rol="radio"
              marcado={modo === 'contrasena'}
              variante={modo === 'contrasena' ? 'primario' : 'secundario'}
              onPress={() => setModo('contrasena')}
            >
              {t('cuenta.conContrasena')}
            </Boton>
            <Boton
              rol="radio"
              marcado={modo === 'codigo'}
              variante={modo === 'codigo' ? 'primario' : 'secundario'}
              onPress={() => setModo('codigo')}
            >
              {t('cuenta.conCodigo')}
            </Boton>
          </View>
          {modo === 'contrasena' ? (
            <>
              <Text style={e.etiqueta}>{t('cuenta.contrasena')}</Text>
              <TextInput
                style={e.campo}
                value={datos.contrasena}
                onChangeText={cambiar('contrasena')}
                secureTextEntry
                autoComplete="current-password"
                accessibilityLabel={t('cuenta.contrasena')}
              />
            </>
          ) : (
            <>
              <Text style={e.etiqueta}>{t('cuenta.destino')}</Text>
              <TextInput
                style={e.campo}
                value={datos.destino}
                onChangeText={cambiar('destino')}
                autoComplete="tel"
                accessibilityLabel={t('cuenta.destino')}
              />
              <Boton
                variante="secundario"
                desactivado={ocupado || datos.destino.trim().length < 3}
                onPress={() => void pedirCodigo()}
              >
                {t('cuenta.pedirCodigo')}
              </Boton>
              {codigoEnviado && <Text style={e.texto}>{t('cuenta.codigoEnviado')}</Text>}
              <Text style={e.etiqueta}>{t('cuenta.codigo')}</Text>
              <TextInput
                style={e.campo}
                value={datos.codigo}
                onChangeText={cambiar('codigo')}
                keyboardType="number-pad"
                maxLength={6}
                autoComplete="one-time-code"
                accessibilityLabel={t('cuenta.codigo')}
              />
            </>
          )}
          <Boton variante="peligro" desactivado={ocupado || !cuerpo} onPress={() => void confirmar()}>
            {t('cuenta.confirmar')}
          </Boton>
          <Boton
            variante="secundario"
            onPress={() => {
              setAbierta(false);
              setDatos({ contrasena: '', destino: '', codigo: '' });
              setMotivos([]);
              setError(null);
            }}
          >
            {t('cuenta.cancelar')}
          </Boton>
        </View>
      )}
    </View>
  );
}

/** Etiqueta de estado (D-107): fondo suave, punto y texto del mismo color; nunca solo color. */
/**
 * Una cifra de Ganancias en fila (D-108): el concepto a la izquierda en gris y el importe a la
 * derecha con cifras tabulares; el lector de pantalla lee la frase entera (`leido`).
 */
function FilaImporte({
  etiqueta,
  importe,
  leido,
  total = false,
  aviso = false,
}: {
  etiqueta: string;
  importe: string;
  leido: string;
  total?: boolean;
  aviso?: boolean;
}) {
  return (
    <View style={[e.filaImporte, total && e.filaImporteTotal]} accessible accessibilityLabel={leido}>
      <Text style={[e.filaImporteEtiqueta, total && e.etiqueta, aviso && e.avisoFuerte]}>{etiqueta}</Text>
      <Text style={[e.importe, total && e.importeTotal, aviso && e.avisoFuerte]}>{importe}</Text>
    </View>
  );
}

function Etiqueta({ grupo, children }: { grupo: GrupoEtiqueta; children: string }) {
  const [fondo, texto] = coloresEtiqueta[grupo];
  return (
    <View style={[e.etiquetaEstado, { backgroundColor: fondo }]}>
      <View style={[e.etiquetaPunto, { backgroundColor: texto }]} />
      <Text style={[e.etiquetaEstadoTexto, { color: texto }]}>{children}</Text>
    </View>
  );
}

const coloresEtiqueta: Record<GrupoEtiqueta, readonly [string, string]> = {
  exito: [tema.color.exitoFondo, tema.color.exitoTexto],
  atencion: [tema.color.atencionFondo, tema.color.atencionTexto],
  activo: [tema.color.infoFondo, tema.color.primarioOscuro],
  neutro: [tema.color.fondoSuave, tema.color.suave],
  peligro: [tema.color.peligroFondo, tema.color.peligroTexto],
};

function Boton({
  children,
  onPress,
  variante = 'primario',
  desactivado = false,
  rol = 'button',
  marcado,
  etiqueta,
}: {
  children: ReactNode;
  onPress: () => void;
  variante?: 'primario' | 'secundario' | 'peligro';
  desactivado?: boolean;
  rol?: 'button' | 'radio';
  marcado?: boolean;
  etiqueta?: string;
}) {
  return (
    <Pressable
      accessibilityRole={rol}
      accessibilityLabel={etiqueta}
      accessibilityState={rol === 'radio' ? { disabled: desactivado, checked: !!marcado } : { disabled: desactivado }}
      disabled={desactivado}
      onPress={onPress}
      style={({ pressed }) => [
        e.boton,
        variante === 'primario' ? e.botonPrimario : variante === 'peligro' ? e.botonPeligro : e.botonSecundario,
        desactivado && e.desactivado,
        pressed && e.pulsado,
      ]}
    >
      <Text style={variante === 'secundario' ? e.textoSecundario : e.textoPrimario}>{children}</Text>
    </Pressable>
  );
}

const { color, letra, espacio, tactil, radio } = tema;
const sombra = {
  shadowColor: '#14242A',
  shadowOpacity: 0.08,
  shadowRadius: 14,
  shadowOffset: { width: 0, height: 6 },
  elevation: 2,
} as const;
const e = StyleSheet.create({
  raiz: { flex: 1, backgroundColor: color.fondo },
  pagina: { paddingBottom: espacio(4) },
  pie: { paddingHorizontal: espacio(2) },
  cabecera: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: espacio(2),
    paddingTop: espacio(6),
    paddingBottom: espacio(3),
    gap: espacio(1.5),
    backgroundColor: color.tinta,
    borderBottomLeftRadius: radio.grande + 4,
    borderBottomRightRadius: radio.grande + 4,
  },
  marca: { flexDirection: 'row', alignItems: 'center', gap: espacio(1.5), flexShrink: 1 },
  marcaSimbolo: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: color.sobreTinta,
    alignItems: 'center',
    justifyContent: 'center',
  },
  marcaBarraV: { position: 'absolute', width: 9, height: 22, borderRadius: 2, backgroundColor: color.tinta },
  marcaBarraH: { position: 'absolute', width: 22, height: 9, borderRadius: 2, backgroundColor: color.tinta },
  marcaPunto: {
    position: 'absolute',
    top: 5,
    right: 5,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: color.acento,
  },
  marcaTextos: { flexShrink: 1 },
  titulo: { fontSize: letra.base + 2, fontWeight: '700', color: color.sobreTinta, flexShrink: 1, letterSpacing: -0.2 },
  tituloZona: { fontSize: letra.base - 3, fontWeight: '600', color: color.sobreTintaSuave, letterSpacing: 0.3 },
  idioma: {
    minHeight: tactil,
    paddingHorizontal: espacio(2),
    borderRadius: radio.pildora,
    borderWidth: 1,
    borderColor: color.sobreTintaSuave,
    justifyContent: 'center',
  },
  idiomaTexto: { fontSize: letra.base - 2, fontWeight: '700', color: color.sobreTinta },
  subtitulo: {
    fontSize: letra.titulo,
    fontWeight: '700',
    color: color.texto,
    marginTop: espacio(2),
    letterSpacing: -0.3,
  },
  pestanas: { flexDirection: 'row', gap: espacio(1), paddingHorizontal: espacio(2), paddingVertical: espacio(2) },
  pestanasEnColumna: { flexDirection: 'column' },
  pestana: {
    minHeight: tactil,
    paddingHorizontal: espacio(2),
    borderRadius: radio.pildora,
    borderWidth: 1,
    borderColor: color.bordeSuave,
    backgroundColor: color.tarjeta,
    justifyContent: 'center',
  },
  pestanaActiva: { backgroundColor: color.primario, borderColor: color.primario },
  pestanaTexto: { fontSize: letra.base - 1, fontWeight: '700', color: color.texto },
  pestanaTextoActiva: { color: color.sobrePrimario },
  contenido: { padding: espacio(2), gap: espacio(2), flexShrink: 0 },
  tarjeta: {
    backgroundColor: color.tarjeta,
    borderColor: color.bordeSuave,
    borderWidth: 1,
    borderRadius: radio.grande,
    padding: espacio(2.5),
    gap: espacio(1.25),
    marginTop: espacio(1),
    ...sombra,
  },
  fila: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio(1), alignItems: 'center' },
  crece: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  texto: { fontSize: letra.base, color: color.texto, lineHeight: letra.base * 1.45 },
  suave: { fontSize: letra.base, color: color.suave, lineHeight: letra.base * 1.45 },
  etiqueta: { fontSize: letra.base, fontWeight: '700', color: color.texto },
  cuenta: { fontSize: letra.grande, fontWeight: '800', color: color.texto, letterSpacing: -0.5 },
  apurada: { color: color.peligro },
  tarjetaUrgente: { borderLeftWidth: 4, borderLeftColor: color.peligroTexto },
  cuentaAtras: {
    flexShrink: 1,
    paddingHorizontal: espacio(1.5),
    paddingVertical: espacio(0.5),
    borderRadius: radio.pildora,
    backgroundColor: color.primarioSuave,
  },
  cuentaAtrasApurada: { backgroundColor: color.peligroFondo },
  cuentaAtrasTexto: {
    fontSize: letra.base,
    fontWeight: '800',
    color: color.primarioOscuro,
    fontVariant: ['tabular-nums'],
  },
  cuentaAtrasTextoApurada: { color: color.peligroTexto },
  franja: { fontSize: letra.titulo - 2, fontWeight: '700', color: color.texto, lineHeight: (letra.titulo - 2) * 1.3 },
  datos: {
    backgroundColor: color.fondoSuave,
    borderRadius: radio.medio,
    paddingHorizontal: espacio(2),
    paddingVertical: espacio(1.5),
    gap: espacio(0.5),
  },
  dia: { gap: espacio(0.25) },
  horaTurno: {
    fontSize: letra.titulo,
    fontWeight: '800',
    color: color.texto,
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  avisoFuerte: { fontSize: letra.base, fontWeight: '700', color: color.aviso },
  // Diseño premium 3, parte 8 (D-108): Ganancias y Documentos.
  tituloTarjeta: { fontSize: letra.base + 2, fontWeight: '700', color: color.texto, letterSpacing: -0.2 },
  selectorMes: { flexDirection: 'row', alignItems: 'center', gap: espacio(1) },
  selectorMesEstrecho: { justifyContent: 'space-between' },
  mesNombre: {
    flex: 1,
    textAlign: 'center',
    fontSize: letra.base + 2,
    fontWeight: '700',
    color: color.texto,
  },
  cifraBloque: {
    backgroundColor: color.primarioSuave,
    borderRadius: radio.medio,
    paddingHorizontal: espacio(1.5),
    paddingVertical: espacio(1.5),
    gap: espacio(0.25),
  },
  cifraEtiqueta: { fontSize: letra.base - 1, fontWeight: '600', color: color.primarioOscuro },
  cifra: {
    fontSize: 40,
    fontWeight: '800',
    color: color.primarioOscuro,
    letterSpacing: -1,
    fontVariant: ['tabular-nums'],
  },
  // Con poco ancho (360 px con letra al 200 %) la cifra no se parte por dentro.
  cifraBloqueEstrecho: { paddingHorizontal: espacio(1) },
  cifraEstrecha: { fontSize: 26, letterSpacing: -0.5 },
  filaImporte: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    columnGap: espacio(2),
    rowGap: espacio(0.25),
    paddingTop: espacio(1),
    borderTopWidth: 1,
    borderTopColor: color.bordeSuave,
  },
  filaImporteTotal: { borderTopWidth: 2, borderTopColor: color.texto },
  filaImporteEtiqueta: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 160,
    fontSize: letra.base,
    color: color.suave,
    lineHeight: letra.base * 1.4,
  },
  importe: { fontSize: letra.base, fontWeight: '700', color: color.texto, fontVariant: ['tabular-nums'] },
  importeTotal: { fontSize: letra.base + 2, fontWeight: '800' },
  // Diseño premium 3, parte 9 (D-109): Disponibilidad y Mi cuenta.
  cifraMedia: {
    fontSize: letra.titulo,
    fontWeight: '800',
    color: color.primarioOscuro,
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
  },
  cifraMediaEstrecha: { fontSize: letra.base, letterSpacing: 0 },
  cifrasTabulares: { fontVariant: ['tabular-nums'] },
  filaLista: { paddingTop: espacio(1), borderTopWidth: 1, borderTopColor: color.bordeSuave },
  bloqueExcepcion: { gap: espacio(0.5), alignItems: 'flex-start' },
  campoEnFila: { flexGrow: 1, flexShrink: 1, flexBasis: 140, gap: espacio(0.5) },
  separado: { marginTop: espacio(1) },
  barraPeligro: { borderLeftWidth: 4, borderLeftColor: color.peligroTexto },
  barraAtencion: { borderLeftWidth: 4, borderLeftColor: color.atencionTexto },
  avisoBloque: {
    backgroundColor: color.tarjeta,
    borderColor: color.bordeSuave,
    borderWidth: 1,
    borderRadius: radio.medio,
    paddingHorizontal: espacio(2),
    paddingVertical: espacio(1.5),
  },
  etiquetaEstado: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: espacio(0.75),
    paddingHorizontal: espacio(1.25),
    paddingVertical: espacio(0.5),
    borderRadius: radio.pildora,
    maxWidth: '100%',
  },
  etiquetaPunto: { width: 8, height: 8, borderRadius: 4 },
  etiquetaEstadoTexto: { fontSize: letra.base - 2, fontWeight: '700', flexShrink: 1 },
  urgente: { fontSize: letra.base, fontWeight: '700', color: color.peligro },
  aviso: { fontSize: letra.base, color: color.aviso },
  error: { fontSize: letra.base, color: color.peligro, fontWeight: '600' },
  campo: {
    minHeight: tactil + 4,
    borderWidth: 1.5,
    borderColor: color.borde,
    borderRadius: radio.medio,
    paddingHorizontal: espacio(2),
    fontSize: letra.base,
    color: color.texto,
    backgroundColor: color.tarjeta,
  },
  campoLargo: { minHeight: tactil * 2, paddingVertical: espacio(1), textAlignVertical: 'top' },
  casilla: { minHeight: tactil, justifyContent: 'center' },
  // Bitácora de un toque (D-115): botones grandes en rejilla y opciones como píldoras.
  bitacora: { gap: espacio(1.25), marginTop: espacio(1) },
  rejilla: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio(1) },
  botonRapido: {
    minHeight: tactil + 8,
    minWidth: 120,
    flexGrow: 1,
    flexBasis: 120,
    borderRadius: radio.medio,
    borderWidth: 1.5,
    borderColor: color.primario,
    backgroundColor: color.primarioSuave,
    paddingHorizontal: espacio(1.5),
    paddingVertical: espacio(1),
    justifyContent: 'center',
  },
  textoRapido: { fontSize: letra.base, fontWeight: '700', color: color.primarioOscuro, textAlign: 'center' },
  opcion: {
    minHeight: tactil,
    maxWidth: '100%',
    borderRadius: radio.pildora,
    borderWidth: 1.5,
    borderColor: color.bordeSuave,
    backgroundColor: color.tarjeta,
    paddingHorizontal: espacio(2),
    paddingVertical: espacio(0.75),
    justifyContent: 'center',
  },
  opcionMarcada: { borderColor: color.primario, backgroundColor: color.primarioSuave },
  opcionTexto: { fontSize: letra.base, color: color.texto, flexShrink: 1 },
  opcionTextoMarcada: { fontSize: letra.base, fontWeight: '700', color: color.primarioOscuro },
  anotado: { fontSize: letra.base, fontWeight: '700', color: color.exitoTexto },
  ficha: {
    gap: espacio(1),
    padding: espacio(2),
    borderRadius: radio.medio,
    backgroundColor: color.fondoSuave,
  },
  boton: {
    minHeight: tactil,
    minWidth: tactil,
    maxWidth: '100%',
    borderRadius: radio.pildora,
    paddingHorizontal: espacio(2.5),
    // Un texto de dos renglones no roza el borde de la píldora (D-109).
    paddingVertical: espacio(0.75),
    justifyContent: 'center',
    alignItems: 'center',
    marginVertical: espacio(0.5),
  },
  botonPrimario: {
    backgroundColor: color.primario,
    shadowColor: color.primarioOscuro,
    shadowOpacity: 0.3,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  botonSecundario: { backgroundColor: color.tarjeta, borderWidth: 1.5, borderColor: color.primario },
  botonPeligro: { backgroundColor: color.peligro },
  textoPrimario: {
    fontSize: letra.base,
    fontWeight: '700',
    color: color.sobrePrimario,
    flexShrink: 1,
    textAlign: 'center',
  },
  textoSecundario: {
    fontSize: letra.base,
    fontWeight: '700',
    color: color.primario,
    flexShrink: 1,
    textAlign: 'center',
  },
  desactivado: { opacity: 0.45 },
  pulsado: { opacity: 0.8 },
});
