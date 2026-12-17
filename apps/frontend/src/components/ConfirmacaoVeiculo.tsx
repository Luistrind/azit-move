import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatCurrency, MOTIVOS_TROCA_VEICULO } from '@azit/utils';
import { AreaSistema } from '@azit/types';
import { ativoService } from '../services/ativo.service';
import { originacaoService, type PropostaDetalhe } from '../services/originacao.service';
import { Modal } from './Modal';
import { Botao } from './Botao';
import { AlertaPreparacao } from './AlertaPreparacao';
import { LinkArea } from './LinkArea';
import { Chips } from './Chips';
import { toast } from './Toast';
import { mensagemErro } from '../lib/permissoes';

// Confirmação do veículo antes do contrato — fluxo único (doc 02 §31.7, decisão
// Luís 16/12). A análise aprova a pessoa sobre uma base (carro do estoque ou
// modelo de referência); depois, todo veículo é confirmado. Mesmo carro e mesmo
// preço confirma direto; outro carro vai para a Central de Aprovações.

const inputStyle = { background: 'var(--surface-input)', color: 'var(--text-primary)', borderColor: 'var(--border)' };

// Modal genérico: escolher um carro do estoque (Disponível ou Em preparação) e
// o motivo da troca. Quem chama decide o texto do contexto e o que fazer.
export function EscolherVeiculoModal(props: {
  aberto: boolean;
  titulo: string;
  contexto: ReactNode;
  modeloSugerido?: string | null;
  excluirAtivoId?: string | null;
  motivoInicial?: string;
  ocupado: boolean;
  onFechar: () => void;
  onEscolher: (ativoId: string, motivo: string, motivoTexto: string) => void;
}) {
  const [busca, setBusca] = useState('');
  const [motivo, setMotivo] = useState(props.motivoInicial ?? '');
  const [motivoTexto, setMotivoTexto] = useState('');
  const ativos = useQuery({
    queryKey: ['ativos-ofereciveis-confirmacao'],
    queryFn: () => ativoService.listar({ oferecivel: 'true', tipo: 'veiculo' }),
    enabled: props.aberto,
  });
  const lista = useMemo(() => {
    const base = (ativos.data?.data ?? []).filter((a) => (a.status === 'disponivel' || a.status === 'em_preparacao') && a.id !== props.excluirAtivoId);
    const t = busca.trim().toLowerCase();
    const filtrada = t ? base.filter((a) => `${a.descricao} ${a.placa ?? ''} ${a.marca ?? ''} ${a.modelo ?? ''}`.toLowerCase().includes(t)) : base;
    const sug = props.modeloSugerido?.split(' ')[0]?.toLowerCase();
    const casa = (a: { descricao: string; marca: string | null; modelo: string | null }) => (sug ? `${a.descricao} ${a.marca ?? ''} ${a.modelo ?? ''}`.toLowerCase().includes(sug) : false);
    return [...filtrada].sort((a, b) => Number(casa(b)) - Number(casa(a)));
  }, [ativos.data, busca, props.excluirAtivoId, props.modeloSugerido]);
  const motivoOk = !!motivo && (motivo !== 'outro' || !!motivoTexto.trim());

  function fechar() {
    if (props.ocupado) return;
    setBusca('');
    setMotivoTexto('');
    setMotivo(props.motivoInicial ?? '');
    props.onFechar();
  }

  return (
    <Modal open={props.aberto} onClose={fechar} title={props.titulo} largura={620}>
      <div className="flex flex-col gap-[12px]">
        <div className="rounded-[10px] p-[10px] text-[12.5px]" style={{ background: 'var(--surface-muted)', border: '1px solid var(--border)', color: 'var(--text-body)' }}>
          {props.contexto}
          <span className="block" style={{ color: 'var(--text-muted)' }}>
            O carro escolhido fica reservado, a parcela é recalculada com o valor dele (mesma entrada em reais, mesmo prazo) e o pedido vai para a Central de Aprovações. A análise do cadastro não é refeita.
          </span>
        </div>
        <div className="flex flex-col gap-[6px]">
          <span className="text-[11px] font-semibold" style={{ color: 'var(--text-label)' }}>Motivo da troca</span>
          <Chips
            itens={MOTIVOS_TROCA_VEICULO.map((m) => ({ chave: m.chave, rotulo: m.rotulo }))}
            valor={motivo || null}
            onChange={(k) => setMotivo(k ?? '')}
            todos={null}
          />
          {motivo === 'outro' && (
            <input
              value={motivoTexto}
              onChange={(e) => setMotivoTexto(e.target.value)}
              maxLength={300}
              placeholder="Descreva o motivo"
              className="min-h-[34px] rounded-[10px] border px-[12px] text-[13px]"
              style={inputStyle}
            />
          )}
        </div>
        <input
          type="search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar no estoque — modelo, placa"
          className="min-h-[34px] rounded-[10px] border px-[12px] text-[13px]"
          style={inputStyle}
        />
        <div className="flex max-h-[340px] flex-col gap-[8px] overflow-y-auto">
          {ativos.isLoading ? (
            <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>Carregando o estoque…</div>
          ) : lista.length === 0 ? (
            <div className="rounded-[10px] p-[12px] text-[13px]" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
              Nenhum veículo disponível ou em preparação{busca ? ' com esse termo' : ' no estoque'}.
            </div>
          ) : (
            lista.map((a) => {
              const motivoDesab = !a.valorVenda ? 'Sem valor de venda cadastrado — preencha na frota antes' : !motivoOk ? 'Escolha o motivo da troca primeiro' : 'Reservar este carro e pedir a aprovação';
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => props.onEscolher(a.id, motivo, motivoTexto.trim())}
                  disabled={props.ocupado || !a.valorVenda || !motivoOk}
                  title={motivoDesab}
                  className="flex items-center justify-between gap-[10px] rounded-[12px] p-[12px] text-left disabled:opacity-50"
                  style={{ background: 'var(--surface)', border: '1.5px solid var(--border)' }}
                >
                  <div className="min-w-0">
                    <div className="truncate text-[14px] font-bold" style={{ color: 'var(--text-primary)' }}>{a.descricao}</div>
                    <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                      {a.placa ?? 'Sem placa'}{a.anoModelo ? ` · ${a.anoModelo}` : ''}{a.quilometragemEntrada != null ? ` · ${a.quilometragemEntrada.toLocaleString('pt-BR')} km` : ''}
                    </div>
                    <AlertaPreparacao alerta={a.preparacao} compacto />
                  </div>
                  <div className="whitespace-nowrap text-right text-[14px] font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                    {a.valorVenda ? formatCurrency(a.valorVenda) : 'sem valor'}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
}

// Bloco da proposta: mostra a situação do veículo e as ações que cabem nela
// (regra "não mostrar o que não pode": sem permissão ou sem estado, some).
export function BlocoConfirmacaoVeiculo({ p, podeOperar, onMudou }: { p: PropostaDetalhe; podeOperar: boolean; onMudou: () => Promise<unknown> }) {
  const [ocupado, setOcupado] = useState(false);
  const [escolher, setEscolher] = useState(false);
  const [incluirBase, setIncluirBase] = useState(false);
  const aberta = ['aprovada', 'em_formalizacao'].includes(p.status) && !p.contratoGeradoId;
  if (!aberta || !p.situacaoVeiculo) return null;
  const aj = p.ajusteVeiculo;
  const porReferencia = !!p.referencia && !p.ativo;

  async function acao(fn: () => Promise<unknown>, ok: string) {
    setOcupado(true);
    try {
      await fn();
      toast.sucesso(ok);
      setEscolher(false);
      setIncluirBase(false);
      await onMudou();
    } catch (e) {
      // Mesmo carro com preço diferente do aprovado: também vai à Central.
      if ((e as { response?: { data?: { erro?: string } } })?.response?.data?.erro === 'motivo_obrigatorio' && !escolher) {
        toast.erro('O preço deste carro mudou desde a aprovação — escolha o motivo e o pedido vai para a Central.');
        setIncluirBase(true);
        setEscolher(true);
        return;
      }
      toast.erro(mensagemErro(e));
    } finally {
      setOcupado(false);
    }
  }

  const tom =
    p.situacaoVeiculo === 'confirmado' && p.veiculoReservado
      ? { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' }
      : p.situacaoVeiculo === 'aguardando_aprovacao'
        ? { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' }
        : { bg: 'var(--info-bg)', fg: 'var(--info-fg)' };

  return (
    <div className="flex flex-col gap-[8px] rounded-[12px] p-[12px] text-[12.5px]" style={{ background: tom.bg, border: `1px solid ${tom.fg}`, color: 'var(--text-primary)' }}>
      <div>
        <b>{p.situacaoVeiculoRotulo}</b>
        {p.situacaoVeiculo === 'aguardando_confirmacao' && (
          <span className="block" style={{ color: 'var(--text-body)' }}>
            {porReferencia
              ? <>Aprovada pelo modelo <b>{p.veiculo}</b>. Escolha o carro do estoque que o cliente vai levar — o pedido vai para a Central de Aprovações.</>
              : <>Aprovada com <b>{p.veiculo}</b>. Confirme este carro (ele fica reservado para a proposta) ou escolha outro, que passa pela Central.</>}
          </span>
        )}
        {p.situacaoVeiculo === 'aguardando_aprovacao' && aj && (
          <span className="block tabular-nums" style={{ color: 'var(--text-body)' }}>
            {aj.baseRotulo ?? p.veiculo} → <b>{aj.ativoRotulo}</b> (reservado) · parcela {aj.numeroParcelas}× {formatCurrency(aj.valorParcela)}, aprovada {aj.numeroParcelasAprovado ?? p.numeroParcelas}× {formatCurrency(aj.parcelaAprovada)}
            {aj.foraParametro ? ` · fora do parâmetro: ${aj.foraParametroMotivo}` : ''}
            {p.pedidoVeiculo?.motivo ? ` · motivo: ${p.pedidoVeiculo.motivo}` : ''}
          </span>
        )}
        {p.situacaoVeiculo === 'confirmado' && (
          <span className="block" style={{ color: 'var(--text-body)' }}>
            {p.veiculoReservado
              ? <><b>{p.ativo?.rotulo ?? p.veiculo}</b> reservado para esta proposta — siga para o contrato.</>
              : <><b>{p.ativo?.rotulo ?? p.veiculo}</b> não está mais reservado para esta proposta. Confirme de novo ou escolha outro carro.</>}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-[8px]">
        {p.situacaoVeiculo === 'aguardando_aprovacao' && p.pedidoVeiculo && (
          <LinkArea area={AreaSistema.APROVACOES} to={`/aprovacoes/${p.pedidoVeiculo.aprovacaoId}`} className="text-[12px] font-semibold underline" style={{ color: 'var(--accent)' }}>
            Abrir o pedido na Central
          </LinkArea>
        )}
        {podeOperar && p.situacaoVeiculo === 'aguardando_aprovacao' && (
          <Botao variante="secundaria" tamanho="sm" disabled={ocupado} onClick={() => void acao(() => originacaoService.cancelarPedidoVeiculo(p.id), 'Pedido cancelado — o carro escolhido voltou ao estoque.')}>
            Cancelar pedido
          </Botao>
        )}
        {podeOperar && p.ativo && (p.situacaoVeiculo === 'aguardando_confirmacao' || (p.situacaoVeiculo === 'confirmado' && !p.veiculoReservado)) && (
          <Botao variante="primaria" tamanho="sm" disabled={ocupado} onClick={() => void acao(() => originacaoService.confirmarVeiculo(p.id, { ativoId: p.ativo!.id }), 'Veículo confirmado e reservado para a proposta.')}>
            Confirmar {p.ativo.rotulo}
          </Botao>
        )}
        {podeOperar && p.situacaoVeiculo !== 'aguardando_aprovacao' && (
          <Botao variante={porReferencia ? 'primaria' : 'secundaria'} tamanho="sm" disabled={ocupado} onClick={() => setEscolher(true)}>
            {porReferencia ? 'Escolher carro' : p.situacaoVeiculo === 'confirmado' ? 'Trocar veículo' : 'Escolher outro carro'}
          </Botao>
        )}
      </div>
      <EscolherVeiculoModal
        aberto={escolher}
        titulo={`${porReferencia ? 'Escolher carro' : 'Trocar veículo'} — ${p.titular.nome}`}
        contexto={<>Aprovada com <b>{p.veiculo}</b> · {p.numeroParcelas}× {formatCurrency(p.valorParcela)} com entrada {formatCurrency(p.valorEntrada)}.</>}
        modeloSugerido={p.referencia?.modelo ?? null}
        excluirAtivoId={incluirBase ? null : (p.ativo?.id ?? null)}
        motivoInicial={porReferencia ? 'carro_chegou' : undefined}
        ocupado={ocupado}
        onFechar={() => { setEscolher(false); setIncluirBase(false); }}
        onEscolher={(ativoId, motivo, motivoTexto) =>
          void acao(
            () => originacaoService.confirmarVeiculo(p.id, { ativoId, motivo, motivoTexto: motivoTexto || undefined }),
            'Carro reservado — o pedido foi para a Central de Aprovações.',
          )}
      />
    </div>
  );
}
