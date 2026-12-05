'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {criarServidor} = require('../tools/servidor');
async function preparar(t,opcoes={}) {
  const raiz=await fs.mkdtemp(path.join(os.tmpdir(),'trustcode-'));
  await fs.mkdir(path.join(raiz,'site')); await fs.mkdir(path.join(raiz,'motor'));
  await fs.writeFile(path.join(raiz,'site','index.html'),'<h1>Teste</h1>');
  await fs.writeFile(path.join(raiz,'motor','regras.json'),'{}');
  await fs.writeFile(path.join(raiz,'fora.json'),'SEGREDO-LOCAL');
  const server=criarServidor({raiz,...opcoes});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(raiz,{recursive:true,force:true});});
  function pedir(url='/',method='GET',headers={}) {
    return new Promise((resolve,reject)=>{
      const req=http.request({host:'127.0.0.1',port:server.address().port,path:url,method,headers},res=>{
        let body='';res.on('data',b=>body+=b);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}));
      });req.on('error',reject);req.end();
    });
  }
  return {server,raiz,pedir};
}
test('servidor: GET e HEAD preservam arquivos e cabeçalhos de proteção',async t=>{
  const {pedir}=await preparar(t);
  const r=await pedir();assert.equal(r.status,200);assert.match(r.body,/<h1>Teste/);
  assert.match(r.headers['content-security-policy'],/object-src 'none'/);
  assert.equal(r.headers['x-content-type-options'],'nosniff');
  assert.equal(r.headers['cache-control'],'no-store');
  assert.equal((await pedir('/motor/regras.json')).body,'{}');
  const head=await pedir('/','HEAD');assert.equal(head.status,200);assert.equal(head.body,'');
});
test('servidor: byte nulo e escape inválido não derrubam o serviço',async t=>{
  const {pedir}=await preparar(t);
  for (const url of ['/%00','/%ZZ','/%5c..%5cfora.json','/'+ 'a'.repeat(2050)]) assert.equal((await pedir(url)).status,400,url);
  assert.equal((await pedir()).status,200);
});
test('servidor: recusa travessia, arquivos ocultos e método de escrita',async t=>{
  const {pedir}=await preparar(t);
  for (const url of ['/../fora.json','/%2e%2e/fora.json','/motor/../../fora.json','/.env','/js/.credencial']) {
    const r=await pedir(url);assert.equal(r.status,403,url);assert.ok(!r.body.includes('SEGREDO'));
  }
  const post=await pedir('/','POST');assert.equal(post.status,405);assert.equal(post.headers.allow,'GET, HEAD');
});
test('servidor: links simbólicos não expõem arquivo fora da pasta pública',async t=>{
  const {pedir,raiz}=await preparar(t);
  await fs.symlink(path.join(raiz,'fora.json'),path.join(raiz,'site','atalho.json'));
  assert.equal((await pedir('/atalho.json')).status,403);
});
test('servidor: limite funciona, não confia no proxy e recupera após a janela',async t=>{
  let agora=0;const {pedir,server}=await preparar(t,{limiteRequisicoes:3,janelaMs:1000,agora:()=>agora});
  for(let i=0;i<3;i++) assert.equal((await pedir()).status,200);
  const r=await pedir('/','GET',{'X-Forwarded-For':'outro-cliente'});assert.equal(r.status,429);assert.equal(r.headers['retry-after'],'1');
  assert.ok(server.eventosSeguranca().some(e=>e.tipo==='limite_requisicoes'));
  agora=1001;assert.equal((await pedir()).status,200);
});
test('servidor: eventos são limitados e não contêm URL, token, IP ou corpo',async t=>{
  const {pedir,server}=await preparar(t,{limiteRequisicoes:100});
  for(let i=0;i<55;i++) await pedir('/%00?token=SEGREDOLOG');
  const eventos=server.eventosSeguranca();assert.equal(eventos.length,50);
  for(const e of eventos) assert.deepEqual(Object.keys(e),['instante','tipo','status']);
  assert.ok(!JSON.stringify(eventos).includes('SEGREDOLOG'));
});
