-- 0021: check-in y check-out (F1-25).
-- Código de 4 dígitos por turno (lo ve el cliente o lo dicta la coordinación), check-in con ubicación
-- opcional, alerta de retraso, check-out con horas reales y confirmación del cliente o un familiar.

ALTER TABLE turno ADD COLUMN codigo_checkin text CHECK (codigo_checkin ~ '^[0-9]{4}$');
ALTER TABLE turno ADD COLUMN checkin_intentos_fallidos integer NOT NULL DEFAULT 0;
ALTER TABLE turno ADD COLUMN checkin_en timestamptz;
ALTER TABLE turno ADD COLUMN checkin_ubicacion jsonb;
ALTER TABLE turno ADD COLUMN checkin_recibido_en timestamptz;
ALTER TABLE turno ADD COLUMN alerta_retraso_en timestamptz;
ALTER TABLE turno ADD COLUMN checkout_en timestamptz;
ALTER TABLE turno ADD COLUMN checkout_ubicacion jsonb;
ALTER TABLE turno ADD COLUMN minutos_reales integer CHECK (minutos_reales >= 0);
ALTER TABLE turno ADD COLUMN resumen text;
ALTER TABLE turno ADD COLUMN cobrado_efectivo boolean NOT NULL DEFAULT false;
ALTER TABLE turno ADD COLUMN checkout_confirmado_en timestamptz;
ALTER TABLE turno ADD COLUMN checkout_confirmado_por uuid REFERENCES usuario (id);
ALTER TABLE turno ADD COLUMN checkout_conforme boolean;
ALTER TABLE turno ADD COLUMN checkout_comentario text;

CREATE INDEX turno_sin_checkin_idx ON turno (inicio)
  WHERE checkin_en IS NULL AND estado IN ('asignado', 'confirmado') AND alerta_retraso_en IS NULL;

-- Idempotencia de lo que llega del móvil: misma clave del mismo usuario → misma respuesta, sin repetir el cambio.
CREATE TABLE operacion_movil (
  usuario_id uuid NOT NULL REFERENCES usuario (id),
  clave      text NOT NULL CHECK (length(clave) BETWEEN 8 AND 100),
  operacion  text NOT NULL,
  respuesta  jsonb,
  creado_en  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (usuario_id, clave)
);

-- Horas extra: las pide el cliente, las acepta (o no) el prestador y se cobran aparte.
CREATE TABLE horas_extra (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  turno_id        uuid NOT NULL REFERENCES turno (id),
  solicitud_id    uuid NOT NULL REFERENCES solicitud (id),
  minutos         integer NOT NULL CHECK (minutos BETWEEN 30 AND 480),
  precio_centavos integer NOT NULL CHECK (precio_centavos > 0),
  estado          text NOT NULL DEFAULT 'pedida' CHECK (estado IN ('pedida', 'aceptada', 'rechazada')),
  pedida_por      uuid NOT NULL REFERENCES usuario (id),
  pedida_en       timestamptz NOT NULL DEFAULT now(),
  respondida_en   timestamptz,
  cobro           text NOT NULL DEFAULT 'pendiente' CHECK (cobro IN ('pendiente', 'cobrado'))
);

CREATE UNIQUE INDEX horas_extra_pedida_idx ON horas_extra (turno_id) WHERE estado = 'pedida';

-- La alerta de retraso (más de 15 min sin check-in) va al monitor de operaciones.
ALTER TABLE alerta_operaciones DROP CONSTRAINT alerta_operaciones_tipo_check;
ALTER TABLE alerta_operaciones ADD CONSTRAINT alerta_operaciones_tipo_check CHECK (tipo IN ('conciliacion', 'retraso_checkin'));
