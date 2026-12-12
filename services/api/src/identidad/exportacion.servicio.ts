import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { type Cifrador, contextoCampo } from '../cripto/cifrado';
import { CIFRADOR, PG_POOL } from '../db/tokens';
import type { Identidad } from './tokens';

/**
 * Exportación de los datos propios (ASVS 8.3.2, especificación «Protección de datos», A-11, D-78).
 * Solo lo de la cuenta que llama: lo que escribió, lo de sus pacientes y, si es prestador, su ficha,
 * su agenda, sus documentos (solo metadatos) y su cuenta de ganancias. Nunca hashes, secretos del
 * doble factor, tokens, rutas de archivos ni campos cifrados sin descifrar.
 */

type Fila = Record<string, unknown>;

/** Columnas que nunca salen, aunque una consulta las traiga (el código de check-in tampoco: al prestador le abriría el turno sin estar allí). */
const PROHIBIDA = /(hash|secreto|token|clave|contrasena|codigo|archivo_ruta|sha256|url_pago|id_externo|_cifrad[oa]s?$)/;

const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** Quita lo prohibido y pasa los nombres a camelCase. */
export function limpiarFila(fila: Fila): Fila {
  const salida: Fila = {};
  for (const [k, v] of Object.entries(fila)) {
    if (PROHIBIDA.test(k)) continue;
    salida[camel(k)] = v;
  }
  return salida;
}

@Injectable()
export class ExportacionServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CIFRADOR) private readonly cifrador: Cifrador,
  ) {}

  private async filas(sql: string, valores: unknown[]): Promise<Fila[]> {
    return (await this.pool.query<Fila>(sql, valores)).rows;
  }

  /** Descifra sin romper la exportación si un campo no se puede leer (se indica en su lugar). */
  private descifrar(valor: unknown, contexto: string, json: boolean): unknown {
    if (typeof valor !== 'string') return null;
    try {
      return json ? this.cifrador.descifrarJson(valor, contexto) : this.cifrador.descifrar(valor, contexto);
    } catch {
      return { error: 'no_se_pudo_descifrar' };
    }
  }

  async exportar(yo: Identidad, ip?: string) {
    const u = yo.usuarioId;
    const [usuario] = await this.filas(
      `SELECT id, roles, telefono, email, idioma, pais, estado, creado_en, actualizado_en FROM usuario WHERE id = $1`,
      [u],
    );
    const cliente = await this.filas(
      'SELECT membresia, creditos_usd, prestadores_bloqueados, creado_en FROM cliente WHERE usuario_id = $1',
      [u],
    );

    const pacientes = (await this.filas('SELECT * FROM paciente WHERE cliente_id = $1 ORDER BY creado_en', [u])).map(
      (p) => ({
        ...limpiarFila(p),
        salud: this.descifrar(p.salud_cifrada, contextoCampo('paciente', String(p.id), 'salud'), true),
        contactoEmergencia: p.contacto_cifrado
          ? this.descifrar(p.contacto_cifrado, contextoCampo('paciente', String(p.id), 'contacto'), true)
          : null,
      }),
    );
    const familiares = await this.filas(
      `SELECT f.id, f.paciente_id, f.destino, f.estado, f.permisos, f.creado_en, f.aceptado_en
         FROM familiar_observador f JOIN paciente p ON p.id = f.paciente_id
        WHERE p.cliente_id = $1 ORDER BY f.creado_en`,
      [u],
    );
    const observando = await this.filas(
      `SELECT paciente_id, estado, permisos, creado_en, aceptado_en FROM familiar_observador
        WHERE usuario_id = $1 ORDER BY creado_en`,
      [u],
    );

    const solicitudes = (await this.filas('SELECT * FROM solicitud WHERE cliente_id = $1 ORDER BY creado_en', [u])).map(
      (s) => ({
        ...limpiarFila(s),
        lugar: this.descifrar(s.lugar_cifrado, contextoCampo('solicitud', String(s.id), 'lugar'), true),
      }),
    );
    // Turnos de sus solicitudes (como cliente) o asignados a la cuenta (como prestador).
    const turnos = await this.filas(
      `SELECT t.* FROM turno t JOIN solicitud s ON s.id = t.solicitud_id
        WHERE s.cliente_id = $1 OR t.prestador_id = $1 ORDER BY t.inicio`,
      [u],
    );
    const idsTurnos = turnos.map((t) => t.id);

    const bitacora = (
      await this.filas(
        `SELECT b.id, b.autor_id, b.turno_id, b.solicitud_id, b.paciente_id, b.tipo, b.datos_cifrados, b.creado_en,
                b.recibido_en
           FROM bitacora_entrada b JOIN paciente p ON p.id = b.paciente_id
          WHERE p.cliente_id = $1 OR b.autor_id = $1 ORDER BY b.creado_en`,
        [u],
      )
    ).map((b) => ({
      ...limpiarFila(b),
      datos: this.descifrar(b.datos_cifrados, contextoCampo('bitacora', String(b.id), 'datos'), true),
    }));

    // Mensajes del chat de sus turnos: el texto que vieron todos (no el original oculto, que es evidencia).
    const chat = (
      await this.filas(
        `SELECT id, turno_id, solicitud_id, autor_id, autor_rol, texto_cifrado, oculto, creado_en
           FROM chat_mensaje WHERE turno_id = ANY($1::uuid[]) ORDER BY creado_en`,
        [idsTurnos],
      )
    ).map((m) => ({
      ...limpiarFila(m),
      texto: this.descifrar(m.texto_cifrado, contextoCampo('chat', String(m.id), 'texto'), false),
    }));

    const pagos = await this.filas(
      `SELECT id, solicitud_id, turno_id, tipo, proveedor, importe_centavos, moneda, estado, cobrado_en, motivo, creado_en
         FROM pago WHERE cliente_id = $1 ORDER BY creado_en`,
      [u],
    );
    const calificaciones = (
      await this.filas('SELECT * FROM calificacion WHERE autor_id = $1 ORDER BY creada_en', [u])
    ).map((c) => ({
      // La nota de revisión del personal va cifrada y no sale (solo el comentario propio).
      ...limpiarFila(c),
      comentario: c.comentario_cifrado
        ? this.descifrar(c.comentario_cifrado, contextoCampo('calificacion', String(c.id), 'comentario'), false)
        : null,
    }));

    let prestador: Fila | null = null;
    if (yo.roles.includes('prestador')) {
      const [ficha] = await this.filas('SELECT * FROM prestador WHERE usuario_id = $1', [u]);
      if (ficha) {
        const [reglas, excepciones, documentos, efectivo, cuenta] = await Promise.all([
          this.filas('SELECT * FROM disponibilidad_regla WHERE prestador_id = $1', [u]),
          this.filas('SELECT * FROM disponibilidad_excepcion WHERE prestador_id = $1 ORDER BY inicio', [u]),
          this.filas(
            `SELECT id, tipo, estado, tamano, tipo_mime, vencimiento, revisado_en, creado_en, borrado_en
               FROM documento_verificacion WHERE prestador_id = $1 ORDER BY creado_en`,
            [u],
          ),
          this.filas('SELECT * FROM cobro_efectivo WHERE prestador_id = $1', [u]),
          // Ganancias, propinas, deudas y liquidaciones: los movimientos de sus cuentas.
          this.filas(
            `SELECT a.id AS asiento_id, a.tipo, a.descripcion, a.creado_en, m.cuenta_id, m.importe_centavos,
                    m.disponible_desde
               FROM movimiento_contable m JOIN cuenta c ON c.id = m.cuenta_id JOIN asiento a ON a.id = m.asiento_id
              WHERE c.titular_id = $1 ORDER BY a.creado_en, m.id`,
            [u],
          ),
        ]);
        prestador = {
          ficha: {
            ...limpiarFila(ficha),
            referencias: ficha.referencias_cifradas
              ? this.descifrar(ficha.referencias_cifradas, contextoCampo('prestador', u, 'referencias'), true)
              : [],
          },
          disponibilidad: { reglas: reglas.map(limpiarFila), excepciones: excepciones.map(limpiarFila) },
          documentos: documentos.map(limpiarFila),
          cobrosEfectivo: efectivo.map(limpiarFila),
          movimientosCuenta: cuenta.map(limpiarFila),
        };
      }
    }

    await this.pool.query(
      `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, ip)
       VALUES ($1::uuid, $2, 'exportar_datos', 'usuario', $1::text, $3)`,
      [u, yo.roles.join(','), ip ?? null],
    );

    return {
      formato: 'enfermera24.exportacion.v1',
      generadoEn: new Date().toISOString(),
      usuario: usuario ? limpiarFila(usuario) : null,
      cliente: cliente[0] ? limpiarFila(cliente[0]) : null,
      pacientes,
      familiares: familiares.map(limpiarFila),
      observando: observando.map(limpiarFila),
      solicitudes,
      turnos: turnos.map(limpiarFila),
      bitacora,
      chat,
      pagos: pagos.map(limpiarFila),
      calificaciones,
      prestador,
    };
  }
}
