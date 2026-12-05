#!/usr/bin/env node
'use strict';
// Servidor de desenvolvimento local. Não recebe mensagens: a análise roda no navegador.
// OWASP Input Validation + Logging: validação antecipada e eventos sem dados do usuário.
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const TIPOS = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8',
  '.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2'};
const CABECALHOS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()', 'Cache-Control':'no-store'
};

function criarServidor(opcoes = {}) {
  const raiz = path.resolve(opcoes.raiz || path.join(__dirname,'..'));
  const limite = opcoes.limiteRequisicoes || 120;
  const janelaMs = opcoes.janelaMs || 60000;
  const agora = opcoes.agora || Date.now;
  const clientes = new Map();
  const eventos = [];
  function registrar(tipo, status) {
    eventos.push({instante:new Date().toISOString(),tipo,status});
    if (eventos.length > 50) eventos.shift();
  }
  function permitido(ip) {
    const t = agora();
    let cliente = clientes.get(ip);
    if (!cliente || t >= cliente.fim) {
      for (const [chave, valor] of clientes) if (t >= valor.fim) clientes.delete(chave);
      if (!clientes.has(ip) && clientes.size >= 1024) return false;
      cliente = {contagem:0,fim:t+janelaMs}; clientes.set(ip,cliente);
    }
    cliente.contagem++;
    if (cliente.contagem === limite+1) registrar('limite_requisicoes',429);
    return cliente.contagem <= limite;
  }
  const servidor = http.createServer({maxHeaderSize:8192,requestTimeout:15000,headersTimeout:10000}, async (req,res) => {
    function responder(status, texto, extra = {}) {
      res.writeHead(status,{...CABECALHOS,'Content-Type':'text/plain; charset=utf-8',...extra});
      res.end(req.method === 'HEAD' ? undefined : texto);
    }
    try {
      // Não confia em X-Forwarded-For; esta versão escuta somente no loopback.
      if (!permitido(req.socket.remoteAddress)) return responder(429,'Limite temporário de requisições.',{'Retry-After':String(Math.ceil(janelaMs/1000))});
      if (!['GET','HEAD'].includes(req.method)) {
        registrar('metodo_recusado',405); return responder(405,'Método não permitido.',{Allow:'GET, HEAD'});
      }
      if (!req.url || req.url.length > 2048 || !req.url.startsWith('/')) {
        registrar('entrada_invalida',400); return responder(400,'Requisição inválida.');
      }
      let caminho;
      try { caminho = decodeURIComponent(req.url.split('?')[0]); }
      catch { registrar('entrada_invalida',400); return responder(400,'Requisição inválida.'); }
      if (/[\x00-\x1f\x7f\\]/.test(caminho)) {
        registrar('entrada_invalida',400); return responder(400,'Requisição inválida.');
      }
      if (caminho.split('/').some(p=>p.startsWith('.'))) {
        registrar('caminho_recusado',403); return responder(403,'Acesso não permitido.');
      }
      if (caminho.endsWith('/')) caminho += 'index.html';
      const motor = caminho.startsWith('/motor/');
      const pasta = path.join(raiz,motor ? 'motor':'site');
      const relativo = caminho.slice(motor ? '/motor/'.length : 1);
      const tipo = TIPOS[path.extname(relativo).toLowerCase()];
      if (!tipo) return responder(404,'Não encontrado.');
      const candidato = path.resolve(pasta,relativo);
      if (!candidato.startsWith(pasta+path.sep)) return responder(403,'Acesso não permitido.');
      // Também verifica o destino real para impedir escape por links simbólicos.
      const [base, arquivo] = await Promise.all([fs.realpath(pasta),fs.realpath(candidato)]);
      if (!arquivo.startsWith(base+path.sep)) {
        registrar('caminho_recusado',403); return responder(403,'Acesso não permitido.');
      }
      const stat = await fs.stat(arquivo);
      if (!stat.isFile() || stat.size > 5*1024*1024) return responder(404,'Não encontrado.');
      const dados = req.method === 'HEAD' ? null : await fs.readFile(arquivo);
      res.writeHead(200,{...CABECALHOS,'Content-Type':tipo,'Content-Length':stat.size});
      res.end(dados);
    } catch (e) {
      const status = ['ENOENT','ENOTDIR'].includes(e.code) ? 404 : 500;
      if (status === 500) registrar('falha_interna',500);
      if (!res.headersSent) responder(status,status === 404 ? 'Não encontrado.' : 'Não foi possível concluir.');
      else res.destroy();
    }
  });
  servidor.maxConnections = 64;
  servidor.keepAliveTimeout = 5000;
  // Diagnóstico local para testes/administração; não há rota HTTP nem gravação em disco.
  servidor.eventosSeguranca = () => eventos.map(e=>({...e}));
  return servidor;
}
if (require.main === module) {
  const porta = Number(process.env.PORT) || 4322;
  criarServidor().listen(porta,'127.0.0.1',()=>console.log('Trust Code em http://localhost:'+porta));
}
module.exports = {criarServidor};
