-- 0022: bitácora de cuidados (F1-26).
-- Cada entrada la escribe el prestador del turno (en el teléfono, también sin conexión) con una
-- plantilla por tipo. El contenido va cifrado por campo (e24c1...). El teléfono le pone a cada entrada
-- su propio identificador (`id_local`): sincronizar dos veces la misma entrada no la duplica.

CREATE TABLE bitacora_entrada (
  id           uuid PRIMARY KEY,
  autor_id     uuid NOT NULL REFERENCES usuario (id),
  id_local     text NOT NULL CHECK (length(id_local) BETWEEN 8 AND 100),
  turno_id     uuid NOT NULL REFERENCES turno (id),
  solicitud_id uuid NOT NULL REFERENCES solicitud (id),
  paciente_id  uuid NOT NULL REFERENCES paciente (id),
  tipo         text NOT NULL CHECK (tipo IN ('signos_vitales', 'medicacion', 'curas', 'alimentacion', 'higiene',
                                             'sueno', 'movilidad', 'animo', 'incidencia', 'nota')),
  datos_cifrados text NOT NULL CHECK (datos_cifrados LIKE 'e24c1.%'),
  -- Cuándo se escribió en el teléfono (si es creíble); si no, cuándo llegó.
  creado_en    timestamptz NOT NULL,
  recibido_en  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (autor_id, id_local)
);

CREATE INDEX bitacora_paciente_idx ON bitacora_entrada (paciente_id, creado_en);
CREATE INDEX bitacora_turno_idx ON bitacora_entrada (turno_id);
