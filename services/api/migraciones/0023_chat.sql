-- 0023: chat por turno con filtro anti-contacto (F1-27).
-- Cada mensaje guarda el texto que ven los demás (con teléfonos, emails y frases de contacto externo
-- ocultos) y, si se ocultó algo, el original como evidencia para la coordinación. Ambos cifrados.
-- Cada ocultación deja un registro en `chat_intento_contacto`; nunca se sanciona de forma automática.

CREATE TABLE chat_mensaje (
  id               uuid PRIMARY KEY,
  turno_id         uuid NOT NULL REFERENCES turno (id),
  solicitud_id     uuid NOT NULL REFERENCES solicitud (id),
  autor_id         uuid NOT NULL REFERENCES usuario (id),
  autor_rol        text NOT NULL CHECK (autor_rol IN ('cliente', 'prestador', 'coordinacion')),
  -- Identificador que le pone el teléfono (sin conexión): reenviar el mismo mensaje no lo duplica.
  id_local         text CHECK (id_local IS NULL OR length(id_local) BETWEEN 8 AND 100),
  texto_cifrado    text NOT NULL CHECK (texto_cifrado LIKE 'e24c1.%'),
  original_cifrado text CHECK (original_cifrado IS NULL OR original_cifrado LIKE 'e24c1.%'),
  oculto           boolean NOT NULL DEFAULT false,
  creado_en        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (autor_id, id_local),
  CHECK (oculto = (original_cifrado IS NOT NULL))
);

CREATE INDEX chat_mensaje_turno_idx ON chat_mensaje (turno_id, creado_en);

CREATE TABLE chat_intento_contacto (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mensaje_id  uuid NOT NULL UNIQUE REFERENCES chat_mensaje (id),
  turno_id    uuid NOT NULL REFERENCES turno (id),
  usuario_id  uuid NOT NULL REFERENCES usuario (id),
  tipos       text[] NOT NULL CHECK (cardinality(tipos) > 0 AND tipos <@ ARRAY['telefono', 'email', 'frase']),
  creado_en   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX chat_intento_usuario_idx ON chat_intento_contacto (usuario_id, creado_en);
