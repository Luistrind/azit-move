import { useState } from 'react';
import { cobrancaCartaoEntrada, formatCurrency, MAX_PARCELAS_CARTAO_ENTRADA, motivoEntradaDividida } from '@azit/utils';
import { originacaoService, type EntradaCobrancaEmitida } from '../services/originacao.service';
import { reaisParaCentavos } from '../lib/valor';
import { dataBR } from '../lib/datas';
import { Botao } from './Botao';
import { Modal } from './Modal';
import { toast } from './Toast';

// ---------------------------------------------------------------------------
// Cobrança da entrada em Pix, cartão de crédito ou DIVIDIDA entre os dois (doc 02
// §4-A.3, decisões Luís 14/12 e 16/12/2026). No cartão o cliente paga o acréscimo
// do cartão (só sobre a parte do cartão; a conta é a de @azit/utils, Regra 16).
// Na dividida vai um link por vez: primeiro o cartão; aprovado, o sistema gera o
// Pix do restante; o Pix pago ativa o contrato.
//  • BotaoCobrancaEntrada — gera a cobrança (ou troca a forma, se já emitida).
//  • QuadroCobrancaEmitida — o que foi emitido e os links do Asaas para o cliente.
// ---------------------------------------------------------------------------

type Forma = 'PIX' | 'CARTAO' | 'DIVIDIDA';
const PARCELAS = Array.from({ length: MAX_PARCELAS_CARTAO_ENTRADA }, (_, i) => i + 1);
const campo = { background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text-primary)' };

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
  const [forma, setForma] = useState<Forma>('PIX');
  const [parcelas, setParcelas] = useState(1);
  const [textoCartao, setTextoCartao] = useState('');
  const valorCartao = reaisParaCentavos(textoCartao);
  const motivoDivisao = forma === 'DIVIDIDA' ? motivoEntradaDividida(entradaAVista, valorCartao) : null;
  // Na dividida o cartão cobra só a parte dele; enquanto o valor não vale, a
  // simulação usa a entrada inteira (o botão fica desabilitado com o motivo).
  const baseCartao = forma === 'DIVIDIDA' && !motivoDivisao ? valorCartao : entradaAVista;
  const cartao = cobrancaCartaoEntrada(baseCartao, parcelas);
  const valorPix = entradaAVista - baseCartao;

  const gerar = async () => {
    setAberto(false);
    await run(() =>
      originacaoService.ativar(
        contratoId,
        forma === 'CARTAO' ? { forma, parcelas } : forma === 'DIVIDIDA' ? { forma, parcelas, valorCartao } : { forma },
      ),
    );
  };

  const rotuloGerar =
    forma === 'PIX'
      ? `Gerar Pix de ${formatCurrency(entradaAVista)}`
      : forma === 'CARTAO'
        ? `Gerar cobrança no cartão (${cartao.parcelas}× de ${formatCurrency(cartao.valorParcela)})`
        : `Gerar o cartão (${cartao.parcelas}× de ${formatCurrency(cartao.valorParcela)}) — o Pix vem depois`;

  return (
    <>
      <Botao variante={variante} className="!h-auto min-h-[36px] !whitespace-normal py-[8px] text-left" disabled={ocupado} onClick={() => setAberto(true)}>
        {rotulo}
      </Botao>
      <Modal open={aberto} onClose={() => setAberto(false)} title="Cobrança da entrada" largura={600}>
        <div className="flex flex-col gap-[12px]">
          <p className="text-[12.5px]" style={{ color: 'var(--text-body)' }}>
            Entrada de <b>{formatCurrency(entradaAVista)}</b>{entradaParcelada ? ' (60% à vista)' : ''}. Como o cliente vai pagar?
          </p>
          <div className="flex flex-col gap-[8px] sm:flex-row">
            <Opcao ativa={forma === 'PIX'} onClick={() => setForma('PIX')} titulo="Pix" detalhe={`${formatCurrency(entradaAVista)} — o pagamento ativa o contrato`} />
            <Opcao ativa={forma === 'CARTAO'} onClick={() => setForma('CARTAO')} titulo="Cartão de crédito" detalhe={`Em até ${MAX_PARCELAS_CARTAO_ENTRADA}× — o cliente paga o acréscimo do cartão`} />
            <Opcao ativa={forma === 'DIVIDIDA'} onClick={() => setForma('DIVIDIDA')} titulo="Cartão + Pix" detalhe="Parte no cartão, o restante no Pix — um link de cada vez" />
          </div>
          {forma === 'DIVIDIDA' && (
            <div className="flex flex-col gap-[6px]">
              <label className="text-[12px] font-semibold" style={{ color: 'var(--text-label)' }} htmlFor="valor-cartao">Quanto vai no cartão (R$)</label>
              <input
                id="valor-cartao"
                inputMode="decimal"
                value={textoCartao}
                onChange={(e) => setTextoCartao(e.target.value)}
                placeholder="ex.: 1.000,00"
                className="h-[36px] rounded-[8px] px-[10px] text-[13px] tabular-nums"
                style={campo}
              />
              {textoCartao && motivoDivisao && <span className="text-[12px]" style={{ color: 'var(--danger-fg)' }}>{motivoDivisao}</span>}
              {!motivoDivisao && (
                <span className="text-[12px] tabular-nums" style={{ color: 'var(--text-body)' }}>
                  Cartão: <b>{formatCurrency(valorCartao)}</b> · Pix: <b>{formatCurrency(valorPix)}</b>
                </span>
              )}
            </div>
          )}
          {forma !== 'PIX' && (
            <div className="flex flex-col gap-[6px]">
              <label className="text-[12px] font-semibold" style={{ color: 'var(--text-label)' }} htmlFor="parcelas-cartao">Parcelas no cartão</label>
              <select
                id="parcelas-cartao"
                value={parcelas}
                onChange={(e) => setParcelas(Number(e.target.value))}
                className="h-[36px] rounded-[8px] px-[10px] text-[13px]"
                style={campo}
              >
                {PARCELAS.map((n) => {
                  const c = cobrancaCartaoEntrada(baseCartao, n);
                  return <option key={n} value={n}>{n}× de {formatCurrency(c.valorParcela)} — total {formatCurrency(c.total)}</option>;
                })}
              </select>
              <div className="rounded-[8px] p-[10px] text-[12px]" style={{ background: 'var(--surface-muted)', color: 'var(--text-body)' }}>
                {forma === 'CARTAO' ? (
                  <>
                    O cliente paga <b>{formatCurrency(cartao.total)}</b> em {cartao.parcelas}×: a entrada de {formatCurrency(entradaAVista)} + <b>{formatCurrency(cartao.acrescimo)}</b> de acréscimo do cartão (tarifa do Asaas, não vira crédito do cliente).
                    O contrato é ativado quando o cartão for aprovado; cada parcela cai na conta da Azit mês a mês.
                  </>
                ) : (
                  <>
                    <b>1º link — cartão:</b> {formatCurrency(cartao.total)} em {cartao.parcelas}× ({formatCurrency(baseCartao)} + {formatCurrency(cartao.acrescimo)} de acréscimo do cartão, só sobre esta parte).
                    <br />
                    <b>2º link — Pix:</b> {formatCurrency(valorPix)}, gerado sozinho quando o cartão for aprovado. O pagamento do Pix ativa o contrato.
                  </>
                )}
              </div>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-[8px]">
            <Botao variante="secundaria" onClick={() => setAberto(false)}>Cancelar</Botao>
            <Botao variante="primaria" disabled={ocupado || !!motivoDivisao} title={motivoDivisao ?? undefined} onClick={() => void gerar()}>
              {rotuloGerar}
            </Botao>
          </div>
        </div>
      </Modal>
    </>
  );
}

function LinkPagamento({ link, rotulo }: { link: string; rotulo: string }) {
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.sucesso('Link de pagamento copiado. Envie ao cliente.');
    } catch {
      toast.erro('Não consegui copiar. Abra o link e copie pelo navegador.');
    }
  };
  return (
    <span className="flex flex-wrap items-center gap-[8px] font-normal">
      <a href={link} target="_blank" rel="noreferrer" className="underline" style={{ color: 'var(--info-fg)' }}>Abrir a página de pagamento{rotulo ? ` ${rotulo}` : ''}</a>
      <Botao variante="secundaria" tamanho="sm" onClick={() => void copiar()}>Copiar link{rotulo ? ` ${rotulo}` : ''}</Botao>
    </span>
  );
}

export function QuadroCobrancaEmitida({ entradaAVista, cobranca, contratoId, ocupado, run }: {
  entradaAVista: number;
  cobranca: EntradaCobrancaEmitida | null | undefined;
  // Entrada dividida: para gerar de novo o Pix do restante (Pix vencido ou falha).
  contratoId?: string;
  ocupado?: boolean;
  run?: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  if (cobranca?.forma === 'dividida' && cobranca.valorCartao != null) {
    const aprovado = !!cobranca.cartaoAprovadoEm;
    return (
      <div className="flex flex-col gap-[6px]">
        <span>Entrada dividida — {formatCurrency(entradaAVista)} = cartão {formatCurrency(cobranca.valorCartao)} + Pix {formatCurrency(cobranca.valorPix ?? 0)}.</span>
        <span className="font-normal">
          <b>1º cartão</b>{cobranca.parcelas && cobranca.total !== null ? ` ${cobranca.parcelas}× — ${formatCurrency(cobranca.total)} com o acréscimo` : ''}:{' '}
          {aprovado ? <b style={{ color: 'var(--ok-fg)' }}>aprovado em {dataBR(cobranca.cartaoAprovadoEm!)}</b> : 'aguardando o cliente pagar'}
        </span>
        {!aprovado && cobranca.link && <LinkPagamento link={cobranca.link} rotulo="do cartão" />}
        <span className="font-normal">
          <b>2º Pix</b> {formatCurrency(cobranca.valorPix ?? 0)}:{' '}
          {!aprovado ? 'nasce quando o cartão for aprovado' : cobranca.pixGerado ? 'gerado — o pagamento ativa o contrato' : 'ainda não gerado'}
        </span>
        {aprovado && cobranca.pixLink && <LinkPagamento link={cobranca.pixLink} rotulo="do Pix" />}
        {aprovado && contratoId && run && (
          <span>
            <Botao variante="secundaria" tamanho="sm" disabled={ocupado} onClick={() => void run(() => originacaoService.gerarPixRestanteEntrada(contratoId))}>
              {cobranca.pixGerado ? 'Gerar o Pix do restante de novo' : 'Gerar o Pix do restante'}
            </Botao>
          </span>
        )}
      </div>
    );
  }
  const cartao = cobranca?.forma === 'cartao' && cobranca.parcelas && cobranca.total !== null;
  return (
    <div className="flex flex-col gap-[4px]">
      <span>
        {cartao
          ? `Cobrança da entrada emitida no cartão: ${cobranca!.parcelas}× — ${formatCurrency(cobranca!.total!)} (entrada ${formatCurrency(entradaAVista)} + ${formatCurrency(cobranca!.total! - entradaAVista)} de acréscimo do cartão). O contrato ativa quando o cartão for aprovado.`
          : `Cobrança da entrada emitida no Pix (${formatCurrency(entradaAVista)}). O cronograma do pacote nasce quando a entrada for paga.`}
      </span>
      {cobranca?.link && <LinkPagamento link={cobranca.link} rotulo="" />}
    </div>
  );
}
