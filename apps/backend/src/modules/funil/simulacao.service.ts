import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, Periodicidade as PeriodicidadePrisma } from '@prisma/client';
import { rotuloAtivo, rotuloReferencia, precificarSimulacao, planoSemanasIniciais, FrequenciaSimulacao, DIA_MS } from '@azit/utils';
import { PrismaService } from '../../database/prisma.service';
import { ativoOferecivel } from '../ativo/preparacao.regras';
import { ParametrosService, ParametrosVigentes } from '../simulador/parametros.service';
import { OfertaFixaService } from '../simulador/oferta-fixa.service';
import {
  CatalogoFonteService,
  FATORES_CATALOGO,
  ParametrosCatalogoCompraParcelada,
} from '../catalogo/catalogo-fonte.service';
import { CriarSimulacaoDto, SimularOpcaoDto } from './dto/simulacao.dto';
import { FipeService } from '../fipe/fipe.service';
import { referenciaParaApi } from './referencia';

const cent = (d: Prisma.Decimal | null): number =>
  d !== null ? Math.round(Number(d.toString()) * 100) : 0;
const reais = (c: number) => (c / 100).toFixed(2);

const FREQ_PRISMA: Record<FrequenciaSimulacao, PeriodicidadePrisma> = {
  mensal: 'MENSAL',
  quinzenal: 'QUINZENAL',
  semanal: 'SEMANAL',
};
const FREQ_API: Record<string, FrequenciaSimulacao> = {
  MENSAL: 'mensal',
  QUINZENAL: 'quinzenal',
  SEMANAL: 'semanal',
};

// Simulação V3 (Doc 2 §4-A.2, Decisão 2026-07-05): cálculo no BACKEND com
// parâmetros VERSIONADOS. Ao criar, calcula as ofertas padrão (combos
// parametrizados) e a oferta fixa vinculada ao ativo (se houver); cenários
// personalizados entram via "Simular outras opções". A visão do cliente mostra
// só a condição comercial — CI/CR/TR ficam internos.
@Injectable()
export class SimulacaoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly parametros: ParametrosService,
    private readonly ofertaFixa: OfertaFixaService,
    private readonly catalogoFonte: CatalogoFonteService,
    private readonly fipe: FipeService,
  ) {}

  // F2 (doc 02 §17): quando o produto compra_parcelada e a variante do ativo
  // estão ATIVOS no Catálogo, os parâmetros vêm de lá; senão, motor legado.
  // Homologação 04/08 (fonte ÚNICA): simulação SEM ativo usa a variante padrão
  // 'carro' — o valor manual nunca mais cai no motor legado com Catálogo ativo.
  private async fonteCatalogo(ativoId: string | null | undefined): Promise<ParametrosCatalogoCompraParcelada | null> {
    let variante = 'carro';
    if (ativoId) {
      const a = await this.prisma.db.ativo.findFirst({
        where: { id: ativoId },
        select: { varianteCatalogo: true },
      });
      if (!a) return null;
      variante = a.varianteCatalogo;
    }
    return this.catalogoFonte.compraParcelada(variante);
  }

  // Homologação 04/08: proteção embutida CALCULADA do produto PV (Essencial),
  // base = valor à vista (proxy da FIPE). O chumbado da versão fica de fallback
  // — mas NUNCA mais silencioso (Bloco C da auditoria, P2-15: três fontes de
  // proteção divergindo sem rastro): fallback em uso agora é logado.
  private async aplicarProtecaoPV(cat: ParametrosCatalogoCompraParcelada, valorAvista: number): Promise<void> {
    if (!cat.protecaoObrigatoria) return;
    const semanalExata = await this.catalogoFonte.protecaoEssencialSemanalExata(cat.varianteChave, valorAvista);
    if (semanalExata !== null) {
      cat.protecaoSemanalExata = semanalExata;
      cat.protecaoSemanal = Math.round(semanalExata);
      return;
    }
    console.warn(
      `[protecao] produto PV indisponível para variante ${cat.varianteChave} — usando ${cat.protecaoSemanal > 0 ? `fallback CHUMBADO da versão (R$ ${reais(cat.protecaoSemanal)}/sem)` : 'proteção ZERO'} na simulação (calibrar o Catálogo)`,
    );
  }

  // Preço no modo catálogo: motor V3 + componente de proteção (fatores de VALOR
  // 4/2 — homologação 04/08) + fatores de PRAZO do Catálogo (4,3452/2,1726).
  private precificarCatalogo(
    cat: ParametrosCatalogoCompraParcelada,
    valorAvista: number,
    valorEntrada: number,
    prazoMeses: number,
    frequencia: FrequenciaSimulacao,
  ) {
    const r = precificarSimulacao({
      valorAvista,
      valorEntrada,
      prazoMeses,
      frequencia,
      comissaoInicial: cat.comissaoInicial,
      comissaoRecorrente: cat.comissaoRecorrenteMensal,
      taxaMensal: cat.taxaMensal,
      fatorPrecificacaoSemanal: FATORES_CATALOGO.precificacaoSemanal,
      fatorPrecificacaoQuinzenal: FATORES_CATALOGO.precificacaoQuinzenal,
      fatorSemanal: FATORES_CATALOGO.contratoSemanal,
      fatorQuinzenal: FATORES_CATALOGO.contratoQuinzenal,
    });
    // Arredondamento ÚNICO na soma dos componentes (como a planilha faz o ROUND):
    // parcela = round(pmt_exato ÷ fator + proteção_exata).
    const fatorPrec = frequencia === 'mensal' ? 1 : frequencia === 'quinzenal' ? FATORES_CATALOGO.precificacaoQuinzenal : FATORES_CATALOGO.precificacaoSemanal;
    const protecaoExata = this.catalogoFonte.protecaoPorPeriodoExata(cat.protecaoSemanalExata, frequencia);
    return { ...r, parcelaFinal: Math.round(r.parcelaMensalTotalExata / fatorPrec + protecaoExata) };
  }

  // Campanha com semanas iniciais (doc 02 §4-A.3, 10/12): parcela NORMAL do
  // motor vigente sobre (valor de venda − entrada da campanha) no prazo
  // restante (prazo − N÷4 meses); nº de parcelas = o do prazo cheio. Sem
  // "fora do parâmetro": a campanha é a condição aprovada. null = não cabe.
  private async precificarCampanha(
    cat: ParametrosCatalogoCompraParcelada | null,
    params: ParametrosVigentes | null,
    valorAvista: number,
    fixa: { valorEntrada: Prisma.Decimal; semanasIniciais: number | null },
    prazoMeses: number,
  ): Promise<{ parcelaNormal: number; numeroParcelas: number } | null> {
    const entrada = cent(fixa.valorEntrada);
    if (entrada >= valorAvista || !fixa.semanasIniciais) return null;
    const p = cat ? null : (params ?? (await this.parametros.vigente()));
    let plano;
    try {
      plano = planoSemanasIniciais({ prazoMeses, semanasIniciais: fixa.semanasIniciais, fatorPrazoSemanal: p ? p.fatorSemanal : undefined });
    } catch {
      return null;
    }
    const r = cat
      ? this.precificarCatalogo(cat, valorAvista, entrada, plano.mesesRestantes, 'semanal')
      : precificarSimulacao({
          valorAvista,
          valorEntrada: entrada,
          prazoMeses: plano.mesesRestantes,
          frequencia: 'semanal',
          comissaoInicial: p!.comissaoInicial,
          comissaoRecorrente: p!.comissaoRecorrente,
          taxaMensal: p!.taxaMensal,
          fatorPrecificacaoSemanal: p!.fatorPrecificacaoSemanal,
          fatorPrecificacaoQuinzenal: p!.fatorPrecificacaoQuinzenal,
          fatorSemanal: p!.fatorSemanal,
          fatorQuinzenal: p!.fatorQuinzenal,
        });
    return { parcelaNormal: r.parcelaFinal, numeroParcelas: plano.numeroParcelasTotal };
  }

  private dadosOfertaCampanha(
    simulacaoId: string,
    fixa: { id: string; valorEntrada: Prisma.Decimal; valorParcela: Prisma.Decimal; semanasIniciais: number | null },
    prazoMeses: number,
    c: { parcelaNormal: number; numeroParcelas: number },
  ): Prisma.OfertaUncheckedCreateInput {
    return {
      simulacaoId,
      tipo: 'OFERTA_FIXA',
      origemCalculo: 'VALOR_VENDA_ATIVO',
      valorEntrada: fixa.valorEntrada,
      prazoMeses,
      frequencia: 'SEMANAL',
      valorParcela: reais(c.parcelaNormal),
      numeroParcelas: c.numeroParcelas,
      ofertaFixaId: fixa.id,
      semanasIniciais: fixa.semanasIniciais,
      valorSemanaInicial: fixa.valorParcela,
    };
  }

  // Fora do parâmetro (decisão 03/08, opção b): no modo catálogo NÃO bloqueia —
  // a oferta é marcada e a proposta exigirá alçada antes de formalizar.
  private avaliarForaParametro(
    cat: ParametrosCatalogoCompraParcelada,
    dto: { valorEntrada: number; prazoMeses: number },
  ): string | null {
    const motivos: string[] = [];
    if (dto.valorEntrada < cat.entradaMinima) {
      motivos.push(`entrada abaixo da mínima da variante (R$ ${reais(cat.entradaMinima)})`);
    }
    if (dto.prazoMeses < cat.prazoMinMeses || dto.prazoMeses > cat.prazoMaxMeses) {
      motivos.push(`prazo fora da faixa (${cat.prazoMinMeses} a ${cat.prazoMaxMeses} meses)`);
    }
    return motivos.length > 0 ? `Condição fora do parâmetro: ${motivos.join('; ')}` : null;
  }

  private expirada(s: { validaAte: Date | null; status: string }): boolean {
    return (
      !!s.validaAte &&
      s.validaAte < new Date() &&
      (s.status === 'CALCULADA' || s.status === 'APRESENTADA')
    );
  }

  private async auditar(acao: string, entidadeId: string, depois?: unknown) {
    await this.prisma.db.logAuditoria.create({
      data: {
        acao,
        entidade: 'simulacao',
        entidadeId,
        depois: depois ? (JSON.parse(JSON.stringify(depois)) as Prisma.InputJsonValue) : undefined,
      },
    });
  }

  private validarCenario(
    p: ParametrosVigentes,
    valorAvista: number,
    dto: { valorEntrada: number; prazoMeses: number },
  ) {
    if (dto.valorEntrada < p.entradaMinima) {
      throw new UnprocessableEntityException({
        erro: 'entrada_minima',
        mensagem: `A entrada mínima é R$ ${reais(p.entradaMinima)}`,
      });
    }
    if (dto.valorEntrada >= valorAvista) {
      throw new UnprocessableEntityException({
        erro: 'entrada_invalida',
        mensagem: 'A entrada não pode ser maior ou igual ao valor à vista',
      });
    }
    if (dto.prazoMeses < p.prazoMinMeses || dto.prazoMeses > p.prazoMaxMeses) {
      throw new UnprocessableEntityException({
        erro: 'prazo_invalido',
        mensagem: `O prazo deve estar entre ${p.prazoMinMeses} e ${p.prazoMaxMeses} meses`,
      });
    }
  }

  // Tela 1→2: cria a simulação (ativo OU valor manual) e calcula as ofertas
  // padrão + a oferta fixa vinculada ao ativo. Status: CALCULADA.
  async criar(dto: CriarSimulacaoDto) {
    // CPF é obrigatório para simular (decisão Luís 25/11, doc 02 §34.5): o lead
    // do WhatsApp pode ser registrado sem CPF, mas não simula sem ele.
    if (dto.leadId) {
      const lead = await this.prisma.db.lead.findFirst({ where: { id: dto.leadId }, select: { cpf: true } });
      if (!lead) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Lead não encontrado' });
      if (!lead.cpf) {
        throw new UnprocessableEntityException({ erro: 'lead_sem_cpf', mensagem: 'Informe o CPF do lead antes de simular' });
      }
    }
    let ativo: {
      id: string;
      descricao: string;
      status: string;
      valorVenda: Prisma.Decimal | null;
      ofertaFixaId: string | null;
      marca: string | null;
      modelo: string | null;
    } | null = null;
    if (dto.ativoId) {
      ativo = await this.prisma.db.ativo.findFirst({
        where: { id: dto.ativoId },
        select: { id: true, descricao: true, status: true, valorVenda: true, ofertaFixaId: true, marca: true, modelo: true },
      });
      if (!ativo) {
        throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Ativo não encontrado' });
      }
      // Em preparação também simula (doc 02 §25.8) — a tela mostra o alerta.
      if (!ativoOferecivel(ativo.status)) {
        throw new UnprocessableEntityException({
          erro: 'ativo_indisponivel',
          mensagem: 'O ativo não está disponível para simulação',
        });
      }
    }

    // Veículo de REFERÊNCIA (doc 02 §31.1): sem carro no estoque, o operador
    // escolhe marca/modelo/ano na FIPE e o valor à vista é o da Fundação,
    // congelado no dia. Nunca junto com ativo.
    let referenciaId: string | null = null;
    let valorReferencia = 0;
    if (dto.referencia && !ativo) {
      let fipe;
      try {
        fipe = await this.fipe.valorPorCodigos(dto.referencia);
      } catch (e) {
        throw new UnprocessableEntityException({ erro: 'fipe_indisponivel', mensagem: `Não foi possível consultar a FIPE: ${(e as Error).message}` });
      }
      const ref = await this.prisma.db.veiculoReferencia.create({
        data: {
          marca: fipe.marca,
          modelo: fipe.modelo,
          anoModelo: fipe.anoModelo,
          combustivel: fipe.combustivel || null,
          fipeCodigo: fipe.codigoFipe || null,
          valorFipe: reais(fipe.valor),
          fipeReferencia: fipe.referencia,
        },
      });
      referenciaId = ref.id;
      valorReferencia = fipe.valor;
    }

    // VA: cadastro do ativo tem prioridade; depois a referência FIPE; manual só
    // quando não há nenhum dos dois.
    const valorCadastro = ativo?.valorVenda ? cent(ativo.valorVenda) : 0;
    const valorAvista = valorCadastro > 0 ? valorCadastro : valorReferencia > 0 ? valorReferencia : (dto.valorAvista ?? 0);
    const manual = valorCadastro === 0 && valorReferencia === 0;
    if (valorAvista <= 0) {
      throw new UnprocessableEntityException({
        erro: 'sem_valor_avista',
        mensagem: ativo
          ? 'O ativo não tem valor de venda cadastrado — informe o valor à vista manualmente'
          : 'Informe o valor à vista',
      });
    }
    const avisoDivergencia =
      !!dto.valorAvista && valorCadastro > 0 && dto.valorAvista !== valorCadastro
        ? `Valor informado (R$ ${reais(dto.valorAvista)}) diverge do cadastro (R$ ${reais(valorCadastro)}) — usado o valor do cadastro`
        : null;

    // Bloco C da auditoria (15/09): a FONTE decide TODOS os campos — antes,
    // mesmo em modo Catálogo, entradaMinima/validadeDias/parametroVersaoId
    // vinham SEMPRE do motor legado (vazamento P2-13), e o simulador caía sem
    // uma versão legada cadastrada. Agora: Catálogo ativo governa (com
    // fallback explícito ao legado no que a versão não definir); o legado
    // permanece intacto como motor quando o Catálogo não está ativo.
    const cat = await this.fonteCatalogo(ativo?.id);
    const params = cat ? await this.parametros.vigenteOpcional() : await this.parametros.vigente();
    const entradaProvisoria = cat ? cat.entradaMinima : params!.entradaMinima;
    const validadeDias = cat ? (cat.validadeDias ?? params?.validadeDias ?? 3) : params!.validadeDias;

    const simulacao = await this.prisma.db.simulacao.create({
      data: {
        leadId: dto.leadId,
        titularId: dto.titularId,
        ativoId: ativo?.id,
        referenciaId,
        valorAvista: reais(valorAvista),
        valorAvistaManual: manual,
        valorEntrada: reais(entradaProvisoria), // provisório até escolher oferta
        status: 'CALCULADA',
        validaAte: new Date(Date.now() + validadeDias * DIA_MS),
        // Rastreabilidade do legado só quando ele foi consultado/existia.
        parametroVersaoId: params?.id ?? null,
        observacoes: dto.observacoes,
      },
    });

    // Proteção do produto PV antes de qualquer preço (campanha e padrão).
    if (cat) await this.aplicarProtecaoPV(cat, valorAvista);

    // CAMPANHAS (Doc 2 §4-A.3) — vínculo no cadastro ou modelo do ativo, em destaque.
    for (const fixa of ativo ? await this.ofertaFixa.aplicaveisAoAtivo(ativo) : []) {
      if (fixa.molde === 'SEMANAS_INICIAIS') {
        // Semanas iniciais (10/12): N semanas no valor fixo + parcela normal
        // do motor vigente no prazo restante. Prazo sugerido = o da campanha.
        const c = await this.precificarCampanha(cat, params, valorAvista, fixa, fixa.prazoMeses);
        if (c) await this.prisma.db.oferta.create({ data: this.dadosOfertaCampanha(simulacao.id, fixa, fixa.prazoMeses, c) });
        continue;
      }
      // Fator de PRAZO da fonte vigente (Bloco C): Catálogo usa a fonte única
      // 4,3452/2,1726; modo legado mantém as colunas da versão.
      const fator =
        fixa.frequencia === 'MENSAL'
          ? 1
          : fixa.frequencia === 'QUINZENAL'
            ? (cat ? FATORES_CATALOGO.contratoQuinzenal : params!.fatorQuinzenal)
            : (cat ? FATORES_CATALOGO.contratoSemanal : params!.fatorSemanal);
      await this.prisma.db.oferta.create({
        data: {
          simulacaoId: simulacao.id,
          tipo: 'OFERTA_FIXA',
          origemCalculo: 'VALOR_VENDA_ATIVO',
          valorEntrada: fixa.valorEntrada,
          prazoMeses: fixa.prazoMeses,
          frequencia: fixa.frequencia,
          valorParcela: fixa.valorParcela,
          numeroParcelas: Math.max(1, Math.round(fixa.prazoMeses * fator)),
          ofertaFixaId: fixa.id,
        },
      });
    }

    // Ofertas PADRÃO — pula combos cuja entrada não cabe no VA. Fonte: Catálogo
    // (produto/variante ATIVOS) ou combos legados dos parâmetros do simulador.
    const combosPadrao = cat
      ? cat.ofertasPadrao.map((o) => ({ valorEntrada: o.valorEntrada, prazoMeses: o.prazoMeses, frequencia: o.frequencia }))
      : params!.ofertasPadrao;
    for (const combo of combosPadrao) {
      if (combo.valorEntrada >= valorAvista) continue;
      const freqApi = FREQ_API[combo.frequencia] ?? 'semanal';
      const r = cat
        ? this.precificarCatalogo(cat, valorAvista, combo.valorEntrada, combo.prazoMeses, freqApi)
        : precificarSimulacao({
            valorAvista,
            valorEntrada: combo.valorEntrada,
            prazoMeses: combo.prazoMeses,
            frequencia: freqApi,
            comissaoInicial: params!.comissaoInicial,
            comissaoRecorrente: params!.comissaoRecorrente,
            taxaMensal: params!.taxaMensal,
            fatorPrecificacaoSemanal: params!.fatorPrecificacaoSemanal,
            fatorPrecificacaoQuinzenal: params!.fatorPrecificacaoQuinzenal,
            fatorSemanal: params!.fatorSemanal,
            fatorQuinzenal: params!.fatorQuinzenal,
          });
      await this.prisma.db.oferta.create({
        data: {
          simulacaoId: simulacao.id,
          tipo: 'PADRAO',
          origemCalculo: 'VALOR_VENDA_ATIVO',
          valorEntrada: reais(combo.valorEntrada),
          prazoMeses: combo.prazoMeses,
          frequencia: combo.frequencia,
          valorParcela: reais(r.parcelaFinal),
          numeroParcelas: r.numeroParcelas,
        },
      });
    }

    await this.auditar('simulacao_criada', simulacao.id, {
      ativoId: ativo?.id ?? null,
      referenciaId,
      valorAvista,
      manual,
      parametroVersaoId: params?.id ?? null,
      fonte: cat ? 'catalogo' : 'parametros_simulador',
      ...(cat ? { catalogo: { variante: cat.varianteChave, versaoProduto: cat.versaoProduto, versaoVariante: cat.versaoVariante } } : {}),
    });
    return this.detalhe(simulacao.id, avisoDivergencia);
  }

  // Tela 3: cenário personalizado ("Simular outras opções"). No modo catálogo,
  // entrada/prazo fora da faixa NÃO bloqueiam (decisão 03/08): a oferta nasce
  // marcada "fora do parâmetro" e a proposta exigirá alçada na formalização.
  async simularOpcao(simulacaoId: string, dto: SimularOpcaoDto) {
    const s = await this.buscar(simulacaoId);
    this.garantirEditavel(s);
    const valorAvista = cent(s.valorAvista);
    const cat = await this.fonteCatalogo(s.ativoId);
    if (cat) await this.aplicarProtecaoPV(cat, valorAvista);

    // Campanha de semanas iniciais em outro prazo (§4-A.3): entrada e
    // frequência vêm da campanha; o operador escolhe só o prazo.
    if (dto.ofertaFixaId) {
      const ativo = s.ativoId
        ? await this.prisma.db.ativo.findFirst({ where: { id: s.ativoId }, select: { ofertaFixaId: true, marca: true, modelo: true, descricao: true } })
        : null;
      const fixa = ativo ? (await this.ofertaFixa.aplicaveisAoAtivo(ativo)).find((o) => o.id === dto.ofertaFixaId) : undefined;
      if (!fixa || fixa.molde !== 'SEMANAS_INICIAIS') {
        throw new UnprocessableEntityException({ erro: 'campanha_indisponivel', mensagem: 'A campanha não vale para este veículo (desativada, fora de vigência ou de outro modelo)' });
      }
      const params = cat ? null : await this.parametros.vigente();
      const c = await this.precificarCampanha(cat, params, valorAvista, fixa, dto.prazoMeses);
      if (!c) {
        throw new UnprocessableEntityException({ erro: 'prazo_invalido', mensagem: `O prazo precisa ser maior que as ${fixa.semanasIniciais} semanas da campanha` });
      }
      await this.prisma.db.oferta.create({ data: this.dadosOfertaCampanha(simulacaoId, fixa, dto.prazoMeses, c) });
      await this.auditar('simulacao_cenario_calculado', simulacaoId, { ofertaFixaId: fixa.id, prazoMeses: dto.prazoMeses, campanha: true });
      return this.detalhe(simulacaoId);
    }

    let foraParametroMotivo: string | null = null;
    let r: { parcelaFinal: number; numeroParcelas: number };
    if (cat) {
      // Entrada >= valor à vista continua sendo erro duro em qualquer modo.
      if (dto.valorEntrada >= valorAvista) {
        throw new UnprocessableEntityException({
          erro: 'entrada_invalida',
          mensagem: 'A entrada não pode ser maior ou igual ao valor à vista',
        });
      }
      foraParametroMotivo = this.avaliarForaParametro(cat, dto);
      r = this.precificarCatalogo(cat, valorAvista, dto.valorEntrada, dto.prazoMeses, dto.frequencia);
    } else {
      const params = await this.parametros.vigente();
      this.validarCenario(params, valorAvista, dto);
      r = precificarSimulacao({
        valorAvista,
        valorEntrada: dto.valorEntrada,
        prazoMeses: dto.prazoMeses,
        frequencia: dto.frequencia,
        comissaoInicial: params.comissaoInicial,
        comissaoRecorrente: params.comissaoRecorrente,
        taxaMensal: params.taxaMensal,
        fatorPrecificacaoSemanal: params.fatorPrecificacaoSemanal,
        fatorPrecificacaoQuinzenal: params.fatorPrecificacaoQuinzenal,
        fatorSemanal: params.fatorSemanal,
        fatorQuinzenal: params.fatorQuinzenal,
      });
    }
    await this.prisma.db.oferta.create({
      data: {
        simulacaoId,
        tipo: 'PERSONALIZADA',
        origemCalculo: 'VALOR_VENDA_ATIVO',
        valorEntrada: reais(dto.valorEntrada),
        entradaParcelada: dto.entradaParcelada,
        prazoMeses: dto.prazoMeses,
        frequencia: FREQ_PRISMA[dto.frequencia],
        valorParcela: reais(r.parcelaFinal),
        numeroParcelas: r.numeroParcelas,
        foraParametro: foraParametroMotivo !== null,
        foraParametroMotivo,
      },
    });
    await this.auditar('simulacao_cenario_calculado', simulacaoId, {
      ...dto,
      fonte: cat ? 'catalogo' : 'parametros_simulador',
      foraParametro: foraParametroMotivo !== null,
    });
    return this.detalhe(simulacaoId);
  }

  // Marca a condição como apresentada ao cliente (Doc 2 §4-A.2 estados).
  async apresentar(simulacaoId: string) {
    const s = await this.buscar(simulacaoId);
    this.garantirEditavel(s);
    await this.prisma.db.simulacao.update({
      where: { id: simulacaoId },
      data: { status: 'APRESENTADA' },
    });
    await this.auditar('simulacao_apresentada', simulacaoId);
    return { id: simulacaoId, status: 'apresentada' };
  }

  async cancelar(simulacaoId: string) {
    const s = await this.buscar(simulacaoId);
    if (s.status === 'CONVERTIDA') {
      throw new UnprocessableEntityException({
        erro: 'ja_convertida',
        mensagem: 'Simulação já convertida em proposta não pode ser cancelada',
      });
    }
    await this.prisma.db.simulacao.update({
      where: { id: simulacaoId },
      data: { status: 'CANCELADA' },
    });
    await this.auditar('simulacao_cancelada', simulacaoId);
    return { id: simulacaoId, status: 'cancelada' };
  }

  async selecionarOferta(simulacaoId: string, ofertaId: string) {
    const s = await this.buscar(simulacaoId);
    this.garantirEditavel(s);
    const oferta = await this.prisma.db.oferta.findFirst({
      where: { id: ofertaId, simulacaoId },
    });
    if (!oferta) {
      throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Oferta não encontrada' });
    }
    await this.prisma.db.oferta.updateMany({ where: { simulacaoId }, data: { selecionada: false } });
    await this.prisma.db.oferta.update({ where: { id: ofertaId }, data: { selecionada: true } });
    // A entrada da simulação passa a refletir a oferta escolhida.
    await this.prisma.db.simulacao.update({
      where: { id: simulacaoId },
      data: { valorEntrada: oferta.valorEntrada, prazoMeses: oferta.prazoMeses },
    });
    return { simulacaoId, ofertaSelecionada: ofertaId };
  }

  async detalhe(simulacaoId: string, avisoDivergencia: string | null = null) {
    const s = await this.prisma.db.simulacao.findFirst({
      where: { id: simulacaoId },
      include: {
        ativo: { select: { id: true, descricao: true, placa: true } },
        referencia: true,
        lead: { select: { nome: true, cpf: true, telefone: true } },
        titular: { select: { id: true, nome: true, cpfCnpj: true } },
        proposta: { select: { id: true } },
        ofertas: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!s) {
      throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Simulação não encontrada' });
    }
    const idsCampanha = [...new Set(s.ofertas.map((o) => o.ofertaFixaId).filter((x): x is string => !!x))];
    const campanhas = new Map(
      (idsCampanha.length ? await this.prisma.db.ofertaFixa.findMany({ where: { id: { in: idsCampanha } }, select: { id: true, nome: true, molde: true } }) : [])
        .map((c) => [c.id, c]),
    );
    const cliente = s.titular
      ? { nome: s.titular.nome, cpf: s.titular.cpfCnpj, telefone: null as string | null, titularId: s.titular.id }
      : s.lead
        ? { nome: s.lead.nome, cpf: s.lead.cpf, telefone: s.lead.telefone, titularId: null }
        : null;
    return {
      id: s.id,
      status: this.expirada(s) ? 'expirada' : s.status.toLowerCase(),
      validaAte: s.validaAte?.toISOString() ?? null,
      leadId: s.leadId,
      cliente,
      propostaId: s.proposta?.id ?? null,
      ativo: s.ativo ? { id: s.ativo.id, descricao: s.ativo.descricao, placa: s.ativo.placa } : null,
      referencia: s.referencia ? referenciaParaApi(s.referencia) : null,
      valorAvista: cent(s.valorAvista),
      valorAvistaManual: s.valorAvistaManual,
      avisoDivergencia,
      ofertas: s.ofertas.map((o) => ({
        id: o.id,
        tipo: o.tipo.toLowerCase(),
        valorEntrada: cent(o.valorEntrada),
        entradaParcelada: o.entradaParcelada,
        prazoMeses: o.prazoMeses,
        frequencia: FREQ_API[o.frequencia] ?? 'semanal',
        valorParcela: cent(o.valorParcela),
        numeroParcelas: o.numeroParcelas,
        selecionada: o.selecionada,
        foraParametro: o.foraParametro,
        foraParametroMotivo: o.foraParametroMotivo,
        // Campanha de origem (§4-A.3): nome para o card e, no molde semanas
        // iniciais, as N semanas no valor fixo antes da parcela normal.
        campanha: o.ofertaFixaId && campanhas.get(o.ofertaFixaId)
          ? { id: o.ofertaFixaId, nome: campanhas.get(o.ofertaFixaId)!.nome, molde: campanhas.get(o.ofertaFixaId)!.molde.toLowerCase() }
          : null,
        semanasIniciais: o.semanasIniciais,
        valorSemanaInicial: o.valorSemanaInicial ? cent(o.valorSemanaInicial) : null,
      })),
    };
  }

  // Listagem (tela de apoio): status/validade + oferta escolhida + proposta.
  async listar() {
    const simulacoes = await this.prisma.db.simulacao.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        lead: { select: { nome: true } },
        titular: { select: { nome: true } },
        ativo: { select: { descricao: true, placa: true } },
        referencia: { select: { marca: true, modelo: true, anoModelo: true } },
        ofertas: { where: { selecionada: true }, take: 1 },
        proposta: { select: { id: true, status: true } },
      },
    });
    return simulacoes.map((s) => {
      const sel = s.ofertas[0];
      return {
        id: s.id,
        cliente: s.titular?.nome ?? s.lead?.nome ?? '—',
        ativo: s.ativo ? rotuloAtivo(s.ativo) : s.referencia ? rotuloReferencia(s.referencia) : 'Valor manual',
        valorAvista: cent(s.valorAvista),
        valorEntrada: cent(s.valorEntrada),
        status: this.expirada(s) ? 'expirada' : s.status.toLowerCase(),
        validaAte: s.validaAte?.toISOString() ?? null,
        ofertaEscolhida: sel
          ? {
              valorParcela: cent(sel.valorParcela),
              numeroParcelas: sel.numeroParcelas,
              frequencia: FREQ_API[sel.frequencia] ?? 'semanal',
              prazoMeses: sel.prazoMeses,
              semanasIniciais: sel.semanasIniciais,
              valorSemanaInicial: sel.valorSemanaInicial ? cent(sel.valorSemanaInicial) : null,
            }
          : null,
        propostaId: s.proposta?.id ?? null,
        propostaStatus: s.proposta?.status?.toLowerCase() ?? null,
      };
    });
  }

  // Recálculo da condição com o CARRO REAL (doc 02 §31.4 passo 3): mesmo motor,
  // mesma fonte (Catálogo ou legado), mesmo prazo/frequência/entrada da proposta
  // aprovada — muda só o valor à vista (valor de venda do ativo). Usado pela
  // atribuição de veículo da lista de espera.
  async recalcularCondicao(input: { ativoId: string; valorEntrada: number; prazoMeses: number; frequencia: FrequenciaSimulacao }) {
    const ativo = await this.prisma.db.ativo.findFirst({
      where: { id: input.ativoId },
      select: { id: true, valorVenda: true, varianteCatalogo: true },
    });
    if (!ativo) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Ativo não encontrado' });
    const valorAvista = ativo.valorVenda ? cent(ativo.valorVenda) : 0;
    if (valorAvista <= 0) {
      throw new UnprocessableEntityException({ erro: 'ativo_sem_valor', mensagem: 'O ativo não tem valor de venda cadastrado — preencha antes de atribuir' });
    }
    if (input.valorEntrada >= valorAvista) {
      throw new UnprocessableEntityException({ erro: 'entrada_invalida', mensagem: 'A entrada aprovada é maior ou igual ao valor do veículo escolhido' });
    }
    const cat = await this.fonteCatalogo(ativo.id);
    let foraParametroMotivo: string | null = null;
    let r: { parcelaFinal: number; numeroParcelas: number };
    if (cat) {
      await this.aplicarProtecaoPV(cat, valorAvista);
      foraParametroMotivo = this.avaliarForaParametro(cat, input);
      r = this.precificarCatalogo(cat, valorAvista, input.valorEntrada, input.prazoMeses, input.frequencia);
    } else {
      const params = await this.parametros.vigente();
      try {
        this.validarCenario(params, valorAvista, input);
      } catch (e) {
        foraParametroMotivo = (e as { response?: { mensagem?: string } }).response?.mensagem ?? 'Condição fora do parâmetro';
      }
      r = precificarSimulacao({
        valorAvista,
        valorEntrada: input.valorEntrada,
        prazoMeses: input.prazoMeses,
        frequencia: input.frequencia,
        comissaoInicial: params.comissaoInicial,
        comissaoRecorrente: params.comissaoRecorrente,
        taxaMensal: params.taxaMensal,
        fatorPrecificacaoSemanal: params.fatorPrecificacaoSemanal,
        fatorPrecificacaoQuinzenal: params.fatorPrecificacaoQuinzenal,
        fatorSemanal: params.fatorSemanal,
        fatorQuinzenal: params.fatorQuinzenal,
      });
    }
    return { valorAvista, parcelaBase: r.parcelaFinal, numeroParcelas: r.numeroParcelas, foraParametroMotivo, varianteCP: ativo.varianteCatalogo ?? 'carro' };
  }

  private async buscar(id: string) {
    const s = await this.prisma.db.simulacao.findFirst({ where: { id } });
    if (!s) {
      throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Simulação não encontrada' });
    }
    return s;
  }

  private garantirEditavel(s: { status: string; validaAte: Date | null }) {
    if (s.status === 'CONVERTIDA' || s.status === 'CANCELADA') {
      throw new UnprocessableEntityException({
        erro: 'estado_invalido',
        mensagem: 'Simulação já convertida/cancelada não pode ser alterada',
      });
    }
    if (this.expirada(s)) {
      throw new UnprocessableEntityException({
        erro: 'simulacao_expirada',
        mensagem: 'Simulação expirada — crie uma nova para recalcular com os parâmetros vigentes',
      });
    }
  }
}
