-- 0016: comisiones y efectivo (F1-20).
--
-- 1. Reglas de efectivo nuevas en la configuración ya sembrada (moneda y pérdida del efectivo).
--    Si la fila aún no existe, la siembra de la API la crea con los valores iniciales.
UPDATE configuracion
   SET valor = valor || '{"monedas": ["USD", "CUP"]}'::jsonb, version = version + 1, modificado_en = now()
 WHERE clave = 'efectivo' AND NOT valor ? 'monedas';

UPDATE configuracion
   SET valor = valor || '{"pierdeTrasIncumplimiento": true}'::jsonb, version = version + 1, modificado_en = now()
 WHERE clave = 'efectivo' AND NOT valor ? 'pierdeTrasIncumplimiento';

-- 2. Cobro en efectivo de un turno: lo marca el prestador en el check-out y lo confirma el
--    cliente en su app o la coordinación por teléfono. Solo al confirmarse nace la deuda de
--    comisión en el libro contable; una discrepancia abre una disputa.
CREATE TABLE cobro_efectivo (
  turno_id           uuid PRIMARY KEY REFERENCES turno (id),
  solicitud_id       uuid NOT NULL REFERENCES solicitud (id),
  prestador_id       uuid NOT NULL REFERENCES prestador (usuario_id),
  -- Parte del precio cerrado que corresponde al turno (USD, centavos).
  importe_centavos   integer NOT NULL CHECK (importe_centavos > 0),
  moneda             text NOT NULL CHECK (moneda IN ('USD', 'CUP')),
  -- Lo que el prestador dice haber recibido en esa moneda, y la tasa usada si fue CUP.
  importe_moneda     numeric(12, 2) NOT NULL CHECK (importe_moneda > 0),
  tasa_cup           numeric(10, 2),
  estado             text NOT NULL DEFAULT 'marcado' CHECK (estado IN ('marcado', 'confirmado', 'disputado')),
  marcado_en         timestamptz NOT NULL DEFAULT now(),
  respondido_por     uuid REFERENCES usuario (id),
  respondido_como    text CHECK (respondido_como IN ('cliente', 'coordinador')),
  respondido_en      timestamptz,
  motivo_disputa     text,
  tasa_comision      numeric(5, 4),
  motivo_comision    text CHECK (motivo_comision IN ('general', 'fidelidad', 'plan')),
  comision_centavos  integer,
  CHECK ((moneda = 'CUP') = (tasa_cup IS NOT NULL)),
  CHECK ((estado = 'marcado') = (respondido_en IS NULL)),
  CHECK ((estado = 'confirmado') = (comision_centavos IS NOT NULL))
);

CREATE INDEX cobro_efectivo_pendiente_idx ON cobro_efectivo (marcado_en) WHERE estado = 'marcado';
CREATE INDEX cobro_efectivo_prestador_idx ON cobro_efectivo (prestador_id);

-- 3. La deuda de efectivo vive solo en el libro contable (cuenta prestador:<id>:deuda_efectivo);
--    el motor de asignación la lee de ahí. La columna antigua no se usa.
COMMENT ON COLUMN prestador.deuda_efectivo_usd IS 'Obsoleta desde 0016: la deuda sale del libro contable';
