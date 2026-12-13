-- 0031: alertas de operaciones para coordinación (F1-47, D-95).
-- Quién marcó vista cada alerta (además de la línea de auditoría) y un índice para las que siguen sin ver.

ALTER TABLE alerta_operaciones ADD COLUMN vista_por uuid REFERENCES usuario (id);

CREATE INDEX alerta_operaciones_sin_ver_idx ON alerta_operaciones (creada_en DESC) WHERE vista_en IS NULL;
