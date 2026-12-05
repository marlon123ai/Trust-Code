'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const reg = require('../motor/registro.js');
const M = require('../motor/motor.js');
const catalogo = require('../motor/regras.json');
const vetores = require('./vetores.json');
const lab = require('./lab.json');
const registro = require('../dados/registro-lab.json');
const raiz = require('../dados/raiz-confianca.json');

const regras = M.prepararRegras(catalogo);
const visoes = new Map();
async function visaoEm(agora) {
  if (!visoes.has(agora)) visoes.set(agora, await reg.carregar(registro, raiz, agora));
  return visoes.get(agora);
}

function substituir(t) {
  return t.replace(/\{TEXTO:([\w-]+)\}/g, (_, id) => lab.TEXTOS[id]).replace(/\{END:(\w+)\}/g, (_, n) => lab.ENDERECOS[n]);
}

async function rodar(v) {
  const agora = v.agora || vetores.agoraPadrao;
  const entrada = Object.assign({}, v.entrada, { texto: substituir(v.entrada.texto) });
  const visao = v.semRegistro ? null : await visaoEm(agora);
  return M.analisar(entrada, { regras, visao, erroFonte: v.semRegistro ? 'teste sem registro' : undefined, agoraISO: agora });
}

/* ---------- catálogo ---------- */

test('catálogo: toda regra tem os campos exigidos e ids únicos', () => {
  const ids = new Set();
  for (const r of catalogo.regras) {
    for (const campo of ['id', 'titulo', 'categoria', 'gravidade', 'forca', 'condicoes', 'evidencia', 'descricao', 'conclusao', 'justificativa', 'limitacoes', 'testes']) {
      assert.ok(r[campo] !== undefined && r[campo] !== '', r.id + ' sem ' + campo);
    }
    assert.ok(!ids.has(r.id), 'id repetido ' + r.id);
    ids.add(r.id);
    assert.ok(['alerta', 'favoravel', 'ausente'].includes(r.categoria), r.id);
    assert.ok(['alta', 'media', 'baixa', 'info'].includes(r.gravidade), r.id);
    assert.ok(['criptografica', 'estrutural', 'heuristica'].includes(r.forca), r.id);
    assert.ok((r.condicoes.todos || []).includes(r.evidencia), r.id + ': a evidência precisa ser uma das condições');
    assert.ok(r.testes.length > 0, r.id + ' sem teste');
  }
  for (const r of catalogo.regras) for (const s of r.suprime || []) assert.ok(ids.has(s), r.id + ' suprime regra inexistente ' + s);
});

test('catálogo: todo teste citado por uma regra existe e confere (dispara, ou o vetor diz que não deve disparar)', async () => {
  const porId = new Map(vetores.vetores.map((v) => [v.id, v]));
  for (const r of catalogo.regras) {
    let positivos = 0;
    for (const t of r.testes) {
      const v = porId.get(t);
      assert.ok(v, r.id + ' cita o vetor inexistente ' + t);
      const rel = await rodar(v);
      const disparou = rel.regrasAplicadas.some((a) => a.id === r.id);
      const negativo = (v.esperado.ausentes || []).includes(r.id);
      assert.ok(disparou !== negativo, r.id + (negativo ? ' disparou no vetor negativo ' : ' não disparou no vetor ') + t);
      if (disparou) positivos++;
    }
    assert.ok(positivos > 0, r.id + ' não tem nenhum vetor em que dispara');
  }
});

test('catálogo: fatos usados nas condições são fatos que o motor produz', () => {
  const conhecidos = new Set([
    'comunicado.assinaturaInvalida', 'comunicado.conteudoDiferente', 'comunicado.revogado', 'comunicado.foraValidade',
    'comunicado.confirmado', 'comunicado.desconhecido', 'comunicado.incomparavel',
    'link.dominioParecido', 'link.marcaEmOutroDominio', 'link.foraDoRegistro', 'link.arroba', 'link.encurtador', 'link.ip',
    'link.punycode', 'link.semHttps', 'link.dominioRegistrado',
    'carteira.parecida', 'carteira.revogada', 'carteira.oficial', 'carteira.foraDoRegistro',
    'marca.semVinculo', 'marca.linkDeOutraEmpresa', 'entrada.truncada', 'entrada.oculta', 'entrada.semTexto',
    'contexto.negociacaoExterna', 'fonte.revogacaoIndisponivel', 'fonte.registroIndisponivel'
  ].concat(Object.keys(catalogo.padroes).map((p) => 'texto.' + p)));
  for (const r of catalogo.regras) {
    for (const lista of ['todos', 'algum', 'nenhum']) for (const f of r.condicoes[lista] || []) assert.ok(conhecidos.has(f), r.id + ': fato desconhecido ' + f);
  }
});

test('catálogo: expressões são compiláveis e não usam a palavra "IA"', () => {
  const texto = JSON.stringify(catalogo).toLowerCase();
  assert.ok(!/intelig[eê]ncia artificial|\bmodelo de ia\b/.test(texto));
  for (const p of Object.values(catalogo.padroes)) for (const e of p.expressoes) assert.doesNotThrow(() => new RegExp(e, 'g'));
});

/* ---------- vetores de calibração ---------- */

for (const v of vetores.vetores) {
  test('vetor ' + v.id, async () => {
    const rel = await rodar(v);
    const e = v.esperado;
    const visiveis = rel.regrasAplicadas.filter((r) => !r.suprimidaPor).map((r) => r.id);
    const suprimidas = rel.regrasAplicadas.filter((r) => r.suprimidaPor).map((r) => r.id);
    const ctx = ' (visíveis: ' + visiveis.join(' ') + '; suprimidas: ' + suprimidas.join(' ') + ')';
    assert.equal(rel.resultado.risco, e.risco, 'risco' + ctx);
    if (e.confianca) assert.equal(rel.resultado.confianca, e.confianca, 'confiança' + ctx);
    if (e.cobertura) assert.equal(rel.resultado.cobertura, e.cobertura, 'cobertura');
    for (const id of e.regras || []) assert.ok(visiveis.includes(id), 'esperava ' + id + ctx);
    for (const id of e.ausentes || []) assert.ok(!visiveis.includes(id) && !suprimidas.includes(id), 'não esperava ' + id + ctx);
    for (const id of e.suprimidas || []) assert.ok(suprimidas.includes(id), 'esperava ' + id + ' suprimida' + ctx);
    if (e.contraditorio !== undefined) assert.equal(rel.contraditorio.existe, e.contraditorio);
  });
}

/* ---------- relatório em 7 partes ---------- */

test('relatório: tem as 7 partes, na ordem, e versões do motor e das regras', async () => {
  const rel = await rodar(vetores.vetores.find((v) => v.id === 'credencial-com-link'));
  const chaves = Object.keys(rel);
  const ordem = ['resultado', 'motivoPrincipal', 'favoraveis', 'alertas', 'naoVerificado', 'fontes', 'acao'];
  assert.deepEqual(ordem.map((k) => chaves.indexOf(k)).slice().sort((a, b) => a - b), ordem.map((k) => chaves.indexOf(k)));
  assert.ok(ordem.every((k) => chaves.includes(k)));
  assert.equal(rel.versaoRegras, catalogo.versao);
  assert.equal(rel.versaoMotor, M.VERSAO_MOTOR);
  assert.ok(rel.resultado.rotuloRisco && rel.resultado.icone && rel.resultado.rotuloConfianca && rel.resultado.rotuloCobertura);
  assert.match(rel.resultado.resumo, /^Alto risco: /);
  assert.ok(rel.motivoPrincipal.conclusao.length > 10);
  assert.ok(rel.naoVerificado.foraDeAlcance.some((t) => /não foram abertos/.test(t)));
  assert.ok(rel.fontes.some((f) => /Catálogo de regras/.test(f.nome)));
  assert.ok(rel.fontes.every((f) => f.consultadoEm));
  assert.ok(rel.acao.length > 10);
});

test('relatório: cada evidência traz fato, regra, entidade/trecho, fonte e conclusão', async () => {
  const rel = await rodar(vetores.vetores.find((v) => v.id === 'lab-2-chave-externa'));
  const todas = rel.alertas.concat(rel.favoraveis, rel.naoVerificado.regras).flatMap((r) => r.evidencias);
  assert.ok(todas.length >= 4);
  for (const ev of todas) {
    assert.ok(ev.regra && ev.fato && ev.fonte && ev.conclusao && ev.consultadoEm, JSON.stringify(ev));
    assert.ok(ev.entidade || ev.trecho, 'evidência sem entidade nem trecho: ' + ev.regra);
    assert.ok(!/\{\w+\}/.test(ev.conclusao), 'modelo não preenchido: ' + ev.conclusao);
  }
  const a01 = rel.alertas.find((r) => r.regra === 'TC-A01').evidencias[0];
  assert.equal(a01.entidade, 'AUR-900');
  assert.equal(a01.referencia, 'AUR-C-900');
});

test('relatório: nunca usa percentuais complementares nem promessas absolutas', async () => {
  for (const v of vetores.vetores) {
    const t = JSON.stringify(await rodar(v));
    assert.ok(!/\d+\s?%\s*(seguro|confi|risco)/i.test(t), v.id);
    assert.ok(!/100% seguro|investimento garantido|empresa falsa|totalmente seguro/i.test(t), v.id);
  }
});

test('privacidade: trechos mascaram sequências de dígitos e o relatório não guarda o texto inteiro', async () => {
  const texto = 'URGENTE: informe o código 482913 e o CPF 123.456.789-00 em seguranca-conta.example agora mesmo para não perder o acesso.';
  const rel = await M.analisar({ texto }, { regras, visao: await visaoEm(vetores.agoraPadrao), agoraISO: vetores.agoraPadrao });
  const json = JSON.stringify(rel);
  assert.ok(!json.includes('482913'));
  assert.ok(!json.includes('123.456.789-00'));
  assert.ok(!json.includes(texto));
  for (const r of rel.alertas) for (const ev of r.evidencias) if (ev.trecho) assert.ok(ev.trecho.length <= 90);
});

test('contraditório: favorável e alerta juntos aparecem e reduzem a confiança', async () => {
  const visao = await visaoEm(vetores.agoraPadrao);
  const rel = await M.analisar({ texto: lab.TEXTOS['AUR-001'] + ' Também em aurora.exampel/login.' }, { regras, visao, agoraISO: vetores.agoraPadrao });
  assert.equal(rel.contraditorio.existe, true);
  assert.equal(rel.resultado.risco, 'alto');
  assert.ok(rel.favoraveis.length === 0 || rel.alertas.length > 0);
  // Texto diferente do assinado: o código vira alerta criptográfico, nunca favorável.
  assert.ok(rel.alertas.some((a) => a.regra === 'TC-A02'));
});

test('ausência de evidência não reduz o risco: pedido de senha sem registro continua em atenção', async () => {
  const rel = await M.analisar({ texto: 'Digite sua senha aqui.' }, { regras, visao: null, erroFonte: 'offline', agoraISO: vetores.agoraPadrao });
  assert.equal(rel.resultado.risco, 'atencao');
  assert.equal(rel.resultado.confianca, 'baixa');
  assert.ok(rel.fontes.some((f) => /Indisponível/.test(f.referencia)));
});

test('canal registrado aparece para a empresa citada', async () => {
  const rel = await rodar(vetores.vetores.find((v) => v.id === 'lab-2-chave-externa'));
  assert.deepEqual(rel.canalRegistrado, { emissor: 'Aurora Investimentos', dominio: 'aurora.example', referencia: 'AUR-D-001' });
});

test('texto acima do limite é analisado em parte e marcado como incompleto', async () => {
  const longo = 'a '.repeat(M.LIMITE_TEXTO);
  const rel = await M.analisar({ texto: longo }, { regras, visao: await visaoEm(vetores.agoraPadrao), agoraISO: vetores.agoraPadrao });
  assert.equal(rel.resultado.cobertura, 'parcial');
  assert.ok(rel.regrasAplicadas.some((r) => r.id === 'TC-I01'));
});

/* ---------- extração ---------- */

test('extração: links, códigos e carteiras, sem confundir e-mail, arquivo ou números', () => {
  const x = M.extrair('Veja https://a.example/x, b.example. E-mail: ana.souza@c.example; foto.jpg; R$ 1.500,00; AUR-001 e ' +
    lab.ENDERECOS.carteiraOficial + '. Dados 0x' + 'ab'.repeat(40));
  assert.deepEqual(x.links.map((l) => l.host), ['a.example', 'b.example']);
  assert.deepEqual(x.codigos, ['AUR-001']);
  assert.deepEqual(x.carteiras, [lab.ENDERECOS.carteiraOficial]);
});

test('extração: link com @ usa o destino real', () => {
  const x = M.extrair('https://aurora.example@golpe.example/login');
  assert.equal(x.links[0].host, 'golpe.example');
  assert.equal(x.links[0].temCredencial, true);
});

test('máscara e distância', () => {
  assert.equal(M.mascarar('código 123456 e tel 11 98765-4321'), 'código •••• e tel ••••');
  assert.equal(M.mascarar('AUR-001'), 'AUR-001');
  assert.equal(M.distancia('aurora.example', 'aurora.exampel'), 2);
  assert.equal(M.parecidaCom(lab.ENDERECOS.carteiraParecida, lab.ENDERECOS.carteiraOficial), true);
});


test('privacidade: parâmetros, userinfo, e-mail e segredo rotulado não vazam no relatório', async () => {
  const texto = 'Envie seu código em https://usuario:SEGREDOURL@negociacao.example/ver?token=TOKENALFA e token: SEGREDOALFA para contato@pessoal.example.';
  const rel = await M.analisar({ texto, origem: 'SEGREDOORIGEM' }, { regras, visao: await visaoEm(vetores.agoraPadrao) });
  const json = JSON.stringify(rel);
  for (const segredo of ['SEGREDOURL','TOKENALFA','SEGREDOALFA','contato@pessoal.example','SEGREDOORIGEM']) assert.ok(!json.includes(segredo), segredo);
  assert.equal(rel.origem, 'colado');
  for (const item of rel.alertas) for (const ev of item.evidencias) if (ev.trecho) assert.ok(ev.trecho.length <= 90);
});
