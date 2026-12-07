import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatCurrency } from '@azit/utils';
import { protestoService, type NotificacaoExtrajudicial, type Protesto } from '../services/protesto.service';
import { PROTESTO_SITUACAO_COLORS } from '../config/statusColors';
import { StatusBadge } from './StatusBadge';
import { Modal } from './Modal';
import { Botao } from './Botao';
import { Bloco } from './Bloco';
import { Tabela } from './Tabela';
import { toast } from './Toast';
import { mensagemErro, usePodeRole } from '../lib/permissoes';
import { dataBR, hojeBrasilISO, instanteBR } from '../lib/datas';

// Notificação extrajudicial e protesto na CENPROT (doc 02 §35). Componentes
// genéricos (configurados por props), só tokens; usados na ficha do contrato
// e na tela Protestos.

export const ROLE_PROTESTO = ['ADMIN', 'OPERADOR', 'DIRETOR'];
const inputStyle = { background: 'var(--surface-input)', border: '1px solid var(--border)', color: 'var(--text-primary)' } as const;

async function copiar(texto: string, rotulo: string) {
  try {
    await navigator.clipboard.writeText(texto);
    toast.sucesso(`${rotulo} copiado`);
  } catch {
    toast.erro(`Não deu para copiar — selecione o texto: ${texto}`);
  }
}

// Os três campos do formulário da CENPROT (áudio da advogada, 18/11).
export function CamposCenprot({ p }: { p: Protesto }) {
  const valor = (p.cenprot.valor / 100).toFixed(2).replace('.', ',');
  const campos = [
    { rotulo: 'Valor', mostra: formatCurrency(p.cenprot.valor), copia: valor, ajuda: 'parcelas do carro vencidas até a notificação' },
    { rotulo: 'Data de emissão', mostra: dataBR(p.cenprot.emissao), copia: dataBR(p.cenprot.emissao), ajuda: 'celebração do contrato' },
    { rotulo: 'Data de vencimento', mostra: dataBR(p.cenprot.vencimento), copia: dataBR(p.cenprot.vencimento), ajuda: 'última parcela incluída' },
  ];
  return (
    <div className="grid grid-cols-1 gap-[8px] sm:grid-cols-3">
      {campos.map((c) => (
        <button
          key={c.rotulo}
          type="button"
          onClick={() => void copiar(c.copia, c.rotulo)}
          title="Clique para copiar"
          className="flex flex-col items-start gap-[2px] rounded-[10px] px-[12px] py-[8px] text-left"
          style={{ background: 'var(--surface-input)', border: '1px solid var(--border)' }}
        >
          <span className="text-[10px] font-bold uppercase tracking-[.06em]" style={{ color: 'var(--text-muted)' }}>{c.rotulo} · copiar</span>
          <span className="text-[15px] font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>{c.mostra}</span>
          <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>{c.ajuda}</span>
        </button>
      ))}
    </div>
  );
}

type Destino = 'ENVIADO' | 'PROTESTADO' | 'PAGO_CARTORIO' | 'CANCELADO';
const DESTINOS: Record<Destino, { titulo: string; botao: string; dataRotulo: string }> = {
  ENVIADO: { titulo: 'Marcar como enviado à CENPROT', botao: 'Marcar enviado', dataRotulo: 'Data do envio' },
  PROTESTADO: { titulo: 'Marcar como protestado', botao: 'Marcar protestado', dataRotulo: 'Data do protesto (lavrado pelo cartório)' },
  PAGO_CARTORIO: { titulo: 'Pago no cartório', botao: 'Registrar pagamento', dataRotulo: 'Data do pagamento no cartório' },
  CANCELADO: { titulo: 'Cancelar o protesto', botao: 'Cancelar protesto', dataRotulo: 'Data do cancelamento' },
};

function ModalSituacao({ p, destino, onClose, onFeito }: { p: Protesto; destino: Destino; onClose: () => void; onFeito: () => Promise<void> }) {
  const [data, setData] = useState(hojeBrasilISO());
  const [protocolo, setProtocolo] = useState('');
  const [observacao, setObservacao] = useState('');
  const [salvando, setSalvando] = useState(false);
  const d = DESTINOS[destino];
  async function salvar() {
    setSalvando(true);
    try {
      await protestoService.atualizarSituacao(p.id, { situacao: destino, data, protocolo: protocolo.trim() || undefined, observacao: observacao.trim() || undefined });
      toast.sucesso(`Protesto do contrato ${p.contrato.numero}: ${d.botao.toLowerCase()}.`);
      await onFeito();
      onClose();
    } catch (e) {
      toast.erro(mensagemErro(e));
    } finally {
      setSalvando(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={`${d.titulo} — contrato ${p.contrato.numero}`}>
      <div className="flex flex-col gap-[10px] text-[12.5px]">
        {destino === 'CANCELADO' && (
          <p style={{ color: 'var(--text-secondary)' }}>As parcelas deste protesto voltam a poder entrar num protesto novo.{p.situacaoChave === 'AGUARDANDO_ASSINATURA' ? ' O demonstrativo é apagado da ZapSign.' : ''}</p>
        )}
        <label className="flex flex-col gap-[4px] text-[12px]">
          <span className="font-semibold" style={{ color: 'var(--text-label)' }}>{d.dataRotulo}</span>
          <input type="date" value={data} max={hojeBrasilISO()} onChange={(e) => setData(e.target.value)} className="h-[34px] rounded-[10px] px-[10px] text-[13px]" style={inputStyle} />
        </label>
        {destino === 'ENVIADO' && (
          <label className="flex flex-col gap-[4px] text-[12px]">
            <span className="font-semibold" style={{ color: 'var(--text-label)' }}>Protocolo da CENPROT (se tiver)</span>
            <input value={protocolo} onChange={(e) => setProtocolo(e.target.value)} className="h-[34px] rounded-[10px] px-[10px] text-[13px]" style={inputStyle} />
          </label>
        )}
        <label className="flex flex-col gap-[4px] text-[12px]">
          <span className="font-semibold" style={{ color: 'var(--text-label)' }}>Observação (opcional)</span>
          <input value={observacao} onChange={(e) => setObservacao(e.target.value)} className="h-[34px] rounded-[10px] px-[10px] text-[13px]" style={inputStyle} />
        </label>
        <div className="flex justify-end gap-[8px]">
          <Botao variante="secundaria" tamanho="sm" onClick={onClose} disabled={salvando}>Voltar</Botao>
          <Botao variante={destino === 'CANCELADO' ? 'perigo' : 'primaria'} tamanho="sm" onClick={() => void salvar()} carregando={salvando} disabled={!data}>{d.botao}</Botao>
        </div>
      </div>
    </Modal>
  );
}

// Um protesto: situação, campos da CENPROT, o que entrou e as ações da etapa.
export function CartaoProtesto({ p, onMudou, mostrarContrato = false }: { p: Protesto; onMudou: () => Promise<void>; mostrarContrato?: boolean }) {
  const pode = usePodeRole()(ROLE_PROTESTO);
  const [destino, setDestino] = useState<Destino | null>(null);
  const [verItens, setVerItens] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  async function rodar(fn: () => Promise<unknown>, ok: string) {
    setOcupado(true);
    try {
      await fn();
      toast.sucesso(ok);
      await onMudou();
    } catch (e) {
      toast.erro(mensagemErro(e));
    } finally {
      setOcupado(false);
    }
  }
  const k = p.situacaoChave;
  const linhaEtapa =
    k === 'AGUARDANDO_ASSINATURA' ? `Demonstrativo na ZapSign aguardando a assinatura de ${p.demonstrativo.signatario ?? 'quem assina pela Azit'}.${p.demonstrativo.simulado ? ' (Homologação sem ZapSign: assinatura simulada.)' : ''}`
    : k === 'AGUARDANDO_DOCUMENTOS' ? 'Demonstrativo assinado. Falta peça para montar o anexo:'
    : k === 'A_ENVIAR' ? `Anexo pronto (${p.anexo?.paginas ?? '—'} páginas). Suba na CENPROT com os três campos acima e marque como enviado.`
    : k === 'ENVIADO' ? `Enviado à CENPROT em ${dataBR(p.enviadoEm)}${p.protocolo ? ` · protocolo ${p.protocolo}` : ''}.`
    : k === 'PROTESTADO' ? `Protestado em ${dataBR(p.protestadoEm)}${p.protocolo ? ` · protocolo ${p.protocolo}` : ''}.`
    : k === 'PAGO_CARTORIO' ? `Pago no cartório em ${dataBR(p.encerradoEm)}.`
    : `Cancelado em ${dataBR(p.encerradoEm)}.`;
  return (
    <div className="flex flex-col gap-[10px] rounded-[12px] p-[12px]" style={{ border: '1px solid var(--border)' }}>
      <div className="flex flex-wrap items-center gap-[8px]">
        <StatusBadge label={p.situacao} colors={PROTESTO_SITUACAO_COLORS} />
        <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-primary)' }}>
          {mostrarContrato ? `${p.contrato.titular} · contrato ${p.contrato.numero}${p.contrato.placa ? ` · ${p.contrato.placa}` : ''}` : `Protesto do que venceu até ${dataBR(p.dataCorte)}`}
        </span>
        <span className="ml-auto text-[11px]" style={{ color: 'var(--text-muted)' }}>preparado em {instanteBR(p.criadoEm)}{p.criadoPor ? ` por ${p.criadoPor}` : ''}</span>
      </div>
      {!p.encerrado && <CamposCenprot p={p} />}
      {p.encerrado && <p className="text-[12px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>{formatCurrency(p.cenprot.valor)} · emissão {dataBR(p.cenprot.emissao)} · vencimento {dataBR(p.cenprot.vencimento)}</p>}
      <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>{linhaEtapa}</p>
      {k === 'AGUARDANDO_DOCUMENTOS' && p.faltas.length > 0 && (
        <ul className="flex flex-col gap-[3px] text-[12px]" style={{ color: 'var(--warn-fg)' }}>
          {p.faltas.map((f) => <li key={f}>⚠ {f}</li>)}
        </ul>
      )}
      {p.observacao && <p className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>{p.observacao}</p>}
      <button type="button" onClick={() => setVerItens((v) => !v)} className="self-start text-[11.5px] font-semibold" style={{ color: 'var(--accent)' }}>
        {verItens ? 'Esconder' : 'Ver'} o que entrou ({p.itens.length} item(ns)) e a atualização
      </button>
      {verItens && (
        <div className="flex flex-col gap-[6px]">
          <Tabela
            colunas={[
              { chave: 'item', titulo: 'Item', celular: 'titulo', render: (i: Protesto['itens'][number]) => i.item },
              { chave: 'venc', titulo: 'Vencimento', celular: 'subtitulo', classe: 'tabular-nums', render: (i: Protesto['itens'][number]) => dataBR(i.vencimento) },
              { chave: 'valor', titulo: 'Valor', celular: 'campo', classe: 'tabular-nums', render: (i: Protesto['itens'][number]) => formatCurrency(i.valor) },
            ]}
            linhas={p.itens}
            chave={(i) => i.parcelaId}
            larguraMinima={420}
          />
          <p className="text-[11.5px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
            Atualização informativa em {dataBR(p.atualizacao.data)}: multa {formatCurrency(p.atualizacao.multa)} + juros {formatCurrency(p.atualizacao.atualizacao)} → débito atualizado {formatCurrency(p.atualizacao.total)}. O título vai pelo valor de face.
          </p>
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-[8px]">
        <Botao variante="secundaria" tamanho="sm" onClick={() => void protestoService.abrirDemonstrativo(p.id)}>{p.demonstrativo.assinadoEm ? 'Demonstrativo assinado' : 'Demonstrativo'}</Botao>
        {p.anexo && <Botao variante="secundaria" tamanho="sm" onClick={() => void protestoService.abrirAnexo(p.id)}>Abrir anexo ({p.anexo.paginas} p.)</Botao>}
        {pode && k === 'AGUARDANDO_ASSINATURA' && p.demonstrativo.linkAssinatura && (
          <Botao variante="secundaria" tamanho="sm" onClick={() => window.open(p.demonstrativo.linkAssinatura!, '_blank', 'noopener')}>Link de assinatura</Botao>
        )}
        {pode && k === 'AGUARDANDO_ASSINATURA' && p.demonstrativo.simulado && (
          <Botao variante="secundaria" tamanho="sm" disabled={ocupado} onClick={() => void rodar(() => protestoService.simularAssinatura(p.id), 'Assinatura simulada — anexo em montagem.')}>Simular assinatura (homologação)</Botao>
        )}
        {pode && k === 'AGUARDANDO_DOCUMENTOS' && (
          <Botao variante="primaria" tamanho="sm" carregando={ocupado} onClick={() => void rodar(() => protestoService.montarAnexo(p.id), 'Anexo conferido.')}>Montar o anexo de novo</Botao>
        )}
        {pode && k === 'A_ENVIAR' && <Botao variante="primaria" tamanho="sm" onClick={() => setDestino('ENVIADO')}>Marcar enviado</Botao>}
        {pode && k === 'ENVIADO' && <Botao variante="primaria" tamanho="sm" onClick={() => setDestino('PROTESTADO')}>Marcar protestado</Botao>}
        {pode && (k === 'ENVIADO' || k === 'PROTESTADO') && <Botao variante="secundaria" tamanho="sm" onClick={() => setDestino('PAGO_CARTORIO')}>Pago no cartório</Botao>}
        {pode && !p.encerrado && <Botao variante="perigo" tamanho="sm" onClick={() => setDestino('CANCELADO')}>Cancelar</Botao>}
      </div>
      {destino && <ModalSituacao p={p} destino={destino} onClose={() => setDestino(null)} onFeito={onMudou} />}
    </div>
  );
}

// Registrar a notificação extrajudicial feita fora do sistema (§35.1).
export function ModalNotificacao({ contratoId, numero, onClose, onFeito }: { contratoId: string; numero: string; onClose: () => void; onFeito: () => Promise<void> }) {
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [data, setData] = useState(hojeBrasilISO());
  const [enviadaEm, setEnviadaEm] = useState('');
  const [observacao, setObservacao] = useState('');
  const [salvando, setSalvando] = useState(false);
  async function salvar() {
    if (!arquivo) { toast.erro('Escolha o PDF da notificação.'); return; }
    setSalvando(true);
    try {
      await protestoService.registrarNotificacao(contratoId, arquivo, { dataNotificacao: data, enviadaEm: enviadaEm || undefined, observacao: observacao.trim() || undefined });
      toast.sucesso('Notificação registrada.');
      await onFeito();
      onClose();
    } catch (e) {
      toast.erro(mensagemErro(e));
    } finally {
      setSalvando(false);
    }
  }
  return (
    <Modal open onClose={() => { if (!salvando) onClose(); }} title={`Registrar notificação extrajudicial — contrato ${numero}`} largura={560}>
      <div className="flex flex-col gap-[10px] text-[12.5px]">
        <p style={{ color: 'var(--text-secondary)' }}>
          Para a notificação já enviada ao cliente (feita fora do sistema). Ela <b>não rescinde</b> o contrato: marca o início da recuperação. O protesto leva as parcelas do contrato do carro vencidas <b>até a data da notificação</b>.
        </p>
        <label className="flex flex-col gap-[4px] text-[12px]">
          <span className="font-semibold" style={{ color: 'var(--text-label)' }}>PDF da notificação (como foi ao cliente)</span>
          <input type="file" accept="application/pdf" disabled={salvando} onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} className="text-[12px]" />
        </label>
        <div className="grid grid-cols-1 gap-[10px] sm:grid-cols-2">
          <label className="flex flex-col gap-[4px] text-[12px]">
            <span className="font-semibold" style={{ color: 'var(--text-label)' }}>Data da notificação</span>
            <input type="date" value={data} max={hojeBrasilISO()} onChange={(e) => setData(e.target.value)} className="h-[34px] rounded-[10px] px-[10px] text-[13px]" style={inputStyle} />
          </label>
          <label className="flex flex-col gap-[4px] text-[12px]">
            <span className="font-semibold" style={{ color: 'var(--text-label)' }}>Enviada ao cliente em (opcional)</span>
            <input type="date" value={enviadaEm} max={hojeBrasilISO()} onChange={(e) => setEnviadaEm(e.target.value)} className="h-[34px] rounded-[10px] px-[10px] text-[13px]" style={inputStyle} />
          </label>
        </div>
        <label className="flex flex-col gap-[4px] text-[12px]">
          <span className="font-semibold" style={{ color: 'var(--text-label)' }}>Observação (opcional)</span>
          <input value={observacao} onChange={(e) => setObservacao(e.target.value)} placeholder="ex: enviada pelo WhatsApp do contrato" className="h-[34px] rounded-[10px] px-[10px] text-[13px]" style={inputStyle} />
        </label>
        <div className="flex justify-end gap-[8px]">
          <Botao variante="secundaria" tamanho="sm" onClick={onClose} disabled={salvando}>Voltar</Botao>
          <Botao variante="primaria" tamanho="sm" onClick={() => void salvar()} carregando={salvando} disabled={!arquivo || !data}>Registrar</Botao>
        </div>
      </div>
    </Modal>
  );
}

// Gerar a notificação pelo sistema (§35.1, F2): confirma antes, porque vai à ZapSign.
export function ModalGerarNotificacao({ contratoId, numero, onClose, onFeito }: { contratoId: string; numero: string; onClose: () => void; onFeito: () => Promise<void> }) {
  const [gerando, setGerando] = useState(false);
  async function gerar() {
    setGerando(true);
    try {
      await protestoService.gerarNotificacao(contratoId);
      toast.sucesso('Notificação gerada e enviada para a assinatura da Azit na ZapSign.');
      await onFeito();
      onClose();
    } catch (e) {
      toast.erro(mensagemErro(e));
    } finally {
      setGerando(false);
    }
  }
  return (
    <Modal open onClose={() => { if (!gerando) onClose(); }} title={`Gerar notificação extrajudicial — contrato ${numero}`} largura={560}>
      <div className="flex flex-col gap-[10px] text-[12.5px]">
        <p style={{ color: 'var(--text-secondary)' }}>
          O sistema monta a notificação no modelo da Azit, com os dados do cliente e do carro, as semanas de atraso e o <b>débito de hoje</b> (parcelas do carro vencidas e em aberto, com multa e juros do contrato). As cláusulas vêm do contrato: parcelas 3.2, encargos 3.6, inadimplência 8.1, bloqueio e retomada 8.3, vencimento antecipado e rescisão 8.4 e 8.4.1, penalidades 12.1 e 12.3.
        </p>
        <p style={{ color: 'var(--text-secondary)' }}>
          Ela vai para a <b>assinatura da Azit na ZapSign</b>. Depois de assinada, abra o PDF, envie ao cliente pelo WhatsApp e pelo e-mail do contrato e registre a data do envio. Só então ela serve ao protesto. A notificação <b>não rescinde</b> o contrato no sistema: marca o início da recuperação.
        </p>
        <div className="flex justify-end gap-[8px]">
          <Botao variante="secundaria" tamanho="sm" onClick={onClose} disabled={gerando}>Voltar</Botao>
          <Botao variante="primaria" tamanho="sm" onClick={() => void gerar()} carregando={gerando}>Gerar e mandar para assinatura</Botao>
        </div>
      </div>
    </Modal>
  );
}

// Data em que a notificação assinada foi ao cliente.
function ModalEnvio({ n, onClose, onFeito }: { n: NotificacaoExtrajudicial; onClose: () => void; onFeito: () => Promise<void> }) {
  const [data, setData] = useState(hojeBrasilISO());
  const [salvando, setSalvando] = useState(false);
  async function salvar() {
    setSalvando(true);
    try {
      await protestoService.registrarEnvio(n.id, data);
      toast.sucesso('Envio registrado.');
      await onFeito();
      onClose();
    } catch (e) {
      toast.erro(mensagemErro(e));
    } finally {
      setSalvando(false);
    }
  }
  return (
    <Modal open onClose={() => { if (!salvando) onClose(); }} title="Registrar envio da notificação" largura={440}>
      <div className="flex flex-col gap-[10px] text-[12.5px]">
        <p style={{ color: 'var(--text-secondary)' }}>Dia em que o PDF assinado foi enviado ao cliente (WhatsApp ou e-mail do contrato, cláusula 1.1). O prazo de 48 horas da notificação conta do recebimento.</p>
        <label className="flex flex-col gap-[4px] text-[12px]">
          <span className="font-semibold" style={{ color: 'var(--text-label)' }}>Enviada ao cliente em</span>
          <input type="date" value={data} min={n.data} max={hojeBrasilISO()} onChange={(e) => setData(e.target.value)} className="h-[34px] rounded-[10px] px-[10px] text-[13px]" style={inputStyle} />
        </label>
        <div className="flex justify-end gap-[8px]">
          <Botao variante="secundaria" tamanho="sm" onClick={onClose} disabled={salvando}>Voltar</Botao>
          <Botao variante="primaria" tamanho="sm" onClick={() => void salvar()} carregando={salvando} disabled={!data}>Registrar</Botao>
        </div>
      </div>
    </Modal>
  );
}

const SITUACAO_NOTIF: Record<NotificacaoExtrajudicial['situacao'], string> = {
  registrada: 'Registrada (feita fora)',
  aguardando_assinatura: 'Aguardando assinatura da Azit',
  assinada: 'Gerada e assinada',
};

// Bloco "Recuperação e protesto" da ficha do contrato (§35.7).
export function BlocoProtesto({ contratoId, numero }: { contratoId: string; numero: string }) {
  const queryClient = useQueryClient();
  const pode = usePodeRole()(ROLE_PROTESTO);
  const q = useQuery({ queryKey: ['contrato', contratoId, 'protesto'], queryFn: () => protestoService.doContrato(contratoId) });
  const [registrando, setRegistrando] = useState(false);
  const [gerando, setGerando] = useState(false);
  const [enviando, setEnviando] = useState<NotificacaoExtrajudicial | null>(null);
  const [preparando, setPreparando] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const d = q.data;
  if (!d) return null;
  const temAndamento = d.protestos.some((p) => !p.encerrado && p.situacaoChave !== 'PROTESTADO');
  // Sem nada para mostrar e nada que caiba fazer: o bloco não aparece.
  if (!d.notificacoes.length && !d.protestos.length && !(pode && (d.podeGerarNotificacao || (d.podeRegistrarNotificacao && d.avaliacao.diasAtraso > 0)))) return null;

  async function atualizar() {
    await queryClient.invalidateQueries({ queryKey: ['contrato', contratoId] });
  }
  async function acaoNotificacao(id: string, fn: () => Promise<unknown>, ok: string) {
    setOcupado(id);
    try {
      await fn();
      toast.sucesso(ok);
      await atualizar();
    } catch (e) {
      toast.erro(mensagemErro(e));
    } finally {
      setOcupado(null);
    }
  }
  async function preparar(notificacaoId: string) {
    setPreparando(notificacaoId);
    try {
      await protestoService.preparar(contratoId, notificacaoId);
      toast.sucesso('Protesto preparado: demonstrativo enviado para assinatura na ZapSign.');
      await atualizar();
    } catch (e) {
      toast.erro(mensagemErro(e));
    } finally {
      setPreparando(null);
    }
  }
  const av = d.avaliacao;
  const leitura = av.disponivel
    ? av.pagouMaisRecente
      ? <>Há parcela em aberto desde {dataBR(av.maisAntiga)}; a última paga venceu em {dataBR(av.ultimaPaga)} e desde <b>{dataBR(av.semPagarDesde)}</b> ({av.diasSemPagar} dias) o cliente não paga: <b>pode ser protestado</b>.</>
      : <>A parcela mais antiga em aberto venceu em <b>{dataBR(av.maisAntiga)}</b> ({av.diasAtraso} dias) e nenhuma mais recente foi paga: <b>pode ser protestado</b>.</>
    : av.pagouMaisRecente
      ? <>Há parcela em aberto desde {dataBR(av.maisAntiga)}, mas o cliente <b>pagou parcela mais recente</b> (vencida em {dataBR(av.ultimaPaga)}){av.diasSemPagar > 0 ? <> e está sem pagar há {av.diasSemPagar} dia(s)</> : null} — só entra no protesto com <b>{av.diasMinimos} dias</b> sem pagar.</>
      : av.diasAtraso > 0
        ? <>A parcela mais antiga em aberto tem {av.diasAtraso} dia(s) de atraso; o protesto é a partir de <b>{av.diasMinimos} dias</b>.</>
        : <>Sem parcela vencida em aberto.</>;
  return (
    <Bloco
      titulo="Recuperação e protesto"
      tag="notificação extrajudicial e CENPROT"
      leitura={leitura}
      acao={pode && (d.podeGerarNotificacao || d.podeRegistrarNotificacao) ? (
        <div className="flex flex-wrap gap-[6px]">
          {d.podeGerarNotificacao && <Botao variante="primaria" tamanho="sm" onClick={() => setGerando(true)}>Gerar notificação</Botao>}
          {d.podeRegistrarNotificacao && <Botao variante="secundaria" tamanho="sm" onClick={() => setRegistrando(true)}>Registrar notificação feita fora</Botao>}
        </div>
      ) : undefined}
    >
      {d.notificacoes.length > 0 && (
        <Tabela
          colunas={[
            { chave: 'data', titulo: 'Notificação', celular: 'titulo', classe: 'tabular-nums', render: (n: (typeof d.notificacoes)[number]) => dataBR(n.data) },
            { chave: 'envio', titulo: 'Enviada em', celular: 'campo', classe: 'tabular-nums', render: (n: (typeof d.notificacoes)[number]) => dataBR(n.enviadaEm) },
            { chave: 'origem', titulo: 'Situação', celular: 'subtitulo', render: (n: (typeof d.notificacoes)[number]) => `${SITUACAO_NOTIF[n.situacao]}${n.registradaPor ? ` · por ${n.registradaPor}` : ''}` },
            { chave: 'debito', titulo: 'Débito informado', celular: 'campo', classe: 'tabular-nums', render: (n: (typeof d.notificacoes)[number]) => (n.valor !== null ? `${formatCurrency(n.valor)}${n.semanasAtraso !== null ? ` · ${n.semanasAtraso} sem.` : ''}` : '—') },
            { chave: 'uso', titulo: 'Protesto', celular: 'campo', render: (n: (typeof d.notificacoes)[number]) => (n.usada ? 'Já usada' : n.valePara ? 'Disponível' : 'Depois da assinatura') },
          ]}
          linhas={d.notificacoes}
          chave={(n) => n.id}
          larguraMinima={520}
          acoes={(n) => (
            <div className="flex gap-[6px]">
              <Botao variante="secundaria" tamanho="sm" onClick={() => void protestoService.abrirNotificacao(n.id)}>Abrir</Botao>
              {pode && n.linkAssinatura && (
                <Botao variante="secundaria" tamanho="sm" onClick={() => window.open(n.linkAssinatura!, '_blank', 'noopener')}>Link de assinatura</Botao>
              )}
              {pode && n.situacao === 'aguardando_assinatura' && n.simulado && (
                <Botao variante="secundaria" tamanho="sm" disabled={!!ocupado} onClick={() => void acaoNotificacao(n.id, () => protestoService.simularAssinaturaNotificacao(n.id), 'Assinatura simulada.')}>Simular assinatura (homologação)</Botao>
              )}
              {pode && n.situacao === 'aguardando_assinatura' && (
                <Botao variante="perigo" tamanho="sm" carregando={ocupado === n.id} disabled={!!ocupado} onClick={() => void acaoNotificacao(n.id, () => protestoService.cancelarNotificacao(n.id), 'Notificação cancelada.')}>Cancelar</Botao>
              )}
              {pode && n.situacao === 'assinada' && !n.enviadaEm && (
                <Botao variante="secundaria" tamanho="sm" onClick={() => setEnviando(n)}>Registrar envio</Botao>
              )}
              {pode && n.valePara && !n.usada && av.disponivel && !temAndamento && (
                <Botao variante="primaria" tamanho="sm" carregando={preparando === n.id} disabled={!!preparando} onClick={() => void preparar(n.id)}>Preparar protesto</Botao>
              )}
            </div>
          )}
        />
      )}
      {d.protestos.map((p) => <CartaoProtesto key={p.id} p={p} onMudou={atualizar} />)}
      {registrando && <ModalNotificacao contratoId={contratoId} numero={numero} onClose={() => setRegistrando(false)} onFeito={atualizar} />}
      {gerando && <ModalGerarNotificacao contratoId={contratoId} numero={numero} onClose={() => setGerando(false)} onFeito={atualizar} />}
      {enviando && <ModalEnvio n={enviando} onClose={() => setEnviando(null)} onFeito={atualizar} />}
    </Bloco>
  );
}
