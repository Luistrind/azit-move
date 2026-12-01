import { Module } from '@nestjs/common';
import { AssinaturaModule } from '../assinatura/assinatura.module';
import { DossieModule } from '../dossie/dossie.module';
import { ProtestoController } from './protesto.controller';
import { ProtestoService } from './protesto.service';

// Notificação extrajudicial e protesto na CENPROT (doc 02 §35). Reaproveita o
// dossiê (§30: contrato assinado, histórico, render de PDF) e a ZapSign (§21).
@Module({
  imports: [AssinaturaModule, DossieModule],
  controllers: [ProtestoController],
  providers: [ProtestoService],
})
export class ProtestoModule {}
