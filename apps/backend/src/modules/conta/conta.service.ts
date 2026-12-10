import {
  Logger,
  Injectable,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { dataHojeBrasil, inicioHojeBrasilUTC, situacaoDaConta } from '@azit/utils';
import { PrismaService } from '../../database/prisma.service';
import { QuitacaoService } from '../operacoes/quitacao.service';
import { CriarContaDto } from './dto/criar-conta.dto';
import { AtualizarContaDto } from './dto/atualizar-conta.dto';
import { ContaApi, contaParaApi, mapearStatusConta } from './conta.mapper';
import { SELECT_TIPO_CONTRATO, tiposDosContratos } from '../contrato/tipo-contrato';
import { csvRelatorioContratos } from './relatorio-contratos';

// Modelo de 3 camadas (doc 02 §5.2, 07/09): vigente = fase ATIVO; bloqueio é
// carimbo (veiculoBloqueadoEm); situação financeira é calculada — inclusive o
// novo estado 'em_acordo' (atraso coberto por acordo ativo).

@Injectable()
export class ContaService {
  private readonly logger = new Logger(ContaService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly quitacao: QuitacaoService,
  ) {}

  private cent(v: unknown): number {
    return Math.round(Number(v?.toString() ?? '0') * 100);
  }

  // Carteira TITULAR-cêntrica (Doc 2: a arquitetura é centrada no titular): posição
  // consolidada por conta — saldo, atraso, contratos, bloqueio — para a tela Carteira.
  async carteira() {
    const hoje = inicioHojeBrasilUTC(); // fuso do negócio (A4, 04/09)
    const contas = await this.prisma.db.conta.findMany({
      where: { titular: { deletedAt: null } },
      include: {
        titular: { select: { id: true, nome: true, cpfCnpj: true } },
        // Contrato apagado não conta (o filtro de soft delete do cliente não alcança o include).
        contratosCredito: { where: { deletedAt: null }, select: { id: true, status: true, veiculoBloqueadoEm: true } },
        acordos: { where: { status: 'ATIVO' }, select: { id: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Agregados em lote (evita N+1 pesado): parcelas por contrato, faturas por conta.
    const todosContratos = contas.flatMap((c) =>
      c.contratosCredito.filter((ct) => ct.status === 'ATIVO').map((ct) => ct.id),
    );
    const [saldos, atrasos, vencidas] = await Promise.all([
      this.prisma.db.parcela.groupBy({
        by: ['contratoId'],
        where: { contratoId: { in: todosContratos }, status: null, acordoId: null },
        _sum: { valorNominal: true },
      }),
      this.prisma.db.parcela.groupBy({
        by: ['contratoId'],
        where: {
          contratoId: { in: todosContratos },
          status: null,
          acordoId: null,
          dataVencimento: { lt: hoje },
        },
        _sum: { valorNominal: true },
      }),
      this.prisma.db.fatura.groupBy({
        by: ['contaId'],
        where: {
          contaId: { in: contas.map((c) => c.id) },
          dataVencimento: { lt: hoje },
          status: { in: ['ABERTA', 'FECHADA'] },
        },
        _count: { _all: true },
      }),
    ]);
    const saldoPorContrato = new Map(saldos.map((s) => [s.contratoId, this.cent(s._sum.valorNominal)]));
    const atrasoPorContrato = new Map(atrasos.map((s) => [s.contratoId, this.cent(s._sum.valorNominal)]));
    const vencidasPorConta = new Map(vencidas.map((v) => [v.contaId, v._count._all]));

    return contas
      .map((conta) => {
        const vigentes = conta.contratosCredito.filter((ct) => ct.status === 'ATIVO');
        const saldoDevedor = vigentes.reduce((s, ct) => s + (saldoPorContrato.get(ct.id) ?? 0), 0);
        const valorEmAtraso = vigentes.reduce((s, ct) => s + (atrasoPorContrato.get(ct.id) ?? 0), 0);
        const bloqueada = conta.contratosCredito.some((ct) => ct.veiculoBloqueadoEm !== null);
        const emAcordo = conta.acordos.length > 0;
        return {
          contaId: conta.id,
          titularId: conta.titular.id,
          titular: conta.titular.nome,
          cpfCnpj: conta.titular.cpfCnpj,
          contratosAtivos: vigentes.length,
          contratosTotal: conta.contratosCredito.length,
          saldoDevedor,
          valorEmAtraso,
          faturasVencidas: vencidasPorConta.get(conta.id) ?? 0,
          bloqueada,
          // Conta sem contrato ATIVO (tudo encerrado, ou contrato ainda em formalização) continua
          // na grade — é histórico —, mas com situação própria: não é cliente ativo nem "em dia"
          // (doc 02 §27.10, 16/11: a grade dizia 67 contas e a visão geral, 66 clientes ativos).
          // A regra é uma só, a mesma do selo da ficha do titular (Regra 16).
          situacao: situacaoDaConta({ contratosAtivos: vigentes.length, bloqueada, valorEmAtraso, emAcordo }),
        };
      })
      .filter((c) => c.contratosTotal > 0);
  }


  // Resumo da grade de clientes (doc 02 §27.8, decisão Luís 30/10): "valor sob
  // gestão" deixa de ser a soma nominal das parcelas em aberto e passa a ser o
  // VALOR PRESENTE — a mesma conta da quitação antecipada (QuitacaoService.simular,
  // liquidação total), contrato a contrato, somada. O nominal vem junto como
  // referência. Só contratos ATIVO entram (fase vigente, §5.2).
  // Relatório de contratos da carteira (pedido Luís 10/12/2026) — "Exportar
  // relatório" na tela Clientes da carteira. Só contratos de VEÍCULO (mesma
  // classificação da Carteira); todas as fases menos Rascunho, com a situação
  // na coluna própria (ativos e encerrados no mesmo arquivo).
  async relatorioContratos(): Promise<{ nomeArquivo: string; conteudo: string }> {
    const contratos = await this.prisma.db.contratoCredito.findMany({
      where: { deletedAt: null, status: { not: 'RASCUNHO' }, ativoId: { not: null }, conta: { titular: { deletedAt: null } } },
      select: {
        ...SELECT_TIPO_CONTRATO,
        status: true,
        motivoEncerramento: true,
        dataAssinatura: true,
        valorTotal: true,
        conta: { select: { titular: { select: { nome: true } } } },
        ativo: {
          select: { tipo: true, descricao: true, marca: true, modelo: true, anoModelo: true, placa: true, valorVenda: true, valorAquisicao: true },
        },
      },
      orderBy: { numero: 'asc' },
    });
    const tipos = await tiposDosContratos(this.prisma.db, contratos);
    const linhas = contratos
      .filter((c) => c.ativo && tipos.get(c.id) === 'veiculo')
      .map((c) => ({
        numero: c.numero,
        status: c.status,
        motivoEncerramento: c.motivoEncerramento,
        dataAssinatura: c.dataAssinatura,
        valorTotal: c.valorTotal,
        titular: c.conta.titular.nome,
        ativo: c.ativo!,
      }));
    return { nomeArquivo: `contratos-carteira-${dataHojeBrasil()}.csv`, conteudo: csvRelatorioContratos(linhas) };
  }

  async resumoCarteira() {
    const posicoes = await this.carteira();
    const contratos = await this.prisma.db.contratoCredito.findMany({
      where: { status: 'ATIVO', conta: { titular: { deletedAt: null } } },
      select: { id: true },
    });
    let valorPresente = 0;
    let valorNominal = 0;
    // Um contrato que não se deixa avaliar não apaga os cartões da tela inteira
    // (produção 27/11: desde que o Pix sob demanda foi ligado, a trava da
    // quitação derrubava o resumo e os quatro cartões ficavam em "—"). O que
    // falhar entra no nominal pelo que está em aberto e é contado à parte.
    const semCalculo: string[] = [];
    for (const c of contratos) {
      try {
        const sim = await this.quitacao.simular(c.id, undefined, { avaliacao: true });
        valorPresente += sim.valorQuitacao;
        valorNominal += sim.valorNominalTotal;
      } catch (e) {
        semCalculo.push(c.id);
        this.logger.warn(`resumo da carteira: contrato ${c.id} sem valor presente — ${(e as Error).message}`);
        const aberto = await this.prisma.db.parcela.aggregate({ where: { contratoId: c.id, status: null, acordoId: null, deletedAt: null }, _sum: { valorNominal: true } });
        const nominal = this.cent(aberto._sum.valorNominal);
        valorPresente += nominal;
        valorNominal += nominal;
      }
    }
    return {
      // `contas` = clientes ATIVOS (conta com contrato ATIVO) — o mesmo número da visão geral
      // (doc 02 §27.10). As demais contas da grade vêm à parte.
      contas: posicoes.filter((p) => p.contratosAtivos > 0).length,
      contasSemContratoAtivo: posicoes.filter((p) => p.contratosAtivos === 0).length,
      contasEmAtraso: posicoes.filter((p) => p.valorEmAtraso > 0).length,
      contasBloqueadas: posicoes.filter((p) => p.bloqueada).length,
      contratosAtivos: contratos.length,
      valorSobGestaoPresente: valorPresente,
      valorSobGestaoNominal: valorNominal,
      valorEmAtraso: posicoes.reduce((t, p) => t + p.valorEmAtraso, 0),
      // Contratos que entraram pelo nominal (a tela avisa quando > 0).
      contratosSemValorPresente: semCalculo.length,
    };
  }

  async criar(dto: CriarContaDto): Promise<ContaApi> {
    // Titular precisa existir e não estar deletado (findFirst respeita soft delete).
    const titular = await this.prisma.db.titular.findFirst({
      where: { id: dto.titularId },
      select: { id: true },
    });
    if (!titular) {
      throw new NotFoundException({
        erro: 'nao_encontrado',
        mensagem: 'Titular não encontrado',
      });
    }

    // 1:1 — um titular tem no máximo uma conta (titularId @unique).
    const existente = await this.prisma.db.conta.findFirst({
      where: { titularId: dto.titularId },
      select: { id: true },
    });
    if (existente) {
      throw new ConflictException({
        erro: 'conta_existente',
        mensagem: 'Este titular já possui uma conta',
      });
    }

    const conta = await this.prisma.db.conta.create({
      data: { titularId: dto.titularId },
    });
    return contaParaApi(conta);
  }

  async buscarPorId(id: string): Promise<ContaApi> {
    const conta = await this.prisma.db.conta.findFirst({ where: { id } });
    if (!conta) throw this.naoEncontrada();
    return contaParaApi(conta);
  }

  async buscarPorTitular(titularId: string): Promise<ContaApi> {
    const conta = await this.prisma.db.conta.findFirst({ where: { titularId } });
    if (!conta) throw this.naoEncontrada();
    return contaParaApi(conta);
  }

  async atualizar(id: string, dto: AtualizarContaDto): Promise<ContaApi> {
    await this.garantirExiste(id);
    const conta = await this.prisma.db.conta.update({
      where: { id },
      data: { status: mapearStatusConta.paraPrisma(dto.status) },
    });
    return contaParaApi(conta);
  }

  private async garantirExiste(id: string): Promise<void> {
    const existe = await this.prisma.db.conta.findFirst({
      where: { id },
      select: { id: true },
    });
    if (!existe) throw this.naoEncontrada();
  }

  private naoEncontrada(): NotFoundException {
    return new NotFoundException({
      erro: 'nao_encontrado',
      mensagem: 'Conta não encontrada',
    });
  }
}
