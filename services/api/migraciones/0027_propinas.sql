-- Propinas (D-57): un pago aparte con la pasarela, ligado al turno. El cobro del servicio sigue
-- siendo uno por solicitud; la propina, una cobrada por turno. Lo que ya había es «servicio».
ALTER TABLE pago ADD COLUMN tipo text NOT NULL DEFAULT 'servicio' CHECK (tipo IN ('servicio', 'propina'));
ALTER TABLE pago ADD COLUMN turno_id uuid REFERENCES turno (id);
ALTER TABLE pago ADD CONSTRAINT pago_propina_con_turno CHECK ((tipo = 'propina') = (turno_id IS NOT NULL));

DROP INDEX pago_un_cobro_por_solicitud;
CREATE UNIQUE INDEX pago_un_cobro_por_solicitud ON pago (solicitud_id) WHERE estado = 'cobrado' AND tipo = 'servicio';
CREATE UNIQUE INDEX pago_una_propina_por_turno ON pago (turno_id) WHERE estado = 'cobrado' AND tipo = 'propina';
CREATE INDEX pago_turno_idx ON pago (turno_id, creado_en) WHERE turno_id IS NOT NULL;
