import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import { Public } from '../../common/decorators/public.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { QUEUE_NAMES } from '../queues/queues.module';
import { webhookAsaasSchema, WebhookAsaasDto } from './dto/webhook-asaas.dto';
import { IntegracoesService } from '../integracoes/integracoes.service';
import { PrismaService } from '../../database/prisma.service';
import { GATEWAY_PIX, intencaoDaReferencia, type GatewayPix } from '../faturamento/gateway-pix';
import { IntencaoPagamentoService } from '../faturamento/intencao-pagamento.service';

@Controller('webhooks')
export class WebhookController {
  constructor(
    private readonly config: ConfigService,
    private readonly integracoes: IntegracoesService,
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUE_NAMES.PAGAMENTO_RECEBIDO)
    private readonly filaRecebido: Queue,
    @InjectQueue(QUEUE_NAMES.PAGAMENTO_VENCIDO)
    private readonly filaVencido: Queue,
    @InjectQueue(QUEUE_NAMES.EFETIVAR_ACORDO)
    private readonly filaAcordo: Queue,
    @InjectQueue(QUEUE_NAMES.ATIVAR_CONTRATO)
    private readonly filaAtivacao: Queue,
    @Inject(GATEWAY_PIX) private readonly gatewayPix: GatewayPix,
    private readonly intencao: IntencaoPagamentoService,
  ) {}

  // Webhook nunca é síncrono (Regra nº 4): valida assinatura, responde 202 e
  // enfileira. Público (sem JWT) — autenticado pelo header asaas-access-token.
  @Public()
  @Post('asaas')
  @HttpCode(202)
  async asaas(
    @Headers('asaas-access-token') token: string | undefined,
    @Body(new ZodValidationPipe(webhookAsaasSchema)) dto: WebhookAsaasDto,
  ) {
    // Segredo EFETIVO da central de integrações (banco > env — configurável
    // pela tela Configurações > Integrações, decisão 15/09).
    const segredo = this.integracoes.asaas().webhookSecret;
    // PRODUÇÃO EXIGE o segredo (auditoria 15/09, P0-1): sem ele o webhook
    // aceitaria payload anônimo — pagamento forjado. Em dev/simulado (fora de
    // produção, sem segredo configurado) não exigimos o header.
    if (!segredo && this.config.get<string>('nodeEnv') === 'production') {
      throw new UnauthorizedException({ erro: 'webhook_sem_segredo', mensagem: 'ASAAS_WEBHOOK_SECRET não configurado — webhook recusado em produção' });
    }
    if (segredo && token !== segredo) {
      throw new UnauthorizedException({ erro: 'assinatura_invalida' });
    }

    // Sem payment/externalReference (eventos de teste ou cobranças fora do nosso
    // fluxo) → ACK 202 e ignora. Nunca devolver erro: o Asaas pausa a fila após falhas.
    const pg = dto.payment;
    let ref = pg?.externalReference ?? null;

    // PIX SOB DEMANDA primeiro (doc 02 §32.4-A). O corpo é lido pelo GatewayPix
    // (nada aqui conhece o formato do gateway). Dois jeitos de o dinheiro dizer
    // de qual Pix veio, e os dois vão SÓ para a baixa PELA CONTA, na fila
    // (Regra 4: 202 e fila) — nunca para a conciliação de fatura abaixo:
    //   · referência `intencao:<id>` (cobrança Pix) → baixa enfileirada direto;
    //   · id do Pix (QR estático: a cobrança que o gateway cria ao receber traz
    //     o id do QR, sem a nossa referência) → job que acha a intenção pelo id.
    // Outros eventos desses Pix (vencido, removido) são só ACK: a validade do
    // Pix é nossa (virada do dia), não do gateway.
    const eventoPix = this.gatewayPix.interpretarWebhook(dto);
    const agora = () => new Date().toISOString();
    const intencaoId = intencaoDaReferencia(eventoPix?.referencia);
    if (eventoPix && intencaoId) {
      if (eventoPix.pago) {
        await this.intencao.enfileirarBaixa({
          intencaoId,
          pagamentoId: eventoPix.pagamentoId,
          valor: eventoPix.valor,
          dataPagamento: eventoPix.dataPagamento,
          recebidoEm: agora(),
          identificadorPix: eventoPix.identificadorPix,
          origem: 'GATEWAY',
        });
      }
      return { received: true };
    }
    const identificar = (e: NonNullable<typeof eventoPix>) =>
      this.intencao.enfileirarIdentificacao({
        pagamentoId: e.pagamentoId,
        gatewayId: e.gatewayId,
        valor: e.valor,
        dataPagamento: e.dataPagamento,
        recebidoEm: agora(),
        identificadorPix: e.identificadorPix,
      });
    // Cobrança LEGADA (doc 02 §26.5): emitida pela assinatura antiga do Asaas,
    // não tem externalReference — mas a migração amarrou o id dela à fatura
    // (asaasChargeId). Fallback payment.id → fatura, e segue o fluxo normal.
    if (pg?.id && !ref) {
      const fatura = await this.prisma.db.fatura.findFirst({ where: { asaasChargeId: pg.id, deletedAt: null }, select: { id: true } });
      if (fatura) ref = fatura.id;
    }
    // A REFERÊNCIA MANDA (correção 18/11, caso Leonardo fatura 191): pagamento que
    // aponta para uma fatura, uma entrada ou um acordo segue o caminho DELE, mesmo
    // quando o aviso traz o id de um QR (`pixQrCodeId`) — o Asaas preenche esse
    // campo também em cobrança comum paga por Pix. A identificação pelo id do Pix
    // é só para dinheiro que chegou SEM referência nenhuma (QR estático do Pix sob
    // demanda). Antes, o id do QR vinha primeiro e a fatura nunca era baixada.
    // Parcela de entrada paga no CARTÃO (doc 02 §4-A.3): feita à mão no Asaas e
    // ligada ao contrato pelo operador (10/12, sem referência) ou cobrada pelo
    // sistema (14/12, referência ativacao:) depois de ativado. Crédito, estorno e
    // chargeback vão para a fila.
    if (pg?.id && (!ref || ref.startsWith('ativacao:'))) {
      const cartao = await this.prisma.db.recebimentoCartao.findUnique({ where: { asaasPaymentId: pg.id }, select: { id: true } });
      if (cartao) {
        await this.filaAtivacao.add('cartao-evento', {
          contratoId: '',
          pagamentoId: pg.id,
          evento: dto.event,
          data: pg.creditDate ?? pg.paymentDate ?? null,
        });
        return { received: true };
      }
    }
    if (eventoPix?.gatewayId && !ref) {
      if (eventoPix.pago) await identificar(eventoPix);
      return { received: true };
    }
    if (!pg || !ref) {
      // Pix recebido SEM referência, sem id do Pix e que não é cobrança de fatura
      // nossa: pode ser de um QR estático cujo aviso veio sem o campo. Não se
      // consulta o gateway aqui (webhook nunca é síncrono) — o worker pergunta.
      // Se não for de nenhuma intenção, o job termina sem fazer nada.
      if (eventoPix?.pago) {
        await identificar(eventoPix);
        return { received: true };
      }
      return { received: true, ignored: true };
    }
    const recebido = dto.event === 'PAYMENT_RECEIVED' || dto.event === 'PAYMENT_CONFIRMED';

    // Entrada de contrato, de acordo e recebimento inicial de novação só valem
    // pelo valor INTEIRO (decisão Luís 15/11, doc 02 §32.6: pagamento em parte
    // existe só dentro das faturas). O valor recebido vai no job e quem efetiva
    // confere; abaixo da entrada, nada é ativado e a carteira é avisada.
    const recebidoNoGateway = {
      valorRecebido: typeof pg.value === 'number' ? Math.round(pg.value * 100) : undefined, // Asaas envia reais → centavos
      pagamentoId: pg.id,
    };

    // externalReference roteia por prefixo: "acordo:" = entrada de renegociação;
    // "ativacao:" = entrada do contrato (dia zero → cronograma); sem prefixo = fatura.
    if (recebido && ref.startsWith('acordo:')) {
      await this.filaAcordo.add('efetivar', {
        acordoId: ref.slice('acordo:'.length),
        paymentDate: pg.paymentDate ?? pg.dueDate ?? '',
        ...recebidoNoGateway,
      });
      return { received: true };
    }
    // Entrada do acordo venceu sem pagamento → proposta EXPIRA (doc 02 §7.7,
    // 2026-08-18) — a cobrança já não aceita pagamento tardio.
    if (dto.event === 'PAYMENT_OVERDUE' && ref.startsWith('acordo:')) {
      await this.filaAcordo.add('entrada-vencida', { acordoId: ref.slice('acordo:'.length) });
      return { received: true };
    }
    // "novacao:" = recebimento inicial da novação (F2, 14/09): pagamento
    // dispara a ativação atômica; vencimento sem pagamento EXPIRA a proposta.
    if (recebido && ref.startsWith('novacao:')) {
      await this.filaAcordo.add('novacao-recebida', {
        novacaoId: ref.slice('novacao:'.length),
        paymentDate: pg.paymentDate ?? pg.dueDate ?? '',
        ...recebidoNoGateway,
      });
      return { received: true };
    }
    if (dto.event === 'PAYMENT_OVERDUE' && ref.startsWith('novacao:')) {
      await this.filaAcordo.add('novacao-recebimento-vencido', { novacaoId: ref.slice('novacao:'.length) });
      return { received: true };
    }
    // "rescisao:" = boleto único do saldo remanescente da rescisão (doc 02 §29.3,
    // 20/11): pago quita o saldo; vencido avisa a carteira (negativação é manual).
    if (recebido && ref.startsWith('rescisao:')) {
      await this.filaAcordo.add('rescisao-saldo-recebido', {
        rescisaoId: ref.slice('rescisao:'.length),
        paymentDate: pg.paymentDate ?? pg.dueDate ?? '',
        ...recebidoNoGateway,
      });
      return { received: true };
    }
    if (ref.startsWith('rescisao:')) {
      // Qualquer outro evento deste boleto NUNCA cai na fila de fatura (o id não é de fatura).
      if (dto.event === 'PAYMENT_OVERDUE') {
        await this.filaAcordo.add('rescisao-saldo-vencido', { rescisaoId: ref.slice('rescisao:'.length), pagamentoId: pg.id });
      }
      return { received: true };
    }
    if (recebido && ref.startsWith('ativacao:')) {
      await this.filaAtivacao.add('ativar', {
        contratoId: ref.slice('ativacao:'.length),
        paymentDate: pg.paymentDate ?? pg.dueDate ?? '',
        ...recebidoNoGateway,
        // Entrada no cartão parcelado (14/12): quem efetiva lê o parcelamento
        // inteiro — o valor deste aviso é só uma parcela.
        ...(pg.installment ? { parcelamentoId: pg.installment } : {}),
      });
      return { received: true };
    }
    // Entrada do contrato venceu sem pagamento (auditoria 15/09, P0-3): antes
    // caía no else final e virava job de fatura com id inválido, que morria em
    // retry — o contrato ficava mudo em AGUARDANDO_PAGAMENTO_INICIAL. Agora a
    // carteira é alertada para reemitir ou cancelar (a expiração automática do
    // estado é decisão de domínio pendente — Bloco B da auditoria).
    // No cartão parcelado só a 1ª parcela conta: as seguintes vencem nos meses
    // depois e não são "entrada vencida".
    if (dto.event === 'PAYMENT_OVERDUE' && ref.startsWith('ativacao:') && (pg.installmentNumber ?? 1) > 1) {
      return { received: true };
    }
    if (dto.event === 'PAYMENT_OVERDUE' && ref.startsWith('ativacao:')) {
      await this.filaAtivacao.add('entrada-vencida', { contratoId: ref.slice('ativacao:'.length) });
      return { received: true };
    }

    const evento = {
      faturaId: ref,
      paymentDate: pg.paymentDate ?? pg.dueDate ?? '',
      dueDate: pg.dueDate ?? '',
      valor: Math.round((pg.value ?? 0) * 100), // Asaas envia reais → centavos
    };
    if (recebido) {
      await this.filaRecebido.add('conciliar', evento);
    } else if (dto.event === 'PAYMENT_OVERDUE') {
      await this.filaVencido.add('vencido', evento);
    }

    return { received: true };
  }
}
