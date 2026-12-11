-- 0013: contraseña opcional (Argon2id) e intentos de entrada con contraseña.
-- El identificador del intento se guarda como huella (HMAC), no como teléfono o email.

CREATE TABLE usuario_contrasena (
  usuario_id      uuid PRIMARY KEY REFERENCES usuario (id),
  hash            text NOT NULL CHECK (hash LIKE '$argon2id$%'),
  actualizada_en  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE intento_contrasena (
  id             bigserial PRIMARY KEY,
  identificador  text NOT NULL,
  exito          boolean NOT NULL DEFAULT false,
  creado_en      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX intento_contrasena_idx ON intento_contrasena (identificador, creado_en);
