import type { Idioma } from '@e24/config';
import { idiomaPreferido, t as traducir, textoError, type ClaveTexto } from '@e24/textos';
import { getLocales } from 'expo-localization';
import * as SecureStore from 'expo-secure-store';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { agruparAgenda, type DiaAgenda, nombreServicio, type TurnoAgenda } from './agenda';
import { Api, ErrorApi, type Sesion } from './api';
import { cuentaAtras, MOTIVOS_RECHAZO, ofertasVigentes, type MotivoRechazo, type Oferta } from './ofertas';
import { almacenEnMemoria, almacenTolerante, type AlmacenSeguro } from './sesion';
import { tema } from './tema';

const BASE = process.env.EXPO_PUBLIC_API_URL ?? 'https://enfermera24.com/api/v1';

/** Keystore/Keychain en el teléfono; en el simulador web, solo memoria (nunca localStorage). */
function almacenDelDispositivo(): AlmacenSeguro {
  if (Platform.OS === 'web') return almacenEnMemoria();
  return almacenTolerante({
    leer: (c) => SecureStore.getItemAsync(c),
    escribir: (c, v) => (v === null ? SecureStore.deleteItemAsync(c) : SecureStore.setItemAsync(c, v)),
  });
}

type T = (clave: ClaveTexto, variables?: Record<string, string | number>) => string;

export default function App() {
  const api = useMemo(() => new Api(almacenDelDispositivo(), BASE), []);
  const [idioma, setIdioma] = useState<Idioma>(() => idiomaPreferido(getLocales().map((l) => l.languageTag)));
  const [estado, setEstado] = useState<'cargando' | 'fuera' | 'dentro'>('cargando');
  const [pestana, setPestana] = useState<'ofertas' | 'agenda'>('ofertas');
  const t: T = useCallback((c, v) => traducir(idioma, c, v), [idioma]);
  // Pantalla estrecha o letra muy grande: las pestañas van una debajo de otra.
  const estrecho = useWindowDimensions().width < 260;

  useEffect(() => {
    void api.cargar().then((hay) => setEstado(hay ? 'dentro' : 'fuera'));
  }, [api]);

  const alPerderSesion = useCallback(() => setEstado('fuera'), []);

  return (
    <ScrollView style={e.raiz} contentContainerStyle={e.pagina}>
      <StatusBar style="dark" />
      <View style={e.cabecera}>
        <Text style={e.titulo} accessibilityRole="header">
          {t('prestador.titulo')}
        </Text>
        <Boton variante="secundario" onPress={() => setIdioma(idioma === 'en' ? 'es-CU' : 'en')}>
          {t('prestador.idioma')}
        </Boton>
      </View>
      {estado === 'fuera' && <Entrar api={api} idioma={idioma} t={t} alEntrar={() => setEstado('dentro')} />}
      {estado === 'dentro' && (
        <>
          <View style={[e.pestanas, estrecho && e.pestanasEnColumna]} accessibilityRole="tablist">
            {(['ofertas', 'agenda'] as const).map((p) => (
              <Boton key={p} variante={pestana === p ? 'primario' : 'secundario'} onPress={() => setPestana(p)}>
                {t(`prestador.${p}`)}
              </Boton>
            ))}
          </View>
          {pestana === 'ofertas' ? (
            <Ofertas api={api} idioma={idioma} t={t} alPerderSesion={alPerderSesion} />
          ) : (
            <Agenda api={api} idioma={idioma} t={t} alPerderSesion={alPerderSesion} />
          )}
          <View style={e.pie}>
            <Boton variante="secundario" onPress={() => void api.salir().then(() => setEstado('fuera'))}>
              {t('prestador.salir')}
            </Boton>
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
  const [enviado, setEnviado] = useState<{ codigoDemo?: string } | null>(null);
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
          <View key={o.id} style={e.tarjeta}>
            {o.urgente && <Text style={e.urgente}>{t('prestador.urgente')}</Text>}
            <Text style={[e.cuenta, c.apurada && e.apurada]} accessibilityLiveRegion="polite">
              {c.vencida ? t('prestador.vencida') : t('prestador.venceEn', { tiempo: c.texto })}
            </Text>
            <Text style={e.texto}>{franja(o.inicio, o.fin, idioma)}</Text>
            <Text style={e.texto}>{t('prestador.municipio', { municipio: o.municipio })}</Text>
            {o.edadPaciente !== null && (
              <Text style={e.texto}>
                {t('prestador.paciente', { sexo: o.sexoPaciente ?? '—', edad: o.edadPaciente })}
              </Text>
            )}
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

function Agenda({ api, idioma, t, alPerderSesion }: Props & { alPerderSesion: () => void }) {
  const cargar = useCallback(() => api.pedir<TurnoAgenda[]>('GET', '/prestadores/yo/agenda'), [api]);
  const { datos, error, textoDeError } = useCargar(cargar, 60_000, alPerderSesion, idioma);
  const dias: DiaAgenda[] = agruparAgenda(datos ?? [], Date.now());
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
          <Text style={e.subtitulo} accessibilityRole="header">
            {d.etiqueta === 'hoy' ? t('prestador.hoy') : d.etiqueta === 'manana' ? t('prestador.manana') : d.fecha}
          </Text>
          {d.turnos.map((x) => (
            <View key={x.id} style={e.tarjeta}>
              <Text style={e.cuenta}>
                {x.desde}–{x.hasta}
              </Text>
              <Text style={e.texto}>{nombreServicio(x, idioma)}</Text>
              {x.direccion && <Text style={e.texto}>{x.direccion}</Text>}
            </View>
          ))}
        </View>
      ))}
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

function Boton({
  children,
  onPress,
  variante = 'primario',
  desactivado = false,
}: {
  children: ReactNode;
  onPress: () => void;
  variante?: 'primario' | 'secundario';
  desactivado?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: desactivado }}
      disabled={desactivado}
      onPress={onPress}
      style={({ pressed }) => [
        e.boton,
        variante === 'primario' ? e.botonPrimario : e.botonSecundario,
        desactivado && e.desactivado,
        pressed && e.pulsado,
      ]}
    >
      <Text style={variante === 'primario' ? e.textoPrimario : e.textoSecundario}>{children}</Text>
    </Pressable>
  );
}

const { color, letra, espacio, tactil } = tema;
const e = StyleSheet.create({
  raiz: { flex: 1, backgroundColor: color.fondo },
  pagina: { paddingTop: espacio(5), paddingBottom: espacio(4) },
  pie: { paddingHorizontal: espacio(2) },
  cabecera: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: espacio(2),
    gap: espacio(1),
  },
  titulo: { fontSize: letra.titulo, fontWeight: '700', color: color.texto, flexShrink: 1 },
  subtitulo: { fontSize: letra.titulo, fontWeight: '700', color: color.texto, marginTop: espacio(2) },
  pestanas: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio(1), padding: espacio(2), flexShrink: 0 },
  pestanasEnColumna: { flexDirection: 'column' },
  contenido: { padding: espacio(2), gap: espacio(2), flexShrink: 0 },
  tarjeta: {
    backgroundColor: color.tarjeta,
    borderColor: color.borde,
    borderWidth: 1,
    borderRadius: 12,
    padding: espacio(2),
    gap: espacio(1),
    marginTop: espacio(1),
  },
  fila: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio(1) },
  texto: { fontSize: letra.base, color: color.texto },
  suave: { fontSize: letra.base, color: color.suave },
  etiqueta: { fontSize: letra.base, fontWeight: '600', color: color.texto },
  cuenta: { fontSize: letra.grande, fontWeight: '700', color: color.texto },
  apurada: { color: color.peligro },
  urgente: { fontSize: letra.base, fontWeight: '700', color: color.peligro },
  aviso: { fontSize: letra.base, color: color.aviso },
  error: { fontSize: letra.base, color: color.peligro, fontWeight: '600' },
  campo: {
    minHeight: tactil,
    borderWidth: 2,
    borderColor: color.borde,
    borderRadius: 8,
    paddingHorizontal: espacio(1.5),
    fontSize: letra.base,
    color: color.texto,
  },
  boton: {
    minHeight: tactil,
    minWidth: tactil,
    borderRadius: 8,
    paddingHorizontal: espacio(2),
    justifyContent: 'center',
    alignItems: 'center',
    marginVertical: espacio(0.5),
  },
  botonPrimario: { backgroundColor: color.primario },
  botonSecundario: { backgroundColor: color.fondo, borderWidth: 2, borderColor: color.primario },
  textoPrimario: { fontSize: letra.base, fontWeight: '700', color: color.sobrePrimario },
  textoSecundario: { fontSize: letra.base, fontWeight: '700', color: color.primario },
  desactivado: { opacity: 0.45 },
  pulsado: { opacity: 0.8 },
});
