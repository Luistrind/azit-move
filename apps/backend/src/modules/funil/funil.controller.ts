import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, StreamableFile, UseGuards } from '@nestjs/common';
import { AreaSistema, RoleUsuario } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import { DevOnlyGuard } from '../../common/guards/dev-only.guard';
import { CurrentUser, UsuarioAutenticado } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { LeadService } from './lead.service';
import { SimulacaoService } from './simulacao.service';
import { PropostaService } from './proposta.service';
import { FormalizacaoService } from './formalizacao.service';
import { EntradaPagaForaService } from './entrada-paga-fora.service';
import { ConfirmacaoVeiculoService } from './confirmacao-veiculo.service';
import { z } from 'zod';
import { MAX_PARCELAS_CARTAO_ENTRADA } from '@azit/utils';
import { criarLeadSchema, CriarLeadDto } from './dto/lead.dto';
import {
  criarSimulacaoSchema,
  CriarSimulacaoDto,
  simularOpcaoSchema,
  SimularOpcaoDto,
  selecionarOfertaSchema,
  SelecionarOfertaDto,
} from './dto/simulacao.dto';
import {
  criarPropostaSchema,
  CriarPropostaDto,
  patchStatusPropostaSchema,
  PatchStatusPropostaDto,
  adicionarVinculoSchema,
  AdicionarVinculoDto,
  anexarDocumentoSchema,
  AnexarDocumentoDto,
  registrarParecerSchema,
  RegistrarParecerDto,
  escolherProtecaoSchema,
  EscolherProtecaoDto,
  enviarAnaliseSchema,
  EnviarAnaliseDto,
  adicionarProdutoSchema,
  AdicionarProdutoDto,
  confirmarVeiculoSchema,
  ConfirmarVeiculoDto,
} from './dto/proposta.dto';
import { Area, AREAS_CONTRATO } from '../../common/decorators/area.decorator';

// Bloco 7 — Funil de originação nativa (Lead → Simulação → Proposta → ...).
// Operação interna (ADMIN/OPERADOR). O dado nasce na tela, não via API externa.
@Area(AreaSistema.COMERCIAL)
@Controller()
export class FunilController {
  constructor(
    private readonly lead: LeadService,
    private readonly entradaFora: EntradaPagaForaService,
    private readonly simulacao: SimulacaoService,
    private readonly proposta: PropostaService,
    private readonly formalizacao: FormalizacaoService,
    private readonly confirmacaoVeiculo: ConfirmacaoVeiculoService,
  ) {}

  // --- 7.2 Lead ---
  @Get('leads')
  listarLeads() {
    return this.lead.listar();
  }

  @Post('leads')
  @HttpCode(201)
  criarLead(@Body(new ZodValidationPipe(criarLeadSchema)) dto: CriarLeadDto) {
    return this.lead.criar(dto);
  }

  // CPF do lead registrado sem ele (Conversas, doc 02 §34.5) — exigido para simular.
  @Patch('leads/:id/cpf')
  informarCpfLead(@Param('id') id: string, @Body() body: { cpf: string }) {
    return this.lead.informarCpf(id, body?.cpf);
  }

  // --- 7.3 Simulação / ofertas ---
  @Get('simulacoes')
  listarSimulacoes() {
    return this.simulacao.listar();
  }

  @Post('simulacoes')
  @HttpCode(201)
  simular(@Body(new ZodValidationPipe(criarSimulacaoSchema)) dto: CriarSimulacaoDto) {
    return this.simulacao.criar(dto);
  }

  @Post('simulacoes/:id/selecionar')
  @HttpCode(200)
  selecionar(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(selecionarOfertaSchema)) dto: SelecionarOfertaDto,
  ) {
    return this.simulacao.selecionarOferta(id, dto.ofertaId);
  }

  // Tela 3 — "Simular outras opções": cenário personalizado (bloqueios no service).
  @Post('simulacoes/:id/opcoes')
  @HttpCode(200)
  simularOpcao(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(simularOpcaoSchema)) dto: SimularOpcaoDto,
  ) {
    return this.simulacao.simularOpcao(id, dto);
  }

  @Get('simulacoes/:id')
  detalheSimulacao(@Param('id') id: string) {
    return this.simulacao.detalhe(id);
  }

  // Marca a condição como apresentada ao cliente (estado do Doc 2 §4-A.2).
  @Post('simulacoes/:id/apresentar')
  @HttpCode(200)
  apresentarSimulacao(@Param('id') id: string) {
    return this.simulacao.apresentar(id);
  }

  @Post('simulacoes/:id/cancelar')
  @HttpCode(200)
  cancelarSimulacao(@Param('id') id: string) {
    return this.simulacao.cancelar(id);
  }

  // --- 7.5/7.6/7.7 Proposta + papéis ---
  @Get('propostas')
  listarPropostas() {
    return this.proposta.listar();
  }

  // --- Lista de espera (doc 02 §31): aprovadas por referência FIPE, sem carro ---
  @Get('propostas/lista-espera')
  listaEspera() {
    return this.proposta.listaEspera();
  }

  // Confirmação do veículo antes da formalização — fluxo único (doc 02 §31.7):
  // mesmo carro e preço confirma direto; outro carro vai para a Central.
  @Roles(RoleUsuario.ADMIN, RoleUsuario.OPERADOR)
  @Post('propostas/:id/confirmar-veiculo')
  @HttpCode(200)
  confirmarVeiculo(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(confirmarVeiculoSchema)) dto: ConfirmarVeiculoDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.confirmacaoVeiculo.confirmar(id, dto, user.id);
  }

  // Retira o pedido da Central antes da decisão (o carro escolhido é solto).
  @Roles(RoleUsuario.ADMIN, RoleUsuario.OPERADOR)
  @Post('propostas/:id/cancelar-pedido-veiculo')
  @HttpCode(200)
  cancelarPedidoVeiculo(@Param('id') id: string, @CurrentUser() user: UsuarioAutenticado) {
    return this.confirmacaoVeiculo.cancelarPedido(id, user.id);
  }

  @Get('propostas/:id')
  detalheProposta(@Param('id') id: string) {
    return this.proposta.detalhe(id);
  }

  @Post('propostas')
  @HttpCode(201)
  criarProposta(@Body(new ZodValidationPipe(criarPropostaSchema)) dto: CriarPropostaDto) {
    return this.proposta.criar(dto);
  }

  @Patch('propostas/:id/status')
  patchStatus(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(patchStatusPropostaSchema)) dto: PatchStatusPropostaDto,
  ) {
    return this.proposta.patchStatus(id, dto.status);
  }

  @Post('propostas/:id/vinculos')
  @HttpCode(201)
  adicionarVinculo(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adicionarVinculoSchema)) dto: AdicionarVinculoDto,
  ) {
    return this.proposta.adicionarVinculo(id, dto);
  }

  // --- Carrinho de produtos da proposta ---
  @Post('propostas/:id/produtos')
  @HttpCode(201)
  adicionarProduto(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adicionarProdutoSchema)) dto: AdicionarProdutoDto,
  ) {
    return this.proposta.adicionarProduto(id, dto.produtoId, dto.valor);
  }

  @Delete('propostas/:id/produtos/:itemId')
  removerProduto(@Param('id') id: string, @Param('itemId') itemId: string) {
    return this.proposta.removerProduto(id, itemId);
  }

  // --- 7.8 Análise documental ---
  @Post('propostas/:id/documentos')
  @HttpCode(201)
  anexarDocumento(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(anexarDocumentoSchema)) dto: AnexarDocumentoDto,
  ) {
    return this.proposta.anexarDocumento(id, dto);
  }

  // Remove documento anexado por engano (fase de anexo — pedido 14/09).
  @Area(AreaSistema.COMERCIAL, AreaSistema.ANALISE_CADASTRO)
  @Delete('propostas/:id/documentos/:docId')
  removerDocumento(
    @Param('id') id: string,
    @Param('docId') docId: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.proposta.removerDocumento(id, docId, user.id);
  }

  // Download do arquivo anexado.
  @Area(AreaSistema.COMERCIAL, AreaSistema.ANALISE_CADASTRO, AreaSistema.PESSOAS)
  @Get('propostas/documentos/:docId/download')
  async baixarDocumento(@Param('docId') docId: string): Promise<StreamableFile> {
    const { nome, buffer } = await this.proposta.arquivoDocumento(docId);
    return new StreamableFile(buffer, { disposition: `attachment; filename="${encodeURIComponent(nome)}"` });
  }

  @Roles(RoleUsuario.ADMIN, RoleUsuario.APROVADOR, RoleUsuario.DIRETOR)
  @Post('propostas/:id/parecer')
  @HttpCode(201)
  registrarParecer(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(registrarParecerSchema)) dto: RegistrarParecerDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.proposta.registrarParecer(id, dto, user.id);
  }

  // Condição fora do parâmetro: solicita aprovação de alçada (decisão 03/08).
  @Post('propostas/:id/solicitar-aprovacao-fora-parametro')
  @HttpCode(201)
  solicitarAprovacaoForaParametro(@Param('id') id: string, @CurrentUser() user: UsuarioAutenticado) {
    return this.proposta.solicitarAprovacaoForaParametro(id, user.id);
  }

  // --- Jornada do atendimento (doc 02 §20) ---
  // Passo 8 — upsell da proteção: opções com adicional por período + cobertura.
  @Get('propostas/:id/protecao-opcoes')
  protecaoOpcoes(@Param('id') id: string) {
    return this.proposta.protecaoOpcoes(id);
  }

  @Post('propostas/:id/protecao')
  @HttpCode(200)
  escolherProtecao(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(escolherProtecaoSchema)) dto: EscolherProtecaoDto,
  ) {
    return this.proposta.escolherProtecao(id, dto.plano);
  }

  // Passo 10 — envio para análise (renda declarada + parecer opcional).
  @Post('propostas/:id/enviar-analise')
  @HttpCode(200)
  enviarParaAnalise(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(enviarAnaliseSchema)) dto: EnviarAnaliseDto,
  ) {
    return this.proposta.enviarParaAnalise(id, dto);
  }

  // --- 7.10 Formalização ---
  @Post('propostas/:id/formalizar')
  @HttpCode(201)
  formalizar(
    @Param('id') id: string,
    @Body() body?: { dataPrimeiraParcela?: string; dataPrevistaAtivacao?: string },
  ) {
    return this.formalizacao.formalizar(id, {
      dataPrimeiraParcela: body?.dataPrimeiraParcela ? new Date(body.dataPrimeiraParcela) : undefined,
      dataPrevistaAtivacao: body?.dataPrevistaAtivacao ? new Date(body.dataPrevistaAtivacao) : undefined,
    });
  }

  // --- Assinatura (titular + Azit) e status do contrato ---
  @Area(AreaSistema.COMERCIAL, ...AREAS_CONTRATO)
  @Get('contratos/:id/status-formalizacao')
  statusContrato(@Param('id') id: string) {
    return this.formalizacao.statusContrato(id);
  }

  // Status do pacote de contratos da proposta (veículo + apartados).
  @Get('propostas/:id/status-pacote')
  statusPacote(@Param('id') id: string) {
    return this.formalizacao.statusPacote(id);
  }

  // Rota do mock de assinatura removida em 18/08 (doc 02 §21): a assinatura é
  // exclusivamente digital via ZapSign — a do contrato âncora vale para o pacote
  // até o envelope da F2.

  // --- 7.11 Ativação (cobrança da entrada; exige assinaturas) ---
  @Post('contratos/:id/ativar')
  @HttpCode(200)
  ativar(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(z.object({
      forma: z.enum(['PIX', 'CARTAO', 'DIVIDIDA']).optional(),
      parcelas: z.number().int().min(1).max(MAX_PARCELAS_CARTAO_ENTRADA).optional(),
      // Entrada dividida (doc 02 §4-A.3, 16/12): centavos de face no cartão.
      valorCartao: z.number().int().positive().optional(),
    }).optional()))
    dto?: { forma?: 'PIX' | 'CARTAO' | 'DIVIDIDA'; parcelas?: number; valorCartao?: number },
  ) {
    return this.formalizacao.ativar(id, dto ?? {});
  }

  // Entrada dividida (doc 02 §4-A.3, 16/12): gera de novo o Pix do restante depois
  // do cartão aprovado (Pix vencido, ou o Asaas falhou na hora da aprovação).
  @Post('contratos/:id/entrada/pix-restante')
  @HttpCode(200)
  gerarPixRestanteEntrada(@Param('id') id: string) {
    return this.formalizacao.gerarPixRestanteEntrada(id);
  }

  // --- Entrada paga FORA da cobrança do sistema (doc 02 §4-A.3, Luís 10/12) ---
  // As compras pagas no Asaas com o CPF do titular que podem ser a entrada.
  @Get('contratos/:id/entrada-paga-fora')
  entradaPagaForaCandidatas(@Param('id') id: string) {
    return this.entradaFora.candidatas(id);
  }

  // Registra a compra escolhida como entrada → dia zero (mesmo efeito do pagamento).
  @Post('contratos/:id/entrada-paga-fora')
  @HttpCode(200)
  registrarEntradaPagaFora(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(z.object({ compra: z.string().min(1) }))) dto: { compra: string },
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.entradaFora.registrar(id, dto.compra, user.id);
  }

  // Recebimentos do cartão (cada parcela até o crédito cair) — tela do contrato.
  @Area(...AREAS_CONTRATO)
  @Get('contratos/:id/recebimentos-cartao')
  recebimentosCartao(@Param('id') id: string) {
    return this.entradaFora.recebimentos(id);
  }

  // "Conferir no Asaas": relê as parcelas ainda não creditadas (aviso perdido).
  @Area(...AREAS_CONTRATO)
  @Post('contratos/:id/recebimentos-cartao/conferir')
  @HttpCode(200)
  conferirRecebimentosCartao(@Param('id') id: string) {
    return this.entradaFora.conferir(id);
  }

  // Dev: simula o pagamento da entrada (webhook) → ativa o contrato.
  @Roles(RoleUsuario.ADMIN, RoleUsuario.OPERADOR)
  @UseGuards(DevOnlyGuard)
  @Post('dev/simular-pagamento-ativacao/:id')
  @HttpCode(200)
  simularPagamentoAtivacao(@Param('id') id: string) {
    return this.formalizacao.simularPagamentoAtivacao(id);
  }
}
