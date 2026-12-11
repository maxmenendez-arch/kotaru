-- 0014: pagos con tarjeta a través de una pasarela (PaymentProvider). Un pago solo pasa a
-- «cobrado» con confirmación del servidor de la pasarela (notificación firmada o consulta).

CREATE TABLE pago (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  solicitud_id        uuid NOT NULL REFERENCES solicitud (id),
  cliente_id          uuid NOT NULL REFERENCES usuario (id),
  proveedor           text NOT NULL,
  id_externo          text,
  importe_centavos    integer NOT NULL CHECK (importe_centavos > 0),
  moneda              text NOT NULL DEFAULT 'USD' CHECK (moneda IN ('USD')),
  estado              text NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente', 'cobrado', 'fallido', 'expirado', 'duplicado', 'reembolsado')),
  clave_idempotencia  text NOT NULL UNIQUE,
  url_pago            text,
  expira_en           timestamptz,
  cobrado_en          timestamptz,
  motivo              text,
  creado_en           timestamptz NOT NULL DEFAULT now(),
  actualizado_en      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (proveedor, id_externo)
);

CREATE INDEX pago_solicitud_idx ON pago (solicitud_id, creado_en);
-- Nunca dos cobros para la misma solicitud: el segundo queda «duplicado» (a reembolsar).
CREATE UNIQUE INDEX pago_un_cobro_por_solicitud ON pago (solicitud_id) WHERE estado = 'cobrado';

CREATE TABLE notificacion_pago (
  id            bigserial PRIMARY KEY,
  proveedor     text NOT NULL,
  id_evento     text NOT NULL,
  pago_id       uuid REFERENCES pago (id),
  cuerpo        jsonb NOT NULL,
  firma_valida  boolean NOT NULL,
  resultado     text,
  recibida_en   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (proveedor, id_evento)
);

-- Estado interno de la pasarela SIMULADA (solo desarrollo, pruebas y piloto sin claves reales).
CREATE TABLE pasarela_simulada (
  id_externo          text PRIMARY KEY,
  clave_idempotencia  text NOT NULL UNIQUE,
  referencia          text NOT NULL,
  importe_centavos    integer NOT NULL,
  estado              text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'pagado', 'fallido')),
  url_retorno         text NOT NULL,
  creado_en           timestamptz NOT NULL DEFAULT now()
);
