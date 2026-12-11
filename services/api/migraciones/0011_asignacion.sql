-- 0011: asignación. Explicación de cada asignación, ofertas de una en una con tiempo límite y
-- garantías contra la doble asignación (una sola oferta pendiente por turno; bloqueo de filas).

ALTER TABLE turno ADD COLUMN asignado_en timestamptz;
ALTER TABLE turno ADD COLUMN asignacion_manual boolean NOT NULL DEFAULT false;
ALTER TABLE turno ADD COLUMN escalado_en timestamptz;
ALTER TABLE turno ADD COLUMN motivo_escalado text;

CREATE TABLE registro_asignacion (
  id            bigserial PRIMARY KEY,
  turno_id      uuid NOT NULL REFERENCES turno (id),
  evaluado_en   timestamptz NOT NULL,
  modo          text NOT NULL,
  semilla       text NOT NULL,
  mediana_horas numeric NOT NULL,
  orden         jsonb NOT NULL,    -- candidatos con sus índices, en el orden de oferta
  descartes     jsonb NOT NULL,    -- cada descartado con sus motivos
  creado_en     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX registro_asignacion_turno_idx ON registro_asignacion (turno_id, id);

CREATE TABLE oferta (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  turno_id       uuid NOT NULL REFERENCES turno (id),
  prestador_id   uuid NOT NULL REFERENCES prestador (usuario_id),
  registro_id    bigint REFERENCES registro_asignacion (id),
  orden          integer NOT NULL,
  enviada_en     timestamptz NOT NULL DEFAULT now(),
  vence_en       timestamptz NOT NULL,
  respuesta      text CHECK (respuesta IN ('aceptada', 'rechazada', 'vencida', 'anulada')),
  respondida_en  timestamptz,
  motivo         text,
  motivo_valido  boolean,
  UNIQUE (turno_id, prestador_id)
);

-- Nunca dos ofertas pendientes para el mismo turno.
CREATE UNIQUE INDEX oferta_pendiente_por_turno ON oferta (turno_id) WHERE respuesta IS NULL;
CREATE INDEX oferta_prestador_idx ON oferta (prestador_id, enviada_en DESC);
CREATE INDEX oferta_vence_idx ON oferta (vence_en) WHERE respuesta IS NULL;
