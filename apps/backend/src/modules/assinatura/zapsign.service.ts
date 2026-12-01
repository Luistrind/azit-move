import { Injectable, Logger } from '@nestjs/common';
import { IntegracoesService } from '../../modules/integracoes/integracoes.service';

// Provider ZapSign (doc 02 §21 — F1). "ZapSign executa, Azit controla": este
// serviço só conversa com a API; decisão e estado vivem no AssinaturaService.
// Chave de virada = credencial no ambiente: sem ZAPSIGN_API_TOKEN o provedor
// SIMULADO responde (placeholder Regra 12) e o mock por botão continua valendo.
// URL padrão = SANDBOX (sem validade jurídica); produção via ZAPSIGN_API_URL.

export interface SignatarioEntrada {
  papel: 'titular' | 'solidario' | 'garantidor' | 'testemunha1' | 'testemunha2' | 'azit';
  nome: string;
  cpf?: string;
  telefone?: string; // DDD+numero (sem código do país)
  email?: string;
  ordem: number; // 1 = assina primeiro
  // F1.1 (doc 02 §21): a ZapSign dispara o link por WhatsApp (consome créditos
  // de WhatsApp do plano). Sem telefone, cai no link manual do operador.
  envioWhatsapp?: boolean;
  // Qualificação exibida na ZapSign quando não é a do contrato (ex.: o
  // demonstrativo do protesto é assinado pela Azit como "credora" — §35.4).
  qualificacao?: string;
}

export interface SignatarioCriado {
  papel: string;
  nome: string;
  signerToken: string;
  signUrl: string;
}

export interface DocumentoCriado {
  simulado: boolean;
  docToken: string;
  signatarios: SignatarioCriado[];
}

@Injectable()
export class ZapSignService {
  private readonly logger = new Logger(ZapSignService.name);

  // Credencial EFETIVA via central de integrações (decisão 15/09): banco >
  // env, trocável pela tela Configurações > Integrações sem redeploy.
  constructor(private readonly integracoes: IntegracoesService) {}

  get configurado(): boolean {
    return !!this.integracoes.zapsign().apiToken;
  }

  private get baseUrl(): string {
    return this.integracoes.zapsign().apiUrl;
  }

  private get apiToken(): string {
    return this.integracoes.zapsign().apiToken;
  }

  // Cria o documento a partir do TEXTO do motor de templates (markdown_text —
  // a ZapSign monta o PDF; encaixe direto com o snapshot congelado).
  async criarDocumento(params: {
    nome: string;
    markdown: string;
    externalId: string; // contratoId — volta nos webhooks
    signatarios: SignatarioEntrada[];
  }): Promise<DocumentoCriado> {
    if (!this.configurado) return this.simulado(params);

    const ordenados = [...params.signatarios].sort((a, b) => a.ordem - b.ordem);
    const resp = await fetch(`${this.baseUrl}/docs/`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        name: params.nome,
        markdown_text: params.markdown,
        external_id: params.externalId,
        lang: 'pt-br',
        folder_path: '/contratos/',
        // Ordem: compradores → testemunhas → Azit (doc 02 §21 F1.1).
        signature_order_active: true,
        // E-mails da ZapSign desligados — o canal oficial é o WhatsApp (F1.1);
        // o link manual do operador permanece como fallback.
        disable_signer_emails: true,
        signers: this.signersApi(ordenados),
      }),
    });
    return this.lerCriado(resp, ordenados);
  }

  // Documento a partir de um PDF pronto (base64_pdf) — demonstrativo do protesto
  // (doc 02 §35.4): o sistema desenha o PDF; a ZapSign só colhe a assinatura.
  async criarDocumentoPdf(params: {
    nome: string;
    pdf: Buffer;
    externalId: string;
    pasta: string; // ex.: '/protestos/'
    signatarios: SignatarioEntrada[];
  }): Promise<DocumentoCriado> {
    if (!this.configurado) return this.simulado(params);
    const ordenados = [...params.signatarios].sort((a, b) => a.ordem - b.ordem);
    const resp = await fetch(`${this.baseUrl}/docs/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: params.nome,
        base64_pdf: params.pdf.toString('base64'),
        external_id: params.externalId,
        lang: 'pt-br',
        folder_path: params.pasta,
        signature_order_active: true,
        disable_signer_emails: true,
        signers: this.signersApi(ordenados),
      }),
    });
    return this.lerCriado(resp, ordenados);
  }

  private signersApi(ordenados: SignatarioEntrada[]) {
    return ordenados.map((s) => ({
      name: s.nome,
      ...(s.email ? { email: s.email } : { blank_email: true }),
      ...(s.telefone ? { phone_country: '55', phone_number: s.telefone } : { blank_phone: true }),
      // Placeholder F1: autenticação grátis — assinatura na tela + CPF.
      auth_mode: 'assinaturaTela',
      ...(s.cpf ? { require_cpf: true, cpf: s.cpf } : {}),
      qualification: s.qualificacao ??
        (s.papel === 'azit' ? 'vendedora'
        : s.papel.startsWith('testemunha') ? 'testemunha'
        : s.papel === 'garantidor' ? 'garantidor'
        : s.papel === 'solidario' ? 'comprador solidário'
        : 'comprador'),
      external_id: s.papel,
      order_group: s.ordem,
      send_automatic_email: false,
      // F1.1: disparo automático do link por WhatsApp pela ZapSign.
      send_automatic_whatsapp: !!(s.envioWhatsapp && s.telefone),
      lock_name: true,
    }));
  }

  private async lerCriado(resp: Response, ordenados: SignatarioEntrada[]): Promise<DocumentoCriado> {
    if (!resp.ok) {
      const corpo = await resp.text();
      throw new Error(`ZapSign respondeu HTTP ${resp.status}: ${corpo.slice(0, 300)}`);
    }
    const doc = (await resp.json()) as {
      token: string;
      signers: { token: string; sign_url: string; name: string; external_id?: string }[];
    };
    return {
      simulado: false,
      docToken: doc.token,
      signatarios: doc.signers.map((sg, i) => ({
        papel: sg.external_id || ordenados[i]?.papel || 'titular',
        nome: sg.name,
        signerToken: sg.token,
        signUrl: sg.sign_url,
      })),
    };
  }

  // Cancela (apaga) um documento ainda não assinado — usado no reenvio quando o
  // instrumento muda antes da assinatura (15/10). Simulado: no-op.
  async cancelarDocumento(docToken: string): Promise<void> {
    if (!this.configurado) return;
    const resp = await fetch(`${this.baseUrl}/docs/${docToken}/`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${this.apiToken}` },
    });
    if (!resp.ok && resp.status !== 404) {
      const corpo = await resp.text();
      throw new Error(`ZapSign respondeu HTTP ${resp.status} ao cancelar: ${corpo.slice(0, 200)}`);
    }
  }

  // Detalhe do documento — fonte dos links VÁLIDOS do arquivo (expiram em 60min).
  async detalharDocumento(docToken: string): Promise<{ status: string; signedFileUrl: string | null }> {
    if (!this.configurado) return { status: 'signed', signedFileUrl: null };
    const resp = await fetch(`${this.baseUrl}/docs/${docToken}/`, {
      headers: { Authorization: `Bearer ${this.apiToken}` },
    });
    if (!resp.ok) throw new Error(`ZapSign respondeu HTTP ${resp.status}`);
    const doc = (await resp.json()) as { status: string; signed_file: string | null };
    return { status: doc.status, signedFileUrl: doc.signed_file };
  }

  // Baixa o PDF assinado (o link expira em 60 minutos — gargalo G1 do desenho).
  async baixarArquivo(url: string): Promise<Buffer> {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Download do PDF assinado falhou: HTTP ${resp.status}`);
    return Buffer.from(await resp.arrayBuffer());
  }

  // Provedor simulado (dev/sem credencial): tokens determinísticos por contrato.
  private simulado(params: { externalId: string; signatarios: SignatarioEntrada[] }): DocumentoCriado {
    this.logger.warn('ZapSign SEM credenciais — documento SIMULADO (placeholder Regra 12)');
    const sufixo = params.externalId.slice(-6);
    return {
      simulado: true,
      docToken: `simdoc_${sufixo}`,
      signatarios: params.signatarios
        .sort((a, b) => a.ordem - b.ordem)
        .map((s) => ({
          papel: s.papel,
          nome: s.nome,
          signerToken: `sim_${s.papel}_${sufixo}`,
          signUrl: `https://sandbox.app.zapsign.com.br/verificar/sim_${s.papel}_${sufixo}`,
        })),
    };
  }
}
