import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QUEUE_NAMES } from '../queues/queues.module';
import {
  centavosParaReaisString,
  dataCalendarioUTC,
  dataHojeBrasil,
  dataPorExtenso,
  formatarDiaBR,
  formatCurrency,
  numeroPorExtenso,
  renderTemplate,
  valorPorExtenso,
  DIA_MS,
  DIAS_POR_PERIODO,
} from '@azit/utils';
import { PrismaService } from '../../database/prisma.service';
import { ContratoService } from '../contrato/contrato.service';
import { AprovacaoService } from '../aprovacao/aprovacao.service';
import { AssinaturaService } from '../assinatura/assinatura.service';
import { AsaasService } from '../asaas/asaas.service';
import { CatalogoFonteService } from '../catalogo/catalogo-fonte.service';
import { IntencaoPagamentoService } from '../faturamento/intencao-pagamento.service';
import { ACAO_ENTRADA_A_MENOR, entradaPagaAMenor, registrarEntradaAMenor, type RecebidoNoGateway } from '../cobranca/entrada-recebida';
import { NovacaoDecomposicaoService } from './novacao-decomposicao.service';
import { SimularNovacaoBody } from './dto/novacao.dto';
import { parcelaParaApi } from '../contrato/contrato.mapper';
import type { EventoTrilha } from './renegociacao.service';
import { INSTRUMENTO_NOVACAO_TEMPLATE } from './templates/instrumento-novacao.template';
import { CONTRATO_VEICULO_TEMPLATE } from '../funil/templates/contrato-veiculo.template';
import { qualificarParte } from '../funil/formalizacao.service';

// Data "YYYY-MM-DD" → meia-noite de Brasília (mesma convenção da migração do legado).
const dataDe = (iso: string) => new Date(`${iso}T03:00:00.000Z`);
// Avança n períodos a partir da base. Mensal anda por mês do calendário com o
// dia preservado e clamp no fim do mês (30 → 28/29 em fevereiro), igual ao
// cronograma; semanal/quinzenal por dias corridos. (doc 02 §7.7b, 15/10)
function avancarPeriodos(base: Date, frequencia: 'semanal' | 'quinzenal' | 'mensal', n: number): Date {
  if (frequencia !== 'mensal') return new Date(base.getTime() + n * DIAS_POR_PERIODO[frequencia] * DIA_MS);
  const ano = base.getUTCFullYear();
  const mes = base.getUTCMonth() + n;
  const dia = base.getUTCDate();
  const ultimo = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  return new Date(Date.UTC(ano, mes, Math.min(dia, ultimo), base.getUTCHours(), base.getUTCMinutes()));
}
const reais = (c: number) => centavosParaReaisString(c);
// Instrumento em pt-BR ('8.991,52') — o cliente lê e assina este texto (09/10).
const reaisBR = (c: number) => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cent = (d: Prisma.Decimal | null): number =>
  d !== null ? Math.round(Number(d.toString()) * 100) : 0;

// Fotografia congelada na proposta (fonte da efetivação — RAP034 por analogia).
type SnapshotNovacao = {
  dataBase: string;
  dto: SimularNovacaoBody & { observacao?: string; contratoUnico?: boolean };
  simulacao: Awaited<ReturnType<NovacaoDecomposicaoService['simular']>>;
  documento?: string;
};

// ============================================================
// NOVAÇÃO CONTA-CÊNTRICA — F2 (doc adaptações 13/09, A2/A6/A7 passo 6).
//
// Fluxo: solicitar (RASCUNHO, snapshot congela decomposição+simulação) →
// motor de aprovação §7.9-A (CONAC = trilha do tipo 'novacao', 2 aprovações) →
// aoAprovar: cria os DOIS contratos em AGUARDANDO_ASSINATURA (sem cronograma)
// + instrumento único na ZapSign → aoAssinarContrato (registry pós-assinatura):
// recebimento inicial via Asaas quando houver (prazo de ativação do produto) →
// ativar: extingue as obrigações de origem (parcelas/faturas NOVADAS, acordos
// NOVADOS, contratos ENCERRADOS por NOVACAO) e gera os dois cronogramas na
// ordem A6 (Termo primeiro; fatura de transição com antecipação do veículo).
//
// ATOMICIDADE (A7 passo 6): a extinção das origens roda numa transação única;
// a geração dos cronogramas reusa ativarComCronograma (idempotente) e o job
// tem retry — uma falha no meio NUNCA fica muda (alerta FALHA) e o reprocesso
// completa exatamente o que faltou. A extinção vem ANTES dos cronogramas para
// as faturas novas não consolidarem nas faturas antigas da conta.
// ============================================================
@Injectable()
export class NovacaoService implements OnModuleInit {
  private readonly logger = new Logger(NovacaoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly contrato: ContratoService,
    private readonly aprovacao: AprovacaoService,
    private readonly assinatura: AssinaturaService,
    private readonly asaas: AsaasService,
    private readonly catalogoFonte: CatalogoFonteService,
    private readonly decomposicao: NovacaoDecomposicaoService,
    @InjectQueue(QUEUE_NAMES.EFETIVAR_ACORDO) private readonly filaAcordo: Queue,
    private readonly intencoes: IntencaoPagamentoService,
  ) {}

  onModuleInit() {
    this.aprovacao.registrarEfetivador('novacao', {
      aprovada: async (a) => this.aoAprovar(a.referenciaId),
      reprovada: async (a) => {
        await this.cancelar(a.referenciaId, 'Reprovada na aprovação');
      },
    });
    // Instrumento assinado por todos → recebimento inicial ou ativação direta.
    this.assinatura.registrarPosAssinatura((contratoId) => this.aoAssinarContrato(contratoId));
    // Bloco B (15/09): cancelamento/expiração de contrato de novação não
    // assinado desmonta a OPERAÇÃO inteira (par de contratos + ativo da troca).
    this.contrato.registrarCancelamentoDedicado(async (contratoId, motivo) => {
      const nv = await this.prisma.db.novacao.findFirst({
        where: {
          OR: [{ contratoVeiculoId: contratoId }, { contratoTermoId: contratoId }],
          status: 'AGUARDANDO_ASSINATURA',
        },
        select: { id: true },
      });
      if (!nv) return false;
      await this.cancelar(nv.id, motivo);
      return true;
    });
  }

  // ---------------------------------------------------------------
  // 1. Proposta: congela decomposição + simulação e abre a aprovação.
  async solicitar(
    contaId: string,
    dto: SimularNovacaoBody & { observacao?: string; contratoUnico?: boolean },
    operadorId: string,
  ) {
    // Chave de virada: a CONTRATAÇÃO exige o produto ATIVO no Catálogo
    // (a simulação roda em Rascunho — Regra 12; contratar não).
    const params = await this.catalogoFonte.novacao();
    if (!params.ativo) {
      throw new UnprocessableEntityException({
        erro: 'produto_inativo',
        mensagem: 'O produto Novação ainda está em Rascunho no Catálogo — ative-o para contratar',
      });
    }

    const emAberto = await this.prisma.db.novacao.count({
      where: {
        contaId,
        status: { in: ['RASCUNHO', 'AGUARDANDO_ASSINATURA', 'AGUARDANDO_RECEBIMENTO'] },
        deletedAt: null,
      },
    });
    if (emAberto > 0) {
      throw new UnprocessableEntityException({
        erro: 'novacao_em_aberto',
        mensagem: 'Esta conta já tem uma novação em andamento — conclua ou cancele antes de propor outra',
      });
    }

    // Números do SERVIDOR (fonte de verdade) — valida saldo do veículo > 0.
    const sim = await this.decomposicao.simular(contaId, dto);

    // Decisão Luís 03/11: novação É encerrar o contrato antigo e vender de novo no
    // contrato padrão, com valor global = soma das parcelas simuladas. Sempre
    // contrato único — o modo "veículo + Termo" (instrumento provisório de 14/09)
    // não é mais gerado; o código fica só para ler novações antigas.
    const snapshot: SnapshotNovacao = {
      dataBase: sim.dataBase,
      dto: { ...dto, contratoUnico: true },
      simulacao: sim,
    };
    const novacao = await this.prisma.db.novacao.create({
      data: {
        contaId,
        operadorId,
        saldoVeiculo: reais(sim.decomposicao.parteVeiculo.total),
        saldoDemais: reais(sim.decomposicao.demaisProdutos.total),
        // F4: a parcela registrada é a COMPOSTA (financeira + CR + proteção) —
        // o valor real que o cliente assina e paga (A4.4).
        valorParcela: reais(sim.valorParcelaTotal ?? sim.valorParcela),
        recebimentoInicial: reais(dto.recebimentoInicial ?? 0),
        observacao: dto.observacao,
        snapshotJson: snapshot as unknown as Prisma.InputJsonValue,
      },
    });

    const excecoes = sim.excecoes.length ? ` · ⚠ EXCEÇÕES: ${sim.excecoes.join('; ')}` : '';
    await this.aprovacao.criar({
      tipoOperacao: 'novacao',
      referenciaTipo: 'novacao',
      referenciaId: novacao.id,
      titularId: sim.titularId,
      valorCentavos: sim.decomposicao.totalGeral,
      resumo: `Novação da conta — ${formatCurrency(sim.decomposicao.totalGeral)} reorganizados em 2 contratos · parcela única ${formatCurrency(sim.valorParcelaTotal ?? sim.valorParcela)} (${sim.frequencia}) · Termo ${sim.contrato2.totalParcelas}p + veículo ${sim.contrato1.totalParcelas}p${excecoes}`,
      payload: { excecoes: sim.excecoes },
      solicitanteId: operadorId,
    });

    return { id: novacao.id, status: 'aguardando_aprovacao', valorParcela: sim.valorParcelaTotal ?? sim.valorParcela };
  }

  // ---------------------------------------------------------------
  // 2. Aprovada: cria os DOIS contratos (sem cronograma) + instrumento único.
  private async aoAprovar(novacaoId: string): Promise<string> {
    const novacao = await this.prisma.db.novacao.findFirst({
      where: { id: novacaoId, status: 'RASCUNHO' },
      include: { conta: { select: { id: true, titularId: true } } },
    });
    if (!novacao) return 'Novação não está aguardando aprovação.';
    const snap = novacao.snapshotJson as unknown as SnapshotNovacao;
    const sim = snap.simulacao;

    // Contrato de origem do veículo: dono do ativo e do credor do Contrato 1.
    const origemVeiculo = await this.prisma.db.contratoCredito.findFirst({
      where: { contaId: novacao.contaId, status: { not: 'ENCERRADO' }, ativoId: { not: null } },
      orderBy: { createdAt: 'asc' },
      include: {
        ativo: { select: { descricao: true } },
        itensContratados: { where: { natureza: 'PARCELADO' }, take: 1, select: { credor: true } },
      },
    });
    if (!origemVeiculo?.ativoId) {
      throw new UnprocessableEntityException({
        erro: 'sem_contrato_veiculo',
        mensagem: 'A conta não tem contrato de veículo vigente para novar',
      });
    }

    const periodicidade = (
      { semanal: 'SEMANAL', quinzenal: 'QUINZENAL', mensal: 'MENSAL' } as const
    )[sim.frequencia];
    const passo = DIAS_POR_PERIODO[sim.frequencia];
    const credorVeiculo = (origemVeiculo.itensContratados[0]?.credor ?? 'AZIT').toLowerCase() as
      | 'azit' | 'investidor' | 'terceiro';
    const hoje = new Date();
    // O contrato carrega o TOTAL DO PLANO do motor (PMT × n, encargos
    // embutidos) — nunca o saldo a valor presente: o cronograma distribui
    // valores NOMINAIS e a última parcela ficava negativa (mesmo bug do
    // acordo em 31/08, pego no E2E da F2 em 14/09).
    // F4 (15/09): parcela COMPOSTA (financeira + CR + proteção). Snapshots
    // anteriores à F4 não têm os campos novos — caem no comportamento antigo.
    const cr = sim.comissaoPorPeriodo ?? 0;
    const parcelaTotal = sim.valorParcelaTotal ?? sim.valorParcela;
    const somaFase2 =
      sim.contrato2.totalComposto ??
      sim.contrato2.parcelasCheias * sim.valorParcela + sim.contrato2.valorUltima;
    const somaFase1 =
      sim.contrato1.totalComposto ??
      sim.contrato1.parcelasCheias * sim.valorParcela + sim.contrato1.valorUltima;
    const paramsNovacao = await this.catalogoFonte.novacao();
    // Discriminação por componente CONGELADA na ref dos contratos novos (A4.2):
    // protS (semanal exata) alimenta o cronograma (principal × proteção na
    // fatura) e crP a quitação antecipada; dcr = taxa de desconto da CR na
    // antecipação, herdada dos parâmetros vigentes da venda.
    const vendaVigente = await this.prisma.db.versaoParametrosSimulacao.findFirst({
      orderBy: { vigenteDesde: 'desc' },
      select: { taxaDescontoAntecipacaoCR: true },
    });
    const dcr = vendaVigente ? Number(vendaVigente.taxaDescontoAntecipacaoCR.toString()) : 0.2;
    const protS = sim.protecaoSemanalExata ?? 0;
    const refNovacao = (crPeriodo: number) =>
      JSON.stringify({ nv: 1, protS, crP: crPeriodo, dcr, taxaM: paramsNovacao.taxaMensal });

    // Contrato 2 — Termo (pago PRIMEIRO; sem ativo, credor Azit). Datas são
    // estimativas: a ativação atômica recalcula antes de gerar os cronogramas.
    // CONTRATO ÚNICO (adaptação Luís 13/10, doc 02 §7.7b): enquanto o
    // instrumento de novação não é validado pelo jurídico, a operação sai como
    // UM contrato de Compra Parcelada do veículo (o da troca, se houver), com o
    // valor global = todas as pendências (veículo + demais + troca + acréscimo,
    // pela MESMA precificação) e a parcela única do motor do 1º ao último
    // período — sem Termo, sem fatura de transição. O instrumento é o modelo
    // padrão do contrato de veículo, como um contrato começando hoje.
    const unico = !!snap.dto.contratoUnico;
    // 1ª parcela escolhida na simulação (15/10); snapshots antigos caem em hoje+passo.
    const primeiraEscolhida = sim.dataPrimeiraParcela ? dataDe(sim.dataPrimeiraParcela) : new Date(hoje.getTime() + passo * DIA_MS);
    const c2 = unico ? null : await this.contrato.criar(
      {
        contaId: novacao.contaId,
        dataAssinatura: hoje,
        dataPrimeiraParcela: primeiraEscolhida,
        valorTotal: somaFase2,
        valorEntrada: 0,
        numeroParcelas: Math.max(1, sim.contrato2.totalParcelas),
        valorParcelaInicial: parcelaTotal,
        periodicidade: sim.frequencia,
        modalidade: 'compra_parcelada',
        descricaoFinanciamento: 'Termo de Regularização de Débitos (novação)',
        credor: 'azit',
        // Taxa de origem do contrato novo (quitação/decomposições futuras).
        taxaDescontoQuitacao: paramsNovacao.taxaMensal,
      },
      'AGUARDANDO_ASSINATURA',
      false,
    );
    // Fase do Termo: proteção nas faturas desde a 1ª (A3); a CR do período é
    // amortização extra do próprio Termo (A4.3) — por isso crP = 0 na ref.
    if (c2) {
      await this.prisma.db.contratoCredito.update({
        where: { id: c2.id },
        data: { catalogoVersaoRef: refNovacao(0) },
      });
    }

    // Contrato 1 — veículo. SEM troca: MESMO ativo do contrato de origem (que
    // só encerra na ativação atômica) → verificarEstoque desligado, exceção
    // legítima da regra "1 ativo = 1 contrato": é o contrato SUBSTITUTO.
    // COM troca (F3 — A5): o ativo NOVO do estoque, com verificação normal
    // (criar marca EM_CONTRATO = reserva); o antigo volta ao estoque na
    // ativação. valorEntrada = antecipação da fatura de transição (A6.3).
    const troca = sim.troca ?? null;
    const ativoC1 = troca?.ativoEntraId ?? origemVeiculo.ativoId;
    const c1 = await this.contrato.criar(
      {
        contaId: novacao.contaId,
        ativoId: ativoC1,
        dataAssinatura: hoje,
        dataPrimeiraParcela: unico
          ? primeiraEscolhida
          : avancarPeriodos(primeiraEscolhida, sim.frequencia, Math.max(1, sim.contrato2.totalParcelas)),
        // Total do PLANO da fase do veículo + a antecipação (a "entrada",
        // cobrada na fatura de transição) — saldoDevedor nasce = somaFase1.
        // Contrato único: o total do relacionamento inteiro (todas as parcelas
        // + recebimento inicial), e a entrada é o recebimento inicial.
        valorTotal: unico ? sim.totalAPagar : somaFase1 + sim.contrato2.antecipacaoTransicao,
        valorEntrada: unico ? (snap.dto.recebimentoInicial ?? 0) : sim.contrato2.antecipacaoTransicao,
        numeroParcelas: unico
          ? Math.max(1, sim.contrato2.totalParcelas + sim.contrato1.totalParcelas)
          : Math.max(1, sim.contrato1.totalParcelas),
        valorParcelaInicial: parcelaTotal,
        periodicidade: sim.frequencia,
        // Mesmo nome que a formalização dá ao item (13/10, Luís): a fatura sai
        // "Parcela n/N · Compra Parcelada <veículo atual>" + "Proteção veicular",
        // sem citar novação — o veículo é o que ENTRA, quando há troca.
        descricaoFinanciamento: `Compra Parcelada ${troca ? troca.entraDescricao : (origemVeiculo.ativo?.descricao ?? 'veículo')}`,
        credor: credorVeiculo,
        taxaDescontoQuitacao: paramsNovacao.taxaMensal,
      },
      'AGUARDANDO_ASSINATURA',
      false,
      { verificarEstoque: !!troca },
    );
    // Veículo: proteção discriminada na fatura + CR do período na ref (A4.2) —
    // a quitação antecipada do contrato novado desconta CR × principal como na venda.
    await this.prisma.db.contratoCredito.update({
      where: { id: c1.id },
      data: { catalogoVersaoRef: refNovacao(cr) },
    });

    // Instrumento único (os dois contratos no mesmo ato) anexado ao contrato
    // do veículo — a assinatura dele destrava a operação inteira.
    const documento = unico
      ? await this.gerarContratoUnico(novacao.id, c1.id, ativoC1, sim.frequencia)
      : await this.gerarInstrumento(novacao.id, {
          numeroContratoVeiculo: c1.numero,
          numeroContratoTermo: c2!.numero,
          descricaoVeiculo: troca ? troca.entraDescricao : (origemVeiculo.ativo?.descricao ?? '—'),
          periodicidade,
        });
    await this.prisma.db.contratoCredito.update({
      where: { id: c1.id },
      data: { snapshotJson: { documento } as unknown as Prisma.InputJsonValue },
    });

    await this.prisma.db.novacao.update({
      where: { id: novacao.id },
      data: { status: 'AGUARDANDO_ASSINATURA', contratoVeiculoId: c1.id, contratoTermoId: c2?.id ?? null },
    });

    // Envio automático à ZapSign — falha NÃO derruba a aprovação (padrão RP):
    // fica a notificação FALHA e o reenvio manual pela tela do contrato.
    try {
      await this.assinatura.enviar(c1.id);
    } catch (e) {
      this.logger.error(`Novação ${novacao.id}: envio à assinatura falhou: ${(e as Error).message}`);
      await this.prisma.db.notificacao.create({
        data: {
          titulo: 'FALHA — instrumento da novação não foi à assinatura',
          corpo: `Contrato${c2 ? `s ${c1.numero}/${c2.numero}` : ` ${c1.numero}`} criado${c2 ? 's' : ''}, mas o envio à ZapSign falhou: ${(e as Error).message}. Reenvie pela tela do contrato ${c1.numero}.`,
          rota: `/contratos/${c1.id}`,
          tipo: 'COBRANCA',
          area: 'CARTEIRA_COBRANCA',
        },
      });
    }

    return c2
      ? `Novação aprovada: contratos ${c1.numero} (veículo) e ${c2.numero} (Termo) criados — instrumento enviado para assinatura.`
      : `Novação aprovada em CONTRATO ÚNICO: contrato ${c1.numero} criado com o valor global — contrato enviado para assinatura.`;
  }

  // ---------------------------------------------------------------
  // 3. Registry pós-assinatura: instrumento assinado por todos.
  private async aoAssinarContrato(contratoId: string): Promise<void> {
    const novacao = await this.prisma.db.novacao.findFirst({
      where: { contratoVeiculoId: contratoId, status: 'AGUARDANDO_ASSINATURA' },
      include: { conta: { select: { titular: { select: { id: true, nome: true, cpfCnpj: true, email: true, whatsapp: true, asaasCustomerId: true } } } } },
    });
    if (!novacao) return; // contrato de outro fluxo — registry é geral

    await this.prisma.db.novacao.update({
      where: { id: novacao.id },
      data: { dataAssinatura: new Date() },
    });

    const recebimento = cent(novacao.recebimentoInicial);
    if (recebimento <= 0) {
      // Ativação pela FILA, com retry (09/10 — caso real local: uma falha no
      // meio da ativação deixava a novação parada em AGUARDANDO_ASSINATURA sem
      // ninguém voltar nela; as etapas são idempotentes, o job repete até fechar).
      await this.filaAcordo.add('novacao-recebida', { novacaoId: novacao.id, paymentDate: new Date().toISOString() }, { attempts: 5, backoff: { type: 'exponential', delay: 30_000 }, removeOnComplete: true, removeOnFail: 50 });
      return;
    }

    // Recebimento inicial condiciona a ativação (A7 passo 6) — vencimento no
    // prazo de ativação do produto; vencer sem pagar EXPIRA a novação.
    const params = await this.catalogoFonte.novacao();
    const titular = novacao.conta.titular;
    let customerId = this.asaas.clienteReutilizavel(titular.asaasCustomerId);
    if (!customerId) {
      customerId = await this.asaas.criarCliente({
        titularId: titular.id, nome: titular.nome, cpfCnpj: titular.cpfCnpj,
        email: titular.email, telefone: titular.whatsapp,
      });
      await this.prisma.db.titular.update({ where: { id: titular.id }, data: { asaasCustomerId: customerId } });
    }
    const cobranca = await this.asaas.criarCobranca({
      externalReference: `novacao:${novacao.id}`,
      valor: recebimento,
      vencimento: new Date(Date.now() + params.prazoAtivacaoDias * DIA_MS),
      cancelarRegistroAposVencimento: true,
      descricao: `Recebimento inicial da novação — ${titular.nome}`,
      customerId,
    });
    await this.prisma.db.novacao.update({
      where: { id: novacao.id },
      data: { status: 'AGUARDANDO_RECEBIMENTO', asaasChargeIdRecebimento: cobranca.id },
    });
    // O contrato novo acompanha (03/11, caso Genival): assinado por todos e com a
    // cobrança do recebimento inicial no ar, ele está AGUARDANDO O PAGAMENTO
    // INICIAL — mesmo estado que a venda dá ao contrato nesse ponto. Antes ficava
    // "Aguardando assinatura" com todas as assinaturas feitas.
    await this.prisma.db.contratoCredito.update({
      where: { id: contratoId },
      data: { status: 'AGUARDANDO_PAGAMENTO_INICIAL', entradaCobrancaAsaasId: cobranca.id },
    });
    this.logger.log(`Novação ${novacao.id}: instrumento assinado — cobrança do recebimento inicial gerada (${cobranca.id})`);
  }

  // Contrato ÚNICO (13/10): o instrumento é o modelo padrão do contrato de
  // veículo, preenchido como um contrato começando hoje — valor global, entrada
  // (recebimento inicial), N parcelas no valor único, veículo da troca.
  private async gerarContratoUnico(novacaoId: string, contratoId: string, ativoId: string, frequencia: 'semanal' | 'quinzenal' | 'mensal') {
    const [novacao, contrato, ativo, origem, paramsAssinatura] = await Promise.all([
      this.prisma.db.novacao.findFirst({ where: { id: novacaoId }, include: { conta: { select: { titular: true } } } }),
      this.prisma.db.contratoCredito.findFirst({ where: { id: contratoId } }),
      this.prisma.db.ativo.findFirst({ where: { id: ativoId } }),
      this.prisma.db.contratoCredito.findFirst({ where: { status: 'ATIVO', deletedAt: null }, orderBy: { createdAt: 'desc' }, select: { taxaMultaAtraso: true, taxaJurosAtraso: true } }),
      this.assinatura.obterParametros(),
    ]);
    if (!novacao || !contrato || !ativo) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Dados do contrato único não encontrados' });
    const t = novacao.conta.titular;
    const valorTotal = cent(contrato.valorTotal);
    const valorEntrada = cent(contrato.valorEntrada);
    const valorParcela = cent(contrato.valorParcelaInicial);
    const vencimentoPorFreq = { semanal: 'no mesmo dia das semanas subsequentes', quinzenal: 'a cada 15 (quinze) dias, mantendo o mesmo dia da semana', mensal: 'no mesmo dia dos meses subsequentes' } as const;
    const pluralPorFreq = { semanal: 'semanais', quinzenal: 'quinzenais', mensal: 'mensais' } as const;
    const linhaTestemunha = (nome: string, cpf: string) => (nome ? `${nome}\nCPF: ${cpf || '—'}` : 'Nome:\nCPF:');
    return renderTemplate(CONTRATO_VEICULO_TEMPLATE, {
      numero: contrato.numero,
      compradoresBloco: `A) ${qualificarParte(t)}, doravante denominado simplesmente "COMPRADOR".`,
      garantidorBloco: '',
      veiculoDescricao: ativo.descricao,
      veiculoAnoFabricacao: ativo.anoFabricacao ?? '—',
      veiculoAnoModelo: ativo.anoModelo ?? '—',
      veiculoCor: ativo.cor ?? '—',
      veiculoPlaca: ativo.placa ?? '—',
      veiculoChassi: ativo.chassi ?? '—',
      veiculoRenavam: ativo.renavam ?? '—',
      veiculoOrigem: ativo.origem ? ativo.origem.charAt(0) + ativo.origem.slice(1).toLowerCase() : '—',
      veiculoCombustivel: ativo.combustivel?.toLowerCase() ?? '—',
      veiculoKm: ativo.quilometragemEntrada ?? '—',
      valorTotal: formatCurrency(valorTotal),
      valorTotalExtenso: valorPorExtenso(valorTotal),
      valorEntrada: formatCurrency(valorEntrada),
      valorEntradaExtenso: valorPorExtenso(valorEntrada),
      valorSaldo: formatCurrency(valorTotal - valorEntrada),
      valorSaldoExtenso: valorPorExtenso(valorTotal - valorEntrada),
      numeroParcelas: contrato.numeroParcelas,
      numeroParcelasExtenso: numeroPorExtenso(contrato.numeroParcelas),
      periodicidadePlural: pluralPorFreq[frequencia],
      valorParcela: formatCurrency(valorParcela),
      valorParcelaExtenso: valorPorExtenso(valorParcela),
      dataPrimeiraParcela: formatarDiaBR(contrato.dataPrimeiraParcela),
      vencimentoSubsequente: vencimentoPorFreq[frequencia],
      taxaMulta: origem ? Number(origem.taxaMultaAtraso.toString()) : 2,
      taxaJuros: origem ? Number(origem.taxaJurosAtraso.toString()) : 1,
      dataAssinaturaLinha: `VITORIA/ES, ${dataPorExtenso(dataHojeBrasil())}.`,
      compradorAssinatura: `${t.nome}\nCPF: ${t.cpfCnpj}`,
      assinaturasAdicionais: '',
      testemunha1Linha: linhaTestemunha(paramsAssinatura.testemunha1Nome, paramsAssinatura.testemunha1Cpf),
      testemunha2Linha: linhaTestemunha(paramsAssinatura.testemunha2Nome, paramsAssinatura.testemunha2Cpf),
    });
  }

  // ---------------------------------------------------------------
  // 4. ATIVAÇÃO (A7 passo 6): extingue as origens e gera os dois cronogramas.
  async ativar(novacaoId: string, paymentDateISO: string, recebido?: RecebidoNoGateway) {
    const novacao = await this.prisma.db.novacao.findFirst({
      where: { id: novacaoId, status: { in: ['AGUARDANDO_ASSINATURA', 'AGUARDANDO_RECEBIMENTO'] } },
    });
    if (!novacao) return { resultado: 'estado_invalido' };
    // Recebimento inicial pago A MENOR (decisão Luís 15/11, doc 02 §32.6):
    // pagamento em parte existe só dentro das faturas. Abaixo do recebimento
    // inicial a novação NÃO é ativada — as origens seguem vivas; o recebimento
    // fica registrado e a carteira trata à mão.
    if (entradaPagaAMenor(recebido?.valorRecebido, cent(novacao.recebimentoInicial))) {
      const conta = await this.prisma.db.conta.findFirst({ where: { id: novacao.contaId }, select: { titular: { select: { nome: true } } } });
      await registrarEntradaAMenor(this.prisma.db, {
        entidade: 'novacao',
        entidadeId: novacao.id,
        oQue: `Recebimento inicial da novação — ${conta?.titular.nome ?? 'cliente'}`,
        consequencia: 'A novação NÃO foi ativada: os contratos de origem seguem valendo.',
        rota: '/acordos',
        valorRecebido: recebido!.valorRecebido!,
        valorEntrada: cent(novacao.recebimentoInicial),
        pagamentoId: recebido?.pagamentoId,
      });
      this.logger.warn(`Novação ${novacao.id}: recebimento inicial pago A MENOR — não ativada`);
      return { resultado: 'entrada_a_menor' };
    }
    const snap = novacao.snapshotJson as unknown as SnapshotNovacao;
    const sim = snap.simulacao;
    const unico = !!snap.dto.contratoUnico;
    if (!novacao.contratoVeiculoId || (!novacao.contratoTermoId && !unico)) return { resultado: 'contratos_ausentes' };
    const passo = DIAS_POR_PERIODO[sim.frequencia];
    const novos = [novacao.contratoVeiculoId, novacao.contratoTermoId].filter((x): x is string => !!x);
    const cobrancasNovadas: string[] = [];

    // Etapa 1 (TRANSAÇÃO ÚNICA) — extinção das obrigações de origem. Vem ANTES
    // dos cronogramas: faturas antigas NOVADAS não recebem as parcelas novas.
    // Idempotente: reprocesso só re-filtra estados já finais (no-op).
    const dataCiclo = await this.prisma.db.$transaction(async (tx) => {
      const origens = await tx.contratoCredito.findMany({
        where: { contaId: novacao.contaId, id: { notIn: novos }, status: { not: 'ENCERRADO' } },
        select: { id: true },
      });
      const origemIds = origens.map((c) => c.id);

      // Preserva o dia do ciclo: menor vencimento FUTURO entre as faturas que
      // serão extintas (o relacionamento novo continua no mesmo ritmo).
      const proximaFatura = await tx.fatura.findFirst({
        where: { contaId: novacao.contaId, status: { in: ['ABERTA', 'FECHADA', 'RENEGOCIADA'] }, dataVencimento: { gt: new Date() } },
        orderBy: { dataVencimento: 'asc' },
        select: { dataVencimento: true },
      });

      // Parcelas em aberto dos contratos de origem → NOVADAS; recebíveis
      // esperados → RENEGOCIADO (obrigação substituída — Regra 3: nada se apaga).
      await tx.recebivel.updateMany({
        where: { contratoId: { in: origemIds }, status: 'ESPERADO', parcela: { status: null } },
        data: { status: 'RENEGOCIADO' },
      });
      await tx.parcela.updateMany({
        where: { contratoId: { in: origemIds }, status: null },
        data: { status: 'NOVADA' },
      });
      // Faturas não pagas da conta (inclusive RENEGOCIADAS de acordos) → NOVADAS.
      // As cobranças delas no Asaas saem do ar depois da transação (como no
      // acordo) — pego no Renato 13/10: ficavam vivas no painel do Asaas.
      const comCobranca = await tx.fatura.findMany({
        where: { contaId: novacao.contaId, status: { in: ['ABERTA', 'FECHADA', 'RENEGOCIADA'] }, asaasChargeId: { not: null } },
        select: { asaasChargeId: true },
      });
      cobrancasNovadas.push(...comCobranca.map((f) => f.asaasChargeId!));
      await tx.fatura.updateMany({
        where: { contaId: novacao.contaId, status: { in: ['ABERTA', 'FECHADA', 'RENEGOCIADA'] } },
        data: { status: 'NOVADA' },
      });
      // Acordos: ATIVO → NOVADO (saldo absorvido); propostas não efetivadas → CANCELADO.
      await tx.acordo.updateMany({
        where: { contaId: novacao.contaId, status: 'ATIVO' },
        data: { status: 'NOVADO' },
      });
      await tx.acordo.updateMany({
        where: { contaId: novacao.contaId, status: { in: ['RASCUNHO', 'AGUARDANDO_ENTRADA'] } },
        data: { status: 'CANCELADO' },
      });
      // Contratos de origem → ENCERRADOS por novação, vinculados a ela.
      await tx.contratoCredito.updateMany({
        where: { id: { in: origemIds } },
        data: {
          status: 'ENCERRADO',
          motivoEncerramento: 'NOVACAO',
          dataEncerramento: new Date(),
          novacaoOrigemId: novacao.id,
        },
      });
      return proximaFatura?.dataVencimento ?? null;
    }, { timeout: 60_000 });
    // Falha na remoção não propaga (removerCobranca só loga): cobrança órfã é
    // menos grave do que uma ativação pela metade.
    for (const chargeId of cobrancasNovadas) await this.asaas.removerCobranca(chargeId);
    // As faturas antigas viraram NOVADAS: os Pix sob demanda ativos da conta deixam de valer.
    await this.intencoes.invalidarAtivasDaConta(novacao.contaId, `novação ${novacaoId} ativada`);

    // Etapa 2 — cronogramas (ativarComCronograma é idempotente; job tem retry).
    // Data da 1ª parcela (15/10): a ESCOLHIDA (gravada no contrato — pode ter sido
    // alterada antes da assinatura), rolada para a frente só se já passou; snapshots
    // antigos seguem o ciclo da conta. Termo primeiro (ocupa as primeiras faturas)...
    const escolhida = sim.dataPrimeiraParcela
      ? (await this.prisma.db.contratoCredito.findUnique({ where: { id: novacao.contratoTermoId ?? novacao.contratoVeiculoId }, select: { dataPrimeiraParcela: true } }))?.dataPrimeiraParcela ?? null
      : null;
    const dataPrimeiraC2 = this.rolarParaFuturo(escolhida ?? dataCiclo ?? new Date(Date.now() + passo * DIA_MS), sim.frequencia);
    if (novacao.contratoTermoId) {
      await this.prisma.db.contratoCredito.update({
        where: { id: novacao.contratoTermoId },
        data: { dataPrimeiraParcela: dataPrimeiraC2 },
      });
      await this.contrato.ativarComCronograma(novacao.contratoTermoId);
    }

    // ...o veículo começa APÓS a fatura de transição (última do Termo).
    // Contrato único: começa no próximo ciclo, sem fase do Termo.
    const nTermo = Math.max(1, sim.contrato2.totalParcelas);
    const dataPrimeiraC1 = novacao.contratoTermoId ? avancarPeriodos(dataPrimeiraC2, sim.frequencia, nTermo) : dataPrimeiraC2;
    await this.prisma.db.contratoCredito.update({
      where: { id: novacao.contratoVeiculoId },
      data: { dataPrimeiraParcela: dataPrimeiraC1 },
    });
    await this.contrato.ativarComCronograma(novacao.contratoVeiculoId);

    // Etapa 3 — antecipação do veículo NA fatura de transição (A6.3): a última
    // fatura do Termo é completada até o valor periódico padrão.
    const antecipacao = sim.contrato2.antecipacaoTransicao;
    if (antecipacao > 0 && novacao.contratoTermoId) {
      const ultimaParcelaTermo = await this.prisma.db.parcela.findFirst({
        where: { contratoId: novacao.contratoTermoId },
        orderBy: { numero: 'desc' },
        select: { faturaId: true },
      });
      if (ultimaParcelaTermo?.faturaId) {
        const jaExiste = await this.prisma.db.itemFatura.count({
          where: { faturaId: ultimaParcelaTermo.faturaId, tipo: 'INTERMEDIARIA', descricao: { contains: 'transição' } },
        });
        if (jaExiste === 0) {
          await this.prisma.db.itemFatura.create({
            data: {
              faturaId: ultimaParcelaTermo.faturaId,
              tipo: 'INTERMEDIARIA',
              descricao: 'Antecipação do contrato do veículo — fatura de transição (novação)',
              valor: reais(antecipacao),
              credor: 'AZIT',
            },
          });
          await this.prisma.db.fatura.update({
            where: { id: ultimaParcelaTermo.faturaId },
            data: { valorTotal: { increment: reais(antecipacao) } },
          });
        }
      }
    }

    // Etapa 3b — troca de veículo (F3): o veículo que SAI volta ao estoque
    // (DISPONÍVEL); o novo já está EM_CONTRATO desde a criação do C1.
    const trocaSnap = sim.troca ?? null;
    if (trocaSnap) {
      await this.prisma.db.ativo.updateMany({
        where: { id: trocaSnap.ativoSaiId, status: 'EM_CONTRATO' },
        data: { status: 'DISPONIVEL' },
      });
    }

    // Etapa 3c — o recebimento inicial PAGO vira lançamento da conta (03/11,
    // caso Bruno): é a entrada do contrato novo, igual à venda — aparece em
    // "Entradas e lançamentos" da ficha e entra no caixa da Carteira. Idempotente
    // (a ativação roda pela fila com retry).
    const recebimentoPago = cent(novacao.recebimentoInicial);
    if (recebimentoPago > 0) {
      const contratoNovo = await this.prisma.db.contratoCredito.findFirst({ where: { id: novacao.contratoVeiculoId }, select: { id: true, numero: true, entradaPagaEm: true } });
      const jaLancado = await this.prisma.db.lancamentoConta.findFirst({ where: { contratoId: novacao.contratoVeiculoId, tipo: 'ENTRADA_CONTRATO' }, select: { id: true } });
      if (contratoNovo && !jaLancado) {
        const dataRecebimento = paymentDateISO ? new Date(paymentDateISO.length === 10 ? `${paymentDateISO}T12:00:00-03:00` : paymentDateISO) : new Date();
        await this.prisma.db.$transaction(async (tx) => {
          await tx.lancamentoConta.create({
            data: {
              contaId: novacao.contaId,
              contratoId: contratoNovo.id,
              tipo: 'ENTRADA_CONTRATO',
              descricao: `Entrada do contrato ${contratoNovo.numero} (recebimento inicial da novação)`,
              valor: reais(recebimentoPago),
              dataPagamento: dataRecebimento,
              asaasChargeId: novacao.asaasChargeIdRecebimento,
            },
          });
          if (!contratoNovo.entradaPagaEm) {
            await tx.contratoCredito.update({ where: { id: contratoNovo.id }, data: { entradaPagaEm: dataRecebimento, valorEntradaPago: reais(recebimentoPago) } });
          }
        });
      }
    }

    // Etapa 4 — commit do estado da novação.
    await this.prisma.db.novacao.update({
      where: { id: novacao.id },
      data: { status: 'ATIVO', dataAtivacao: new Date(paymentDateISO || Date.now()) },
    });
    await this.prisma.db.logAuditoria.create({
      data: {
        usuarioId: novacao.operadorId,
        acao: 'novacao_ativada',
        entidade: 'novacao',
        entidadeId: novacao.id,
        depois: {
          contratoVeiculoId: novacao.contratoVeiculoId,
          contratoTermoId: novacao.contratoTermoId,
          saldoVeiculo: cent(novacao.saldoVeiculo),
          saldoDemais: cent(novacao.saldoDemais),
          valorParcela: cent(novacao.valorParcela),
        },
      },
    });
    this.logger.warn(`Novação ${novacao.id} ATIVA: origens extintas, cronogramas gerados (${novacao.contratoTermoId ? `Termo ${nTermo}p → veículo` : 'contrato único'})`);
    return { resultado: 'ativada' };
  }

  // Recebimento inicial venceu sem pagamento → EXPIRA (recalcular obrigatório:
  // o saldo de origem seguiu vivo). Contratos criados voltam a cancelados.
  async expirarPorRecebimentoVencido(novacaoId: string) {
    const novacao = await this.prisma.db.novacao.findFirst({
      where: { id: novacaoId, status: 'AGUARDANDO_RECEBIMENTO' },
      include: { conta: { select: { titular: { select: { nome: true } } } } },
    });
    if (!novacao) return { resultado: 'ignorado' };
    await this.cancelarContratosNovos(novacao.id, 'Novação expirada: recebimento inicial venceu sem pagamento');
    await this.prisma.db.novacao.update({ where: { id: novacao.id }, data: { status: 'EXPIRADO' } });
    await this.prisma.db.notificacao.create({
      data: {
        titulo: `Novação expirada — ${novacao.conta.titular.nome}`,
        corpo: 'O recebimento inicial venceu sem pagamento; a novação expirou. Simule novamente (o saldo de origem seguiu acumulando mora).',
        rota: '/acordos',
        tipo: 'COBRANCA',
        area: 'CARTEIRA_COBRANCA',
      },
    });
    return { resultado: 'expirado' };
  }

  async cancelar(novacaoId: string, motivo: string) {
    const novacao = await this.prisma.db.novacao.findFirst({
      where: { id: novacaoId, status: { in: ['RASCUNHO', 'AGUARDANDO_ASSINATURA'] } },
    });
    if (!novacao) return;
    await this.cancelarContratosNovos(novacao.id, motivo);
    await this.prisma.db.novacao.update({
      where: { id: novacao.id },
      data: { status: 'CANCELADO', observacao: [novacao.observacao, motivo].filter(Boolean).join(' · ') },
    });
  }

  // Contratos novos ainda sem cronograma (novação não ativada) são encerrados
  // por cancelamento — nunca chegaram a existir como obrigação. Com TROCA de
  // veículo, o ativo novo reservado volta a DISPONÍVEL.
  private async cancelarContratosNovos(novacaoId: string, motivo: string) {
    const novacao = await this.prisma.db.novacao.findFirst({
      where: { id: novacaoId },
      select: { contratoVeiculoId: true, contratoTermoId: true, snapshotJson: true },
    });
    const ids = [novacao?.contratoVeiculoId, novacao?.contratoTermoId].filter((x): x is string => !!x);
    if (ids.length === 0) return;
    // Instrumento em andamento é cancelado também NA ZapSign (27/10) — a
    // novação não passa pelo cancelamento genérico do contrato (handler
    // dedicado tem precedência), então chama direto. Falha não trava.
    for (const id of ids) {
      try {
        await this.assinatura.cancelarDocumentoDoContrato(id, motivo);
      } catch (e) {
        this.logger.warn(`Cancelamento do documento de assinatura falhou (contrato ${id}): ${(e as Error).message} — novação segue cancelando`);
      }
    }
    await this.prisma.db.contratoCredito.updateMany({
      where: { id: { in: ids }, status: 'AGUARDANDO_ASSINATURA' },
      data: { status: 'ENCERRADO', motivoEncerramento: 'CANCELAMENTO', dataEncerramento: new Date() },
    });
    const troca = (novacao?.snapshotJson as unknown as SnapshotNovacao | null)?.simulacao?.troca;
    if (troca?.ativoEntraId) {
      await this.prisma.db.ativo.updateMany({
        where: { id: troca.ativoEntraId, status: 'EM_CONTRATO' },
        data: { status: 'DISPONIVEL' },
      });
    }
  }

  // Rola a data para a frente, período a período, até ficar no futuro — mensal
  // anda por mês do calendário (dia preservado, com clamp no fim do mês), como
  // o cronograma faz; nunca por 30 dias corridos (15/10).
  private rolarParaFuturo(data: Date, frequencia: 'semanal' | 'quinzenal' | 'mensal'): Date {
    let n = 0;
    let d = new Date(data.getTime());
    while (d.getTime() <= Date.now()) d = avancarPeriodos(data, frequencia, ++n);
    return d;
  }

  // Troca da 1ª parcela enquanto a novação aguarda assinatura (doc 02 §7.7b,
  // 15/10, caso Idanilza): grava a data nos contratos, congela no snapshot,
  // regenera o instrumento e reenvia à assinatura (o documento anterior é
  // cancelado na ZapSign). Vedado depois que alguém assinou.
  async alterarPrimeiraParcela(novacaoId: string, dataISO: string, usuarioId: string) {
    const novacao = await this.prisma.db.novacao.findFirst({
      where: { id: novacaoId, deletedAt: null },
      include: {
        contratoVeiculo: { include: { documentoAssinatura: true, ativo: { select: { id: true, descricao: true } } } },
        contratoTermo: { select: { id: true, numero: true } },
      },
    });
    if (!novacao) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Novação não encontrada' });
    if (novacao.status !== 'AGUARDANDO_ASSINATURA' || !novacao.contratoVeiculo) {
      throw new UnprocessableEntityException({ erro: 'estado_invalido', mensagem: 'A 1ª parcela só pode ser alterada enquanto a novação aguarda assinatura' });
    }
    const doc = novacao.contratoVeiculo.documentoAssinatura;
    if (doc && (doc.status === 'assinado' || doc.status === 'parcialmente_assinado')) {
      throw new UnprocessableEntityException({ erro: 'ja_assinado', mensagem: 'O instrumento já tem assinatura — a data não pode mais ser alterada' });
    }
    if (dataISO <= dataHojeBrasil()) {
      throw new UnprocessableEntityException({ erro: 'primeira_parcela_no_passado', mensagem: 'A 1ª parcela precisa vencer depois de hoje' });
    }
    const snap = novacao.snapshotJson as unknown as SnapshotNovacao;
    const sim = snap.simulacao;
    const unico = !!snap.dto.contratoUnico || !novacao.contratoTermo;
    const antes = (novacao.contratoTermo ? await this.prisma.db.contratoCredito.findUnique({ where: { id: novacao.contratoTermo.id }, select: { dataPrimeiraParcela: true } }) : novacao.contratoVeiculo)?.dataPrimeiraParcela ?? null;
    const primeira = dataDe(dataISO);
    const c1 = novacao.contratoVeiculo;

    if (novacao.contratoTermo) {
      await this.prisma.db.contratoCredito.update({ where: { id: novacao.contratoTermo.id }, data: { dataPrimeiraParcela: primeira } });
    }
    await this.prisma.db.contratoCredito.update({
      where: { id: c1.id },
      data: { dataPrimeiraParcela: unico ? primeira : avancarPeriodos(primeira, sim.frequencia, Math.max(1, sim.contrato2.totalParcelas)) },
    });
    await this.prisma.db.novacao.update({
      where: { id: novacao.id },
      data: { snapshotJson: { ...snap, simulacao: { ...sim, dataPrimeiraParcela: dataISO } } as unknown as Prisma.InputJsonValue },
    });

    // Instrumento regenerado com a data nova (demais campos iguais).
    const periodicidade = ({ semanal: 'SEMANAL', quinzenal: 'QUINZENAL', mensal: 'MENSAL' } as const)[sim.frequencia];
    const documento = unico
      ? await this.gerarContratoUnico(novacao.id, c1.id, c1.ativoId ?? c1.ativo?.id ?? '', sim.frequencia)
      : await this.gerarInstrumento(novacao.id, {
          numeroContratoVeiculo: c1.numero,
          numeroContratoTermo: novacao.contratoTermo!.numero,
          descricaoVeiculo: sim.troca ? sim.troca.entraDescricao : (c1.ativo?.descricao ?? '—'),
          periodicidade,
        });
    const snapC1 = (c1.snapshotJson as Record<string, unknown> | null) ?? {};
    await this.prisma.db.contratoCredito.update({
      where: { id: c1.id },
      data: { snapshotJson: { ...snapC1, documento } as unknown as Prisma.InputJsonValue },
    });

    let assinatura: { reenviada: boolean; motivo: string | null } = { reenviada: false, motivo: null };
    try {
      await this.assinatura.reenviar(c1.id, usuarioId);
      assinatura = { reenviada: true, motivo: null };
    } catch (e) {
      assinatura = { reenviada: false, motivo: (e as Error).message };
      this.logger.error(`Novação ${novacao.id}: reenvio à assinatura após troca da 1ª parcela falhou: ${assinatura.motivo}`);
    }
    await this.prisma.db.logAuditoria.create({
      data: {
        usuarioId,
        acao: 'novacao_primeira_parcela_alterada',
        entidade: 'novacao',
        entidadeId: novacao.id,
        antes: { dataPrimeiraParcela: antes?.toISOString() ?? null } as Prisma.InputJsonValue,
        depois: { dataPrimeiraParcela: dataISO, assinaturaReenviada: assinatura.reenviada, motivo: assinatura.motivo } as Prisma.InputJsonValue,
      },
    });
    return { dataPrimeiraParcela: dataISO, assinatura };
  }

  // Converter em CONTRATO ÚNICO (decisão Luís 03/11, caso Bruno Alessandro): a
  // novação aprovada em "veículo + Termo" vira um só contrato de Compra Parcelada
  // com o valor global, exatamente como se a proposta tivesse nascido marcada —
  // enquanto aguarda assinatura e ninguém assinou. O Termo é encerrado por
  // cancelamento (nunca existiu como obrigação), o contrato do veículo recebe
  // os números do modo único, o instrumento é regenerado e reenviado.
  async converterEmContratoUnico(novacaoId: string, usuarioId: string) {
    const novacao = await this.prisma.db.novacao.findFirst({
      where: { id: novacaoId, deletedAt: null },
      include: {
        contratoVeiculo: {
          include: {
            documentoAssinatura: true,
            ativo: { select: { id: true, descricao: true } },
            itensContratados: { where: { natureza: 'PARCELADO' }, select: { id: true } },
          },
        },
        contratoTermo: { select: { id: true, numero: true, dataPrimeiraParcela: true, status: true } },
      },
    });
    if (!novacao) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Novação não encontrada' });
    if (novacao.status !== 'AGUARDANDO_ASSINATURA' || !novacao.contratoVeiculo) {
      throw new UnprocessableEntityException({ erro: 'estado_invalido', mensagem: 'Só se converte em contrato único enquanto a novação aguarda assinatura' });
    }
    const snap = novacao.snapshotJson as unknown as SnapshotNovacao;
    const sim = snap.simulacao;
    if (snap.dto.contratoUnico || !novacao.contratoTermo) {
      throw new UnprocessableEntityException({ erro: 'ja_unico', mensagem: 'Esta novação já é de contrato único' });
    }
    // Assinatura parcial NÃO barra (Luís 03/11, caso Bruno): o que foi assinado é o
    // instrumento provisório de dois contratos, que sai de cena; o reenvio cancela o
    // documento na ZapSign e todos assinam o contrato padrão. Só o totalmente
    // assinado não se converte — aí a novação já destrava a ativação.
    const doc = novacao.contratoVeiculo.documentoAssinatura;
    if (doc && doc.status === 'assinado') {
      throw new UnprocessableEntityException({ erro: 'ja_assinado', mensagem: 'O instrumento já foi assinado por todos — cancele a novação e refaça' });
    }
    const c1 = novacao.contratoVeiculo;
    const termo = novacao.contratoTermo;
    // Mesmos números do modo único em aoAprovar: valor global, entrada = recebimento
    // inicial, N = parcelas do Termo + do veículo, 1ª parcela = a escolhida (era a do Termo).
    const valorTotal = sim.totalAPagar;
    const valorEntrada = snap.dto.recebimentoInicial ?? 0;
    const saldo = valorTotal - valorEntrada;
    const numeroParcelas = Math.max(1, sim.contrato2.totalParcelas + sim.contrato1.totalParcelas);
    const primeira = sim.dataPrimeiraParcela ? dataDe(sim.dataPrimeiraParcela) : termo.dataPrimeiraParcela;
    const antes = { valorTotal: cent(c1.valorTotal), valorEntrada: cent(c1.valorEntrada), numeroParcelas: c1.numeroParcelas, dataPrimeiraParcela: c1.dataPrimeiraParcela.toISOString(), termo: termo.numero };

    await this.prisma.db.$transaction(async (tx) => {
      await tx.contratoCredito.update({
        where: { id: c1.id },
        data: { valorTotal: reais(valorTotal), valorEntrada: reais(valorEntrada), saldoDevedor: reais(saldo), numeroParcelas, dataPrimeiraParcela: primeira },
      });
      const ancora = c1.itensContratados[0];
      if (ancora) {
        await tx.itemContratado.update({ where: { id: ancora.id }, data: { valor: reais(saldo), numeroParcelas, dataInicio: primeira } });
      }
      await tx.contratoCredito.update({
        where: { id: termo.id },
        data: { status: 'ENCERRADO', motivoEncerramento: 'CANCELAMENTO', dataEncerramento: new Date() },
      });
      await tx.novacao.update({
        where: { id: novacao.id },
        data: {
          contratoTermoId: null,
          snapshotJson: { ...snap, dto: { ...snap.dto, contratoUnico: true } } as unknown as Prisma.InputJsonValue,
        },
      });
    });

    // Instrumento: sai o de novação em dois contratos, entra o contrato padrão do veículo.
    const documento = await this.gerarContratoUnico(novacao.id, c1.id, c1.ativoId ?? c1.ativo?.id ?? '', sim.frequencia);
    const snapC1 = (c1.snapshotJson as Record<string, unknown> | null) ?? {};
    await this.prisma.db.contratoCredito.update({
      where: { id: c1.id },
      data: { snapshotJson: { ...snapC1, documento } as unknown as Prisma.InputJsonValue },
    });
    let assinatura: { reenviada: boolean; motivo: string | null } = { reenviada: false, motivo: null };
    try {
      await this.assinatura.reenviar(c1.id, usuarioId);
      assinatura = { reenviada: true, motivo: null };
    } catch (e) {
      assinatura = { reenviada: false, motivo: (e as Error).message };
      this.logger.error(`Novação ${novacao.id}: reenvio à assinatura após conversão em contrato único falhou: ${assinatura.motivo}`);
    }
    await this.prisma.db.logAuditoria.create({
      data: {
        usuarioId,
        acao: 'novacao_convertida_contrato_unico',
        entidade: 'novacao',
        entidadeId: novacao.id,
        antes: antes as Prisma.InputJsonValue,
        depois: { valorTotal, valorEntrada, numeroParcelas, dataPrimeiraParcela: primeira.toISOString(), termoCancelado: termo.numero, assinaturaReenviada: assinatura.reenviada, motivo: assinatura.motivo } as Prisma.InputJsonValue,
      },
    });
    return { contrato: c1.numero, valorTotal, numeroParcelas, termoCancelado: termo.numero, assinatura };
  }

  // Instrumento único (placeholder Regra 12 — jurídico dará a redação final).
  private async gerarInstrumento(
    novacaoId: string,
    ctx: { numeroContratoVeiculo: string; numeroContratoTermo: string; descricaoVeiculo: string; periodicidade: 'SEMANAL' | 'QUINZENAL' | 'MENSAL' },
  ): Promise<string> {
    const novacao = await this.prisma.db.novacao.findFirst({
      where: { id: novacaoId },
      include: { conta: { select: { titular: { select: { nome: true, cpfCnpj: true, whatsapp: true } } } } },
    });
    if (!novacao) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Novação não encontrada' });
    const snap = novacao.snapshotJson as unknown as SnapshotNovacao;
    const sim = snap.simulacao;
    const t = novacao.conta.titular;
    const params = await this.assinatura.obterParametros();
    const plural = { MENSAL: 'mensais', QUINZENAL: 'quinzenais', SEMANAL: 'semanais' }[ctx.periodicidade];
    const linhaTest = (nome?: string, cpf?: string) => (nome ? `${nome}\nCPF: ${cpf || '—'}` : 'Nome:\nCPF:');
    const recebimento = cent(novacao.recebimentoInicial);
    const desconto = snap.dto.desconto ?? 0;
    return renderTemplate(INSTRUMENTO_NOVACAO_TEMPLATE, {
      nomeCliente: t.nome,
      cpfCliente: t.cpfCnpj,
      telefoneCliente: t.whatsapp ?? '—',
      razaoCredoraVeiculo: 'Estrutura jurídica titular do veículo (conforme contrato)',
      dataBase: formatarDiaBR(new Date(snap.dataBase)), // dataBase = meia-noite UTC do dia-Brasil
      saldoTotal: `R$ ${reaisBR(sim.decomposicao.totalGeral)}`,
      saldoTotalExtenso: valorPorExtenso(sim.decomposicao.totalGeral),
      numeroContratoVeiculo: ctx.numeroContratoVeiculo,
      numeroContratoTermo: ctx.numeroContratoTermo,
      descricaoVeiculo: ctx.descricaoVeiculo,
      saldoVeiculo: `R$ ${reaisBR(sim.decomposicao.parteVeiculo.total)}`,
      saldoVeiculoExtenso: valorPorExtenso(sim.decomposicao.parteVeiculo.total),
      trocaLinha: sim.troca
        ? `\n\nA operação inclui TROCA DE VEÍCULO: sai o veículo ${sim.troca.saiDescricao} (${sim.troca.saiFipe && sim.troca.depreciacao ? `FIPE de ${sim.troca.saiFipe.referencia} R$ ${reaisBR(sim.troca.saiFipe.valor)} × ${Math.round(sim.troca.depreciacao.percentual * 100)}% pelo tempo de uso = R$ ${reaisBR(sim.troca.saiValor)}` : `valor de cadastro R$ ${reaisBR(sim.troca.saiValor)}`}), devolvido à CREDORA, e entra o veículo ${sim.troca.entraDescricao} (${sim.troca.entraFipe ? `FIPE de ${sim.troca.entraFipe.referencia}` : 'valor de cadastro'} R$ ${reaisBR(sim.troca.entraValor)}); o ajuste de R$ ${reais(Math.abs(sim.troca.ajuste))} ${sim.troca.ajuste >= 0 ? 'soma-se ao' : 'deduz-se do'} saldo-base.`
        : '',
      acrescimoLinha: sim.acrescimo > 0
        ? `\n\nAo saldo da parte do veículo soma-se o acréscimo de R$ ${reais(sim.acrescimo)} (${valorPorExtenso(sim.acrescimo)}), a título de ${sim.acrescimoMotivo ?? 'acréscimo acordado entre as partes'}, que o CLIENTE reconhece como devido.`
        : '',
      taxaInicial: `R$ ${reais(sim.taxaInicial)}`,
      descontoLinha: desconto > 0 ? ` e deduzido o desconto de R$ ${reais(desconto)} aprovado pelo comitê` : '',
      parcelasVeiculo: sim.contrato1.totalParcelas,
      parcelasVeiculoExtenso: numeroPorExtenso(sim.contrato1.totalParcelas),
      saldoDemais: `R$ ${reais(sim.decomposicao.demaisProdutos.total)}`,
      saldoDemaisExtenso: valorPorExtenso(sim.decomposicao.demaisProdutos.total),
      parcelasTermo: Math.max(1, sim.contrato2.totalParcelas),
      periodicidadePlural: plural,
      // F4 (A4.4): o instrumento declara a parcela COMPOSTA — o valor
      // apresentado é o valor cobrado (financeira + comissão + proteção).
      valorParcela: `R$ ${reais(sim.valorParcelaTotal ?? sim.valorParcela)}`,
      valorParcelaExtenso: valorPorExtenso(sim.valorParcelaTotal ?? sim.valorParcela),
      antecipacaoTransicao: `R$ ${reais(sim.contrato2.antecipacaoTransicao)}`,
      recebimentoLinha:
        recebimento > 0
          ? `O CLIENTE pagará, como recebimento inicial, **R$ ${reais(recebimento)} (${valorPorExtenso(recebimento)})**, sendo a taxa inicial de processamento apropriada primeiro e o restante amortizado do saldo novado.`
          : 'Não há recebimento inicial nesta operação — a taxa inicial de processamento é diluída nas parcelas.',
      condicaoRecebimento: recebimento > 0 ? 'e com a confirmação do pagamento do recebimento inicial, no prazo máximo de 5 dias' : '',
      dataAssinaturaLinha: `VITÓRIA/ES, ${dataPorExtenso(dataHojeBrasil())}.`,
      testemunha1Linha: linhaTest(params.testemunha1Nome, params.testemunha1Cpf),
      testemunha2Linha: linhaTest(params.testemunha2Nome, params.testemunha2Cpf),
    });
  }

  // ---------------------------------------------------------------
  async listar() {
    const novacoes = await this.prisma.db.novacao.findMany({
      where: { deletedAt: null },
      orderBy: { createdAt: 'desc' },
      include: {
        conta: { select: { id: true, titularId: true, titular: { select: { nome: true } } } },
        operador: { select: { nome: true } },
        contratoVeiculo: { select: { id: true, numero: true, dataPrimeiraParcela: true, periodicidade: true, documentoAssinatura: { select: { status: true } }, ativo: { select: { placa: true, descricao: true } } } },
        contratoTermo: { select: { id: true, numero: true, dataPrimeiraParcela: true } },
        contratosOrigem: { select: { id: true, numero: true } },
      },
    });
    return novacoes.map((n) => ({
      id: n.id,
      status: n.status.toLowerCase(),
      contaId: n.conta.id,
      criadaPor: n.operador.nome,
      contratoUnico: !!(n.snapshotJson as unknown as SnapshotNovacao | null)?.dto?.contratoUnico,
      veiculo: n.contratoVeiculo?.ativo ? { placa: n.contratoVeiculo.ativo.placa, descricao: n.contratoVeiculo.ativo.descricao } : null,
      contratosOrigem: n.contratosOrigem.map((c) => c.numero).sort(),
      // 1ª parcela do relacionamento novo (Termo, se houver; senão veículo) e se
      // ainda pode ser trocada (aguardando assinatura, ninguém assinou) — 15/10.
      primeiraParcela: ((d) => (d ? dataCalendarioUTC(d) : null))(n.contratoTermo?.dataPrimeiraParcela ?? n.contratoVeiculo?.dataPrimeiraParcela),
      frequencia: n.contratoVeiculo?.periodicidade?.toLowerCase() ?? null,
      assinaturaStatus: n.contratoVeiculo?.documentoAssinatura?.status ?? null,
      podeAlterarPrimeiraParcela:
        n.status === 'AGUARDANDO_ASSINATURA' &&
        !!n.contratoVeiculo &&
        !['assinado', 'parcialmente_assinado'].includes(n.contratoVeiculo.documentoAssinatura?.status ?? ''),
      titularId: n.conta.titularId,
      titular: n.conta.titular.nome,
      saldoVeiculo: cent(n.saldoVeiculo),
      saldoDemais: cent(n.saldoDemais),
      valorParcela: cent(n.valorParcela),
      recebimentoInicial: cent(n.recebimentoInicial),
      contratoVeiculo: n.contratoVeiculo ? { id: n.contratoVeiculo.id, numero: n.contratoVeiculo.numero } : null,
      contratoTermo: n.contratoTermo ? { id: n.contratoTermo.id, numero: n.contratoTermo.numero } : null,
      dataAssinatura: n.dataAssinatura?.toISOString() ?? null,
      dataAtivacao: n.dataAtivacao?.toISOString() ?? null,
      criadaEm: n.createdAt.toISOString(),
    }));
  }

  // Detalhe da novação (feedback Luís 21/10): contratos de origem liquidados
  // com o que foi extinto, decomposição e simulação congeladas no snapshot,
  // contratos novos (assinatura ZapSign + cronograma), recebimento inicial e
  // a trilha (proposta → Central de Aprovações → contratos → assinatura →
  // recebimento → ativação).
  async detalhar(novacaoId: string) {
    const n = await this.prisma.db.novacao.findFirst({
      where: { id: novacaoId, deletedAt: null },
      include: {
        conta: { select: { id: true, titular: { select: { id: true, nome: true } } } },
        operador: { select: { nome: true } },
        contratoVeiculo: { include: { ativo: { select: { descricao: true, placa: true } }, documentoAssinatura: true } },
        contratoTermo: { include: { ativo: { select: { descricao: true, placa: true } } } },
        contratosOrigem: { include: { ativo: { select: { descricao: true, placa: true } } }, orderBy: { numero: 'asc' } },
      },
    });
    if (!n) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Novação não encontrada' });
    const snap = (n.snapshotJson as unknown as SnapshotNovacao | null) ?? null;
    const sim = snap?.simulacao ?? null;
    const unico = !!snap?.dto?.contratoUnico || (!!n.contratoVeiculoId && !n.contratoTermoId);

    // --- Origens extintas: o que cada contrato tinha em aberto ao ser novado ----
    const origens = await Promise.all(
      n.contratosOrigem.map(async (c) => {
        const [novadas, acordos] = await Promise.all([
          this.prisma.db.parcela.aggregate({ where: { contratoId: c.id, status: 'NOVADA' }, _count: { _all: true }, _sum: { valorNominal: true } }),
          this.prisma.db.acordo.findMany({
            where: { status: 'NOVADO', deletedAt: null, OR: [{ contratoId: c.id }, { itensGerados: { some: { contratoId: c.id } } }] },
            select: { id: true, numeroParcelasNovas: true, valorParcelaNova: true },
          }),
        ]);
        return {
          id: c.id,
          numero: c.numero,
          descricao: c.ativo?.descricao ?? 'Reembolso Parcelado',
          placa: c.ativo?.placa ?? null,
          encerradoEm: c.dataEncerramento?.toISOString() ?? null,
          parcelasNovadas: novadas._count._all,
          valorNominalNovado: cent(novadas._sum.valorNominal ?? null),
          acordosNovados: acordos.map((a) => ({ id: a.id, plano: `${a.numeroParcelasNovas}× ${formatCurrency(cent(a.valorParcelaNova))}` })),
        };
      }),
    );
    const faturasNovadas = await this.prisma.db.fatura.count({ where: { contaId: n.conta.id, status: 'NOVADA' } });

    // --- Contratos novos ---------------------------------------------------------
    const novo = async (
      papel: 'veiculo' | 'termo',
      c: (typeof n)['contratoTermo'] | (typeof n)['contratoVeiculo'],
      doc: (typeof n)['contratoVeiculo'] extends infer V ? (V extends { documentoAssinatura: infer D } ? D : null) : null,
    ) => {
      if (!c) return null;
      const parcelas = await this.prisma.db.parcela.findMany({ where: { contratoId: c.id, deletedAt: null }, orderBy: { numero: 'asc' } });
      const labels = parcelas.map((p) => parcelaParaApi(p).status);
      const pagas = labels.filter((l) => PARCELA_PAGA_LABELS.has(l)).length;
      const signatarios = (Array.isArray(doc?.signatarios) ? (doc!.signatarios as unknown as SignatarioResumo[]) : []).map((s) => ({
        papel: s.papel,
        nome: s.nome,
        visualizouEm: s.visualizouEm ?? null,
        assinouEm: s.assinouEm ?? null,
      }));
      return {
        papel,
        id: c.id,
        numero: c.numero,
        status: c.status.toLowerCase(),
        descricao: c.ativo?.descricao ?? (papel === 'termo' ? 'Termo de Regularização de Débitos' : 'Veículo'),
        placa: c.ativo?.placa ?? null,
        numeroParcelas: c.numeroParcelas,
        valorParcela: cent(c.valorParcelaInicial),
        valorTotal: cent(c.valorTotal),
        dataPrimeiraParcela: dataCalendarioUTC(c.dataPrimeiraParcela),
        periodicidade: c.periodicidade.toLowerCase(),
        cronogramaGerado: parcelas.length > 0,
        cronograma: {
          total: parcelas.length,
          pagas,
          vencidas: labels.filter((l) => l === 'Vencida').length,
          aVencer: labels.filter((l) => l === 'Em aberto' || l === 'Vence hoje').length,
          proximoVencimento: (() => { const prox = parcelas.find((p) => !p.status); return prox ? dataCalendarioUTC(prox.dataVencimento) : null; })(),
        },
        assinatura: doc
          ? { status: doc.status, simulado: doc.simulado, enviadoEm: doc.enviadoEm.toISOString(), concluidoEm: doc.concluidoEm?.toISOString() ?? null, motivoRecusa: doc.motivoRecusa, signatarios }
          : null,
      };
    };
    const docVeiculo = n.contratoVeiculo?.documentoAssinatura ?? null;
    const [contratoVeiculo, contratoTermo] = await Promise.all([
      novo('veiculo', n.contratoVeiculo, docVeiculo),
      // O instrumento é um só, anexado ao contrato do veículo — o Termo é
      // assinado no mesmo ato (doc 02 §7.7b).
      novo('termo', n.contratoTermo, docVeiculo),
    ]);

    // --- Recebimento inicial -----------------------------------------------------
    const recebimento = cent(n.recebimentoInicial);
    const recebimentoInicial = {
      valor: recebimento,
      cobrancaAsaasId: n.asaasChargeIdRecebimento,
      pagoEm: recebimento > 0 && n.status === 'ATIVO' ? n.dataAtivacao?.toISOString() ?? null : null,
      situacao:
        recebimento === 0 ? ('sem_recebimento' as const)
        : n.status === 'ATIVO' ? ('pago' as const)
        : n.status === 'AGUARDANDO_RECEBIMENTO' ? ('aguardando' as const)
        : n.status === 'EXPIRADO' ? ('expirado' as const)
        : ('pendente' as const),
    };

    // --- Trilha ------------------------------------------------------------------
    const [aprovacao, logs] = await Promise.all([
      this.prisma.db.aprovacao.findFirst({
        where: { referenciaTipo: 'novacao', referenciaId: n.id },
        orderBy: { createdAt: 'desc' },
        include: {
          solicitante: { select: { nome: true } },
          decisoes: { include: { usuario: { select: { nome: true } } }, orderBy: { createdAt: 'asc' } },
        },
      }),
      this.prisma.db.logAuditoria.findMany({ where: { entidade: 'novacao', entidadeId: n.id }, orderBy: { createdAt: 'asc' } }),
    ]);
    const usuariosLog = await this.prisma.db.usuario.findMany({
      where: { id: { in: [...new Set(logs.map((l) => l.usuarioId).filter((x): x is string => !!x))] } },
      select: { id: true, nome: true },
    });
    const nomeUsuario = (id: string | null) => usuariosLog.find((u) => u.id === id)?.nome ?? null;

    const trilha: EventoTrilha[] = [];
    const parcelaTxt = `${formatCurrency(cent(n.valorParcela))} (${sim?.frequencia ?? contratoVeiculo?.periodicidade ?? '—'})`;
    trilha.push({
      em: n.createdAt.toISOString(),
      titulo: 'Proposta de novação criada',
      por: n.operador.nome,
      detalhe: `${formatCurrency(cent(n.saldoVeiculo) + cent(n.saldoDemais))} reorganizados · parcela única ${parcelaTxt}${unico ? ' · contrato único' : ' · veículo + Termo'}${recebimento > 0 ? ` · recebimento inicial ${formatCurrency(recebimento)}` : ''}${n.observacao ? ` · ${n.observacao}` : ''}`,
    });
    if (aprovacao) {
      trilha.push({ em: aprovacao.createdAt.toISOString(), titulo: 'Enviada à Central de Aprovações', por: aprovacao.solicitante.nome, detalhe: aprovacao.resumo });
      const verbo = { APROVADA: 'aprovou', RECOMENDADA: 'recomendou a aprovação', REPROVADA: 'reprovou' } as Record<string, string>;
      for (const d of aprovacao.decisoes) {
        trilha.push({ em: d.createdAt.toISOString(), titulo: `${d.usuario.nome} ${verbo[d.decisao] ?? d.decisao.toLowerCase()}`, por: null, detalhe: d.parecer });
      }
    }
    if (n.contratoVeiculo) {
      trilha.push({
        em: n.contratoVeiculo.createdAt.toISOString(),
        titulo: unico ? `Contrato ${n.contratoVeiculo.numero} criado (contrato único)` : `Contratos ${n.contratoVeiculo.numero} (veículo) e ${n.contratoTermo?.numero ?? '—'} (Termo) criados`,
        por: null,
        detalhe: 'Aguardando assinatura — sem cronograma até a ativação (Regra 2: o cronograma nasce no dia zero)',
      });
    }
    if (docVeiculo) {
      trilha.push({
        em: docVeiculo.enviadoEm.toISOString(),
        titulo: docVeiculo.simulado ? 'Instrumento enviado para assinatura (simulado)' : 'Instrumento enviado para assinatura (ZapSign)',
        por: null,
        detalhe: `Signatários: ${(contratoVeiculo?.assinatura?.signatarios ?? []).map((s) => s.nome).join(', ') || '—'}`,
      });
      for (const s of contratoVeiculo?.assinatura?.signatarios ?? []) {
        if (s.assinouEm) trilha.push({ em: s.assinouEm, titulo: `${s.nome} assinou`, por: null, detalhe: null });
      }
      if (docVeiculo.status === 'recusado') trilha.push({ em: docVeiculo.concluidoEm?.toISOString() ?? null, titulo: 'Assinatura recusada', por: null, detalhe: docVeiculo.motivoRecusa });
    }
    for (const l of logs) {
      if (l.acao === ACAO_ENTRADA_A_MENOR) {
        const d = (l.depois as { valorRecebido?: number; valorEntrada?: number } | null) ?? {};
        trilha.push({
          em: l.createdAt.toISOString(),
          titulo: 'Recebimento inicial pago a menor — novação não ativada',
          por: null,
          detalhe: `Recebidos ${formatCurrency(d.valorRecebido ?? 0)} de ${formatCurrency(d.valorEntrada ?? 0)} · pagamento em parte só vale para fatura; tratar com o cliente`,
        });
      }
      if (l.acao === 'novacao_primeira_parcela_alterada') {
        const antes = (l.antes as { dataPrimeiraParcela?: string | null } | null)?.dataPrimeiraParcela ?? null;
        const depois = (l.depois as { dataPrimeiraParcela?: string; assinaturaReenviada?: boolean } | null) ?? null;
        trilha.push({
          em: l.createdAt.toISOString(),
          titulo: '1ª parcela alterada antes da assinatura',
          por: nomeUsuario(l.usuarioId),
          detalhe: `${antes ? `de ${this.diaBR(antes)} ` : ''}para ${depois?.dataPrimeiraParcela ? this.diaBR(depois.dataPrimeiraParcela) : '—'} · instrumento regenerado${depois?.assinaturaReenviada ? ' e reenviado' : ' (reenvio falhou — reenviar pela tela do contrato)'}`,
        });
      }
    }
    if (n.dataAssinatura) {
      trilha.push({
        em: n.dataAssinatura.toISOString(),
        titulo: 'Instrumento assinado por todos',
        por: null,
        detalhe: recebimento > 0 ? `Cobrança do recebimento inicial (${formatCurrency(recebimento)}) gerada no Asaas — o pagamento ativa a novação` : 'Sem recebimento inicial — ativação enfileirada',
      });
    }
    if (n.dataAtivacao) {
      trilha.push({
        em: n.dataAtivacao.toISOString(),
        titulo: 'Novação ativada',
        por: null,
        detalhe: `${origens.length} contrato(s) de origem encerrado(s) por novação, ${origens.reduce((s, o) => s + o.parcelasNovadas, 0)} parcela(s) e ${faturasNovadas} fatura(s) extintas, ${origens.reduce((s, o) => s + o.acordosNovados.length, 0)} acordo(s) absorvido(s); cronograma(s) do(s) contrato(s) novo(s) gerado(s)`,
      });
    }
    if (n.status === 'CANCELADO') trilha.push({ em: n.updatedAt.toISOString(), titulo: 'Novação cancelada', por: null, detalhe: n.observacao });
    if (n.status === 'EXPIRADO') trilha.push({ em: n.updatedAt.toISOString(), titulo: 'Novação expirada', por: null, detalhe: 'O recebimento inicial venceu sem pagamento — os contratos novos foram cancelados; simule de novo (o saldo de origem seguiu acumulando mora)' });

    return {
      id: n.id,
      status: n.status.toLowerCase(),
      contaId: n.conta.id,
      titular: n.conta.titular,
      criadaEm: n.createdAt.toISOString(),
      criadaPor: n.operador.nome,
      observacao: n.observacao,
      dataBase: snap?.dataBase ?? null,
      contratoUnico: unico,
      saldoVeiculo: cent(n.saldoVeiculo),
      saldoDemais: cent(n.saldoDemais),
      valorParcela: cent(n.valorParcela),
      recebimentoInicial,
      // Termos escolhidos pelo operador na proposta (centavos; datas 'YYYY-MM-DD').
      termos: snap?.dto
        ? {
            prazoMeses: snap.dto.prazoMeses ?? null,
            numeroParcelasVeiculo: snap.dto.numeroParcelasVeiculo ?? null,
            frequencia: snap.dto.frequencia ?? sim?.frequencia ?? null,
            desconto: snap.dto.desconto ?? 0,
            acrescimo: snap.dto.acrescimo ?? 0,
            acrescimoMotivo: snap.dto.acrescimoMotivo ?? null,
            trocaAtivoId: snap.dto.trocaAtivoId ?? null,
            dataPrimeiraParcela: sim?.dataPrimeiraParcela ?? snap.dto.dataPrimeiraParcela ?? null,
          }
        : null,
      // Simulação congelada (números do servidor na data-base) — mesma forma da
      // prévia na ficha do titular (SimulacaoNovacao).
      simulacao: sim,
      origens,
      faturasNovadas,
      contratoVeiculo,
      contratoTermo,
      aprovacao: aprovacao
        ? {
            id: aprovacao.id,
            status: aprovacao.status,
            resumo: aprovacao.resumo,
            solicitante: aprovacao.solicitante.nome,
            solicitadoEm: aprovacao.createdAt.toISOString(),
            decisoes: aprovacao.decisoes.map((d) => ({ usuario: d.usuario.nome, decisao: d.decisao, parecer: d.parecer, em: d.createdAt.toISOString() })),
          }
        : null,
      dataAssinatura: n.dataAssinatura?.toISOString() ?? null,
      dataAtivacao: n.dataAtivacao?.toISOString() ?? null,
      trilha: [...trilha].sort((a, b) => (a.em ?? '9999').localeCompare(b.em ?? '9999')),
    };
  }

  private diaBR(iso: string): string {
    const dia = iso.length === 10 ? iso : new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    return dia.split('-').reverse().join('/');
  }
}

// Signatário como gravado em DocumentoAssinatura.signatarios (assinatura.service).
interface SignatarioResumo {
  papel: string;
  nome: string;
  visualizouEm?: string;
  assinouEm?: string;
}

const PARCELA_PAGA_LABELS = new Set(['Paga', 'Paga em atraso', 'Paga antecipada']);
