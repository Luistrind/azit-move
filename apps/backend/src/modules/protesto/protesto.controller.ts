import { Body, Controller, Get, HttpCode, Param, Post, Res, UseGuards } from '@nestjs/common';
import { AreaSistema, RoleUsuario } from '@prisma/client';
import { z } from 'zod';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, UsuarioAutenticado } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { DevOnlyGuard } from '../../common/guards/dev-only.guard';
import { Area, AREAS_CONTRATO } from '../../common/decorators/area.decorator';
import { ProtestoService } from './protesto.service';

type Resposta = { header: (k: string, v: string) => Resposta; send: (b: Buffer) => void };
const dataISO = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data no formato AAAA-MM-DD');

const notificacaoSchema = z.object({
  nome: z.string().trim().min(1).max(200),
  conteudo: z.string().min(1), // PDF em base64 (data URL ou puro)
  dataNotificacao: dataISO,
  enviadaEm: dataISO.optional(),
  observacao: z.string().trim().max(500).optional(),
});
const prepararSchema = z.object({ notificacaoId: z.string().min(1) });
const envioSchema = z.object({ enviadaEm: dataISO });
const situacaoSchema = z.object({
  situacao: z.enum(['ENVIADO', 'PROTESTADO', 'PAGO_CARTORIO', 'CANCELADO']),
  data: dataISO,
  protocolo: z.string().trim().max(100).optional(),
  observacao: z.string().trim().max(500).optional(),
});

// Notificação extrajudicial e protesto na CENPROT (doc 02 §35).
@Area(AreaSistema.CARTEIRA_COBRANCA, ...AREAS_CONTRATO)
@Controller()
export class ProtestoController {
  constructor(private readonly protesto: ProtestoService) {}

  @Get('protestos/para-protestar')
  paraProtestar() {
    return this.protesto.paraProtestar();
  }

  @Get('protestos')
  listar() {
    return this.protesto.listar();
  }

  @Get('protestos/:id')
  obter(@Param('id') id: string) {
    return this.protesto.obter(id);
  }

  @Get('contratos/:id/protesto')
  doContrato(@Param('id') id: string) {
    return this.protesto.doContrato(id);
  }

  @Roles(RoleUsuario.ADMIN, RoleUsuario.OPERADOR, RoleUsuario.DIRETOR)
  @Post('contratos/:id/notificacoes-extrajudiciais')
  @HttpCode(201)
  registrarNotificacao(@Param('id') id: string, @Body(new ZodValidationPipe(notificacaoSchema)) dto: z.infer<typeof notificacaoSchema>, @CurrentUser() user: UsuarioAutenticado) {
    return this.protesto.registrarNotificacao(id, dto, user.id);
  }

  // Gerada pelo sistema (§35.1, F2): PDF com o débito do dia → assinatura da Azit na ZapSign.
  @Roles(RoleUsuario.ADMIN, RoleUsuario.OPERADOR, RoleUsuario.DIRETOR)
  @Post('contratos/:id/notificacoes-extrajudiciais/gerar')
  @HttpCode(201)
  gerarNotificacao(@Param('id') id: string, @CurrentUser() user: UsuarioAutenticado) {
    return this.protesto.gerarNotificacao(id, user.id);
  }

  @Roles(RoleUsuario.ADMIN, RoleUsuario.OPERADOR, RoleUsuario.DIRETOR)
  @Post('notificacoes-extrajudiciais/:id/cancelar')
  @HttpCode(200)
  cancelarNotificacao(@Param('id') id: string, @CurrentUser() user: UsuarioAutenticado) {
    return this.protesto.cancelarNotificacao(id, user.id);
  }

  @Roles(RoleUsuario.ADMIN, RoleUsuario.OPERADOR, RoleUsuario.DIRETOR)
  @Post('notificacoes-extrajudiciais/:id/envio')
  @HttpCode(200)
  registrarEnvio(@Param('id') id: string, @Body(new ZodValidationPipe(envioSchema)) dto: z.infer<typeof envioSchema>, @CurrentUser() user: UsuarioAutenticado) {
    return this.protesto.registrarEnvio(id, dto, user.id);
  }

  @Get('notificacoes-extrajudiciais/:id/pdf')
  async notificacaoPdf(@Param('id') id: string, @Res() res: Resposta) {
    const { nome, buffer } = await this.protesto.arquivoNotificacao(id);
    res.header('Content-Type', 'application/pdf').header('Content-Disposition', `inline; filename="${encodeURIComponent(nome)}"`).send(buffer);
  }

  @Roles(RoleUsuario.ADMIN, RoleUsuario.OPERADOR, RoleUsuario.DIRETOR)
  @Post('contratos/:id/protestos')
  @HttpCode(201)
  preparar(@Param('id') id: string, @Body(new ZodValidationPipe(prepararSchema)) dto: z.infer<typeof prepararSchema>, @CurrentUser() user: UsuarioAutenticado) {
    return this.protesto.preparar(id, dto, user.id);
  }

  @Roles(RoleUsuario.ADMIN, RoleUsuario.OPERADOR, RoleUsuario.DIRETOR)
  @Post('protestos/:id/anexo')
  @HttpCode(200)
  montarAnexo(@Param('id') id: string, @CurrentUser() user: UsuarioAutenticado) {
    return this.protesto.montarAnexo(id, user.id);
  }

  @Roles(RoleUsuario.ADMIN, RoleUsuario.OPERADOR, RoleUsuario.DIRETOR)
  @Post('protestos/:id/situacao')
  @HttpCode(200)
  atualizarSituacao(@Param('id') id: string, @Body(new ZodValidationPipe(situacaoSchema)) dto: z.infer<typeof situacaoSchema>, @CurrentUser() user: UsuarioAutenticado) {
    return this.protesto.atualizarSituacao(id, dto, user.id);
  }

  @Get('protestos/:id/demonstrativo')
  async demonstrativo(@Param('id') id: string, @Res() res: Resposta) {
    const { nome, buffer } = await this.protesto.arquivo(id, 'demonstrativo');
    res.header('Content-Type', 'application/pdf').header('Content-Disposition', `inline; filename="${nome}"`).send(buffer);
  }

  @Get('protestos/:id/anexo')
  async anexo(@Param('id') id: string, @Res() res: Resposta) {
    const { nome, buffer } = await this.protesto.arquivo(id, 'anexo');
    res.header('Content-Type', 'application/pdf').header('Content-Disposition', `inline; filename="${nome}"`).send(buffer);
  }

  // Homologação sem ZapSign: simula a assinatura do demonstrativo (404 em produção).
  @UseGuards(DevOnlyGuard)
  @Roles(RoleUsuario.ADMIN, RoleUsuario.OPERADOR, RoleUsuario.DIRETOR)
  @Post('dev/protestos/:id/simular-assinatura')
  @HttpCode(200)
  simularAssinatura(@Param('id') id: string) {
    return this.protesto.simularAssinatura(id);
  }

  // Homologação sem ZapSign: simula a assinatura da notificação gerada (404 em produção).
  @UseGuards(DevOnlyGuard)
  @Roles(RoleUsuario.ADMIN, RoleUsuario.OPERADOR, RoleUsuario.DIRETOR)
  @Post('dev/notificacoes-extrajudiciais/:id/simular-assinatura')
  @HttpCode(200)
  simularAssinaturaNotificacao(@Param('id') id: string) {
    return this.protesto.simularAssinaturaNotificacao(id);
  }
}
