import { Module } from '@nestjs/common';
import { CatalogoModule } from '../catalogo/catalogo.module';
import { BullModule } from '@nestjs/bullmq';
import { QUEUE_NAMES } from '../queues/queues.module';
import { ContratoModule } from '../contrato/contrato.module';
import { FaturamentoModule } from '../faturamento/faturamento.module';
import { AssinaturaModule } from '../assinatura/assinatura.module';
import { FipeModule } from '../fipe/fipe.module';
import { OperacoesController } from './operacoes.controller';
import { RenegociacaoService } from './renegociacao.service';
import { NovacaoService } from './novacao.service';
import { NovacaoDecomposicaoService } from './novacao-decomposicao.service';
import { QuitacaoService } from './quitacao.service';
import { SinistroService } from './sinistro.service';
import { ReajusteService } from './reajuste.service';
import { RescisaoService } from './rescisao.service';
import { CustoRecuperacaoService } from './custo-recuperacao.service';
import { EfetivarAcordoProcessor } from './efetivar-acordo.processor';

// Bloco 6 — operações sobre contratos: renegociação (novação), quitação
// antecipada, sinistro. AsaasService e AlcadaService vêm de módulos globais.
@Module({
  imports: [CatalogoModule,
    ContratoModule,
    // Fatura Azit F2: saldo do motor por parcela, baixa por operação e cancelamento dos Pix ativos.
    FaturamentoModule,
    AssinaturaModule,
    FipeModule,
    BullModule.registerQueue(
      { name: QUEUE_NAMES.EFETIVAR_ACORDO },
      { name: QUEUE_NAMES.NOTIFICAR_CLIENTE },
    ),
  ],
  controllers: [OperacoesController],
  providers: [
    RenegociacaoService,
    NovacaoService,
    NovacaoDecomposicaoService,
    QuitacaoService,
    SinistroService,
    ReajusteService,
    RescisaoService,
    CustoRecuperacaoService,
    EfetivarAcordoProcessor,
  ],
  exports: [RenegociacaoService, QuitacaoService],
})
export class OperacoesModule {}
