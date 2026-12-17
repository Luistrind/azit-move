import {
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  reaisParaCentavos,
  centavosParaReaisString,
  renderTemplate,
  valorPorExtenso,
  numeroPorExtenso,
  dataPorExtenso,
  formatCurrency,
  formatarDiaBR,
  DIA_MS,
  DIAS_POR_PERIODO,
  entradaAVista,
  valorGlobalContrato,
  cobrancaCartaoEntrada,
  entradaDevidaNoPagamento,
  motivoEntradaDividida,
  TIPO_OPERACAO_CONFIRMACAO_VEICULO,
} from '@azit/utils';
import { PrismaService } from '../../database/prisma.service';
import { motivoPreparacaoPendente, preparacaoAbertaDo } from '../ativo/preparacao.regras';
import { ContratoService } from '../contrato/contrato.service';
import { AsaasService } from '../asaas/asaas.service';
import { PropostaService } from './proposta.service';
import { CatalogoFonteService } from '../catalogo/catalogo-fonte.service';
import { NotificacaoService } from '../notificacao/notificacao.service';
import { entradaPagaAMenor, registrarEntradaAMenor, type RecebidoNoGateway } from '../cobranca/entrada-recebida';

const cent = (d: Prisma.Decimal): number => reaisParaCentavos(d.toString());
// Entrada parcelada: 60% à vista (o que a cobrança da entrada pede); os 40%
// restantes entram nas faturas seguintes como intermediárias (doc 02 §4-A.3).
const entradaAVistaDe = entradaAVista;

// Contrato PADRÃO de compra e venda de veículo (modelo oficial — layout fixo,
// dados por placeholder). Ver templates/contrato-veiculo.template.ts.
import { CONTRATO_VEICULO_TEMPLATE } from './templates/contrato-veiculo.template';
import { AssinaturaService } from '../assinatura/assinatura.service';
import { PropostaStatusService } from './proposta-status.service';

// Qualificação da parte no padrão do contrato oficial (campos ausentes são omitidos).
export function qualificarParte(t: {
  nome: string;
  cpfCnpj: string;
  rg?: string | null;
  estadoCivil?: string | null;
  profissao?: string | null;
  endereco?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  estado?: string | null;
  cep?: string | null;
  whatsapp?: string | null;
  email?: string | null;
}): string {
  let txt = [t.nome, 'brasileiro(a)', t.estadoCivil, t.profissao].filter(Boolean).join(', ');
  txt += `, portador(a) do CPF nº ${t.cpfCnpj}`;
  if (t.rg) txt += ` e RG nº ${t.rg}`;
  const endereco = [t.endereco, t.bairro, [t.cidade, t.estado].filter(Boolean).join(' - ')]
    .filter(Boolean)
    .join(', ');
  if (endereco) txt += `, residente e domiciliado(a) na ${endereco}`;
  if (t.cep) txt += `, CEP ${t.cep}`;
  if (t.whatsapp) txt += `, contato WhatsApp ${t.whatsapp}`;
  if (t.email) txt += `, e-mail ${t.email}`;
  return txt;
}

// Instrumento dos contratos APARTADOS (ex: proteção veicular / seguro). Jurídica e
// tributariamente independente do financiamento — NÃO há reserva de domínio.
const APARTADO_TEMPLATE = `INSTRUMENTO PARTICULAR DE CONTRATAÇÃO — {{produto}}

Contrato nº {{numero}}, firmado em {{dataAssinatura}}.

CONTRATANTE: {{cliente}}, CPF/CNPJ {{cpf}}.
CONTRATADA: Azit Move (na qualidade de {{credor}}).

OBJETO: {{produto}} — contrato apartado, vinculado à compra do veículo mas com
existência jurídica própria (independe da compra parcelada do veículo).

CONDIÇÕES:
- Valor total: {{valorTotal}} ({{valorTotalExtenso}}).
- Cobrança: {{numeroParcelas}} de {{valorParcela}}, periodicidade {{periodicidade}}.
- Primeira cobrança em {{dataPrimeiraParcela}}.

Este instrumento não transfere domínio de veículo e não se confunde com o contrato
de compra parcelada do veículo. Documento gerado automaticamente para assinatura digital.`;

// 7.10 Formalização + 7.11 Ativação. A proposta aprovada vira ContratoCredito em
// AGUARDANDO_ASSINATURA, com snapshot congelado e documento gerado por template.
// A ativação cria a cobrança da entrada (Asaas) e, no pagamento, ativa o contrato.
@Injectable()
export class FormalizacaoService {
  private readonly logger = new Logger(FormalizacaoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly contrato: ContratoService,
    private readonly asaas: AsaasService,
    private readonly proposta: PropostaService,
    private readonly catalogoFonte: CatalogoFonteService,
    private readonly notificacao: NotificacaoService,
    private readonly assinatura: AssinaturaService,
    private readonly statusProposta: PropostaStatusService,
  ) {}

  // 7.10 — congela snapshot, gera documento, cria o contrato.
  async formalizar(propostaId: string, parametros?: { dataPrimeiraParcela?: Date; dataPrevistaAtivacao?: Date }) {
    // Gate da Análise de Cadastro (Requisitos v0.2 RF-22): se a proposta tem análise,
    // só formaliza com status LIBERADO_PARA_FORMALIZACAO. Propostas sem análise seguem
    // o fluxo legado (parecer) — transição suave, sem propostas reais no banco.
    const analiseGate = await this.prisma.db.analiseCadastro.findUnique({
      where: { propostaId },
      select: { status: true },
    });
    if (analiseGate && analiseGate.status !== 'LIBERADO_PARA_FORMALIZACAO') {
      throw new UnprocessableEntityException({
        erro: 'analise_nao_liberada',
        mensagem: `Análise de cadastro em ${analiseGate.status} — libere a análise antes de formalizar`,
      });
    }
    // Gate de condição fora do parâmetro (decisão 03/08, opção b): proposta
    // marcada só formaliza com aprovação de alçada APROVADA no motor.
    const marcada = await this.prisma.db.proposta.findFirst({
      where: { id: propostaId },
      select: { foraParametro: true },
    });
    if (marcada?.foraParametro) {
      const aprovada = await this.prisma.db.aprovacao.findFirst({
        where: {
          tipoOperacao: 'condicao_fora_parametro',
          referenciaTipo: 'proposta',
          referenciaId: propostaId,
          status: 'APROVADA',
        },
      });
      // Carro trocado fora do parâmetro (doc 02 §31.7): quem aprovou a
      // confirmação do veículo viu o aviso no dossiê — vale como a alçada.
      const viaConfirmacao = aprovada
        ? null
        : await this.prisma.db.aprovacao.findFirst({
            where: { tipoOperacao: TIPO_OPERACAO_CONFIRMACAO_VEICULO, referenciaTipo: 'proposta', referenciaId: propostaId, status: 'APROVADA', payload: { path: ['foraParametro'], equals: true } },
            orderBy: { updatedAt: 'desc' },
          });
      if (!aprovada && !viaConfirmacao) {
        throw new UnprocessableEntityException({
          erro: 'fora_parametro_sem_aprovacao',
          mensagem:
            'Condição comercial fora do parâmetro — solicite a aprovação de alçada na proposta e aguarde a decisão antes de formalizar',
        });
      }
    }
    const proposta = await this.prisma.db.proposta.findFirst({
      where: { id: propostaId },
      include: {
        titular: true,
        ativo: true,
        parecer: true,
        vinculos: { include: { titular: true } }, // qualificação completa no contrato
        simulacao: { include: { ofertas: true } },
        itens: true,
      },
    });
    if (!proposta) throw this.naoEncontrada();
    if (!['APROVADA', 'EM_FORMALIZACAO'].includes(proposta.status)) {
      throw new UnprocessableEntityException({
        erro: 'estado_invalido',
        mensagem: 'Só formaliza proposta Aprovada ou Em Formalização',
      });
    }
    if (proposta.contratoGeradoId) {
      throw new UnprocessableEntityException({ erro: 'ja_formalizada', mensagem: 'Proposta já gerou contrato' });
    }
    // Fluxo único (doc 02 §31.7, decisão Luís 16/12): toda proposta confirma o
    // carro antes do contrato, e o carro precisa estar reservado PARA ELA — fecha
    // a brecha de dois aprovados no mesmo carro.
    const motivoVeiculo = await this.motivoVeiculoNaoPronto(proposta);
    if (motivoVeiculo) throw new UnprocessableEntityException(motivoVeiculo);
    const ativo = proposta.ativo!;
    // Carro ainda em preparação não gera contrato (doc 02 §25.8, decisão Luís 24/11).
    const preparacao = await preparacaoAbertaDo(this.prisma.db, ativo.id);
    if (preparacao) {
      throw new UnprocessableEntityException({ erro: 'veiculo_em_preparacao', mensagem: motivoPreparacaoPendente(preparacao) });
    }
    // Ressalva do parecer: exige garantidor → precisa do papel.
    if (proposta.parecer?.exigeGarantidor && !proposta.vinculos.some((v) => v.papel === 'GARANTIDOR')) {
      throw new UnprocessableEntityException({
        erro: 'garantidor_exigido',
        mensagem: 'O parecer exige garantidor; adicione o papel antes de formalizar',
      });
    }
    // Gate defensivo: documentos obrigatórios completos (Doc 2 §4-A.5).
    const pendencias = await this.proposta.pendenciasProposta(propostaId);
    if (pendencias.length) {
      throw new UnprocessableEntityException({
        erro: 'documentos_pendentes',
        mensagem: `Documentos obrigatórios pendentes: ${pendencias
          .map((p) => `${p.nome} (${p.faltando.join(', ')})`)
          .join('; ')}`,
      });
    }

    const conta = await this.prisma.db.conta.findFirst({ where: { titularId: proposta.titularId }, select: { id: true } });
    if (!conta) {
      throw new UnprocessableEntityException({ erro: 'sem_conta', mensagem: 'Titular sem conta — promova o lead antes' });
    }

    const valorEntrada = cent(proposta.valorEntrada);
    const valorParcela = cent(proposta.valorParcela);
    // Campanha com semanas iniciais (doc 02 §4-A.3, 10/12): as N primeiras
    // parcelas no valor fixo compõem o valor global (fórmula única em utils).
    const semanasIniciais = proposta.semanasIniciais && proposta.valorSemanaInicial ? proposta.semanasIniciais : null;
    const valorSemanaInicial = semanasIniciais && proposta.valorSemanaInicial ? cent(proposta.valorSemanaInicial) : null;
    const valorTotal = valorGlobalContrato({ valorEntrada, numeroParcelas: proposta.numeroParcelas, valorParcela, semanasIniciais, valorSemanaInicial });
    const dataAssinatura = new Date();
    // V3 (Doc 2 §4-A.3): a periodicidade do contrato vem da FREQUÊNCIA da oferta
    // escolhida (mensal/quinzenal/semanal); legado sem frequência segue semanal.
    const periodicidadeApi = (proposta.frequencia?.toLowerCase() ?? 'semanal') as
      | 'semanal'
      | 'quinzenal'
      | 'mensal';
    const passoDias = DIAS_POR_PERIODO[periodicidadeApi];
    // Parametrização do contrato (reunião 11/07): o operador define a data da
    // primeira parcela (ex.: "toda segunda"); sem escolha, cai no passo padrão.
    const dataPrimeira =
      parametros?.dataPrimeiraParcela && parametros.dataPrimeiraParcela > dataAssinatura
        ? parametros.dataPrimeiraParcela
        : new Date(dataAssinatura.getTime() + passoDias * DIA_MS);

    // Doc 02 §20 passo 12: DUAS datas do operador — previsão de ativação
    // (pagamento da entrada; vira o vencimento da cobrança) e 1º vencimento.
    // ⚠️ Limites PROVISÓRIOS (Regra 12) até as chaves entrarem nos parâmetros
    // do produto no Catálogo: ativação até 7 dias da assinatura; 1º vencimento
    // até 45 dias. Assinatura é imediata — não existe data de assinatura.
    const LIMITE_ATIVACAO_DIAS = 7;
    const LIMITE_PRIMEIRO_VENCIMENTO_DIAS = 45;
    const dataPrevistaAtivacao = parametros?.dataPrevistaAtivacao ?? null;
    if (dataPrevistaAtivacao) {
      const dias = Math.ceil((dataPrevistaAtivacao.getTime() - dataAssinatura.getTime()) / DIA_MS);
      if (dias < 0) {
        throw new UnprocessableEntityException({ erro: 'data_invalida', mensagem: 'A previsão de ativação não pode ser anterior à assinatura' });
      }
      if (dias > LIMITE_ATIVACAO_DIAS) {
        throw new UnprocessableEntityException({
          erro: 'data_fora_do_limite',
          mensagem: `A previsão de ativação deve ficar até ${LIMITE_ATIVACAO_DIAS} dias após a assinatura`,
        });
      }
    }
    {
      const diasPrimeira = Math.ceil((dataPrimeira.getTime() - dataAssinatura.getTime()) / DIA_MS);
      if (diasPrimeira > LIMITE_PRIMEIRO_VENCIMENTO_DIAS) {
        throw new UnprocessableEntityException({
          erro: 'data_fora_do_limite',
          mensagem: `O primeiro vencimento deve ficar até ${LIMITE_PRIMEIRO_VENCIMENTO_DIAS} dias após a assinatura`,
        });
      }
      if (dataPrevistaAtivacao && dataPrimeira <= dataPrevistaAtivacao) {
        throw new UnprocessableEntityException({
          erro: 'data_invalida',
          mensagem: 'O primeiro vencimento precisa ser depois da previsão de ativação (pagamento da entrada)',
        });
      }
    }

    // Carrinho: produtos apartados (seguro) viram contratos próprios; os demais
    // entram como itens recorrentes na cesta do contrato do veículo (§4.8).
    const apartados = proposta.itens.filter((i) => i.apartado);
    const naoApartados = proposta.itens.filter((i) => !i.apartado);
    const itensRecorrentes = naoApartados.map((i) => ({
      descricao: i.nome,
      credor: i.credor.toLowerCase() as 'azit' | 'investidor' | 'terceiro',
      valor: cent(i.valor),
      periodicidade: (i.periodicidade ? i.periodicidade.toLowerCase() : 'semanal') as 'semanal' | 'quinzenal' | 'mensal',
    }));

    // Contrato âncora (veículo) em AGUARDANDO_ASSINATURA SEM cronograma. O cronograma
    // nasce só no pagamento da entrada (ativação) — Decisão 2026-06-29.
    const novo = await this.contrato.criar(
      {
        contaId: conta.id,
        ativoId: ativo.id,
        numero: undefined,
        dataAssinatura,
        dataPrimeiraParcela: dataPrimeira,
        valorTotal,
        valorEntrada,
        numeroParcelas: proposta.numeroParcelas,
        valorParcelaInicial: valorParcela,
        ofertaFixaId: proposta.ofertaFixaId ?? undefined,
        semanasIniciais: semanasIniciais ?? undefined,
        valorSemanaInicial: valorSemanaInicial ?? undefined,
        periodicidade: periodicidadeApi,
        entradaParcelada: proposta.simulacao?.ofertas.find((o) => o.selecionada)?.entradaParcelada ?? false,
        // Doc 02 §4-A.4 (27/09): o produto é COMPRA PARCELADA — o termo
        // "financiamento" nunca aparece para o cliente (fatura, cobrança, instrumento).
        descricaoFinanciamento: `Compra Parcelada ${ativo.descricao}`,
        credor: 'azit',
        itensRecorrentes,
      },
      'AGUARDANDO_ASSINATURA',
      false, // comCronograma = false → nasce na ativação
      { propostaPacoteId: propostaId },
    );

    // Contratos apartados (ex: seguro) — contrato próprio, mesmo ativo/conta,
    // cobrado por igual período (parcelado-shaped). Cronograma nasce na ativação.
    for (const ap of apartados) {
      const valorAp = cent(ap.valor);
      const totalAp = valorAp * proposta.numeroParcelas;
      const apContrato = await this.contrato.criar(
        {
          contaId: conta.id,
          ativoId: ativo.id,
          numero: undefined,
          dataAssinatura,
          dataPrimeiraParcela: dataPrimeira,
          valorTotal: totalAp,
          valorEntrada: 0,
          numeroParcelas: proposta.numeroParcelas,
          valorParcelaInicial: valorAp,
          periodicidade: 'semanal',
          descricaoFinanciamento: ap.nome,
          credor: ap.credor.toLowerCase() as 'azit' | 'investidor' | 'terceiro',
        },
        'AGUARDANDO_ASSINATURA',
        false,
        { verificarEstoque: false, propostaPacoteId: propostaId },
      );

      // Instrumento próprio do contrato apartado (congelado no snapshot).
      const docAp = renderTemplate(APARTADO_TEMPLATE, {
        produto: ap.nome,
        numero: apContrato.numero,
        dataAssinatura: dataPorExtenso(dataAssinatura),
        cliente: proposta.titular.nome,
        cpf: proposta.titular.cpfCnpj,
        credor: ap.credor.toLowerCase(),
        valorTotal: formatCurrency(totalAp),
        valorTotalExtenso: valorPorExtenso(totalAp),
        numeroParcelas: proposta.numeroParcelas,
        valorParcela: formatCurrency(valorAp),
        periodicidade: 'semanal',
        dataPrimeiraParcela: dataPorExtenso(dataPrimeira),
      });
      const snapshotAp = {
        contrato: { numero: apContrato.numero, valorTotal: totalAp, valorEntrada: 0, numeroParcelas: proposta.numeroParcelas, valorParcela: valorAp },
        cliente: { nome: proposta.titular.nome, cpfCnpj: proposta.titular.cpfCnpj, whatsapp: proposta.titular.whatsapp },
        produto: { nome: ap.nome, apartado: true, credor: ap.credor.toLowerCase() },
        documento: docAp,
      };
      await this.prisma.db.contratoCredito.update({
        where: { id: apContrato.id },
        data: { snapshotJson: snapshotAp as unknown as Prisma.InputJsonValue, snapshotLockedAt: new Date() },
      });
    }

    // Papéis migram da proposta para o contrato (Doc 2 §4-A.7).
    for (const v of proposta.vinculos) {
      await this.prisma.db.vinculoPapel.create({
        data: { contratoCreditoId: novo.id, titularId: v.titularId, papel: v.papel },
      });
    }

    // Snapshot congelado + documento gerado (contrato oficial — dados × layout).
    const taxas = await this.prisma.db.contratoCredito.findFirst({
      where: { id: novo.id },
      select: { taxaMultaAtraso: true, taxaJurosAtraso: true },
    });
    const secundarios = proposta.vinculos.filter((v) => v.papel === 'COMPRADOR_SECUNDARIO');
    const garantidores = proposta.vinculos.filter((v) => v.papel === 'GARANTIDOR');
    const letras = ['A', 'B', 'C', 'D'];
    const compradoresBloco = [proposta.titular, ...secundarios.map((v) => v.titular)]
      .map((t, i) => `${letras[i] ?? '•'}) ${qualificarParte(t)}, doravante denominado simplesmente "COMPRADOR".`)
      .join('\n\n');
    const garantidorBloco = garantidores.length
      ? `\nGARANTIDOR (DEVEDOR SOLIDÁRIO):\n${garantidores
          .map((v) => `${qualificarParte(v.titular)}, que assume, em caráter solidário, todas as obrigações do COMPRADOR previstas neste contrato.`)
          .join('\n\n')}\n`
      : '';
    const valorSaldo = valorTotal - valorEntrada;
    const vencimentoPorFreq: Record<string, string> = {
      semanal: 'no mesmo dia das semanas subsequentes',
      quinzenal: 'a cada 15 (quinze) dias, mantendo o mesmo dia da semana',
      mensal: 'no mesmo dia dos meses subsequentes',
    };
    const pluralPorFreq: Record<string, string> = {
      semanal: 'semanais',
      quinzenal: 'quinzenais',
      mensal: 'mensais',
    };
    const assinaturasAdicionais = [...secundarios, ...garantidores]
      .map((v) => `\n\n___________________________________________\n${v.titular.nome}\nCPF: ${v.titular.cpfCnpj} (${v.papel === 'GARANTIDOR' ? 'Garantidor' : 'Comprador solidário'})`)
      .join('');
    // Testemunhas padrão (doc 02 §21 F1.1): as mesmas pessoas configuradas
    // saem impressas aqui e entram como signatárias na ZapSign.
    const paramsAssinatura = await this.assinatura.obterParametros();
    const linhaTestemunha = (nome: string, cpf: string) =>
      nome ? `${nome}\nCPF: ${cpf || '—'}` : 'Nome:\nCPF:';

    const documento = renderTemplate(CONTRATO_VEICULO_TEMPLATE, {
      numero: novo.numero,
      compradoresBloco,
      garantidorBloco,
      veiculoDescricao: ativo.descricao,
      veiculoAnoFabricacao: ativo.anoFabricacao ?? '—',
      veiculoAnoModelo: ativo.anoModelo ?? '—',
      veiculoCor: ativo.cor ?? '—',
      veiculoPlaca: ativo.placa ?? '—',
      veiculoChassi: ativo.chassi ?? '—',
      veiculoRenavam: ativo.renavam ?? '—',
      veiculoOrigem: ativo.origem
        ? ativo.origem.charAt(0) + ativo.origem.slice(1).toLowerCase()
        : '—',
      veiculoCombustivel: ativo.combustivel?.toLowerCase() ?? '—',
      veiculoKm: ativo.quilometragemEntrada ?? '—',
      valorTotal: formatCurrency(valorTotal),
      valorTotalExtenso: valorPorExtenso(valorTotal),
      valorEntrada: formatCurrency(valorEntrada),
      valorEntradaExtenso: valorPorExtenso(valorEntrada),
      valorSaldo: formatCurrency(valorSaldo),
      valorSaldoExtenso: valorPorExtenso(valorSaldo),
      numeroParcelas: proposta.numeroParcelas,
      numeroParcelasExtenso: numeroPorExtenso(proposta.numeroParcelas),
      periodicidadePlural: pluralPorFreq[periodicidadeApi] ?? 'semanais',
      valorParcela: formatCurrency(valorParcela),
      valorParcelaExtenso: valorPorExtenso(valorParcela),
      // Cláusula 3.2 (b) — redação PROVISÓRIA da campanha (jurídico valida):
      // com semanas iniciais, a cláusula diz os dois valores de parcela.
      condicaoParcelas: semanasIniciais && valorSemanaInicial !== null
        ? `sendo as ${semanasIniciais} (${numeroPorExtenso(semanasIniciais)}) primeiras no valor promocional de ${formatCurrency(valorSemanaInicial)} (${valorPorExtenso(valorSemanaInicial)}) cada e as ${proposta.numeroParcelas - semanasIniciais} (${numeroPorExtenso(proposta.numeroParcelas - semanasIniciais)}) seguintes no valor inicial de ${formatCurrency(valorParcela)} (${valorPorExtenso(valorParcela)}) cada`
        : `no valor inicial de ${formatCurrency(valorParcela)} (${valorPorExtenso(valorParcela)}) cada`,
      dataPrimeiraParcela: formatarDiaBR(dataPrimeira),
      vencimentoSubsequente: vencimentoPorFreq[periodicidadeApi] ?? vencimentoPorFreq.semanal,
      taxaMulta: taxas ? Number(taxas.taxaMultaAtraso.toString()) : 2,
      taxaJuros: taxas ? Number(taxas.taxaJurosAtraso.toString()) : 1,
      dataAssinaturaLinha: `VITORIA/ES, ${dataPorExtenso(dataAssinatura)}.`,
      compradorAssinatura: `${proposta.titular.nome}\nCPF: ${proposta.titular.cpfCnpj}`,
      assinaturasAdicionais,
      testemunha1Linha: linhaTestemunha(paramsAssinatura.testemunha1Nome, paramsAssinatura.testemunha1Cpf),
      testemunha2Linha: linhaTestemunha(paramsAssinatura.testemunha2Nome, paramsAssinatura.testemunha2Cpf),
    });
    const snapshot = {
      contrato: { numero: novo.numero, valorTotal, valorEntrada, numeroParcelas: proposta.numeroParcelas, valorParcela, ...(semanasIniciais ? { semanasIniciais, valorSemanaInicial, ofertaFixaId: proposta.ofertaFixaId } : {}) },
      // Doc 02 §20 passo 8: plano de proteção escolhido no upsell (Essencial é
      // o embutido; o adicional já está DENTRO da parcela acima).
      protecao: { plano: proposta.planoProtecao, adicionalPorPeriodo: cent(proposta.adicionalProtecao) },
      cliente: { nome: proposta.titular.nome, cpfCnpj: proposta.titular.cpfCnpj, whatsapp: proposta.titular.whatsapp },
      ativo: { descricao: ativo.descricao, chassi: ativo.chassi, placa: ativo.placa },
      papeis: proposta.vinculos.map((v) => ({ papel: v.papel.toLowerCase(), nome: v.titular.nome, cpfCnpj: v.titular.cpfCnpj })),
      documento,
    };

    // F4: congela a referência da versão do Catálogo usada na contratação —
    // a quitação por componente lê ESTE snapshot, nunca a versão vigente.
    // Homologação 04/08: congela também protS (proteção semanal exata calculada
    // do produto PV na contratação) — o valor da proteção não flutua depois.
    const varianteContratada = ativo.varianteCatalogo ?? 'carro';
    const catContratacao = await this.catalogoFonte.compraParcelada(varianteContratada);
    let protS: number | null = null;
    if (catContratacao?.protecaoObrigatoria) {
      const baseAvista = proposta.simulacao?.valorAvista ? cent(proposta.simulacao.valorAvista) : 0;
      protS =
        (await this.catalogoFonte.protecaoEssencialSemanalExata(varianteContratada, baseAvista)) ??
        catContratacao.protecaoSemanalExata;
    }
    await this.prisma.db.contratoCredito.update({
      where: { id: novo.id },
      data: {
        snapshotJson: snapshot as unknown as Prisma.InputJsonValue,
        snapshotLockedAt: new Date(),
        dataPrevistaAtivacao,
        catalogoVersaoRef: catContratacao
          ? JSON.stringify({
              variante: varianteContratada,
              vp: catContratacao.versaoProduto,
              vv: catContratacao.versaoVariante,
              ...(protS !== null ? { protS } : {}),
            })
          : null,
      },
    });
    await this.prisma.db.proposta.update({
      where: { id: propostaId },
      data: { contratoGeradoId: novo.id },
    });
    // Status derivado dos fatos (04/11): contrato gerado = convertida.
    await this.statusProposta.sincronizar(propostaId, `contrato ${novo.numero} gerado`);

    this.logger.log(`Proposta ${propostaId} formalizada → contrato ${novo.numero} (aguardando assinatura)`);
    return { contratoId: novo.id, numero: novo.numero, status: 'aguardando_assinatura', documento, snapshot };
  }

  // Status do contrato + assinaturas (para a tela de conclusão da proposta).
  async statusContrato(contratoId: string) {
    const c = await this.prisma.db.contratoCredito.findFirst({
      where: { id: contratoId },
      select: { id: true, numero: true, status: true, valorEntrada: true, entradaParcelada: true, assinaturaTitularEm: true, assinaturaAzitEm: true, cronogramaGeradoEm: true },
    });
    if (!c) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Contrato não encontrado' });
    const entrada = cent(c.valorEntrada);
    return {
      id: c.id,
      numero: c.numero,
      status: c.status.toLowerCase(),
      entrada,
      entradaAVista: entradaAVistaDe(entrada, c.entradaParcelada),
      entradaParcelada: c.entradaParcelada,
      assinadoTitular: !!c.assinaturaTitularEm,
      assinadoAzit: !!c.assinaturaAzitEm,
      ambasAssinaturas: !!c.assinaturaTitularEm && !!c.assinaturaAzitEm,
      cronogramaGerado: !!c.cronogramaGeradoEm,
    };
  }

  // Status do PACOTE de contratos de uma proposta (veículo + apartados) para a
  // tela de conclusão: assina cada contrato; cobra a entrada quando todos assinados.
  // Contrato CANCELADO (ENCERRADO) que ficou no pacote de uma reformalização
  // (caso Tatiana 27/10: 2026100005 cancelado → 2026100006) sai da lista: não
  // é assinável nem bloqueia a entrada do contrato novo — só é citado como
  // "anterior cancelado" para o operador saber que existiu.
  async statusPacote(propostaId: string) {
    const contratos = await this.prisma.db.contratoCredito.findMany({
      where: { propostaPacoteId: propostaId, status: { not: 'ENCERRADO' } },
      select: {
        id: true, numero: true, status: true, valorEntrada: true, entradaParcelada: true,
        assinaturaTitularEm: true, assinaturaAzitEm: true, cronogramaGeradoEm: true,
        entradaLinkPagamento: true, entradaCartaoParcelas: true, entradaCartaoTotal: true,
        entradaCartaoValor: true, entradaCartaoConfirmadoEm: true, entradaPixLink: true, entradaPixAsaasId: true,
        itensContratados: { where: { natureza: 'PARCELADO' }, select: { descricao: true }, take: 1 },
      },
      orderBy: { createdAt: 'asc' },
    });
    const cancelados = await this.prisma.db.contratoCredito.findMany({
      where: { propostaPacoteId: propostaId, status: 'ENCERRADO' },
      select: { id: true, numero: true, dataEncerramento: true },
      orderBy: { createdAt: 'asc' },
    });
    const lista = contratos.map((c) => {
      const entrada = cent(c.valorEntrada);
      return {
        id: c.id,
        numero: c.numero,
        descricao: c.itensContratados[0]?.descricao ?? c.numero,
        status: c.status.toLowerCase(),
        entrada,
        entradaAVista: entradaAVistaDe(entrada, c.entradaParcelada),
        entradaParcelada: c.entradaParcelada,
        ancora: entrada > 0,
        assinadoTitular: !!c.assinaturaTitularEm,
        assinadoAzit: !!c.assinaturaAzitEm,
        ambasAssinaturas: !!c.assinaturaTitularEm && !!c.assinaturaAzitEm,
        cronogramaGerado: !!c.cronogramaGeradoEm,
        // Cobrança da entrada emitida (doc 02 §4-A.3, 14/12): link do Asaas e, no
        // cartão, nº de parcelas e total com o acréscimo do cartão.
        // Entrada DIVIDIDA (16/12): parte no cartão e o restante no Pix, um link
        // por vez — o Pix nasce quando o cartão é aprovado.
        entradaCobranca: {
          link: c.entradaLinkPagamento ?? null,
          forma: c.entradaCartaoValor != null ? ('dividida' as const) : c.entradaCartaoParcelas ? ('cartao' as const) : ('pix' as const),
          parcelas: c.entradaCartaoParcelas ?? null,
          total: c.entradaCartaoTotal == null ? null : cent(c.entradaCartaoTotal),
          valorCartao: c.entradaCartaoValor == null ? null : cent(c.entradaCartaoValor),
          valorPix: c.entradaCartaoValor == null ? null : entradaAVistaDe(entrada, c.entradaParcelada) - cent(c.entradaCartaoValor),
          cartaoAprovadoEm: c.entradaCartaoConfirmadoEm?.toISOString() ?? null,
          pixGerado: !!c.entradaPixAsaasId,
          pixLink: c.entradaPixLink ?? null,
        },
      };
    });
    const ancora = lista.find((c) => c.ancora) ?? lista[0] ?? null;
    return {
      propostaId,
      ancoraId: ancora?.id ?? null,
      entrada: ancora?.entrada ?? 0,
      entradaAVista: ancora?.entradaAVista ?? 0,
      entradaParcelada: ancora?.entradaParcelada ?? false,
      entradaCobranca: ancora?.entradaCobranca ?? null,
      contratos: lista,
      contratosCancelados: cancelados.map((c) => ({ id: c.id, numero: c.numero, canceladoEm: c.dataEncerramento?.toISOString() ?? null })),
      todasAssinaturas: lista.length > 0 && lista.every((c) => c.ambasAssinaturas),
      cronogramaGerado: lista.length > 0 && lista.every((c) => c.cronogramaGerado),
    };
  }

  // Assinatura mock removida em 18/08 (doc 02 §21): a assinatura é exclusivamente
  // digital via ZapSign; a do contrato ÂNCORA vale para o pacote até a F2.

  // 7.11 — Ativação: cria a cobrança da entrada (Asaas) e marca aguardando pagamento.
  // Exige as duas assinaturas (titular + Azit).
  // Forma da cobrança da entrada (doc 02 §4-A.3, 14/12): Pix (padrão) ou cartão
  // de crédito em 1× a 12×, com o acréscimo do cartão pago pelo cliente.
  // Entrada DIVIDIDA (16/12): `valorCartao` (centavos de face) vai no cartão e o
  // restante num Pix gerado quando o cartão é aprovado (gerarPixRestanteEntrada).
  async ativar(contratoId: string, forma: { forma?: 'PIX' | 'CARTAO' | 'DIVIDIDA'; parcelas?: number; valorCartao?: number } = {}) {
    const contrato = await this.prisma.db.contratoCredito.findFirst({
      where: { id: contratoId },
      include: { conta: { include: { titular: { select: { id: true, nome: true, cpfCnpj: true, email: true, whatsapp: true, asaasCustomerId: true } } } } },
    });
    if (!contrato) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Contrato não encontrado' });
    await this.validarProntoParaEntrada(contrato);

    // Contrato SEM entrada (doc 02 §4-A.3, 2026-08-16): upgrade de veículo e
    // Reembolso Parcelado podem nascer sem entrada — nada a cobrar (o Asaas
    // recusa cobrança de valor zero); dia zero imediato, assinaturas já validadas.
    if (cent(contrato.valorEntrada) === 0) {
      const r = await this.ativarPacotePorPagamento(contrato.id);
      return {
        contratoId: contrato.id,
        numero: contrato.numero,
        status: 'ativo',
        entrada: 0,
        entradaAVista: 0,
        entradaParcelada: false,
        cobranca: null,
        contratosAtivados: r.contratosAtivados,
      };
    }

    // Cartão da entrada dividida já aprovado: a forma não se troca mais — o que
    // falta é o Pix do restante (gerarPixRestanteEntrada).
    if (contrato.entradaCartaoConfirmadoEm) {
      throw new UnprocessableEntityException({
        erro: 'cartao_ja_aprovado',
        mensagem: 'O cartão da entrada já foi aprovado. Falta só o Pix do restante — gere-o pela proposta.',
      });
    }

    // Entrada parcelada: cobra só os 60% à vista agora; os 40% diluídos já estão
    // nas faturas seguintes como intermediárias (Doc 2 §4-A.3).
    const valorEntrada = cent(contrato.valorEntrada);
    const valorAVista = entradaAVistaDe(valorEntrada, contrato.entradaParcelada);
    // Entrada dividida (16/12): o cartão cobra só a parte dele (com o acréscimo
    // sobre ela); a conta e os limites moram em @azit/utils (Regra 16).
    const dividida = forma.forma === 'DIVIDIDA';
    if (dividida) {
      const motivo = motivoEntradaDividida(valorAVista, forma.valorCartao ?? 0);
      if (motivo) throw new UnprocessableEntityException({ erro: 'entrada_dividida_invalida', mensagem: motivo });
    }
    const valorNoCartao = dividida ? forma.valorCartao! : valorAVista;

    // Garante o cliente no Asaas antes da 1ª cobrança (pré-requisito do gateway real).
    const customerId = await this.garantirCliente(contrato.conta.titular);
    const vencimentoEntrada = this.vencimentoDaEntrada(contrato.dataPrevistaAtivacao);
    // Cartão (doc 02 §4-A.3, 14/12): o total leva o acréscimo do cartão, para a
    // Azit receber a entrada cheia líquida da tarifa (a conta mora em @azit/utils).
    const cartao = forma.forma === 'CARTAO' || dividida ? cobrancaCartaoEntrada(valorNoCartao, forma.parcelas ?? 1) : null;

    // Trocar a forma de pagamento: a cobrança anterior da entrada sai do Asaas
    // antes de nascer a nova — o cliente nunca fica com duas para pagar. Se o
    // Asaas recusa (ex.: já paga/confirmada), nada muda.
    if (contrato.entradaCobrancaAsaasId) {
      const removida = contrato.entradaCartaoParcelamentoId
        ? await this.asaas.removerParcelamento(contrato.entradaCartaoParcelamentoId)
        : await this.asaas.removerCobranca(contrato.entradaCobrancaAsaasId);
      if (!removida) {
        throw new UnprocessableEntityException({
          erro: 'cobranca_anterior_nao_removida',
          mensagem: 'Não consegui remover no Asaas a cobrança da entrada anterior (ela pode já estar paga). Confira no Asaas antes de gerar outra.',
        });
      }
    }

    const cobranca = await this.asaas.criarCobranca({
      externalReference: `ativacao:${contrato.id}`,
      valor: cartao ? cartao.total : valorAVista,
      vencimento: vencimentoEntrada,
      descricao: dividida
        ? `Entrada do contrato ${contrato.numero} — parte no cartão (R$ ${centavosParaReaisString(valorNoCartao)} de R$ ${centavosParaReaisString(valorAVista)}) em ${cartao!.parcelas}×`
        : `Entrada do contrato ${contrato.numero}${contrato.entradaParcelada ? ' (à vista 60%)' : ''}${cartao ? ` — cartão em ${cartao.parcelas}×` : ''}`,
      customerId,
      ...(cartao
        ? { formaPagamento: 'CREDIT_CARD' as const, parcelas: cartao.parcelas }
        : { multaPct: Number(contrato.taxaMultaAtraso.toString()), jurosPct: Number(contrato.taxaJurosAtraso.toString()) }),
    });
    await this.prisma.db.contratoCredito.update({
      where: { id: contrato.id },
      // Guarda o id da cobrança: a materialização da entrada no dia zero amarra a
      // fatura interna a esta cobrança do Asaas (doc 02 §4-A.3, 2026-08-16). No
      // cartão parcelado é a 1ª parcela; o parcelamento fica ao lado.
      data: {
        status: 'AGUARDANDO_PAGAMENTO_INICIAL',
        entradaCobrancaAsaasId: cobranca.id,
        entradaLinkPagamento: cobranca.invoiceUrl ?? null,
        entradaCartaoParcelas: cartao ? cartao.parcelas : null,
        entradaCartaoTotal: cartao ? centavosParaReaisString(cartao.total) : null,
        entradaCartaoParcelamentoId: cobranca.parcelamentoId ?? null,
        entradaCartaoValor: dividida ? centavosParaReaisString(valorNoCartao) : null,
        entradaPixAsaasId: null,
        entradaPixLink: null,
      },
    });
    await this.notificacao.emitir({
      titulo: `Cobrança da entrada gerada — contrato ${contrato.numero}`,
      corpo: dividida
        ? `Entrada dividida: cartão em ${cartao!.parcelas}× — R$ ${centavosParaReaisString(cartao!.total)} (parte de R$ ${centavosParaReaisString(valorNoCartao)} + acréscimo do cartão). Aprovado o cartão, o Pix do restante (R$ ${centavosParaReaisString(valorAVista - valorNoCartao)}) é gerado e o pagamento dele ativa o contrato.`
        : cartao
        ? `Cartão em ${cartao.parcelas}× — R$ ${centavosParaReaisString(cartao.total)} (entrada de R$ ${centavosParaReaisString(valorAVista)} + acréscimo do cartão). A aprovação do cartão ativa o contrato automaticamente.`
        : `R$ ${centavosParaReaisString(valorAVista)} com vencimento em ${formatarDiaBR(vencimentoEntrada)}. O pagamento ativa o contrato automaticamente.`,
      rota: `/contratos/${contrato.id}`,
      tipo: 'DINHEIRO',
      area: 'COMERCIAL',
    });
    return {
      contratoId: contrato.id,
      numero: contrato.numero,
      status: 'aguardando_pagamento_inicial',
      entrada: valorEntrada,
      entradaAVista: valorAVista,
      entradaParcelada: contrato.entradaParcelada,
      cobranca: { id: cobranca.id, valor: cobranca.value, simulada: cobranca.simulada, link: cobranca.invoiceUrl ?? null },
      cartao,
      dividida: dividida ? { valorCartao: valorNoCartao, valorPix: valorAVista - valorNoCartao } : null,
    };
  }

  // Doc 02 §20 passo 12: a entrada vence na data PREVISTA DE ATIVAÇÃO combinada
  // com o cliente; sem data combinada (ou já passada), cai no padrão de 3 dias.
  private vencimentoDaEntrada(dataPrevistaAtivacao: Date | null): Date {
    return dataPrevistaAtivacao && dataPrevistaAtivacao.getTime() > Date.now() - DIA_MS
      ? dataPrevistaAtivacao
      : new Date(Date.now() + 3 * DIA_MS);
  }

  // Entrada DIVIDIDA (doc 02 §4-A.3, 16/12): aprovado o cartão, gera o Pix do
  // restante — o pagamento dele é o dia zero. Chamado pela aprovação do cartão
  // e pela tela (gerar de novo, ex.: Pix vencido ou falha do Asaas). Um Pix
  // anterior em aberto sai do Asaas antes (o cliente nunca fica com dois).
  async gerarPixRestanteEntrada(contratoId: string) {
    const contrato = await this.prisma.db.contratoCredito.findFirst({
      where: { id: contratoId, deletedAt: null },
      include: { conta: { include: { titular: { select: { id: true, nome: true, cpfCnpj: true, email: true, whatsapp: true, asaasCustomerId: true } } } } },
    });
    if (!contrato) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Contrato não encontrado' });
    if (contrato.entradaCartaoValor == null || !contrato.entradaCartaoConfirmadoEm) {
      throw new UnprocessableEntityException({ erro: 'cartao_nao_aprovado', mensagem: 'O Pix do restante só nasce depois de o cartão da entrada ser aprovado.' });
    }
    if (contrato.entradaPagaEm || contrato.status !== 'AGUARDANDO_PAGAMENTO_INICIAL') {
      throw new UnprocessableEntityException({ erro: 'entrada_ja_paga', mensagem: 'A entrada deste contrato já está paga.' });
    }
    const valorAVista = entradaAVistaDe(cent(contrato.valorEntrada), contrato.entradaParcelada);
    const valorPix = entradaDevidaNoPagamento(valorAVista, cent(contrato.entradaCartaoValor));
    if (contrato.entradaPixAsaasId && !(await this.asaas.removerCobranca(contrato.entradaPixAsaasId))) {
      throw new UnprocessableEntityException({
        erro: 'cobranca_anterior_nao_removida',
        mensagem: 'Não consegui remover no Asaas o Pix anterior do restante (ele pode já estar pago). Confira no Asaas antes de gerar outro.',
      });
    }
    const customerId = await this.garantirCliente(contrato.conta.titular);
    const vencimento = this.vencimentoDaEntrada(contrato.dataPrevistaAtivacao);
    const cobranca = await this.asaas.criarCobranca({
      externalReference: `ativacao:${contrato.id}`,
      valor: valorPix,
      vencimento,
      descricao: `Entrada do contrato ${contrato.numero} — restante no Pix (R$ ${centavosParaReaisString(valorPix)} de R$ ${centavosParaReaisString(valorAVista)})`,
      customerId,
      multaPct: Number(contrato.taxaMultaAtraso.toString()),
      jurosPct: Number(contrato.taxaJurosAtraso.toString()),
    });
    await this.prisma.db.contratoCredito.update({
      where: { id: contrato.id },
      data: { entradaPixAsaasId: cobranca.id, entradaPixLink: cobranca.invoiceUrl ?? null },
    });
    await this.notificacao.emitir({
      titulo: `Cartão aprovado — Pix do restante da entrada gerado (${contrato.numero})`,
      corpo: `Envie ao cliente o Pix de R$ ${centavosParaReaisString(valorPix)} com vencimento em ${formatarDiaBR(vencimento)}. O pagamento dele ativa o contrato.`,
      rota: contrato.propostaPacoteId ? `/propostas/${contrato.propostaPacoteId}` : `/contratos/${contrato.id}`,
      tipo: 'DINHEIRO',
      area: 'COMERCIAL',
    });
    return { contratoId: contrato.id, numero: contrato.numero, valorPix, vencimento: vencimento.toISOString(), link: cobranca.invoiceUrl ?? null, simulada: cobranca.simulada };
  }

  // Portão da entrada (doc 02 §4-A.3): pacote todo assinado (titular + Azit),
  // contrato aguardando assinatura/pagamento inicial e veículo com estrutura
  // jurídica. Vale para GERAR a cobrança e para REGISTRAR a entrada paga por fora.
  async validarProntoParaEntrada(contrato: {
    propostaPacoteId: string | null; assinaturaTitularEm: Date | null; assinaturaAzitEm: Date | null; status: string; ativoId: string | null;
  }) {
    // Pacote: todos os contratos VIVOS da proposta (veículo + apartados) precisam
    // estar assinados pelo titular e pela Azit antes de cobrar a entrada. O
    // contrato cancelado de uma formalização anterior (ENCERRADO) não conta —
    // senão bloquearia a entrada do contrato novo para sempre.
    if (contrato.propostaPacoteId) {
      const pendente = await this.prisma.db.contratoCredito.findFirst({
        where: {
          propostaPacoteId: contrato.propostaPacoteId,
          status: { not: 'ENCERRADO' },
          OR: [{ assinaturaTitularEm: null }, { assinaturaAzitEm: null }],
        },
        select: { numero: true },
      });
      if (pendente) {
        throw new UnprocessableEntityException({
          erro: 'assinatura_pendente',
          mensagem: 'Todos os contratos do pacote precisam estar assinados (titular + Azit) antes de cobrar a entrada',
        });
      }
    } else if (!contrato.assinaturaTitularEm || !contrato.assinaturaAzitEm) {
      throw new UnprocessableEntityException({
        erro: 'assinatura_pendente',
        mensagem: 'O contrato precisa estar assinado pelo titular e pela Azit antes de cobrar a entrada',
      });
    }
    if (!['AGUARDANDO_ASSINATURA', 'AGUARDANDO_PAGAMENTO_INICIAL'].includes(contrato.status)) {
      throw new UnprocessableEntityException({
        erro: 'estado_invalido',
        mensagem: 'Contrato não está aguardando assinatura/pagamento inicial',
      });
    }
    // Gate do dia zero (doc 02 §4-A.3): a origem de capital deixou de ser
    // exigida em 20/09 (§19) — o lastro é a estrutura jurídica, obrigatória no
    // cadastro do ativo. O que ainda barra aqui é o contrato sem estrutura, que
    // deixaria o recebível sem dono de capital.
    if (contrato.ativoId) {
      const ativo = await this.prisma.db.ativo.findFirst({
        where: { id: contrato.ativoId },
        select: { estruturaJuridicaId: true },
      });
      if (!ativo?.estruturaJuridicaId) {
        throw new UnprocessableEntityException({
          erro: 'estrutura_ausente',
          mensagem: 'O veículo deste contrato não tem estrutura jurídica dona — vincule em Frota e estoque antes de gerar a cobrança da entrada (é ela que lastreia os recebíveis)',
        });
      }
    }
  }

  // Garante o cadastro do cliente no Asaas (idempotente): reaproveita o id salvo
  // ou cria e persiste. Em modo simulado o AsaasService devolve um id determinístico.
  private async garantirCliente(titular: {
    id: string; nome: string; cpfCnpj: string; email: string | null; whatsapp: string; asaasCustomerId: string | null;
  }): Promise<string> {
    const reutilizavel = this.asaas.clienteReutilizavel(titular.asaasCustomerId);
    if (reutilizavel) return reutilizavel;
    const customerId = await this.asaas.criarCliente({
      titularId: titular.id, nome: titular.nome, cpfCnpj: titular.cpfCnpj, email: titular.email, telefone: titular.whatsapp,
    });
    await this.prisma.db.titular.update({ where: { id: titular.id }, data: { asaasCustomerId: customerId } });
    return customerId;
  }

  // "Dia zero": o pagamento da entrada gera o cronograma e ativa o contrato âncora
  // e TODOS os contratos do pacote (apartados — ex: seguro). Chamado tanto pelo
  // webhook PAYMENT_RECEIVED (ref ativacao:) quanto pelo simulador dev.
  async ativarPacotePorPagamento(contratoId: string, paymentDate?: string, recebido?: RecebidoNoGateway) {
    const contrato = await this.prisma.db.contratoCredito.findFirst({
      where: { id: contratoId },
      select: {
        id: true, numero: true, propostaPacoteId: true, contaId: true,
        valorEntrada: true, entradaParcelada: true, entradaPagaEm: true, entradaCobrancaAsaasId: true,
        entradaCartaoValor: true, entradaCartaoConfirmadoEm: true, entradaPixAsaasId: true,
      },
    });
    if (!contrato) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Contrato não encontrado' });
    // Contrato CANCELADO nunca reativa (Bloco B, 15/09): se a entrada de um
    // contrato expirado/cancelado for paga depois, o dinheiro NÃO gera
    // cronograma — vira alerta para a carteira tratar a devolução.
    const atual = await this.prisma.db.contratoCredito.findFirst({
      where: { id: contrato.id },
      select: { status: true },
    });
    if (atual?.status === 'ENCERRADO') {
      await this.notificacao.emitir({
        titulo: `Pagamento recebido de contrato CANCELADO (${contrato.numero})`,
        corpo: 'A entrada foi paga após o cancelamento/expiração do contrato — trate a devolução ou a reformalização com o cliente.',
        rota: `/contratos/${contrato.id}`,
        tipo: 'DINHEIRO',
        area: 'CARTEIRA_COBRANCA',
      });
      return { contratoId: contrato.id, numero: contrato.numero, status: 'cancelado', cronogramaGerado: false, contratosAtivados: 0 };
    }
    // Entrada paga A MENOR (decisão Luís 15/11, doc 02 §4-A.3 e §32.6): pagamento
    // em parte existe só dentro das faturas. Recebido abaixo da entrada cobrada
    // (os 60% à vista, na entrada parcelada) NÃO é "dia zero": nada de cronograma,
    // o recebimento fica registrado e a carteira trata à mão.
    // Entrada dividida (16/12): com o cartão aprovado, o pagamento cobre só o restante.
    const parteCartaoAprovada = contrato.entradaCartaoConfirmadoEm && contrato.entradaCartaoValor != null ? cent(contrato.entradaCartaoValor) : null;
    const entradaCobrada = entradaDevidaNoPagamento(entradaAVistaDe(cent(contrato.valorEntrada), contrato.entradaParcelada), parteCartaoAprovada);
    if (!contrato.entradaPagaEm && entradaPagaAMenor(recebido?.valorRecebido, entradaCobrada)) {
      await registrarEntradaAMenor(this.prisma.db, {
        entidade: 'contrato_credito',
        entidadeId: contrato.id,
        oQue: `Entrada do contrato ${contrato.numero}`,
        consequencia: 'O contrato NÃO foi ativado e o cronograma não foi gerado.',
        rota: `/contratos/${contrato.id}`,
        valorRecebido: recebido!.valorRecebido!,
        valorEntrada: entradaCobrada,
        pagamentoId: recebido?.pagamentoId,
      });
      return { contratoId: contrato.id, numero: contrato.numero, status: 'entrada_a_menor', cronogramaGerado: false, contratosAtivados: 0 };
    }
    const pacote = contrato.propostaPacoteId
      ? await this.prisma.db.contratoCredito.findMany({
          where: { propostaPacoteId: contrato.propostaPacoteId, status: { not: 'ENCERRADO' } },
          select: { id: true, numero: true },
        })
      : [{ id: contrato.id, numero: contrato.numero }];
    // Crédito avulso COM entrada (sem proposta) é produto ADICIONAL de conta
    // que já fatura → herda o dia do ciclo (correção 15/09). A originação
    // nativa (tem proposta) preserva a data PARAMETRIZADA na formalização.
    const temProposta = await this.prisma.db.proposta.count({
      where: { OR: [{ contratoGeradoId: contrato.id }, { contratosPacote: { some: { id: contrato.id } } }] },
    });
    if (temProposta === 0) {
      await this.contrato.alinharAoCicloDaConta(contrato.id);
    }
    for (const c of pacote) {
      await this.contrato.ativarComCronograma(c.id);
    }
    await this.materializarEntradaPaga(contrato, paymentDate);
    const semEntrada = cent(contrato.valorEntrada) === 0;
    await this.notificacao.emitir({
      titulo: semEntrada ? `Contrato ${contrato.numero} ativado (sem entrada)` : `Entrada paga — contrato ${contrato.numero} ativado`,
      corpo: `Cronograma gerado e ${pacote.length > 1 ? `${pacote.length} contratos do pacote ativados` : 'contrato ativado'} automaticamente (dia zero).`,
      rota: `/contratos/${contrato.id}`,
      tipo: 'DINHEIRO',
      area: 'CONTRATOS',
    });
    this.logger.log(`Pacote ativado (${pacote.length} contrato(s)): entrada paga → cronogramas gerados.`);
    return { contratoId: contrato.id, numero: contrato.numero, status: 'ativo', cronogramaGerado: true, contratosAtivados: pacote.length };
  }

  async contratoExiste(contratoId: string): Promise<boolean> {
    return (await this.prisma.db.contratoCredito.count({ where: { id: contratoId } })) > 0;
  }

  // Entrada do contrato VENCIDA sem pagamento (auditoria 15/09, P0-3): alerta a
  // carteira com a ação na ficha — reemitir a cobrança ou tratar o caso. A
  // expiração automática do contrato é decisão de domínio pendente (Bloco B).
  async alertarEntradaVencida(contratoId: string) {
    const contrato = await this.prisma.db.contratoCredito.findFirst({
      where: { id: contratoId, status: 'AGUARDANDO_PAGAMENTO_INICIAL' },
      select: {
        id: true, numero: true, valorEntrada: true, entradaParcelada: true, entradaCartaoValor: true, entradaCartaoConfirmadoEm: true,
        conta: { select: { titular: { select: { nome: true } } } },
      },
    });
    if (!contrato) return { resultado: 'ignorado' }; // já ativado/cancelado
    // Entrada dividida com o cartão aprovado (16/12): venceu a parte do Pix —
    // segunda parte não paga = avisa e trata à mão (doc 02 §4-A.3).
    if (contrato.entradaCartaoConfirmadoEm && contrato.entradaCartaoValor != null) {
      const cartao = cent(contrato.entradaCartaoValor);
      const pix = entradaDevidaNoPagamento(entradaAVistaDe(cent(contrato.valorEntrada), contrato.entradaParcelada), cartao);
      await this.notificacao.emitir({
        titulo: `Pix do restante da entrada VENCEU — contrato ${contrato.numero}`,
        corpo: `${contrato.conta.titular.nome} pagou a parte do cartão (R$ ${centavosParaReaisString(cartao)}), mas não o Pix de R$ ${centavosParaReaisString(pix)}. O contrato segue aguardando: gere o Pix de novo pela proposta ou trate o caso com o cliente.`,
        rota: `/contratos/${contrato.id}`,
        tipo: 'COBRANCA',
        area: 'CARTEIRA_COBRANCA',
      });
      this.logger.warn(`Pix do restante da entrada do contrato ${contrato.numero} vencido — carteira alertada.`);
      return { resultado: 'alertado' };
    }
    await this.notificacao.emitir({
      titulo: `Entrada do contrato ${contrato.numero} VENCEU sem pagamento`,
      corpo: `${contrato.conta.titular.nome} não pagou a entrada no prazo — o contrato segue aguardando. Reemita a cobrança ou trate o caso com o cliente.`,
      rota: `/contratos/${contrato.id}`,
      tipo: 'COBRANCA',
      area: 'CARTEIRA_COBRANCA',
    });
    this.logger.warn(`Entrada do contrato ${contrato.numero} vencida sem pagamento — carteira alertada.`);
    return { resultado: 'alertado' };
  }

  // Materialização da entrada paga (doc 02 §4-A.3, revisão 2026-08-30): o
  // dinheiro que entrou no Asaas vira LANÇAMENTO da conta (não fatura sintética
  // — solução rejeitada em homologação). Idempotente: sem entrada ou já
  // materializada, não faz nada.
  private async materializarEntradaPaga(
    contrato: {
      id: string; numero: string; contaId: string;
      valorEntrada: Prisma.Decimal; entradaParcelada: boolean;
      entradaPagaEm: Date | null; entradaCobrancaAsaasId: string | null;
      entradaCartaoValor?: Prisma.Decimal | null; entradaPixAsaasId?: string | null;
    },
    paymentDate?: string,
  ) {
    const valorEntrada = cent(contrato.valorEntrada);
    if (valorEntrada <= 0 || contrato.entradaPagaEm) return;
    // Entrada parcelada: só os 60% à vista entram aqui — os 40% já são
    // intermediárias nas faturas do cronograma (§4-A.3).
    const valorAVista = entradaAVistaDe(valorEntrada, contrato.entradaParcelada);
    const dataPagamento = paymentDate ? new Date(`${paymentDate}T12:00:00-03:00`) : new Date();

    await this.prisma.db.$transaction(async (tx) => {
      await tx.lancamentoConta.create({
        data: {
          contaId: contrato.contaId,
          contratoId: contrato.id,
          tipo: 'ENTRADA_CONTRATO',
          // Entrada dividida (16/12): o lançamento é a entrada INTEIRA, na data do
          // Pix (dia zero); o id é o do Pix. O cartão segue nos recebimentos.
          descricao: contrato.entradaCartaoValor != null
            ? `Entrada do contrato ${contrato.numero} — cartão R$ ${centavosParaReaisString(cent(contrato.entradaCartaoValor))} + Pix R$ ${centavosParaReaisString(valorAVista - cent(contrato.entradaCartaoValor))}`
            : `Entrada do contrato ${contrato.numero}${contrato.entradaParcelada ? ' (à vista 60%)' : ''}`,
          valor: centavosParaReaisString(valorAVista),
          dataPagamento,
          asaasChargeId: contrato.entradaPixAsaasId ?? contrato.entradaCobrancaAsaasId,
        },
      });
      await tx.contratoCredito.update({
        where: { id: contrato.id },
        data: { entradaPagaEm: dataPagamento, valorEntradaPago: centavosParaReaisString(valorAVista) },
      });
    });
  }

  // Dev: simula o pagamento da entrada (faz o papel do webhook PAYMENT_RECEIVED).
  async simularPagamentoAtivacao(contratoId: string) {
    return this.ativarPacotePorPagamento(contratoId);
  }

  // Motivo de o veículo ainda não permitir o contrato (null = pronto).
  async motivoVeiculoNaoPronto(proposta: {
    id: string;
    veiculoConferidoEm: Date | null;
    ativo: { id: string; status: string; reservadoPropostaId: string | null } | null;
  }): Promise<{ erro: string; mensagem: string } | null> {
    const pedido = await this.prisma.db.aprovacao.findFirst({
      where: { tipoOperacao: TIPO_OPERACAO_CONFIRMACAO_VEICULO, referenciaTipo: 'proposta', referenciaId: proposta.id, status: 'PENDENTE' },
      select: { id: true },
    });
    if (pedido) return { erro: 'veiculo_aguardando_aprovacao', mensagem: 'O veículo escolhido aguarda aprovação na Central — o contrato sai depois da decisão' };
    if (!proposta.ativo || !proposta.veiculoConferidoEm) {
      return { erro: 'veiculo_nao_confirmado', mensagem: 'Confirme o veículo antes de gerar o contrato' };
    }
    if (proposta.ativo.status !== 'RESERVADO' || proposta.ativo.reservadoPropostaId !== proposta.id) {
      return {
        erro: 'veiculo_nao_reservado',
        mensagem: proposta.ativo.status === 'RESERVADO' || proposta.ativo.status === 'EM_CONTRATO'
          ? 'O carro desta proposta foi para outra pessoa — troque o veículo antes de gerar o contrato'
          : 'O carro não está mais reservado para esta proposta — confirme o veículo de novo',
      };
    }
    return null;
  }

  private naoEncontrada() {
    return new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Proposta não encontrada' });
  }
}
