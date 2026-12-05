#!/usr/bin/env node
/*
 * Gera os tokens visuais a partir de design/tokens.json (fonte única) e confere o contraste WCAG.
 * Saída: site/css/tokens.css. (O app Android ganha sua saída na etapa do APK.)
 * Falha se algum par declarado em "contrastes" ficar abaixo de 4,5:1 (texto normal, WCAG AA).
 * Uso: node tools/gerar-tokens.js
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.join(__dirname, '..');
const tokens = JSON.parse(fs.readFileSync(path.join(raiz, 'design', 'tokens.json'), 'utf8'));

function luminancia(hex) {
  const c = hex.replace('#', '').match(/../g).map((h) => parseInt(h, 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function contraste(a, b) {
  const [l1, l2] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

const relatorio = tokens.contrastes.map(([frente, fundo]) => {
  const r = contraste(tokens.cores[frente], tokens.cores[fundo]);
  return { frente, fundo, razao: Math.round(r * 100) / 100, ok: r >= 4.5 };
});

const linhas = [':root {'];
for (const [nome, valor] of Object.entries(tokens.cores)) linhas.push(`  --cor-${nome}: ${valor};`);
for (const [nome, valor] of Object.entries(tokens.raio)) linhas.push(`  --raio-${nome}: ${valor};`);
for (const [nome, valor] of Object.entries(tokens.tempo)) linhas.push(`  --tempo-${nome}: ${valor};`);
linhas.push(`  --fonte: ${tokens.fonte.principal};`, `  --fonte-mono: ${tokens.fonte.mono};`, '}');

fs.mkdirSync(path.join(raiz, 'site', 'css'), { recursive: true });
fs.writeFileSync(path.join(raiz, 'site', 'css', 'tokens.css'),
  '/* Gerado por tools/gerar-tokens.js a partir de design/tokens.json. Não edite à mão. */\n' + linhas.join('\n') + '\n');

for (const r of relatorio) console.log(`${r.ok ? 'ok  ' : 'FALHA'} ${r.frente} sobre ${r.fundo}: ${r.razao}:1`);
if (relatorio.some((r) => !r.ok)) {
  console.error('Há pares abaixo de 4,5:1. Ajuste design/tokens.json.');
  process.exit(1);
}
module.exports = { contraste };
