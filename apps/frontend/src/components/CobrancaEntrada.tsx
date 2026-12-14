import { useState } from 'react';
import { cobrancaCartaoEntrada, formatCurrency, MAX_PARCELAS_CARTAO_ENTRADA } from '@azit/utils';
import { originacaoService, type EntradaCobrancaEmitida } from '../services/originacao.service';
import { Botao } from './Botao';
import { Modal } from './Modal';
import { toast } from './Toast';

// ---------------------------------------------------------------------------
// Cobrança da entrada em Pix ou cartão de crédito (doc 02 §4-A.3, decisão Luís
// 14/12/2026). No cartão o cliente paga o acréscimo do cartão (a conta é a de
// @azit/utils, Regra 16) e o contrato ativa na aprovação; as parcelas são
// acompanhadas até caírem na conta (bloco "Entrada paga no cartão" do contrato).
//  • BotaoCobrancaEntrada — gera a cobrança (ou troca a forma, se já emitida).
//  • QuadroCobrancaEmitida — o que foi emitido e o link do Asaas para o cliente.
// ---------------------------------------------------------------------------

const PARCELAS = Array.from({ length: MAX_PARCELAS_CARTAO_ENTRADA }, (_, i) => i + 1);

function Opcao({ ativa, onClick, titulo, detalhe }: { ativa: boolean; onClick: () => void; titulo: string; detalhe: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex-1 rounded-[10px] p-[12px] text-left"
      style={{ background: ativa ? 'var(--info-bg)' : 'var(--surface)', border: `1px solid ${ativa ? 'var(--info-fg)' : 'var(--border)'}` }}
    >
      <div className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>{titulo}</div>
      <div className="mt-[2px] text-[12px]" style={{ color: 'var(--text-body)' }}>{detalhe}</div>
    </button>
  );
}

export function BotaoCobrancaEntrada({ contratoId, entradaAVista, entradaParcelada, ocupado, run, rotulo, variante = 'primaria' }: {
  contratoId: string;
  entradaAVista: number; // centavos
  entradaParcelada: boolean;
  ocupado: boolean;
  run: (fn: () => Promise<unknown>) => Promise<void>;
  rotulo: string;
  variante?: 'primaria' | 'secundaria';
}) {
  const [aberto, setAberto] = useState(false);
  const [forma, setForma] = useState<'PIX' | 'CARTAO'>('PIX');
  const [parcelas, setParcelas] = useState(1);
  const cartao = cobrancaCartaoEntrada(entradaAVista, parcelas);

  const gerar = async () => {
    setAberto(false);
    await run(() => originacaoService.ativar(contratoId, forma === 'CARTAO' ? { forma, parcelas } : { forma }));
  };

  return (
    <>
      <Botao variante={variante} className="!h-auto min-h-[36px] !whitespace-normal py-[8px] text-left" disabled={ocupado} onClick={() => setAberto(true)}>
        {rotulo}
      </Botao>
      <Modal open={aberto} onClose={() => setAberto(false)} title="Cobrança da entrada" largura={560}>
        <div className="flex flex-col gap-[12px]">
          <p className="text-[12.5px]" style={{ color: 'var(--text-body)' }}>
            Entrada de <b>{formatCurrency(entradaAVista)}</b>{entradaParcelada ? ' (60% à vista)' : ''}. Como o cliente vai pagar?
          </p>
          <div className="flex flex-col gap-[8px] sm:flex-row">
            <Opcao ativa={forma === 'PIX'} onClick={() => setForma('PIX')} titulo="Pix" detalhe={`${formatCurrency(entradaAVista)} — o pagamento ativa o contrato`} />
            <Opcao ativa={forma === 'CARTAO'} onClick={() => setForma('CARTAO')} titulo="Cartão de crédito" detalhe={`Em até ${MAX_PARCELAS_CARTAO_ENTRADA}× — o cliente paga o acréscimo do cartão`} />
          </div>
          {forma === 'CARTAO' && (
            <div className="flex flex-col gap-[6px]">
              <label className="text-[12px] font-semibold" style={{ color: 'var(--text-label)' }} htmlFor="parcelas-cartao">Parcelas no cartão</label>
              <select
                id="parcelas-cartao"
                value={parcelas}
                onChange={(e) => setParcelas(Number(e.target.value))}
                className="h-[36px] rounded-[8px] px-[10px] text-[13px]"
                style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
              >
                {PARCELAS.map((n) => {
                  const c = cobrancaCartaoEntrada(entradaAVista, n);
                  return <option key={n} value={n}>{n}× de {formatCurrency(c.valorParcela)} — total {formatCurrency(c.total)}</option>;
                })}
              </select>
              <div className="rounded-[8px] p-[10px] text-[12px]" style={{ background: 'var(--surface-muted)', color: 'var(--text-body)' }}>
                O cliente paga <b>{formatCurrency(cartao.total)}</b> em {cartao.parcelas}×: a entrada de {formatCurrency(entradaAVista)} + <b>{formatCurrency(cartao.acrescimo)}</b> de acréscimo do cartão (tarifa do Asaas, não vira crédito do cliente).
                O contrato é ativado quando o cartão for aprovado; cada parcela cai na conta da Azit mês a mês.
              </div>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-[8px]">
            <Botao variante="secundaria" onClick={() => setAberto(false)}>Cancelar</Botao>
            <Botao variante="primaria" disabled={ocupado} onClick={() => void gerar()}>
              {forma === 'PIX' ? `Gerar Pix de ${formatCurrency(entradaAVista)}` : `Gerar cobrança no cartão (${cartao.parcelas}× de ${formatCurrency(cartao.valorParcela)})`}
            </Botao>
          </div>
        </div>
      </Modal>
    </>
  );
}

export function QuadroCobrancaEmitida({ entradaAVista, cobranca }: { entradaAVista: number; cobranca: EntradaCobrancaEmitida | null | undefined }) {
  const copiar = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      toast.sucesso('Link de pagamento copiado. Envie ao cliente.');
    } catch {
      toast.erro('Não consegui copiar. Abra o link e copie pelo navegador.');
    }
  };
  const cartao = cobranca?.forma === 'cartao' && cobranca.parcelas && cobranca.total !== null;
  return (
    <div className="flex flex-col gap-[4px]">
      <span>
        {cartao
          ? `Cobrança da entrada emitida no cartão: ${cobranca!.parcelas}× — ${formatCurrency(cobranca!.total!)} (entrada ${formatCurrency(entradaAVista)} + ${formatCurrency(cobranca!.total! - entradaAVista)} de acréscimo do cartão). O contrato ativa quando o cartão for aprovado.`
          : `Cobrança da entrada emitida no Pix (${formatCurrency(entradaAVista)}). O cronograma do pacote nasce quando a entrada for paga.`}
      </span>
      {cobranca?.link && (
        <span className="flex flex-wrap items-center gap-[8px] font-normal">
          <a href={cobranca.link} target="_blank" rel="noreferrer" className="underline" style={{ color: 'var(--info-fg)' }}>Abrir a página de pagamento</a>
          <Botao variante="secundaria" tamanho="sm" onClick={() => void copiar(cobranca.link!)}>Copiar link para o cliente</Botao>
        </span>
      )}
    </div>
  );
}
