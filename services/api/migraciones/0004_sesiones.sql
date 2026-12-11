-- 0004: sesiones. Tokens de renovación rotativos (solo su hash), agrupados por familia:
-- reutilizar un token ya usado revoca toda la familia (alguien lo copió).

CREATE TABLE sesion_renovacion (
  id              bigserial PRIMARY KEY,
  familia         uuid NOT NULL,
  usuario_id      uuid NOT NULL REFERENCES usuario (id) ON DELETE CASCADE,
  hash            bytea NOT NULL UNIQUE,
  creado_en       timestamptz NOT NULL DEFAULT now(),
  expira_en       timestamptz NOT NULL,
  usado_en        timestamptz,
  revocado_en     timestamptz,
  motivo_revocacion text
);

CREATE INDEX sesion_renovacion_familia_idx ON sesion_renovacion (familia);
CREATE INDEX sesion_renovacion_usuario_idx ON sesion_renovacion (usuario_id, creado_en DESC);
