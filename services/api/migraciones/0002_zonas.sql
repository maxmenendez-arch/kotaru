-- 0002: zonas. Provincias de Cuba y municipios de La Habana (ciudad piloto).
-- Multiciudad desde el diseño: una provincia se activa con `activa` (feature flag de ciudad).
-- Las listas se comprueban contra packages/esquemas/src/zonas.ts en las pruebas.

CREATE TABLE provincia (
  codigo  text PRIMARY KEY,
  nombre  text NOT NULL UNIQUE,
  activa  boolean NOT NULL DEFAULT false
);

CREATE TABLE municipio (
  id                bigserial PRIMARY KEY,
  provincia_codigo  text NOT NULL REFERENCES provincia (codigo),
  nombre            text NOT NULL,
  activo            boolean NOT NULL DEFAULT true,
  UNIQUE (provincia_codigo, nombre)
);

INSERT INTO provincia (codigo, nombre, activa) VALUES
  ('PRI', 'Pinar del Río', false),
  ('ART', 'Artemisa', false),
  ('HAB', 'La Habana', true),
  ('MAY', 'Mayabeque', false),
  ('MTZ', 'Matanzas', false),
  ('CFG', 'Cienfuegos', false),
  ('VCL', 'Villa Clara', false),
  ('SSP', 'Sancti Spíritus', false),
  ('CAV', 'Ciego de Ávila', false),
  ('CMG', 'Camagüey', false),
  ('LTU', 'Las Tunas', false),
  ('HOL', 'Holguín', false),
  ('GRA', 'Granma', false),
  ('SCU', 'Santiago de Cuba', false),
  ('GTM', 'Guantánamo', false),
  ('IJV', 'Isla de la Juventud', false);

INSERT INTO municipio (provincia_codigo, nombre) VALUES
  ('HAB', 'Playa'),
  ('HAB', 'Plaza de la Revolución'),
  ('HAB', 'Centro Habana'),
  ('HAB', 'La Habana Vieja'),
  ('HAB', 'Regla'),
  ('HAB', 'La Habana del Este'),
  ('HAB', 'Guanabacoa'),
  ('HAB', 'San Miguel del Padrón'),
  ('HAB', 'Diez de Octubre'),
  ('HAB', 'Cerro'),
  ('HAB', 'Marianao'),
  ('HAB', 'La Lisa'),
  ('HAB', 'Boyeros'),
  ('HAB', 'Arroyo Naranjo'),
  ('HAB', 'Cotorro');
