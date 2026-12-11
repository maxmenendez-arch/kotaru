import type { Textos } from './es';

/** English, for payers abroad. Must have exactly the same keys as `es`. */
export const en: Textos = {
  comun: {
    vistaPrevia: 'Private preview · under construction',
    enConstruccion: 'This part is being built.',
    cargando: 'Loading…',
    reintentar: 'Try again',
    pendienteEnvio: 'Waiting to send',
    enviado: 'Sent',
    sinConexion: 'No connection. We will send it when the network is back.',
  },
  sitio: {
    entrada:
      'Basic nursing care and personal care in Cuba, with verified caregivers, fair assignment and a care log for the whole family.',
    entrarApp: 'Open the web app',
    pie: '{marca} is a platform by {empresa}. It does not give medical advice or replace emergency services.',
  },
  app: {
    titulo: 'Client web app',
    descripcion: 'Here you will be able to book a nurse or a caregiver for your relative in under 3 minutes.',
    volverAPedir: 'Book {nombre} again',
    aceptarPlan: 'Accept every shift in the plan',
  },
  panel: {
    titulo: 'Operations panel · {marca}',
    descripcion: 'Coordination, caregiver verification, support, finance and settings. Under construction.',
    estadoSistema: 'System status',
    sinApi: 'Could not reach the API.',
    estado: 'Status',
    version: 'Version',
    entorno: 'Environment',
    baseDeDatos: 'Database',
    redis: 'Redis',
  },
  acceso: {
    tuTelefonoOEmail: 'Your phone or email',
    enviarCodigo: 'Send code',
    codigoEnviado: 'We sent you a 6-digit code. It expires in 10 minutes.',
    escribeCodigo: 'Enter the code',
    entrar: 'Sign in',
  },
  errores: {
    datos_invalidos: 'Please check the highlighted fields.',
    destino_invalido: 'That phone or email does not look valid.',
    demasiados_codigos: 'Too many codes requested. Wait 15 minutes and try again.',
    codigo_invalido: 'The code is wrong or has expired.',
    demasiados_intentos: 'Too many attempts. Request a new code.',
    cuenta_no_activa: 'Your account is not active. Please contact support.',
    no_autenticado: 'Your session ended. Please sign in again.',
    rol_insuficiente: 'You are not allowed to do this.',
    reutilizacion_detectada: 'For your security we closed your session. Please sign in again.',
    renovacion_invalida: 'Your session ended. Please sign in again.',
    desconocido: 'Something went wrong. Please try again.',
  },
};
