-- 0005: catálogo de servicios. Cada servicio guarda su base legal y su autorización;
-- la base de datos no deja activar uno sin base legal (la API además mira el vencimiento).
-- Los dos servicios autorizados se siembran INACTIVOS hasta que Max registre su
-- autorización en el panel (pendiente legal de la especificación).

CREATE TABLE servicio_catalogo (
  codigo                    text PRIMARY KEY CHECK (codigo ~ '^[a-z][a-z0-9_]{2,59}$'),
  categoria                 text NOT NULL CHECK (categoria IN ('enfermeria_basica', 'acompanamiento_cuidado', 'otro')),
  nombre                    jsonb NOT NULL,       -- {"es-CU": "...", "en": "..."}
  descripcion               jsonb NOT NULL,
  certificaciones_aceptadas text[] NOT NULL DEFAULT '{}',
  modalidades               text[] NOT NULL DEFAULT '{}'
    CHECK (modalidades <@ ARRAY['visita', 'turno_8', 'turno_12', 'turno_24', 'plan_7', 'plan_15', 'plan_30']::text[]),
  admite_urgente            boolean NOT NULL DEFAULT true,
  admite_efectivo           boolean NOT NULL DEFAULT true,
  base_legal                text,
  autorizacion_numero       text,
  autorizacion_vence        date,
  activo                    boolean NOT NULL DEFAULT false,
  creado_en                 timestamptz NOT NULL DEFAULT now(),
  actualizado_en            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT activo_exige_base_legal CHECK (NOT activo OR coalesce(length(trim(base_legal)), 0) > 0),
  CHECK (nombre ? 'es-CU' AND descripcion ? 'es-CU')
);

INSERT INTO servicio_catalogo (codigo, categoria, nombre, descripcion, certificaciones_aceptadas, modalidades) VALUES
  ('cuidados_basicos_enfermeria', 'enfermeria_basica',
   '{"es-CU": "Cuidados básicos de enfermería", "en": "Basic nursing care"}',
   '{"es-CU": "Signos vitales, administración de la medicación indicada, curas sencillas, cuidado posoperatorio básico, higiene y movilización del paciente encamado.", "en": "Vital signs, giving prescribed medication, simple wound care, basic post-operative care, hygiene and moving bedridden patients."}',
   '{titulo_enfermeria}',
   '{visita,turno_8,turno_12,turno_24,plan_7,plan_15,plan_30}'),
  ('acompanamiento_cuidado', 'acompanamiento_cuidado',
   '{"es-CU": "Acompañamiento y cuidado", "en": "Companionship and personal care"}',
   '{"es-CU": "Acompañante nocturno en hospital, cuidado de adulto mayor en casa, acompañamiento a consultas, ayuda con higiene, alimentación y movilidad.", "en": "Overnight hospital companion, elderly care at home, accompanying to appointments, help with hygiene, meals and mobility."}',
   '{escuela_cuidadores,titulo_enfermeria}',
   '{visita,turno_8,turno_12,turno_24,plan_7,plan_15,plan_30}');
