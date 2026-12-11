import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Aviso, Boton, Campo, EnlaceBoton, PantallaDecision, PasoAPaso, Selector, Tarjeta } from './index';

const html = (n: React.ReactElement) => renderToStaticMarkup(n);

describe('componentes accesibles', () => {
  it('Boton es type="button" por defecto y anuncia la carga', () => {
    expect(html(<Boton>Guardar</Boton>)).toMatch(
      /<button type="button" class="e24-boton e24-boton--primario">Guardar<\/button>/,
    );
    const cargando = html(
      <Boton cargando variante="secundario" ancho>
        Enviar
      </Boton>,
    );
    expect(cargando).toContain('disabled=""');
    expect(cargando).toContain('aria-busy="true"');
    expect(cargando).toContain('e24-boton--ancho');
    expect(html(<EnlaceBoton href="/app">Entrar</EnlaceBoton>)).toContain(
      '<a href="/app" class="e24-boton e24-boton--primario">',
    );
  });

  it('Campo enlaza etiqueta, ayuda y error, y marca el error', () => {
    const h = html(
      <Campo
        id="tel"
        etiqueta="Teléfono"
        ayuda="Ej.: 5 123 4567"
        error="Número incompleto"
        required
        marcaObligatorio="(obligatorio)"
      />,
    );
    expect(h).toContain(
      '<label class="e24-campo__etiqueta" for="tel">Teléfono<span class="e24-campo__obligatorio"> (obligatorio)</span></label>',
    );
    expect(h).toContain('id="tel-ayuda"');
    expect(h).toMatch(/<p class="e24-campo__error" id="tel-error" role="alert">Número incompleto<\/p>/);
    expect(h).toContain('aria-invalid="true"');
    expect(h).toContain('aria-describedby="tel-ayuda tel-error"');
  });

  it('Campo sin id genera uno estable y sin error no pone aria-invalid', () => {
    const h = html(<Campo etiqueta="Nombre" />);
    const id = /for="([^"]+)"/.exec(h)![1]!;
    expect(h).toContain(`id="${id}"`);
    expect(h).not.toContain('aria-invalid');
    expect(h).not.toContain('aria-describedby');
  });

  it('Selector usa un <select> nativo con su etiqueta', () => {
    const h = html(
      <Selector
        id="mun"
        etiqueta="Municipio"
        textoVacio="Elija uno"
        opciones={[
          { valor: 'plaza', etiqueta: 'Plaza de la Revolución' },
          { valor: 'playa', etiqueta: 'Playa' },
        ]}
      />,
    );
    expect(h).toContain('<label class="e24-campo__etiqueta" for="mun">');
    expect(h).toContain('<option value="">Elija uno</option>');
    expect(h).toContain('<option value="playa">Playa</option>');
  });

  it('Aviso de peligro es una alerta; el resto, estado', () => {
    expect(html(<Aviso tipo="peligro">No hay conexión</Aviso>)).toContain('role="alert"');
    expect(html(<Aviso>Guardado</Aviso>)).toContain('role="status"');
  });

  it('Tarjeta respeta el nivel de título', () => {
    expect(
      html(
        <Tarjeta titulo="Paciente" nivel={3}>
          x
        </Tarjeta>,
      ),
    ).toContain('<h3 class="e24-tarjeta__titulo">Paciente</h3>');
  });

  it('PasoAPaso marca el paso actual para lectores de pantalla', () => {
    const h = html(
      <PasoAPaso
        pasos={['Servicio', 'Paciente', 'Horario', 'Pago']}
        actual={1}
        etiqueta="Progreso"
        resumen="Paso 2 de 4"
      />,
    );
    expect(h).toContain('<nav class="e24-pasos" aria-label="Progreso">');
    expect(h).toContain('aria-current="step">Paciente</li>');
    expect(h.match(/aria-current/g)).toHaveLength(1);
    expect(h).toContain('e24-pasos__paso--hecho');
  });

  it('PantallaDecision: una pregunta (h1), opciones grandes y volver', () => {
    const h = html(
      <PantallaDecision
        pregunta="¿Dónde será el cuidado?"
        opciones={[
          { valor: 'domicilio', etiqueta: 'En la casa', detalle: 'La dirección se pide después' },
          { valor: 'hospital', etiqueta: 'En un hospital' },
        ]}
        seleccionado="hospital"
        alElegir={() => undefined}
        volver={{ etiqueta: 'Volver', alPulsar: () => undefined }}
      />,
    );
    expect(h.match(/<h1/g)).toHaveLength(1);
    expect(h.match(/class="e24-decision__opcion"/g)).toHaveLength(2);
    expect(h).toContain('aria-pressed="true"');
    expect(h).toContain('aria-pressed="false"');
    expect(h).toContain('Volver');
  });
});
