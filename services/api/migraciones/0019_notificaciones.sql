-- F1-23: notificaciones por dos canales con outbox transaccional y reintentos.
-- Cada aviso se inserta en la misma transacción que el cambio que lo provoca (outbox) y lo
-- entrega el worker. Los eventos críticos (asignación, cambio, cancelación, emergencia) generan
-- una fila por canal: push y SMS. El destino se resuelve al enviar (teléfono, email o token
-- push vigentes) y no se copia aquí.

CREATE TABLE dispositivo_push (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id  uuid NOT NULL REFERENCES usuario (id) ON DELETE CASCADE,
  token       text NOT NULL UNIQUE CHECK (length(token) BETWEEN 10 AND 4096),
  plataforma  text NOT NULL CHECK (plataforma IN ('android', 'ios', 'web')),
  creado_en   timestamptz NOT NULL DEFAULT now(),
  visto_en    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dispositivo_push_usuario ON dispositivo_push (usuario_id, visto_en DESC);

CREATE TABLE notificacion (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Agrupa las filas de un mismo aviso (una por canal) y evita duplicados al repetir.
  clave            text NOT NULL,
  evento           text NOT NULL CHECK (evento IN ('asignacion', 'cambio', 'cancelacion', 'emergencia', 'aviso')),
  critico          boolean NOT NULL,
  usuario_id       uuid NOT NULL REFERENCES usuario (id),
  canal            text NOT NULL CHECK (canal IN ('sms', 'push', 'email')),
  plantilla        text NOT NULL,
  datos            jsonb NOT NULL DEFAULT '{}',
  referencia       text,
  estado           text NOT NULL DEFAULT 'pendiente'
                   CHECK (estado IN ('pendiente', 'enviada', 'fallida', 'sin_destino')),
  intentos         integer NOT NULL DEFAULT 0 CHECK (intentos >= 0),
  proximo_intento  timestamptz NOT NULL DEFAULT now(),
  ultimo_error     text,
  proveedor        text,
  proveedor_id     text,
  creado_en        timestamptz NOT NULL DEFAULT now(),
  enviado_en       timestamptz,
  UNIQUE (clave, usuario_id, canal)
);
CREATE INDEX notificacion_pendiente ON notificacion (proximo_intento) WHERE estado = 'pendiente';
CREATE INDEX notificacion_referencia ON notificacion (referencia);
