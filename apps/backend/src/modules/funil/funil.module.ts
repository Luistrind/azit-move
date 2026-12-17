import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ContratoModule } from '../contrato/contrato.module';
import { TitularModule } from '../titular/titular.module';
import { ContaModule } from '../conta/conta.module';
import { CatalogoModule } from '../catalogo/catalogo.module';
import { AprovacaoModule } from '../aprovacao/aprovacao.module';
import { AnaliseModule } from '../analise/analise.module';
import { BureauModule } from '../bureau/bureau.module';
import { NotificacaoModule } from '../notificacao/notificacao.module';
import { QUEUE_NAMES } from '../queues/queues.module';
import { FunilController } from './funil.controller';
import { LeadService } from './lead.service';
import { SimulacaoService } from './simulacao.service';
import { PropostaService } from './proposta.service';
import { FormalizacaoService } from './formalizacao.service';
import { EntradaPagaForaService } from './entrada-paga-fora.service';
import { ConfirmacaoVeiculoService } from './confirmacao-veiculo.service';
import { AtivacaoProcessor } from './ativacao.processor';
import { AssinaturaModule } from '../assinatura/assinatura.module';
import { FipeModule } from '../fipe/fipe.module';
import { PropostaStatusModule } from './proposta-status.module';

// Bloco 7 — Originação nativa em tela (funil que antecede e gera o ContratoCredito).
// Reusa o ContratoService do núcleo na formalização e Titular/Conta na promoção.
@Module({
  imports: [
    ContratoModule,
    TitularModule,
    ContaModule,
    CatalogoModule,
    AprovacaoModule,
    AnaliseModule,
    BureauModule,
    NotificacaoModule,
    AssinaturaModule,
    FipeModule,
    PropostaStatusModule,
    BullModule.registerQueue({ name: QUEUE_NAMES.ATIVAR_CONTRATO }),
  ],
  controllers: [FunilController],
  providers: [LeadService, SimulacaoService, PropostaService, FormalizacaoService, EntradaPagaForaService, ConfirmacaoVeiculoService, AtivacaoProcessor],
})
export class FunilModule {}
