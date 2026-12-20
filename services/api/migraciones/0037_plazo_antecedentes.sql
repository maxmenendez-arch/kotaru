-- 0037: el certificado de antecedentes penales deja de ser requisito para aprobar (D-121, pedido de Max
-- en sesión el 20/12/2026). Al aprobar sin él, la persona tiene 90 días para presentarlo; si el plazo
-- termina sin uno presentado, deja de recibir ofertas nuevas hasta presentarlo. Último día del plazo,
-- en fecha de La Habana; NULL si no hace falta (antecedentes ya verificados al aprobar).

ALTER TABLE prestador ADD COLUMN antecedentes_limite date;
