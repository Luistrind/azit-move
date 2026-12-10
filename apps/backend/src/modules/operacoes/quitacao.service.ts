import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { anteciparParcela, anteciparParcelaComponentes, ehSemanaInicial, centavosParaReaisString, dataCalendarioUTC, DIA_MS, fatorValorPorFrequencia, inicioHojeBrasilUTC } from '@azit/utils';
import { PrismaService } from '../../database/prisma.service';
import { cumprirAcordosSePagos } from './acordo-cumprimento';
import { CatalogoFonteService, ParametrosCatalogoCompraParcelada } from '../catalogo/catalogo-fonte.service';
import { ContaFaturaService } from '../faturamento/conta-fatura.service';

// Fatura AZIT já disponível (FECHADA) que fica FORA da quitação (doc 02 §32.12
// item 12, opção A — decisão Luís 28/11): é paga pela página da fatura, no valor
// do dia; o contrato encerra quando ela for paga (baixa da conta, §5.2).
export interface FaturaForaDaQuitacao {
  faturaId: string;
  numero: number;
  vencimento: string; // AAAA-MM-DD
  parcelas: string[]; // display das parcelas deste contrato nela
  valorHoje: number | null; // centavos — total da fatura hoje (o da página); null = não consegui calcular
}

const reais = (c: number) => centavosParaReaisString(c);
const cent = (d: Prisma.Decimal | null): number =>
  d !== null ? Math.round(Number(d.toString()) * 100) : 0;
const frac = (d: Prisma.Decimal | null | undefined): number =>
  d !== null && d !== undefined ? Number(d.toString()) : 0;

// 6.6 — Quitação antecipada (Doc 2 §7.4; fórmula da planilha do Vicente, 11/07/2026).
// Cada parcela em aberto separa em CR (comissão recorrente) e PS (capital + remuneração):
//   VP = CR/(1+dcr)^dias + PS/(1+dps)^dias, com d = (1+taxaMensal)^(1/30) − 1 (taxa diária) —
//   a conta vive em @azit/utils (valorPresenteMensal / anteciparParcela*), nunca aqui (Regra 16).
// dcr = taxaDescontoAntecipacaoCR da versão de parâmetros (default 20% a.m. — serviço
// distante "isenta" na prática); dps = TR do contrato (a mesma da precificação).
// Contrato sem versão de parâmetros (legado/crédito avulso): CR = 0 e taxa única
// taxaDescontoQuitacao — comportamento anterior preservado.
@Injectable()
export class QuitacaoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalogoFonte: CatalogoFonteService,
    // Valor do dia da fatura que fica de fora (o MESMO da página do cliente).
    private readonly contaFatura?: ContaFaturaService,
  ) {}

  private hojeUTC(): Date {
    return inicioHojeBrasilUTC();
  }

  // `avaliacao`: só para AVALIAR o contrato (valor presente da carteira, doc 02 §27.8),
  // sem a trava da fatura Pix — ela protege a EXECUÇÃO da quitação, não a conta.
  private async carregar(contratoId: string, parcelaIds?: string[], opts?: { avaliacao?: boolean }) {
    const contrato = await this.prisma.db.contratoCredito.findFirst({
      where: { id: contratoId },
      select: {
        id: true,
        contaId: true,
        taxaDescontoQuitacao: true,
        periodicidade: true,
        catalogoVersaoRef: true,
        semanasIniciais: true,
      },
    });
    if (!contrato) {
      throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Contrato não encontrado' });
    }
    const where: Prisma.ParcelaWhereInput = { contratoId, status: null, acordoId: null };
    if (parcelaIds?.length) where.id = { in: parcelaIds };
    let parcelas = await this.prisma.db.parcela.findMany({
      where,
      orderBy: { numero: 'asc' },
    });

    // Fatura Azit F2 (doc 02 §32.12 item 12): parcela que está numa fatura do
    // modelo AZIT já disponível (FECHADA) NÃO é antecipada por aqui — a quitação
    // gravaria a fatura PAGA por cima do Pix parcial. Opção A (Luís, 28/11): ela
    // FICA DE FORA — a simulação mostra a fatura e o valor do dia, a quitação leva
    // as demais e o contrato encerra quando a fatura for paga pela página. Antes
    // (15/11) a simulação inteira era recusada: com o Pix ligado, quase nenhum
    // cliente conseguia simular (caso Marcos 202509005, fatura #65).
    const faturaIds = [...new Set(parcelas.map((p) => p.faturaId).filter((x): x is string => !!x))];
    const faturasPix = faturaIds.length
      ? await this.prisma.db.fatura.findMany({ where: { id: { in: faturaIds }, modeloEncargo: 'AZIT', status: 'FECHADA' }, orderBy: { dataVencimento: 'asc' }, select: { id: true, numero: true, dataVencimento: true } })
      : [];
    let faturasFora: FaturaForaDaQuitacao[] = [];
    if (faturasPix.length && !opts?.avaliacao) {
      const idsPix = new Set(faturasPix.map((f) => f.id));
      const presas = parcelas.filter((p) => p.faturaId && idsPix.has(p.faturaId));
      if (parcelaIds?.length) {
        // Seleção EXPLÍCITA de parcela já faturada: recusa (não é "deixar de fora" em silêncio).
        const ds = presas.map((p) => p.display);
        throw new UnprocessableEntityException({
          erro: 'parcela_em_fatura_pix_sob_demanda',
          mensagem:
            `${ds.length === 1 ? `A parcela ${ds[0]} está` : `As parcelas ${ds.join(', ')} estão`} em fatura já disponível para pagamento por Pix (${faturasPix.map((f) => `#${f.numero}`).join(', ')}). ` +
            'Essa fatura é paga pela página da fatura, no valor do dia (o que já foi pago em parte é considerado).',
        });
      }
      parcelas = parcelas.filter((p) => !(p.faturaId && idsPix.has(p.faturaId)));
      const hojePorFatura = await this.valorHojeDasFaturas(contrato.contaId, faturasPix.map((f) => f.id));
      faturasFora = faturasPix.map((f) => ({
        faturaId: f.id,
        numero: f.numero,
        vencimento: dataCalendarioUTC(f.dataVencimento), // coluna de data: dia-calendário gravado em UTC
        parcelas: presas.filter((p) => p.faturaId === f.id).map((p) => p.display),
        valorHoje: hojePorFatura.get(f.id) ?? null,
      }));
    }

    // Versão de parâmetros congelada na simulação que originou o contrato
    // (direto ou como membro do pacote da proposta).
    const proposta = await this.prisma.db.proposta.findFirst({
      where: {
        OR: [{ contratoGeradoId: contratoId }, { contratosPacote: { some: { id: contratoId } } }],
      },
      select: { simulacao: { select: { parametroVersao: true } } },
    });
    const versao = proposta?.simulacao?.parametroVersao ?? null;

    // F4 (Catálogo): antecipação POR COMPONENTE com taxas/isenções da versão
    // CONGELADA na contratação (snapshot — nunca a vigente).
    // Snapshot: só contratos que NASCERAM do catálogo (referência congelada na
    // formalização) usam as regras por componente — legados seguem o caminho antigo.
    let cat: ParametrosCatalogoCompraParcelada | null = null;
    if (contrato.catalogoVersaoRef) {
      cat = await this.catalogoFonte.compraParceladaPorRef(contrato.catalogoVersaoRef);
      // Homologação 04/08: o desconto da proteção por antecipação pertence ao
      // produto PROTEÇÃO VEICULAR, não à CP — se o produto PV definir a taxa,
      // ela prevalece sobre a chave legada congelada na versão da CP.
      if (cat) {
        const pv = await this.catalogoFonte.protecaoVeicular();
        const taxaPv = pv?.parametros.taxaDescontoProtecaoAntecipacao;
        if (typeof taxaPv === 'number') cat.taxaDescontoProtecao = taxaPv;
      }
    }

    // Contrato NOVADO (F4 novação, 15/09): a ref congelada é própria
    // ({nv:1, protS, crP, dcr, taxaM}) — discrimina CR × principal como a
    // venda (CR desconta a dcr; principal — proteção inclusa — à taxa da
    // novação). compraParceladaPorRef devolve null para ela (sem variante).
    let refNv: { nv?: number; crP?: number; dcr?: number; taxaM?: number } | null = null;
    if (!cat && contrato.catalogoVersaoRef) {
      try {
        const parsed = JSON.parse(contrato.catalogoVersaoRef) as { nv?: number; crP?: number; dcr?: number; taxaM?: number };
        if (parsed.nv) refNv = parsed;
      } catch { /* ref de outro formato */ }
    }

    let taxaCR: number;
    let taxaPS: number;
    let crPorParcela: number; // centavos — componente CR embutido em cada parcela
    if (refNv) {
      taxaCR = refNv.dcr ?? 0.2;
      taxaPS = refNv.taxaM ?? frac(contrato.taxaDescontoQuitacao);
      crPorParcela = Math.max(0, Math.round(refNv.crP ?? 0));
    } else if (versao) {
      taxaCR = frac(versao.taxaDescontoAntecipacaoCR);
      taxaPS = frac(versao.taxaMensal); // TR
      const fator =
        contrato.periodicidade === 'SEMANAL'
          ? frac(versao.fatorPrecificacaoSemanal)
          : contrato.periodicidade === 'QUINZENAL'
            ? frac(versao.fatorPrecificacaoQuinzenal)
            : 1;
      crPorParcela = fator > 0 ? Math.round(cent(versao.comissaoRecorrente) / fator) : 0;
    } else {
      // Legado: taxa única, sem decomposição de CR.
      taxaCR = 0;
      taxaPS = frac(contrato.taxaDescontoQuitacao);
      crPorParcela = 0;
    }
    return { contrato, parcelas, taxaCR, taxaPS, crPorParcela, cat, faturasFora };
  }

  // Total de hoje de cada fatura AZIT pelo motor da conta — o número da página.
  private async valorHojeDasFaturas(contaId: string, ids: string[]): Promise<Map<string, number>> {
    const r = new Map<string, number>();
    if (!this.contaFatura || !ids.length) return r;
    try {
      const conta = await this.contaFatura.carregar(contaId);
      for (const x of this.contaFatura.projetar(conta).faturas) if (ids.includes(x.id)) r.set(x.id, x.totalHoje);
    } catch {
      /* sem o valor do dia a simulação segue; a tela manda conferir na página */
    }
    return r;
  }

  async simular(contratoId: string, parcelaIds?: string[], opts?: { avaliacao?: boolean }) {
    const { contrato, parcelas, taxaCR, taxaPS, crPorParcela, cat, faturasFora } = await this.carregar(contratoId, parcelaIds, opts);
    const hoje = this.hojeUTC();

    // Liquidação TOTAL = todas as parcelas em aberto do contrato estão na seleção
    // — as da fatura que fica de fora (opção A) contam como incluídas: o contrato
    // encerra quando ela for paga, e as isenções da liquidação valem.
    const totalEmAberto = await this.prisma.db.parcela.count({
      where: { contratoId, status: null, acordoId: null },
    });
    const foraDaQuitacao = faturasFora.reduce((n, f) => n + f.parcelas.length, 0);
    const liquidacaoTotal = parcelas.length > 0 && parcelas.length + foraDaQuitacao === totalEmAberto;

    let valorNominalTotal = 0;
    let valorQuitacao = 0;
    let comissaoIsentada = 0;
    let protecaoIsentada = 0;

    const freqApi = contrato.periodicidade === 'SEMANAL' ? 'semanal' : contrato.periodicidade === 'QUINZENAL' ? 'quinzenal' : 'mensal';
    const detalhe = parcelas.map((p) => {
      const dias = Math.max(0, Math.floor((p.dataVencimento.getTime() - hoje.getTime()) / DIA_MS));
      const vf = cent(p.valorNominal);
      valorNominalTotal += vf;

      // Campanha (doc 02 §4-A.3 regra 7, Luís 10/12): semana de valor fixo
      // ainda não vencida entra pelo valor CHEIO — sem desconto nem isenção.
      if (ehSemanaInicial(p.numero, contrato.semanasIniciais)) {
        valorQuitacao += vf;
        return { id: p.id, display: p.display, valorNominal: vf, valorPresente: vf, diasAteVencimento: dias, componentes: null };
      }

      if (cat) {
        // F4 — por componente (bem / comissão / proteção) com as regras da versão.
        const fatorValor = fatorValorPorFrequencia(freqApi);
        const comissao = Math.round(cat.comissaoRecorrenteMensal / fatorValor);
        const protecao = this.catalogoFonte.protecaoPorPeriodo(cat.protecaoSemanal, freqApi);
        const r = anteciparParcelaComponentes({
          valorNominal: vf,
          componenteComissao: comissao,
          componenteProtecao: protecao,
          dias,
          taxaDescontoBem: cat.taxaDescontoBem,
          taxaDescontoComissao: cat.taxaDescontoComissao,
          taxaDescontoProtecao: cat.taxaDescontoProtecao,
          isentarComissao: liquidacaoTotal && cat.isencaoComissaoLiquidacao && dias > 0,
          isentarProtecao: liquidacaoTotal && cat.isencaoProtecaoLiquidacao && dias > 0,
        });
        valorQuitacao += r.valorPresente;
        if (liquidacaoTotal && dias > 0) {
          if (cat.isencaoComissaoLiquidacao) comissaoIsentada += comissao;
          if (cat.isencaoProtecaoLiquidacao) protecaoIsentada += protecao;
        }
        return {
          id: p.id,
          display: p.display,
          valorNominal: vf,
          valorPresente: r.valorPresente,
          diasAteVencimento: dias,
          componentes: {
            bem: r.bemNominal,
            bemPresente: r.bemPresente,
            comissao,
            comissaoCobrada: r.comissaoCobrada,
            protecao,
            protecaoCobrada: r.protecaoCobrada,
          },
        };
      }

      const { valorPresente: vp } = anteciparParcela({
        valorNominal: vf,
        componenteCR: crPorParcela,
        dias,
        taxaDescontoCR: taxaCR,
        taxaDescontoPS: taxaPS,
      });
      valorQuitacao += vp;
      return { id: p.id, display: p.display, valorNominal: vf, valorPresente: vp, diasAteVencimento: dias, componentes: null };
    });
    return {
      fonte: cat ? ('catalogo' as const) : ('parametros' as const),
      liquidacaoTotal,
      faturasForaDaQuitacao: faturasFora,
      comissaoIsentada,
      protecaoIsentada,
      parcelas: detalhe,
      valorNominalTotal,
      valorQuitacao,
      desconto: valorNominalTotal - valorQuitacao,
    };
  }

  async quitar(contratoId: string, parcelaIds?: string[], usuarioId?: string) {
    const sim = await this.simular(contratoId, parcelaIds);
    if (sim.parcelas.length === 0 && sim.faturasForaDaQuitacao.length) {
      throw new UnprocessableEntityException({
        erro: 'so_resta_fatura_pix',
        mensagem: `Só resta a fatura ${sim.faturasForaDaQuitacao.map((f) => `#${f.numero}`).join(', ')}, já disponível para pagamento por Pix — ela é paga pela página da fatura, e o contrato encerra quando for paga.`,
      });
    }
    if (sim.parcelas.length === 0) {
      throw new UnprocessableEntityException({
        erro: 'nada_a_quitar',
        mensagem: 'Não há parcelas em aberto para quitar',
      });
    }
    const hoje = new Date();
    await this.prisma.db.$transaction(async (tx) => {
      for (const p of sim.parcelas) {
        await tx.parcela.update({
          where: { id: p.id },
          data: { status: 'PAGA_ANTECIPADA', dataPagamento: hoje, valorPago: reais(p.valorPresente) },
        });
        await tx.recebivel.updateMany({
          where: { parcelaId: p.id },
          data: { status: 'REALIZADO', dataRealizada: hoje, valorRealizado: reais(p.valorNominal) },
        });
        const parcela = await tx.parcela.findUnique({ where: { id: p.id }, select: { faturaId: true } });
        if (parcela?.faturaId) {
          await tx.fatura.update({
            where: { id: parcela.faturaId },
            data: { status: 'PAGA', dataPagamento: hoje, valorPago: reais(p.valorPresente) },
          });
        }
      }
      // Quitação total -> contrato Quitado (aguardando transferência).
      const restantes = await tx.parcela.count({ where: { contratoId, status: null, acordoId: null } });
      if (restantes === 0) {
        await tx.contratoCredito.update({
          where: { id: contratoId },
          data: { status: 'ENCERRADO', motivoEncerramento: 'QUITACAO', dataEncerramento: hoje },
        });
      }
    });
    // Acordo CUMPRIDO se a antecipação fechou o plano (doc 02 §5.4, 07/09).
    await cumprirAcordosSePagos(this.prisma.db, [contratoId]);
    // Auditoria: quitação/antecipação é evento sensível (reunião 13/07).
    await this.prisma.db.logAuditoria.create({
      data: {
        usuarioId,
        acao: 'quitacao_antecipada',
        entidade: 'contrato',
        entidadeId: contratoId,
        depois: {
          quitadas: sim.parcelas.length,
          valorNominalTotal: sim.valorNominalTotal,
          valorQuitacao: sim.valorQuitacao,
          parcelas: sim.parcelas.map((p) => p.id),
          faturasForaDaQuitacao: sim.faturasForaDaQuitacao.map((f) => ({ numero: f.numero, parcelas: f.parcelas, valorHoje: f.valorHoje })),
        },
      },
    });
    return { quitadas: sim.parcelas.length, valorQuitacao: sim.valorQuitacao };
  }
}
