-- 0015: libro contable de doble entrada (en centavos de USD). Cada asiento suma cero (lo exige
-- la base al confirmar la transacción) y nada se modifica ni se borra: los errores se corrigen
-- con un asiento de ajuste.
--
-- Convención: importe > 0 = debe (cargo); importe < 0 = haber (abono).

CREATE TABLE cuenta (
  id            text PRIMARY KEY,
  tipo          text NOT NULL CHECK (tipo IN ('activo', 'pasivo', 'ingreso', 'gasto')),
  titular_tipo  text NOT NULL CHECK (titular_tipo IN ('plataforma', 'prestador', 'cliente')),
  titular_id    uuid,
  nombre        text NOT NULL,
  creado_en     timestamptz NOT NULL DEFAULT now(),
  CHECK ((titular_tipo = 'plataforma') = (titular_id IS NULL))
);

INSERT INTO cuenta (id, tipo, titular_tipo, nombre) VALUES
  ('pasarela', 'activo', 'plataforma', 'Saldo en la pasarela de pago'),
  ('anticipos_clientes', 'pasivo', 'plataforma', 'Cobros de servicios aún no prestados'),
  ('ingresos_comision', 'ingreso', 'plataforma', 'Comisiones de la plataforma'),
  ('ajustes', 'gasto', 'plataforma', 'Ajustes y correcciones');

CREATE TABLE asiento (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo                text NOT NULL CHECK (tipo IN ('cobro', 'ganancia', 'propina', 'reembolso', 'ajuste',
                                                    'deuda_efectivo', 'liquidacion')),
  referencia          text,
  clave_idempotencia  text NOT NULL UNIQUE,
  descripcion         text NOT NULL,
  creado_por          uuid,
  creado_en           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE movimiento_contable (
  id                bigserial PRIMARY KEY,
  asiento_id        uuid NOT NULL REFERENCES asiento (id),
  cuenta_id         text NOT NULL REFERENCES cuenta (id),
  importe_centavos  bigint NOT NULL CHECK (importe_centavos <> 0),
  -- Ganancias del prestador: retenidas hasta esta fecha (48 h tras el servicio, para reclamos).
  disponible_desde  timestamptz
);

CREATE INDEX movimiento_cuenta_idx ON movimiento_contable (cuenta_id, id);
CREATE INDEX movimiento_asiento_idx ON movimiento_contable (asiento_id);

-- Todo asiento cuadra: se comprueba al final de la transacción (los movimientos llegan de uno en uno).
CREATE FUNCTION asiento_cuadra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  suma bigint;
  lineas int;
BEGIN
  SELECT coalesce(sum(importe_centavos), 0), count(*) INTO suma, lineas
    FROM movimiento_contable WHERE asiento_id = NEW.asiento_id;
  IF suma <> 0 OR lineas < 2 THEN
    RAISE EXCEPTION 'El asiento % no cuadra (suma %, % líneas)', NEW.asiento_id, suma, lineas;
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER movimiento_cuadra AFTER INSERT ON movimiento_contable
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION asiento_cuadra();

CREATE FUNCTION libro_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'El libro contable no se modifica: corrija con un asiento de ajuste';
END $$;

CREATE TRIGGER asiento_inmutable BEFORE UPDATE OR DELETE ON asiento FOR EACH ROW EXECUTE FUNCTION libro_inmutable();
CREATE TRIGGER movimiento_inmutable BEFORE UPDATE OR DELETE ON movimiento_contable
  FOR EACH ROW EXECUTE FUNCTION libro_inmutable();
