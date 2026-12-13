-- 0033: activación de los dos servicios del catálogo con la base legal que dio Max en sesión el
-- 13/12/2026 (D-96). Solo si siguen sin base legal y sin activar: si la administración ya los registró
-- desde el panel, no se tocan. Sin línea de auditoría (la deja la API cuando cambia el catálogo): la traza
-- de este cambio es esta migración y D-96.

UPDATE servicio_catalogo s
   SET base_legal = d.base_legal, autorizacion_numero = d.numero, activo = true, actualizado_en = now()
  FROM (
    VALUES
      ('cuidados_basicos_enfermeria', 'Nuevas medidas anunciadas a puerta cerrada a empresas de la industria', '500-02'),
      ('acompanamiento_cuidado', 'Nuevas medidas anunciadas a puerta cerrada a empresas de la industria', '500-03')
  ) AS d (codigo, base_legal, numero)
 WHERE s.codigo = d.codigo AND NOT s.activo AND s.base_legal IS NULL;
