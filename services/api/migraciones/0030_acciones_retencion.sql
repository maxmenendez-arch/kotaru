-- Acciones sobre las señales de fuga (F1-42, parte 3, D-87): encuesta al cliente, crédito de regreso
-- y tarea para la coordinación (llamada o revisión del prestador con derecho a explicarse).
-- Solo identificadores y una nota corta del personal, sin datos de salud; ninguna sanción automática.
CREATE TABLE accion_retencion (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo             text NOT NULL CHECK (tipo IN ('encuesta', 'credito_regreso', 'tarea')),
  tipo_senal       text NOT NULL CHECK (tipo_senal IN ('par_sin_volver', 'cancelaciones_repetidas',
                                                       'intentos_contacto', 'caida_disponibilidad')),
  cliente_id       uuid REFERENCES cliente (usuario_id),
  prestador_id     uuid NOT NULL REFERENCES prestador (usuario_id),
  importe_centavos integer CHECK (importe_centavos > 0),
  estado           text CHECK (estado IN ('abierta', 'hecha')),
  nota             text CHECK (char_length(nota) <= 500),
  creada_por       uuid NOT NULL REFERENCES usuario (id),
  creado_en        timestamptz NOT NULL DEFAULT now(),
  cerrada_por      uuid REFERENCES usuario (id),
  cerrada_en       timestamptz,
  -- Solo las tareas tienen estado; la encuesta y el crédito van siempre a un cliente; solo el crédito lleva importe.
  CHECK ((tipo = 'tarea') = (estado IS NOT NULL)),
  CHECK (tipo = 'tarea' OR cliente_id IS NOT NULL),
  CHECK ((tipo = 'credito_regreso') = (importe_centavos IS NOT NULL))
);

CREATE INDEX accion_retencion_par_idx ON accion_retencion (prestador_id, cliente_id, tipo, creado_en DESC);
CREATE INDEX accion_retencion_tareas_idx ON accion_retencion (estado, creado_en DESC) WHERE tipo = 'tarea';
