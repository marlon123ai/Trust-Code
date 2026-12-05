/*
 * Trust Code — verificação do registro assinado.
 * Portado do Confere (ECDSA P-256 + SHA-256 via Web Crypto) com três mudanças:
 *  1. Raiz de confiança separada: as chaves públicas vêm de dados/raiz-confianca.json, que acompanha
 *     o produto. O arquivo do registro NUNCA fornece chaves, e uma mensagem muito menos.
 *  2. Registros de domínio com escopo explícito (somente o domínio, ou domínio e subdomínios).
 *  3. Lista de revogação assinada e com prazo de atualização: um registro "ativo" antigo não vence
 *     uma revogação posterior, e lista vencida aparece como informação ausente.
 * Roda no navegador (window.TrustCodeRegistro) e no Node (module.exports), sem dependências.
 */
(function (raiz, fabrica) {
  'use strict';
  var api = fabrica(raiz);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.TrustCodeRegistro = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (raiz) {
  'use strict';

  var FORMATO = 'trustcode-registro-v1';
  var FORMATO_REVOGACAO = 'trustcode-revogacoes-v1';
  var ALGORITMO = 'ECDSA P-256 com SHA-256';

  class ErroConsulta extends Error {}

  function subtle() {
    return raiz.crypto && raiz.crypto.subtle ? raiz.crypto.subtle : null;
  }

  function bytesDeBase64(b64) {
    var bin = raiz.atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function hex(buf) {
    return Array.from(new Uint8Array(buf), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  async function sha256Hex(texto) {
    var s = subtle();
    if (!s) throw new ErroConsulta('Verificação criptográfica (Web Crypto) indisponível neste ambiente.');
    return hex(await s.digest('SHA-256', new TextEncoder().encode(texto)));
  }

  /** Mesma normalização usada ao assinar o texto de um comunicado: só espaços e quebras de linha. */
  function normalizarTexto(t) {
    return String(t == null ? '' : t).normalize('NFC').replace(/\s+/g, ' ').trim();
  }

  function conteudoAssinado(r) {
    return JSON.stringify([FORMATO, r.id, r.emissor, r.tipo, r.chave, r.escopo || '', r.conteudoHash || '',
      r.titulo, r.situacao, r.validoDe, r.validoAte, r.decimais == null ? null : r.decimais, r.simbolo || '']);
  }

  function conteudoRevogacao(lista) {
    return JSON.stringify([FORMATO_REVOGACAO, lista.emissor, lista.emitidaEm, lista.validaAte,
      (lista.ids || []).slice().sort()]);
  }

  var cacheChaves = new Map();

  async function chavePublica(emissor) {
    var s = subtle();
    if (!s) throw new ErroConsulta('Verificação criptográfica (Web Crypto) indisponível neste ambiente.');
    var id = emissor.id + '|' + emissor.chavePublica.x;
    if (!cacheChaves.has(id)) {
      cacheChaves.set(id, s.importKey('jwk', emissor.chavePublica, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
        .catch(function () { cacheChaves.delete(id); throw new ErroConsulta('A chave pública de ' + emissor.nome + ' não pôde ser carregada.'); }));
    }
    return cacheChaves.get(id);
  }

  async function verificarAssinatura(emissor, conteudo, assinaturaB64) {
    if (!emissor || !assinaturaB64) return false;
    var chave = await chavePublica(emissor);
    try {
      return await subtle().verify({ name: 'ECDSA', hash: 'SHA-256' }, chave, bytesDeBase64(assinaturaB64),
        new TextEncoder().encode(conteudo));
    } catch (e) {
      return false;
    }
  }

  async function impressaoDaChave(emissor) {
    var h = await sha256Hex(JSON.stringify([emissor.chavePublica.crv, emissor.chavePublica.x, emissor.chavePublica.y]));
    return h.slice(0, 32).match(/.{4}/g).join(' ').toUpperCase();
  }

  function emissorDaRaiz(confianca, id) {
    return ((confianca && confianca.emissores) || []).find(function (e) { return e.id === id; }) || null;
  }

  /**
   * Verifica o registro inteiro uma vez e devolve uma visão já conferida.
   * Cada item recebe: assinaturaValida, revogado (pela lista), vigencia ('vigente'|'expirado'|'futuro').
   * Itens com assinatura inválida continuam na lista (para o relatório explicar), mas nunca contam como confiáveis.
   */
  async function carregar(registro, confianca, agoraISO) {
    if (!subtle()) throw new ErroConsulta('Verificação criptográfica (Web Crypto) indisponível neste ambiente.');
    if (!registro || !Array.isArray(registro.registros)) throw new ErroConsulta('O registro assinado não pôde ser carregado.');
    if (!confianca || !Array.isArray(confianca.emissores)) throw new ErroConsulta('A raiz de confiança não pôde ser carregada.');

    var hoje = String(agoraISO).slice(0, 10);
    var revogacoes = {};
    var situacaoRevogacao = {};
    for (var lista of registro.revogacoes || []) {
      var em = emissorDaRaiz(confianca, lista.emissor);
      var ok = await verificarAssinatura(em, conteudoRevogacao(lista), lista.assinatura);
      if (!ok) { situacaoRevogacao[lista.emissor] = 'invalida'; continue; }
      situacaoRevogacao[lista.emissor] = hoje > lista.validaAte ? 'vencida' : 'valida';
      revogacoes[lista.emissor] = { ids: lista.ids || [], emitidaEm: lista.emitidaEm, validaAte: lista.validaAte };
    }

    var itens = [];
    for (var r of registro.registros) {
      var emissor = emissorDaRaiz(confianca, r.emissor);
      var valida = await verificarAssinatura(emissor, conteudoAssinado(r), r.assinatura);
      var listaEmissor = revogacoes[r.emissor];
      var revogado = valida && (r.situacao === 'revogado' || !!(listaEmissor && listaEmissor.ids.indexOf(r.id) !== -1));
      itens.push(Object.assign({}, r, {
        assinaturaValida: valida,
        emissorConhecido: !!emissor,
        nomeEmissor: emissor ? emissor.nome : null,
        revogado: revogado,
        vigencia: hoje > r.validoAte ? 'expirado' : hoje < r.validoDe ? 'futuro' : 'vigente',
        revogacaoConfirmada: situacaoRevogacao[r.emissor] === 'valida'
      }));
    }
    return {
      itens: itens,
      confianca: confianca,
      geradoEm: registro.geradoEm,
      laboratorio: !!registro.laboratorio,
      situacaoRevogacao: situacaoRevogacao,
      revogacoes: revogacoes,
      consultadoEm: agoraISO
    };
  }

  /** Item confiável e utilizável agora: assinatura válida, não revogado e vigente. */
  function ativo(item) {
    return item.assinaturaValida && !item.revogado && item.vigencia === 'vigente';
  }

  function procurar(visao, tipos, chave) {
    return visao.itens.filter(function (i) { return tipos.indexOf(i.tipo) !== -1 && i.chave === chave; });
  }

  /** Domínio coberto por um registro de domínio assinado, respeitando o escopo. */
  function dominioRegistrado(visao, host) {
    var h = String(host || '').toLowerCase().replace(/\.$/, '');
    return visao.itens.filter(function (i) {
      if (i.tipo !== 'dominio') return false;
      if (h === i.chave) return true;
      return i.escopo === 'dominio-e-subdominios' && h.slice(-(i.chave.length + 1)) === '.' + i.chave;
    });
  }

  return {
    FORMATO: FORMATO,
    FORMATO_REVOGACAO: FORMATO_REVOGACAO,
    ALGORITMO: ALGORITMO,
    ErroConsulta: ErroConsulta,
    normalizarTexto: normalizarTexto,
    conteudoAssinado: conteudoAssinado,
    conteudoRevogacao: conteudoRevogacao,
    sha256Hex: sha256Hex,
    impressaoDaChave: impressaoDaChave,
    carregar: carregar,
    ativo: ativo,
    procurar: procurar,
    dominioRegistrado: dominioRegistrado
  };
});
