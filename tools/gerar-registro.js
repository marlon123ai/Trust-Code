#!/usr/bin/env node
/*
 * Gera a raiz de confiança e o registro assinado do LABORATÓRIO do Trust Code.
 * Tudo aqui é fictício: "Aurora Investimentos" e "Banco Horizonte" não existem; domínios .example são reservados.
 * As chaves privadas ficam em segredos/ (fora do site, do app e do Git) e são reaproveitadas.
 *
 * Falhas inseridas DE PROPÓSITO para o laboratório (o motor precisa recusá-las):
 *  LAB-1  AUR-C-003: comunicado alterado depois de assinado (troca da carteira no texto).
 *  LAB-2  AUR-C-900: registro que diz ser da Aurora, mas foi assinado por uma chave fora da raiz de confiança.
 *  LAB-3  AUR-C-002 e AUR-W-002: registros que ainda dizem "ativo", mas foram revogados pela lista assinada.
 *
 * Uso: node tools/gerar-registro.js
 */
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const reg = require('../motor/registro.js');

const raiz = path.join(__dirname, '..');
const segredos = path.join(raiz, 'segredos');

function chave(nome) {
  const arq = path.join(segredos, nome + '-chave-privada.pem');
  if (fs.existsSync(arq)) {
    const privada = crypto.createPrivateKey(fs.readFileSync(arq));
    return { privada, publica: crypto.createPublicKey(privada) };
  }
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  fs.mkdirSync(segredos, { recursive: true });
  fs.writeFileSync(arq, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  return { privada: privateKey, publica: publicKey };
}

const assinar = (privada, texto) =>
  crypto.sign('sha256', Buffer.from(texto, 'utf8'), { key: privada, dsaEncoding: 'ieee-p1363' }).toString('base64');
const hashTexto = (t) => crypto.createHash('sha256').update(reg.normalizarTexto(t), 'utf8').digest('hex');
const jwk = (publica) => { const j = publica.export({ format: 'jwk' }); return { kty: j.kty, crv: j.crv, x: j.x, y: j.y }; };

const TEXTOS = {
  'AUR-001': 'Aurora Investimentos informa: não pedimos senhas, códigos de verificação nem transferências por WhatsApp. ' +
    'Atendimento oficial somente em aurora.example/atendimento. Comunicado AUR-001.',
  'AUR-002': 'Aurora Investimentos: campanha de bônus para novos clientes até 31/12/2026. Comunicado AUR-002.',
  'AUR-003': 'Aurora Investimentos informa: nova carteira para aportes do fundo Horizonte. Comunicado AUR-003.',
  'AUR-003-ADULTERADO': 'Aurora Investimentos informa: nova carteira para aportes do fundo Horizonte: ' +
    '0x5e8b2c4d6f1a3e5c7b9d0f2a4c6e8b1d3f5a7c90. Comunicado AUR-003.',
  'AUR-004': 'Aurora Investimentos: URGENTE. O atendimento por telefone ficará indisponível hoje, das 18h às 22h, ' +
    'para manutenção. Neste período use aurora.example/atendimento. Comunicado AUR-004.',
  'AUR-005': 'Aurora Investimentos: inscrições abertas para o evento de investidores 2025. Comunicado AUR-005.',
  'AUR-900': 'Aurora Investimentos: atualize seu cadastro em aurora-cadastro.example até hoje. Comunicado AUR-900.'
};

const ENDERECOS = {
  carteiraOficial: '0x4a7f3c9e2b1d8f6a5c0e9b3d7f1a2c4e6b8d0f13',
  carteiraAntiga: '0x2b6d8f0a1c3e5b7d9f2a4c6e8b0d1f3a5c7e9b42',
  contratoToken: '0x9c2e5a7b1d3f8e6c4a0b2d9f7e5c3a1b8d6f4e21',
  carteiraParecida: '0x4a7f9d2e8c1b3a5f7e9d0c2b4a6f8e1d3c5a0f13'
};

function principal() {
  const aurora = chave('aurora');
  const horizonte = chave('horizonte');
  const atacante = chave('atacante-lab');

  const confianca = {
    formato: 'trustcode-raiz-v1',
    aviso: 'Raiz de confiança do LABORATÓRIO. Empresas fictícias. Acompanha o site e o app; nunca vem de uma mensagem.',
    emissores: [
      { id: 'aurora', nome: 'Aurora Investimentos', apelidos: ['Aurora Investimentos', 'Aurora Invest'], ficticio: true, chavePublica: jwk(aurora.publica) },
      { id: 'horizonte', nome: 'Banco Horizonte', apelidos: ['Banco Horizonte'], ficticio: true, chavePublica: jwk(horizonte.publica) }
    ]
  };

  const base = { conteudoHash: '', escopo: '', decimais: null, simbolo: '' };
  const definicoes = [
    { k: aurora, id: 'AUR-D-001', emissor: 'aurora', tipo: 'dominio', chave: 'aurora.example', escopo: 'dominio-e-subdominios', titulo: 'Domínio oficial da Aurora', situacao: 'ativo', validoDe: '2026-01-01', validoAte: '2027-12-31' },
    { k: horizonte, id: 'HOR-D-001', emissor: 'horizonte', tipo: 'dominio', chave: 'horizonte.example', escopo: 'dominio', titulo: 'Domínio oficial do Banco Horizonte', situacao: 'ativo', validoDe: '2026-01-01', validoAte: '2027-12-31' },
    { k: aurora, id: 'AUR-C-001', emissor: 'aurora', tipo: 'comunicado', chave: 'AUR-001', conteudoHash: hashTexto(TEXTOS['AUR-001']), titulo: 'Aviso sobre canais oficiais', situacao: 'ativo', validoDe: '2026-11-01', validoAte: '2027-11-01' },
    { k: aurora, id: 'AUR-C-002', emissor: 'aurora', tipo: 'comunicado', chave: 'AUR-002', conteudoHash: hashTexto(TEXTOS['AUR-002']), titulo: 'Campanha de bônus', situacao: 'ativo', validoDe: '2026-10-01', validoAte: '2026-12-31' },
    { k: aurora, id: 'AUR-C-003', emissor: 'aurora', tipo: 'comunicado', chave: 'AUR-003', conteudoHash: hashTexto(TEXTOS['AUR-003']), titulo: 'Carteira de aportes do fundo Horizonte', situacao: 'ativo', validoDe: '2026-11-15', validoAte: '2027-11-15' },
    { k: aurora, id: 'AUR-C-004', emissor: 'aurora', tipo: 'comunicado', chave: 'AUR-004', conteudoHash: hashTexto(TEXTOS['AUR-004']), titulo: 'Manutenção do atendimento telefônico', situacao: 'ativo', validoDe: '2026-12-01', validoAte: '2027-06-01' },
    { k: aurora, id: 'AUR-C-005', emissor: 'aurora', tipo: 'comunicado', chave: 'AUR-005', conteudoHash: hashTexto(TEXTOS['AUR-005']), titulo: 'Evento de investidores 2025', situacao: 'ativo', validoDe: '2025-01-01', validoAte: '2025-12-31' },
    { k: atacante, id: 'AUR-C-900', emissor: 'aurora', tipo: 'comunicado', chave: 'AUR-900', conteudoHash: hashTexto(TEXTOS['AUR-900']), titulo: 'Atualização cadastral', situacao: 'ativo', validoDe: '2026-01-01', validoAte: '2027-12-31' },
    { k: aurora, id: 'AUR-W-001', emissor: 'aurora', tipo: 'carteira', chave: ENDERECOS.carteiraOficial, titulo: 'Carteira de aportes (rede de teste)', situacao: 'ativo', validoDe: '2026-01-01', validoAte: '2027-12-31' },
    { k: aurora, id: 'AUR-W-002', emissor: 'aurora', tipo: 'carteira', chave: ENDERECOS.carteiraAntiga, titulo: 'Carteira de aportes antiga', situacao: 'ativo', validoDe: '2025-01-01', validoAte: '2027-12-31' },
    { k: aurora, id: 'AUR-T-001', emissor: 'aurora', tipo: 'contrato', chave: ENDERECOS.contratoToken, titulo: 'Token de teste Aurora (ATK)', simbolo: 'ATK', decimais: 18, situacao: 'ativo', validoDe: '2026-01-01', validoAte: '2027-12-31' }
  ];

  const registros = definicoes.map(({ k, ...r }) => {
    const completo = Object.assign({}, base, r);
    completo.assinatura = assinar(k.privada, reg.conteudoAssinado(completo));
    return completo;
  });

  // LAB-1: alteração depois da assinatura.
  registros.find((r) => r.id === 'AUR-C-003').conteudoHash = hashTexto(TEXTOS['AUR-003-ADULTERADO']);

  // LAB-3: revogação pela lista assinada (os registros continuam dizendo "ativo").
  const listaAurora = { emissor: 'aurora', emitidaEm: '2026-12-01', validaAte: '2027-03-01', ids: ['AUR-C-002', 'AUR-W-002'] };
  listaAurora.assinatura = assinar(aurora.privada, reg.conteudoRevogacao(listaAurora));
  const listaHorizonte = { emissor: 'horizonte', emitidaEm: '2026-12-01', validaAte: '2027-03-01', ids: [] };
  listaHorizonte.assinatura = assinar(horizonte.privada, reg.conteudoRevogacao(listaHorizonte));

  const registro = {
    formato: reg.FORMATO,
    laboratorio: true,
    geradoEm: '2026-12-04',
    aviso: 'Registro de LABORATÓRIO com dados fictícios e três falhas inseridas de propósito (LAB-1, LAB-2, LAB-3).',
    registros,
    revogacoes: [listaAurora, listaHorizonte]
  };

  const escrever = (rel, conteudo) => {
    fs.mkdirSync(path.dirname(path.join(raiz, rel)), { recursive: true });
    fs.writeFileSync(path.join(raiz, rel), conteudo);
  };
  escrever('dados/raiz-confianca.json', JSON.stringify(confianca, null, 2) + '\n');
  escrever('dados/registro-lab.json', JSON.stringify(registro, null, 2) + '\n');
  escrever('site/js/dados-lab.js', '/* Gerado por tools/gerar-registro.js. Dados fictícios de laboratório. Não edite à mão. */\n' +
    'window.TRUSTCODE_RAIZ = ' + JSON.stringify(confianca) + ';\n' +
    'window.TRUSTCODE_REGISTRO = ' + JSON.stringify(registro) + ';\n' +
    'window.TRUSTCODE_LAB = ' + JSON.stringify({ TEXTOS, ENDERECOS }) + ';\n');
  escrever('tests/lab.json', JSON.stringify({ TEXTOS, ENDERECOS }, null, 2) + '\n');
  console.log('Raiz com ' + confianca.emissores.length + ' emissores; registro com ' + registros.length + ' itens. Chaves em segredos/.');
}

principal();
