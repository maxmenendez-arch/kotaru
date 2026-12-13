-- 0035: prueba de cobro real con TropiPay (D-113, pedido de Max en sesión el 13/12/2026).
-- Solo la administración, de 1 a 5 USD, fuera de las solicitudes y del libro contable: sirve para
-- comprobar con dinero de verdad la conexión con TropiPay. Se guardan importes, monedas y estados,
-- nunca datos de la tarjeta ni de quien paga.

CREATE TABLE prueba_pago_real (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referencia                  text NOT NULL UNIQUE CHECK (referencia LIKE 'prueba-%'),
  importe_centavos            integer NOT NULL CHECK (importe_centavos BETWEEN 100 AND 500),
  estado                      text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'pagado')),
  creado_por                  uuid NOT NULL REFERENCES usuario (id),
  enlace                      text,
  creado_en                   timestamptz NOT NULL DEFAULT now(),
  notificado_en               timestamptz,
  pagado_en                   timestamptz,
  importe_confirmado_centavos integer,
  detalle                     jsonb NOT NULL DEFAULT '{}'
);

CREATE INDEX prueba_pago_real_creado_idx ON prueba_pago_real (creado_en);
