import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { QUEUE_NAMES } from '../queues/queues.module';
import { FormalizacaoService } from './formalizacao.service';
import { NotificacaoService } from '../notificacao/notificacao.service';
import { EntradaPagaForaService } from './entrada-paga-fora.service';

// Processa o webhook PAYMENT_RECEIVED da ENTRADA (externalReference ativacao:<id>):
// "dia zero" → gera o cronograma, materializa a entrada paga e ativa o pacote de
// contratos (Regra 4: assíncrono).
@Processor(QUEUE_NAMES.ATIVAR_CONTRATO)
export class AtivacaoProcessor extends WorkerHost {
  private readonly logger = new Logger(AtivacaoProcessor.name);
  constructor(
    private readonly formalizacao: FormalizacaoService,
    private readonly notificacao: NotificacaoService,
    private readonly entradaFora: EntradaPagaForaService,
  ) {
    super();
  }
  async process(job: Job<{ contratoId: string; paymentDate?: string; valorRecebido?: number; pagamentoId?: string; evento?: string; data?: string | null; parcelamentoId?: string }>) {
    // Parcela de entrada paga no cartão fora do sistema (doc 02 §4-A.3, 10/12):
    // crédito caiu, estorno ou chargeback — atualiza o recebimento.
    if (job.name === 'cartao-evento') {
      return this.entradaFora.eventoDoAsaas(job.data.pagamentoId ?? '', job.data.evento ?? '', job.data.data ?? null);
    }
    // Conferência diária das parcelas de cartão com o Asaas (doc 02 §27.13): reserva do webhook.
    if (job.name === 'cartao-conferencia') {
      return this.entradaFora.conferirParcelasDoDia();
    }
    // Entrada VENCIDA sem pagamento (auditoria 15/09, P0-3): alerta a carteira
    // — reemissão/cancelamento são ação manual até a expiração automática do
    // estado entrar (decisão de domínio, Bloco B da auditoria).
    if (job.name === 'entrada-vencida') {
      return this.formalizacao.alertarEntradaVencida(job.data.contratoId);
    }
    // Homologação e produção compartilham a conta SANDBOX do Asaas enquanto a
    // produção não usa a chave real (17/09): o webhook de um ambiente recebe as
    // cobranças do outro. Contrato inexistente AQUI = cobrança do outro
    // ambiente → ignora (antes falhava e gerava alerta falso no sino).
    if (!(await this.formalizacao.contratoExiste(job.data.contratoId))) {
      this.logger.warn(`ativacao ${job.data.contratoId}: contrato inexistente neste ambiente — ignorado`);
      return { resultado: 'contrato_de_outro_ambiente' };
    }
    // Entrada cobrada no cartão parcelado (doc 02 §4-A.3, 14/12): ativa na
    // aprovação do cartão, pelo total do parcelamento.
    if (job.data.parcelamentoId) {
      return this.entradaFora.ativarPorCartaoDoSistema(job.data.contratoId, job.data.parcelamentoId);
    }
    // Entrada só vale inteira (doc 02 §32.6): o valor recebido vai junto e o
    // serviço NÃO ativa se vier abaixo da entrada (registra e avisa a carteira).
    const r = await this.formalizacao.ativarPacotePorPagamento(job.data.contratoId, job.data.paymentDate, {
      valorRecebido: job.data.valorRecebido,
      pagamentoId: job.data.pagamentoId,
    });
    if (r.status === 'entrada_a_menor') this.logger.warn(`ativacao ${job.data.contratoId}: entrada paga A MENOR — nada ativado`);
    else this.logger.log(`ativacao ${job.data.contratoId}: ${r.contratosAtivados} contrato(s) ativado(s)`);
    return r;
  }

  // Decisão 2026-08-16 (doc 02 §4-A.3): falha de ativação NUNCA morre muda no
  // Redis — o caso real ("pagou e nada aconteceu") só foi diagnosticado escavando
  // a fila. Log + notificação no sino com o motivo.
  @OnWorkerEvent('failed')
  async onFailed(job: Job<{ contratoId: string }> | undefined, err: Error) {
    if (job?.name === 'cartao-conferencia') {
      this.logger.error(`Conferência diária das parcelas de cartão falhou: ${err.message}`);
      return;
    }
    const contratoId = job?.data?.contratoId ?? 'desconhecido';
    const motivo = (err as Error & { response?: { mensagem?: string } })?.response?.mensagem ?? err.message;
    this.logger.error(`ATIVACAO FALHOU (contrato ${contratoId}): ${motivo}`);
    await this.notificacao
      .emitir(
        `Ativação de contrato FALHOU — entrada paga sem cronograma`,
        `Motivo: ${motivo}. Corrija a causa e reprocesse o pagamento da entrada.`,
        `/contratos/${contratoId}`,
      )
      .catch(() => undefined);
  }
}
