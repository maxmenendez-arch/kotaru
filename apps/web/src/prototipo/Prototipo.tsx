import { Aviso, Boton, Campo, PantallaDecision, PasoAPaso, Tarjeta } from '@e24/ui';
import { useEffect, useRef, useState } from 'react';
import { INICIO, PASOS_CLIENTE, type Pantalla, pantallas } from './guion';

/** Una pantalla del guion. Exportada aparte para poder probarla sin navegador. */
export function VistaPantalla({ p, ir, volver }: { p: Pantalla; ir: (id: string) => void; volver?: () => void }) {
  const pasos =
    p.paso !== undefined ? (
      <PasoAPaso
        pasos={PASOS_CLIENTE}
        actual={p.paso}
        etiqueta="Progreso de la solicitud"
        resumen={`Paso ${p.paso + 1} de ${PASOS_CLIENTE.length}`}
      />
    ) : null;
  const atras = volver ? { etiqueta: 'Volver', alPulsar: volver } : undefined;

  if (p.tipo === 'decision') {
    return (
      <>
        {pasos}
        <PantallaDecision
          pregunta={p.pregunta}
          descripcion={p.descripcion}
          opciones={p.opciones}
          alElegir={(valor) => ir(p.opciones.find((o) => o.valor === valor)!.siguiente)}
          volver={atras}
        />
      </>
    );
  }

  if (p.tipo === 'formulario') {
    return (
      <section className="proto-pantalla">
        {pasos}
        <h1>{p.titulo}</h1>
        {p.descripcion && <p>{p.descripcion}</p>}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ir(p.accion.siguiente);
          }}
        >
          {p.campos.map((c) => (
            <Campo
              key={c.id}
              id={`proto-${p.id}-${c.id}`}
              etiqueta={c.etiqueta}
              ayuda={c.ayuda}
              type={c.tipo ?? 'text'}
              inputMode={c.modoTeclado}
              defaultValue={c.valor}
            />
          ))}
          <Boton type="submit" ancho grande>
            {p.accion.etiqueta}
          </Boton>
        </form>
        {atras && (
          <Boton variante="texto" onClick={atras.alPulsar}>
            {atras.etiqueta}
          </Boton>
        )}
      </section>
    );
  }

  return (
    <section className="proto-pantalla">
      {pasos}
      <h1>{p.titulo}</h1>
      {p.filas && (
        <Tarjeta>
          <dl className="proto-filas">
            {p.filas.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </Tarjeta>
      )}
      {p.lista && (
        <ul className="proto-lista">
          {p.lista.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      {p.aviso && <Aviso tipo={p.aviso.tipo}>{p.aviso.texto}</Aviso>}
      {p.accion && (
        <Boton ancho grande onClick={() => ir(p.accion!.siguiente)}>
          {p.accion.etiqueta}
        </Boton>
      )}
      {p.secundaria && (
        <Boton variante="secundario" ancho onClick={() => ir(p.secundaria!.siguiente)}>
          {p.secundaria.etiqueta}
        </Boton>
      )}
      {atras && (
        <Boton variante="texto" onClick={atras.alPulsar}>
          {atras.etiqueta}
        </Boton>
      )}
    </section>
  );
}

/** Prototipo navegable: guarda el historial para «Volver» y lleva el foco al título al cambiar. */
export function Prototipo() {
  const [historial, setHistorial] = useState<string[]>([INICIO]);
  const actual = pantallas[historial[historial.length - 1]!]!;
  const raiz = useRef<HTMLElement>(null);

  useEffect(() => {
    const titulo = raiz.current?.querySelector('h1');
    if (titulo) {
      titulo.setAttribute('tabindex', '-1');
      titulo.focus();
    }
    window.scrollTo(0, 0);
  }, [actual.id]);

  const ir = (id: string) => setHistorial((h) => (id === INICIO ? [INICIO] : [...h, id]));
  const volver = historial.length > 1 ? () => setHistorial((h) => h.slice(0, -1)) : undefined;

  return (
    <main className="proto" ref={raiz} lang="es-CU">
      <p className="proto-marca">
        Prototipo · datos ficticios · {actual.lado === 'cliente' ? 'familia' : 'enfermera o cuidador'}
      </p>
      <VistaPantalla p={actual} ir={ir} volver={volver} />
    </main>
  );
}
