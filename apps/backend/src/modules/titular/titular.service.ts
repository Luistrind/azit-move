import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { inicioHojeBrasilUTC, limparDocumento, normalizarWhatsapp, reaisParaCentavos, situacaoDaConta, entradaAVista } from '@azit/utils';
import {
  StatusContratoCredito,
  StatusContratoInvestimento,
} from '@azit/types';
import { PrismaService } from '../../database/prisma.service';
import { AsaasService } from '../asaas/asaas.service';
import { CriarTitularDto } from './dto/criar-titular.dto';
import { AtualizarTitularDto } from './dto/atualizar-titular.dto';
import { ListarTitularesDto } from './dto/listar-titulares.dto';
import {
  TitularApi,
  titularParaApi,
  mapearTipoPessoa,
  mapearStatusTitular,
} from './titular.mapper';

// Resultado do repasse do contato ao cliente no Asaas (edição do cadastro).
export type SincronizacaoAsaas = { situacao: 'atualizado' | 'sem_cliente' | 'sem_mudanca' } | { situacao: 'falhou'; motivo: string };

export interface ListaPaginada<T> {
  total: number;
  page: number;
  limit: number;
  data: T[];
}

@Injectable()
export class TitularService {
  private readonly logger = new Logger(TitularService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly asaas: AsaasService,
  ) {}

  async criar(dto: CriarTitularDto): Promise<TitularApi> {
    const cpfCnpj = limparDocumento(dto.cpfCnpj);
    if (!normalizarWhatsapp(dto.whatsapp)) {
      throw new UnprocessableEntityException({ erro: 'whatsapp_invalido', mensagem: 'WhatsApp inválido: informe DDD + número (ex.: 27 99471-1501)' });
    }
    await this.garantirDocumentoLivre(cpfCnpj);

    const titular = await this.prisma.db.titular.create({
      data: {
        nome: dto.nome,
        tipoPessoa: mapearTipoPessoa.paraPrisma(dto.tipoPessoa),
        cpfCnpj,
        rg: dto.rg,
        estadoCivil: dto.estadoCivil,
        profissao: dto.profissao,
        whatsapp: dto.whatsapp,
        email: dto.email,
        endereco: dto.endereco,
        bairro: dto.bairro,
        cidade: dto.cidade,
        estado: dto.estado,
        cep: dto.cep,
      },
    });
    return titularParaApi(titular);
  }

  async listar(filtros: ListarTitularesDto): Promise<ListaPaginada<TitularApi>> {
    const where: Prisma.TitularWhereInput = {};
    if (filtros.nome) {
      where.nome = { contains: filtros.nome, mode: 'insensitive' };
    }
    if (filtros.cpfCnpj) {
      where.cpfCnpj = { contains: limparDocumento(filtros.cpfCnpj) };
    }
    if (filtros.status) {
      where.status = mapearStatusTitular.paraPrisma(filtros.status);
    }

    const [total, registros] = await Promise.all([
      this.prisma.db.titular.count({ where }),
      this.prisma.db.titular.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (filtros.page - 1) * filtros.limit,
        take: filtros.limit,
      }),
    ]);

    return {
      total,
      page: filtros.page,
      limit: filtros.limit,
      data: registros.map(titularParaApi),
    };
  }

  async buscarPorId(id: string): Promise<TitularApi> {
    // findFirst (não findUnique) para que a extensão de soft delete filtre deletedAt.
    const titular = await this.prisma.db.titular.findFirst({ where: { id } });
    if (!titular) throw this.naoEncontrado();
    return titularParaApi(titular);
  }

  // Ficha completa: cadastro VIVO + Conta + contratos pendurados. Os contratos são
  // apenas listados (dados congelados no snapshot da formalização); editar o titular
  // NÃO os altera (imutabilidade do contrato assinado — Doc 2).
  async ficha(id: string) {
    const titular = await this.prisma.db.titular.findFirst({
      where: { id },
      include: {
        conta: {
          include: {
            contratosCredito: {
              select: { id: true, numero: true, status: true, saldoDevedor: true, cronogramaGeradoEm: true, dataAssinatura: true },
              orderBy: { createdAt: 'desc' },
            },
            contratosInvestimento: {
              select: { id: true, numero: true, status: true, valorAportado: true },
              orderBy: { createdAt: 'desc' },
            },
          },
        },
      },
    });
    if (!titular) throw this.naoEncontrado();
    const conta = titular.conta;
    // Saldo devedor ATUAL calculado (Regra 7, correção 03/09) — mesmo padrão do
    // detalhe(): o campo gravado é o financiado de ORIGEM, congelado na criação.
    const idsFicha = (conta?.contratosCredito ?? []).map((c) => c.id);
    const saldosFicha = idsFicha.length
      ? await this.prisma.db.parcela.groupBy({ by: ['contratoId'], where: { contratoId: { in: idsFicha }, status: null, acordoId: null }, _sum: { valorNominal: true } })
      : [];
    const saldoFichaPorContrato = new Map(saldosFicha.map((g) => [g.contratoId, g._sum.valorNominal]));
    return {
      titular: titularParaApi(titular),
      conta: conta
        ? { id: conta.id, status: conta.status.toLowerCase(), dataAbertura: conta.dataAbertura.toISOString() }
        : null,
      contratosCredito: (conta?.contratosCredito ?? []).map((c) => ({
        id: c.id,
        numero: c.numero,
        status: StatusContratoCredito[c.status],
        saldoDevedor: c.cronogramaGeradoEm
          ? reaisParaCentavos((saldoFichaPorContrato.get(c.id) ?? 0).toString())
          : reaisParaCentavos(c.saldoDevedor.toString()),
        dataAssinatura: c.dataAssinatura.toISOString(),
      })),
      contratosInvestimento: (conta?.contratosInvestimento ?? []).map((i) => ({
        id: i.id,
        numero: i.numero,
        status: StatusContratoInvestimento[i.status],
        valorAportado: reaisParaCentavos(i.valorAportado.toString()),
      })),
    };
  }

  // Detalhe completo do titular (tela dedicada): dados pessoais + documentos +
  // resumo financeiro agregado + contratos. Tudo somente leitura.
  async detalhe(id: string) {
    const titular = await this.prisma.db.titular.findFirst({
      where: { id },
      include: {
        conta: {
          include: {
            contratosCredito: {
              select: { id: true, numero: true, status: true, veiculoBloqueadoEm: true, valorTotal: true, valorEntrada: true, entradaParcelada: true, entradaPagaEm: true, cronogramaGeradoEm: true, saldoDevedor: true, dataAssinatura: true },
              orderBy: { createdAt: 'desc' },
            },
            contratosInvestimento: {
              select: { id: true, numero: true, status: true, valorAportado: true },
              orderBy: { createdAt: 'desc' },
            },
          },
        },
      },
    });
    if (!titular) throw this.naoEncontrado();
    const conta = titular.conta;
    const contratos = conta?.contratosCredito ?? [];
    const ids = contratos.map((c) => c.id);

    // Documentos anexados ao titular (dedup por tipo, mantém o mais recente).
    const docsRaw = await this.prisma.db.documentoProposta.findMany({
      where: { titularId: id },
      orderBy: { dataAnexo: 'desc' },
      select: { id: true, tipo: true, arquivoRef: true, dataAnexo: true },
    });
    const vistos = new Set<string>();
    const documentos = docsRaw
      .filter((d) => (vistos.has(d.tipo) ? false : (vistos.add(d.tipo), true)))
      .map((d) => ({ id: d.id, tipo: d.tipo.toLowerCase(), arquivoRef: d.arquivoRef, dataAnexo: d.dataAnexo.toISOString() }));

    // Resumo financeiro agregado sobre os contratos da conta.
    // Vigente = fase ATIVO (doc 02 §5.2, 07/09).
    const idsAtivos = contratos.filter((c) => c.status === 'ATIVO').map((c) => c.id);
    const hoje = inicioHojeBrasilUTC(); // fuso do negócio (A4, 04/09)
    const [pago, lancado, saldo, saldosContrato, atrasoContrato, coberturaContrato, atraso, qAcordos, qNovacoes, encargos, acordosAtivos] = await Promise.all([
      // Total recebido do cliente = faturas pagas (principal, encargos,
      // intermediárias, serviços) + lançamentos avulsos (entradas de contrato e
      // de acordo — doc 02 §4-A.3, revisão 2026-08-30). Visão fiel ao caixa.
      conta ? this.prisma.db.fatura.aggregate({ where: { contaId: conta.id }, _sum: { valorPago: true } }) : null,
      conta ? this.prisma.db.lancamentoConta.aggregate({ where: { contaId: conta.id }, _sum: { valor: true } }) : null,
      idsAtivos.length ? this.prisma.db.parcela.aggregate({ where: { contratoId: { in: idsAtivos }, status: null, acordoId: null }, _sum: { valorNominal: true } }) : null,
      // Saldo ATUAL por contrato (parcelas em aberto fora de acordo) — a tabela
      // de contratos da ficha exibia o campo gravado na criação (congelado).
      ids.length ? this.prisma.db.parcela.groupBy({ by: ['contratoId'], where: { contratoId: { in: ids }, status: null, acordoId: null }, _sum: { valorNominal: true } }) : [],
      // Situação financeira por contrato (doc 02 §5.2, camada 2 — calculada).
      ids.length ? this.prisma.db.parcela.groupBy({ by: ['contratoId'], where: { contratoId: { in: ids }, status: null, acordoId: null, dataVencimento: { lt: hoje } }, _count: { _all: true } }) : [],
      ids.length ? this.prisma.db.parcela.groupBy({ by: ['contratoId'], where: { contratoId: { in: ids }, acordoCobertura: { status: { in: ['ATIVO', 'AGUARDANDO_ENTRADA'] } } }, _count: { _all: true } }) : [],
      ids.length ? this.prisma.db.parcela.aggregate({ where: { contratoId: { in: ids }, status: null, acordoId: null, dataVencimento: { lt: hoje } }, _sum: { valorNominal: true } }) : null,
      // Acordo é CONTA-cêntrico (contratoId só no legado) — contar por contrato
      // mostrava 0 com acordo ativo (caso real 17/08).
      conta ? this.prisma.db.acordo.count({ where: { OR: [{ contaId: conta.id }, { contratoId: { in: ids } }] } }) : 0,
      // Novação é CONTA-cêntrica desde 14/09 (F2) — conta pela conta.
      conta ? this.prisma.db.novacao.count({ where: { contaId: conta.id, deletedAt: null } }) : 0,
      // Juros e multa pagos (decisão Luís 02/10): não são "valor pago".
      ids.length ? this.prisma.db.parcela.aggregate({ where: { contratoId: { in: ids } }, _sum: { valorEncargo: true } }) : null,
      // Acordo em vigor na conta — mesmo recorte da grade "Clientes da carteira".
      conta ? this.prisma.db.acordo.count({ where: { contaId: conta.id, status: 'ATIVO' } }) : 0,
    ]);
    const cent = (d: Prisma.Decimal | null | undefined) => (d ? reaisParaCentavos(d.toString()) : 0);
    const saldoPorContrato = new Map(saldosContrato.map((g) => [g.contratoId, g._sum.valorNominal]));
    const atrasoPorContratoFicha = new Set(atrasoContrato.map((g) => g.contratoId));
    const coberturaPorContrato = new Set(coberturaContrato.map((g) => g.contratoId));
    const valorEmContratoAtivo = contratos
      .filter((c) => c.status === 'ATIVO')
      .reduce((s, c) => s + cent(c.valorTotal), 0);
    // Entrada paga: materializa como LANÇAMENTO da conta (revisão 30/08) e já
    // entra na soma acima — somar por fora dobraria o KPI. A heurística fica SÓ
    // para contratos antigos ativados antes da materialização (sem entradaPagaEm).
    const entradaPaga = contratos
      .filter((c) => c.cronogramaGeradoEm && !c.entradaPagaEm)
      .reduce((s, c) => {
        const ent = cent(c.valorEntrada);
        return s + entradaAVista(ent, c.entradaParcelada);
      }, 0);

    return {
      titular: titularParaApi(titular),
      conta: conta
        ? {
            id: conta.id,
            status: conta.status.toLowerCase(),
            dataAbertura: conta.dataAbertura.toISOString(),
            // Selo da ficha: a MESMA regra da grade "Clientes da carteira" (`situacaoDaConta`, Regra 16),
            // com as mesmas entradas — contratos ATIVOS, bloqueio do veículo, atraso e acordo em vigor.
            situacao: situacaoDaConta({
              contratosAtivos: idsAtivos.length,
              bloqueada: contratos.some((c) => c.veiculoBloqueadoEm !== null),
              valorEmAtraso: idsAtivos.some((cid) => atrasoPorContratoFicha.has(cid)) ? 1 : 0,
              emAcordo: acordosAtivos > 0,
            }),
          }
        : null,
      documentos,
      resumoFinanceiro: {
        valorEmContratoAtivo,
        valorPago: cent(pago?._sum.valorPago) + cent(lancado?._sum.valor) + entradaPaga - cent(encargos?._sum.valorEncargo),
        encargosPagos: cent(encargos?._sum.valorEncargo),
        saldoDevedor: cent(saldo?._sum.valorNominal),
        valorEmAtraso: cent(atraso?._sum.valorNominal),
        quantidadeAcordos: qAcordos, // Vocabulário 07/09: novação NÃO soma (Regra 5)
        quantidadeNovacoes: qNovacoes,
        contratosAtivos: idsAtivos.length,
        contratosTotal: contratos.length,
      },
      contratosCredito: contratos.map((c) => ({
        id: c.id,
        numero: c.numero,
        status: StatusContratoCredito[c.status],
        valorTotal: cent(c.valorTotal),
        // Saldo devedor ATUAL calculado (Regra 7, correção 03/09): parcelas em
        // aberto fora de acordo — o campo gravado é o valor financiado de
        // ORIGEM e ficava congelado na tela. Contrato sem cronograma (pré-dia
        // zero) mostra o previsto de origem.
        saldoDevedor: c.cronogramaGeradoEm ? cent(saldoPorContrato.get(c.id)) : cent(c.saldoDevedor),
        // Situação financeira calculada (doc 02 §5.2, camada 2) — só em vida.
        situacao: c.status !== 'ATIVO' ? null : atrasoPorContratoFicha.has(c.id) ? 'em_atraso' : coberturaPorContrato.has(c.id) ? 'em_acordo' : 'em_dia',
        dataAssinatura: c.dataAssinatura.toISOString(),
      })),
      contratosInvestimento: (conta?.contratosInvestimento ?? []).map((i) => ({
        id: i.id,
        numero: i.numero,
        status: StatusContratoInvestimento[i.status],
        valorAportado: cent(i.valorAportado),
      })),
    };
  }

  // Busca por CPF/CNPJ exato (item 2.1) — usada na originação para identificar
  // titular existente antes de criar. Retorna null quando não há cadastro ativo.
  async buscarPorDocumento(documento: string): Promise<TitularApi | null> {
    const cpfCnpj = limparDocumento(documento);
    const titular = await this.prisma.db.titular.findFirst({
      where: { cpfCnpj },
    });
    return titular ? titularParaApi(titular) : null;
  }

  // Edição do cadastro vivo (ficha do titular, 27/11): vale daqui para frente —
  // lembretes, Conversas e cobranças novas leem o cadastro na hora de usar;
  // contrato assinado é snapshot e NÃO muda. Nome, e-mail e WhatsApp também
  // vão para o cliente no Asaas (o aviso do próprio Asaas usa o de lá); se o
  // Asaas recusar, a edição no sistema vale e a resposta diz o que faltou.
  async atualizar(id: string, dto: AtualizarTitularDto, usuarioId?: string): Promise<TitularApi & { asaas: SincronizacaoAsaas }> {
    await this.garantirExiste(id);
    const anterior = await this.prisma.db.titular.findFirst({ where: { id } });
    if (dto.whatsapp !== undefined && !normalizarWhatsapp(dto.whatsapp)) {
      throw new UnprocessableEntityException({ erro: 'whatsapp_invalido', mensagem: 'WhatsApp inválido: informe DDD + número (ex.: 27 99471-1501)' });
    }

    const data: Prisma.TitularUpdateInput = {
      nome: dto.nome,
      rg: dto.rg,
      estadoCivil: dto.estadoCivil,
      profissao: dto.profissao,
      whatsapp: dto.whatsapp,
      email: dto.email,
      endereco: dto.endereco,
      bairro: dto.bairro,
      cidade: dto.cidade,
      estado: dto.estado,
      cep: dto.cep,
    };
    if (dto.tipoPessoa) data.tipoPessoa = mapearTipoPessoa.paraPrisma(dto.tipoPessoa);
    if (dto.status) data.status = mapearStatusTitular.paraPrisma(dto.status);
    if (dto.cpfCnpj !== undefined) {
      const cpfCnpj = limparDocumento(dto.cpfCnpj);
      await this.garantirDocumentoLivre(cpfCnpj, id);
      data.cpfCnpj = cpfCnpj;
    }

    const titular = await this.prisma.db.titular.update({ where: { id }, data });
    // Auditoria: alteração de dados cadastrais é evento sensível (reunião 13/07).
    await this.prisma.db.logAuditoria.create({
      data: {
        usuarioId,
        acao: 'titular_alterado',
        entidade: 'titular',
        entidadeId: id,
        antes: anterior ? JSON.parse(JSON.stringify(titularParaApi(anterior))) : undefined,
        depois: JSON.parse(JSON.stringify(titularParaApi(titular))),
      },
    });
    return { ...titularParaApi(titular), asaas: await this.sincronizarContatoAsaas(anterior, titular) };
  }

  private async sincronizarContatoAsaas(
    antes: { nome: string; email: string | null; whatsapp: string } | null,
    depois: { id: string; nome: string; email: string | null; whatsapp: string; asaasCustomerId: string | null },
  ): Promise<SincronizacaoAsaas> {
    const contato: { nome?: string; email?: string | null; telefone?: string | null } = {};
    if (antes?.nome !== depois.nome) contato.nome = depois.nome;
    if ((antes?.email ?? null) !== (depois.email ?? null)) contato.email = depois.email;
    if (antes?.whatsapp !== depois.whatsapp) contato.telefone = depois.whatsapp;
    if (!Object.keys(contato).length) return { situacao: 'sem_mudanca' };
    const cliente = this.asaas.clienteReutilizavel(depois.asaasCustomerId);
    if (!cliente) return { situacao: 'sem_cliente' };
    try {
      await this.asaas.atualizarContatoCliente(cliente, contato);
      return { situacao: 'atualizado' };
    } catch (e) {
      this.logger.warn(`titular ${depois.id}: contato NÃO atualizado no Asaas — ${(e as Error).message}`);
      return { situacao: 'falhou', motivo: (e as Error).message.slice(0, 200) };
    }
  }

  async remover(id: string, usuarioId?: string): Promise<void> {
    await this.garantirExiste(id);
    // Soft delete via extensão (preenche deletedAt).
    await this.prisma.db.titular.delete({ where: { id } });
    await this.prisma.db.logAuditoria.create({
      data: {
        usuarioId,
        acao: 'titular_removido',
        entidade: 'titular',
        entidadeId: id,
      },
    });
  }

  // --- helpers ---

  private async garantirExiste(id: string): Promise<void> {
    // findFirst para respeitar o soft delete (um titular deletado não "existe").
    const existe = await this.prisma.db.titular.findFirst({
      where: { id },
      select: { id: true },
    });
    if (!existe) throw this.naoEncontrado();
  }

  private async garantirDocumentoLivre(
    cpfCnpj: string,
    ignorarId?: string,
  ): Promise<void> {
    // findUnique (vê deletados de propósito): a constraint UNIQUE de cpfCnpj vale
    // globalmente; um titular soft-deleted ainda ocupa o documento no banco.
    const existente = await this.prisma.db.titular.findUnique({
      where: { cpfCnpj },
      select: { id: true },
    });
    if (existente && existente.id !== ignorarId) {
      throw new ConflictException({
        erro: 'documento_duplicado',
        mensagem: 'Já existe um titular com este CPF/CNPJ',
      });
    }
  }

  private naoEncontrado(): NotFoundException {
    return new NotFoundException({
      erro: 'nao_encontrado',
      mensagem: 'Titular não encontrado',
    });
  }
}
