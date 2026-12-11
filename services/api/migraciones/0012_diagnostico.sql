-- 0012: resultados del diagnóstico de conectividad desde Cuba (F0-05). Sin datos personales:
-- la IP se guarda solo como huella para limitar envíos, nunca en claro.

CREATE TABLE diagnostico (
  id          bigserial PRIMARY KEY,
  red         text NOT NULL CHECK (red IN ('datos_moviles', 'wifi', 'otra', 'desconocida')),
  operador    text,
  nota        text,
  navegador   text,
  pruebas     jsonb NOT NULL,
  huella_ip   text NOT NULL,
  creado_en   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX diagnostico_creado_idx ON diagnostico (creado_en DESC);
CREATE INDEX diagnostico_huella_idx ON diagnostico (huella_ip, creado_en);
