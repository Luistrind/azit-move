import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatCurrency, ROTULO_SITUACAO_ESPERA } from '@azit/utils';
import { originacaoService, PropostaEspera } from '../services/originacao.service';
import { StatusBadge } from '../components/StatusBadge';
import { Tabela, type Coluna } from '../components/Tabela';
import { Chips } from '../components/Chips';
import { Botao } from '../components/Botao';
import { EscolherVeiculoModal } from '../components/ConfirmacaoVeiculo';
import { Metrica } from '../components/Metrica';
import { toast } from '../components/Toast';
import { usePodeRole, ROLE_OPERACAO, mensagemErro } from '../lib/permissoes';
import { dataBR } from '../lib/datas';
import type { StatusColor } from '../config/statusColors';
import { LinkArea } from '../components/LinkArea';
import { AlertaPreparacao } from '../components/AlertaPreparacao';
import { AreaSistema } from '@azit/types';

// Lista de espera (doc 02 §31.3–29.4, decisão Luís 03/11): propostas APROVADAS
// por modelo de REFERÊNCIA (FIPE) enquanto não havia carro no estoque. Ordem:
// mais antiga primeiro (sugestão — o operador escolhe). Daqui o operador
// escolhe o carro do estoque; como ele é diferente da base (a referência), o
// pedido vai para a Central de Aprovações (fluxo único, doc 02 §31.7) e, aprovado,
// a proposta segue para o contrato como qualquer outra.

const SITUACAO_COLORS: Record<string, StatusColor> = {
  'Na fila': { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  [ROTULO_SITUACAO_ESPERA.em_conferencia]: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  'Pronta para contrato': { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  'Aprovação vencida': { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
};
const SITUACOES = ['na_fila', 'em_conferencia', 'pronta', 'expirada'] as const;
const ROTULO: Record<string, string> = ROTULO_SITUACAO_ESPERA;
const FREQ: Record<string, string> = { semanal: 'semanal', quinzenal: 'quinzenal', mensal: 'mensal' };

export function ListaEsperaPage() {
  const qc = useQueryClient();
  const pode = usePodeRole();
  const podeOperar = pode(ROLE_OPERACAO);
  const [filtro, setFiltro] = useState('');
  const [busca, setBusca] = useState('');
  const [alvo, setAlvo] = useState<PropostaEspera | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const fila = useQuery({ queryKey: ['lista-espera'], queryFn: () => originacaoService.listaEspera() });

  const itens = fila.data ?? [];
  const termo = busca.trim().toLowerCase();
  const porBusca = itens.filter((p) => !termo || p.titular.nome.toLowerCase().includes(termo) || (p.referencia?.rotulo ?? '').toLowerCase().includes(termo));
  const filtrados = porBusca.filter((p) => !filtro || p.situacao === filtro);


  async function escolher(ativoId: string, motivo: string, motivoTexto: string) {
    if (!alvo) return;
    setOcupado(true);
    try {
      await originacaoService.confirmarVeiculo(alvo.id, { ativoId, motivo, motivoTexto: motivoTexto || undefined });
      toast.sucesso('Carro reservado — o pedido foi para a Central de Aprovações.');
      setAlvo(null);
      await qc.invalidateQueries({ queryKey: ['lista-espera'] });
      await qc.invalidateQueries({ queryKey: ['ativos'] });
    } catch (e) {
      toast.erro(mensagemErro(e));
    } finally {
      setOcupado(false);
    }
  }

  async function devolver(p: PropostaEspera) {
    setOcupado(true);
    try {
      await originacaoService.cancelarPedidoVeiculo(p.id);
      toast.sucesso('Pedido cancelado — o carro voltou ao estoque e a proposta voltou à fila.');
      await qc.invalidateQueries({ queryKey: ['lista-espera'] });
      await qc.invalidateQueries({ queryKey: ['ativos'] });
    } catch (e) {
      toast.erro(mensagemErro(e));
    } finally {
      setOcupado(false);
    }
  }

  const totalFila = itens.filter((p) => p.situacao === 'na_fila' || p.situacao === 'expirada').length;
  const totalConferencia = itens.filter((p) => p.situacao === 'em_conferencia').length;
  const totalPronta = itens.filter((p) => p.situacao === 'pronta').length;

  const colunas: Coluna<PropostaEspera>[] = [
    {
      chave: 'cliente', titulo: 'Cliente', celular: 'titulo',
      render: (p) => (
        <div className="min-w-0">
          <div className="truncate font-bold" style={{ color: 'var(--text-primary)' }}>{p.titular.nome}</div>
          <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>CPF {p.titular.cpfCnpj}</div>
        </div>
      ),
    },
    {
      chave: 'modelo', titulo: 'Modelo desejado', celular: 'subtitulo',
      render: (p) => (
        <div className="min-w-0">
          <div className="truncate" style={{ color: 'var(--text-primary)' }}>{p.referencia ? `${p.referencia.marca} ${p.referencia.modelo} ${p.referencia.anoModelo}` : '—'}</div>
          <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{p.referencia ? `FIPE ${formatCurrency(p.referencia.valorFipe)} · ${p.referencia.fipeReferencia}` : ''}</div>
        </div>
      ),
    },
    {
      chave: 'condicao', titulo: 'Condição aprovada', celular: 'destaque', classe: 'tabular-nums',
      render: (p) => (
        <div>
          <div className="font-bold" style={{ color: 'var(--text-primary)' }}>{p.numeroParcelas}× {formatCurrency(p.valorParcela)}</div>
          <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>entrada {formatCurrency(p.valorEntrada)}{p.frequencia ? ` · ${FREQ[p.frequencia] ?? p.frequencia}` : ''}{p.foraParametro ? ' · fora do parâmetro' : ''}</div>
        </div>
      ),
    },
    {
      chave: 'aprovacao', titulo: 'Aprovada em', celular: 'campo',
      render: (p) => (
        <div>
          <div style={{ color: 'var(--text-primary)' }}>{p.aprovadaEm ? dataBR(p.aprovadaEm) : '—'}</div>
          <div className="text-[11px]" style={{ color: p.diasRestantes !== null && p.diasRestantes <= 7 ? 'var(--danger-fg)' : 'var(--text-muted)' }}>
            {p.diasRestantes === null ? '' : p.diasRestantes < 0 ? `vencida há ${-p.diasRestantes} dia(s)` : `vale mais ${p.diasRestantes} dia(s)`}
          </div>
        </div>
      ),
    },
    {
      chave: 'situacao', titulo: 'Situação', celular: 'campo',
      render: (p) => (
        <div className="flex flex-col gap-[3px]">
          <StatusBadge label={ROTULO[p.situacao] ?? p.situacaoRotulo} colors={SITUACAO_COLORS} />
          {(p.ativo || (p.situacao === 'em_conferencia' && p.ajuste)) && <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{p.ativo?.rotulo ?? p.ajuste?.ativoRotulo}</span>}
          <AlertaPreparacao alerta={p.preparacaoVeiculo} compacto />
          {p.ajuste && p.situacao !== 'na_fila' && (
            <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>parcela com o carro escolhido {formatCurrency(p.ajuste.valorParcela)}</span>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-[16px]">
      <div className="grid grid-cols-1 gap-[10px] sm:grid-cols-3">
        <Metrica label="Aguardando veículo" valor={String(totalFila)} detalhe="aprovados sem carro no estoque" />
        <Metrica label="Aguardando aprovação" valor={String(totalConferencia)} detalhe="carro reservado, a Central decide" />
        <Metrica label="Prontas para contrato" valor={String(totalPronta)} detalhe="carro confirmado — seguir no atendimento" />
      </div>

      <div className="flex flex-wrap items-center gap-[8px]">
        <input
          type="search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar cliente ou modelo"
          aria-label="Buscar cliente ou modelo"
          className="min-h-[30px] min-w-[180px] flex-1 rounded-full border px-[12px] text-[12.5px] sm:max-w-[240px]"
          style={{ background: 'var(--surface)', color: 'var(--text-primary)', borderColor: 'var(--border)' }}
        />
        <Chips
          itens={SITUACOES.map((s) => ({ chave: s, rotulo: ROTULO[s], contagem: porBusca.filter((p) => p.situacao === s).length }))}
          valor={filtro || null}
          onChange={(k) => setFiltro(k ?? '')}
          todos="Todas"
        />
      </div>

      <Tabela
        colunas={colunas}
        linhas={filtrados}
        chave={(p) => p.id}
        carregando={fila.isLoading}
        vazio={fila.isError ? mensagemErro(fila.error) : 'Ninguém na lista de espera. Propostas aprovadas por modelo de referência aparecem aqui.'}
        acoes={(p) => (
          <div className="flex flex-wrap gap-[6px]">
            <Link to={`/propostas/${p.id}`} className="flex h-[30px] items-center px-[8px] text-[12px] font-semibold hover:underline" style={{ color: 'var(--accent)' }}>Proposta</Link>
            {p.analiseId && (
              <LinkArea area={AreaSistema.ANALISE_CADASTRO} to={`/analises/${p.analiseId}`} className="flex h-[30px] items-center px-[8px] text-[12px] font-semibold hover:underline" style={{ color: 'var(--accent)' }}>Dossiê</LinkArea>
            )}
            {podeOperar && (p.situacao === 'na_fila' || p.situacao === 'expirada') && (
              <Botao variante="primaria" tamanho="sm" onClick={() => setAlvo(p)} disabled={ocupado}>Escolher carro</Botao>
            )}
            {podeOperar && p.situacao === 'em_conferencia' && (
              <Botao variante="secundaria" tamanho="sm" onClick={() => void devolver(p)} disabled={ocupado}>Cancelar pedido</Botao>
            )}
          </div>
        )}
      />

      {/* Escolher o carro (doc 02 §31.7): reserva, recalcula (mesma entrada em
          reais) e pede a aprovação na Central — mesmo modal da proposta. */}
      <EscolherVeiculoModal
        aberto={alvo !== null}
        titulo={alvo ? `Escolher carro — ${alvo.titular.nome}` : ''}
        contexto={alvo ? (
          <>
            Aprovado para <b>{alvo.referencia ? `${alvo.referencia.marca} ${alvo.referencia.modelo} ${alvo.referencia.anoModelo}` : 'modelo de referência'}</b>
            {alvo.referencia ? ` (FIPE ${formatCurrency(alvo.referencia.valorFipe)})` : ''} · {alvo.numeroParcelas}× {formatCurrency(alvo.valorParcela)} com entrada {formatCurrency(alvo.valorEntrada)}.
            {alvo.situacao === 'expirada' && <span className="block" style={{ color: 'var(--danger-fg)' }}>Aprovação vencida: ao escolher, o sistema refaz a consulta de cadastro (Camada 1) antes de reservar.</span>}
          </>
        ) : null}
        modeloSugerido={alvo?.referencia?.modelo ?? null}
        motivoInicial="carro_chegou"
        ocupado={ocupado}
        onFechar={() => setAlvo(null)}
        onEscolher={(ativoId, motivo, motivoTexto) => void escolher(ativoId, motivo, motivoTexto)}
      />
    </div>
  );
}
