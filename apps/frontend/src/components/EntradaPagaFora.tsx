import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatCurrency } from '@azit/utils';
import { originacaoService, type CompraAsaasCandidata } from '../services/originacao.service';
import { contratoService, type RecebimentoCartaoParcela } from '../services/contrato.service';
import { SITUACAO_RECEBIMENTO_CARTAO_COLORS, SITUACAO_RECEBIMENTO_CARTAO_LABEL } from '../config/statusColors';
import { dataBR } from '../lib/datas';
import { mensagemErro } from '../lib/permissoes';
import { Bloco } from './Bloco';
import { Botao } from './Botao';
import { Modal } from './Modal';
import { Tabela } from './Tabela';
import { toast } from './Toast';

// ---------------------------------------------------------------------------
// Entrada paga FORA da cobrança do sistema (doc 02 §4-A.3, decisão Luís
// 10/12/2026 — caso Wanderson). Dois pedaços genéricos por props:
//  • BotaoEntradaPagaFora — na conclusão da proposta, ao lado de "Gerar cobrança
//    da entrada": lista as compras pagas no Asaas com o CPF do titular e
//    registra a escolhida como entrada (dia zero, cronograma).
//  • RecebimentosCartao — na tela do contrato: cada parcela do cartão até o
//    crédito cair na conta (a Azit não antecipa), com "Conferir no Asaas".
// ---------------------------------------------------------------------------

const FORMA: Record<string, string> = { CREDIT_CARD: 'Cartão de crédito', PIX: 'Pix', BOLETO: 'Boleto', DEBIT_CARD: 'Cartão de débito' };
const forma = (f: string | null) => (f ? FORMA[f] ?? f : 'Forma não informada');

function Selo({ situacao }: { situacao: string }) {
  const cor = SITUACAO_RECEBIMENTO_CARTAO_COLORS[situacao] ?? SITUACAO_RECEBIMENTO_CARTAO_COLORS.confirmado;
  return (
    <span className="rounded-full px-[9px] py-[2px] text-[11px] font-bold" style={{ background: cor.bg, color: cor.fg }}>
      {SITUACAO_RECEBIMENTO_CARTAO_LABEL[situacao] ?? situacao}
    </span>
  );
}

function CartaoCompra({ c, entrada, escolhida, onEscolher }: { c: CompraAsaasCandidata; entrada: number; escolhida: boolean; onEscolher: () => void }) {
  const n = c.parcelas.length;
  return (
    <button
      type="button"
      onClick={onEscolher}
      disabled={!c.valida}
      className="w-full rounded-[10px] p-[12px] text-left"
      style={{
        background: escolhida ? 'var(--info-bg)' : 'var(--surface)',
        border: `1px solid ${escolhida ? 'var(--info-fg)' : 'var(--border)'}`,
        opacity: c.valida ? 1 : 0.7,
        cursor: c.valida ? 'pointer' : 'not-allowed',
      }}
    >
      <div className="flex flex-wrap items-baseline gap-[8px]">
        <span className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>{c.descricao || 'Cobrança sem descrição'}</span>
        <span className="ml-auto text-[14px] font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>{formatCurrency(c.total)}</span>
      </div>
      <div className="mt-[2px] text-[12px]" style={{ color: 'var(--text-body)' }}>
        {forma(c.forma)}{n > 1 ? ` em ${n}× de ${formatCurrency(c.parcelas[0].valor)}` : ''} · pago em {dataBR(c.pagoEm)}
      </div>
      {c.valida ? (
        <div className="mt-[6px] text-[12px]" style={{ color: 'var(--text-body)' }}>
          Vale como entrada de {formatCurrency(entrada)}
          {c.acrescimo > 0 && <> · {formatCurrency(c.acrescimo)} de acréscimo do cartão (não vira crédito do cliente)</>}
        </div>
      ) : (
        <div className="mt-[6px] text-[12px] font-semibold" style={{ color: 'var(--danger-fg)' }}>{c.motivo}</div>
      )}
      {c.linkFatura && (
        <a href={c.linkFatura} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="mt-[4px] inline-block text-[12px] underline" style={{ color: 'var(--info-fg)' }}>
          Ver a cobrança no Asaas
        </a>
      )}
    </button>
  );
}

export function BotaoEntradaPagaFora({ contratoId, ocupado, onRegistrada }: { contratoId: string; ocupado: boolean; onRegistrada: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [escolhida, setEscolhida] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const candidatas = useQuery({
    queryKey: ['entrada-paga-fora', contratoId],
    queryFn: () => originacaoService.entradaPagaForaCandidatas(contratoId),
    enabled: aberto,
    staleTime: 0,
  });
  const d = candidatas.data;
  const compra = d?.compras.find((c) => c.chave === escolhida) ?? null;

  const registrar = async () => {
    if (!compra) return;
    setSalvando(true);
    try {
      const r = await originacaoService.registrarEntradaPagaFora(contratoId, compra.chave);
      toast.sucesso(`Entrada registrada (${formatCurrency(r.totalPago)} no Asaas). Contrato ativado e cronograma gerado.`);
      setAberto(false);
      onRegistrada();
    } catch (e) {
      toast.erro(mensagemErro(e));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <>
      <Botao variante="secundaria" className="!h-auto min-h-[36px] !whitespace-normal py-[8px] text-left" disabled={ocupado} onClick={() => { setEscolhida(null); setAberto(true); }}>
        Entrada já paga no Asaas
      </Botao>
      <Modal open={aberto} onClose={() => setAberto(false)} title="Entrada já paga no Asaas" largura={620}>
        <div className="flex flex-col gap-[10px]">
          <p className="text-[12.5px]" style={{ color: 'var(--text-body)' }}>
            Escolha a compra que o cliente já pagou no Asaas. Ela vale como a entrada{d ? ` de ${formatCurrency(d.entradaCobrada)}` : ''} e o contrato é ativado na hora, sem gerar outra cobrança.
            Aparecem só as cobranças pagas com o CPF do titular que ainda não estão ligadas a nada no sistema. No cartão parcelado, cada parcela fica acompanhada até o crédito cair na conta.
          </p>
          {candidatas.isLoading && <p className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>Consultando o Asaas…</p>}
          {candidatas.isError && <p className="text-[12.5px] font-semibold" style={{ color: 'var(--danger-fg)' }}>{mensagemErro(candidatas.error)}</p>}
          {d && d.compras.length === 0 && (
            <p className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
              Nenhuma cobrança paga e livre com o CPF de {d.titular} no Asaas. Se o cliente pagou com outro CPF ou a cobrança já foi usada, fale com a Carteira.
            </p>
          )}
          {d?.compras.map((c) => (
            <CartaoCompra key={c.chave} c={c} entrada={d.entradaCobrada} escolhida={escolhida === c.chave} onEscolher={() => setEscolhida(c.chave)} />
          ))}
          <div className="mt-[4px] flex flex-wrap justify-end gap-[8px]">
            <Botao variante="secundaria" onClick={() => setAberto(false)}>Cancelar</Botao>
            <Botao variante="primaria" disabled={!compra || salvando} onClick={() => void registrar()}>
              {salvando ? 'Registrando…' : compra ? `Usar como entrada e ativar o contrato` : 'Escolha uma compra'}
            </Botao>
          </div>
        </div>
      </Modal>
    </>
  );
}

export function BlocoRecebimentosCartao({ contratoId }: { contratoId: string }) {
  const qc = useQueryClient();
  const [conferindo, setConferindo] = useState(false);
  const q = useQuery({ queryKey: ['recebimentos-cartao', contratoId], queryFn: () => contratoService.recebimentosCartao(contratoId) });
  const r = q.data?.resumo;
  if (!q.data || !r) return null;

  const conferir = async () => {
    setConferindo(true);
    try {
      const res = await contratoService.conferirRecebimentosCartao(contratoId);
      qc.setQueryData(['recebimentos-cartao', contratoId], res);
      toast.sucesso(res.mudaram ? `${res.mudaram} parcela(s) atualizada(s) pelo Asaas.` : 'Conferido no Asaas: nada mudou.');
    } catch (e) {
      toast.erro(mensagemErro(e));
    } finally {
      setConferindo(false);
    }
  };

  const n = r.totalParcelas;
  return (
    <Bloco
      titulo={r.dividida ? 'Parte da entrada no cartão' : 'Entrada paga no cartão'}
      tag={`${r.creditadas} de ${n} creditada${n === 1 ? '' : 's'}`}
      leitura={<>{r.dividida
        ? <>Entrada dividida: <b>{formatCurrency(r.dividida.cartao)}</b> no cartão (abaixo) e <b>{formatCurrency(r.dividida.pix)}</b> no Pix, que conta no dia do pagamento. A parte do cartão já vale: o cliente não deve nada dela.</>
        : <>A entrada foi paga no cartão e já vale: o cliente não deve nada dela.</>} Aqui se acompanha o <b>dinheiro da Azit</b>: cada parcela do cartão cai na conta no seu mês (não antecipamos) e só então entra no recebido da Carteira. O sistema confere com o Asaas todo dia às 7h, além do aviso automático. Estorno ou contestação avisam a Carteira.</>}
    >
    <div className="flex flex-col gap-[8px]">
      <div className="flex flex-wrap items-center gap-[8px] text-[12.5px]" style={{ color: 'var(--text-body)' }}>
        <span>
          {forma(q.data.parcelas[0]?.forma ?? null)}{n > 1 ? ` em ${n}×` : ''} · {formatCurrency(r.total)} cobrado do cliente
          {r.totalLiquido !== null && <> · {formatCurrency(r.totalLiquido)} líquido para a Azit</>}
        </span>
        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
          {r.creditadas} de {n} creditada{n === 1 ? '' : 's'}
          {r.proximaPrevisao && <> · próxima em {dataBR(r.proximaPrevisao)}</>}
          {r.estornadas > 0 && <> · {r.estornadas} estornada{r.estornadas === 1 ? '' : 's'}</>}
        </span>
        <span className="ml-auto">
          <Botao variante="secundaria" tamanho="sm" disabled={conferindo} onClick={() => void conferir()}>{conferindo ? 'Conferindo…' : 'Conferir no Asaas'}</Botao>
        </span>
      </div>
      <Tabela<RecebimentoCartaoParcela>
        linhas={q.data.parcelas}
        chave={(p) => p.id}
        larguraMinima={520}
        colunas={[
          { chave: 'parcela', titulo: 'Parcela', render: (p) => `${p.parcela}/${p.totalParcelas}` },
          { chave: 'valor', titulo: 'Cobrado', alinhar: 'right', classe: 'tabular-nums', render: (p) => formatCurrency(p.valor) },
          { chave: 'liquido', titulo: 'Líquido', alinhar: 'right', classe: 'tabular-nums', render: (p) => (p.valorLiquido === null ? '—' : formatCurrency(p.valorLiquido)) },
          { chave: 'credito', titulo: 'Crédito', render: (p) => (p.creditadoEm ? `creditada em ${dataBR(p.creditadoEm)}` : p.estornadoEm ? `estornada em ${dataBR(p.estornadoEm)}` : p.previsaoCredito ? `previsto ${dataBR(p.previsaoCredito)}` : '—') },
          { chave: 'situacao', titulo: 'Situação', render: (p) => <Selo situacao={p.situacao} /> },
        ]}
      />
    </div>
    </Bloco>
  );
}
