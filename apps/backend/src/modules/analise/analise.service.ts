import {
  Injectable,
  NotFoundException,
  OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, StatusAnalise, PapelTitular } from '@prisma/client';
import {
  adicionarDiasUteis,
  DIA_MS,
  FUSO_NEGOCIO,
  dataHojeBrasil,
  avaliarAnaliseCadastro,
  AnaliseInput,
  ParticipanteAnaliseInput,
  ResultadoAnalise,
  formatarInstanteBR,
  extrairRendaMediaRelatorio,
  identidadeConfereCamada1,
  sugerirProcessosRelevantes,
} from '@azit/utils';
import { InjectQueue } from '@nestjs/bullmq';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Queue } from 'bullmq';
import { PrismaService } from '../../database/prisma.service';
import { motivoPreparacaoPendente, preparacaoAbertaDo } from '../ativo/preparacao.regras';
import { PropostaStatusService } from '../funil/proposta-status.service';
import { AprovacaoService } from '../aprovacao/aprovacao.service';
import { Camada1Service, SITUACOES_CPF_ACEITAS } from '../bureau/camada1.service';
import { BigDataCorpService } from '../bureau/bigdatacorp.service';
import { QUEUE_NAMES } from '../queues/queues.module';
import { AssistenteAnaliseService, ResumoIa } from './assistente-analise.service';

// ============================================================
// Análise de Cadastro — Fase 1 (doc 02 §14; Requisitos v0.2).
// Consultas registradas manualmente (placeholder funcional).
// O motor de regras é puro (@azit/utils); este service cuida do
// ciclo de vida, pré-condições de transição e auditoria.
// COCAD = instância do motor de aprovação (tipo 'analise_cadastro').
// ============================================================

const cent = (d: Prisma.Decimal | null): number =>
  d !== null ? Math.round(Number(d.toString()) * 100) : 0;
const reais = (c: number) => (c / 100).toFixed(2);


// Transições permitidas além das controladas por ação dedicada (RF-14).
// Pendência aberta pelo Comitê via 'Pedir complemento' na Central (21/10).
const CODIGO_PENDENCIA_COCAD = 'COCAD';

const TRANSICOES_LIVRES: Partial<Record<StatusAnalise, StatusAnalise[]>> = {
  CADASTRO_EM_PREENCHIMENTO: ['DOCUMENTOS_ENVIADOS'],
  DOCUMENTOS_ENVIADOS: ['CONSULTA_INICIAL_REALIZADA'],
  CONSULTA_INICIAL_REALIZADA: ['EM_TRIAGEM_INICIAL'],
  EM_TRIAGEM_INICIAL: ['EM_ANALISE_COMPLEMENTAR'],
  EM_ANALISE_COMPLEMENTAR: ['SCORE_CONSULTADO'],
  SCORE_CONSULTADO: ['RESTRICOES_CONSULTADAS'],
  RESTRICOES_CONSULTADAS: ['PARECER_EMITIDO'],
};

const FINAIS: StatusAnalise[] = ['LIBERADO_PARA_FORMALIZACAO', 'NAO_APROVADO', 'PROPOSTA_ENCERRADA'];

@Injectable()
export class AnaliseService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly aprovacao: AprovacaoService,
    private readonly camada1: Camada1Service,
    private readonly bigDataCorp: BigDataCorpService,
    private readonly assistente: AssistenteAnaliseService,
    @InjectQueue(QUEUE_NAMES.RESUMO_ANALISE) private readonly filaResumo: Queue,
    private readonly statusProposta: PropostaStatusService,
  ) {}

  // Bloco B da auditoria (15/09): pendências e ressalvas com PRAZO vencido
  // viram EXPIRADA — o prazo era gravado e nunca cobrado (achado P1-9). A
  // expiração não decide nada sozinha: notifica a análise para o analista
  // encerrar, reabrir prazo (nova pendência) ou não aprovar.
  @Cron(CronExpression.EVERY_DAY_AT_5AM, { timeZone: FUSO_NEGOCIO })
  async cronExpirarPrazos(): Promise<void> {
    const { pendencias, ressalvas } = await this.expirarPrazosVencidos();
    if (pendencias + ressalvas > 0) {
      console.log(`[cron] análise: ${pendencias} pendência(s) e ${ressalvas} ressalva(s) expiradas por prazo`);
    }
  }

  async expirarPrazosVencidos(): Promise<{ pendencias: number; ressalvas: number }> {
    const agora = new Date();
    const pend = await this.prisma.db.pendenciaAnalise.findMany({
      where: { situacao: 'ABERTA', prazo: { lt: agora } },
      select: { id: true, analiseId: true, descricao: true },
    });
    const ress = await this.prisma.db.ressalvaAnalise.findMany({
      where: { situacao: 'PENDENTE', prazo: { lt: agora } },
      select: { id: true, analiseId: true, condicao: true },
    });
    if (pend.length) {
      await this.prisma.db.pendenciaAnalise.updateMany({
        where: { id: { in: pend.map((p) => p.id) } },
        data: { situacao: 'EXPIRADA' },
      });
    }
    if (ress.length) {
      await this.prisma.db.ressalvaAnalise.updateMany({
        where: { id: { in: ress.map((r) => r.id) } },
        data: { situacao: 'EXPIRADA' },
      });
    }
    // Uma notificação por ANÁLISE afetada (não por item).
    const porAnalise = new Map<string, string[]>();
    for (const p of pend) porAnalise.set(p.analiseId, [...(porAnalise.get(p.analiseId) ?? []), `pendência: ${p.descricao}`]);
    for (const r of ress) porAnalise.set(r.analiseId, [...(porAnalise.get(r.analiseId) ?? []), `ressalva: ${r.condicao}`]);
    for (const [analiseId, itens] of porAnalise) {
      await this.prisma.db.notificacao.create({
        data: {
          titulo: 'Prazo VENCIDO na análise de cadastro',
          corpo: `${itens.length} item(ns) expirou(aram) sem cumprimento: ${itens.slice(0, 3).join('; ')}${itens.length > 3 ? '…' : ''}. Decida: encerrar, renovar o prazo ou não aprovar.`,
          rota: `/analises/${analiseId}`,
          tipo: 'APROVACAO',
          area: 'ANALISE_CADASTRO',
        },
      }).catch(() => undefined);
    }
    return { pendencias: pend.length, ressalvas: ress.length };
  }

  // Enfileira a geração do resumo do assistente (IA — 14/09): marca 'gerando'
  // na hora (a tela mostra o estado) e o worker chama a API do Claude. Nunca
  // propaga erro — o resumo é apoio, jamais trava a esteira da análise.
  async dispararResumoIa(analiseId: string) {
    try {
      await this.assistente.marcarGerando(analiseId);
      await this.filaResumo.add('gerar', { analiseId }, { removeOnComplete: true, attempts: 2 });
    } catch (e) {
      // Redis fora do ar não pode derrubar a análise.
      console.error(`dispararResumoIa(${analiseId}): ${(e as Error).message}`);
    }
  }

  // Consultas da 2ª camada AUTOMÁTICAS no envio para análise (decisão Luís
  // 14/09: sem botão — o resumo do assistente nasce COMPLETO de uma vez).
  // Roda no worker: são 7 chamadas de birô e o envio da proposta não espera.
  // O job de consultas dispara o resumo ao final (consultarBiroCamada2Todas).
  async dispararConsultasEResumo(analiseId: string, titularId?: string) {
    try {
      // jobId fixo (sem ':' — o BullMQ recusa): a fila recusa um 'consultar'
      // repetido da mesma análise enquanto o primeiro existir. A marca
      // consultasAutomaticasEm (23/09) é gravada DEPOIS de enfileirar — se a
      // fila falhar, a análise não fica marcada sem consulta nenhuma — e é ela,
      // não a contagem de consultas, que impede um segundo disparo depois.
      await this.assistente.marcarGerando(analiseId);
      await this.filaResumo.add(
        'consultar',
        { analiseId, titularId },
        { jobId: titularId ? `consultar-${analiseId}-${titularId}` : `consultar-${analiseId}`, removeOnComplete: true, attempts: 2 },
      );
      if (!titularId) await this.prisma.db.analiseCadastro.update({ where: { id: analiseId }, data: { consultasAutomaticasEm: new Date() } });
    } catch (e) {
      console.error(`dispararConsultasEResumo(${analiseId}): ${(e as Error).message}`);
    }
  }

  // COCAD via motor de aprovação: aprovado → APROVADO_COCAD; reprovado → volta a
  // PARECER_EMITIDO (a NÃO aprovação é sempre ação humana própria — Política §18).
  onModuleInit() {
    this.aprovacao.registrarEfetivador('analise_cadastro', {
      aprovada: async (a) => {
        await this.mudarStatus(a.referenciaId, 'APROVADO_COCAD', a.decisorId, 'Decisão do COCAD: aprovar');
        await this.prisma.db.analiseCadastro.update({
          where: { id: a.referenciaId },
          data: { aprovadaEm: new Date(), aprovadaPor: a.decisorId },
        });
        return 'Análise aprovada pelo COCAD';
      },
      reprovada: async (a) => {
        await this.mudarStatus(
          a.referenciaId,
          'PARECER_EMITIDO',
          a.decisorId,
          'COCAD devolveu: sem aprovação nesta submissão (não aprovação exige ação humana dedicada)',
        );
      },
      // Pedir complemento na Central (doc 02 §7.9-A, decisão Luís 21/10) = a
      // pendência que a análise já tem (RF-15, "Complemento ≠ COCAD") e o estado
      // que esperava por isso (PENDENTE_COMPLEMENTO_COCAD). SEM prazo: fica
      // aberta até a resposta (a expiração de pendências ignora prazo nulo).
      complementoPedido: async (a, pergunta, usuarioId) => {
        const an = await this.carregar(a.referenciaId);
        if (an.status !== 'AGUARDANDO_COCAD') return;
        await this.prisma.db.pendenciaAnalise.create({
          data: {
            analiseId: an.id,
            codigo: CODIGO_PENDENCIA_COCAD,
            descricao: `Pedido do Comitê: ${pergunta}`,
            origemStatus: an.status,
            criadaPor: usuarioId,
          },
        });
        await this.mudarStatus(an.id, 'PENDENTE_COMPLEMENTO_COCAD', usuarioId, 'Comitê pediu complemento (Central de Aprovações)');
      },
      complementoRespondido: async (a, resposta, usuarioId) => {
        const an = await this.carregar(a.referenciaId);
        const abertas = an.pendencias.filter((p) => p.codigo === CODIGO_PENDENCIA_COCAD && p.situacao === 'ABERTA');
        for (const p of abertas) {
          await this.prisma.db.pendenciaAnalise.update({ where: { id: p.id }, data: { situacao: 'CUMPRIDA', resolvidaEm: new Date(), resolvidaPor: usuarioId } });
        }
        const outrasAbertas = an.pendencias.some((p) => p.situacao === 'ABERTA' && !abertas.includes(p));
        if (an.status === 'PENDENTE_COMPLEMENTO_COCAD' && !outrasAbertas) {
          await this.mudarStatus(an.id, abertas[0]?.origemStatus ?? 'AGUARDANDO_COCAD', usuarioId, `Complemento respondido na Central: ${resposta}`);
        }
      },
    });
  }

  // --- ciclo de vida -------------------------------------------------------

  async iniciar(propostaId: string, usuarioId?: string, documentosConferidos = false) {
    const proposta = await this.prisma.db.proposta.findFirst({
      where: { id: propostaId },
      include: { vinculos: true, analiseCadastro: true },
    });
    if (!proposta) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Proposta não encontrada' });
    if (proposta.analiseCadastro) {
      // Caso real 22/09: análise aberta pela página da proposta nascia sem a
      // Camada 1 e sem as consultas. Se ainda está vazia, faz a ponte agora —
      // idempotente, então reabrir uma análise completa não muda nada.
      await this.ponteDaProposta(proposta.analiseCadastro.id, usuarioId, documentosConferidos);
      return this.dossie(proposta.analiseCadastro.id);
    }

    const versao = await this.prisma.db.versaoParametrosAnalise.findFirst({ orderBy: { vigenteDesde: 'desc' } });
    if (!versao) {
      throw new UnprocessableEntityException({ erro: 'sem_parametros', mensagem: 'Nenhuma versão de parâmetros da análise' });
    }

    // Participantes: comprador principal (titular da proposta) + vínculos.
    const participantes = new Map<string, PapelTitular>();
    participantes.set(proposta.titularId, 'COMPRADOR_PRINCIPAL');
    for (const v of proposta.vinculos) {
      if (!participantes.has(v.titularId)) participantes.set(v.titularId, v.papel);
    }

    const analise = await this.prisma.db.analiseCadastro.create({
      data: {
        propostaId,
        parametroVersaoId: versao.id,
        status: 'CADASTRO_EM_PREENCHIMENTO',
        participantes: {
          create: [...participantes.entries()].map(([titularId, papel]) => ({ titularId, papel })),
        },
        transicoes: {
          create: [
            { de: null, para: 'ATENDIMENTO_INICIADO', usuarioId, motivo: 'Abertura (proposta já existente)' },
            { de: 'ATENDIMENTO_INICIADO', para: 'SIMULACAO_REALIZADA', usuarioId, motivo: 'Oferta já vinculada à proposta' },
            { de: 'SIMULACAO_REALIZADA', para: 'CADASTRO_EM_PREENCHIMENTO', usuarioId },
          ],
        },
      },
    });
    await this.auditar(usuarioId, 'analise_iniciada', analise.id, undefined, { propostaId, politicaVersao: versao.politicaVersao });
    // Status da proposta é derivado dos fatos (04/11, caso Arlindo): análise
    // aberta por QUALQUER caminho (atendimento, página da proposta) = Em análise.
    await this.statusProposta.sincronizar(propostaId, 'análise de cadastro aberta', usuarioId);
    // A ponte com a proposta (Camada 1 + consultas automáticas) vale para QUALQUER
    // caminho de abertura — não só o "Enviar proposta" do atendimento (22/09).
    await this.ponteDaProposta(analise.id, usuarioId, documentosConferidos);
    return this.dossie(analise.id);
  }

  // PONTE da Jornada do Atendimento (doc 02 §20 + decisões 08/08): o "Enviar
  // proposta" cria a análise automaticamente, marca documentos enviados (a CNH
  // foi anexada na esteira — confirmação humana do operador), injeta a consulta
  // da Camada 1 na trilha OFICIAL (ConsultaExterna) e copia as rendas declarada
  // e presumida para o participante — nada fica em campo paralelo.
  async abrirDaJornada(propostaId: string, usuarioId?: string) {
    // A ponte roda UMA vez, dentro de iniciar(). No atendimento os documentos
    // são certos (a CNH foi exigida antes de enviar). Caso real 23/09: chamar a
    // ponte duas vezes disparou as 7 consultas em dobro — a segunda passagem
    // não via as da primeira, ainda na fila.
    await this.iniciar(propostaId, usuarioId, true);
  }

  // Ponte proposta → análise (doc 02 §20), IDEMPOTENTE: injeta a Camada 1 que
  // a proposta já tem na trilha oficial, copia as rendas, avança para
  // "documentos enviados" quando a CNH está anexada e dispara as consultas da
  // 2ª camada + resumo — cada passo só roda se ainda não aconteceu. Caso real
  // 22/09: só o "Enviar proposta" do atendimento fazia isso; a análise aberta
  // pela página da proposta nascia vazia ("registre a consulta inicial…").
  private async ponteDaProposta(analiseId: string, usuarioId: string | undefined, documentosConferidos: boolean) {
    const analiseAtual = await this.prisma.db.analiseCadastro.findFirst({
      where: { id: analiseId },
      select: { id: true, status: true, propostaId: true, resumoIa: true, consultasAutomaticasEm: true },
    });
    if (!analiseAtual) return;
    const proposta = await this.prisma.db.proposta.findFirst({
      where: { id: analiseAtual.propostaId },
      select: {
        titularId: true,
        rendaDeclarada: true,
        camada1Status: true,
        camada1Resultado: true,
        documentos: { where: { tipo: 'CNH' }, select: { titularId: true } },
      },
    });
    if (!proposta) return;

    // Rendas à disposição do analista (decisão Q4): declarada (entrevista) +
    // presumida (birô, pode ser nula). A APURADA continua decisão do analista.
    const c1 = proposta.camada1Resultado as null | {
      status?: string;
      motivos?: string[];
      alertas?: string[];
      dados?: {
        simulado?: boolean;
        nomeOficial?: string | null;
        situacaoCpf?: string | null;
        dataNascimento?: string | null;
        idade?: number | null;
        indicacaoObito?: boolean;
        protocolo?: string | null;
        rendaPresumida?: number | null;
        faixaRendaPresumida?: string | null;
        faixaPatrimonio?: string | null;
        processosTotal?: number | null;
        processosComoReu?: number | null;
      } | null;
    };
    await this.prisma.db.participanteAnalise.updateMany({
      where: { analiseId, titularId: proposta.titularId },
      data: {
        rendaDeclarada: proposta.rendaDeclarada ?? undefined,
        rendaPresumida:
          typeof c1?.dados?.rendaPresumida === 'number' ? reais(c1.dados.rendaPresumida) : undefined,
      },
    });

    // Documentos: no atendimento a CNH foi exigida antes de enviar (confirmação
    // humana); pela página da proposta, vale a CNH anexada ao comprador principal.
    const cnhAnexada = documentosConferidos || proposta.documentos.some((d) => d.titularId === proposta.titularId);
    if (analiseAtual.status === 'CADASTRO_EM_PREENCHIMENTO' && cnhAnexada) {
      await this.mudarStatus(analiseId, 'DOCUMENTOS_ENVIADOS', usuarioId, documentosConferidos ? 'CNH anexada e proposta enviada no atendimento (doc 02 §20)' : 'CNH anexada na proposta (abertura pela página da proposta)');
    }

    // Consulta da Camada 1 entra na trilha oficial (decisão Q2) — inclusive a
    // indisponibilidade (FALHA com motivo), para o COC-11 subir ao COCAD.
    if (c1 && proposta.camada1Status) {
      const jaRegistrada = await this.prisma.db.consultaExterna.count({
        where: { analiseId, titularId: proposta.titularId, tipo: 'CAMADA1' },
      });
      if (jaRegistrada === 0) {
        await this.registrarConsulta(
          analiseId,
          {
            titularId: proposta.titularId,
            tipo: 'camada1',
            fornecedor: c1.dados?.simulado ? 'BigDataCorp (simulado)' : 'BigDataCorp',
            protocolo: c1.dados?.protocolo ?? undefined,
            situacao: proposta.camada1Status === 'indisponivel' ? 'falha' : 'concluida',
            motivoFalha:
              proposta.camada1Status === 'indisponivel'
                ? 'Birô indisponível no envio da proposta — repetir a consulta'
                : undefined,
            resultado: {
              status: proposta.camada1Status,
              motivos: c1.motivos ?? [],
              alertas: c1.alertas ?? [],
              simulado: c1.dados?.simulado ?? false,
              situacaoCpf: c1.dados?.situacaoCpf ?? null,
              idade: c1.dados?.idade ?? null,
              indicacaoObito: c1.dados?.indicacaoObito ?? false,
              faixaRendaPresumida: c1.dados?.faixaRendaPresumida ?? null,
              faixaPatrimonio: c1.dados?.faixaPatrimonio ?? null,
              processosTotal: c1.dados?.processosTotal ?? null,
              processosComoReu: c1.dados?.processosComoReu ?? null,
              nomeOficial: c1.dados?.nomeOficial ?? null,
              dataNascimento: c1.dados?.dataNascimento ?? null,
              resumo: `Camada 1 ${proposta.camada1Status} no envio da proposta`,
              bruto: (c1 as { bruto?: unknown }).bruto ?? null,
            },
          },
          usuarioId,
        );
      }
    }

    // Consultas da 2ª camada + resumo do assistente, AUTOMÁTICOS no envio
    // (decisão Luís 14/09: sem botão — o worker roda as 7 consultas, pulando
    // as já válidas, e o resumo nasce completo de uma só vez). Só dispara uma
    // vez: a marca consultasAutomaticasEm é gravada no disparo (23/09) — contar
    // consultas não servia, elas ainda estavam na fila. Análises anteriores à
    // marca: só se ainda não têm nenhuma consulta além da Camada 1. (Um resumo
    // já concluído pelo connector é preservado pelo assistente sem chave da IA.)
    if (!analiseAtual.consultasAutomaticasEm) {
      const consultasAlemDaCamada1 = await this.prisma.db.consultaExterna.count({ where: { analiseId, tipo: { not: 'CAMADA1' } } });
      if (consultasAlemDaCamada1 === 0) await this.dispararConsultasEResumo(analiseId);
    }
  }

  // Vínculo (2º comprador / garantidor) adicionado à proposta DEPOIS de a análise
  // existir: entra como participante e recebe suas consultas (Camada 1 + 2ª camada)
  // pela fila — antes ficava fora da análise (correção 10/11/2026, caso Vinicius/Antonio).
  async sincronizarParticipantes(propostaId: string): Promise<number> {
    const an = await this.prisma.db.analiseCadastro.findFirst({
      where: { propostaId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true, participantes: { select: { titularId: true } } },
    });
    if (!an || FINAIS.includes(an.status)) return 0;
    const vinculos = await this.prisma.db.vinculoPapel.findMany({ where: { propostaId }, select: { titularId: true, papel: true } });
    const existentes = new Set(an.participantes.map((p) => p.titularId));
    let novos = 0;
    for (const v of vinculos) {
      if (existentes.has(v.titularId)) continue;
      await this.prisma.db.participanteAnalise.create({ data: { analiseId: an.id, titularId: v.titularId, papel: v.papel } });
      existentes.add(v.titularId);
      novos += 1;
      await this.dispararConsultasEResumo(an.id, v.titularId);
    }
    return novos;
  }

  // Camada 1 de um participante que ainda não a tem na trilha (2º comprador e
  // garantidor nunca passam pelo envio da proposta, que só consulta o titular).
  private async garantirCamada1(
    analiseId: string,
    a: Awaited<ReturnType<AnaliseService['carregar']>>,
    titularId: string,
    usuarioId?: string,
  ) {
    if (a.consultas.some((c) => c.titularId === titularId && c.tipo === 'CAMADA1')) return;
    const titular = await this.prisma.db.titular.findFirst({ where: { id: titularId }, select: { cpfCnpj: true } });
    const r = await this.camada1.avaliar(titular?.cpfCnpj ?? '');
    await this.registrarCamada1(analiseId, titularId, r, 'Camada 1 do participante (consulta automática)', usuarioId);
  }

  private registrarCamada1(
    analiseId: string,
    titularId: string,
    r: Awaited<ReturnType<Camada1Service['avaliar']>>,
    resumo: string,
    usuarioId?: string,
  ) {
    return this.registrarConsulta(
      analiseId,
      {
        titularId,
        tipo: 'camada1',
        fornecedor: r.dados?.simulado ? 'BigDataCorp (simulado)' : 'BigDataCorp',
        protocolo: r.dados?.protocolo ?? undefined,
        situacao: r.status === 'indisponivel' ? 'falha' : 'concluida',
        motivoFalha: r.status === 'indisponivel' ? 'Birô indisponível — tentar novamente' : undefined,
        resultado: {
          status: r.status,
          motivos: r.motivos,
          alertas: r.alertas,
          simulado: r.dados?.simulado ?? false,
          situacaoCpf: r.dados?.situacaoCpf ?? null,
          idade: r.dados?.idade ?? null,
          indicacaoObito: r.dados?.indicacaoObito ?? false,
          faixaRendaPresumida: r.dados?.faixaRendaPresumida ?? null,
          faixaPatrimonio: r.dados?.faixaPatrimonio ?? null,
          processosTotal: r.dados?.processosTotal ?? null,
          processosComoReu: r.dados?.processosComoReu ?? null,
          nomeOficial: r.dados?.nomeOficial ?? null,
          dataNascimento: r.dados?.dataNascimento ?? null,
          resumo,
          bruto: r.bruto ?? null,
        },
      },
      usuarioId,
    );
  }

  // Repetir a consulta da Camada 1 NO BIRÔ, sob demanda do analista (caso do
  // alerta "indisponível/simulada — repetir na análise", ou proposta criada
  // antes das credenciais). Consome franquia quando as credenciais são reais.
  // Todos os participantes (decisão Luís 10/11/2026): principal, 2º comprador e
  // garantidor. O cache da proposta (camada1Status/Resultado) é só do principal.
  async repetirCamada1(analiseId: string, usuarioId?: string) {
    const a = await this.carregar(analiseId);
    this.garantirNaoFinal(a.status);
    if (!a.participantes.some((p) => p.papel === 'COMPRADOR_PRINCIPAL')) {
      throw new UnprocessableEntityException({ erro: 'sem_principal', mensagem: 'Análise sem comprador principal' });
    }
    let ultima: Awaited<ReturnType<AnaliseService['registrarConsulta']>> | null = null;
    for (const p of a.participantes) {
      const titular = await this.prisma.db.titular.findFirst({ where: { id: p.titularId }, select: { cpfCnpj: true } });
      const r = await this.camada1.avaliar(titular?.cpfCnpj ?? '');
      if (p.papel === 'COMPRADOR_PRINCIPAL') {
        await this.prisma.db.proposta.update({
          where: { id: a.propostaId },
          data: { camada1Status: r.status, camada1Resultado: JSON.parse(JSON.stringify(r)) as Prisma.InputJsonValue },
        });
      }
      ultima = await this.registrarCamada1(analiseId, p.titularId, r, 'Camada 1 repetida pelo analista', usuarioId);
    }
    return ultima;
  }

  // Camada 2 PELO SISTEMA (decisão 08/08: a BigDataCorp É o marketplace — score
  // e restritivos Quod são datasets on-demand da MESMA API, pagos por chamada e
  // fora da franquia). Registra na trilha oficial nos MESMOS campos que o motor
  // consome; a transcrição manual vira plano B.
  async consultarBiroCamada2(
    analiseId: string,
    dto: { tipo: 'score_quod' | 'restritivos' | 'boavista_score' | 'score_positivo' | 'distribuicao_processos' | 'processos' | 'kyc'; titularId?: string },
    usuarioId?: string,
  ) {
    const a = await this.carregar(analiseId);
    this.garantirNaoFinal(a.status);
    const alvo = dto.titularId
      ? a.participantes.find((p) => p.titularId === dto.titularId)
      : a.participantes.find((p) => p.papel === 'COMPRADOR_PRINCIPAL');
    if (!alvo) throw new UnprocessableEntityException({ erro: 'participante_invalido', mensagem: 'Participante não encontrado na análise' });
    const titular = await this.prisma.db.titular.findFirst({ where: { id: alvo.titularId }, select: { cpfCnpj: true } });
    const cpf = (titular?.cpfCnpj ?? '').replace(/\D/g, '');

    // Consultas ADICIONAIS (Luís 08/09) — trilho genérico: chama o dataset,
    // registra concluída/falha com resumo + payload bruto. São APOIO ao
    // analista: não entram nos critérios da política nem transitam o status.
    const ADICIONAIS: Record<string, { fornecedor: string; chamar: (c: string) => Promise<import('../bureau/bigdatacorp.service').ConsultaAdicionalRetorno> }> = {
      boavista_score: { fornecedor: 'Boa Vista (via BigDataCorp Marketplace)', chamar: (c) => this.bigDataCorp.boavistaScore(c) },
      score_positivo: { fornecedor: 'Score Positivo (via BigDataCorp Marketplace)', chamar: (c) => this.bigDataCorp.scorePositivo(c) },
      distribuicao_processos: { fornecedor: 'BigDataCorp (Plataforma)', chamar: (c) => this.bigDataCorp.distribuicaoProcessos(c) },
      processos: { fornecedor: 'BigDataCorp (Plataforma)', chamar: (c) => this.bigDataCorp.processosDetalhados(c) },
      kyc: { fornecedor: 'BigDataCorp (Plataforma)', chamar: (c) => this.bigDataCorp.kycCompliance(c) },
    };
    const adicional = ADICIONAIS[dto.tipo];
    if (adicional) {
      let r: import('../bureau/bigdatacorp.service').ConsultaAdicionalRetorno;
      try {
        r = await adicional.chamar(cpf);
      } catch (e) {
        return this.registrarConsulta(analiseId, {
          titularId: alvo.titularId, tipo: dto.tipo, fornecedor: adicional.fornecedor,
          situacao: 'falha', motivoFalha: `Birô indisponível: ${(e as Error).message}`,
        }, usuarioId);
      }
      // Payload com dados NUNCA é falha (caso Boa Vista do Lourenço, 14/09:
      // o birô devolveu score/ocorrências mas o mapeamento de campos não
      // reconheceu — registrava "falha" com a consulta paga e válida). Campos
      // não mapeados = concluída com nota; o retorno bruto fica na trilha.
      const brutoTemDados = (() => {
        const b = r.bruto as { result?: unknown } | null | undefined;
        if (!b || typeof b !== 'object') return false;
        const res = (b as { result?: unknown }).result;
        return !!res && typeof res === 'object' && Object.keys(res as object).length > 0;
      })();
      const ok = Object.keys(r.campos).length > 0 || brutoTemDados;
      const notaMapeamento =
        Object.keys(r.campos).length === 0 && brutoTemDados
          ? 'Dados presentes no retorno bruto — campos estruturados não mapeados (calibrar parser); consulte o payload'
          : undefined;
      return this.registrarConsulta(analiseId, {
        titularId: alvo.titularId,
        tipo: dto.tipo,
        fornecedor: r.simulado
          ? adicional.fornecedor.startsWith('BigDataCorp')
            ? 'BigDataCorp (simulado)'
            : `${adicional.fornecedor.split(' (')[0]} via BigDataCorp (simulado)`
          : adicional.fornecedor,
        protocolo: r.protocolo ?? undefined,
        situacao: ok ? 'concluida' : 'falha',
        motivoFalha: ok ? undefined : (r.statusApi ?? 'Birô não retornou os campos esperados — payload gravado nesta consulta'),
        resultado: {
          ...r.campos,
          simulado: r.simulado,
          ...(r.resumo ? { resumo: r.resumo } : notaMapeamento ? { resumo: notaMapeamento } : {}),
          statusApi: r.statusApi,
          bruto: r.bruto,
        },
      }, usuarioId);
    }

    if (dto.tipo === 'score_quod') {
      let r;
      try {
        r = await this.bigDataCorp.scoreQuod(cpf);
      } catch (e) {
        return this.registrarConsulta(analiseId, {
          titularId: alvo.titularId, tipo: 'score_quod', fornecedor: 'Quod (via BigDataCorp Marketplace)',
          situacao: 'falha', motivoFalha: `Marketplace indisponível: ${(e as Error).message}`,
        }, usuarioId);
      }
      const okScore = typeof r.score === 'number';
      return this.registrarConsulta(analiseId, {
        titularId: alvo.titularId,
        tipo: 'score_quod',
        fornecedor: r.simulado ? 'Quod via BigDataCorp (simulado)' : 'Quod (via BigDataCorp Marketplace)',
        protocolo: r.protocolo ?? undefined,
        situacao: okScore ? 'concluida' : 'falha',
        motivoFalha: okScore ? undefined : (r.statusApi ?? 'Birô não retornou o score — payload gravado nesta consulta'),
        // Payload bruto e mensagens da API entram SEMPRE (consulta paga nunca
        // fica às cegas — correção 09/08 após as duas falhas sem diagnóstico).
        resultado: {
          ...(okScore ? { score: r.score as number } : {}),
          simulado: r.simulado,
          resumo: okScore && r.capacidadePagamento !== null ? `Capacidade de pagamento ${r.capacidadePagamento}/100` : undefined,
          statusApi: r.statusApi,
          bruto: r.bruto,
        },
      }, usuarioId);
    }

    let r;
    try {
      r = await this.bigDataCorp.restritivosQuod(cpf);
    } catch (e) {
      return this.registrarConsulta(analiseId, {
        titularId: alvo.titularId, tipo: 'restritivos', fornecedor: 'Quod (via BigDataCorp Marketplace)',
        situacao: 'falha', motivoFalha: `Marketplace indisponível: ${(e as Error).message}`,
      }, usuarioId);
    }
    const ok = r.endividamentoTotal !== null || r.apontamentosAtivos !== null;
    return this.registrarConsulta(analiseId, {
      titularId: alvo.titularId,
      tipo: 'restritivos',
      fornecedor: r.simulado ? 'Quod via BigDataCorp (simulado)' : 'Quod (via BigDataCorp Marketplace)',
      protocolo: r.protocolo ?? undefined,
      situacao: ok ? 'concluida' : 'falha',
      motivoFalha: ok ? undefined : (r.statusApi ?? 'Birô não retornou os restritivos — payload gravado nesta consulta'),
      resultado: {
        ...(ok
          ? {
              // Mapeamento p/ critérios da política (calibrar com retorno real):
              // financeiros = endividamento negativado; não financeiros = protestos.
              restritivosFinanceiros: r.endividamentoTotal ?? 0,
              restritivosNaoFinanceiros: r.protestosValor ?? 0,
              protestoChequeExecucao: (r.protestosQuantidade ?? 0) > 0,
              resumo: `${r.apontamentosAtivos ?? 0} apontamento(s) ativo(s) · ${r.protestosQuantidade ?? 0} protesto(s)`,
            }
          : {}),
        simulado: r.simulado,
        statusApi: r.statusApi,
        bruto: r.bruto,
      },
    }, usuarioId);
  }

  // Gatilho ÚNICO da 2ª camada (Luís 08/09): um clique dispara TODAS as
  // consultas manuais, cada uma registrada separadamente como hoje. Consulta
  // já CONCLUÍDA e válida (com os dados que a política consome) é PULADA —
  // repetir consulta paga sem necessidade é custo jogado fora.
  // Sem titularId: TODOS os participantes — comprador principal, 2º comprador e
  // garantidor (decisão Luís 10/11/2026, caso Vinicius/Antonio: o 2º comprador
  // ficava sem consulta nenhuma porque o disparo só mirava o principal). Cada
  // participante ganha a Camada 1 na trilha, se ainda não tem, e as 7 da 2ª camada.
  async consultarBiroCamada2Todas(analiseId: string, dto: { titularId?: string }, usuarioId?: string) {
    const a = await this.carregar(analiseId);
    this.garantirNaoFinal(a.status);
    const alvos = dto.titularId ? a.participantes.filter((p) => p.titularId === dto.titularId) : a.participantes;
    if (alvos.length === 0) throw new UnprocessableEntityException({ erro: 'participante_invalido', mensagem: 'Participante não encontrado na análise' });
    for (const alvo of alvos) {
      await this.garantirCamada1(analiseId, a, alvo.titularId, usuarioId);
      await this.consultarCamada2DoParticipante(analiseId, a, alvo.titularId, usuarioId);
    }
    // Consultas completas → regenera o resumo do assistente com tudo (14/09).
    await this.dispararResumoIa(analiseId);
    return this.dossie(analiseId);
  }

  private async consultarCamada2DoParticipante(
    analiseId: string,
    a: Awaited<ReturnType<AnaliseService['carregar']>>,
    titularId: string,
    usuarioId?: string,
  ) {
    const alvo = { titularId };

    const TIPOS: { chave: 'score_quod' | 'restritivos' | 'boavista_score' | 'score_positivo' | 'distribuicao_processos' | 'processos' | 'kyc'; enumDb: string }[] = [
      { chave: 'score_quod', enumDb: 'SCORE_QUOD' },
      { chave: 'restritivos', enumDb: 'RESTRITIVOS' },
      { chave: 'boavista_score', enumDb: 'BOAVISTA_SCORE' },
      { chave: 'score_positivo', enumDb: 'SCORE_POSITIVO' },
      { chave: 'distribuicao_processos', enumDb: 'DISTRIBUICAO_PROCESSOS' },
      { chave: 'processos', enumDb: 'PROCESSOS' },
      { chave: 'kyc', enumDb: 'KYC' },
    ];
    const temDados = (enumDb: string, resultado: unknown): boolean => {
      const r = (resultado ?? {}) as Record<string, unknown>;
      if (enumDb === 'SCORE_QUOD') return typeof r.score === 'number';
      if (enumDb === 'RESTRITIVOS') return typeof r.restritivosFinanceiros === 'number' && typeof r.restritivosNaoFinanceiros === 'number';
      return true; // adicionais: campos vazios já registram como FALHA na origem
    };
    const jaValida = (enumDb: string) =>
      a.consultas.some(
        (c) =>
          c.titularId === alvo.titularId &&
          c.tipo === enumDb &&
          c.situacao === 'CONCLUIDA' &&
          this.consultaValida(c.dataConsulta, a.parametroVersao.validadeConsultaDias) &&
          temDados(enumDb, c.resultado),
      );

    // Sequencial de propósito: cada consulta registra concluída/falha por si
    // (falha de uma não impede as demais — o catch mora em consultarBiroCamada2).
    for (const t of TIPOS) {
      if (jaValida(t.enumDb)) continue;
      await this.consultarBiroCamada2(analiseId, { tipo: t.chave, titularId: alvo.titularId }, usuarioId);
    }
  }

  // Consultas de birô vinculadas ao CADASTRO do cliente (decisão 09/08): tudo
  // o que já consultamos sobre a pessoa, em qualquer análise — visível na ficha.
  async consultasDoTitular(titularId: string) {
    const consultas = await this.prisma.db.consultaExterna.findMany({
      where: { titularId },
      orderBy: { dataConsulta: 'desc' },
      take: 100,
      include: { analise: { select: { id: true, propostaId: true } } },
    });
    return consultas.map((c) => ({
      id: c.id,
      tipo: c.tipo,
      fornecedor: c.fornecedor,
      protocolo: c.protocolo,
      dataConsulta: c.dataConsulta,
      situacao: c.situacao,
      motivoFalha: c.motivoFalha,
      tentativas: c.tentativas,
      resultado: c.resultado,
      analiseId: c.analiseId,
      propostaId: c.analise.propostaId,
    }));
  }

  // Listagem para a fila de análises (menu Análise de Cadastro).
  async listar() {
    const analises = await this.prisma.db.analiseCadastro.findMany({
      include: { proposta: { include: { titular: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    return analises.map((a) => ({
      id: a.id,
      propostaId: a.propostaId,
      status: a.status,
      titular: a.proposta.titular.nome,
      comprometimento: a.comprometimento ? Number(a.comprometimento) : null,
      criadaEm: a.createdAt,
      atualizadaEm: a.updatedAt,
    }));
  }

  // Pareceres emitidos (caso real 22/09: o parecer do analista só era gravado
  // na auditoria — quem aprovava depois não tinha como lê-lo). Vêm da trilha,
  // com quem emitiu e quando; o mais recente é o que vale para a decisão.
  async pareceresDe(analiseId: string) {
    const logs = await this.prisma.db.logAuditoria.findMany({
      where: { entidade: 'analise_cadastro', entidadeId: analiseId, acao: 'analise_parecer_emitido' },
      orderBy: { createdAt: 'desc' },
    });
    if (logs.length === 0) return [];
    const ids = [...new Set(logs.map((l) => l.usuarioId).filter((x): x is string => !!x))];
    const usuarios = ids.length ? await this.prisma.db.usuario.findMany({ where: { id: { in: ids } }, select: { id: true, nome: true } }) : [];
    const nome = new Map(usuarios.map((u) => [u.id, u.nome]));
    return logs.map((l) => {
      const d = (l.depois ?? {}) as { tipo?: string; texto?: string; codigos?: string[]; snapshot?: { comprometimento?: number | null; parcelaMensalEquivalente?: number } };
      return {
        tipo: d.tipo ?? null,
        texto: d.texto ?? '',
        codigos: d.codigos ?? [],
        comprometimento: d.snapshot?.comprometimento ?? null,
        parcelaMensalEquivalente: d.snapshot?.parcelaMensalEquivalente ?? null,
        emitidoEm: l.createdAt.toISOString(),
        emitidoPor: l.usuarioId ? (nome.get(l.usuarioId) ?? 'usuário removido') : 'sistema',
      };
    });
  }

  async dossie(analiseId: string) {
    const carregada = await this.carregar(analiseId);
    // Preenchimento pelo sistema (decisão Luís 28/10): idempotente e roda ao
    // abrir o dossiê — assim alcança análises anteriores à regra (caso Jeferson,
    // aprovada pelo COCAD e travada só pela renda apurada que o relatório já dizia).
    const a = (await this.preencherPeloSistema(carregada)) ? await this.carregar(analiseId) : carregada;
    const avaliacao = this.avaliar(a);
    const pareceres = await this.pareceresDe(analiseId);
    return {
      id: a.id,
      propostaId: a.propostaId,
      status: a.status,
      // Parecer do analista (o mais recente) e o histórico — visíveis a quem decide.
      parecer: pareceres[0] ?? null,
      pareceres,
      // Observação do vendedor no envio da proposta (passo 10 do atendimento) —
      // antes ficava só na proposta e o analista não a via (Luís 28/10).
      observacaoVendedor: a.proposta.parecerOperador?.trim() || null,
      // Veículo da proposta (doc 02 §31.2): ativo real ou referência FIPE.
      veiculo: await this.blocoVeiculoComPreparacao(a.proposta),
      // Veículo escolhido depois da aprovação (doc 02 §31.7): a decisão é da
      // Central de Aprovações; a análise só acompanha aqui.
      conferenciaVeiculo: this.blocoConferencia(a.proposta),
      // Resumo do assistente (IA — 14/09): apoio ao analista, nunca decisão.
      resumoIa: (a.resumoIa as ResumoIa | null) ?? null,
      politicaVersao: a.parametroVersao.politicaVersao,
      condutorPrincipalTitularId: a.condutorPrincipalTitularId,
      parcelaMensalEquivalente: avaliacao.parcelaMensalEquivalente,
      comprometimento: avaliacao.comprometimento,
      participantes: a.participantes.map((p) => ({
        titularId: p.titularId,
        nome: p.titular.nome,
        papel: p.papel,
        rendaDeclarada: cent(p.rendaDeclarada),
        rendaPresumida: cent(p.rendaPresumida),
        rendaApurada: p.rendaApurada !== null ? cent(p.rendaApurada) : null,
        rendaParcialmenteComprovada: p.rendaParcialmenteComprovada,
        identidadeValidada: p.identidadeValidada,
        cnhValida: p.cnhValida,
        documentoAlternativo: p.documentoAlternativo,
        atividadeComprovada: p.atividadeComprovada,
        evidenciaAtividade: p.evidenciaAtividade,
        processosRelevantes: p.processosRelevantes,
        observacoes: p.observacoes,
        autorizacaoRegistrada: a.autorizacoes.some((x) => x.titularId === p.titularId),
        // De onde veio cada preenchimento (sistema ou analista) — a tela mostra.
        rendaApuradaOrigem: p.rendaApuradaOrigem,
        identidadeValidadaOrigem: p.identidadeValidadaOrigem,
        cnhValidaOrigem: p.cnhValidaOrigem,
        // Sugestão de "processos relevantes" (COC-06) a partir da consulta de
        // processos — só sugere; marcar continua decisão do analista.
        processosSugestao: this.sugestaoProcessos(a, p.titularId, p.titular.cpfCnpj),
      })),
      autorizacoes: a.autorizacoes,
      // Documentos anexados na proposta (decisão 08/08 Q4): CNH obrigatória +
      // complementares (podem ou não ser comprovante de renda).
      documentosProposta: a.proposta.documentos.map((doc) => ({
        id: doc.id,
        titularId: doc.titularId,
        tipo: doc.tipo.toLowerCase(),
        nome: doc.arquivoRef,
        anexadoEm: doc.dataAnexo.toISOString(),
      })),
      consultas: a.consultas.map((c) => ({
        id: c.id, titularId: c.titularId, titularNome: a.participantes.find((p) => p.titularId === c.titularId)?.titular.nome ?? null,
        tipo: c.tipo, fornecedor: c.fornecedor, protocolo: c.protocolo,
        dataConsulta: c.dataConsulta, situacao: c.situacao, motivoFalha: c.motivoFalha, tentativas: c.tentativas,
        resultado: c.resultado, valida: this.consultaValida(c.dataConsulta, a.parametroVersao.validadeConsultaDias),
      })),
      pendencias: a.pendencias,
      ressalvas: a.ressalvas,
      alertasFraude: a.alertasFraude,
      criterios: avaliacao.criterios,
      aprovacaoDiretaPermitida: avaliacao.aprovacaoDiretaPermitida,
      alcadaMinima: avaliacao.alcadaMinima,
      pacoteMinimo: this.pacoteMinimo(a, avaliacao),
      transicoes: a.transicoes,
    };
  }

  async atualizarParticipante(
    analiseId: string,
    titularId: string,
    dto: {
      rendaDeclarada?: number | null;
      rendaPresumida?: number | null;
      rendaApurada?: number | null;
      justificativaRendaApurada?: string;
      rendaParcialmenteComprovada?: boolean;
      identidadeValidada?: boolean;
      cnhValida?: boolean;
      documentoAlternativo?: boolean;
      atividadeComprovada?: boolean;
      evidenciaAtividade?: string;
      processosRelevantes?: boolean;
      observacoes?: string;
    },
    usuarioId?: string,
  ) {
    const a = await this.carregar(analiseId);
    this.garantirNaoFinal(a.status);
    const p = a.participantes.find((x) => x.titularId === titularId);
    if (!p) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Participante não encontrado' });

    // Feedback 22/07 §5: alterar renda apurada JÁ preenchida exige justificativa.
    if (dto.rendaApurada !== undefined && p.rendaApurada !== null && !dto.justificativaRendaApurada) {
      throw new UnprocessableEntityException({
        erro: 'justificativa_obrigatoria',
        mensagem: 'Alterar a renda apurada exige justificativa',
      });
    }

    const antes = { ...p, titular: undefined };
    // Origem passa a ser do analista quando ele mexe (28/10): a partir daí o
    // sistema não volta a preencher sozinho esse campo.
    const hoje = formatarInstanteBR(new Date());
    const rendaApuradaMudou = dto.rendaApurada !== undefined && dto.rendaApurada !== (p.rendaApurada !== null ? cent(p.rendaApurada) : null);
    const atualizado = await this.prisma.db.participanteAnalise.update({
      where: { id: p.id },
      data: {
        rendaDeclarada: dto.rendaDeclarada !== undefined ? (dto.rendaDeclarada === null ? null : reais(dto.rendaDeclarada)) : undefined,
        rendaPresumida: dto.rendaPresumida !== undefined ? (dto.rendaPresumida === null ? null : reais(dto.rendaPresumida)) : undefined,
        rendaApurada: dto.rendaApurada !== undefined ? (dto.rendaApurada === null ? null : reais(dto.rendaApurada)) : undefined,
        rendaApuradaOrigem: rendaApuradaMudou
          ? `${p.rendaApurada !== null ? 'alterada' : 'informada'} pelo analista em ${hoje}${dto.justificativaRendaApurada ? ` — ${dto.justificativaRendaApurada}` : ''}`
          : undefined,
        rendaParcialmenteComprovada: dto.rendaParcialmenteComprovada,
        identidadeValidada: dto.identidadeValidada,
        identidadeValidadaOrigem:
          dto.identidadeValidada !== undefined && dto.identidadeValidada !== p.identidadeValidada
            ? `${dto.identidadeValidada ? 'marcada' : 'desmarcada'} pelo analista em ${hoje}`
            : undefined,
        cnhValida: dto.cnhValida,
        cnhValidaOrigem:
          dto.cnhValida !== undefined && dto.cnhValida !== p.cnhValida
            ? `${dto.cnhValida ? 'marcada' : 'desmarcada'} pelo analista em ${hoje}`
            : undefined,
        documentoAlternativo: dto.documentoAlternativo,
        atividadeComprovada: dto.atividadeComprovada,
        evidenciaAtividade: dto.evidenciaAtividade,
        processosRelevantes: dto.processosRelevantes,
        observacoes: dto.observacoes,
      },
    });
    await this.auditar(usuarioId, 'analise_participante_alterado', analiseId, antes, {
      ...atualizado,
      justificativaRendaApurada: dto.justificativaRendaApurada,
    });
    await this.atualizarAgregados(analiseId);
    return this.dossie(analiseId);
  }

  async definirCondutor(analiseId: string, titularId: string, usuarioId?: string) {
    const a = await this.carregar(analiseId);
    this.garantirNaoFinal(a.status);
    const p = a.participantes.find((x) => x.titularId === titularId && x.papel !== 'GARANTIDOR');
    if (!p) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Comprador não encontrado' });
    if (!p.cnhValida) {
      throw new UnprocessableEntityException({ erro: 'condutor_sem_cnh', mensagem: 'Condutor principal deve ter CNH válida (RF-04)' });
    }
    await this.prisma.db.analiseCadastro.update({ where: { id: analiseId }, data: { condutorPrincipalTitularId: titularId } });
    await this.auditar(usuarioId, 'analise_condutor_definido', analiseId, undefined, { titularId });
    return this.dossie(analiseId);
  }

  async registrarAutorizacao(analiseId: string, titularId: string, usuarioId: string, evidenciaRef?: string) {
    const a = await this.carregar(analiseId);
    this.garantirNaoFinal(a.status);
    if (!a.participantes.some((x) => x.titularId === titularId)) {
      throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Participante não encontrado' });
    }
    if (a.autorizacoes.some((x) => x.titularId === titularId)) {
      throw new UnprocessableEntityException({ erro: 'ja_registrada', mensagem: 'Autorização já registrada para este participante' });
    }
    await this.prisma.db.autorizacaoConsulta.create({
      data: {
        analiseId,
        titularId,
        atendenteId: usuarioId,
        texto: a.parametroVersao.textoAutorizacao,
        canal: 'WHATSAPP',
        versao: a.parametroVersao.versaoAutorizacao,
        evidenciaRef,
      },
    });
    await this.auditar(usuarioId, 'analise_autorizacao_registrada', analiseId, undefined, {
      titularId, canal: 'WHATSAPP', versao: a.parametroVersao.versaoAutorizacao,
    });
    return this.dossie(analiseId);
  }

  // Fase 1: registro manual da consulta (RF-10). Exige autorização do participante.
  async registrarConsulta(
    analiseId: string,
    dto: {
      titularId: string;
      tipo: 'camada1' | 'score_quod' | 'restritivos' | 'boavista_score' | 'score_positivo' | 'distribuicao_processos' | 'processos' | 'kyc';
      fornecedor: string;
      protocolo?: string;
      situacao: 'concluida' | 'falha';
      motivoFalha?: string;
      custo?: number; // centavos
      resultado?: {
        score?: number;
        restritivosFinanceiros?: number; // centavos
        restritivosNaoFinanceiros?: number; // centavos
        protestoChequeExecucao?: boolean;
        resumo?: string;
        // Camada 1 automática (doc 02 §20 + decisão 08/08 Q2): o retorno do birô
        // entra INTEIRO na trilha da análise.
        status?: string; // aprovado | reprovado | indisponivel
        motivos?: string[]; // eliminatórios internos (análise/diretoria)
        alertas?: string[]; // renda presumida/processos/simulada/indisponível
        simulado?: boolean;
        situacaoCpf?: string | null;
        idade?: number | null;
        indicacaoObito?: boolean;
        nomeOficial?: string | null;
        dataNascimento?: string | null;
        faixaRendaPresumida?: string | null;
        faixaPatrimonio?: string | null;
        processosTotal?: number | null;
        processosComoReu?: number | null;
        // Diagnóstico/calibração: payload bruto do birô + mensagens da API —
        // gravados SEMPRE (inclusive em falha), para nunca pagar consulta às cegas.
        statusApi?: string | null;
        bruto?: unknown;
      };
    },
    usuarioId?: string,
  ) {
    const a = await this.carregar(analiseId);
    this.garantirNaoFinal(a.status);
    // Decisão 2026-08-08 (Luís): a autorização de consulta é VERBAL — não existe
    // instrumento de autorização no sistema; o gate RF-05 foi retirado.
    if (dto.situacao === 'falha' && !dto.motivoFalha) {
      throw new UnprocessableEntityException({ erro: 'motivo_obrigatorio', mensagem: 'Falha de consulta exige motivo (RF-10)' });
    }
    // Consulta concluída SEM os dados que a política consome não entra na trilha
    // (correção 08/08: registro vazio satisfazia o motor em silêncio).
    if (dto.situacao === 'concluida' && dto.tipo === 'score_quod' && typeof dto.resultado?.score !== 'number') {
      throw new UnprocessableEntityException({ erro: 'score_obrigatorio', mensagem: 'Informe o score retornado pela Quod — é ele que entra no critério COC-02' });
    }
    if (
      dto.situacao === 'concluida' &&
      dto.tipo === 'restritivos' &&
      (typeof dto.resultado?.restritivosFinanceiros !== 'number' || typeof dto.resultado?.restritivosNaoFinanceiros !== 'number')
    ) {
      throw new UnprocessableEntityException({
        erro: 'restritivos_obrigatorios',
        mensagem: 'Informe os valores de restritivos financeiros e não financeiros (use 0 quando nada constar) — eles entram nos critérios COC-03/04',
      });
    }
    // Consultas ADICIONAIS (08/09) mapeadas junto; são apoio — sem critério novo.
    const MAPA_TIPO: Record<string, 'CAMADA1' | 'SCORE_QUOD' | 'RESTRITIVOS' | 'BOAVISTA_SCORE' | 'SCORE_POSITIVO' | 'DISTRIBUICAO_PROCESSOS' | 'PROCESSOS' | 'KYC'> = {
      camada1: 'CAMADA1',
      score_quod: 'SCORE_QUOD',
      restritivos: 'RESTRITIVOS',
      boavista_score: 'BOAVISTA_SCORE',
      score_positivo: 'SCORE_POSITIVO',
      distribuicao_processos: 'DISTRIBUICAO_PROCESSOS',
      processos: 'PROCESSOS',
      kyc: 'KYC',
    };
    const tipo = MAPA_TIPO[dto.tipo];
    if (!tipo) {
      // Fallback silencioso p/ RESTRITIVOS mascarou o KYC gravado errado
      // (pego no E2E 14/09) — tipo desconhecido agora é erro explícito.
      throw new UnprocessableEntityException({ erro: 'tipo_invalido', mensagem: `Tipo de consulta desconhecido: ${dto.tipo}` });
    }
    const tentativas =
      (await this.prisma.db.consultaExterna.count({ where: { analiseId, titularId: dto.titularId, tipo } })) + 1;
    await this.prisma.db.consultaExterna.create({
      data: {
        analiseId,
        titularId: dto.titularId,
        tipo,
        fornecedor: dto.fornecedor,
        protocolo: dto.protocolo,
        situacao: dto.situacao === 'concluida' ? 'CONCLUIDA' : 'FALHA',
        motivoFalha: dto.motivoFalha,
        custo: dto.custo !== undefined ? reais(dto.custo) : undefined,
        tentativas,
        resultado: dto.resultado ? (JSON.parse(JSON.stringify(dto.resultado)) as Prisma.InputJsonValue) : undefined,
        registradaPor: usuarioId,
      },
    });
    // Avanço automático ENCADEADO (UX-3): a consulta concluída puxa a análise pela
    // trilha de etapas até o estado correspondente, registrando cada transição.
    // Nunca marca documentos como enviados sozinha (isso é confirmação humana).
    if (dto.situacao === 'concluida') {
      const CADEIA: StatusAnalise[] = [
        'DOCUMENTOS_ENVIADOS',
        'CONSULTA_INICIAL_REALIZADA',
        'EM_TRIAGEM_INICIAL',
        'EM_ANALISE_COMPLEMENTAR',
        'SCORE_CONSULTADO',
        'RESTRICOES_CONSULTADAS',
      ];
      // Só as consultas da POLÍTICA puxam o status; as adicionais não transitam.
      const alvo: StatusAnalise | null =
        tipo === 'CAMADA1' ? 'CONSULTA_INICIAL_REALIZADA' : tipo === 'SCORE_QUOD' ? 'SCORE_CONSULTADO' : tipo === 'RESTRITIVOS' ? 'RESTRICOES_CONSULTADAS' : null;
      if (alvo === null) return this.dossie(analiseId);
      const de = CADEIA.indexOf(a.status);
      const ate = CADEIA.indexOf(alvo);
      if (de >= 0 && de < ate) {
        for (let i = de; i < ate; i++) {
          await this.mudarStatus(analiseId, CADEIA[i + 1], usuarioId, `Consulta ${tipo} concluída (avanço automático)`);
        }
      }
    }
    await this.auditar(usuarioId, 'analise_consulta_registrada', analiseId, undefined, { ...dto });
    return this.dossie(analiseId);
  }

  async transicionar(analiseId: string, para: StatusAnalise, usuarioId?: string, motivo?: string) {
    const a = await this.carregar(analiseId);
    const livres = TRANSICOES_LIVRES[a.status] ?? [];
    if (!livres.includes(para)) {
      throw new UnprocessableEntityException({
        erro: 'transicao_invalida',
        mensagem: `Transição ${a.status} → ${para} não permitida por esta via`,
      });
    }
    await this.mudarStatus(analiseId, para, usuarioId, motivo);
    return this.dossie(analiseId);
  }

  // --- pendências / complemento (RF-15) ------------------------------------

  async criarPendencia(
    analiseId: string,
    dto: { titularId?: string; codigo: string; descricao: string },
    usuarioId?: string,
  ) {
    const a = await this.carregar(analiseId);
    this.garantirNaoFinal(a.status);
    const prazo = adicionarDiasUteis(new Date(), a.parametroVersao.prazoComplementoDiasUteis); // dias ÚTEIS reais (A5, 04/09)
    await this.prisma.db.pendenciaAnalise.create({
      data: { analiseId, titularId: dto.titularId, codigo: dto.codigo, descricao: dto.descricao, prazo, origemStatus: a.status, criadaPor: usuarioId },
    });
    if (!FINAIS.includes(a.status) && a.status !== 'PENDENTE_DE_COMPLEMENTO') {
      await this.mudarStatus(analiseId, 'PENDENTE_DE_COMPLEMENTO', usuarioId, `Pendência ${dto.codigo}`);
    }
    return this.dossie(analiseId);
  }

  async cumprirPendencia(analiseId: string, pendenciaId: string, usuarioId?: string) {
    const a = await this.carregar(analiseId);
    const pend = a.pendencias.find((x) => x.id === pendenciaId && x.situacao === 'ABERTA');
    if (!pend) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Pendência aberta não encontrada' });
    await this.prisma.db.pendenciaAnalise.update({
      where: { id: pendenciaId },
      data: { situacao: 'CUMPRIDA', resolvidaEm: new Date(), resolvidaPor: usuarioId },
    });
    const restantes = a.pendencias.filter((x) => x.situacao === 'ABERTA' && x.id !== pendenciaId).length;
    if (restantes === 0 && (a.status === 'PENDENTE_DE_COMPLEMENTO' || a.status === 'PENDENTE_COMPLEMENTO_COCAD')) {
      // Retorna à etapa que originou a pendência (RF-15).
      await this.mudarStatus(analiseId, pend.origemStatus, usuarioId, 'Complemento cumprido — retorno à etapa de origem');
    }
    // Pendência pedida pelo Comitê na Central (21/10): cumprida aqui, o pedido
    // de complemento da solicitação fecha junto — uma pendência, dois lugares.
    if (pend.codigo === CODIGO_PENDENCIA_COCAD && a.aprovacaoId) {
      await this.aprovacao.fecharComplementoAberto(a.aprovacaoId, usuarioId, 'Pendência cumprida na análise de cadastro');
    }
    return this.dossie(analiseId);
  }

  // --- parecer e decisão ----------------------------------------------------

  async emitirParecer(
    analiseId: string,
    dto: { tipo: 'aprovacao' | 'cocad' | 'complemento' | 'nao_aprovacao'; texto: string; codigos: string[] },
    usuarioId?: string,
  ) {
    const a = await this.carregar(analiseId);
    this.garantirNaoFinal(a.status);
    // Decisão 2026-08-15 §14.2: parecer NÃO regride análise em decisão/decidida —
    // reemitir em APROVADO_COCAD puxava a análise de volta a PARECER_EMITIDO.
    this.garantirNaoDecidida(a.status, 'Reemitir parecer');
    const avaliacao = this.avaliar(a);
    // Campos numéricos vêm do sistema (RF-18): snapshot congelado no parecer.
    await this.auditar(usuarioId, 'analise_parecer_emitido', analiseId, undefined, {
      tipo: dto.tipo,
      texto: dto.texto,
      codigos: dto.codigos,
      snapshot: {
        parcelaMensalEquivalente: avaliacao.parcelaMensalEquivalente,
        comprometimento: avaliacao.comprometimento,
        criterios: avaliacao.criterios,
        politicaVersao: a.parametroVersao.politicaVersao,
      },
    });
    if (a.status !== 'PARECER_EMITIDO') {
      await this.mudarStatus(analiseId, 'PARECER_EMITIDO', usuarioId, `Parecer: ${dto.tipo}`);
    }
    return this.dossie(analiseId);
  }

  async aprovarAlcadaAnalista(analiseId: string, usuarioId: string, justificativa?: string) {
    const a = await this.carregar(analiseId);
    if (a.status !== 'PARECER_EMITIDO') {
      throw new UnprocessableEntityException({ erro: 'estado_invalido', mensagem: this.mensagemEtapa(a.status, 'Aprovar na alçada') });
    }
    const avaliacao = this.avaliar(a);
    // Decisão 2026-08-15 §14.1: complemento (COM-xx) é completude de dados e SEMPRE
    // bloqueia; critérios COC são recomendação — o analista pode aprovar na própria
    // alçada com justificativa obrigatória (códigos registrados na trilha/auditoria).
    if (avaliacao.exigeComplemento || avaliacao.criterios.some((c) => c.situacao === 'complemento')) {
      throw new UnprocessableEntityException({
        erro: 'complemento_pendente',
        mensagem: 'Há itens de complemento pendentes (dados incompletos) — resolva-os antes de aprovar',
        criterios: avaliacao.criterios.filter((c) => c.situacao === 'complemento'),
      } as object);
    }
    const contraRecomendacao = avaliacao.codigosCocad.length > 0;
    if (contraRecomendacao && (justificativa ?? '').trim().length < 10) {
      throw new UnprocessableEntityException({
        erro: 'justificativa_obrigatoria',
        mensagem: `Critérios que recomendam o COCAD (${avaliacao.codigosCocad.join(', ')}) — aprovar na alçada exige justificativa`,
        criterios: avaliacao.criterios.filter((c) => c.situacao === 'cocad'),
      } as object);
    }
    await this.prisma.db.analiseCadastro.update({
      where: { id: analiseId },
      data: { aprovadaEm: new Date(), aprovadaPor: usuarioId },
    });
    await this.mudarStatus(
      analiseId,
      'APROVADO_ALCADA_ANALISTA',
      usuarioId,
      contraRecomendacao
        ? `Aprovada na alçada CONTRA recomendação (${avaliacao.codigosCocad.join(', ')}): ${(justificativa as string).trim()}`
        : 'Todos os critérios dentro da política',
    );
    if (contraRecomendacao) {
      await this.auditar(usuarioId, 'analise_aprovada_contra_recomendacao', analiseId, undefined, {
        codigosCocad: avaliacao.codigosCocad,
        justificativa: (justificativa as string).trim(),
        comprometimento: avaliacao.comprometimento,
      });
    }
    return this.dossie(analiseId);
  }

  async submeterCocad(analiseId: string, usuarioId: string, recomendacao: string) {
    const a = await this.carregar(analiseId);
    if (a.status !== 'PARECER_EMITIDO') {
      throw new UnprocessableEntityException({ erro: 'estado_invalido', mensagem: this.mensagemEtapa(a.status, 'Submeter ao COCAD') });
    }
    const avaliacao = this.avaliar(a);
    // Central de Aprovações fala a língua do aprovador (feedback Luís 07/09):
    // título humano; os motivos por extenso vão no payload; os códigos ficam
    // para a trilha/auditoria.
    const titularCocad = await this.prisma.db.titular.findFirst({
      where: { id: a.proposta.titularId },
      select: { nome: true },
    });
    const motivos = [...new Set(avaliacao.criterios.filter((c) => c.situacao === 'cocad').map((c) => c.descricao))];
    const { id } = await this.aprovacao.criar({
      tipoOperacao: 'analise_cadastro',
      referenciaTipo: 'analise_cadastro',
      referenciaId: analiseId,
      titularId: a.proposta.titularId,
      valorCentavos: cent(a.proposta.valorParcela),
      resumo: `Análise de cadastro — ${titularCocad?.nome ?? 'titular'} · decisão do Comitê`,
      payload: { recomendacao, codigos: avaliacao.codigosCocad, motivos },
      solicitanteId: usuarioId,
    });
    await this.prisma.db.analiseCadastro.update({ where: { id: analiseId }, data: { aprovacaoId: id } });
    await this.mudarStatus(analiseId, 'AGUARDANDO_COCAD', usuarioId, `Submissão ao COCAD (${avaliacao.codigosCocad.join(', ')})`);
    return this.dossie(analiseId);
  }

  // Decisões do COCAD além de aprovar/não aprovar (papéis decisores — controller).
  async aprovarComRessalvas(
    analiseId: string,
    ressalvas: { tipo: string; condicao: string }[],
    usuarioId: string,
  ) {
    const a = await this.carregar(analiseId);
    if (a.status !== 'AGUARDANDO_COCAD') {
      throw new UnprocessableEntityException({ erro: 'estado_invalido', mensagem: 'Ação exclusiva de análises no COCAD' });
    }
    if (!ressalvas.length) {
      throw new UnprocessableEntityException({ erro: 'ressalva_obrigatoria', mensagem: 'Informe ao menos uma ressalva' });
    }
    const prazo = adicionarDiasUteis(new Date(), a.parametroVersao.prazoRessalvaDiasUteis); // dias ÚTEIS reais (A5, 04/09)
    await this.prisma.db.ressalvaAnalise.createMany({
      data: ressalvas.map((r) => ({
        analiseId, tipo: r.tipo as never, condicao: r.condicao, prazo, criadaPor: usuarioId,
      })),
    });
    await this.mudarStatus(analiseId, 'APROVADO_COM_RESSALVAS', usuarioId, 'COCAD aprovou condicionado');
    await this.mudarStatus(analiseId, 'RESSALVA_EM_TRATAMENTO', usuarioId, 'Ressalvas em cumprimento');
    return this.dossie(analiseId);
  }

  async validarRessalva(analiseId: string, ressalvaId: string, usuarioId: string, evidenciaRef?: string) {
    const a = await this.carregar(analiseId);
    const r = a.ressalvas.find((x) => x.id === ressalvaId && ['PENDENTE', 'CUMPRIDA'].includes(x.situacao));
    if (!r) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Ressalva pendente não encontrada' });
    await this.prisma.db.ressalvaAnalise.update({
      where: { id: ressalvaId },
      data: { situacao: 'VALIDADA', cumpridaEm: new Date(), validadaPor: usuarioId, validadaEm: new Date(), evidenciaRef },
    });
    const restantes = a.ressalvas.filter((x) => !['VALIDADA'].includes(x.situacao) && x.id !== ressalvaId).length;
    if (restantes === 0 && a.status === 'RESSALVA_EM_TRATAMENTO') {
      await this.mudarStatus(analiseId, 'APROVADO_COCAD', usuarioId, 'Todas as ressalvas cumpridas e validadas');
      await this.prisma.db.analiseCadastro.update({
        where: { id: analiseId },
        data: { aprovadaEm: new Date(), aprovadaPor: usuarioId },
      });
    }
    return this.dossie(analiseId);
  }

  async naoAprovar(analiseId: string, codigo: string, justificativa: string, usuarioId: string) {
    const a = await this.carregar(analiseId);
    this.garantirNaoFinal(a.status);
    await this.prisma.db.analiseCadastro.update({
      where: { id: analiseId },
      data: { encerradaEm: new Date(), motivoEncerramento: 'NAO_APROVACAO', codigoNaoAprovacao: codigo },
    });
    await this.mudarStatus(analiseId, 'NAO_APROVADO', usuarioId, `${codigo}: ${justificativa}`);
    await this.statusProposta.sincronizar(a.propostaId, 'análise não aprovada', usuarioId);
    await this.auditar(usuarioId, 'analise_nao_aprovada', analiseId, undefined, { codigo, justificativa });
    return this.dossie(analiseId);
  }

  // Encerramentos operacionais ≠ não aprovação (RF-21).
  async encerrar(analiseId: string, motivo: 'desistencia' | 'ausencia_retorno' | 'expiracao', usuarioId?: string) {
    const a = await this.carregar(analiseId);
    this.garantirNaoFinal(a.status);
    const mapa = { desistencia: 'DESISTENCIA', ausencia_retorno: 'AUSENCIA_RETORNO', expiracao: 'EXPIRACAO' } as const;
    await this.prisma.db.analiseCadastro.update({
      where: { id: analiseId },
      data: { encerradaEm: new Date(), motivoEncerramento: mapa[motivo] },
    });
    await this.mudarStatus(analiseId, 'PROPOSTA_ENCERRADA', usuarioId, `Encerramento operacional: ${motivo}`);
    await this.statusProposta.sincronizar(a.propostaId, `análise encerrada: ${motivo}`, usuarioId);
    return this.dossie(analiseId);
  }

  async liberar(analiseId: string, usuarioId: string) {
    // O que o sistema sabe entra antes do gate (28/10) — não depende de alguém
    // ter aberto o dossiê depois do relatório/consulta.
    const carregada = await this.carregar(analiseId);
    const a = (await this.preencherPeloSistema(carregada)) ? await this.carregar(analiseId) : carregada;
    const avaliacao = this.avaliar(a);
    const pacote = this.pacoteMinimo(a, avaliacao);
    const faltando = pacote.filter((x) => !x.ok);
    if (faltando.length) {
      throw new UnprocessableEntityException({
        erro: 'pacote_incompleto',
        mensagem: 'Pacote mínimo incompleto (RF-22)',
        itens: faltando,
      } as object);
    }
    await this.prisma.db.analiseCadastro.update({
      where: { id: analiseId },
      data: { liberadaEm: new Date(), liberadaPor: usuarioId },
    });
    await this.mudarStatus(analiseId, 'LIBERADO_PARA_FORMALIZACAO', usuarioId, 'Pacote mínimo completo');
    await this.statusProposta.sincronizar(a.propostaId, 'análise liberada para formalização', usuarioId);
    await this.auditar(usuarioId, 'analise_liberada', analiseId, undefined, { pacote });
    // Fluxo único (doc 02 §31.7): aprovado o cadastro, o próximo passo é
    // confirmar o veículo — o Comercial fica sabendo na hora.
    // Aviso não derruba a liberação.
    // Aprovado por modelo de referência e sem carro (doc 02 §31): o cliente vai
    // para a lista de espera — o aviso diz isso e leva para a lista.
    try {
      const prop = await this.prisma.db.proposta.findFirst({ where: { id: a.propostaId }, select: { referenciaId: true, ativoId: true } });
      const naFila = !!prop?.referenciaId && !prop.ativoId;
      await this.prisma.db.notificacao.create({
        data: naFila
          ? {
              titulo: 'Cadastro aprovado — cliente na lista de espera',
              corpo: 'A análise liberou a proposta por modelo de referência. Quando chegar um carro, escolha-o na lista de espera para liberar o contrato.',
              rota: '/lista-espera',
              tipo: 'INFO',
              area: 'COMERCIAL',
            }
          : {
              titulo: 'Cadastro aprovado — confirme o veículo',
              corpo: 'A análise liberou a proposta. Confirme o carro que o cliente vai levar para liberar o contrato.',
              rota: `/propostas/${a.propostaId}`,
              tipo: 'INFO',
              area: 'COMERCIAL',
            },
      });
    } catch {
      /* segue: a proposta já mostra o passo seguinte */
    }
    return this.dossie(analiseId);
  }

  // Gate usado pela formalização (RF-22).
  async statusParaFormalizacao(propostaId: string): Promise<'sem_analise' | 'liberada' | 'bloqueada'> {
    const a = await this.prisma.db.analiseCadastro.findUnique({ where: { propostaId }, select: { status: true } });
    if (!a) return 'sem_analise';
    return a.status === 'LIBERADO_PARA_FORMALIZACAO' ? 'liberada' : 'bloqueada';
  }

  // --- internos --------------------------------------------------------------

  // Bloco Veículo + o alerta de preparação (doc 02 §25.8): o analista sabe que o
  // carro ainda não está pronto e que o contrato só sai depois.
  private async blocoVeiculoComPreparacao(p: Parameters<AnaliseService['blocoVeiculo']>[0]) {
    const bloco = this.blocoVeiculo(p);
    if (!bloco || bloco.tipo !== 'ativo') return bloco;
    const prep = await preparacaoAbertaDo(this.prisma.db, bloco.id);
    return { ...bloco, preparacao: prep ? { ...prep, motivo: motivoPreparacaoPendente(prep) } : null };
  }

  // Doc 02 §29.2 — bloco Veículo do dossiê.
  private blocoVeiculo(p: {
    ativoId: string | null;
    referencia: { marca: string; modelo: string; anoModelo: number; valorFipe: Prisma.Decimal; fipeReferencia: string; consultadoEm: Date } | null;
    ativo: {
      id: string; descricao: string; marca: string | null; modelo: string | null; anoFabricacao: number | null; anoModelo: number | null; placa: string | null;
      quilometragemEntrada: number | null; origem: string | null; valorVenda: Prisma.Decimal | null; fipeModelo: string | null; fipeReferencia: string | null; status: string;
      contratosCredito: { id: string; numero: string; status: string; motivoEncerramento: string | null; createdAt: Date; recuperacaoIniciadaEm: Date | null; conta: { titular: { nome: string } } }[];
    } | null;
  }) {
    if (p.ativo) {
      const a = p.ativo;
      const anoAtual = Number(dataHojeBrasil().slice(0, 4)); // ano no fuso do negócio (Regra 15)
      // Contratos ANTERIORES à proposta em análise: tudo que o ativo já teve.
      const anteriores = a.contratosCredito.map((c) => ({
        id: c.id,
        numero: c.numero,
        status: c.status,
        motivoEncerramento: c.motivoEncerramento,
        recuperado: c.recuperacaoIniciadaEm !== null,
        cliente: c.conta.titular.nome,
        inicio: c.createdAt.toISOString(),
      }));
      return {
        tipo: 'ativo' as const,
        id: a.id,
        descricao: a.descricao,
        marca: a.marca,
        modelo: a.modelo,
        anoFabricacao: a.anoFabricacao,
        anoModelo: a.anoModelo,
        idadeAnos: a.anoModelo ? anoAtual - a.anoModelo : null,
        placa: a.placa,
        quilometragemEntrada: a.quilometragemEntrada,
        origem: a.origem ? a.origem.toLowerCase() : null,
        valorVenda: a.valorVenda ? cent(a.valorVenda) : null,
        fipeModelo: a.fipeModelo,
        fipeReferencia: a.fipeReferencia,
        status: a.status.toLowerCase(),
        novoNaOperacao: anteriores.length === 0,
        contratosAnteriores: anteriores,
        jaRecuperado: anteriores.some((c) => c.recuperado),
      };
    }
    if (p.referencia) {
      return {
        tipo: 'referencia' as const,
        marca: p.referencia.marca,
        modelo: p.referencia.modelo,
        anoModelo: p.referencia.anoModelo,
        valorFipe: cent(p.referencia.valorFipe),
        fipeReferencia: p.referencia.fipeReferencia,
        consultadoEm: p.referencia.consultadoEm.toISOString(),
      };
    }
    return null;
  }

  // Doc 02 §31.4 passo 4 — o que o analista vê para confirmar o carro real.
  private blocoConferencia(p: {
    id: string;
    referenciaId: string | null;
    veiculoAtribuidoEm: Date | null;
    veiculoConferidoEm: Date | null;
    conferenciaVeiculo: Prisma.JsonValue;
    valorParcela: Prisma.Decimal;
  }) {
    const c = (p.conferenciaVeiculo ?? null) as Record<string, unknown> | null;
    if (!p.veiculoAtribuidoEm || !c?.ativoId) return null;
    return {
      propostaId: p.id,
      pendente: c.status === 'pendente',
      aprovacaoId: typeof c.aprovacaoId === 'string' ? c.aprovacaoId : null,
      atribuidoEm: p.veiculoAtribuidoEm.toISOString(),
      conferidoEm: p.veiculoConferidoEm?.toISOString() ?? null,
      parcelaAprovada: cent(p.valorParcela),
      ajuste: c,
    };
  }

  private async carregar(analiseId: string) {
    const a = await this.prisma.db.analiseCadastro.findFirst({
      where: { id: analiseId },
      include: {
        parametroVersao: true,
        // Documentos da proposta no dossiê (decisão 08/08 Q4): complementares
        // podem ou não ser comprovante de renda — o analista precisa vê-los.
        proposta: {
          include: {
            documentos: { orderBy: { dataAnexo: 'desc' } },
            // Bloco Veículo do dossiê (doc 02 §29.2): a análise olha o carro —
            // km, origem, se já veio de outro contrato, FIPE × venda.
            ativo: {
              select: {
                id: true, descricao: true, marca: true, modelo: true, anoFabricacao: true, anoModelo: true, placa: true,
                quilometragemEntrada: true, origem: true, valorVenda: true, fipeModelo: true, fipeReferencia: true, status: true,
                contratosCredito: {
                  where: { deletedAt: null },
                  orderBy: { createdAt: 'asc' },
                  select: { id: true, numero: true, status: true, motivoEncerramento: true, createdAt: true, recuperacaoIniciadaEm: true, conta: { select: { titular: { select: { nome: true } } } } },
                },
              },
            },
            referencia: true,
          },
        },
        participantes: { include: { titular: { select: { nome: true, cpfCnpj: true } } } },
        autorizacoes: true,
        consultas: { orderBy: { dataConsulta: 'desc' } },
        pendencias: { orderBy: { situacao: 'asc' } },
        ressalvas: true,
        alertasFraude: true,
        transicoes: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!a) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Análise não encontrada' });
    return a;
  }

  private consultaValida(data: Date, validadeDias: number): boolean {
    return Date.now() - data.getTime() <= validadeDias * DIA_MS;
  }

  // --- preenchimento pelo sistema (decisão Luís 28/10/2026, doc 02 §14) -------
  //
  // O que as consultas e o relatório do assistente já dizem não volta a ser
  // pedido ao analista em caixinha. Regra única: o sistema só preenche campo
  // NUNCA tocado (origem nula); depois que o analista mexe, a origem é dele e o
  // sistema não sobrescreve. Idempotente — sem mudança, nenhuma escrita.
  //   • identidadeValidada ← Camada 1 concluída e REAL: CPF regular, sem óbito,
  //     nome oficial igual ao cadastrado (sem acento/caixa);
  //   • cnhValida ← documento CNH do próprio comprador anexado à proposta
  //     (validação DOCUMENTAL — não há consulta de CNH);
  //   • rendaApurada (comprador principal) ← "Média 3M" do relatório da IA.
  // COC-06 (processos) e COC-08 (renda parcial) NÃO são preenchidos: são
  // gatilhos de alçada, decisão do analista no passo Parecer/Decisão.
  async preencherPeloSistemaPorId(analiseId: string): Promise<boolean> {
    const a = await this.prisma.db.analiseCadastro.findFirst({ where: { id: analiseId }, select: { id: true } });
    if (!a) return false;
    return this.preencherPeloSistema(await this.carregar(analiseId));
  }

  private async preencherPeloSistema(a: Awaited<ReturnType<AnaliseService['carregar']>>): Promise<boolean> {
    if (FINAIS.includes(a.status)) return false;
    const resumo = (a.resumoIa as ResumoIa | null) ?? null;
    let mudou = false;
    let rendaMudou = false;

    for (const p of a.participantes) {
      const data: Prisma.ParticipanteAnaliseUpdateInput = {};
      const origens: Record<string, string> = {};

      if (!p.identidadeValidada && !p.identidadeValidadaOrigem) {
        const c1 = a.consultas.find((c) => c.titularId === p.titularId && c.tipo === 'CAMADA1' && c.situacao === 'CONCLUIDA');
        const r = (c1?.resultado ?? null) as null | { nomeOficial?: string | null; situacaoCpf?: string | null; indicacaoObito?: boolean; simulado?: boolean };
        if (c1 && r && r.simulado !== true) {
          const v = identidadeConfereCamada1({
            nomeCadastrado: p.titular.nome,
            nomeOficial: r.nomeOficial ?? null,
            cpfRegular: !!r.situacaoCpf && SITUACOES_CPF_ACEITAS.includes(r.situacaoCpf),
            indicacaoObito: r.indicacaoObito === true,
          });
          if (v.confere) {
            data.identidadeValidada = true;
            origens.identidadeValidadaOrigem = `validada pela consulta Camada 1 de ${formatarInstanteBR(c1.dataConsulta)} (${v.motivo})`;
          }
        }
      }

      if (!p.cnhValida && !p.cnhValidaOrigem && p.papel !== 'GARANTIDOR') {
        const doc = a.proposta.documentos.find((d) => d.tipo === 'CNH' && d.titularId === p.titularId);
        if (doc) {
          data.cnhValida = true;
          origens.cnhValidaOrigem = `CNH anexada na proposta em ${formatarInstanteBR(doc.dataAnexo)} (validação documental — não há consulta de CNH)`;
        }
      }

      if (p.papel === 'COMPRADOR_PRINCIPAL' && p.rendaApurada === null && !p.rendaApuradaOrigem && resumo?.status === 'concluido') {
        const r = extrairRendaMediaRelatorio(resumo.texto);
        if (r) {
          data.rendaApurada = reais(r.centavos);
          const quando = resumo.geradoEm ? formatarInstanteBR(new Date(resumo.geradoEm)) : formatarInstanteBR(new Date());
          const avisos = [
            r.aproximado ? 'valor arredondado no relatório, confira' : null,
            r.meses < 3 ? `média de ${r.meses} ${r.meses === 1 ? 'mês' : 'meses'}, não de 3 — confira` : null,
          ].filter(Boolean);
          origens.rendaApuradaOrigem = `apurada pela IA em ${quando} (relatório do assistente: "${r.trecho}"${avisos.length ? ` — ${avisos.join('; ')}` : ''})`;
          rendaMudou = true;
        }
      }

      if (Object.keys(data).length === 0) continue;
      await this.prisma.db.participanteAnalise.update({ where: { id: p.id }, data: { ...data, ...origens } });
      await this.auditar(undefined, 'analise_preenchido_pelo_sistema', a.id, { titularId: p.titularId, identidadeValidada: p.identidadeValidada, cnhValida: p.cnhValida, rendaApurada: p.rendaApurada }, { titularId: p.titularId, ...data, ...origens });
      mudou = true;
    }

    if (rendaMudou) await this.atualizarAgregados(a.id);
    return mudou;
  }

  // Sugestão de COC-06 a partir da última consulta de PROCESSOS concluída do
  // participante (payload bruto da BigDataCorp). Nunca marca — só mostra.
  private sugestaoProcessos(a: Awaited<ReturnType<AnaliseService['carregar']>>, titularId: string, cpf: string | null) {
    const c = a.consultas.find((x) => x.titularId === titularId && x.tipo === 'PROCESSOS' && x.situacao === 'CONCLUIDA');
    if (!c) return null;
    const r = (c.resultado ?? {}) as { bruto?: unknown; simulado?: boolean };
    if (r.simulado === true) return null;
    const s = sugerirProcessosRelevantes(r.bruto ?? null, cpf);
    return { sugerir: s.sugerir, motivo: s.motivo, processos: s.processos, consultaEm: c.dataConsulta.toISOString() };
  }

  private avaliar(a: Awaited<ReturnType<AnaliseService['carregar']>>): ResultadoAnalise {
    const v = a.parametroVersao;
    // Consulta CONCLUÍDA sem os dados que a política consome NÃO conta como
    // registrada (correção 08/08: registro vazio satisfazia o motor em silêncio).
    const temDados = (tipo: 'CAMADA1' | 'SCORE_QUOD' | 'RESTRITIVOS', resultado: unknown): boolean => {
      const r = (resultado ?? {}) as Record<string, unknown>;
      if (tipo === 'SCORE_QUOD') return typeof r.score === 'number';
      if (tipo === 'RESTRITIVOS') return typeof r.restritivosFinanceiros === 'number' && typeof r.restritivosNaoFinanceiros === 'number';
      return true; // CAMADA1: o registro automático sempre carrega o retorno
    };
    const resumoConsulta = (titularId: string, tipo: 'CAMADA1' | 'SCORE_QUOD' | 'RESTRITIVOS') => {
      const doTipo = a.consultas.filter((c) => c.titularId === titularId && c.tipo === tipo);
      const concluidaValida = doTipo.find(
        (c) => c.situacao === 'CONCLUIDA' && this.consultaValida(c.dataConsulta, v.validadeConsultaDias) && temDados(tipo, c.resultado),
      );
      return {
        resumo: { registrada: !!concluidaValida, falhou: !concluidaValida && doTipo.some((c) => c.situacao === 'FALHA') },
        consulta: concluidaValida,
      };
    };

    const participantes: ParticipanteAnaliseInput[] = a.participantes.map((p) => {
      const score = resumoConsulta(p.titularId, 'SCORE_QUOD');
      const restr = resumoConsulta(p.titularId, 'RESTRITIVOS');
      const rScore = (score.consulta?.resultado ?? null) as { score?: number } | null;
      const rRestr = (restr.consulta?.resultado ?? null) as {
        restritivosFinanceiros?: number;
        restritivosNaoFinanceiros?: number;
        protestoChequeExecucao?: boolean;
      } | null;
      return {
        titularId: p.titularId,
        papel: p.papel,
        identidadeValidada: p.identidadeValidada,
        cnhValida: p.cnhValida,
        documentoAlternativo: p.documentoAlternativo,
        // Decisão 08/08: autorização de consulta é VERBAL (sem instrumento no
        // sistema) — o critério COM-05 do motor fica permanentemente satisfeito.
        autorizacaoRegistrada: true,
        // Decisão 08/08: comprovante de atividade NÃO é coletado (porta = CNH +
        // complementares) — COM-08 satisfeito por definição; a atividade é
        // avaliada pela entrevista/complementares no julgamento do analista.
        atividadeComprovada: true,
        rendaApurada: p.rendaApurada !== null ? cent(p.rendaApurada) : null,
        rendaParcialmenteComprovada: p.rendaParcialmenteComprovada,
        scoreQuod: rScore?.score ?? null,
        consultaCamada1: resumoConsulta(p.titularId, 'CAMADA1').resumo,
        consultaScore: score.resumo,
        consultaRestritivos: restr.resumo,
        restritivosFinanceiros: rRestr?.restritivosFinanceiros ?? 0,
        restritivosNaoFinanceiros: rRestr?.restritivosNaoFinanceiros ?? 0,
        protestoChequeExecucao: rRestr?.protestoChequeExecucao ?? false,
        processosRelevantes: p.processosRelevantes,
        alertaFraudeAtivo: a.alertasFraude.some(
          (f) => (!f.titularId || f.titularId === p.titularId) && ['INDICIO_RELEVANTE', 'INDICIO_CONFIRMADO'].includes(f.nivel) && !f.resolvidoEm,
        ),
      };
    });

    const freq = a.proposta.frequencia === 'SEMANAL' ? 'semanal' : a.proposta.frequencia === 'QUINZENAL' ? 'quinzenal' : 'mensal';
    const entrada: AnaliseInput = {
      participantes,
      condutorPrincipalTitularId: a.condutorPrincipalTitularId,
      valorParcela: cent(a.proposta.valorParcela),
      frequencia: freq,
      pendenciasAbertas: a.pendencias.filter((x) => x.situacao === 'ABERTA').length,
      parametros: {
        comprometimentoAlcada: Number(v.comprometimentoAlcada.toString()),
        scoreQuodMinimo: v.scoreQuodMinimo,
        restritivoNaoFinanceiroMax: cent(v.restritivoNaoFinanceiroMax),
        fatorSemanal: Number(v.fatorSemanal.toString()),
        fatorQuinzenal: Number(v.fatorQuinzenal.toString()),
      },
    };
    return avaliarAnaliseCadastro(entrada);
  }

  // Pacote mínimo (RF-22) — cada item nominal.
  private pacoteMinimo(a: Awaited<ReturnType<AnaliseService['carregar']>>, r: ResultadoAnalise) {
    const aprovada = ['APROVADO_ALCADA_ANALISTA', 'APROVADO_COCAD'].includes(a.status);
    const aprovacaoValida =
      aprovada && a.aprovadaEm !== null &&
      Date.now() <= adicionarDiasUteis(a.aprovadaEm as Date, a.parametroVersao.validadeAprovacaoDiasUteis).getTime(); // dias ÚTEIS reais (A5, 04/09 — antes ×1,4 aproximado)
    const compradores = a.participantes.filter((p) => p.papel !== 'GARANTIDOR');
    const condutor = compradores.find((p) => p.titularId === a.condutorPrincipalTitularId);
    // Ausência de consulta exige decisão consciente: do COCAD ou do analista com
    // justificativa (Decisão 2026-08-15 §14.1) — ambas ficam na trilha.
    const consultasOkOuDecididas = !r.criterios.some((c) => c.chave.startsWith('consulta_')) || aprovada;
    // Decisão 2026-08-15 §14.3: autorização de consulta é VERBAL (08/08) — o item
    // saiu do pacote (era insatisfazível e travava TODA liberação).
    return [
      { item: 'Decisão válida (aprovação não vencida)', ok: aprovacaoValida },
      { item: 'Condutor principal definido com CNH válida', ok: !!condutor?.cnhValida },
      { item: 'Consultas válidas ou ausência decidida pelo COCAD', ok: consultasOkOuDecididas },
      { item: 'Renda apurada de todos os compradores', ok: compradores.every((p) => p.rendaApurada !== null) },
      { item: 'Sem pendências abertas', ok: !a.pendencias.some((p) => p.situacao === 'ABERTA') },
      { item: 'Ressalvas cumpridas e validadas', ok: !a.ressalvas.some((x) => x.situacao !== 'VALIDADA' && x.situacao !== 'EXPIRADA') || a.ressalvas.every((x) => x.situacao === 'VALIDADA') },
      { item: 'Sem bloqueio de formalização (fraude/CNH)', ok: !r.bloqueiaFormalizacao },
    ];
  }

  private async atualizarAgregados(analiseId: string) {
    const a = await this.carregar(analiseId);
    const r = this.avaliar(a);
    await this.prisma.db.analiseCadastro.update({
      where: { id: analiseId },
      data: {
        parcelaMensalEquivalente: reais(r.parcelaMensalEquivalente),
        comprometimento: r.comprometimento !== null ? (r.comprometimento * 100).toFixed(2) : null,
        rendaApuradaTotal: (() => {
          const compradores = a.participantes.filter((p) => p.papel !== 'GARANTIDOR');
          if (!compradores.every((p) => p.rendaApurada !== null)) return null;
          const soma = compradores.reduce((s, p) => s + cent(p.rendaApurada), 0);
          return reais(soma);
        })(),
      },
    });
  }

  private garantirNaoFinal(status: StatusAnalise) {
    if (FINAIS.includes(status)) {
      throw new UnprocessableEntityException({ erro: 'analise_finalizada', mensagem: `Análise em estado final (${status})` });
    }
  }

  // Estados em que a decisão já saiu das mãos do analista (Decisão 2026-08-15 §14.2).
  private garantirNaoDecidida(status: StatusAnalise, acao: string) {
    const decididos: StatusAnalise[] = [
      'AGUARDANDO_COCAD', 'PENDENTE_COMPLEMENTO_COCAD', 'APROVADO_COM_RESSALVAS',
      'RESSALVA_EM_TRATAMENTO', 'APROVADO_ALCADA_ANALISTA', 'APROVADO_COCAD',
    ];
    if (decididos.includes(status)) {
      throw new UnprocessableEntityException({
        erro: 'analise_ja_decidida',
        mensagem: `${acao} não é possível: ${this.rotuloEtapa(status)}`,
      });
    }
  }

  // Mensagem de erro que diz onde a análise ESTÁ, não só o que a ação exige —
  // "exige parecer emitido" numa análise já aprovada pelo COCAD desorienta o operador.
  private mensagemEtapa(status: StatusAnalise, acao: string): string {
    return `${acao} só é possível com parecer emitido — ${this.rotuloEtapa(status)}`;
  }

  private rotuloEtapa(status: StatusAnalise): string {
    const mapa: Partial<Record<StatusAnalise, string>> = {
      AGUARDANDO_COCAD: 'a análise já está no COCAD (decisão na Central de Aprovações)',
      PENDENTE_COMPLEMENTO_COCAD: 'o COCAD solicitou complemento — cumpra a pendência',
      APROVADO_COM_RESSALVAS: 'o COCAD já aprovou com ressalvas — trate as ressalvas',
      RESSALVA_EM_TRATAMENTO: 'o COCAD já aprovou com ressalvas — valide as ressalvas',
      APROVADO_ALCADA_ANALISTA: 'a análise já está aprovada — confira o pacote mínimo e libere',
      APROVADO_COCAD: 'a análise já está aprovada pelo COCAD — confira o pacote mínimo e libere',
      LIBERADO_PARA_FORMALIZACAO: 'a análise já foi liberada para formalização',
      NAO_APROVADO: 'a análise foi não aprovada',
      PROPOSTA_ENCERRADA: 'a análise foi encerrada',
    };
    return mapa[status] ?? `a análise está em ${status}`;
  }

  private async mudarStatus(analiseId: string, para: StatusAnalise, usuarioId?: string, motivo?: string) {
    const a = await this.prisma.db.analiseCadastro.findUnique({ where: { id: analiseId }, select: { status: true } });
    if (!a) return;
    await this.prisma.db.$transaction([
      this.prisma.db.analiseCadastro.update({ where: { id: analiseId }, data: { status: para } }),
      this.prisma.db.transicaoAnalise.create({ data: { analiseId, de: a.status, para, usuarioId, motivo } }),
    ]);
  }

  private async auditar(usuarioId: string | undefined, acao: string, analiseId: string, antes?: unknown, depois?: unknown) {
    await this.prisma.db.logAuditoria.create({
      data: {
        usuarioId,
        acao,
        entidade: 'analise_cadastro',
        entidadeId: analiseId,
        antes: antes ? (JSON.parse(JSON.stringify(antes)) as Prisma.InputJsonValue) : undefined,
        depois: depois ? (JSON.parse(JSON.stringify(depois)) as Prisma.InputJsonValue) : undefined,
      },
    });
  }
}
