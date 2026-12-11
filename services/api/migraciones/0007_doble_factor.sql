-- 0007: doble factor (TOTP) obligatorio para el personal del panel y códigos de recuperación.
-- El secreto TOTP va cifrado por campo; los códigos de recuperación, solo como hash.

CREATE TABLE usuario_totp (
  usuario_id     uuid PRIMARY KEY REFERENCES usuario (id) ON DELETE CASCADE,
  secreto_cifrado text NOT NULL CHECK (secreto_cifrado LIKE 'e24c1.%'),
  confirmado_en  timestamptz,
  ultimo_paso    bigint NOT NULL DEFAULT 0,  -- evita reutilizar el mismo código
  intentos_fallidos integer NOT NULL DEFAULT 0,
  bloqueado_hasta timestamptz,
  creado_en      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE codigo_recuperacion (
  id         bigserial PRIMARY KEY,
  usuario_id uuid NOT NULL REFERENCES usuario (id) ON DELETE CASCADE,
  hash       bytea NOT NULL UNIQUE,
  usado_en   timestamptz,
  creado_en  timestamptz NOT NULL DEFAULT now()
);

-- La sesión recuerda si se abrió con doble factor; las del personal duran menos.
ALTER TABLE sesion_renovacion ADD COLUMN mfa boolean NOT NULL DEFAULT false;
