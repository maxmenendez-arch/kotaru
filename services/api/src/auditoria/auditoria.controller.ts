import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { validar } from '../comun/validar';
import { Roles } from '../identidad/acceso';
import { filtroAuditoria, rangoValido } from './auditoria';
import { AuditoriaServicio } from './auditoria.servicio';

/** Registro de auditoría: solo lectura y solo administración con doble factor (la guardia lo exige). */
@ApiTags('auditoria')
@ApiBearerAuth()
@Controller('auditoria')
export class AuditoriaController {
  constructor(private readonly auditoria: AuditoriaServicio) {}

  /** Página de entradas, de la más reciente a la más antigua; `siguiente` es el cursor `antesDe` de la página que sigue. */
  @Get()
  @Roles('administrador')
  listar(@Query() consulta: unknown) {
    const f = validar(filtroAuditoria, consulta);
    if (!rangoValido(f)) throw new BadRequestException({ error: 'rango_invalido' });
    return this.auditoria.listar(f);
  }

  /** Entidades y acciones presentes, para los filtros. */
  @Get('opciones')
  @Roles('administrador')
  opciones() {
    return this.auditoria.opciones();
  }
}
