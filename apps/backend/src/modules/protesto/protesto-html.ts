import { formatCurrency } from '@azit/utils';
import { esc, marca, pagina } from '../dossie/dossie-html';

// Demonstrativo de débito para protesto (doc 02 §35.4), no padrão do que a
// advogada usou no protesto do João Gabriel. Só desenha: todo número vem do
// service (itens e atualização congelados no Protesto).

export interface DadosDemonstrativo {
  credor: { nome: string; cnpj: string };
  devedor: { nome: string; documento: string }; // "CPF 000.000.000-00"
  contrato: { numero: string; emissao: string; valorTotal: number; valorParcela: number; taxaMulta: number; taxaJuros: number };
  veiculo: string;
  notificacao: string; // data da notificação = corte (DD/MM/AAAA)
  itens: { item: string; vencimento: string; dias: number; valor: number }[];
  valor: number; // valor a protestar (face)
  vencimentoTitulo: string; // última parcela incluída
  atualizacao: { data: string; multa: number; atualizacao: number; total: number };
  localData: string; // "Vitória/ES, 1º de dezembro de 2026"
}

const CSS_DEMO = `
.demo h1{font-size:17px;letter-spacing:.02em;text-transform:uppercase;margin-bottom:12px}
.kv{width:100%;border-collapse:collapse;margin-bottom:14px}
.kv td{border:1px solid var(--border);padding:6px 9px;font-size:11px}
.kv td:first-child{width:34%;font-weight:700;background:var(--surface-input)}
.sec{font-size:11px;font-weight:800;margin:14px 0 6px;text-transform:uppercase;letter-spacing:.03em}
.grade td,.grade th{border:1px solid var(--border)}
.grade tfoot td{font-weight:800;background:var(--surface-input)}
.notas{margin-top:14px;font-size:10px;color:var(--text-secondary)}
.notas li{margin-bottom:3px}
.assina{margin-top:34px;text-align:center;font-size:11px}
.assina .linha{width:60%;margin:0 auto 4px;border-top:1px solid var(--text)}
`;

export function htmlDemonstrativo(d: DadosDemonstrativo): string {
  const linhas = d.itens
    .map((i, n) => `<tr><td class="num">${n + 1}</td><td class="item">${esc(i.item)}</td><td class="num">${esc(i.vencimento)}</td><td class="num r">${i.dias}</td><td class="num r">${formatCurrency(i.valor)}</td><td>Em aberto</td></tr>`)
    .join('');
  const pct = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  const corpo = `${marca(`emitido em ${d.atualizacao.data}`)}
<div class="demo">
  <h1>Demonstrativo de débito para protesto</h1>
  <table class="kv"><tbody>
    <tr><td>Credor</td><td>${esc(d.credor.nome)} – CNPJ ${esc(d.credor.cnpj)}</td></tr>
    <tr><td>Devedor</td><td>${esc(d.devedor.nome)} – ${esc(d.devedor.documento)}</td></tr>
    <tr><td>Título</td><td>Contrato de Promessa de Compra e Venda de Veículo Automotor com Reserva de Domínio nº ${esc(d.contrato.numero)}</td></tr>
    <tr><td>Veículo</td><td>${esc(d.veiculo)}</td></tr>
    <tr><td>Data de emissão</td><td>${esc(d.contrato.emissao)}</td></tr>
    <tr><td>Valor total do contrato (cl. 3.1)</td><td>${formatCurrency(d.contrato.valorTotal)}</td></tr>
    <tr><td>Valor da parcela (cl. 3.2)</td><td>${formatCurrency(d.contrato.valorParcela)}</td></tr>
    <tr><td>Notificação extrajudicial</td><td>${esc(d.notificacao)}</td></tr>
  </tbody></table>

  <div class="sec">A) Débito vencido até ${esc(d.notificacao)} — objeto do protesto</div>
  <table class="grade"><thead><tr><th>#</th><th>Item</th><th>Vencimento</th><th class="r">Dias de atraso</th><th class="r">Valor (R$)</th><th>Situação</th></tr></thead>
  <tbody>${linhas}</tbody>
  <tfoot><tr><td colspan="4">VALOR A PROTESTAR · vencimento do título ${esc(d.vencimentoTitulo)}</td><td class="num r">${formatCurrency(d.valor)}</td><td></td></tr></tfoot></table>

  <div class="sec">B) Atualização até ${esc(d.atualizacao.data)} (informativa)</div>
  <table class="kv"><tbody>
    <tr><td>Valor de face (A)</td><td>${formatCurrency(d.valor)}</td></tr>
    <tr><td>Multa de ${pct(d.contrato.taxaMulta)}% (cl. 3.6)</td><td>${formatCurrency(d.atualizacao.multa)}</td></tr>
    <tr><td>Juros de ${pct(d.contrato.taxaJuros)}% ao mês, pró-rata (cl. 3.6)</td><td>${formatCurrency(d.atualizacao.atualizacao)}</td></tr>
    <tr><td>Débito atualizado</td><td><b>${formatCurrency(d.atualizacao.total)}</b></td></tr>
  </tbody></table>

  <ul class="notas">
    <li>Protesta-se o valor de face do item A (${formatCurrency(d.valor)}), que soma as parcelas deste contrato vencidas até a data da notificação extrajudicial e ainda em aberto. A atualização do item B é informativa.</li>
    <li>Valores conferidos com o histórico de pagamentos do contrato emitido pelo sistema, que acompanha este demonstrativo.</li>
    <li>O que vencer depois de ${esc(d.notificacao)} não integra este protesto.</li>
  </ul>

  <p style="margin-top:18px">${esc(d.localData)}.</p>
  <div class="assina"><div class="linha"></div>${esc(d.credor.nome.toUpperCase())}<br>CNPJ ${esc(d.credor.cnpj)}</div>
</div>`;
  return pagina(corpo, `Demonstrativo de débito — contrato ${d.contrato.numero}`).replace('</style>', `${CSS_DEMO}</style>`);
}

// Página com a imagem do CRLV quando ele foi anexado como foto (doc 02 §35.5).
export function htmlImagemDocumento(titulo: string, dataUrl: string): string {
  return pagina(`<p class="tit">${esc(titulo)}</p><img src="${dataUrl}" style="max-width:100%;max-height:250mm;object-fit:contain">`, titulo);
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

// 'YYYY-MM-DD' → "1º de dezembro de 2026".
export function dataPorExtenso(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d === 1 ? '1º' : d} de ${MESES[m - 1]} de ${y}`;
}
