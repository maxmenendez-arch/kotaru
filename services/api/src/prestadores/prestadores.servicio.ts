import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { type LugarServicio, MUNICIPIOS_LA_HABANA, formatearLugar } from '@e24/esquemas';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { type Almacen, type Enlaces, TAMANO_MAXIMO, detectarTipo } from '../archivos/almacen';
import { hoyEnLaHabana } from '../catalogo/catalogo.servicio';
import { Cifrador, contextoCampo } from '../cripto/cifrado';
import { ALMACEN, CIFRADOR, ENLACES, PG_POOL } from '../db/tokens';
import type { Identidad } from '../identidad/tokens';

export const TIPOS_DOCUMENTO = [
  'carne_identidad',
  'selfie',
  'titulo_enfermeria',
  'certificado_cuidadores',
  'antecedentes_penales',
  'otro',
] as const;
export type TipoDocumento = (typeof TIPOS_DOCUMENTO)[number];

/** Certificación que se gana cuando el verificador aprueba el documento. */
const CERTIFICACION_POR_DOCUMENTO: Partial<Record<TipoDocumento, string>> = {
  titulo_enfermeria: 'titulo_enfermeria',
  certificado_cuidadores: 'escuela_cuidadores',
};

export const solicitudPrestador = z.object({
  nombre: z.string().trim().min(2).max(120),
  sexo: z.enum(['mujer', 'hombre']),
  tipo: z.enum(['enfermeria', 'cuidado']),
  municipios: z.array(z.enum(MUNICIPIOS_LA_HABANA)).min(1),
  servicios: z.array(z.string().regex(/^[a-z][a-z0-9_]{2,59}$/)).min(1),
  capacidades: z
    .array(z.enum(['demencia', 'encamados', 'pediatria', 'movilizar_peso', 'no_fumador', 'idioma_en']))
    .default([]),
  figuraLegal: z.string().trim().max(120).optional(),
  ubicacion: z.object({ lat: z.number().min(19.5).max(23.5), lon: z.number().min(-85.2).max(-73.9) }).optional(),
  distanciaMaximaKm: z.number().min(0.5).max(50).optional(),
  referencias: z
    .array(
      z.object({
        nombre: z.string().trim().min(2).max(120),
        telefono: z.string().trim().min(6).max(30),
        relacion: z.string().max(120),
      }),
    )
    .max(3)
    .optional(),
});

export const revision = z.object({
  decision: z.enum(['aprobado', 'rechazado']),
  nota: z.string().trim().max(500).optional(),
  vencimiento: z.iso.date().optional(),
});

export const cambioEstado = z.object({
  estado: z.enum(['entrevista', 'aprobado', 'rechazado', 'suspendido', 'baja']),
  motivo: z.string().trim().min(3).max(500),
  entrevistaOk: z.boolean().optional(),
  pruebaOk: z.boolean().optional(),
});

const ESTADOS_VERIFICADOR = ['entrevista', 'aprobado', 'rechazado'];
/**
 * Días que tiene para presentar el certificado de antecedentes penales quien se aprueba sin él (D-121):
 * sacarlo en Cuba puede tardar, así que no frena el alta. Si el plazo termina sin uno presentado, deja de
 * recibir ofertas nuevas hasta presentarlo (filtro `antecedentes_sin_presentar` del motor).
 */
export const PLAZO_ANTECEDENTES_DIAS = 90;
const SEGUNDOS_ENLACE = 300;

/**
 * Alta y verificación de prestadores:
 * - El candidato se registra, acepta el código de conducta y sube sus documentos (cifrados).
 * - El verificador ve cada documento por enlace firmado de 5 minutos (auditado) y lo aprueba
 *   o rechaza. Aprobar un título da la certificación; los antecedentes penales solo dejan
 *   «verificado sí/no» y la fecha, y el archivo se borra.
 * - Se aprueba al prestador solo con identidad, selfie, formación según su tipo, código de conducta,
 *   entrevista y prueba superadas. Al aprobarlo recibe el rol `prestador`. Los antecedentes penales no
 *   frenan el alta (D-121): sin ellos verificados, la aprobación abre un plazo de 90 días para presentarlos.
 */
@Injectable()
export class PrestadoresServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ALMACEN) private readonly almacen: Almacen,
    @Inject(ENLACES) private readonly enlaces: Enlaces,
    @Inject(CIFRADOR) private readonly cifrador: Cifrador,
  ) {}

  async solicitar(yo: Identidad, datos: z.infer<typeof solicitudPrestador>) {
    const servicios = await this.pool.query<{ codigo: string }>(
      'SELECT codigo FROM servicio_catalogo WHERE codigo = ANY ($1)',
      [datos.servicios],
    );
    if (servicios.rowCount !== new Set(datos.servicios).size)
      throw new BadRequestException({ error: 'servicio_desconocido' });
    const r = await this.pool.query(
      `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, figura_legal, municipios, servicios, capacidades, lat, lon,
          distancia_maxima_km, referencias_cifradas)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT (usuario_id) DO NOTHING`,
      [
        yo.usuarioId,
        datos.nombre,
        datos.sexo,
        datos.tipo,
        datos.figuraLegal ?? null,
        datos.municipios,
        datos.servicios,
        datos.capacidades,
        datos.ubicacion?.lat ?? null,
        datos.ubicacion?.lon ?? null,
        datos.distanciaMaximaKm ?? null,
        datos.referencias
          ? this.cifrador.cifrarJson(datos.referencias, contextoCampo('prestador', yo.usuarioId, 'referencias'))
          : null,
      ],
    );
    if (!r.rowCount) throw new ConflictException({ error: 'solicitud_existente' });
    return { estado: 'solicitud' };
  }

  async aceptarCodigoConducta(yo: Identidad) {
    await this.exigirCandidato(yo.usuarioId);
    await this.pool.query('UPDATE prestador SET codigo_conducta_aceptado_en = now() WHERE usuario_id = $1', [
      yo.usuarioId,
    ]);
    return { aceptado: true };
  }

  /**
   * Agenda del prestador (F1-35): sus turnos asignados, confirmados o en curso que aún no han
   * terminado y empiezan en los próximos `dias` días, en orden. Solo aparecen turnos que ya son
   * suyos (oferta aceptada o asignación de la coordinación), así que llevan la dirección en una
   * línea; las ofertas pendientes siguen sin ella (`GET /ofertas`).
   */
  async agenda(yo: Identidad, ahora = Date.now(), dias = 14) {
    const { rows } = await this.pool.query<{
      id: string;
      solicitudId: string;
      inicio: Date;
      fin: Date;
      servicio: string;
      servicioNombre: Record<string, string> | null;
      modalidad: string;
      estado: string;
      urgente: boolean;
      municipio: string;
      lugar_cifrado: string;
      /** Para ver su ficha de salud durante el turno (D-116; `GET /pacientes/:id`, auditado). */
      pacienteId: string;
    }>(
      `SELECT t.id, s.id AS "solicitudId", t.inicio, t.fin, s.servicio, c.nombre AS "servicioNombre", s.modalidad, t.estado,
              s.urgente, s.municipio, s.lugar_cifrado, s.paciente_id AS "pacienteId"
         FROM turno t JOIN solicitud s ON s.id = t.solicitud_id LEFT JOIN servicio_catalogo c ON c.codigo = s.servicio
        WHERE t.prestador_id = $1 AND t.estado IN ('asignado', 'confirmado', 'en_curso')
          AND t.fin > $2 AND t.inicio < $3
        ORDER BY t.inicio`,
      [yo.usuarioId, new Date(ahora), new Date(ahora + dias * 86_400_000)],
    );
    return rows.map(({ lugar_cifrado, ...t }) => ({
      ...t,
      direccion: formatearLugar(
        this.cifrador.descifrarJson<LugarServicio>(lugar_cifrado, contextoCampo('solicitud', t.solicitudId, 'lugar')),
      ),
    }));
  }

  async miPerfil(yo: Identidad) {
    await this.exigirCandidato(yo.usuarioId);
    const p = await this.pool.query(
      `SELECT nombre, sexo, tipo, municipios, servicios, certificaciones, capacidades, estado, en_periodo_prueba AS "enPeriodoPrueba",
              antecedentes_verificados AS "antecedentesVerificados", codigo_conducta_aceptado_en IS NOT NULL AS "codigoConductaAceptado",
              to_char(antecedentes_limite, 'YYYY-MM-DD') AS "antecedentesLimite",
              to_char(reverificar_antes, 'YYYY-MM-DD') AS "reverificarAntes"
         FROM prestador WHERE usuario_id = $1`,
      [yo.usuarioId],
    );
    return { ...p.rows[0], documentos: await this.documentos(yo.usuarioId) };
  }

  async subirDocumento(yo: Identidad, tipo: string, vencimiento: string | undefined, datos: unknown) {
    const t = z.enum(TIPOS_DOCUMENTO).safeParse(tipo);
    if (!t.success) throw new BadRequestException({ error: 'tipo_documento_invalido' });
    if (vencimiento !== undefined && !z.iso.date().safeParse(vencimiento).success) {
      throw new BadRequestException({ error: 'vencimiento_invalido' });
    }
    if (!Buffer.isBuffer(datos) || datos.length === 0) throw new BadRequestException({ error: 'archivo_vacio' });
    if (datos.length > TAMANO_MAXIMO) throw new PayloadTooLargeException({ error: 'archivo_demasiado_grande' });
    const mime = detectarTipo(datos);
    if (!mime) throw new UnprocessableEntityException({ error: 'tipo_archivo_no_permitido' });
    await this.exigirCandidato(yo.usuarioId);
    const id = randomUUID();
    const guardado = this.almacen.guardar(id, datos);
    await this.pool.query(
      `INSERT INTO documento_verificacion (id, prestador_id, tipo, archivo_ruta, archivo_sha256, tamano, tipo_mime, vencimiento)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, yo.usuarioId, t.data, guardado.ruta, guardado.sha256, guardado.tamano, mime, vencimiento ?? null],
    );
    return { id, tipo: t.data, estado: 'pendiente', tipoMime: mime };
  }

  /** Candidatos con algo que revisar, del más antiguo al más nuevo. */
  async colaVerificacion() {
    const { rows } = await this.pool.query(
      `SELECT p.usuario_id AS id, p.nombre, p.tipo, p.estado, p.creado_en AS "creadoEn",
              count(d.id) FILTER (WHERE d.estado = 'pendiente' AND d.borrado_en IS NULL)::int AS "documentosPendientes"
         FROM prestador p LEFT JOIN documento_verificacion d ON d.prestador_id = p.usuario_id
        WHERE p.estado IN ('solicitud', 'entrevista')
        GROUP BY p.usuario_id ORDER BY p.creado_en`,
    );
    return rows;
  }

  async expediente(prestadorId: string) {
    const { rows } = await this.pool.query(
      `SELECT usuario_id AS id, nombre, sexo, tipo, figura_legal AS "figuraLegal", municipios, servicios, certificaciones, capacidades,
              estado, motivo_estado AS "motivoEstado", antecedentes_verificados AS "antecedentesVerificados",
              to_char(antecedentes_fecha, 'YYYY-MM-DD') AS "antecedentesFecha",
              to_char(antecedentes_limite, 'YYYY-MM-DD') AS "antecedentesLimite",
              codigo_conducta_aceptado_en IS NOT NULL AS "codigoConductaAceptado", entrevista_ok AS "entrevistaOk", prueba_ok AS "pruebaOk",
              referencias_cifradas
         FROM prestador WHERE usuario_id = $1`,
      [prestadorId],
    );
    const p = rows[0];
    if (!p) throw new NotFoundException({ error: 'prestador_no_encontrado' });
    const { referencias_cifradas: ref, ...resto } = p;
    return {
      ...resto,
      referencias: ref ? this.cifrador.descifrarJson(ref, contextoCampo('prestador', prestadorId, 'referencias')) : [],
      documentos: await this.documentos(prestadorId),
    };
  }

  /** Enlace firmado de 5 minutos para que el verificador vea un documento. Queda auditado. */
  async enlaceDocumento(yo: Identidad, documentoId: string, ip?: string) {
    const d = await this.documento(documentoId);
    if (!d.archivo_ruta) throw new NotFoundException({ error: 'documento_borrado' });
    await this.auditar(
      this.pool,
      yo,
      'ver_documento',
      'documento_verificacion',
      documentoId,
      null,
      { tipo: d.tipo },
      ip,
    );
    const expira = Math.floor(Date.now() / 1000) + SEGUNDOS_ENLACE;
    return {
      url: `/api/v1/documentos/${documentoId}/archivo?expira=${expira}&firma=${this.enlaces.firmar(documentoId, expira)}`,
      expiraEnSegundos: SEGUNDOS_ENLACE,
    };
  }

  /** Sirve el archivo descifrado si el enlace es válido y no ha vencido. */
  async archivoFirmado(
    documentoId: string,
    expira: number,
    firma: string,
  ): Promise<{ datos: Buffer; tipoMime: string }> {
    if (!this.enlaces.valido(documentoId, expira, firma)) throw new ForbiddenException({ error: 'enlace_invalido' });
    const d = await this.documento(documentoId);
    if (!d.archivo_ruta) throw new NotFoundException({ error: 'documento_borrado' });
    return { datos: this.almacen.leer(documentoId, d.archivo_ruta), tipoMime: d.tipo_mime };
  }

  async revisarDocumento(yo: Identidad, documentoId: string, r: z.infer<typeof revision>, ip?: string) {
    return this.enTransaccion(async (c) => {
      const d = await this.documento(documentoId, c);
      if (d.estado !== 'pendiente') throw new ConflictException({ error: 'documento_ya_revisado' });
      const aprobado = r.decision === 'aprobado';
      const esAntecedentes = d.tipo === 'antecedentes_penales';
      await c.query(
        `UPDATE documento_verificacion SET estado = $2, nota = $3, vencimiento = coalesce($4, vencimiento), verificador_id = $5,
            revisado_en = now(), archivo_ruta = CASE WHEN $6::boolean THEN NULL ELSE archivo_ruta END,
            borrado_en = CASE WHEN $6::boolean THEN now() END
          WHERE id = $1`,
        [documentoId, r.decision, r.nota ?? null, r.vencimiento ?? null, yo.usuarioId, esAntecedentes],
      );
      if (esAntecedentes) {
        await c.query(
          'UPDATE prestador SET antecedentes_verificados = $2, antecedentes_fecha = $3 WHERE usuario_id = $1',
          [d.prestador_id, aprobado, hoyEnLaHabana()],
        );
      }
      const certificacion = CERTIFICACION_POR_DOCUMENTO[d.tipo as TipoDocumento];
      if (aprobado && certificacion) {
        await c.query(
          `UPDATE prestador SET certificaciones = array_append(certificaciones, $2)
            WHERE usuario_id = $1 AND NOT ($2 = ANY (certificaciones))`,
          [d.prestador_id, certificacion],
        );
      }
      await this.auditar(
        c,
        yo,
        `documento_${r.decision}`,
        'documento_verificacion',
        documentoId,
        null,
        { tipo: d.tipo, nota: r.nota },
        ip,
      );
      // Antecedentes penales: el archivo desaparece tras la revisión (se borra después del commit).
      if (esAntecedentes && d.archivo_ruta) return { estado: r.decision, archivoBorrado: d.archivo_ruta };
      return { estado: r.decision };
    }).then((res) => {
      if ('archivoBorrado' in res && res.archivoBorrado) this.almacen.borrar(res.archivoBorrado);
      return { estado: res.estado, archivoBorrado: 'archivoBorrado' in res };
    });
  }

  async cambiarEstado(yo: Identidad, prestadorId: string, c: z.infer<typeof cambioEstado>, ip?: string) {
    const esVerificador = yo.roles.includes('verificador');
    const esCoordinacion = yo.roles.includes('coordinador') || yo.roles.includes('administrador');
    if (ESTADOS_VERIFICADOR.includes(c.estado) ? !esVerificador && !esCoordinacion : !esCoordinacion) {
      throw new ForbiddenException({ error: 'rol_insuficiente' });
    }
    return this.enTransaccion(async (cl) => {
      const { rows } = await cl.query(
        `SELECT p.*, array(SELECT tipo FROM documento_verificacion WHERE prestador_id = p.usuario_id AND estado = 'aprobado') AS aprobados
           FROM prestador p WHERE usuario_id = $1 FOR UPDATE`,
        [prestadorId],
      );
      const p = rows[0];
      if (!p) throw new NotFoundException({ error: 'prestador_no_encontrado' });
      const entrevistaOk = c.entrevistaOk ?? p.entrevista_ok;
      const pruebaOk = c.pruebaOk ?? p.prueba_ok;
      if (c.estado === 'aprobado') {
        const faltan: string[] = [];
        const aprobados: string[] = p.aprobados;
        if (!aprobados.includes('carne_identidad')) faltan.push('carne_identidad');
        if (!aprobados.includes('selfie')) faltan.push('selfie');
        if (p.tipo === 'enfermeria' && !p.certificaciones.includes('titulo_enfermeria'))
          faltan.push('titulo_enfermeria');
        if (
          p.tipo === 'cuidado' &&
          !p.certificaciones.some((x: string) => ['escuela_cuidadores', 'titulo_enfermeria'].includes(x))
        ) {
          faltan.push('certificado_cuidadores');
        }
        if (!p.codigo_conducta_aceptado_en) faltan.push('codigo_conducta');
        if (!entrevistaOk) faltan.push('entrevista');
        if (!pruebaOk) faltan.push('prueba_conocimientos');
        if (faltan.length) throw new UnprocessableEntityException({ error: 'faltan_requisitos', faltan });
      }
      // Sin antecedentes verificados, la primera aprobación abre el plazo; volver a aprobar no lo reinicia.
      await cl.query(
        `UPDATE prestador SET estado = $2, motivo_estado = $3, entrevista_ok = $4, prueba_ok = $5,
            aprobado_en = CASE WHEN $2 = 'aprobado' THEN coalesce(aprobado_en, now()) ELSE aprobado_en END,
            reverificar_antes = CASE WHEN $2 = 'aprobado' THEN (now() + interval '1 year')::date ELSE reverificar_antes END,
            antecedentes_limite = CASE WHEN $2 = 'aprobado' AND antecedentes_verificados IS NOT TRUE AND aprobado_en IS NULL
                                       THEN $6::date + $7::int ELSE antecedentes_limite END
          WHERE usuario_id = $1`,
        [prestadorId, c.estado, c.motivo, entrevistaOk, pruebaOk, hoyEnLaHabana(), PLAZO_ANTECEDENTES_DIAS],
      );
      if (c.estado === 'aprobado') {
        await cl.query(
          `UPDATE usuario SET roles = array_append(roles, 'prestador') WHERE id = $1 AND NOT ('prestador' = ANY (roles))`,
          [prestadorId],
        );
      }
      await this.auditar(
        cl,
        yo,
        'cambiar_estado_prestador',
        'prestador',
        prestadorId,
        { estado: p.estado },
        { estado: c.estado, motivo: c.motivo },
        ip,
      );
      return { estado: c.estado };
    });
  }

  /** Documentos que vencen pronto, prestadores a reverificar (aviso anual) y plazos de antecedentes (D-121). */
  async porVencer(dias: number) {
    const hoy = hoyEnLaHabana();
    const documentos = await this.pool.query(
      `SELECT d.id, d.prestador_id AS "prestadorId", d.tipo, to_char(d.vencimiento, 'YYYY-MM-DD') AS vencimiento
         FROM documento_verificacion d JOIN prestador p ON p.usuario_id = d.prestador_id
        WHERE d.estado = 'aprobado' AND d.vencimiento IS NOT NULL AND d.vencimiento <= $1::date + $2::int
          AND p.estado = 'aprobado' ORDER BY d.vencimiento`,
      [hoy, dias],
    );
    const prestadores = await this.pool.query(
      `SELECT usuario_id AS id, nombre, to_char(reverificar_antes, 'YYYY-MM-DD') AS "reverificarAntes" FROM prestador
        WHERE estado = 'aprobado' AND reverificar_antes <= $1::date + $2::int ORDER BY reverificar_antes`,
      [hoy, dias],
    );
    // Aprobados sin antecedentes verificados (D-121): el plazo vence pronto o ya venció. «enRevision» si
    // ya presentó uno y falta revisarlo (entonces sigue recibiendo ofertas aunque el plazo haya pasado).
    const antecedentes = await this.pool.query(
      `SELECT p.usuario_id AS id, p.nombre, to_char(p.antecedentes_limite, 'YYYY-MM-DD') AS limite,
              EXISTS (SELECT 1 FROM documento_verificacion d WHERE d.prestador_id = p.usuario_id
                         AND d.tipo = 'antecedentes_penales' AND d.estado = 'pendiente' AND d.borrado_en IS NULL) AS "enRevision"
         FROM prestador p
        WHERE p.estado = 'aprobado' AND p.antecedentes_verificados IS NOT TRUE
          AND (p.antecedentes_limite IS NULL OR p.antecedentes_limite <= $1::date + $2::int)
        ORDER BY p.antecedentes_limite NULLS FIRST, p.nombre`,
      [hoy, dias],
    );
    return { documentos: documentos.rows, reverificacion: prestadores.rows, antecedentes: antecedentes.rows };
  }

  private async documentos(prestadorId: string) {
    const { rows } = await this.pool.query(
      `SELECT id, tipo, estado, tipo_mime AS "tipoMime", tamano, to_char(vencimiento, 'YYYY-MM-DD') AS vencimiento,
              borrado_en IS NOT NULL AS borrado, nota
         FROM documento_verificacion WHERE prestador_id = $1 ORDER BY creado_en`,
      [prestadorId],
    );
    return rows;
  }

  private async documento(id: string, c: Pool | PoolClient = this.pool) {
    if (!z.uuid().safeParse(id).success) throw new NotFoundException({ error: 'documento_no_encontrado' });
    const { rows } = await c.query<{
      id: string;
      prestador_id: string;
      tipo: string;
      estado: string;
      archivo_ruta: string | null;
      tipo_mime: string;
    }>(`SELECT id, prestador_id, tipo, estado, archivo_ruta, tipo_mime FROM documento_verificacion WHERE id = $1`, [
      id,
    ]);
    if (!rows[0]) throw new NotFoundException({ error: 'documento_no_encontrado' });
    return rows[0];
  }

  private async exigirCandidato(usuarioId: string) {
    const { rows } = await this.pool.query('SELECT estado FROM prestador WHERE usuario_id = $1', [usuarioId]);
    if (!rows[0]) throw new NotFoundException({ error: 'sin_solicitud_de_prestador' });
    return rows[0].estado as string;
  }

  private async auditar(
    c: Pool | PoolClient,
    yo: Identidad,
    accion: string,
    entidad: string,
    id: string,
    antes: unknown,
    despues: unknown,
    ip?: string,
  ) {
    await c.query(
      `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_anterior, valor_nuevo, ip)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)`,
      [
        yo.usuarioId,
        yo.roles.join(','),
        accion,
        entidad,
        id,
        JSON.stringify(antes),
        JSON.stringify(despues),
        ip ?? null,
      ],
    );
  }

  private async enTransaccion<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (error) {
      await c.query('ROLLBACK');
      throw error;
    } finally {
      c.release();
    }
  }
}
