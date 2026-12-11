-- D-56: el check-out suma un servicio completado al prestador. Hasta ahora nadie lo sumaba y la
-- ficha pública y el motor veían siempre 0: se recalcula con los turnos ya completados.
UPDATE prestador p
   SET servicios_completados = (
     SELECT count(*)::int FROM turno t WHERE t.prestador_id = p.usuario_id AND t.estado = 'completado'
   );
