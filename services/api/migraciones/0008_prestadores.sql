-- 0008: prestadores y verificación. Documentos cifrados fuera de la base (solo su ruta y huella).
-- Antecedentes penales: se guarda solo «verificado sí o no» y la fecha; el archivo se borra tras revisar.

CREATE TABLE prestador (
  usuario_id              uuid PRIMARY KEY REFERENCES usuario (id),
  nombre                  text NOT NULL CHECK (length(trim(nombre)) BETWEEN 2 AND 120),
  sexo                    text NOT NULL CHECK (sexo IN ('mujer', 'hombre')),
  tipo                    text NOT NULL CHECK (tipo IN ('enfermeria', 'cuidado')),
  figura_legal            text,                  -- p. ej. trabajador por cuenta propia (pendiente de validación legal)
  relacion_empresa        text,
  municipios              text[] NOT NULL DEFAULT '{}',
  servicios               text[] NOT NULL DEFAULT '{}',
  certificaciones         text[] NOT NULL DEFAULT '{}', -- solo las verificadas
  capacidades             text[] NOT NULL DEFAULT '{}',
  lat                     double precision,
  lon                     double precision,
  distancia_maxima_km     numeric(5, 1),
  estado                  text NOT NULL DEFAULT 'solicitud'
    CHECK (estado IN ('solicitud', 'entrevista', 'aprobado', 'rechazado', 'suspendido', 'baja')),
  motivo_estado           text,
  en_periodo_prueba       boolean NOT NULL DEFAULT true,
  calificacion_media      numeric(3, 2),
  servicios_completados   integer NOT NULL DEFAULT 0,
  deuda_efectivo_usd      numeric(10, 2) NOT NULL DEFAULT 0,
  nivel                   text NOT NULL DEFAULT 'inicial',
  antecedentes_verificados boolean,
  antecedentes_fecha      date,
  codigo_conducta_aceptado_en timestamptz,
  entrevista_ok           boolean NOT NULL DEFAULT false,
  prueba_ok               boolean NOT NULL DEFAULT false,
  referencias_cifradas    text CHECK (referencias_cifradas LIKE 'e24c1.%'),
  reverificar_antes       date,
  creado_en               timestamptz NOT NULL DEFAULT now(),
  aprobado_en             timestamptz
);

CREATE TABLE documento_verificacion (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prestador_id  uuid NOT NULL REFERENCES prestador (usuario_id),
  tipo          text NOT NULL CHECK (tipo IN ('carne_identidad', 'selfie', 'titulo_enfermeria', 'certificado_cuidadores',
                                               'antecedentes_penales', 'otro')),
  estado        text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aprobado', 'rechazado')),
  archivo_ruta  text,           -- null cuando se borró
  archivo_sha256 text,
  tamano        integer,
  tipo_mime     text CHECK (tipo_mime IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  vencimiento   date,
  verificador_id uuid REFERENCES usuario (id),
  revisado_en   timestamptz,
  nota          text,
  creado_en     timestamptz NOT NULL DEFAULT now(),
  borrado_en    timestamptz
);

CREATE INDEX documento_prestador_idx ON documento_verificacion (prestador_id, tipo);
CREATE INDEX prestador_estado_idx ON prestador (estado);
