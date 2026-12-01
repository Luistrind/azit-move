import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { Toaster } from '../Toast';
import { AMBIENTE } from '../../lib/ambiente';

// Shell da aplicação — Doc 3 §7.1. Sidebar + Topbar + área de scroll.
// O título da topbar é derivado da rota atual (mapa simples por enquanto).
const TITULOS: Record<string, { title: string; subtitle: string }> = {
  '/': { title: 'Início', subtitle: 'Sua fila de trabalho' },
  '/atendimento': { title: 'Novo atendimento', subtitle: 'Simulação na frente do cliente' },
  '/catalogo': { title: 'Catálogo de produtos', subtitle: 'Produto, variantes e versões de parâmetros' },
  '/protecao': { title: 'Proteção veicular', subtitle: 'Simulação da contribuição — valores em homologação' },
  '/contas-a-pagar': { title: 'Contas a pagar', subtitle: 'Financeiro administrativo — do pedido ao extrato' },
  '/fornecedores-financeiro': { title: 'Fornecedores', subtitle: 'Cadastro mestre com dados bancários versionados' },
  '/financeiro-configuracao': { title: 'Configuração do financeiro', subtitle: 'Entidades, contas, naturezas e centros de custo' },
  '/carteira': { title: 'Carteira', subtitle: 'Cobranças por período, produtos e o que vem aí' },
  '/carteira/clientes': { title: 'Clientes da carteira', subtitle: 'Posição consolidada por titular e valor sob gestão' },
  '/analises': { title: 'Análises de cadastro', subtitle: 'Fila de análises em andamento' },
  '/pessoas': { title: 'Pessoas', subtitle: 'Investidores, fornecedores e parceiros' },
  '/estruturas': { title: 'Estruturas jurídicas', subtitle: 'Capital por rodada de captação' },
  '/configuracoes/usuarios': { title: 'Usuários e permissões', subtitle: 'Acesso por papel e por área' },
  '/regua': { title: 'Régua de Cobrança', subtitle: 'Gestão de inadimplência' },
  '/protestos': { title: 'Protestos', subtitle: 'Notificação extrajudicial e protesto na CENPROT' },
  '/acordos': { title: 'Renegociações', subtitle: 'Acompanhamento de acordos e novações' },
  '/conversas': { title: 'Conversas do WhatsApp', subtitle: 'Atendimento de clientes e leads pelo WhatsApp da Azit' },
  '/aprovacoes': { title: 'Central de Aprovações', subtitle: 'Solicitações pendentes de alçada' },
  '/configuracoes/alcadas': { title: 'Alçadas', subtitle: 'Matriz de aprovação por papel' },
  '/configuracoes/simulador': { title: 'Simulador', subtitle: 'Parâmetros versionados e ofertas fixas' },
  '/centros-custo': { title: 'Custo por ativo', subtitle: 'Quanto gastamos × quanto recebemos, por veículo' },
  // Auditoria 15/09 (Bloco D): 5 telas ficavam com topbar genérico "Azit Move".
  '/simulacoes': { title: 'Simulações', subtitle: 'Atendimentos simulados e retomada' },
  '/propostas': { title: 'Propostas', subtitle: 'Funil comercial — da proposta à formalização' },
  '/lista-espera': { title: 'Lista de espera', subtitle: 'Aprovados por modelo de referência, aguardando veículo no estoque' },
  '/titulares': { title: 'Titulares', subtitle: 'Cadastro único de clientes' },
  '/ativos': { title: 'Frota e estoque', subtitle: 'Com quem está cada veículo, pendências e retornos gerados' },
  '/frota/ocorrencias': { title: 'Multas e pendências', subtitle: 'Ocorrências da placa e repasse ao cliente' },
  '/migracao-legado': { title: 'Migração do legado', subtitle: 'Clientes que já existem no Asaas — conciliação caso a caso' },
  '/produtos': { title: 'Itens avulsos de contrato', subtitle: 'Itens contratáveis avulsos (legado §9)' },
  '/configuracoes/assinatura': { title: 'Assinatura digital', subtitle: 'Signatários padrão e validade do contrato' },
  '/configuracoes/faturamento': { title: 'Faturamento', subtitle: 'Regras da Fatura Azit e Pix sob demanda' },
  '/configuracoes/integracoes': { title: 'Integrações', subtitle: 'Credenciais do Asaas, da ZapSign e da Meta — sem redeploy' },
  '/configuracoes/whatsapp': { title: 'WhatsApp', subtitle: 'Envios automáticos, números autorizados e modelos de mensagem' },
};

export function Shell() {
  const { pathname } = useLocation();
  const [menuAberto, setMenuAberto] = useState(false);
  const meta = pathname.startsWith('/contratos/')
    ? { title: 'Detalhe do contrato', subtitle: 'Cronograma e posição' }
    : pathname.startsWith('/ativos/')
      ? { title: 'Ficha do veículo', subtitle: 'Com quem está, pendências, custos e retornos gerados' }
    : pathname.startsWith('/titulares/')
      ? { title: 'Ficha do titular', subtitle: 'Hub de operações da conta' }
      : pathname.startsWith('/propostas/')
        ? { title: 'Proposta', subtitle: 'Detalhe e formalização' }
        : pathname.startsWith('/analises/')
          ? { title: 'Análise de cadastro', subtitle: 'Dossiê e decisão' }
          : pathname.startsWith('/aprovacoes/')
            ? { title: 'Aprovação', subtitle: 'Dossiê do que está sendo aprovado e decisão' }
          : pathname.startsWith('/migracao-legado/')
            ? { title: 'Caso do legado', subtitle: 'Termos do contrato, leitura das cobranças e conciliação' }
            : TITULOS[pathname] ?? { title: 'Azit Move', subtitle: '' };

  // Fecha a gaveta ao navegar (mobile).
  useEffect(() => { setMenuAberto(false); }, [pathname]);
  useEffect(() => {
    document.title = `${AMBIENTE === 'homologacao' ? '[HOMOLOG] ' : ''}${meta.title} · Azit Move`;
  }, [meta.title]);

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* Sidebar fixa no desktop */}
      <div className="hidden lg:flex">
        <Sidebar />
      </div>

      {/* Gaveta no mobile */}
      {menuAberto && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="absolute inset-0"
            style={{ background: 'rgba(0,16,41,.5)' }}
            onClick={() => setMenuAberto(false)}
          />
          <div className="relative z-10 h-full" onClick={() => setMenuAberto(false)}>
            <Sidebar />
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Homologação (17/09): faixa fixa para ninguém confundir com a produção. */}
        {AMBIENTE === 'homologacao' && (
          <div className="flex-none px-[14px] py-[5px] text-center text-[11.5px] font-bold uppercase tracking-[0.08em]" style={{ background: 'var(--danger-fg)', color: '#fff' }}>
            Ambiente de homologação — dados de teste, nada aqui é real
          </div>
        )}
        <Topbar title={meta.title} subtitle={meta.subtitle} onMenu={() => setMenuAberto(true)} />
        <main
          className="flex-1 overflow-auto p-[14px] pb-[32px] lg:px-[26px] lg:pb-[40px] lg:pt-[24px]"
          style={{ background: 'var(--bg)' }}
        >
          <Outlet />
        </main>
      </div>
      <Toaster />
    </div>
  );
}
