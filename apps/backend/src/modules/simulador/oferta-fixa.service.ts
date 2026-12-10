import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ativoNaCampanha, planoSemanasIniciais } from '@azit/utils';
import { PrismaService } from '../../database/prisma.service';

const cent = (d: unknown): number => Math.round(Number(d?.toString() ?? '0') * 100);
const reais = (c: number) => (c / 100).toFixed(2);

type Frequencia = 'mensal' | 'quinzenal' | 'semanal';
type Molde = 'parcela_fixa' | 'semanas_iniciais';
const MOLDE_PRISMA = { parcela_fixa: 'PARCELA_FIXA', semanas_iniciais: 'SEMANAS_INICIAIS' } as const;

export interface DadosCampanha {
  nome: string;
  molde?: Molde;
  valorEntrada: number;
  valorParcela: number;
  frequencia: Frequencia;
  prazoMeses: number;
  semanasIniciais?: number | null;
  modeloContem?: string | null;
  vigenciaInicio?: Date | null;
  vigenciaFim?: Date | null;
}

type OfertaFixaRow = Prisma.OfertaFixaGetPayload<object>;

// Campanha (Doc 2 §4-A.3) — entidade OfertaFixa. Dois moldes:
//  - PARCELA_FIXA: condição DESENHADA (números redondos) para o contrato todo;
//  - SEMANAS_INICIAIS (10/12, Mobi): entrada fixa + N semanas de valor fixo
//    (valorParcela) e depois a parcela normal do simulador (prazoMeses = prazo
//    que a tela sugere; o operador pode escolher outro).
// Vale para os ativos vinculados no cadastro e, quando há `modeloContem`, para
// todo ativo do estoque daquele modelo. Vigência opcional.
@Injectable()
export class OfertaFixaService {
  constructor(private readonly prisma: PrismaService) {}

  private api(o: OfertaFixaRow & { _count?: { ativos: number } }) {
    return {
      id: o.id,
      nome: o.nome,
      molde: o.molde.toLowerCase() as Molde,
      valorEntrada: cent(o.valorEntrada),
      valorParcela: cent(o.valorParcela),
      frequencia: o.frequencia.toLowerCase(),
      prazoMeses: o.prazoMeses,
      semanasIniciais: o.semanasIniciais,
      modeloContem: o.modeloContem,
      ativa: o.ativa,
      vigenciaInicio: o.vigenciaInicio?.toISOString() ?? null,
      vigenciaFim: o.vigenciaFim?.toISOString() ?? null,
      ativosVinculados: o._count?.ativos ?? 0,
    };
  }

  // Vigente = ativa e dentro da janela de vigência (quando definida).
  estaVigente(o: { ativa: boolean; vigenciaInicio: Date | null; vigenciaFim: Date | null }): boolean {
    const agora = new Date();
    if (!o.ativa) return false;
    if (o.vigenciaInicio && agora < o.vigenciaInicio) return false;
    if (o.vigenciaFim && agora > o.vigenciaFim) return false;
    return true;
  }

  // Campanhas VIGENTES que valem para o ativo: vínculo no cadastro ou modelo.
  async aplicaveisAoAtivo(ativo: { ofertaFixaId: string | null; marca: string | null; modelo: string | null; descricao: string }) {
    const ofertas = await this.prisma.db.ofertaFixa.findMany({
      where: { ativa: true, OR: [...(ativo.ofertaFixaId ? [{ id: ativo.ofertaFixaId }] : []), { modeloContem: { not: null } }] },
      orderBy: { createdAt: 'asc' },
    });
    return ofertas.filter((o) => this.estaVigente(o) && (o.id === ativo.ofertaFixaId || ativoNaCampanha(o.modeloContem, ativo)));
  }

  async buscar(id: string) {
    const o = await this.prisma.db.ofertaFixa.findFirst({ where: { id } });
    if (!o) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Campanha não encontrada' });
    return o;
  }

  async listar() {
    const ofertas = await this.prisma.db.ofertaFixa.findMany({
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { ativos: true } } },
    });
    return ofertas.map((o) => ({ ...this.api(o), vigente: this.estaVigente(o) }));
  }

  // Regras do molde semanas iniciais (§4-A.3): só semanal, N múltiplo de 4 e o
  // prazo sugerido precisa comportar as N semanas.
  private validar(d: DadosCampanha) {
    const molde = d.molde ?? 'parcela_fixa';
    if (molde !== 'semanas_iniciais') return;
    if (d.frequencia !== 'semanal') {
      throw new UnprocessableEntityException({ erro: 'campanha_invalida', mensagem: 'Campanha com semanas iniciais é só para contrato semanal' });
    }
    try {
      planoSemanasIniciais({ prazoMeses: d.prazoMeses, semanasIniciais: d.semanasIniciais ?? 0 });
    } catch (e) {
      throw new UnprocessableEntityException({
        erro: 'campanha_invalida',
        mensagem: `Semanas iniciais inválidas: ${(e as Error).message} (use 4, 8, 12… semanas e um prazo que as comporte)`,
      });
    }
  }

  async criar(dto: DadosCampanha) {
    this.validar(dto);
    const molde = dto.molde ?? 'parcela_fixa';
    const o = await this.prisma.db.ofertaFixa.create({
      data: {
        nome: dto.nome,
        molde: MOLDE_PRISMA[molde],
        valorEntrada: reais(dto.valorEntrada),
        valorParcela: reais(dto.valorParcela),
        frequencia: dto.frequencia.toUpperCase() as 'MENSAL' | 'QUINZENAL' | 'SEMANAL',
        prazoMeses: dto.prazoMeses,
        semanasIniciais: molde === 'semanas_iniciais' ? dto.semanasIniciais : null,
        modeloContem: dto.modeloContem?.trim() || null,
        vigenciaInicio: dto.vigenciaInicio ?? undefined,
        vigenciaFim: dto.vigenciaFim ?? undefined,
      },
    });
    return this.api(o);
  }

  async atualizar(id: string, dto: Partial<DadosCampanha> & { ativa?: boolean }) {
    const existe = await this.buscar(id);
    const atual = this.api(existe);
    this.validar({
      nome: dto.nome ?? atual.nome,
      molde: dto.molde ?? atual.molde,
      valorEntrada: dto.valorEntrada ?? atual.valorEntrada,
      valorParcela: dto.valorParcela ?? atual.valorParcela,
      frequencia: (dto.frequencia ?? atual.frequencia) as Frequencia,
      prazoMeses: dto.prazoMeses ?? atual.prazoMeses,
      semanasIniciais: dto.semanasIniciais !== undefined ? dto.semanasIniciais : atual.semanasIniciais,
    });
    const o = await this.prisma.db.ofertaFixa.update({
      where: { id },
      data: {
        nome: dto.nome,
        molde: dto.molde ? MOLDE_PRISMA[dto.molde] : undefined,
        valorEntrada: dto.valorEntrada !== undefined ? reais(dto.valorEntrada) : undefined,
        valorParcela: dto.valorParcela !== undefined ? reais(dto.valorParcela) : undefined,
        frequencia: dto.frequencia
          ? (dto.frequencia.toUpperCase() as 'MENSAL' | 'QUINZENAL' | 'SEMANAL')
          : undefined,
        prazoMeses: dto.prazoMeses,
        semanasIniciais: dto.semanasIniciais,
        modeloContem: dto.modeloContem !== undefined ? dto.modeloContem?.trim() || null : undefined,
        ativa: dto.ativa,
        vigenciaInicio: dto.vigenciaInicio,
        vigenciaFim: dto.vigenciaFim,
      },
    });
    return this.api(o);
  }
}
