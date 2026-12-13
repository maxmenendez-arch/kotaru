-- 0034: precios por modalidad (D-112, pedido de Max en sesión el 13/12/2026).
-- Lo mínimo que se contrata es medio día. Se añade el plan de 3 días; la visita corta, el turno de
-- 8 h y el plan de 15 días dejan de ofrecerse (salen del catálogo), pero las solicitudes antiguas
-- los conservan. La configuración «precios» pasa de tarifas por hora a un precio por modalidad y el
-- efectivo sigue exigiendo tarjeta en todos los planes. Los dos cambios de configuración quedan en la
-- auditoría como cualquier otro (actor vacío, rol «migracion»).

ALTER TABLE solicitud DROP CONSTRAINT solicitud_modalidad_check;
ALTER TABLE solicitud ADD CONSTRAINT solicitud_modalidad_check
  CHECK (modalidad IN ('visita', 'turno_8', 'turno_12', 'turno_24', 'plan_3', 'plan_7', 'plan_15', 'plan_30'));

ALTER TABLE servicio_catalogo DROP CONSTRAINT servicio_catalogo_modalidades_check;
UPDATE servicio_catalogo s
   SET modalidades = ARRAY(
         SELECT o.m
           FROM unnest(ARRAY['turno_12', 'turno_24', 'plan_3', 'plan_7', 'plan_30']) WITH ORDINALITY AS o (m, i)
          WHERE o.m = ANY (s.modalidades) OR (o.m = 'plan_3' AND 'plan_7' = ANY (s.modalidades))
          ORDER BY o.i),
       actualizado_en = now();
ALTER TABLE servicio_catalogo ADD CONSTRAINT servicio_catalogo_modalidades_check
  CHECK (modalidades <@ ARRAY['turno_12', 'turno_24', 'plan_3', 'plan_7', 'plan_30']::text[]);

-- Precios en USD; los planes, con 24 h al día (con 12 h se cobran en proporción, en @e24/precios).
WITH nuevo AS (
  SELECT clave, valor AS anterior,
         (valor - 'nocheDesde' - 'nocheHasta' - 'descuentoPlan')
         || jsonb_build_object(
              'tarifas', jsonb_build_object(
                'acompanamiento_cuidado',
                jsonb_build_object('turno_12', 10, 'turno_24', 18, 'plan_3', 50, 'plan_7', 110, 'plan_30', 400),
                'cuidados_basicos_enfermeria',
                jsonb_build_object('turno_12', 12, 'turno_24', 22, 'plan_3', 60, 'plan_7', 132, 'plan_30', 480)),
              'descuentoMembresia', 0) AS valor
    FROM configuracion
   WHERE clave = 'precios'
  UNION ALL
  SELECT clave, valor,
         jsonb_set(valor, '{exigeTarjeta}', (
           SELECT coalesce(jsonb_agg(x ORDER BY x), '[]'::jsonb)
             FROM (SELECT jsonb_array_elements_text(valor -> 'exigeTarjeta') AS x UNION SELECT 'plan_3') e
            WHERE x <> 'plan_15'))
    FROM configuracion
   WHERE clave = 'efectivo'
),
cambio AS (
  UPDATE configuracion c
     SET valor = n.valor, version = c.version + 1, modificado_por = NULL, modificado_en = now()
    FROM nuevo n
   WHERE c.clave = n.clave
  RETURNING c.clave
)
INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_anterior, valor_nuevo)
SELECT NULL, 'migracion', 'cambiar_configuracion', 'configuracion', n.clave, n.anterior, n.valor
  FROM nuevo n JOIN cambio c ON c.clave = n.clave;
