-- 0010: solicitudes, turnos y su máquina de estados (cada transición queda registrada).
-- El lugar exacto va cifrado: el prestador lo ve solo desde la asignación hasta 24 h después.

CREATE TABLE solicitud (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cliente_id       uuid NOT NULL REFERENCES cliente (usuario_id),
  paciente_id      uuid NOT NULL REFERENCES paciente (id),
  servicio         text NOT NULL REFERENCES servicio_catalogo (codigo),
  modalidad        text NOT NULL CHECK (modalidad IN ('visita', 'turno_8', 'turno_12', 'turno_24', 'plan_7', 'plan_15', 'plan_30')),
  municipio        text NOT NULL,
  lugar_cifrado    text NOT NULL CHECK (lugar_cifrado LIKE 'e24c1.%'),
  preferencia_sexo text NOT NULL CHECK (preferencia_sexo IN ('mujer', 'hombre', 'indiferente')),
  requisitos       text[] NOT NULL DEFAULT '{}',
  favorito_id      uuid REFERENCES prestador (usuario_id),
  urgente          boolean NOT NULL,
  forma_pago       text NOT NULL CHECK (forma_pago IN ('tarjeta', 'efectivo')),
  precio_centavos  integer NOT NULL CHECK (precio_centavos > 0),
  precio_detalle   jsonb NOT NULL,
  cancelacion      jsonb,
  requiere_llamada boolean NOT NULL DEFAULT false,
  estado           text NOT NULL DEFAULT 'borrador',
  creado_en        timestamptz NOT NULL DEFAULT now(),
  actualizado_en   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX solicitud_cliente_idx ON solicitud (cliente_id, creado_en DESC);
CREATE INDEX solicitud_estado_idx ON solicitud (estado);

CREATE TABLE turno (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  solicitud_id  uuid NOT NULL REFERENCES solicitud (id),
  inicio        timestamptz NOT NULL,
  fin           timestamptz NOT NULL CHECK (fin > inicio),
  prestador_id  uuid REFERENCES prestador (usuario_id),
  estado        text NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente', 'asignado', 'confirmado', 'en_curso', 'completado', 'cancelado', 'no_presentado')),
  creado_en     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX turno_solicitud_idx ON turno (solicitud_id, inicio);
CREATE INDEX turno_prestador_idx ON turno (prestador_id, inicio) WHERE prestador_id IS NOT NULL;

CREATE TABLE transicion_solicitud (
  id            bigserial PRIMARY KEY,
  solicitud_id  uuid NOT NULL REFERENCES solicitud (id),
  de            text,
  a             text NOT NULL,
  actor_tipo    text NOT NULL CHECK (actor_tipo IN ('cliente', 'prestador', 'coordinador', 'sistema')),
  actor_id      uuid,
  motivo        text,
  creado_en     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX transicion_solicitud_idx ON transicion_solicitud (solicitud_id, id);
