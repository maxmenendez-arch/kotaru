-- 0024: incidencias y SOS (F1-28).
-- Una incidencia por reporte, ligada al turno. Las críticas (seguridad, acoso y SOS) piden respuesta en 2 h;
-- el resto en 24 h. Ante acoso o riesgo para la seguridad, la otra parte del turno queda suspendida de forma
-- preventiva mientras se investiga. Evidencias (bitácora, check-in, chat o nota) y resolución con su nota.

CREATE TABLE incidencia (
  id                    uuid PRIMARY KEY,
  turno_id              uuid NOT NULL REFERENCES turno (id),
  solicitud_id          uuid NOT NULL REFERENCES solicitud (id),
  tipo                  text NOT NULL CHECK (tipo IN (
                          'no_presentado', 'retraso', 'trato_inadecuado', 'dano_perdida', 'cobro', 'seguridad', 'acoso', 'sos')),
  gravedad              text NOT NULL CHECK (gravedad IN ('critica', 'normal')),
  estado                text NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta', 'en_revision', 'resuelta')),
  reportada_por         uuid NOT NULL REFERENCES usuario (id),
  reportante_rol        text NOT NULL CHECK (reportante_rol IN ('cliente', 'prestador', 'coordinacion')),
  -- La otra parte del turno, si la hay (a quien se suspende de forma preventiva).
  contra_usuario_id     uuid REFERENCES usuario (id),
  id_local              text CHECK (id_local IS NULL OR length(id_local) BETWEEN 8 AND 100),
  descripcion_cifrada   text CHECK (descripcion_cifrada IS NULL OR descripcion_cifrada LIKE 'e24c1.%'),
  ubicacion             jsonb,
  responder_antes       timestamptz NOT NULL,
  primera_respuesta_en  timestamptz,
  atendida_por          uuid REFERENCES usuario (id),
  suspension_preventiva boolean NOT NULL DEFAULT false,
  resolucion            text CHECK (resolucion IN ('reembolso', 'credito', 'advertencia', 'suspension', 'baja', 'sin_accion')),
  resolucion_nota_cifrada text CHECK (resolucion_nota_cifrada IS NULL OR resolucion_nota_cifrada LIKE 'e24c1.%'),
  resuelta_por          uuid REFERENCES usuario (id),
  resuelta_en           timestamptz,
  creada_en             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (reportada_por, id_local),
  CHECK ((estado = 'resuelta') = (resolucion IS NOT NULL AND resuelta_en IS NOT NULL))
);

CREATE INDEX incidencia_abiertas_idx ON incidencia (responder_antes) WHERE estado <> 'resuelta';
CREATE INDEX incidencia_turno_idx ON incidencia (turno_id);

CREATE TABLE incidencia_evidencia (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  incidencia_id  uuid NOT NULL REFERENCES incidencia (id),
  tipo           text NOT NULL CHECK (tipo IN ('bitacora', 'checkin', 'chat', 'nota')),
  referencia     text,
  nota_cifrada   text CHECK (nota_cifrada IS NULL OR nota_cifrada LIKE 'e24c1.%'),
  agregada_por   uuid NOT NULL REFERENCES usuario (id),
  creada_en      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX incidencia_evidencia_idx ON incidencia_evidencia (incidencia_id, creada_en);

ALTER TABLE alerta_operaciones DROP CONSTRAINT alerta_operaciones_tipo_check;
ALTER TABLE alerta_operaciones ADD CONSTRAINT alerta_operaciones_tipo_check
  CHECK (tipo IN ('conciliacion', 'retraso_checkin', 'incidencia_critica', 'sos'));
