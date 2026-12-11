/**
 * Textos en español de Cuba: el idioma por defecto y la fuente de la estructura. El inglés
 * debe tener exactamente las mismas claves (lo exige el tipo y una prueba).
 * Variables entre llaves: {nombre}. Los textos públicos de servicios y precios se editarán
 * desde el panel y pasarán por el abogado (D-06); aquí solo va el texto de la interfaz.
 */
export const es = {
  comun: {
    vistaPrevia: 'Vista previa privada · en construcción',
    enConstruccion: 'Esta parte se está construyendo.',
    cargando: 'Cargando…',
    reintentar: 'Reintentar',
    pendienteEnvio: 'Pendiente de envío',
    enviado: 'Enviado',
    sinConexion: 'Sin conexión. Lo enviaremos cuando vuelva la red.',
  },
  sitio: {
    entrada:
      'Cuidados básicos de enfermería y cuidado de personas en Cuba, con prestadores verificados, asignación justa y una bitácora del cuidado para toda la familia.',
    entrarApp: 'Entrar a la web app',
    pie: '{marca} es una plataforma de {empresa}. No da consejo médico ni sustituye a los servicios de emergencia.',
  },
  app: {
    titulo: 'Web app de cliente',
    descripcion: 'Aquí podrás pedir una enfermera, un enfermero o un cuidador para tu familiar en menos de 3 minutos.',
    volverAPedir: 'Volver a pedir a {nombre}',
    aceptarPlan: 'Aceptar todos los turnos del plan',
  },
  panel: {
    titulo: 'Panel de operaciones · {marca}',
    descripcion: 'Coordinación, verificación de prestadores, soporte, finanzas y configuración. En construcción.',
    estadoSistema: 'Estado del sistema',
    sinApi: 'No pude consultar la API.',
    estado: 'Estado',
    version: 'Versión',
    entorno: 'Entorno',
    baseDeDatos: 'Base de datos',
    redis: 'Redis',
  },
  acceso: {
    tuTelefonoOEmail: 'Tu teléfono o email',
    enviarCodigo: 'Enviar código',
    codigoEnviado: 'Te enviamos un código de 6 dígitos. Vence en 10 minutos.',
    escribeCodigo: 'Escribe el código',
    entrar: 'Entrar',
  },
  errores: {
    datos_invalidos: 'Revisa los datos marcados.',
    destino_invalido: 'Ese teléfono o email no parece válido.',
    demasiados_codigos: 'Pediste demasiados códigos. Espera 15 minutos y vuelve a intentarlo.',
    codigo_invalido: 'El código no es correcto o ya venció.',
    demasiados_intentos: 'Demasiados intentos. Pide un código nuevo.',
    cuenta_no_activa: 'Tu cuenta no está activa. Escríbenos a soporte.',
    no_autenticado: 'Tu sesión terminó. Vuelve a entrar.',
    rol_insuficiente: 'No tienes permiso para hacer esto.',
    reutilizacion_detectada: 'Por seguridad cerramos tu sesión. Vuelve a entrar.',
    renovacion_invalida: 'Tu sesión terminó. Vuelve a entrar.',
    desconocido: 'Algo salió mal. Inténtalo de nuevo.',
  },
};

/** Misma forma que `es`, con cadenas cualesquiera. */
type Forma<T> = { [K in keyof T]: T[K] extends string ? string : Forma<T[K]> };
export type Textos = Forma<typeof es>;
