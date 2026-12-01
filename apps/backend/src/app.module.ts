import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { QueuesModule } from './modules/queues/queues.module';
import { HealthModule } from './modules/health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { TitularModule } from './modules/titular/titular.module';
import { ContaModule } from './modules/conta/conta.module';
import { AtivoModule } from './modules/ativo/ativo.module';
import { OrigemCapitalModule } from './modules/origem-capital/origem-capital.module';
import { ContratoModule } from './modules/contrato/contrato.module';
import { AsaasModule } from './modules/asaas/asaas.module';
import { IntegracoesModule } from './modules/integracoes/integracoes.module';
import { CobrancaModule } from './modules/cobranca/cobranca.module';
import { FaturaPublicaModule } from './modules/fatura-publica/fatura-publica.module';
import { FaturamentoModule } from './modules/faturamento/faturamento.module';
import { ReguaModule } from './modules/regua/regua.module';
import { AlcadaModule } from './modules/alcada/alcada.module';
import { AprovacaoModule } from './modules/aprovacao/aprovacao.module';
import { SimuladorModule } from './modules/simulador/simulador.module';
import { CentroCustoModule } from './modules/centro-custo/centro-custo.module';
import { CreditoModule } from './modules/credito/credito.module';
import { OperacoesModule } from './modules/operacoes/operacoes.module';
import { OriginacaoModule } from './modules/originacao/originacao.module';
import { FunilModule } from './modules/funil/funil.module';
import { AnaliseModule } from './modules/analise/analise.module';
import { McpModule } from './modules/mcp/mcp.module';
import { CapitalModule } from './modules/capital/capital.module';
import { UsuariosModule } from './modules/usuarios/usuarios.module';
import { InicioModule } from './modules/inicio/inicio.module';
import { CatalogoModule } from './modules/catalogo/catalogo.module';
import { ContasPagarModule } from './modules/contas-pagar/contas-pagar.module';
import { ProdutoModule } from './modules/produto/produto.module';
import { InvestimentoModule } from './modules/investimento/investimento.module';
import { AssinaturaModule } from './modules/assinatura/assinatura.module';
import { DossieModule } from './modules/dossie/dossie.module';
import { ProtestoModule } from './modules/protesto/protesto.module';
import { FrotaModule } from './modules/frota/frota.module';
import { MigracaoLegadoModule } from './modules/migracao-legado/migracao-legado.module';
import { PermissoesModule } from './modules/permissoes/permissoes.module';
import { WhatsappModule } from './modules/whatsapp/whatsapp.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { AreaGuard } from './common/guards/area.guard';
import { RolesGuard } from './common/guards/roles.guard';

// Módulo raiz. Guards globais, NESTA ordem (Doc 6 §7): JwtAuthGuard autentica todas
// as rotas (exceto @Public); AreaGuard autoriza pela área de trabalho declarada em
// @Area/@AreaLivre (v1.1, §7.5); RolesGuard autoriza por papel quando a rota usa @Roles.
@Module({
  imports: [
    ConfigModule,
    ScheduleModule.forRoot(),
    DatabaseModule,
    PermissoesModule,
    QueuesModule,
    HealthModule,
    AuthModule,
    TitularModule,
    ContaModule,
    AtivoModule,
    OrigemCapitalModule,
    ContratoModule,
    IntegracoesModule,
    AsaasModule,
    CobrancaModule,
    FaturaPublicaModule,
    FaturamentoModule,
    FrotaModule,
    MigracaoLegadoModule,
    ReguaModule,
    AlcadaModule,
    AprovacaoModule,
    SimuladorModule,
    CentroCustoModule,
    CreditoModule,
    OperacoesModule,
    OriginacaoModule,
    FunilModule,
    AnaliseModule,
    McpModule,
    CapitalModule,
    UsuariosModule,
    InicioModule,
    CatalogoModule,
    ContasPagarModule,
    ProdutoModule,
    InvestimentoModule,
    AssinaturaModule,
    DossieModule,
    ProtestoModule,
    WhatsappModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: AreaGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
