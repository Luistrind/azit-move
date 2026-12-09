import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AcordoNovacao,
  ComponenteNovacao,
  ComposicaoCoberta,
  decomporSaldoNovacao,
  depreciacaoTroca,
  valorTrocaDepreciado,
  diaBrasil,
  dataCalendarioUTC,
  dataHojeBrasil,
  diasAtrasoCalendario,
  FrequenciaNovacao,
  inicioHojeBrasilUTC,
  somarDiasISO,
  precificarNovacao,
  ProdutoNovacao,
  DIA_MS,
  DIAS_POR_PERIODO,
  fatorValorPorFrequencia,
} from '@azit/utils';
import { PrismaService } from '../../database/prisma.service';
import { CatalogoFonteService } from '../catalogo/catalogo-fonte.service';
import { ContaFaturaService } from '../faturamento/conta-fatura.service';
import { FipeService } from '../fipe/fipe.service';

const cent = (d: Prisma.Decimal | null): number =>
  d !== null ? Math.round(Number(d.toString()) * 100) : 0;
const frac = (d: Prisma.Decimal | null | undefined): number =>
  d !== null && d !== undefined ? Number(d.toString()) : 0;

// ============================================================
// NOVAÇÃO — F1: montador da decomposição do saldo por produto.
//
// Este service monta o retrato REAL da conta (parcelas em aberto, itens de
// fatura discriminados, acordos com cobertura e snapshot) e delega TODO o
// cálculo ao motor puro de @azit/utils (novacao.ts) — A7 passos 1–2 do doc
// docs/novacao-adaptacoes-azit-2026-09.md. O resultado separa:
//   parteVeiculo (insumo do Contrato 1 — novação do veículo) ×
//   demaisProdutos (insumo do Contrato 2 — Termo de Regularização de Débitos).
//
// Classificação por produto:
//   - parcela de item VENDA em contrato COM ativo → veículo; a proteção
//     EMBUTIDA na parcela (ItemFatura SERVICO da mesma parcela) sai da parte
//     do veículo e entra como seguro;
//   - parcela de item VENDA em contrato SEM ativo → reembolso (doc 02 §19);
//   - parcela de item ACORDO → saldo em aberto do plano daquele acordo;
//   - ItemFatura sem parcela (proteção recorrente, intermediária, encargo) em
//     fatura vencida não paga → seguro / veículo / outro.
//
// Taxa de valor presente do futuro (taxa do contrato de ORIGEM):
//   - contrato do catálogo: taxaMensal (TR) da versão congelada na simulação;
//   - legado: taxaDescontoQuitacao; RP sem versão: encargo mensal do produto
//     reembolso no Catálogo; acordo: encargo mensal congelado no snapshot.
// ============================================================
// Troca de veículo congelada no snapshot (F3; depreciação 09/12). entraValor/
// saiValor são os valores CONSIDERADOS (entra = FIPE 100%; sai = FIPE × %).
export interface TrocaNovacao {
  ativoEntraId: string; entraDescricao: string; entraValor: number;
  ativoSaiId: string; saiDescricao: string; saiValor: number; ajuste: number;
  entraFipe?: { valor: number; referencia: string; modelo: string; codigo: string };
  saiFipe?: { valor: number; referencia: string; modelo: string; codigo: string };
  depreciacao?: { entrega: string; simulacao: string; mesesCompletos: number; faixa: string; percentual: number };
}

@Injectable()
export class NovacaoDecomposicaoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalogoFonte: CatalogoFonteService,
    // Fatura Azit F2 (doc 02 §32.12 item 12): saldo do motor por item/parcela.
    private readonly contaFatura: ContaFaturaService,
    // Troca de veículo (doc 02 §7.7b, 09/12): FIPE do mês dos dois carros.
    private readonly fipe: FipeService,
  ) {}

  // Taxa mensal de origem + comissão recorrente POR PARCELA congelada, por
  // contrato (mesma hierarquia da quitação §7.4 — parametroVersao da simulação
  // que originou; CR por parcela = comissaoRecorrente ÷ fator de precificação).
  private async taxaOrigemPorContrato(
    contratos: {
      id: string;
      ativoId: string | null;
      periodicidade: 'SEMANAL' | 'QUINZENAL' | 'MENSAL';
      taxaDescontoQuitacao: Prisma.Decimal | null;
      catalogoVersaoRef: string | null;
    }[],
  ): Promise<Map<string, { taxa: number; crPorParcela: number }>> {
    const infos = new Map<string, { taxa: number; crPorParcela: number }>();
    let taxaReembolsoCatalogo: number | null | undefined;
    for (const c of contratos) {
      // Contrato NOVADO (ref {nv:1, crP, taxaM}): taxa e CR congeladas na
      // própria ref — uma SEGUNDA novação/decomposição exclui a CR dele igual.
      if (c.catalogoVersaoRef) {
        try {
          const ref = JSON.parse(c.catalogoVersaoRef) as { nv?: number; crP?: number; taxaM?: number; legado?: number };
          // Contrato MIGRADO do legado (ref {legado:1}) — decisão Luís 02/10
          // (doc 02 §26.12): a parcela antiga carrega uma taxa embutida maior.
          // SÓ para migrados: de cada parcela futura sai a comissão recorrente
          // da Novação (R$ 799,96/mês → R$ 199,99 na semanal) e o restante vem a
          // valor presente pela TAXA DA NOVAÇÃO. Seguro e taxa do Asaas já estão
          // fora da parcela migrada (§26.10).
          if (ref.legado && c.ativoId) {
            const nv = await this.catalogoFonte.novacao();
            const fatorValor = fatorValorPorFrequencia(c.periodicidade);
            infos.set(c.id, {
              taxa: nv?.taxaMensal ?? frac(c.taxaDescontoQuitacao),
              crPorParcela: nv ? Math.max(0, Math.round(nv.comissaoRecorrenteMensal / fatorValor)) : 0,
            });
            continue;
          }
          if (ref.nv) {
            infos.set(c.id, {
              taxa: ref.taxaM ?? frac(c.taxaDescontoQuitacao),
              crPorParcela: Math.max(0, Math.round(ref.crP ?? 0)),
            });
            continue;
          }
        } catch { /* ref de outro formato → hierarquia normal */ }
      }
      const proposta = await this.prisma.db.proposta.findFirst({
        where: { OR: [{ contratoGeradoId: c.id }, { contratosPacote: { some: { id: c.id } } }] },
        select: {
          simulacao: {
            select: {
              parametroVersao: {
                select: {
                  taxaMensal: true,
                  comissaoRecorrente: true,
                  fatorPrecificacaoSemanal: true,
                  fatorPrecificacaoQuinzenal: true,
                },
              },
            },
          },
        },
      });
      const versao = proposta?.simulacao?.parametroVersao ?? null;
      let taxa = frac(versao?.taxaMensal);
      if (taxa <= 0) taxa = frac(c.taxaDescontoQuitacao);
      if (taxa <= 0 && !c.ativoId) {
        // RP sem versão congelada: encargo mensal do produto reembolso.
        if (taxaReembolsoCatalogo === undefined) {
          taxaReembolsoCatalogo = (await this.catalogoFonte.reembolsoParcelado())?.encargoMensal ?? null;
        }
        taxa = taxaReembolsoCatalogo ?? 0;
      }
      // CR embutida por parcela (A4.1) — só contratos nascidos da simulação;
      // legado sem versão: 0 (sem decomposição de CR, mesmo caminho da quitação).
      let crPorParcela = 0;
      if (versao) {
        const fator =
          c.periodicidade === 'SEMANAL'
            ? frac(versao.fatorPrecificacaoSemanal)
            : c.periodicidade === 'QUINZENAL'
              ? frac(versao.fatorPrecificacaoQuinzenal)
              : 1;
        crPorParcela = fator > 0 ? Math.round(cent(versao.comissaoRecorrente) / fator) : 0;
      }
      infos.set(c.id, { taxa, crPorParcela });
    }
    return infos;
  }

  async decomporConta(contaId: string) {
    const conta = await this.prisma.db.conta.findFirst({
      where: { id: contaId },
      select: {
        id: true,
        titularId: true,
        titular: { select: { nome: true } },
        contratosCredito: {
          select: {
            id: true,
            numero: true,
            ativoId: true,
            status: true,
            periodicidade: true,
            taxaMultaAtraso: true,
            taxaJurosAtraso: true,
            taxaDescontoQuitacao: true,
            catalogoVersaoRef: true,
            ativo: { select: { descricao: true } },
          },
        },
      },
    });
    if (!conta) {
      throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Conta não encontrada' });
    }
    const hoje = inicioHojeBrasilUTC();
    const contratos = conta.contratosCredito;
    const porContrato = new Map(contratos.map((c) => [c.id, c]));
    const infoOrigem = await this.taxaOrigemPorContrato(contratos);

    // --- 1. Parcelas EM ABERTO de todos os contratos da conta, com item de
    // origem e composição discriminada da fatura (PRINCIPAL × SERVICO).
    const parcelas = await this.prisma.db.parcela.findMany({
      where: { contratoId: { in: contratos.map((c) => c.id) }, status: null },
      orderBy: { dataVencimento: 'asc' },
      select: {
        id: true,
        contratoId: true,
        display: true,
        valorNominal: true,
        dataVencimento: true,
        faturaId: true,
        acordoId: true, // coberta por acordo → NÃO é componente direto
        itemContratado: { select: { origem: true, acordoOrigemId: true, descricao: true } },
        itensFatura: { select: { tipo: true, valor: true } },
      },
    });

    // Parcela (e item sem parcela) de fatura do modelo AZIT: o componente entra
    // pelo SALDO do motor e com o encargo do motor (multa única já paga não volta;
    // atualização só desde o último pagamento). Sem isto a novação cobrava de
    // novo o que um pagamento em parte já tinha quitado.
    const azit = await this.contaFatura.saldosEmAberto(contaId);

    const componentes: ComponenteNovacao[] = [];
    // Parcelas em aberto dos planos de acordo, agrupadas por acordo.
    const abertasPorAcordo = new Map<string, ComponenteNovacao[]>();

    const situacaoDe = (venc: Date): { situacao: 'vencido' | 'futuro'; dias: number } => {
      const atraso = diasAtrasoCalendario(venc, hoje);
      if (atraso > 0) return { situacao: 'vencido', dias: atraso };
      return { situacao: 'futuro', dias: Math.max(0, Math.round((venc.getTime() - hoje.getTime()) / DIA_MS)) };
    };

    for (const p of parcelas) {
      if (p.acordoId) continue; // coberta por acordo: entra pela explosão do acordo
      const c = porContrato.get(p.contratoId)!;
      const { situacao, dias } = situacaoDe(p.dataVencimento);
      const saldoMotor = azit.porParcela.get(p.id);
      if (saldoMotor && saldoMotor.total === 0) continue; // nada a novar desta parcela
      // Encargo do motor só vale para o vencido (o futuro é trazido a valor presente).
      const encargoMotor = (valor: number) => (saldoMotor && situacao === 'vencido' ? { encargoCalculado: valor } : {});
      const base = {
        contratoId: p.contratoId,
        faturaId: p.faturaId ?? undefined,
        situacao,
        dias,
        taxaMultaPercent: frac(c.taxaMultaAtraso),
        taxaJurosMensalPercent: frac(c.taxaJurosAtraso),
        taxaVpMensal: infoOrigem.get(p.contratoId)?.taxa ?? 0,
      };

      if (p.itemContratado.origem === 'ACORDO' && p.itemContratado.acordoOrigemId) {
        const grupo = abertasPorAcordo.get(p.itemContratado.acordoOrigemId) ?? [];
        grupo.push({ ...base, produto: 'outro', origem: `Parcela ${p.display} do acordo`, valorNominal: saldoMotor ? saldoMotor.saldoNominal : cent(p.valorNominal), ...encargoMotor(saldoMotor?.encargo ?? 0) });
        abertasPorAcordo.set(p.itemContratado.acordoOrigemId, grupo);
        continue;
      }

      const nominal = saldoMotor ? saldoMotor.saldoNominal : cent(p.valorNominal);
      if (!c.ativoId) {
        componentes.push({ ...base, produto: 'reembolso', origem: `Reembolso ${p.display} · ${c.numero}`, valorNominal: nominal, ...encargoMotor(saldoMotor?.encargo ?? 0) });
        continue;
      }
      // Veículo — proteção embutida (ItemFatura SERVICO da parcela) sai como seguro.
      // Fatura AZIT: cada parte pelo que FALTA dela (a cascata quita a proteção primeiro).
      const servico = p.itensFatura.filter((i) => i.tipo === 'SERVICO').reduce((s, i) => s + cent(i.valor), 0);
      const protecao = saldoMotor ? saldoMotor.saldoProtecao : Math.min(Math.max(0, servico), nominal);
      const encargoProtecao = saldoMotor ? saldoMotor.itens.filter((i) => i.grupo === 'PROTECAO').reduce((s, i) => s + i.multa + i.atualizacao, 0) : 0;
      if (nominal - protecao > 0 || !saldoMotor) {
        componentes.push({
          ...base,
          produto: 'veiculo',
          origem: `Parcela ${p.display} · ${c.ativo?.descricao ?? c.numero}`,
          valorNominal: nominal - protecao,
          // A4.1: a CR embutida (congelada na origem) sai do FUTURO no motor.
          comissaoEmbutida: infoOrigem.get(p.contratoId)?.crPorParcela ?? 0,
          ...encargoMotor((saldoMotor?.encargo ?? 0) - encargoProtecao),
        });
      }
      if (protecao > 0) {
        componentes.push({ ...base, produto: 'seguro', origem: `Proteção veicular · ${p.display}`, valorNominal: protecao, ...encargoMotor(encargoProtecao) });
      }
    }

    // --- 2. Itens de fatura SEM parcela (proteção recorrente, intermediária,
    // encargo) em faturas vencidas não pagas: dívida real fora das parcelas.
    // RENEGOCIADA entra TAMBÉM: o acordo cobre só PARCELAS — o item de serviço
    // sem parcela da fatura renegociada não foi coberto por acordo nenhum e
    // segue devido (gap do produto Acordo sinalizado ao Luís em 13/09; sem
    // risco de dupla contagem enquanto o acordo não cobrir serviços).
    const faturasVencidas = await this.prisma.db.fatura.findMany({
      where: { contaId, status: { in: ['ABERTA', 'FECHADA', 'RENEGOCIADA'] }, dataVencimento: { lt: hoje } },
      select: {
        id: true,
        numero: true,
        dataVencimento: true,
        itensFatura: { where: { parcelaId: null }, select: { id: true, tipo: true, descricao: true, valor: true } },
      },
    });
    for (const f of faturasVencidas) {
      const dias = diasAtrasoCalendario(f.dataVencimento, hoje);
      for (const i of f.itensFatura) {
        const produto: ProdutoNovacao =
          i.tipo === 'SERVICO' ? 'seguro' : i.tipo === 'INTERMEDIARIA' ? 'veiculo' : 'outro';
        // Fatura AZIT: o item sem parcela entra pelo saldo do motor — a cascata
        // costuma já tê-lo quitado num pagamento em parte (aí não entra).
        const itemMotor = azit.faturaIds.has(f.id) ? azit.semParcela.find((x) => x.itemId === i.id) : undefined;
        if (itemMotor && itemMotor.saldo + itemMotor.multa + itemMotor.atualizacao === 0) continue;
        componentes.push({
          origem: `${i.descricao} · fatura ${f.numero}`,
          produto,
          faturaId: f.id,
          valorNominal: itemMotor ? itemMotor.saldo : cent(i.valor),
          situacao: 'vencido',
          dias,
          ...(itemMotor ? { encargoCalculado: itemMotor.multa + itemMotor.atualizacao } : {}),
        });
      }
    }

    // --- 3. Acordos da conta com plano gerado (ATIVO — e CUMPRIDO, que pode ser
    // referenciado por acordo posterior que cobriu parcelas dele).
    const acordosDb = await this.prisma.db.acordo.findMany({
      where: { contaId, status: { in: ['ATIVO', 'CUMPRIDO'] } },
      select: {
        id: true,
        status: true,
        snapshotJson: true,
        itensGerados: { select: { valor: true } },
        parcelasCobertas: {
          select: {
            display: true,
            valorNominal: true,
            contratoId: true,
            itemContratado: { select: { origem: true, acordoOrigemId: true } },
            itensFatura: { select: { tipo: true, valor: true } },
          },
        },
      },
    });
    let taxaAcordoCatalogo: number | null | undefined;
    const acordos: AcordoNovacao[] = [];
    for (const a of acordosDb) {
      const composicao: ComposicaoCoberta[] = [];
      for (const pc of a.parcelasCobertas) {
        const nominal = cent(pc.valorNominal);
        const item = pc.itemContratado;
        if (item.origem === 'ACORDO' && item.acordoOrigemId) {
          composicao.push({ ref: item.acordoOrigemId, valorNominal: nominal });
          continue;
        }
        const c = porContrato.get(pc.contratoId);
        if (!c?.ativoId) {
          composicao.push({ produto: 'reembolso', valorNominal: nominal });
          continue;
        }
        const servico = pc.itensFatura.filter((i) => i.tipo === 'SERVICO').reduce((s, i) => s + cent(i.valor), 0);
        const protecao = Math.min(Math.max(0, servico), nominal);
        composicao.push({ produto: 'veiculo', valorNominal: nominal - protecao });
        if (protecao > 0) composicao.push({ produto: 'seguro', valorNominal: protecao });
      }
      // Taxa de VP do futuro do plano: encargo mensal congelado no snapshot do
      // acordo; fallback: produto acordo_pagamento vigente no Catálogo.
      const snap = a.snapshotJson as null | { calculo?: { encargoMensal?: number } };
      let taxaAcordo = snap?.calculo?.encargoMensal ?? 0;
      if (taxaAcordo <= 0) {
        if (taxaAcordoCatalogo === undefined) {
          taxaAcordoCatalogo = (await this.catalogoFonte.acordoPagamento())?.encargoMensal ?? null;
        }
        taxaAcordo = taxaAcordoCatalogo ?? 0;
      }
      const abertas = (abertasPorAcordo.get(a.id) ?? []).map((p) => ({ ...p, taxaVpMensal: taxaAcordo }));
      acordos.push({
        acordoId: a.id,
        composicao,
        valorItens: a.itensGerados.reduce((s, i) => s + cent(i.valor), 0),
        parcelasAbertas: abertas,
      });
    }

    // --- 4. Motor puro (regra A7 — testado contra a planilha em @azit/utils).
    const resultado = decomporSaldoNovacao({ componentes, acordos });

    // Frequência herdada do contrato do veículo (mesma regra do acordo §7.7):
    // a novação mantém o ritmo das faturas por padrão; o operador pode trocar.
    const principal = contratos.find((c) => c.ativoId && c.status === 'ATIVO') ?? contratos[0];
    const frequenciaHerdada: FrequenciaNovacao =
      principal?.periodicidade === 'MENSAL' ? 'mensal' : principal?.periodicidade === 'QUINZENAL' ? 'quinzenal' : 'semanal';

    // Rótulo dos acordos para a memória em tela (o motor só conhece ids).
    const statusAcordo = new Map(acordosDb.map((a) => [a.id, a.status.toLowerCase()]));
    return {
      contaId,
      titularId: conta.titularId,
      titularNome: conta.titular.nome,
      dataBase: hoje.toISOString(),
      frequenciaHerdada,
      contratos: contratos.map((c) => ({
        id: c.id,
        numero: c.numero,
        descricao: c.ativo?.descricao ?? 'Reembolso Parcelado',
        temAtivo: !!c.ativoId,
        status: c.status,
        taxaVpMensal: infoOrigem.get(c.id)?.taxa ?? 0,
      })),
      ...resultado,
      memoria: {
        ...resultado.memoria,
        acordos: resultado.memoria.acordos.map((a) => ({ ...a, status: statusAcordo.get(a.acordoId) ?? null })),
      },
    };
  }

  // Simulação da proposta (A7 passos 3-4): decomposição (F1) + precificação
  // com os parâmetros do produto `novacao` no Catálogo (defaults do V1.0 em
  // Rascunho — Regra 12; a CONTRATAÇÃO na F2 exigirá o produto ATIVO).
  async simular(
    contaId: string,
    dto: {
      prazoMeses?: number; // preferencial — a frequência dita as parcelas
      numeroParcelasVeiculo?: number; // alternativa direta
      frequencia?: FrequenciaNovacao;
      desconto?: number; // centavos — só comitê
      recebimentoInicial?: number; // centavos
      trocaAtivoId?: string; // F3: troca de veículo (ativo disponível)
      acrescimo?: number; // centavos — somado ao saldo-base (09/10)
      acrescimoMotivo?: string;
      dataPrimeiraParcela?: string; // YYYY-MM-DD — 1ª parcela escolhida (15/10); default = ciclo da conta
    },
  ) {
    const dec = await this.decomporConta(contaId);
    if (dec.parteVeiculo.total <= 0) {
      throw new UnprocessableEntityException({
        erro: 'sem_saldo_veiculo',
        mensagem: 'A conta não tem saldo de veículo a novar — a novação parte do contrato do veículo',
      });
    }
    const params = await this.catalogoFonte.novacao();
    const frequencia = dto.frequencia ?? dec.frequenciaHerdada;

    // 1ª parcela (doc 02 §7.7b, 15/10): sugestão = ciclo da conta (próxima fatura
    // aberta das origens); o operador pode escolher outra, sempre no futuro.
    const hojeISO = dataHojeBrasil();
    const passoDias = DIAS_POR_PERIODO[frequencia];
    const proximaFatura = await this.prisma.db.fatura.findFirst({
      where: { contaId, status: { in: ['ABERTA', 'FECHADA', 'RENEGOCIADA'] }, dataVencimento: { gt: new Date() } },
      orderBy: { dataVencimento: 'asc' },
      select: { dataVencimento: true },
    });
    const dataPrimeiraParcelaPadrao = proximaFatura
      ? dataCalendarioUTC(proximaFatura.dataVencimento)
      : somarDiasISO(hojeISO, passoDias);
    const dataPrimeiraParcela = dto.dataPrimeiraParcela ?? dataPrimeiraParcelaPadrao;
    if (dataPrimeiraParcela <= hojeISO) {
      throw new UnprocessableEntityException({ erro: 'primeira_parcela_no_passado', mensagem: 'A 1ª parcela precisa vencer depois de hoje' });
    }

    // Contrato/veículo vigente — base da proteção (A3) e da troca (F3).
    const atual = dec.contratos.find((c) => c.temAtivo && c.status === 'ATIVO') ?? dec.contratos.find((c) => c.temAtivo);
    const contratoAtual = atual
      ? await this.prisma.db.contratoCredito.findFirst({
          where: { id: atual.id },
          select: {
            catalogoVersaoRef: true,
            ativo: { select: { id: true, descricao: true, valorVenda: true, marca: true, modelo: true, fipeModelo: true, anoModelo: true, anoFabricacao: true } },
          },
        })
      : null;

    // Troca de veículo (F3 — A5; depreciação: doc 02 §7.7b, decisão Luís 09/12):
    // o veículo novo deve estar DISPONÍVEL no Estoque. O ajuste é FIPE do mês do
    // que ENTRA (100%) − FIPE do mês do que SAI × percentual pelo tempo com o
    // carro (entrega → hoje). Nada informado pelo operador; sem FIPE, sem troca.
    let troca: null | TrocaNovacao = null;
    if (dto.trocaAtivoId) {
      if (!contratoAtual?.ativo) {
        throw new UnprocessableEntityException({ erro: 'sem_veiculo_atual', mensagem: 'A conta não tem veículo vigente para trocar' });
      }
      const sai = contratoAtual.ativo;
      const novo = await this.prisma.db.ativo.findFirst({
        where: { id: dto.trocaAtivoId, deletedAt: null },
        select: { id: true, descricao: true, status: true, marca: true, modelo: true, fipeModelo: true, anoModelo: true, anoFabricacao: true },
      });
      if (!novo) throw new UnprocessableEntityException({ erro: 'ativo_invalido', mensagem: 'Veículo da troca não encontrado' });
      if (novo.status !== 'DISPONIVEL') {
        throw new UnprocessableEntityException({ erro: 'ativo_indisponivel', mensagem: `O veículo da troca precisa estar DISPONÍVEL no estoque (está ${novo.status})` });
      }
      const [fipeSai, fipeEntra] = await Promise.all([this.fipeDoMes(sai), this.fipeDoMes(novo)]);
      const entrega = await this.entregaDoVeiculo(contaId, sai.id);
      const dep = depreciacaoTroca(entrega, hojeISO);
      const saiValor = valorTrocaDepreciado(fipeSai.valor, dep.percentual);
      troca = {
        ativoEntraId: novo.id, entraDescricao: novo.descricao, entraValor: fipeEntra.valor,
        entraFipe: { valor: fipeEntra.valor, referencia: fipeEntra.referencia, modelo: fipeEntra.modelo, codigo: fipeEntra.codigo },
        ativoSaiId: sai.id, saiDescricao: sai.descricao, saiValor,
        saiFipe: { valor: fipeSai.valor, referencia: fipeSai.referencia, modelo: fipeSai.modelo, codigo: fipeSai.codigo },
        depreciacao: { entrega, simulacao: hojeISO, mesesCompletos: dep.mesesCompletos, faixa: dep.faixa, percentual: dep.percentual },
        ajuste: fipeEntra.valor - saiValor,
      };
    }
    // Prazo em meses → parcelas pelo fator padrão do Catálogo (4,3452/2,1726).
    const numeroParcelas =
      dto.numeroParcelasVeiculo ??
      this.catalogoFonte.maxParcelasReembolso(dto.prazoMeses ?? 0, frequencia);
    if (numeroParcelas < 1) {
      throw new UnprocessableEntityException({
        erro: 'validacao',
        mensagem: 'Informe o prazo em meses do contrato do veículo',
      });
    }

    // Parcela composta (F4 — A3/A4, decisão Luís 15/09):
    // CR da novação por período = mensal ÷ fator de VALOR (4/2/1, como a venda);
    // proteção Essencial calculada do produto PV sobre o veículo PÓS-novação
    // (na troca, o que ENTRA), congelada aqui (semanal exata) para o contrato.
    const fatorValor = fatorValorPorFrequencia(frequencia);
    const comissaoPorPeriodo = Math.max(0, Math.round(params.comissaoRecorrenteMensal / fatorValor));
    const avisos: string[] = [];
    let protecaoSemanalExata = 0;
    {
      const baseProtecao = troca ? troca.entraValor : (contratoAtual?.ativo?.valorVenda ? Math.round(Number(contratoAtual.ativo.valorVenda.toString()) * 100) : 0);
      // Variante da CP congelada no contrato de origem dá a categoria do ativo.
      let variante = 'carro';
      try {
        const ref = contratoAtual?.catalogoVersaoRef ? (JSON.parse(contratoAtual.catalogoVersaoRef) as { variante?: string }) : null;
        if (ref?.variante) variante = ref.variante;
      } catch { /* ref ilegível → variante padrão */ }
      const protS = baseProtecao > 0 ? await this.catalogoFonte.protecaoEssencialSemanalExata(variante, baseProtecao) : null;
      if (protS === null || protS <= 0) {
        avisos.push('proteção não calculada (produto Proteção Veicular indisponível ou valor de cadastro do veículo ausente) — parcela SEM proteção');
      } else {
        protecaoSemanalExata = protS;
      }
    }
    const protecaoPorPeriodo = Math.round(
      this.catalogoFonte.protecaoPorPeriodoExata(protecaoSemanalExata, frequencia),
    );

    const r = precificarNovacao({
      saldoVeiculo: dec.parteVeiculo.total,
      saldoDemais: dec.demaisProdutos.total,
      ajusteTrocaVeiculo: troca?.ajuste ?? 0,
      acrescimo: dto.acrescimo ?? 0,
      desconto: dto.desconto ?? 0,
      recebimentoInicial: dto.recebimentoInicial ?? 0,
      numeroParcelasVeiculo: numeroParcelas,
      frequencia,
      taxaMensal: params.taxaMensal,
      taxaInicialPct: params.taxaInicialPct,
      taxaInicialMinima: params.taxaInicialMinima,
      entradaMinimaPct: params.entradaMinimaPct,
      prazoMaximoMeses: params.prazoMaximoMeses,
      comissaoPorPeriodo,
      protecaoPorPeriodo,
    });
    const excecoes = [...avisos, ...r.excecoes];
    if (!params.ativo) {
      excecoes.push('produto Novação ainda não está ATIVO no Catálogo — simulação com os parâmetros padrão (a contratação exigirá ativação)');
    }
    return {
      contaId,
      titularId: dec.titularId,
      titularNome: dec.titularNome,
      dataBase: dec.dataBase,
      frequencia,
      prazoMeses: dto.prazoMeses ?? null,
      numeroParcelasVeiculo: numeroParcelas,
      // 1ª parcela escolhida e a sugestão do ciclo da conta (15/10).
      dataPrimeiraParcela,
      dataPrimeiraParcelaPadrao,
      troca,
      // Acréscimo ao saldo (09/10): valor + motivo, congelados no snapshot.
      acrescimoMotivo: (dto.acrescimo ?? 0) > 0 ? (dto.acrescimoMotivo ?? null) : null,
      produtoAtivo: params.ativo,
      versaoParametros: params.versao,
      // Congelados para a contratação (F2 grava na ref dos contratos novos).
      protecaoSemanalExata,
      decomposicao: {
        parteVeiculo: dec.parteVeiculo,
        demaisProdutos: dec.demaisProdutos,
        totalGeral: dec.totalGeral,
      },
      ...r,
      excecoes,
    };
  }

  // FIPE do mês (tabela oficial, §26.11) para a troca — pelo modelo FIPE já
  // casado no cadastro quando houver; sem correspondência, barra com o motivo.
  private async fipeDoMes(a: { descricao: string; marca: string | null; modelo: string | null; fipeModelo: string | null; anoModelo: number | null; anoFabricacao: number | null }) {
    if (!this.fipe) throw new UnprocessableEntityException({ erro: 'fipe_indisponivel', mensagem: 'Consulta à FIPE indisponível' });
    const r = await this.fipe.consultar({ marca: a.marca, modelo: a.fipeModelo ?? a.modelo, anoModelo: a.anoModelo ?? a.anoFabricacao });
    if (!r.ok) {
      throw new UnprocessableEntityException({ erro: 'fipe_indisponivel', mensagem: `Sem FIPE do mês para ${a.descricao}: ${r.motivo}. A troca usa a FIPE oficial — corrija marca/modelo/ano no cadastro do veículo ou tente mais tarde.` });
    }
    return { valor: r.fipe.valor, referencia: r.fipe.referencia, modelo: r.fipe.modeloFipe, codigo: r.fipe.codigoFipe };
  }

  // Entrega do veículo ao cliente (doc 02 §7.7b, 09/12): 1º contrato da conta
  // com aquele carro na cadeia de novações sem troca (vigente ou encerrado por
  // NOVAÇÃO); data = entrada paga, sem ela a data do contrato.
  private async entregaDoVeiculo(contaId: string, ativoId: string): Promise<string> {
    const contratos = await this.prisma.db.contratoCredito.findMany({
      where: { contaId, ativoId, deletedAt: null, OR: [{ status: { not: 'ENCERRADO' } }, { motivoEncerramento: 'NOVACAO' }] },
      select: { entradaPagaEm: true, dataAssinatura: true },
    });
    const datas = contratos.map((c) => diaBrasil(c.entradaPagaEm ?? c.dataAssinatura)).sort();
    return datas[0] ?? dataHojeBrasil();
  }

}
