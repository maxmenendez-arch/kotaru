-- 0032: alta de la primera cuenta de administración (D-96).
-- Mientras no haya ninguna cuenta con el rol `administrador`, la API, al arrancar, genera un código de un
-- solo uso (vale 24 h, 5 intentos), guarda aquí solo su huella SHA-256 y lo escribe en su registro. Quien lo
-- lee en hPanel lo canjea con su sesión en el panel y su cuenta pasa a administradora. Una sola fila.

CREATE TABLE alta_administrador (
  id                smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  codigo_hash       bytea NOT NULL,
  creado_en         timestamptz NOT NULL DEFAULT now(),
  expira_en         timestamptz NOT NULL,
  intentos_fallidos integer NOT NULL DEFAULT 0 CHECK (intentos_fallidos >= 0),
  usado_en          timestamptz,
  usado_por         uuid REFERENCES usuario (id)
);
