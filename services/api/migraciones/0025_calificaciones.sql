-- 0025: calificaciones mutuas (F1-28).
-- Cliente y prestador se califican de 1 a 5 con etiquetas al terminar el turno. Ninguna se publica hasta
-- que califican los dos o pasan 7 días desde el fin del servicio, para evitar represalias.
-- Una nota menor de 3 abre revisión de la coordinación.

CREATE TABLE calificacion (
  id                 uuid PRIMARY KEY,
  turno_id           uuid NOT NULL REFERENCES turno (id),
  solicitud_id       uuid NOT NULL REFERENCES solicitud (id),
  autor_id           uuid NOT NULL REFERENCES usuario (id),
  autor_rol          text NOT NULL CHECK (autor_rol IN ('cliente', 'prestador')),
  destinatario_id    uuid NOT NULL REFERENCES usuario (id),
  nota               smallint NOT NULL CHECK (nota BETWEEN 1 AND 5),
  etiquetas          text[] NOT NULL DEFAULT '{}',
  comentario_cifrado text CHECK (comentario_cifrado IS NULL OR comentario_cifrado LIKE 'e24c1.%'),
  -- Fin del servicio + 7 días: si el otro no califica antes, se publica sola.
  publicar_desde     timestamptz NOT NULL,
  publicada_en       timestamptz,
  revision           text CHECK (revision IN ('pendiente', 'revisada')),
  revision_nota_cifrada text CHECK (revision_nota_cifrada IS NULL OR revision_nota_cifrada LIKE 'e24c1.%'),
  revisada_por       uuid REFERENCES usuario (id),
  creada_en          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (turno_id, autor_id),
  CHECK ((nota < 3) = (revision IS NOT NULL))
);

CREATE INDEX calificacion_sin_publicar_idx ON calificacion (publicar_desde) WHERE publicada_en IS NULL;
CREATE INDEX calificacion_destinatario_idx ON calificacion (destinatario_id) WHERE publicada_en IS NOT NULL;
CREATE INDEX calificacion_revision_idx ON calificacion (creada_en) WHERE revision = 'pendiente';
