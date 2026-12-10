-- 0001: base. Extensiones, configuración versionada y auditoría inmutable encadenada.
-- Regla: una migración aplicada no se edita nunca; los cambios van en una migración nueva.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- PostGIS para zonas y distancias. En el VPS la imagen lo trae; en las pruebas locales puede faltar.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'postgis') THEN
    CREATE EXTENSION IF NOT EXISTS postgis;
  END IF;
END $$;

-- Configuración editable desde el panel (precios, reglas de efectivo, comisiones, plazos...).
CREATE TABLE configuracion (
  clave          text PRIMARY KEY,
  valor          jsonb NOT NULL,
  version        integer NOT NULL DEFAULT 1,
  modificado_por uuid,
  modificado_en  timestamptz NOT NULL DEFAULT now()
);

-- Auditoría de acciones sensibles: ver datos de salud, cambiar configuración, reembolsar,
-- asignar a mano. Solo inserción, y cada fila guarda el hash de la anterior para que
-- cualquier alteración posterior se detecte.
CREATE TABLE auditoria (
  id             bigserial PRIMARY KEY,
  actor          uuid,
  actor_rol      text,
  accion         text NOT NULL,
  entidad        text NOT NULL,
  entidad_id     text,
  valor_anterior jsonb,
  valor_nuevo    jsonb,
  ip             inet,
  creado_en      timestamptz NOT NULL DEFAULT now(),
  hash_anterior  bytea,
  hash           bytea NOT NULL
);

CREATE INDEX auditoria_entidad_idx ON auditoria (entidad, entidad_id);
CREATE INDEX auditoria_actor_idx ON auditoria (actor, creado_en);

CREATE FUNCTION auditoria_encadenar() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  previo bytea;
BEGIN
  PERFORM pg_advisory_xact_lock(724001);
  SELECT a.hash INTO previo FROM auditoria a ORDER BY a.id DESC LIMIT 1;
  NEW.hash_anterior := previo;
  NEW.hash := digest(
    coalesce(encode(previo, 'hex'), '') || '|' || NEW.accion || '|' || NEW.entidad || '|' ||
    coalesce(NEW.entidad_id, '') || '|' || coalesce(NEW.actor::text, '') || '|' ||
    coalesce(NEW.valor_anterior::text, '') || '|' || coalesce(NEW.valor_nuevo::text, '') || '|' ||
    to_char(NEW.creado_en AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
    'sha256');
  RETURN NEW;
END $$;

CREATE TRIGGER auditoria_hash BEFORE INSERT ON auditoria
  FOR EACH ROW EXECUTE FUNCTION auditoria_encadenar();

CREATE FUNCTION auditoria_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'la auditoría es de solo inserción';
END $$;

CREATE TRIGGER auditoria_sin_cambios BEFORE UPDATE OR DELETE ON auditoria
  FOR EACH ROW EXECUTE FUNCTION auditoria_inmutable();
