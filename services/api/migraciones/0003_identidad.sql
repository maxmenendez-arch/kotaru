-- 0003: identidad. Usuarios con roles y códigos de acceso de un solo uso.
-- El código nunca se guarda en claro: solo su HMAC. Teléfonos en E.164 (+53 y extranjeros).

CREATE TABLE usuario (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  roles           text[] NOT NULL DEFAULT '{}',
  telefono        text UNIQUE CHECK (telefono ~ '^\+[1-9][0-9]{6,14}$'),
  email           text UNIQUE CHECK (email = lower(email)),
  idioma          text NOT NULL DEFAULT 'es-CU' CHECK (idioma IN ('es-CU', 'en')),
  pais            text,
  estado          text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'suspendido', 'baja')),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz NOT NULL DEFAULT now(),
  CHECK (telefono IS NOT NULL OR email IS NOT NULL),
  CHECK (roles <@ ARRAY['cliente', 'observador', 'prestador', 'coordinador', 'verificador', 'soporte', 'finanzas', 'administrador']::text[])
);

CREATE TABLE codigo_acceso (
  id          bigserial PRIMARY KEY,
  destino     text NOT NULL,
  canal       text NOT NULL CHECK (canal IN ('sms', 'email')),
  hash        bytea NOT NULL,
  intentos    integer NOT NULL DEFAULT 0,
  creado_en   timestamptz NOT NULL DEFAULT now(),
  expira_en   timestamptz NOT NULL,
  usado_en    timestamptz,
  anulado_en  timestamptz
);

CREATE INDEX codigo_acceso_destino_idx ON codigo_acceso (destino, creado_en DESC);
