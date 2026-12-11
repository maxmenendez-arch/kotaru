-- 0017: cancelaciones y reembolsos (F1-21).
--
-- 1. Reembolsos de un cobro con tarjeta. Los de una cancelación salen de la política y se
--    aplican solos; los manuales (desde el panel) por encima del umbral esperan una segunda
--    persona: la base impide que quien lo pide sea quien lo aprueba.
CREATE TABLE reembolso (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  solicitud_id      uuid NOT NULL REFERENCES solicitud (id),
  pago_id           uuid NOT NULL REFERENCES pago (id),
  origen            text NOT NULL CHECK (origen IN ('cancelacion', 'manual')),
  importe_centavos  integer NOT NULL CHECK (importe_centavos > 0),
  motivo            text NOT NULL,
  estado            text NOT NULL CHECK (estado IN ('pendiente_aprobacion', 'ejecutado', 'rechazado')),
  doble_aprobacion  boolean NOT NULL DEFAULT false,
  solicitado_por    uuid REFERENCES usuario (id),
  aprobado_por      uuid REFERENCES usuario (id),
  nota_resolucion   text,
  resuelto_en       timestamptz,
  creado_en         timestamptz NOT NULL DEFAULT now(),
  CHECK (aprobado_por IS NULL OR solicitado_por IS NULL OR aprobado_por <> solicitado_por),
  CHECK (NOT doble_aprobacion OR estado <> 'ejecutado' OR aprobado_por IS NOT NULL)
);

CREATE INDEX reembolso_solicitud_idx ON reembolso (solicitud_id);
CREATE INDEX reembolso_pendiente_idx ON reembolso (creado_en) WHERE estado = 'pendiente_aprobacion';
-- Una cancelación devuelve una sola vez.
CREATE UNIQUE INDEX reembolso_una_cancelacion ON reembolso (solicitud_id) WHERE origen = 'cancelacion';

-- 2. Asiento nuevo: lo retenido por una cancelación tardía (compensación al prestador y resto
--    para la plataforma).
ALTER TABLE asiento DROP CONSTRAINT asiento_tipo_check;
ALTER TABLE asiento ADD CONSTRAINT asiento_tipo_check CHECK (tipo IN ('cobro', 'ganancia', 'propina', 'reembolso',
  'ajuste', 'deuda_efectivo', 'liquidacion', 'cancelacion'));
