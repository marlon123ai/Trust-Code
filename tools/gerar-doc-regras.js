#!/usr/bin/env node
/*
 * Gera docs/REGRAS.md a partir de motor/regras.json, para a documentação nunca divergir do catálogo.
 * Uso: node tools/gerar-doc-regras.js
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.join(__dirname, '..');
const c = JSON.parse(fs.readFileSync(path.join(raiz, 'motor', 'regras.json'), 'utf8'));
const CAT = { alerta: 'Sinais de alerta', favoravel: 'Evidências favoráveis', ausente: 'Informações ausentes' };
const cond = (k) => Object.entries(k).map(([op, fs]) => op + ': ' + fs.map((f) => '`' + f + '`').join(', ')).join(' · ');

const l = [];
l.push('# Catálogo de regras do Trust Code', '');
l.push('Gerado por `tools/gerar-doc-regras.js` a partir de `motor/regras.json`. Não edite à mão.', '');
l.push('- Versão do catálogo: **' + c.versao + '**');
l.push('- ' + c.regras.length + ' regras · ' + Object.keys(c.padroes).length + ' grupos de padrões de texto');
l.push('- Regras determinísticas: padrões de texto (expressões regulares sobre o texto sem acentos), análise do endereço e verificação criptográfica do registro. Nenhum modelo generativo, nenhuma chamada externa.', '');
l.push('Força da evidência: **criptográfica** (assinatura ECDSA conferida pela raiz de confiança) > **estrutural** (formato e comparação com o registro) > **heurística** (padrões de linguagem).', '');
l.push('Gravidade: **alta** leva a "Risco alto"; **média** leva a "Atenção"; **baixa** só dá contexto e nunca eleva o risco sozinha.', '');
l.push('## Padrões de texto', '');
l.push('| Padrão | Ignora negação | Expressões |', '|---|---|---|');
for (const [nome, p] of Object.entries(c.padroes)) {
  l.push('| `' + nome + '` | ' + (p.negavel ? 'sim' : 'não') + ' | ' + p.expressoes.map((e) => '`' + e.replace(/\|/g, '\\|') + '`').join('<br>') + ' |');
}
l.push('', 'Negação: um achado é ignorado se, na mesma oração e até 30 caracteres antes, aparecer "não", "nunca", "jamais" ou "nem".', '');
for (const cat of ['alerta', 'favoravel', 'ausente']) {
  l.push('## ' + CAT[cat], '');
  for (const r of c.regras.filter((x) => x.categoria === cat)) {
    l.push('### ' + r.id + ' · ' + r.titulo, '');
    l.push('- Gravidade: ' + r.gravidade + ' · Força: ' + r.forca);
    l.push('- Condições: ' + cond(r.condicoes));
    if (r.suprime) l.push('- Esconde do relatório (para não repetir): ' + r.suprime.join(', '));
    l.push('- O que verifica: ' + r.descricao);
    l.push('- Conclusão exibida: "' + r.conclusao + '"');
    l.push('- Justificativa: ' + r.justificativa);
    l.push('- Limitações: ' + r.limitacoes);
    if (r.acao) l.push('- Ação recomendada: ' + r.acao);
    l.push('- Vetores: ' + r.testes.map((t) => '`' + t + '`').join(', '), '');
  }
}
fs.mkdirSync(path.join(raiz, 'docs'), { recursive: true });
fs.writeFileSync(path.join(raiz, 'docs', 'REGRAS.md'), l.join('\n'));
console.log('docs/REGRAS.md gerado (' + c.regras.length + ' regras).');
