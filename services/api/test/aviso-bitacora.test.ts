import { t } from '@e24/textos';
import { describe, expect, it } from 'vitest';
import { AVISO_BITACORA } from '../src/bitacora/bitacora.servicio';

// La app del prestador muestra el aviso de la bitácora también sin red (D-65): su texto en
// `@e24/textos` tiene que ser el mismo que da `GET /bitacora/plantillas`.
describe('aviso de la bitácora en la app sin conexión', () => {
  it('coincide con el de la API en los dos idiomas', () => {
    expect(t('es-CU', 'prestador.sync.avisoBitacora')).toBe(AVISO_BITACORA.es);
    expect(t('en', 'prestador.sync.avisoBitacora')).toBe(AVISO_BITACORA.en);
  });
});
