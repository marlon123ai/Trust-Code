'use strict';
/*
 * Verificações estáticas do site: segurança (CSP, sem HTML vindo de dados), acessibilidade básica
 * e coerência entre o HTML e o JavaScript. O comportamento no navegador foi conferido à mão
 * (ver docs/CONTINUIDADE.md); estes testes evitam regressões simples.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const site = path.join(__dirname, '..', 'site');
const html = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(site, 'js', 'app.js'), 'utf8');
const olho = fs.readFileSync(path.join(site, 'js', 'olho.js'), 'utf8');
const css = fs.readFileSync(path.join(site, 'css', 'site.css'), 'utf8');

test('compatível com a CSP do servidor: sem script nem estilo embutido no HTML', () => {
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'script embutido');
  assert.ok(!/\sstyle\s*=/i.test(html), 'atributo style');
  assert.ok(!/<style/i.test(html), 'bloco style');
  assert.ok(!/\son[a-z]+\s*=/i.test(html), 'manipulador de evento embutido');
  assert.ok(!/https?:\/\//.test(html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')), 'recurso externo no HTML');
});

test('texto de dados nunca vira HTML no site', () => {
  for (const [nome, fonte] of [['app.js', app], ['olho.js', olho]]) {
    assert.ok(!/\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write/.test(fonte), nome);
  }
});

const semComentarios = (js) => js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/** Remove os blocos @media (hover: hover) { ... }, contando chaves. */
function semBlocosHover(fonte) {
  let saida = '';
  let i = 0;
  const marca = '@media (hover: hover)';
  while (i < fonte.length) {
    const j = fonte.indexOf(marca, i);
    if (j === -1) { saida += fonte.slice(i); break; }
    saida += fonte.slice(i, j);
    let k = fonte.indexOf('{', j);
    let nivel = 0;
    do { if (fonte[k] === '{') nivel++; else if (fonte[k] === '}') nivel--; k++; } while (nivel > 0 && k < fonte.length);
    i = k;
  }
  return saida;
}

test('nada é guardado nem enviado pelo site', () => {
  assert.ok(!/localStorage|sessionStorage|indexedDB|document\.cookie/.test(semComentarios(app + '\n' + olho)));
  const fetches = app.match(/fetch\(([^)]*)\)/g) || [];
  assert.deepEqual(fetches.map((f) => f.replace(/\s+/g, '')), ["fetch('../motor/regras.json',{cache:'no-store'})"]);
  assert.ok(!/sendBeacon|XMLHttpRequest|WebSocket/.test(app + olho));
});

test('o olho não pede câmera nem microfone', () => {
  assert.ok(!/getUserMedia|mediaDevices/.test(olho + app));
});

test('todo id usado pelo JavaScript existe no HTML', () => {
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  const usados = [...app.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(usados.length > 10);
  for (const id of usados) assert.ok(ids.has(id), 'id ausente no HTML: ' + id);
  assert.equal(ids.size, [...html.matchAll(/\sid="([^"]+)"/g)].length, 'id repetido no HTML');
});

test('ícones usados existem no sprite', () => {
  const simbolos = new Set([...html.matchAll(/<symbol id="i-([\w-]+)"/g)].map((m) => m[1]));
  const usados = new Set([...html.matchAll(/href="#i-([\w-]+)"/g)].map((m) => m[1])
    .concat([...app.matchAll(/icone\('([\w-]+)'\)/g)].map((m) => m[1]))
    .concat([...app.matchAll(/icone: '([\w-]+)'/g)].map((m) => m[1])));
  for (const u of usados) assert.ok(simbolos.has(u), 'ícone ausente: ' + u);
});

test('acessibilidade básica do HTML', () => {
  assert.match(html, /<html lang="pt-BR">/);
  assert.match(html, /name="viewport" content="width=device-width, initial-scale=1"/);
  assert.ok(!/user-scalable\s*=\s*no|maximum-scale/.test(html), 'zoom bloqueado');
  assert.match(html, /class="pular" href="#conteudo"/);
  assert.equal((html.match(/<h1[\s>]/g) || []).length, 1);
  for (const m of html.matchAll(/<(textarea|input)[^>]*id="([^"]+)"/g)) {
    assert.ok(html.includes('for="' + m[2] + '"') || /type="checkbox"/.test(m[0]), 'campo sem rótulo: ' + m[2]);
  }
  for (const m of html.matchAll(/<img [^>]*>/g)) assert.match(m[0], /alt="/, 'imagem sem alt');
});

test('estilos respeitam movimento reduzido, foco visível e hover só onde existe', () => {
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /:focus-visible/);
  assert.ok(css.includes('@media (hover: hover)'));
  assert.equal(semBlocosHover(css).match(/:hover/g), null, 'regra :hover fora de @media (hover: hover)');
  assert.match(olho, /prefers-reduced-motion: reduce/);
});

test('o site não oferece download de APK que não existe', () => {
  assert.ok(!/\.apk"/i.test(html));
  assert.match(html, /O APK ainda não foi gerado/);
});

test('a página usa o mesmo motor e catálogo do app', () => {
  for (const arq of ['../motor/registro.js', '../motor/motor.js', '../motor/transacao.js']) assert.ok(html.includes('src="' + arq + '"'), arq);
  assert.match(app, /\.\.\/motor\/regras\.json/);
});
