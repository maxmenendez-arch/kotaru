-- 0036: «va al baño» en la bitácora (D-115, pedido de Max en sesión el 16/12/2026): orina o deposición y cómo.

ALTER TABLE bitacora_entrada DROP CONSTRAINT bitacora_entrada_tipo_check;
ALTER TABLE bitacora_entrada ADD CONSTRAINT bitacora_entrada_tipo_check
  CHECK (tipo IN ('signos_vitales', 'medicacion', 'curas', 'alimentacion', 'higiene', 'eliminacion',
                  'sueno', 'movilidad', 'animo', 'incidencia', 'nota'));
