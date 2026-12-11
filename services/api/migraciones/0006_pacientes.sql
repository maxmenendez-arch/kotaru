-- 0006: clientes, pacientes y familiares observadores.
-- Quien paga (cliente) y quien recibe el cuidado (paciente) son siempre entidades distintas.
-- Datos de salud y contacto de emergencia van cifrados por campo (e24c1...), nunca en claro.

CREATE TABLE cliente (
  usuario_id             uuid PRIMARY KEY REFERENCES usuario (id),
  membresia              text,
  creditos_usd           numeric(10, 2) NOT NULL DEFAULT 0 CHECK (creditos_usd >= 0),
  prestadores_bloqueados uuid[] NOT NULL DEFAULT '{}',
  creado_en              timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE paciente (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cliente_id            uuid NOT NULL REFERENCES cliente (usuario_id),
  nombre                text NOT NULL CHECK (length(trim(nombre)) BETWEEN 2 AND 120),
  anio_nacimiento       integer CHECK (anio_nacimiento BETWEEN 1900 AND 2100),
  sexo                  text NOT NULL CHECK (sexo IN ('mujer', 'hombre', 'otro')),
  salud_cifrada         text NOT NULL CHECK (salud_cifrada LIKE 'e24c1.%'),
  contacto_cifrado      text CHECK (contacto_cifrado LIKE 'e24c1.%'),
  -- Paciente con demencia u otra incapacidad: consentimiento de su responsable (quién, parentesco, cuándo).
  consentimiento        jsonb,
  creado_en             timestamptz NOT NULL DEFAULT now(),
  actualizado_en        timestamptz NOT NULL DEFAULT now(),
  archivado_en          timestamptz
);

CREATE INDEX paciente_cliente_idx ON paciente (cliente_id) WHERE archivado_en IS NULL;

CREATE TABLE familiar_observador (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  paciente_id uuid NOT NULL REFERENCES paciente (id),
  destino     text NOT NULL,                -- teléfono E.164 o email al que se invitó
  usuario_id  uuid REFERENCES usuario (id), -- se rellena al aceptar
  estado      text NOT NULL DEFAULT 'invitado' CHECK (estado IN ('invitado', 'activo', 'revocado')),
  permisos    text[] NOT NULL DEFAULT '{bitacora,avisos}' CHECK (permisos <@ ARRAY['bitacora', 'avisos']::text[]),
  invitado_por uuid NOT NULL REFERENCES usuario (id),
  creado_en   timestamptz NOT NULL DEFAULT now(),
  aceptado_en timestamptz,
  UNIQUE (paciente_id, destino)
);
