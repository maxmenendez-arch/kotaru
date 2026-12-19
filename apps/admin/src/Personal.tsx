import type { Idioma } from '@e24/config';
import { t } from '@e24/textos';
import { Aviso, Boton, Campo, Selector } from '@e24/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type Api, ErrorApi } from './api';

/* Personal del panel (D-118): quién tiene qué rol, darlo o quitarlo. Solo la administración. */

export const ROLES_ASIGNABLES = ['coordinador', 'verificador', 'soporte', 'finanzas', 'administrador'] as const;
export type RolAsignable = (typeof ROLES_ASIGNABLES)[number];

export interface MiembroPersonal {
  id: string;
  email: string | null;
  telefono: string | null;
  roles: string[];
  estado: string;
  dobleFactor: boolean;
}

const codigoDe = (e: unknown) => (e instanceof ErrorApi ? e.codigo : 'desconocido');
const rolesDel = (m: MiembroPersonal) => ROLES_ASIGNABLES.filter((r) => m.roles.includes(r)) as readonly RolAsignable[];

/** La lista y el formulario, ya cargados (sin red, para probarlo solo). */
export function VistaPersonal({
  idioma,
  miembros,
  yoId,
  dar,
  quitar,
  ocupado,
}: {
  idioma: Idioma;
  miembros: readonly MiembroPersonal[];
  yoId: string;
  dar: (destino: string, rol: RolAsignable) => void;
  quitar: (m: MiembroPersonal, rol: RolAsignable) => void;
  ocupado: boolean;
}) {
  const [destino, setDestino] = useState('');
  const [rol, setRol] = useState<RolAsignable>('coordinador');
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (destino.trim().length >= 3) dar(destino.trim(), rol);
  };
  return (
    <>
      <form onSubmit={enviar} className="formulario personal-form">
        <Campo
          etiqueta={t(idioma, 'panel.personal.destino')}
          ayuda={t(idioma, 'panel.personal.destinoAyuda')}
          value={destino}
          onChange={(e) => setDestino(e.target.value)}
          autoComplete="off"
          required
        />
        <Selector
          etiqueta={t(idioma, 'panel.personal.rol')}
          value={rol}
          onChange={(e) => setRol(e.target.value as RolAsignable)}
          opciones={ROLES_ASIGNABLES.map((r) => ({ valor: r, etiqueta: t(idioma, `panel.personal.roles.${r}`) }))}
        />
        <p className="detalle">{t(idioma, `panel.personal.ayudaRoles.${rol}`)}</p>
        <Boton type="submit" cargando={ocupado} disabled={destino.trim().length < 3}>
          {t(idioma, 'panel.personal.dar')}
        </Boton>
      </form>
      <h3>{t(idioma, 'panel.personal.quien')}</h3>
      <ul className="personal-lista">
        {miembros.map((m) => (
          <li key={m.id} className="personal-fila">
            <strong>{m.email ?? m.telefono}</strong>
            {m.id === yoId && <span className="detalle"> · {t(idioma, 'panel.personal.tu')}</span>}
            {!m.dobleFactor && <span className="detalle"> · {t(idioma, 'panel.personal.sin2fa')}</span>}
            {m.estado !== 'activo' && <span className="detalle"> · {m.estado}</span>}
            <div className="fila-acciones">
              {rolesDel(m).map((r) => (
                <Boton
                  key={r}
                  variante="secundario"
                  disabled={ocupado || (r === 'administrador' && m.id === yoId)}
                  onClick={() => quitar(m, r)}
                  aria-label={t(idioma, 'panel.personal.quitarRol', {
                    rol: t(idioma, `panel.personal.roles.${r}`),
                    quien: m.email ?? m.telefono ?? '',
                  })}
                >
                  {t(idioma, `panel.personal.roles.${r}`)} ✕
                </Boton>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

export function Personal({ api, idioma, yoId }: { api: Api; idioma: Idioma; yoId: string }) {
  const [miembros, setMiembros] = useState<MiembroPersonal[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(() => {
    api
      .pedir<MiembroPersonal[]>('GET', '/personal')
      .then(setMiembros)
      .catch((e: unknown) => setError(codigoDe(e)));
  }, [api]);
  useEffect(cargar, [cargar]);

  const cambiar = async (destino: string, rol: RolAsignable, accion: 'dar' | 'quitar') => {
    setOcupado(true);
    setError(null);
    setAviso(null);
    try {
      await api.pedir('POST', '/personal/roles', { destino, rol, accion });
      setAviso(
        t(idioma, accion === 'dar' ? 'panel.personal.dado' : 'panel.personal.quitado', {
          rol: t(idioma, `panel.personal.roles.${rol}`),
          quien: destino,
        }),
      );
      cargar();
    } catch (e) {
      setError(codigoDe(e));
    } finally {
      setOcupado(false);
    }
  };

  return (
    <section aria-labelledby="titulo-personal">
      <h2 id="titulo-personal">{t(idioma, 'panel.personal.titulo')}</h2>
      <p className="detalle">{t(idioma, 'panel.personal.ayuda')}</p>
      {aviso && <Aviso tipo="exito">{aviso}</Aviso>}
      {error && <Aviso tipo="peligro">{t(idioma, 'panel.errorApi', { codigo: error })}</Aviso>}
      {!miembros && !error && <p role="status">{t(idioma, 'comun.cargando')}</p>}
      {miembros && (
        <VistaPersonal
          idioma={idioma}
          miembros={miembros}
          yoId={yoId}
          ocupado={ocupado}
          dar={(destino, rol) => void cambiar(destino, rol, 'dar')}
          quitar={(m, rol) => void cambiar(m.email ?? m.telefono ?? '', rol, 'quitar')}
        />
      )}
    </section>
  );
}
