-- 0020: confirmación previa y sustitución (F1-24).
-- Recordatorios enviados por turno (en horas antes del inicio), confirmación del prestador y el
-- reloj de una sustitución abierta (mientras exista, el motor trata el turno como urgente).

ALTER TABLE turno ADD COLUMN confirmado_en timestamptz;
ALTER TABLE turno ADD COLUMN recordatorios_enviados integer[] NOT NULL DEFAULT '{}';
ALTER TABLE turno ADD COLUMN sustitucion_desde timestamptz;

-- Cada sustitución: quién falló, por qué, si fue justificada, quién cubrió y cuándo.
CREATE TABLE sustitucion (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  turno_id              uuid NOT NULL REFERENCES turno (id),
  solicitud_id          uuid NOT NULL REFERENCES solicitud (id),
  prestador_saliente    uuid NOT NULL REFERENCES prestador (usuario_id),
  causa                 text NOT NULL CHECK (causa IN ('sin_confirmacion', 'no_presentado', 'cancelacion_prestador')),
  motivo                text,
  justificada           boolean NOT NULL,
  actor_tipo            text NOT NULL CHECK (actor_tipo IN ('prestador', 'coordinador', 'sistema')),
  actor_id              uuid,
  iniciada_en           timestamptz NOT NULL,
  plazo_hasta           timestamptz NOT NULL,
  prestador_entrante    uuid REFERENCES prestador (usuario_id),
  cubierta_en           timestamptz,
  compensacion_centavos integer NOT NULL DEFAULT 0 CHECK (compensacion_centavos >= 0),
  UNIQUE (turno_id, prestador_saliente)
);

CREATE INDEX sustitucion_abierta_idx ON sustitucion (iniciada_en) WHERE cubierta_en IS NULL;
CREATE INDEX sustitucion_saliente_idx ON sustitucion (prestador_saliente, iniciada_en DESC);

-- Falta sin causa justificada: queda registrada y penaliza (puntos para la revisión de cuenta).
CREATE TABLE penalizacion_prestador (
  id             bigserial PRIMARY KEY,
  prestador_id   uuid NOT NULL REFERENCES prestador (usuario_id),
  sustitucion_id uuid NOT NULL UNIQUE REFERENCES sustitucion (id),
  causa          text NOT NULL,
  puntos         integer NOT NULL CHECK (puntos > 0),
  creado_en      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX penalizacion_prestador_idx ON penalizacion_prestador (prestador_id, creado_en DESC);

-- Saldo a favor del cliente (compensaciones). Se descontará del siguiente pago cuando exista ese paso.
CREATE TABLE credito_cliente (
  id               bigserial PRIMARY KEY,
  cliente_id       uuid NOT NULL REFERENCES cliente (usuario_id),
  importe_centavos integer NOT NULL CHECK (importe_centavos > 0),
  motivo           text NOT NULL,
  referencia       uuid,
  clave            text NOT NULL UNIQUE,
  creado_en        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX credito_cliente_idx ON credito_cliente (cliente_id, creado_en DESC);

-- El recordatorio con confirmación obligatoria es crítico (push y SMS): si no llega, hay sustitución y penalización.
ALTER TABLE notificacion DROP CONSTRAINT notificacion_evento_check;
ALTER TABLE notificacion ADD CONSTRAINT notificacion_evento_check
  CHECK (evento IN ('asignacion', 'cambio', 'cancelacion', 'emergencia', 'aviso', 'recordatorio'));
