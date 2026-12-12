-- 0028: baja voluntaria de la cuenta (A-11, D-79). Una cuenta dada de baja se queda sin teléfono
-- ni email (los datos personales se borran o seudonimizan), así que la regla «teléfono o email»
-- solo vale para las cuentas que no están de baja. Se guarda cuándo se dio de baja.

DO $$
DECLARE
  nombre text;
BEGIN
  SELECT conname INTO nombre FROM pg_constraint
   WHERE conrelid = 'usuario'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%telefono IS NOT NULL%email IS NOT NULL%';
  IF nombre IS NOT NULL THEN
    EXECUTE format('ALTER TABLE usuario DROP CONSTRAINT %I', nombre);
  END IF;
END $$;

ALTER TABLE usuario
  ADD CONSTRAINT usuario_contacto_check CHECK (estado = 'baja' OR telefono IS NOT NULL OR email IS NOT NULL),
  ADD COLUMN baja_en timestamptz;
