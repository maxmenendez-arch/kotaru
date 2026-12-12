-- 0029: copias de seguridad (F1-40, D-81). Una fila por copia diaria: dónde está, su huella,
-- cuántas filas lleva y el resultado de la prueba automática de restauración.

CREATE TABLE copia_seguridad (
  id             bigserial PRIMARY KEY,
  archivo        text NOT NULL UNIQUE CHECK (archivo ~ '^e24-[0-9]{4}-[0-9]{2}-[0-9]{2}\.copia$'),
  creada_en      timestamptz NOT NULL DEFAULT now(),
  version        text NOT NULL,
  bytes          bigint NOT NULL CHECK (bytes > 0),
  sha256         text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  tablas         integer NOT NULL,
  filas          bigint NOT NULL,
  destino        text NOT NULL DEFAULT 'vps' CHECK (destino IN ('vps')),
  restauracion   text NOT NULL DEFAULT 'pendiente' CHECK (restauracion IN ('pendiente', 'ok', 'fallida')),
  restaurada_en  timestamptz,
  error          text,
  borrada_en     timestamptz
);

CREATE INDEX copia_seguridad_creada_idx ON copia_seguridad (creada_en DESC);
