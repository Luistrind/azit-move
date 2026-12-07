import { formatCurrency, numeroPorExtenso, valorPorExtenso } from '@azit/utils';
import { esc, pagina } from '../dossie/dossie-html';

// Notificação extrajudicial GERADA pelo sistema (doc 02 §35.1, F2 — Luís 07/12).
// O texto é o da notificação que a Azit usou em 30/11 (Elizabete), com as
// cláusulas apontadas para onde o contrato trata de cada assunto — nunca
// digitadas pelo operador:
//   3.2 condições de pagamento (as parcelas) · 3.6 penalidades por atraso
//   8.1 caracterização da inadimplência · 8.3 bloqueio e retomada
//   8.4 vencimento antecipado · 8.4.1 cláusula resolutiva (rescisão)
//   12.1 multa por descumprimento · 12.3 atraso na devolução do veículo
// Placeholder funcional (Regra 12): a advogada valida o texto; trocar aqui.
// Só desenha: todo número vem do service.

export const CLAUSULAS_NOTIFICACAO = {
  parcelas: '3.2',
  encargos: '3.6',
  inadimplencia: '8.1',
  bloqueioRetomada: '8.3',
  vencimentoAntecipado: '8.4',
  resolucao: '8.4.1',
  penalidades: ['12.1', '12.3'],
} as const;

// Dados da notificante — os mesmos da qualificação do VENDEDOR no contrato padrão.
export const NOTIFICANTE = {
  nome: 'AZIT COMÉRCIO DE VEÍCULOS LTDA',
  cnpj: '57.265.780/0001-19',
  endereco: 'Rua José Machado, nº 103, Tabuazeiro, Vitória/ES, CEP 29043-540',
  enderecoCurto: 'Rua José Machado, nº 103, Tabuazeiro, Vitória/ES',
  telefone: '(27) 99288-5193',
  email: 'contato@azitmove.com.br',
};

export interface DadosNotificacao {
  data: string; // "7 de dezembro de 2026"
  notificado: string; // qualificação completa (padrão do contrato)
  contrato: { numero: string; dataExtenso: string };
  veiculo: { descricao: string; marcaModelo: string; placa: string; cor: string; anoModelo: string; renavam: string; chassi: string };
  semanasAtraso: number;
  debito: number; // centavos: parcelas do carro vencidas + encargo, no dia
}

const CSS_NOTIF = `
.notif{font-size:12px;line-height:1.55;text-align:justify}
.notif h1{text-align:center;font-size:17px;margin:0}
.notif .assunto-tit{text-align:center;font-weight:700;margin:2px 0 16px;font-size:12.5px}
.notif .local{text-align:right;margin:0 0 14px}
.notif p{margin:0 0 9px}
.notif .sec{font-weight:700;margin:14px 0 6px}
.notif table.veic{width:auto;border-collapse:collapse;margin:4px 0 10px 18px}
.notif table.veic td{padding:1px 14px 1px 0;vertical-align:top;border:0}
.notif table.veic td:first-child{font-weight:600;white-space:nowrap}
.notif .fecho{margin-top:22px}
.notif .assina{margin-top:34px;line-height:1.45}
`;

// "06 (seis) semanas" — semana é feminino: um→uma, dois→duas.
function semanas(n: number): string {
  const extenso = numeroPorExtenso(n).replace(/\bum\b/g, 'uma').replace(/\bdois\b/g, 'duas');
  return `${String(n).padStart(2, '0')} (${extenso}) semana${n === 1 ? '' : 's'}`;
}

export function htmlNotificacao(d: DadosNotificacao): string {
  const c = CLAUSULAS_NOTIFICACAO;
  const v = d.veiculo;
  const contratoNome = `Contrato de Promessa de Compra e Venda de Veículo Automotor nº ${esc(d.contrato.numero)}`;
  const corpo = `
<div class="notif">
  <h1>NOTIFICAÇÃO EXTRAJUDICIAL</h1>
  <div class="assunto-tit">INADIMPLÊNCIA, BLOQUEIO E RETOMADA DE VEÍCULO</div>
  <p class="local">Vitória/ES, ${esc(d.data)}.</p>

  <p><b>NOTIFICANTE:</b> <b>${esc(NOTIFICANTE.nome)}</b>, inscrita no CNPJ sob o nº ${esc(NOTIFICANTE.cnpj)}, com sede na ${esc(NOTIFICANTE.endereco)}, telefone ${esc(NOTIFICANTE.telefone)} e e-mail ${esc(NOTIFICANTE.email)}.</p>
  <p><b>NOTIFICADO(A):</b> ${esc(d.notificado)}, doravante denominado(a) simplesmente "COMPRADOR(A)".</p>
  <p><b>ASSUNTO:</b> Bloqueio e retomada do veículo <b>${esc(v.descricao)}</b>, placa <b>${esc(v.placa)}</b>.</p>

  <p>Prezado(a) Senhor(a),</p>
  <p>A <b>${esc(NOTIFICANTE.nome)}</b>, na qualidade de NOTIFICANTE, vem, por meio desta, apresentar a presente NOTIFICAÇÃO EXTRAJUDICIAL, com fundamento nas disposições contratuais pactuadas entre as partes, pelos motivos a seguir expostos:</p>

  <div class="sec">1. DO CONTRATO</div>
  <p>Considerando que, em ${esc(d.contrato.dataExtenso)}, foi firmado entre as partes o ${contratoNome}, referente ao veículo abaixo identificado:</p>
  <table class="veic"><tbody>
    <tr><td>Marca/Modelo:</td><td>${esc(v.marcaModelo)}</td></tr>
    <tr><td>Placa:</td><td>${esc(v.placa)}</td></tr>
    <tr><td>Cor:</td><td>${esc(v.cor)}</td></tr>
    <tr><td>Ano/Modelo:</td><td>${esc(v.anoModelo)}</td></tr>
    <tr><td>Renavam:</td><td>${esc(v.renavam)}</td></tr>
    <tr><td>Chassi:</td><td>${esc(v.chassi)}</td></tr>
  </tbody></table>

  <div class="sec">2. DA INADIMPLÊNCIA</div>
  <p>Considerando que o(a) COMPRADOR(A) encontra-se em atraso há ${semanas(d.semanasAtraso)} no pagamento das parcelas pactuadas na Cláusula ${c.parcelas} do referido contrato, totalizando, até a presente data, um débito atualizado de <b>${formatCurrency(d.debito)}</b> (${esc(valorPorExtenso(d.debito))}), já acrescido da multa e dos juros de mora previstos na Cláusula ${c.encargos}.</p>
  <p>Considerando que a referida inadimplência caracteriza o descumprimento das obrigações contratuais, conforme previsto na Cláusula ${c.inadimplencia}, podendo ensejar o vencimento antecipado da dívida, a rescisão contratual e a retomada do bem, nos termos das Cláusulas ${c.vencimentoAntecipado} e ${c.resolucao}, observadas as disposições contratuais e legais aplicáveis.</p>

  <div class="sec">3. DA RESCISÃO E DEVOLUÇÃO DO VEÍCULO</div>
  <p>Considerando os fatos acima expostos e as notificações anteriormente encaminhadas, quando aplicáveis, o(a) COMPRADOR(A) fica formalmente cientificado(a) acerca da rescisão do ${contratoNome}, firmado em ${esc(d.contrato.dataExtenso)}, nos termos da Cláusula ${c.resolucao}.</p>
  <p>Dessa forma, fica solicitado que o(a) COMPRADOR(A) providencie a devolução voluntária do veículo ${esc(v.descricao)}, placa ${esc(v.placa)}, no prazo improrrogável de <b>48 (quarenta e oito) horas</b>, contadas do recebimento desta notificação, em local previamente acordado com a NOTIFICANTE.</p>

  <div class="sec">4. DO BLOQUEIO E DA RETOMADA DO BEM</div>
  <p>O(A) COMPRADOR(A) fica formalmente cientificado(a) de que, diante do inadimplemento e conforme a Cláusula ${c.bloqueioRetomada} do contrato, a NOTIFICANTE poderá adotar as providências previstas para bloqueio remoto e retomada do veículo.</p>
  <p>O descumprimento do prazo de 48 (quarenta e oito) horas poderá ensejar a adoção das medidas cabíveis para recuperação do bem, inclusive por meio judicial, quando necessário.</p>
  <p>Fica ainda o(a) COMPRADOR(A) ciente da incidência das penalidades contratuais previstas nas Cláusulas ${c.penalidades.join(' e ')}, observados os respectivos requisitos de aplicação.</p>

  <div class="sec">5. DAS MEDIDAS CABÍVEIS</div>
  <p>Por fim, caso não haja o cumprimento da presente notificação no prazo estipulado, a NOTIFICANTE poderá adotar as medidas judiciais e extrajudiciais cabíveis para a proteção de seus direitos, incluindo a recuperação do veículo e a cobrança dos valores pendentes, encargos contratuais, eventuais perdas e danos, custas processuais e honorários advocatícios, quando legalmente cabíveis.</p>
  <p>Poderão ainda ser adotadas as providências legalmente permitidas para inscrição do débito nos órgãos de proteção ao crédito (SPC/SERASA) e protesto dos títulos em aberto, observados os requisitos legais aplicáveis.</p>
  <p>Sem mais para o momento, aguardamos o cumprimento das obrigações e a regularização da situação apresentada.</p>

  <p class="fecho">Atenciosamente,</p>
  <div class="assina">
    <b>${esc(NOTIFICANTE.nome)}</b><br>
    CNPJ: ${esc(NOTIFICANTE.cnpj)}<br>
    ${esc(NOTIFICANTE.enderecoCurto)}<br>
    Telefone: ${esc(NOTIFICANTE.telefone)}<br>
    E-mail: ${esc(NOTIFICANTE.email)}
  </div>
</div>`;
  return pagina(corpo, `Notificação extrajudicial — contrato ${d.contrato.numero}`).replace('</style>', `${CSS_NOTIF}</style>`);
}
