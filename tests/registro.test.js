'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const reg = require('../motor/registro.js');
const registro = require('../dados/registro-lab.json');
const raiz = require('../dados/raiz-confianca.json');

const AGORA = '2026-12-04T12:00:00Z';
const copia = (o) => JSON.parse(JSON.stringify(o));
const item = (v, id) => v.itens.find((i) => i.id === id);

test('visão verificada: itens válidos, revogados, adulterados e expirados', async () => {
  const v = await reg.carregar(registro, raiz, AGORA);
  for (const id of ['AUR-D-001', 'HOR-D-001', 'AUR-C-001', 'AUR-C-004', 'AUR-W-001', 'AUR-T-001']) {
    assert.ok(reg.ativo(item(v, id)), id + ' deveria estar ativo');
  }
  assert.equal(item(v, 'AUR-C-005').vigencia, 'expirado');
  assert.equal(v.situacaoRevogacao.aurora, 'valida');
  assert.equal(v.situacaoRevogacao.horizonte, 'valida');
  assert.equal(v.laboratorio, true);
});

test('LAB-1: comunicado alterado depois de assinado é recusado', async () => {
  const v = await reg.carregar(registro, raiz, AGORA);
  const r = item(v, 'AUR-C-003');
  assert.equal(r.assinaturaValida, false);
  assert.equal(reg.ativo(r), false);
});

test('LAB-2: registro assinado por chave fora da raiz é recusado, mesmo dizendo ser da Aurora', async () => {
  const v = await reg.carregar(registro, raiz, AGORA);
  const r = item(v, 'AUR-C-900');
  assert.equal(r.emissor, 'aurora');
  assert.equal(r.assinaturaValida, false);
  assert.equal(reg.ativo(r), false);
});

test('LAB-3: a lista de revogação assinada vence o "ativo" antigo do registro', async () => {
  const v = await reg.carregar(registro, raiz, AGORA);
  for (const id of ['AUR-C-002', 'AUR-W-002']) {
    const r = item(v, id);
    assert.equal(r.situacao, 'ativo');
    assert.equal(r.assinaturaValida, true);
    assert.equal(r.revogado, true, id);
    assert.equal(reg.ativo(r), false);
  }
});

test('lista de revogação vencida aparece como não confirmada, sem esconder a revogação conhecida', async () => {
  const v = await reg.carregar(registro, raiz, '2027-04-01T00:00:00Z');
  assert.equal(v.situacaoRevogacao.aurora, 'vencida');
  assert.equal(item(v, 'AUR-C-001').revogacaoConfirmada, false);
  assert.equal(item(v, 'AUR-C-002').revogado, true);
});

test('lista de revogação adulterada é ignorada e marcada como inválida', async () => {
  const r = copia(registro);
  r.revogacoes.find((l) => l.emissor === 'aurora').ids = [];
  const v = await reg.carregar(r, raiz, AGORA);
  assert.equal(v.situacaoRevogacao.aurora, 'invalida');
  assert.equal(item(v, 'AUR-C-001').revogacaoConfirmada, false);
});

test('a raiz de confiança nunca vem do registro: chave embutida no arquivo é ignorada', async () => {
  const r = copia(registro);
  // Um atacante coloca "emissores" com outra chave dentro do próprio registro.
  r.emissores = [{ id: 'aurora', nome: 'Aurora Investimentos', chavePublica: { kty: 'EC', crv: 'P-256', x: 'AAAA', y: 'BBBB' } }];
  const v = await reg.carregar(r, raiz, AGORA);
  assert.equal(item(v, 'AUR-C-900').assinaturaValida, false);
  assert.ok(reg.ativo(item(v, 'AUR-C-001')));
});

test('emissor ausente da raiz: nada desse emissor é aceito', async () => {
  const semAurora = { formato: raiz.formato, emissores: raiz.emissores.filter((e) => e.id !== 'aurora') };
  const v = await reg.carregar(registro, semAurora, AGORA);
  assert.equal(item(v, 'AUR-C-001').assinaturaValida, false);
  assert.equal(item(v, 'AUR-C-001').emissorConhecido, false);
  assert.ok(reg.ativo(item(v, 'HOR-D-001')));
});

test('qualquer campo assinado alterado invalida a assinatura', async () => {
  for (const campo of ['chave', 'escopo', 'situacao', 'validoAte', 'titulo']) {
    const r = copia(registro);
    const d = r.registros.find((x) => x.id === 'HOR-D-001');
    d[campo] = campo === 'escopo' ? 'dominio-e-subdominios' : campo === 'validoAte' ? '2099-12-31' : d[campo] + 'x';
    const v = await reg.carregar(r, raiz, AGORA);
    assert.equal(item(v, 'HOR-D-001').assinaturaValida, false, campo);
  }
});

test('escopo de domínio: subdomínios só quando o registro permite', async () => {
  const v = await reg.carregar(registro, raiz, AGORA);
  assert.equal(reg.dominioRegistrado(v, 'app.aurora.example').length, 1);
  assert.equal(reg.dominioRegistrado(v, 'aurora.example.').length, 1);
  assert.equal(reg.dominioRegistrado(v, 'horizonte.example').length, 1);
  assert.equal(reg.dominioRegistrado(v, 'app.horizonte.example').length, 0);
  assert.equal(reg.dominioRegistrado(v, 'xaurora.example').length, 0);
  assert.equal(reg.dominioRegistrado(v, 'aurora.example.golpe.example').length, 0);
});

test('fonte ausente gera erro de consulta, nunca aprovação', async () => {
  await assert.rejects(reg.carregar(null, raiz, AGORA), reg.ErroConsulta);
  await assert.rejects(reg.carregar(registro, null, AGORA), reg.ErroConsulta);
});

test('impressão da chave é estável e legível', async () => {
  const p = await reg.impressaoDaChave(raiz.emissores[0]);
  assert.match(p, /^([0-9A-F]{4} ){7}[0-9A-F]{4}$/);
});

test('nenhuma chave privada acompanha os dados distribuídos', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  for (const arq of ['dados/raiz-confianca.json', 'dados/registro-lab.json', 'site/js/dados-lab.js']) {
    const t = fs.readFileSync(path.join(__dirname, '..', arq), 'utf8');
    assert.ok(!/PRIVATE KEY|"d"\s*:/.test(t), arq);
  }
});
