import { api } from '../lib/api';
import type { AlertaPreparacao } from './ativo.service';

// Bloco 7 — funil de originação nativa. Valores em centavos.
export interface AtivoDisponivel {
  id: string;
  descricao: string;
  placa: string | null;
  valorVenda: number | null;
  pacoteOfertaId: string | null;
  ofertaFixaId?: string | null; // campanha vinculada no cadastro (doc 02 §4-A.3)
  marca?: string | null;
  modelo?: string | null;
  status?: string;
  // Em preparação (doc 02 §25.8): o que falta — o carro já simula, com o alerta.
  preparacao?: AlertaPreparacao | null;
}

// Simulação V3 (Doc 2 §4-A.2): prazo em MESES + frequência; ofertas fixas/padrão/
// personalizadas. Visão comercial — sem termos internos (CI/CR/TR).
export interface OfertaSimulada {
  id: string;
  tipo: 'oferta_fixa' | 'padrao' | 'personalizada';
  valorEntrada: number;
  entradaParcelada: boolean;
  prazoMeses: number | null;
  frequencia: 'mensal' | 'quinzenal' | 'semanal';
  valorParcela: number;
  numeroParcelas: number;
  selecionada: boolean;
  foraParametro?: boolean;
  foraParametroMotivo?: string | null;
  // Campanha (doc 02 §4-A.3): nome e, no molde semanas iniciais, as N
  // primeiras semanas no valor fixo — valorParcela é a parcela que vem DEPOIS.
  campanha?: { id: string; nome: string; molde: 'parcela_fixa' | 'semanas_iniciais' } | null;
  semanasIniciais?: number | null;
  valorSemanaInicial?: number | null;
}

// Veículo de REFERÊNCIA (doc 02 §31.1): descrição com preço FIPE, sem ativo.
export interface ReferenciaVeiculo {
  id: string;
  marca: string;
  modelo: string;
  anoModelo: number;
  combustivel: string | null;
  fipeCodigo: string | null;
  valorFipe: number;
  fipeReferencia: string;
  consultadoEm: string;
  rotulo: string;
}
export interface ItemFipe { codigo: string; nome: string }

// Lista de espera (doc 02 §31.3): proposta aprovada por referência, sem carro.
export interface PropostaEspera {
  id: string;
  titular: { id: string; nome: string; cpfCnpj: string; whatsapp: string | null };
  referencia: ReferenciaVeiculo | null;
  ativo: { id: string; descricao: string; placa: string | null; rotulo: string; valorVenda: number | null } | null;
  valorEntrada: number;
  valorParcela: number;
  numeroParcelas: number;
  prazoMeses: number | null;
  frequencia: string | null;
  foraParametro: boolean;
  analiseId: string | null;
  aprovadaEm: string | null;
  validaAte: string | null;
  diasRestantes: number | null;
  situacao: 'na_fila' | 'em_conferencia' | 'pronta' | 'expirada';
  situacaoRotulo: string;
  veiculoAtribuidoEm: string | null;
  veiculoConferidoEm: string | null;
  ajuste: AjusteVeiculo | null;
  // Pedido de confirmação do veículo na Central (doc 02 §31.7).
  pedidoAprovacaoId?: string | null;
  // Carro atribuído ainda em preparação (doc 02 §25.8).
  preparacaoVeiculo?: AlertaPreparacao | null;
}
export interface AjusteVeiculo {
  ativoId: string;
  ativoRotulo: string;
  baseRotulo?: string;
  numeroParcelasAprovado?: number;
  motivo?: string;
  motivoTexto?: string | null;
  aprovacaoId?: string;
  status?: 'pendente' | 'aprovada' | 'reprovada' | 'cancelada';
  valorAvista: number;
  valorFipeReferencia: number | null;
  parcelaBase: number;
  adicionalProtecao: number;
  valorParcela: number;
  parcelaAprovada: number;
  numeroParcelas: number;
  foraParametro: boolean;
  foraParametroMotivo: string | null;
  camada1Renovada: string | null;
  calculadoEm: string;
}

export interface SimulacaoResultado {
  id: string;
  status: string;
  validaAte: string | null;
  leadId?: string | null;
  cliente?: { nome: string; cpf: string | null; telefone: string | null; titularId: string | null } | null; // cpf null: lead do WhatsApp sem CPF (doc 02 §34.5)
  propostaId?: string | null;
  ativo: { id: string; descricao: string; placa: string | null } | null;
  referencia?: ReferenciaVeiculo | null;
  valorAvista: number;
  valorAvistaManual: boolean;
  avisoDivergencia: string | null;
  ofertas: OfertaSimulada[];
}

export interface PropostaResumo {
  id: string;
  status: string;
  modalidade: string;
  titular: string;
  ativo: string;
  porReferencia?: boolean;
  valorEntrada: number;
  valorParcela: number;
  numeroParcelas: number;
  prazoSemanas: number;
  // Campanha com semanas iniciais (doc 02 §4-A.3).
  semanasIniciais?: number | null;
  valorSemanaInicial?: number | null;
  contratoGeradoId: string | null;
  createdAt: string;
}

export interface PropostaDetalhe {
  id: string;
  status: string;
  modalidade: string;
  // Doc 02 §31: ativo OU referência; `veiculo` é o rótulo único para as telas.
  ativo: { id: string; descricao: string; placa: string | null; rotulo: string } | null;
  referencia?: ReferenciaVeiculo | null;
  veiculo: string;
  veiculoAtribuidoEm?: string | null;
  veiculoConferidoEm?: string | null;
  ajusteVeiculo?: AjusteVeiculo | null;
  // Confirmação do veículo antes do contrato — fluxo único (doc 02 §31.7).
  situacaoVeiculo?: 'aguardando_confirmacao' | 'aguardando_aprovacao' | 'confirmado';
  situacaoVeiculoRotulo?: string;
  veiculoReservado?: boolean;
  pedidoVeiculo?: { aprovacaoId: string; pedidoEm: string; motivo: string | null } | null;
  // Carro ainda em preparação (doc 02 §25.8): alerta e trava da formalização (motivo).
  preparacaoVeiculo?: AlertaPreparacao | null;
  titular: { id: string; nome: string; cpfCnpj: string; whatsapp: string };
  // Campanha de origem (doc 02 §4-A.3) e semanas iniciais no valor fixo.
  campanha?: { id: string; nome: string } | null;
  semanasIniciais?: number | null;
  valorSemanaInicial?: number | null;
  valorEntrada: number;
  valorParcela: number;
  numeroParcelas: number;
  prazoSemanas: number;
  contratoGeradoId: string | null;
  // Trilha única (doc 02 §14, 2026-08-15): com análise aberta, o parecer legado sai da tela.
  analiseCadastro?: { id: string; status: string } | null;
  foraParametro?: boolean;
  aprovacaoForaParametro?: string | null;
  papeis: { id: string; papel: string; titular: { id: string; nome: string; cpfCnpj: string } }[];
  documentos: { id: string; tipo: string; titularId: string; arquivoRef: string }[];
  parecer: { resultado: string; exigeGarantidor: boolean; motivoReprovacao: string | null; motivosRessalva: string[]; observacao: string | null } | null;
  documentosObrigatorios: string[];
  pendenciasDocumentos: { titularId: string; papel: string; nome: string; faltando: string[] }[];
  documentosCompletos: boolean;
  itens: { id: string; produtoId: string | null; nome: string; natureza: string; apartado: boolean; credor: string; valor: number; periodicidade: string | null }[];
  // Jornada do atendimento (doc 02 §20)
  camada1?: string | null; // aprovado | reprovado | indisponivel — neutro p/ operador
  planoProtecao?: string;
  adicionalProtecao?: number;
  rendaDeclarada?: number | null;
  parecerOperador?: string | null;
}

export interface OpcaoProtecao {
  plano: string;
  nome: string;
  cobertura: string | null;
  adicionalPorPeriodo: number; // centavos, na frequência do contrato
  parcelaResultante: number;
  atual: boolean;
}

export interface Cadastro {
  nome: string;
  tipoPessoa?: 'pf' | 'pj';
  cpfCnpj: string;
  whatsapp: string;
  email?: string;
  rg?: string;
  estadoCivil?: string;
  profissao?: string;
  endereco?: string;
  bairro?: string;
  cidade?: string;
  estado?: string;
  cep?: string;
}

export interface SimulacaoResumo {
  id: string;
  cliente: string;
  ativo: string;
  valorAvista: number;
  valorEntrada: number;
  status: string;
  validaAte: string | null;
  ofertaEscolhida: {
    valorParcela: number;
    numeroParcelas: number;
    frequencia: string;
    prazoMeses: number | null;
    semanasIniciais?: number | null;
    valorSemanaInicial?: number | null;
  } | null;
  propostaId: string | null;
  propostaStatus: string | null;
}

// Assinatura digital ZapSign F1 (doc 02 §21).
export interface AssinaturaDigitalStatus {
  existe: boolean;
  disponivel: boolean;
  id?: string;
  status?: string; // enviado | parcialmente_assinado | assinado | recusado | cancelado
  simulado?: boolean;
  motivoRecusa?: string | null;
  pdfDisponivel?: boolean;
  enviadoEm?: string;
  concluidoEm?: string | null;
  signatarios?: { papel: string; nome: string; signUrl: string; visualizouEm: string | null; assinouEm: string | null }[];
}

export const originacaoService = {
  // Carros que podem ser oferecidos na simulação/proposta (doc 02 §25.8):
  // Disponível + Em preparação (este com o alerta). A troca de veículo da
  // novação continua em ativosDisponiveis (só Disponível).
  async ativosOfereciveis(): Promise<AtivoDisponivel[]> {
    const { data } = await api.get('/api/v1/ativos', { params: { oferecivel: 'true', limit: 100 } });
    return data.data;
  },
  async ativosDisponiveis(): Promise<AtivoDisponivel[]> {
    const { data } = await api.get('/api/v1/ativos', { params: { status: 'disponivel', limit: 100 } });
    return data.data;
  },
  async criarLead(body: { nome: string; cpf?: string; telefone: string; canalOrigem: string }): Promise<{ tipo: string; lead?: { id: string }; titular?: { nome: string } }> {
    const { data } = await api.post('/api/v1/leads', body);
    return data;
  },
  // CPF do lead registrado sem ele (Conversas, doc 02 §34.5): exigido para simular.
  async informarCpfLead(leadId: string, cpf: string): Promise<{ tipo: 'lead' | 'titular'; lead?: { id: string }; titular?: { id: string; nome: string } }> {
    const { data } = await api.patch(`/api/v1/leads/${leadId}/cpf`, { cpf });
    return data;
  },
  async detalheSimulacao(id: string): Promise<SimulacaoResultado> {
    const { data } = await api.get<SimulacaoResultado>(`/api/v1/simulacoes/${id}`);
    return data;
  },
  async simular(body: { ativoId?: string; referencia?: { codigoMarca: string; codigoModelo: string; ano: string }; valorAvista?: number; leadId?: string; titularId?: string }): Promise<SimulacaoResultado> {
    const { data } = await api.post('/api/v1/simulacoes', body);
    return data;
  },
  // Busca na FIPE para o veículo de referência (doc 02 §31.1).
  // Lista curta do balcão (decisão Luís 03/11): modelos de trabalho + anos reunidos.
  async fipeModelosTrabalho(): Promise<{ chave: string; rotulo: string; detalhe: string; codigoMarca: string }[]> {
    const { data } = await api.get('/api/v1/fipe/modelos-trabalho');
    return data;
  },
  async fipeAnosTrabalho(chave: string): Promise<(ItemFipe & { codigoModelo: string; versao: string })[]> {
    const { data } = await api.get(`/api/v1/fipe/modelos-trabalho/${chave}/anos`);
    return data;
  },
  async fipeMarcas(): Promise<ItemFipe[]> {
    const { data } = await api.get('/api/v1/fipe/marcas');
    return data;
  },
  async fipeModelos(marca: string): Promise<ItemFipe[]> {
    const { data } = await api.get('/api/v1/fipe/modelos', { params: { marca } });
    return data;
  },
  async fipeAnos(marca: string, modelo: string): Promise<ItemFipe[]> {
    const { data } = await api.get('/api/v1/fipe/anos', { params: { marca, modelo } });
    return data;
  },
  // Lista de espera (doc 02 §31.3–29.4).
  async listaEspera(): Promise<PropostaEspera[]> {
    const { data } = await api.get('/api/v1/propostas/lista-espera');
    return data;
  },
  // Confirmação do veículo (doc 02 §31.7): mesmo carro e preço confirma direto;
  // outro carro pede aprovação na Central (motivo obrigatório).
  async confirmarVeiculo(propostaId: string, body: { ativoId: string; motivo?: string; motivoTexto?: string }): Promise<PropostaDetalhe> {
    const { data } = await api.post(`/api/v1/propostas/${propostaId}/confirmar-veiculo`, body);
    return data;
  },
  async cancelarPedidoVeiculo(propostaId: string): Promise<PropostaDetalhe> {
    const { data } = await api.post(`/api/v1/propostas/${propostaId}/cancelar-pedido-veiculo`);
    return data;
  },
  // Tela 3 — cenário personalizado (bloqueios de entrada/prazo no backend).
  async simularOpcao(
    simulacaoId: string,
    body: {
      valorEntrada: number;
      prazoMeses: number;
      frequencia: 'mensal' | 'quinzenal' | 'semanal';
      entradaParcelada?: boolean;
      ofertaFixaId?: string; // campanha de semanas iniciais em outro prazo
    },
  ): Promise<SimulacaoResultado> {
    const { data } = await api.post(`/api/v1/simulacoes/${simulacaoId}/opcoes`, body);
    return data;
  },
  async apresentarSimulacao(simulacaoId: string): Promise<void> {
    await api.post(`/api/v1/simulacoes/${simulacaoId}/apresentar`);
  },
  async selecionarOferta(simulacaoId: string, ofertaId: string): Promise<void> {
    await api.post(`/api/v1/simulacoes/${simulacaoId}/selecionar`, { ofertaId });
  },
  async criarProposta(body: { simulacaoId: string; modalidade?: string; comprador?: Cadastro }): Promise<PropostaDetalhe> {
    const { data } = await api.post('/api/v1/propostas', body);
    return data;
  },
  async listarPropostas(): Promise<PropostaResumo[]> {
    const { data } = await api.get('/api/v1/propostas');
    return data;
  },
  async listarSimulacoes(): Promise<SimulacaoResumo[]> {
    const { data } = await api.get('/api/v1/simulacoes');
    return data;
  },
  async detalheProposta(id: string): Promise<PropostaDetalhe> {
    const { data } = await api.get(`/api/v1/propostas/${id}`);
    return data;
  },
  async patchStatus(id: string, status: string): Promise<PropostaDetalhe> {
    const { data } = await api.patch(`/api/v1/propostas/${id}/status`, { status });
    return data;
  },
  async adicionarVinculo(id: string, papel: string, titular: Cadastro): Promise<PropostaDetalhe> {
    const { data } = await api.post(`/api/v1/propostas/${id}/vinculos`, { papel, titular });
    return data;
  },
  async adicionarProduto(id: string, produtoId: string): Promise<PropostaDetalhe> {
    const { data } = await api.post(`/api/v1/propostas/${id}/produtos`, { produtoId });
    return data;
  },
  async removerProduto(id: string, itemId: string): Promise<PropostaDetalhe> {
    const { data } = await api.delete(`/api/v1/propostas/${id}/produtos/${itemId}`);
    return data;
  },
  async anexarDocumento(id: string, titularId: string, tipo: string, arquivo?: { nome: string; conteudo: string }): Promise<PropostaDetalhe> {
    const { data } = await api.post(`/api/v1/propostas/${id}/documentos`, {
      titularId, tipo, arquivoNome: arquivo?.nome, arquivoConteudo: arquivo?.conteudo,
    });
    return data;
  },
  // Remove documento anexado por engano (fase de anexo — 14/09).
  async removerDocumento(propostaId: string, docId: string): Promise<PropostaDetalhe> {
    const { data } = await api.delete(`/api/v1/propostas/${propostaId}/documentos/${docId}`);
    return data;
  },
  async baixarDocumento(docId: string, nome: string): Promise<void> {
    const resp = await api.get(`/api/v1/propostas/documentos/${docId}/download`, { responseType: 'blob' });
    const url = URL.createObjectURL(resp.data as Blob);
    const a = document.createElement('a');
    a.href = url; a.download = nome; a.click();
    URL.revokeObjectURL(url);
  },
  async registrarParecer(id: string, body: { resultado: string; motivoReprovacao?: string; motivosRessalva?: string[]; observacao?: string; exigeGarantidor?: boolean }): Promise<PropostaDetalhe> {
    const { data } = await api.post(`/api/v1/propostas/${id}/parecer`, body);
    return data;
  },
  async solicitarAprovacaoForaParametro(id: string): Promise<{ id: string; status: string }> {
    const { data } = await api.post(`/api/v1/propostas/${id}/solicitar-aprovacao-fora-parametro`);
    return data;
  },
  async formalizar(id: string, dataPrimeiraParcela?: string, dataPrevistaAtivacao?: string): Promise<{ contratoId: string; numero: string; status: string; documento: string }> {
    const { data } = await api.post(`/api/v1/propostas/${id}/formalizar`, {
      ...(dataPrimeiraParcela ? { dataPrimeiraParcela } : {}),
      ...(dataPrevistaAtivacao ? { dataPrevistaAtivacao } : {}),
    });
    return data;
  },
  // Jornada do atendimento (doc 02 §20): upsell da proteção e envio à análise.
  async protecaoOpcoes(propostaId: string): Promise<{ disponivel: boolean; planoAtual: string; frequencia?: string; opcoes: OpcaoProtecao[] }> {
    const { data } = await api.get(`/api/v1/propostas/${propostaId}/protecao-opcoes`);
    return data;
  },
  async escolherProtecao(propostaId: string, plano: string): Promise<PropostaDetalhe> {
    const { data } = await api.post(`/api/v1/propostas/${propostaId}/protecao`, { plano });
    return data;
  },
  async enviarParaAnalise(propostaId: string, body: { rendaDeclarada?: number; parecerOperador?: string }): Promise<PropostaDetalhe> {
    const { data } = await api.post(`/api/v1/propostas/${propostaId}/enviar-analise`, body);
    return data;
  },
  async statusContrato(contratoId: string): Promise<{
    status: string; numero: string; entrada: number; entradaAVista: number; entradaParcelada: boolean;
    assinadoTitular: boolean; assinadoAzit: boolean; ambasAssinaturas: boolean; cronogramaGerado: boolean;
  }> {
    const { data } = await api.get(`/api/v1/contratos/${contratoId}/status-formalizacao`);
    return data;
  },
  async statusPacote(propostaId: string): Promise<{
    propostaId: string; ancoraId: string | null; entrada: number; entradaAVista: number; entradaParcelada: boolean;
    todasAssinaturas: boolean; cronogramaGerado: boolean;
    // Cobrança da entrada emitida (doc 02 §4-A.3, 14/12): link do Asaas e, no cartão, parcelas e total.
    entradaCobranca?: EntradaCobrancaEmitida | null;
    contratos: { id: string; numero: string; descricao: string; status: string; entrada: number; entradaAVista: number; entradaParcelada: boolean; ancora: boolean; assinadoTitular: boolean; assinadoAzit: boolean; ambasAssinaturas: boolean; cronogramaGerado: boolean }[];
    // Contratos de formalizações anteriores cancelados — fora do pacote vivo (27/10).
    contratosCancelados?: { id: string; numero: string; canceladoEm: string | null }[];
  }> {
    const { data } = await api.get(`/api/v1/propostas/${propostaId}/status-pacote`);
    return data;
  },
  // Assinatura digital ZapSign F1 (doc 02 §21).
  async enviarAssinaturaDigital(contratoId: string): Promise<AssinaturaDigitalStatus> {
    const { data } = await api.post(`/api/v1/contratos/${contratoId}/assinatura-digital`, {});
    return data;
  },
  async statusAssinaturaDigital(contratoId: string): Promise<AssinaturaDigitalStatus> {
    const { data } = await api.get(`/api/v1/contratos/${contratoId}/assinatura-digital`);
    return data;
  },
  async baixarPdfAssinado(contratoId: string): Promise<void> {
    const resp = await api.get(`/api/v1/contratos/${contratoId}/assinatura-digital/pdf`, { responseType: 'blob' });
    const url = URL.createObjectURL(resp.data as Blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'contrato-assinado.pdf'; a.click();
    URL.revokeObjectURL(url);
  },
  async simularAssinaturaDigital(contratoId: string): Promise<AssinaturaDigitalStatus> {
    const { data } = await api.post(`/api/v1/dev/simular-assinatura-digital/${contratoId}`, {});
    return data;
  },
  // Mock de assinatura removido em 18/08 (doc 02 §21) — assinatura é só ZapSign.
  // Forma da cobrança da entrada (doc 02 §4-A.3, 14/12): Pix (padrão) ou cartão em 1× a 12×.
  // Entrada dividida (doc 02 §4-A.3, 16/12): forma DIVIDIDA + valorCartao (centavos).
  async ativar(contratoId: string, forma: { forma?: 'PIX' | 'CARTAO' | 'DIVIDIDA'; parcelas?: number; valorCartao?: number } = {}): Promise<{ status: string; entrada: number; entradaAVista: number; cobranca: { id: string; link?: string | null } | null }> {
    const { data } = await api.post(`/api/v1/contratos/${contratoId}/ativar`, forma);
    return data;
  },
  // Gera de novo o Pix do restante da entrada dividida (cartão já aprovado).
  async gerarPixRestanteEntrada(contratoId: string): Promise<{ valorPix: number; vencimento: string; link: string | null }> {
    const { data } = await api.post(`/api/v1/contratos/${contratoId}/entrada/pix-restante`);
    return data;
  },
  // Entrada paga FORA da cobrança do sistema (doc 02 §4-A.3, 10/12): as compras
  // pagas no Asaas com o CPF do titular e o registro da escolhida como entrada.
  async entradaPagaForaCandidatas(contratoId: string): Promise<CandidatasEntradaPagaFora> {
    const { data } = await api.get(`/api/v1/contratos/${contratoId}/entrada-paga-fora`);
    return data;
  },
  async registrarEntradaPagaFora(contratoId: string, compra: string): Promise<{ status: string; totalPago: number; acrescimo: number; parcelas: number }> {
    const { data } = await api.post(`/api/v1/contratos/${contratoId}/entrada-paga-fora`, { compra });
    return data;
  },
  async simularPagamentoAtivacao(contratoId: string): Promise<{ status: string }> {
    const { data } = await api.post(`/api/v1/dev/simular-pagamento-ativacao/${contratoId}`, {});
    return data;
  },
};

export interface ParcelaCompraAsaas {
  pagamentoId: string;
  numero: number;
  valor: number; // centavos
  valorLiquido: number | null;
  vencimento: string;
  previsaoCredito: string | null;
  creditadoEm: string | null;
  situacao: 'confirmado' | 'creditado' | 'estornado';
  statusAsaas: string;
}
export interface CompraAsaasCandidata {
  chave: string;
  parcelamento: boolean;
  forma: string | null;
  descricao: string | null;
  linkFatura: string | null;
  pagoEm: string | null;
  total: number;
  parcelas: ParcelaCompraAsaas[];
  valida: boolean;
  motivo: string | null;
  acrescimo: number;
}
export interface CandidatasEntradaPagaFora {
  contratoId: string;
  numero: string;
  titular: string;
  entradaCobrada: number;
  ambienteAsaas: string;
  compras: CompraAsaasCandidata[];
}

export interface EntradaCobrancaEmitida {
  link: string | null; // página do Asaas da cobrança emitida (no dividido, a do cartão)
  forma: 'pix' | 'cartao' | 'dividida';
  parcelas: number | null;
  total: number | null; // centavos, com o acréscimo do cartão
  // Entrada dividida (doc 02 §4-A.3, 16/12): parte no cartão (face) e restante no Pix.
  valorCartao?: number | null;
  valorPix?: number | null;
  cartaoAprovadoEm?: string | null;
  pixGerado?: boolean;
  pixLink?: string | null;
}
