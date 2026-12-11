-- 0018: conciliación diaria contra la pasarela de pago (F1-22). El worker revisa cada día los
-- pagos del día anterior (hora de La Habana): estado e importe en la pasarela frente a nuestro
-- registro y frente al asiento de cobro del libro. Cada diferencia queda anotada y genera una
-- alerta para finanzas.

CREATE TABLE conciliacion (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fecha        date NOT NULL,
  proveedor    text NOT NULL,
  revisados    integer NOT NULL CHECK (revisados >= 0),
  diferencias  integer NOT NULL CHECK (diferencias >= 0),
  estado       text NOT NULL CHECK (estado IN ('cuadra', 'con_diferencias')),
  creado_en    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (fecha, proveedor),
  CHECK ((estado = 'cuadra') = (diferencias = 0))
);

CREATE TABLE conciliacion_diferencia (
  id               bigserial PRIMARY KEY,
  conciliacion_id  uuid NOT NULL REFERENCES conciliacion (id) ON DELETE CASCADE,
  pago_id          uuid NOT NULL REFERENCES pago (id),
  tipo             text NOT NULL
    CHECK (tipo IN ('estado', 'importe', 'sin_asiento', 'asiento_importe', 'consulta_fallida')),
  detalle          jsonb NOT NULL
);

CREATE INDEX conciliacion_diferencia_idx ON conciliacion_diferencia (conciliacion_id);

-- Alertas para el personal (hoy solo de conciliación; el panel las mostrará).
CREATE TABLE alerta_operaciones (
  id          bigserial PRIMARY KEY,
  tipo        text NOT NULL CHECK (tipo IN ('conciliacion')),
  referencia  text NOT NULL,
  mensaje     text NOT NULL,
  creada_en   timestamptz NOT NULL DEFAULT now(),
  vista_en    timestamptz,
  UNIQUE (tipo, referencia)
);
