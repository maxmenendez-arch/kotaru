import { BadRequestException } from '@nestjs/common';
import type { z } from 'zod';

/** Valida el cuerpo con zod en el servidor. Responde 400 con los campos que fallan, sin repetir los valores. */
export function validar<T extends z.ZodType>(esquema: T, entrada: unknown): z.infer<T> {
  const r = esquema.safeParse(entrada);
  if (!r.success) {
    throw new BadRequestException({
      error: 'datos_invalidos',
      campos: r.error.issues.map((i) => ({ campo: i.path.join('.'), problema: i.code })),
    });
  }
  return r.data;
}
