import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { protestoService, type LinhaParaProtestar } from '../services/protesto.service';
import { Abas } from '../components/Abas';
import { Bloco } from '../components/Bloco';
import { Botao } from '../components/Botao';
import { Tabela } from '../components/Tabela';
import { toast } from '../components/Toast';
import { CartaoProtesto, ModalGerarNotificacao, ModalNotificacao, ROLE_PROTESTO } from '../components/ProtestoContrato';
import { mensagemErro, usePodeRole } from '../lib/permissoes';
import { dataBR } from '../lib/datas';

// Protestos (doc 02 §35.7): quem pode ser protestado hoje, o que está em
// andamento e o que já foi protestado/encerrado. O envio à CENPROT é manual —
// a tela entrega o anexo e os três campos prontos.
const ETAPA: Record<LinhaParaProtestar['etapa'], string> = {
  falta_notificacao: 'Falta a notificação extrajudicial',
  notificacao_em_assinatura: 'Notificação aguardando assinatura da Azit',
  pronto: 'Pronto para preparar o protesto',
  em_andamento: 'Protesto em andamento',
};

export function ProtestosPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const pode = usePodeRole()(ROLE_PROTESTO);
  const [aba, setAba] = useState('para');
  const [registrar, setRegistrar] = useState<LinhaParaProtestar | null>(null);
  const [gerar, setGerar] = useState<LinhaParaProtestar | null>(null);
  const [preparando, setPreparando] = useState<string | null>(null);
  const para = useQuery({ queryKey: ['protestos', 'para-protestar'], queryFn: () => protestoService.paraProtestar() });
  const todos = useQuery({ queryKey: ['protestos', 'lista'], queryFn: () => protestoService.listar() });

  async function atualizar() {
    await queryClient.invalidateQueries({ queryKey: ['protestos'] });
  }
  async function preparar(l: LinhaParaProtestar) {
    if (!l.notificacao) return;
    setPreparando(l.contratoId);
    try {
      await protestoService.preparar(l.contratoId, l.notificacao.id);
      toast.sucesso(`Contrato ${l.numero}: demonstrativo enviado para assinatura na ZapSign.`);
      await atualizar();
      setAba('andamento');
    } catch (e) {
      toast.erro(mensagemErro(e));
    } finally {
      setPreparando(null);
    }
  }

  const lista = para.data?.lista ?? [];
  const andamento = (todos.data ?? []).filter((p) => !p.encerrado && p.situacaoChave !== 'PROTESTADO');
  const protestados = (todos.data ?? []).filter((p) => p.encerrado || p.situacaoChave === 'PROTESTADO');
  const fora = para.data?.fora ?? [];

  return (
    <div className="flex flex-col gap-[14px]">
      <section className="flex min-w-0 flex-col rounded-card" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
        <Abas
          itens={[
            { chave: 'para', rotulo: 'Para protestar', contagem: lista.length },
            { chave: 'andamento', rotulo: 'Em andamento', contagem: andamento.length },
            { chave: 'protestados', rotulo: 'Protestados e encerrados', contagem: protestados.length },
          ]}
          valor={aba}
          onChange={setAba}
        />
        <div className="flex flex-col gap-[12px] p-[14px]">
          {aba === 'para' && (
            <>
              <p className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                Contratos de carro ativos sem pagar há <b>{para.data?.diasMinimos ?? 31} dias ou mais</b>, contando da primeira parcela em aberto depois da última paga. O protesto leva só a dívida do carro: as parcelas do contrato vencidas até a data da notificação extrajudicial (reembolsos e outros contratos da conta ficam de fora).
              </p>
              <Tabela
                colunas={[
                  { chave: 'titular', titulo: 'Cliente', celular: 'titulo', render: (l: LinhaParaProtestar) => <Link to={`/contratos/${l.contratoId}`} style={{ color: 'var(--text-primary)' }}>{l.titular}</Link> },
                  { chave: 'contrato', titulo: 'Contrato · veículo', celular: 'subtitulo', render: (l: LinhaParaProtestar) => `${l.numero} · ${l.veiculo}` },
                  { chave: 'atraso', titulo: 'Atraso', celular: 'campo', classe: 'tabular-nums', render: (l: LinhaParaProtestar) => (l.semPagarDesde && l.semPagarDesde !== l.maisAntiga ? `${l.diasAtraso} dias (desde ${dataBR(l.maisAntiga)}) · sem pagar desde ${dataBR(l.semPagarDesde)}` : `${l.diasAtraso} dias (desde ${dataBR(l.maisAntiga)})`) },
                  { chave: 'notif', titulo: 'Notificação', celular: 'campo', classe: 'tabular-nums', render: (l: LinhaParaProtestar) => (l.notificacao ? dataBR(l.notificacao.data) : '—') },
                  { chave: 'etapa', titulo: 'Etapa', celular: 'campo', render: (l: LinhaParaProtestar) => (l.protestoEmAndamento ? `${ETAPA[l.etapa]} · ${l.protestoEmAndamento.situacao}` : ETAPA[l.etapa]) },
                ]}
                linhas={lista}
                chave={(l) => l.contratoId}
                larguraMinima={720}
                vazio={para.isLoading ? 'Carregando…' : 'Nenhum contrato para protestar hoje.'}
                acoes={(l) => {
                  if (!pode) return null;
                  if (l.etapa === 'falta_notificacao') {
                    return (
                      <div className="flex flex-wrap justify-end gap-[6px]">
                        <Botao variante="primaria" tamanho="sm" onClick={() => setGerar(l)}>Gerar notificação</Botao>
                        <Botao variante="secundaria" tamanho="sm" onClick={() => setRegistrar(l)}>Registrar feita fora</Botao>
                      </div>
                    );
                  }
                  if (l.etapa === 'notificacao_em_assinatura') return <Botao variante="secundaria" tamanho="sm" onClick={() => navigate(`/contratos/${l.contratoId}`)}>Ver no contrato</Botao>;
                  if (l.etapa === 'pronto') return <Botao variante="primaria" tamanho="sm" carregando={preparando === l.contratoId} disabled={!!preparando} onClick={() => void preparar(l)}>Preparar protesto</Botao>;
                  return <Botao variante="secundaria" tamanho="sm" onClick={() => setAba('andamento')}>Ver andamento</Botao>;
                }}
              />
              {fora.length > 0 && (
                <p className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                  Fora da lista por estarem pagando as parcelas recentes (modelo antigo de fatura) — entram quando ficarem {para.data?.diasMinimos ?? 31} dias sem pagar: {fora.map((f) => `${f.titular} (${f.numero}, ${f.diasAtraso} dias de atraso, ${f.diasSemPagar} sem pagar)`).join(' · ')}.
                </p>
              )}
            </>
          )}
          {aba === 'andamento' && (andamento.length
            ? andamento.map((p) => <CartaoProtesto key={p.id} p={p} onMudou={atualizar} mostrarContrato />)
            : <p className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>Nenhum protesto em andamento.</p>)}
          {aba === 'protestados' && (protestados.length
            ? protestados.map((p) => <CartaoProtesto key={p.id} p={p} onMudou={atualizar} mostrarContrato />)
            : <p className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>Nenhum protesto lavrado ou encerrado ainda.</p>)}
        </div>
      </section>
      <Bloco titulo="Como funciona">
        <ol className="flex list-decimal flex-col gap-[4px] pl-[18px] text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
          <li><b>Notificação extrajudicial</b>: <b>Gerar notificação</b> monta o PDF com o débito do dia e manda para a assinatura da Azit na ZapSign; assinada, envie ao cliente e registre o envio. Se ela foi feita fora do sistema, registre o PDF. Marca o início da recuperação; não rescinde.</li>
          <li><b>Preparar protesto</b>: o sistema soma as parcelas do contrato do carro vencidas até a notificação, gera o demonstrativo e manda para a assinatura da Azit na ZapSign.</li>
          <li>Assinado, o sistema monta o <b>anexo único</b>: contrato, contrato social, demonstrativo, histórico, notificação e CRLV.</li>
          <li>Suba o anexo na CENPROT com os três campos e marque como <b>enviado</b>; depois, protestado ou pago no cartório.</li>
        </ol>
      </Bloco>
      {registrar && <ModalNotificacao contratoId={registrar.contratoId} numero={registrar.numero} onClose={() => setRegistrar(null)} onFeito={atualizar} />}
      {gerar && <ModalGerarNotificacao contratoId={gerar.contratoId} numero={gerar.numero} onClose={() => setGerar(null)} onFeito={atualizar} />}
    </div>
  );
}
