import {
  PrismaClient,
  AreaSistema,
  RoleUsuario,
  TipoPessoa,
  TipoAtivo,
  OrigemAtivo,
  TipoCombustivel,
  StatusAtivo,
  TipoOrigemCapital,
  Periodicidade,
  ModeloInvestimento,
  NaturezaProduto,
  Credor,
} from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { gerarCronograma, centavosParaReaisString, DIA_MS } from '@azit/utils';
import { novoTokenFatura } from '../src/modules/cobranca/fatura-link';

// Seed (Doc 4 §7.4, Doc 7 itens 1.1 e 2.5). Idempotente via upsert.
// Banco guarda dinheiro em Decimal (reais); o domínio/API trafega centavos.
const prisma = new PrismaClient();

// Usuários (Doc 6 §5.2) — senha única azit123. O ADMIN é super-usuário (TODOS os
// papéis) para teste livre; os demais têm 1 papel cada para exercitar o RBAC.
const TODOS_PAPEIS: RoleUsuario[] = [
  RoleUsuario.ADMIN,
  RoleUsuario.DIRETOR,
  RoleUsuario.APROVADOR,
  RoleUsuario.OPERADOR,
  RoleUsuario.FINANCEIRO,
];
// (doc 06 v1.1 §2.3, 13/11/2026) Senha é reserva DESLIGADA por padrão; nos cinco
// usuários de teste o seed LIGA permiteSenha (homolog continua entrando com azit123).
// O Luís entra pelo Google: cadastro ADMIN SEM senha (o vínculo com a conta Google
// é pela parte local do e-mail — luis@azit.com.br ≡ luis@azitmove.com.br).
const USUARIOS: { nome: string; email: string; roles: RoleUsuario[]; permiteSenha: boolean }[] = [
  { nome: 'Luís', email: 'luis@azit.com.br', roles: [RoleUsuario.ADMIN, RoleUsuario.DIRETOR], permiteSenha: false },
  { nome: 'Administrador Azit', email: 'admin@azit.com.br', roles: TODOS_PAPEIS, permiteSenha: true },
  { nome: 'Diretoria Azit', email: 'diretor@azit.com.br', roles: [RoleUsuario.DIRETOR], permiteSenha: true },
  { nome: 'Aprovador Azit', email: 'aprovador@azit.com.br', roles: [RoleUsuario.APROVADOR], permiteSenha: true },
  { nome: 'Operador Azit', email: 'operador@azit.com.br', roles: [RoleUsuario.OPERADOR], permiteSenha: true },
  { nome: 'Financeiro Azit', email: 'financeiro@azit.com.br', roles: [RoleUsuario.FINANCEIRO], permiteSenha: true },
];

async function seedUsuarios() {
  const senhaHash = await bcrypt.hash('azit123', 12); // cost 12 (Doc 6 §2.1)
  for (const u of USUARIOS) {
    const usuario = await prisma.usuario.upsert({
      where: { email: u.email },
      update: { senhaHash: u.permiteSenha ? senhaHash : null, permiteSenha: u.permiteSenha, ativo: true, nome: u.nome },
      create: { nome: u.nome, email: u.email, senhaHash: u.permiteSenha ? senhaHash : null, permiteSenha: u.permiteSenha },
    });
    for (const role of u.roles) {
      await prisma.usuarioRole.upsert({
        where: { usuarioId_role: { usuarioId: usuario.id, role } },
        update: {},
        create: { usuarioId: usuario.id, role },
      });
    }
  }
  console.log(`   Usuários: admin = TODOS os papéis; demais 1 papel; senha azit123 LIGADA nos 5 de teste; luis@azit.com.br = ADMIN só pelo Google`);
}

// Matriz papel × área (doc 02 §16, doc 06 §5.4 v1.1). Desde o bloco 1 da v1.1 a
// área é AUTORIZAÇÃO: sem linha na matriz ninguém (nem o Admin) acessa nada. Por
// isso o seed garante um padrão quando a matriz está VAZIA (banco novo / homolog
// recriado) e NÃO toca numa matriz já editada pelo Admin (produção).
//
// PLACEHOLDER (Regra 12): padrão provisório, substituível pelo Admin na tela
// Usuários e permissões. Reflete o uso real de 12/11: o analista tem papel
// OPERADOR e recebe Análise de cadastro por EXCEÇÃO — por isso OPERADOR não
// carrega essa área por padrão (é o cenário do roteiro de homolog).
const TODAS_AREAS = Object.values(AreaSistema);
const MATRIZ_PADRAO: Record<RoleUsuario, AreaSistema[]> = {
  ADMIN: TODAS_AREAS,
  DIRETOR: TODAS_AREAS,
  APROVADOR: [
    AreaSistema.APROVACOES,
    AreaSistema.ANALISE_CADASTRO,
    AreaSistema.COMERCIAL,
    AreaSistema.CONTRATOS,
    AreaSistema.CARTEIRA_COBRANCA,
  ],
  OPERADOR: [
    AreaSistema.COMERCIAL,
    AreaSistema.CONTRATOS,
    AreaSistema.CARTEIRA_COBRANCA,
    AreaSistema.PESSOAS,
    AreaSistema.ATIVOS_FROTA,
    AreaSistema.PRODUTOS,
  ],
  FINANCEIRO: [
    AreaSistema.FINANCEIRO_ADMINISTRATIVO,
    AreaSistema.CARTEIRA_COBRANCA,
    AreaSistema.CONTRATOS,
    AreaSistema.PESSOAS,
  ],
};

async function seedMatrizAreas() {
  const existentes = await prisma.permissaoPapelArea.count();
  if (existentes > 0) {
    console.log(`   Matriz papel × área: já tem ${existentes} células — preservada (editada pelo Admin)`);
    return;
  }
  const celulas = TODOS_PAPEIS.flatMap((papel) =>
    TODAS_AREAS.map((area) => ({ papel, area, permitido: MATRIZ_PADRAO[papel].includes(area) })),
  );
  await prisma.permissaoPapelArea.createMany({ data: celulas, skipDuplicates: true });
  console.log(`   Matriz papel × área: padrão provisório semeado (${celulas.length} células; matriz estava vazia)`);
}

// Titulares fictícios + conta de cada um (1:1).
const TITULARES = [
  {
    nome: 'Samuel Antonio Gomes',
    tipoPessoa: TipoPessoa.PF,
    cpfCnpj: '52998224725',
    whatsapp: '11999990001',
    email: 'samuel@exemplo.com',
    profissao: 'Motorista de app',
    cidade: 'São Paulo',
    estado: 'SP',
  },
  {
    nome: 'Joana Ribeiro da Silva',
    tipoPessoa: TipoPessoa.PF,
    cpfCnpj: '39053344705',
    whatsapp: '11999990002',
    email: 'joana@exemplo.com',
    profissao: 'Motorista de app',
    cidade: 'Guarulhos',
    estado: 'SP',
  },
  {
    nome: 'Carlos Eduardo Martins',
    tipoPessoa: TipoPessoa.PF,
    cpfCnpj: '11144477735',
    whatsapp: '11999990003',
    email: 'carlos@exemplo.com',
    profissao: 'Motorista de app',
    cidade: 'Osasco',
    estado: 'SP',
  },
  {
    nome: 'Transportes Azit LTDA',
    tipoPessoa: TipoPessoa.PJ,
    cpfCnpj: '11222333000181',
    whatsapp: '1133334444',
    email: 'contato@transportesazit.com',
    cidade: 'São Paulo',
    estado: 'SP',
  },
  // Titulares dos contratos-demo da régua.
  {
    nome: 'Pedro Henrique Souza',
    tipoPessoa: TipoPessoa.PF,
    cpfCnpj: '86288366757',
    whatsapp: '11999990004',
    profissao: 'Motorista de app',
    cidade: 'São Paulo',
    estado: 'SP',
  },
  {
    nome: 'Mariana Costa Lima',
    tipoPessoa: TipoPessoa.PF,
    cpfCnpj: '52341787809',
    whatsapp: '11999990005',
    profissao: 'Motorista de app',
    cidade: 'Diadema',
    estado: 'SP',
  },
  {
    nome: 'Rafael Oliveira Santos',
    tipoPessoa: TipoPessoa.PF,
    cpfCnpj: '70179723408',
    whatsapp: '11999990006',
    profissao: 'Motorista de app',
    cidade: 'Santo André',
    estado: 'SP',
  },
];

// Ativos (veículos) + origem de capital. Ligados ao titular pelo CPF/CNPJ.
// valorAquisicao/valorAportado em REAIS (coluna Decimal). taxaRetorno fração decimal.
const ATIVOS = [
  {
    titularCpf: '52998224725',
    descricao: 'Hyundai HB20S 2024',
    marca: 'Hyundai',
    modelo: 'HB20S',
    anoFabricacao: 2023,
    anoModelo: 2024,
    cor: 'Prata',
    placa: 'SJC9I93',
    chassi: '9BHBG51CAPP100001',
    renavam: '01234567890',
    origem: OrigemAtivo.CONCESSIONARIA,
    combustivel: TipoCombustivel.FLEX,
    quilometragemEntrada: 12000,
    valorAquisicao: '85000.00',
    capital: { tipo: TipoOrigemCapital.CAPITAL_PROPRIO, valorAportado: '85000.00' },
  },
  {
    titularCpf: '39053344705',
    descricao: 'Chevrolet Onix 2023',
    marca: 'Chevrolet',
    modelo: 'Onix',
    anoFabricacao: 2022,
    anoModelo: 2023,
    cor: 'Branco',
    placa: 'RGH4A21',
    chassi: '9BGKS48R0PB200002',
    renavam: '01234567891',
    origem: OrigemAtivo.LOCADORA,
    combustivel: TipoCombustivel.FLEX,
    quilometragemEntrada: 28000,
    valorAquisicao: '78000.00',
    capital: { tipo: TipoOrigemCapital.EMPRESTIMO, valorAportado: '78000.00' },
  },
  {
    titularCpf: '11144477735',
    descricao: 'Fiat Cronos 2025',
    marca: 'Fiat',
    modelo: 'Cronos',
    anoFabricacao: 2024,
    anoModelo: 2025,
    cor: 'Cinza',
    placa: 'PQR2B34',
    chassi: '9BD35A1AAPB300003',
    renavam: '01234567892',
    origem: OrigemAtivo.CONCESSIONARIA,
    combustivel: TipoCombustivel.FLEX,
    quilometragemEntrada: 3000,
    valorAquisicao: '92000.00',
    valorVenda: '99000.00', // disponível p/ originação: base da precificação (7.3)
    pacoteOfertaId: 'PACOTE-LEGADO-A', // andaime: demonstra a oferta por pacote genérico
    capital: { tipo: TipoOrigemCapital.CAPITAL_PROPRIO, valorAportado: '92000.00' },
  },
  // Ativos dos contratos-demo da régua (vencimentos recentes p/ espalhar o kanban).
  {
    titularCpf: '86288366757',
    descricao: 'Renault Kwid 2024',
    marca: 'Renault',
    modelo: 'Kwid',
    anoFabricacao: 2023,
    anoModelo: 2024,
    cor: 'Vermelho',
    placa: 'KWD1D11',
    chassi: '9BRKWID000R400010',
    origem: OrigemAtivo.LOCADORA,
    combustivel: TipoCombustivel.FLEX,
    valorAquisicao: '60000.00',
    capital: { tipo: TipoOrigemCapital.CAPITAL_PROPRIO, valorAportado: '60000.00' },
  },
  {
    titularCpf: '52341787809',
    descricao: 'Volkswagen Polo 2024',
    marca: 'Volkswagen',
    modelo: 'Polo',
    anoFabricacao: 2024,
    anoModelo: 2024,
    cor: 'Cinza',
    placa: 'PLO2E22',
    chassi: '9BWPOLO000R400011',
    origem: OrigemAtivo.CONCESSIONARIA,
    combustivel: TipoCombustivel.FLEX,
    valorAquisicao: '78000.00',
    capital: { tipo: TipoOrigemCapital.EMPRESTIMO, valorAportado: '78000.00' },
  },
  {
    titularCpf: '70179723408',
    descricao: 'Fiat Mobi 2023',
    marca: 'Fiat',
    modelo: 'Mobi',
    anoFabricacao: 2023,
    anoModelo: 2023,
    cor: 'Branco',
    placa: 'MOB3F33',
    chassi: '9BDMOBI000R400012',
    origem: OrigemAtivo.LOCADORA,
    combustivel: TipoCombustivel.FLEX,
    valorAquisicao: '55000.00',
    capital: { tipo: TipoOrigemCapital.CAPITAL_PROPRIO, valorAportado: '55000.00' },
  },
];

async function seedDadosBase() {
  for (const t of TITULARES) {
    const titular = await prisma.titular.upsert({
      where: { cpfCnpj: t.cpfCnpj },
      update: {},
      create: t,
    });
    // Conta 1:1 (titularId @unique).
    await prisma.conta.upsert({
      where: { titularId: titular.id },
      update: {},
      create: { titularId: titular.id },
    });
  }
  console.log(`   Titulares + contas: ${TITULARES.length}`);

  for (const a of ATIVOS) {
    const { titularCpf, capital, ...dadosAtivo } = a;
    const ativo = await prisma.ativo.upsert({
      where: { chassi: dadosAtivo.chassi },
      update: {},
      create: { tipo: TipoAtivo.VEICULO, status: StatusAtivo.DISPONIVEL, ...dadosAtivo },
    });
    await prisma.origemCapital.upsert({
      where: { ativoId: ativo.id },
      update: {},
      create: {
        ativoId: ativo.id,
        tipo: capital.tipo,
        valorAportado: capital.valorAportado,
        dataAporte: new Date('2026-01-15'),
      },
    });
  }
  console.log(`   Ativos + origens de capital: ${ATIVOS.length}`);
}

// Contratos de crédito completos com cronograma (item 3.6). Valores em CENTAVOS.
const CONTRATOS = [
  {
    titularCpf: '52998224725', // Samuel
    ativoChassi: '9BHBG51CAPP100001', // Hyundai
    dataAssinatura: '2026-02-01',
    dataPrimeiraParcela: '2026-03-01',
    valorTotal: 9_000_000,
    valorEntrada: 1_000_000,
    numeroParcelas: 24,
    valorParcelaInicial: 333_333,
    periodicidade: 'mensal' as const,
  },
  {
    titularCpf: '39053344705', // Joana
    ativoChassi: '9BGKS48R0PB200002', // Chevrolet Onix
    dataAssinatura: '2026-03-10',
    dataPrimeiraParcela: '2026-03-17',
    valorTotal: 8_200_000,
    valorEntrada: 800_000,
    numeroParcelas: 52,
    valorParcelaInicial: 142_307,
    periodicidade: 'semanal' as const,
  },
  // Contratos-demo da régua: vencimentos recentes -> estágios D+1, D+3, D+10.
  // (relativo a 2026-06-26; data do sistema)
  {
    titularCpf: '86288366757', // Pedro -> D+1
    ativoChassi: '9BRKWID000R400010',
    dataAssinatura: '2026-06-18',
    dataPrimeiraParcela: '2026-06-25',
    valorTotal: 6_000_000,
    valorEntrada: 0,
    numeroParcelas: 12,
    valorParcelaInicial: 500_000,
    periodicidade: 'semanal' as const,
  },
  {
    titularCpf: '52341787809', // Mariana -> D+3
    ativoChassi: '9BWPOLO000R400011',
    dataAssinatura: '2026-06-16',
    dataPrimeiraParcela: '2026-06-23',
    valorTotal: 7_800_000,
    valorEntrada: 0,
    numeroParcelas: 12,
    valorParcelaInicial: 650_000,
    periodicidade: 'semanal' as const,
  },
  {
    titularCpf: '70179723408', // Rafael -> D+10
    ativoChassi: '9BDMOBI000R400012',
    dataAssinatura: '2026-06-08',
    dataPrimeiraParcela: '2026-06-15',
    valorTotal: 5_500_000,
    valorEntrada: 0,
    numeroParcelas: 12,
    valorParcelaInicial: 458_333,
    periodicidade: 'semanal' as const,
  },
];

const PERIODICIDADE_PRISMA: Record<'semanal' | 'quinzenal' | 'mensal', Periodicidade> =
  { semanal: 'SEMANAL', quinzenal: 'QUINZENAL', mensal: 'MENSAL' };

async function seedContratos() {
  let criados = 0;
  for (const c of CONTRATOS) {
    const ativo = await prisma.ativo.findUnique({
      where: { chassi: c.ativoChassi },
      include: { origemCapital: true, contratosCredito: true },
    });
    if (!ativo || !ativo.origemCapital) continue;
    if (ativo.contratosCredito.length) continue; // idempotente: ativo já tem contrato

    const titular = await prisma.titular.findUnique({
      where: { cpfCnpj: c.titularCpf },
      include: { conta: true },
    });
    if (!titular?.conta) continue;
    const conta = titular.conta.id;

    const saldoDevedor = c.valorTotal - c.valorEntrada;
    const cronograma = gerarCronograma({
      numeroParcelas: c.numeroParcelas,
      valorParcela: c.valorParcelaInicial,
      valorTotal: saldoDevedor,
      dataPrimeiraParcela: c.dataPrimeiraParcela,
      periodicidade: c.periodicidade,
    });
    const ano = new Date(c.dataAssinatura).getUTCFullYear();
    const mes = String(new Date(c.dataAssinatura).getUTCMonth() + 1).padStart(2, '0');
    const prefixo = `${ano}${mes}`;
    const count = await prisma.contratoCredito.count({
      where: { numero: { startsWith: prefixo } },
    });
    const numero = `${prefixo}${String(count + 1).padStart(4, '0')}`;
    const reais = centavosParaReaisString;

    await prisma.$transaction(async (tx) => {
      const contrato = await tx.contratoCredito.create({
        data: {
          numero,
          contaId: conta,
          ativoId: ativo.id,
          dataAssinatura: new Date(c.dataAssinatura),
          dataPrimeiraParcela: new Date(c.dataPrimeiraParcela),
          valorTotal: reais(c.valorTotal),
          valorEntrada: reais(c.valorEntrada),
          saldoDevedor: reais(saldoDevedor),
          numeroParcelas: c.numeroParcelas,
          valorParcelaInicial: reais(c.valorParcelaInicial),
          periodicidade: PERIODICIDADE_PRISMA[c.periodicidade],
          taxaDescontoQuitacao: '0.001000', // 0,1%/dia p/ VP de quitação antecipada
          status: 'ATIVO',
        },
      });
      // Regra de estoque: ativo contratado sai do estoque disponível.
      await tx.ativo.update({ where: { id: ativo.id }, data: { status: StatusAtivo.EM_CONTRATO } });
      const item = await tx.itemContratado.create({
        data: {
          contratoId: contrato.id,
          descricao: 'Parcelamento do veículo',
          natureza: 'PARCELADO',
          origem: 'VENDA',
          credor: 'AZIT',
          valor: reais(saldoDevedor),
          numeroParcelas: c.numeroParcelas,
          periodicidade: PERIODICIDADE_PRISMA[c.periodicidade],
          dataInicio: new Date(c.dataPrimeiraParcela),
        },
      });
      await tx.parcela.createMany({
        data: cronograma.map((p) => ({
          contratoId: contrato.id,
          itemContratadoId: item.id,
          numero: p.numero,
          totalParcelas: p.totalParcelas,
          display: p.display,
          valorNominal: reais(p.valorNominal),
          dataVencimento: p.dataVencimento,
        })),
      });
      const parcelas = await tx.parcela.findMany({
        where: { contratoId: contrato.id },
        select: { id: true, numero: true },
      });
      const porNumero = new Map(cronograma.map((p) => [p.numero, p]));
      await tx.recebivel.createMany({
        data: parcelas.map((pc) => {
          const cron = porNumero.get(pc.numero)!;
          return {
            contratoId: contrato.id,
            parcelaId: pc.id,
            origemCapitalId: ativo.origemCapital!.id,
            dataPrevista: cron.dataVencimento,
            valorPrevisto: reais(cron.valorNominal),
          };
        }),
      });

      // Faturas no dia zero (item 4.1): uma por parcela/ciclo, status ABERTA.
      let seqFatura = 0;
      for (const pc of parcelas) {
        const cron = porNumero.get(pc.numero)!;
        const venc = cron.dataVencimento;
        seqFatura += 1;
        const fatura = await tx.fatura.create({
          data: {
            contaId: conta,
            numero: seqFatura,
            periodoReferencia: venc,
            dataFechamento: new Date(venc.getTime() - 5 * DIA_MS),
            dataVencimento: venc,
            valorTotal: reais(cron.valorNominal),
            status: 'ABERTA',
            // Toda fatura nasce com o link público (doc 02 §32.2) — o seed criava sem,
            // e a fatura de Pix sob demanda só é paga por ele (§32.4-A).
            tokenPublico: novoTokenFatura(),
          },
        });
        await tx.itemFatura.create({
          data: {
            faturaId: fatura.id,
            parcelaId: pc.id,
            tipo: 'PRINCIPAL',
            descricao: `Parcela ${cron.display}`,
            valor: reais(cron.valorNominal),
            credor: 'AZIT',
          },
        });
        await tx.parcela.update({ where: { id: pc.id }, data: { faturaId: fatura.id } });
      }
    });
    criados++;
  }
  console.log(`   Contratos com cronograma: ${criados}`);
}

// Alçadas PLACEHOLDER por PAPEL (Doc 2 §7.9; valores provisórios — Vicente).
// Matriz configurável: papel × tipoOperacao → limite (REAIS) ou ilimitado.
const OPERACOES_ALCADA: { chave: string; nome: string }[] = [
  { chave: 'credito_avulso', nome: 'Crédito avulso / manutenção' },
  // Alçada POR PRODUTO (decisão 13/07): o RP tem tipo próprio — faltava no
  // seed (gap achado no E2E de banco limpo, 13/09).
  { chave: 'reembolso_parcelado', nome: 'Reembolso Parcelado' },
  { chave: 'acordo', nome: 'Acordo (recuperação branda)' },
  { chave: 'novacao', nome: 'Novação (recuperação radical)' },
  { chave: 'reajuste', nome: 'Reajuste IPCA' },
  { chave: 'rescisao', nome: 'Rescisão por inadimplência' }, // doc 02 §29 (04/11): 1 aprovador
  { chave: 'confirmacao_veiculo', nome: 'Confirmação do veículo (carro diferente da base)' }, // doc 02 §31.7 (16/12)
  // 'despesa' e 'venda' REMOVIDOS (auditoria 15/09, P0-2): nenhum código cria
  // aprovação com esses tipos — as chaves reais são as de contas a pagar
  // (despesa_contas_pagar etc.), semeadas por migração.
];

const ILIM = { limiteMaximo: '0', ilimitado: true };
const lim = (v: string) => ({ limiteMaximo: v, ilimitado: false });
const ALCADAS: {
  papel: RoleUsuario;
  tipoOperacao: string;
  limiteMaximo: string;
  ilimitado: boolean;
}[] = [
  // ADMIN e DIRETOR: ilimitado em todas as operações.
  ...OPERACOES_ALCADA.flatMap((o) => [
    { papel: RoleUsuario.ADMIN, tipoOperacao: o.chave, ...ILIM },
    { papel: RoleUsuario.DIRETOR, tipoOperacao: o.chave, ...ILIM },
  ]),
  // APROVADOR: tetos por operação.
  { papel: RoleUsuario.APROVADOR, tipoOperacao: 'credito_avulso', ...lim('5000') },
  { papel: RoleUsuario.APROVADOR, tipoOperacao: 'reembolso_parcelado', ...lim('5000') },
  { papel: RoleUsuario.APROVADOR, tipoOperacao: 'acordo', ...lim('50000') },
  { papel: RoleUsuario.APROVADOR, tipoOperacao: 'novacao', ...lim('50000') },
  { papel: RoleUsuario.APROVADOR, tipoOperacao: 'reajuste', ...ILIM },
  { papel: RoleUsuario.APROVADOR, tipoOperacao: 'rescisao', ...ILIM },
  { papel: RoleUsuario.APROVADOR, tipoOperacao: 'confirmacao_veiculo', ...ILIM },
  // OPERADOR: origina, aprova pouco (crédito avulso = 0 → não aprova, só origina).
  { papel: RoleUsuario.OPERADOR, tipoOperacao: 'credito_avulso', ...lim('0') },
  { papel: RoleUsuario.OPERADOR, tipoOperacao: 'acordo', ...lim('20000') },
];

async function seedAlcadas() {
  for (const o of OPERACOES_ALCADA) {
    await prisma.tipoOperacaoAlcada.upsert({
      where: { chave: o.chave },
      update: { nome: o.nome, ativo: true },
      create: { chave: o.chave, nome: o.nome },
    });
  }
  // ADITIVO, nunca deleteMany (auditoria 15/09, P0-2): o seed destruía a matriz
  // inteira — inclusive as alçadas de COCAD e contas a pagar semeadas por
  // MIGRAÇÃO — e as aprovações desses tipos ficavam indecidíveis para sempre
  // (fora_da_alcada). Upsert por (papel, tipoOperacao) preserva o que existe.
  for (const a of ALCADAS) {
    await prisma.alcada.upsert({
      where: { papel_tipoOperacao: { papel: a.papel, tipoOperacao: a.tipoOperacao } },
      update: { limiteMaximo: a.limiteMaximo, ilimitado: a.ilimitado },
      create: {
        papel: a.papel,
        tipoOperacao: a.tipoOperacao,
        limiteMaximo: a.limiteMaximo,
        ilimitado: a.ilimitado,
      },
    });
  }
  console.log(
    `   Alçadas: ${OPERACOES_ALCADA.length} operações + ${ALCADAS.length} regras (upsert aditivo)`,
  );
}

// Contrato de investimento (item 8.1) — torna Samuel também INVESTIDOR, além de
// cliente (papel derivado, Regra nº 8), para demonstrar a visão consolidada.
async function seedInvestimentos() {
  const samuel = await prisma.titular.findUnique({
    where: { cpfCnpj: '52998224725' },
    include: { conta: true },
  });
  if (!samuel?.conta) return;
  const existe = await prisma.contratoInvestimento.findFirst({ where: { contaId: samuel.conta.id } });
  if (existe) return;
  await prisma.contratoInvestimento.create({
    data: {
      numero: 'INV2026010001',
      contaId: samuel.conta.id,
      modelo: ModeloInvestimento.ATIVO_ESPECIFICO,
      valorAportado: '50000.00',
      taxaRetorno: '0.015000', // 1,5% — placeholder
      dataAporte: new Date('2026-01-20'),
      dataInicio: new Date('2026-01-20'),
    },
  });
  console.log('   Contratos de investimento: 1');
}

// Catálogo de produtos do §4.8 (idempotente por nome).
const PRODUTOS = [
  { nome: 'Parcelamento do veículo', natureza: NaturezaProduto.PARCELADO, credorPadrao: Credor.AZIT, ancora: true },
  { nome: 'Proteção veicular / Seguro', natureza: NaturezaProduto.RECORRENTE, credorPadrao: Credor.TERCEIRO, apartado: true, valorPadrao: '150.00', periodicidade: Periodicidade.SEMANAL },
  { nome: 'Rastreador', natureza: NaturezaProduto.RECORRENTE, credorPadrao: Credor.TERCEIRO, valorPadrao: '30.00', periodicidade: Periodicidade.SEMANAL },
  { nome: 'Taxa de serviço', natureza: NaturezaProduto.RECORRENTE, credorPadrao: Credor.AZIT, valorPadrao: '20.00', periodicidade: Periodicidade.SEMANAL },
  { nome: 'Crédito avulso', natureza: NaturezaProduto.PARCELADO, credorPadrao: Credor.AZIT },
];

async function seedProdutos() {
  let n = 0;
  for (const p of PRODUTOS) {
    if (await prisma.produto.findFirst({ where: { nome: p.nome } })) continue;
    await prisma.produto.create({
      data: {
        nome: p.nome,
        natureza: p.natureza,
        credorPadrao: p.credorPadrao,
        apartado: 'apartado' in p ? p.apartado : false,
        ancora: 'ancora' in p ? p.ancora : false,
        valorPadrao: 'valorPadrao' in p ? p.valorPadrao : null,
        periodicidade: 'periodicidade' in p ? p.periodicidade : null,
      },
    });
    n++;
  }
  console.log(`   Produtos (catálogo §4.8): ${n}`);
}

async function main() {
  await seedUsuarios();
  await seedMatrizAreas();
  await seedAlcadas();
  await seedProdutos();
  await seedDadosBase();
  await seedContratos();
  await seedInvestimentos();
  console.log('✅ Seed concluído');
}

main()
  .catch((e) => {
    console.error('❌ Seed falhou:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
