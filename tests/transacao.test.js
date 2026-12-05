'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const reg = require('../motor/registro.js');
const T = require('../motor/transacao.js');
const lab = require('./lab.json');
const registro = require('../dados/registro-lab.json');
const raiz = require('../dados/raiz-confianca.json');

const AGORA = '2026-12-04T12:00:00Z';
const E = lab.ENDERECOS;
let visao;
test.before(async () => { visao = await reg.carregar(registro, raiz, AGORA); });

const UM_TOKEN = 10n ** 18n;

test('approve ilimitado: risco alto', () => {
  const r = T.analisarTransacao({ dados: T.codificarChamada('095ea7b3', E.carteiraOficial, T.ILIMITADO), contrato: E.contratoToken }, visao);
  assert.equal(r.estado, 'decodificado');
  assert.equal(r.risco, 'alto');
  assert.ok(r.sinais.some((s) => s.titulo === 'Permissão ilimitada'));
  assert.equal(r.campos.find((c) => c.rotulo === 'Limite autorizado').valor, 'Ilimitado');
});

test('approve muito acima do valor da compra: atenção', () => {
  const r = T.analisarTransacao({ dados: T.codificarChamada('095ea7b3', E.carteiraOficial, 1000n * UM_TOKEN), contrato: E.contratoToken, esperado: '50' }, visao);
  assert.equal(r.risco, 'atencao');
  assert.ok(r.sinais.some((s) => /20 vezes maior/.test(s.texto)));
});

test('transfer para carteira registrada com valor combinado: baixo nos itens', () => {
  const r = T.analisarTransacao({ dados: T.codificarChamada('a9059cbb', E.carteiraOficial, 505n * UM_TOKEN / 10n), contrato: E.contratoToken, esperado: '50,5' }, visao);
  assert.equal(r.risco, 'baixo_nos_itens');
  assert.equal(r.campos.find((c) => c.rotulo === 'Quantia').valor, '50,5 ATK');
  assert.equal(r.sinais.length, 0);
});

test('transfer para endereço parecido com o registrado: alto', () => {
  const r = T.analisarTransacao({ dados: T.codificarChamada('a9059cbb', E.carteiraParecida, UM_TOKEN), contrato: E.contratoToken }, visao);
  assert.equal(r.risco, 'alto');
  assert.ok(r.sinais.some((s) => s.titulo === 'Endereço parecido com um registrado'));
});

test('transfer para carteira revogada (LAB-3): sinal de revogação, nunca "registrada"', () => {
  const r = T.analisarTransacao({ dados: T.codificarChamada('a9059cbb', E.carteiraAntiga, UM_TOKEN), contrato: E.contratoToken }, visao);
  assert.ok(r.sinais.some((s) => s.titulo === 'Endereço revogado'));
  assert.equal(r.campos.find((c) => c.rotulo === 'Destinatário').nota, 'Não consta no registro');
});

test('quantia diferente do combinado', () => {
  const r = T.analisarTransacao({ dados: T.codificarChamada('a9059cbb', E.carteiraOficial, 500n * UM_TOKEN), contrato: E.contratoToken, esperado: '50' }, visao);
  assert.ok(r.sinais.some((s) => s.titulo === 'Quantia diferente do combinado'));
});

test('função desconhecida: inconclusivo, sem fingir explicação', () => {
  const r = T.analisarTransacao({ dados: '0x23b872dd' + '0'.repeat(192) }, visao);
  assert.equal(r.estado, 'nao_disponivel');
  assert.equal(r.risco, 'inconclusivo');
});

test('entradas inválidas são recusadas com mensagem', () => {
  assert.equal(T.analisarTransacao({ dados: '' }, visao).estado, 'entrada_invalida');
  assert.equal(T.analisarTransacao({ dados: 'abc' }, visao).estado, 'entrada_invalida');
  assert.equal(T.analisarTransacao({ dados: '0xa9059cbb1234' }, visao).estado, 'entrada_invalida');
  assert.equal(T.analisarTransacao({ dados: T.codificarChamada('a9059cbb', E.carteiraOficial, 1n), contrato: '0x123' }, visao).campo, 'contrato');
  assert.equal(T.analisarTransacao({ dados: T.codificarChamada('a9059cbb', E.carteiraOficial, 1n), contrato: E.contratoToken, esperado: '1,0000000000000000001' }, visao).campo, 'esperado');
});

test('sem registro: decodifica, mas confiança baixa', () => {
  const r = T.analisarTransacao({ dados: T.codificarChamada('a9059cbb', E.carteiraOficial, 1n) }, null);
  assert.equal(r.estado, 'decodificado');
  assert.equal(r.confianca, 'baixa');
  assert.ok(r.cobertura.foraDeAlcance[0].startsWith('Registro assinado indisponível'));
});

test('formatação e leitura de valores', () => {
  assert.equal(T.formatarUnidades(1234567n * 10n ** 17n, 18), '123.456,7');
  assert.equal(T.lerValor('1.234,5', 2).valor, 123450n);
  assert.equal(T.lerValor('1.000', 0).valor, 1000n);
  assert.ok(T.lerValor('abc', 2).erro);
});
