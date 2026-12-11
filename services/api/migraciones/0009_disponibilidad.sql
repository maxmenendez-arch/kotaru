-- 0009: disponibilidad. Regla semanal en hora local de La Habana más bloqueos y extras puntuales.

CREATE TABLE disponibilidad_regla (
  id            bigserial PRIMARY KEY,
  prestador_id  uuid NOT NULL REFERENCES prestador (usuario_id) ON DELETE CASCADE,
  dia           smallint NOT NULL CHECK (dia BETWEEN 1 AND 7),          -- 1 = lunes
  desde         text NOT NULL CHECK (desde ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  hasta         text NOT NULL CHECK (hasta ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);

CREATE INDEX disponibilidad_regla_prestador_idx ON disponibilidad_regla (prestador_id);

CREATE TABLE disponibilidad_excepcion (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prestador_id  uuid NOT NULL REFERENCES prestador (usuario_id) ON DELETE CASCADE,
  tipo          text NOT NULL CHECK (tipo IN ('bloqueo', 'extra')),
  inicio        timestamptz NOT NULL,
  fin           timestamptz NOT NULL,
  motivo        text,
  creado_en     timestamptz NOT NULL DEFAULT now(),
  CHECK (fin > inicio AND fin - inicio <= interval '31 days')
);

CREATE INDEX disponibilidad_excepcion_idx ON disponibilidad_excepcion (prestador_id, inicio, fin);
