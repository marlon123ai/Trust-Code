/*
 * Trust Code — motor de análise determinístico.
 *
 * Não há modelo de IA aqui: o motor extrai itens da mensagem (links, códigos de comunicado, carteiras,
 * menções a empresas), calcula FATOS (consulta ao registro assinado, formato do endereço, padrões de texto
 * do catálogo) e aplica as REGRAS versionadas de motor/regras.json. O mesmo catálogo é lido pelo app
 * Android, e os vetores de tests/vetores.json valem para os dois motores.
 *
 * Resultado em três dimensões independentes: risco observado, confiança na conclusão e cobertura.
 * Relatório em 7 partes (seção 7 do prompt mestre). Tudo roda no aparelho; nada é enviado.
 *
 * Roda no navegador (window.TrustCodeMotor) e no Node (module.exports). Depende de motor/registro.js.
 */
(function (raiz, fabrica) {
  'use strict';
  var reg = typeof module === 'object' && module.exports ? require('./registro.js') : raiz.TrustCodeRegistro;
  var api = fabrica(reg);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.TrustCodeMotor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (reg) {
  'use strict';

  var VERSAO_MOTOR = '0.1.1';
  var LIMITE_TEXTO = 8000;
  var MAX_ITENS = 20;
  var MAX_EVIDENCIAS_POR_REGRA = 5;
  var ENCURTADORES = ['bit.ly', 'tinyurl.com', 'cutt.ly', 't.co', 'is.gd', 'encurtador.com.br', 'rebrand.ly',
    'shorturl.at', 'ow.ly', 'goo.gl', 'tiny.cc', 'l1nq.com', 'wa.me'];
  var EXTENSOES_ARQUIVO = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
    'txt', 'mp3', 'mp4', 'ogg', 'opus', 'apk', 'exe', 'csv', 'heic'];
  var NIVEIS = ['baixa', 'media', 'alta'];
  var ROTULO_CONFIANCA = { baixa: 'Baixa', media: 'Média', alta: 'Alta' };
  var RESULTADOS = {
    alto: { rotulo: 'Risco alto', icone: 'alerta', olho: 'alerta' },
    atencao: { rotulo: 'Atenção', icone: 'atencao', olho: 'atencao' },
    baixo_nos_itens: { rotulo: 'Baixo nos itens verificados', icone: 'verificado', olho: 'verificado' },
    inconclusivo: { rotulo: 'Inconclusivo', icone: 'duvida', olho: 'inconclusivo' },
    nao_analisado: { rotulo: 'Não analisado', icone: 'oculto', olho: 'repouso' }
  };
  var ORDEM_GRAVIDADE = { alta: 0, media: 1, baixa: 2, info: 3 };
  var ORDEM_FORCA = { criptografica: 0, estrutural: 1, heuristica: 2 };

  /* ---------- utilidades ---------- */

  function distancia(a, b) {
    if (a === b) return 0;
    var linha = [];
    for (var j = 0; j <= b.length; j++) linha[j] = j;
    for (var i = 1; i <= a.length; i++) {
      var anterior = linha[0];
      linha[0] = i;
      for (var k = 1; k <= b.length; k++) {
        var temp = linha[k];
        linha[k] = Math.min(linha[k] + 1, linha[k - 1] + 1, anterior + (a[i - 1] === b[k - 1] ? 0 : 1));
        anterior = temp;
      }
    }
    return linha[b.length];
  }

  function dataBR(iso) {
    var p = String(iso || '').slice(0, 10).split('-');
    return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : String(iso || '');
  }

  function semAcentos(t) {
    return String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  function escaparRegex(t) {
    return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** Sequências de 4 ou mais dígitos (telefone, CPF, cartão, código de verificação) viram ••••. */
  function mascarar(t) {
    return String(t).replace(/\d(?:[ .-]?\d){3,}/g, '••••');
  }

  /** Texto sem acentos e em minúsculas, com mapa de posições para recortar o trecho original. */
  function preparar(texto) {
    var norm = '';
    var mapa = [];
    for (var i = 0; i < texto.length; i++) {
      var n = texto[i].normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      for (var k = 0; k < n.length; k++) { norm += n[k]; mapa.push(i); }
    }
    mapa.push(texto.length);
    return { orig: texto, norm: norm, mapa: mapa };
  }

  // OWASP Logging: remove dados sensíveis antes de recortar evidências.
  // O comprimento é preservado para não deslocar as posições do texto analisado.
  function textoParaTrecho(texto) {
    function ocultar(s) { return '•'.repeat(s.length); }
    return texto.replace(/https?:\/\/[^\s<>"'`]+/gi, ocultar)
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, ocultar)
      .replace(/\b(senha|token|pin|cvv|codigo)(\s*[:=]\s*)([^\s,;]+)/gi,
        function (_, nome, sep, valor) { return nome + sep + ocultar(valor); });
  }

  /** Trecho mínimo ao redor de um achado, dentro da mesma frase, mascarado e com no máximo 90 caracteres. */
  function trecho(prep, inicioN, fimN) {
    var ini = prep.mapa[inicioN];
    var fim = prep.mapa[Math.min(fimN, prep.mapa.length - 1)];
    var t = prep.orig;
    var a = Math.max(0, ini - 25);
    var b = Math.min(t.length, fim + 35);
    var antes = t.slice(a, ini);
    var corte = Math.max(antes.lastIndexOf('. '), antes.lastIndexOf('! '), antes.lastIndexOf('? '));
    if (corte !== -1) a = a + corte + 2;
    var depois = t.slice(fim, b);
    var fimFrase = depois.search(/[.!?](\s|$)/);
    if (fimFrase !== -1) b = fim + fimFrase + 1;
    var inicioFrase = a === 0 || /[.!?]\s$/.test(t.slice(Math.max(0, a - 2), a));
    var s = (inicioFrase ? '' : '…') + textoParaTrecho(t).slice(a, b).trim() + (b < t.length && fimFrase === -1 ? '…' : '');
    s = mascarar(s);
    return s.length > 90 ? s.slice(0, 89) + '…' : s;
  }

  /* ---------- catálogo ---------- */

  function prepararRegras(catalogo) {
    if (!catalogo || catalogo.formato !== 'trustcode-regras-v1' || !Array.isArray(catalogo.regras)) {
      throw new Error('Catálogo de regras inválido.');
    }
    var padroes = {};
    Object.keys(catalogo.padroes || {}).forEach(function (nome) {
      var p = catalogo.padroes[nome];
      padroes[nome] = { negavel: !!p.negavel, expressoes: p.expressoes.map(function (s) { return new RegExp(s, 'g'); }) };
    });
    return { versao: catalogo.versao, regras: catalogo.regras, padroes: padroes };
  }

  /** Negação na mesma oração, logo antes do achado: "não pedimos senha", "nunca informe o código". */
  function negado(norm, i) {
    var antes = norm.slice(Math.max(0, i - 30), i).split(/[.!?;:,\n]/).pop();
    return /\b(nao|nunca|jamais|nem)\b/.test(antes);
  }

  function avaliarPadrao(p, prep) {
    var achados = [];
    p.expressoes.forEach(function (re) {
      re.lastIndex = 0;
      var m;
      while ((m = re.exec(prep.norm))) {
        if (!m[0].length) { re.lastIndex++; continue; }
        if (p.negavel && negado(prep.norm, m.index)) continue;
        achados.push({ inicio: m.index, fim: m.index + m[0].length });
      }
    });
    achados.sort(function (x, y) { return x.inicio - y.inicio; });
    // Achados sobrepostos (duas expressões na mesma frase) contam uma vez só.
    return achados.filter(function (a, i) { return i === 0 || a.inicio >= achados[i - 1].fim + 20; });
  }

  /* ---------- extração ---------- */

  var RE_LINK = /\b(?:https?:\/\/[^\s<>"'`]+|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,24}|xn--[a-z0-9-]+)(?::\d{2,5})?(?:\/[^\s<>"'`]*)?)/gi;
  var RE_CODIGO = /\b[A-Z]{2,6}-\d{3,6}\b/g;
  var RE_CARTEIRA = /\b0x[0-9a-fA-F]{40}(?![0-9a-zA-Z])/g;

  function normalizarLink(bruto, explicito) {
    var t = String(bruto);
    var comEsquema = /^https?:\/\//i.test(t) ? t : 'https://' + t;
    var u;
    try { u = new URL(comEsquema); } catch (e) { return null; }
    var host = u.hostname.replace(/\.$/, '').toLowerCase();
    if (!host || (host.indexOf('.') === -1 && host.charAt(0) !== '[')) return null;
    return {
      original: t,
      host: host,
      semWww: host.replace(/^www\./, ''),
      protocolo: explicito ? u.protocol : null,
      temCredencial: !!(u.username || u.password)
    };
  }

  function extrair(texto) {
    var links = [];
    var vistos = {};
    var m;
    RE_LINK.lastIndex = 0;
    while ((m = RE_LINK.exec(texto)) && links.length < MAX_ITENS) {
      var bruto = m[0].replace(/[.,;:!?)\]}'"»…]+$/, '');
      var explicito = /^https?:\/\//i.test(bruto);
      var antes = texto[m.index - 1];
      var depois = texto[m.index + m[0].length];
      if (!explicito && (antes === '@' || depois === '@')) continue; // parte de um e-mail
      if (!explicito && EXTENSOES_ARQUIVO.indexOf(bruto.split('/')[0].split('.').pop().toLowerCase()) !== -1) continue;
      var n = normalizarLink(bruto, explicito);
      if (!n) continue;
      var chave = (n.protocolo || '') + n.host + (n.temCredencial ? '@' : '');
      var posicao = { inicio: m.index, fim: m.index + bruto.length };
      if (vistos[chave]) { vistos[chave].posicoes.push(posicao); continue; }
      n.posicoes = [posicao];
      vistos[chave] = n;
      links.push(n);
    }
    var codigos = [];
    RE_CODIGO.lastIndex = 0;
    while ((m = RE_CODIGO.exec(texto)) && codigos.length < MAX_ITENS) {
      if (codigos.indexOf(m[0]) === -1) codigos.push(m[0]);
    }
    var carteiras = [];
    RE_CARTEIRA.lastIndex = 0;
    while ((m = RE_CARTEIRA.exec(texto)) && carteiras.length < MAX_ITENS) {
      var c = m[0].toLowerCase();
      if (carteiras.indexOf(c) === -1) carteiras.push(c);
    }
    return { links: links, codigos: codigos, carteiras: carteiras };
  }

  function mencoes(prep, confianca) {
    var achadas = [];
    ((confianca && confianca.emissores) || []).forEach(function (em) {
      var apelidos = (em.apelidos || [em.nome]).slice().sort(function (a, b) { return b.length - a.length; });
      for (var i = 0; i < apelidos.length; i++) {
        var re = new RegExp('(^|[^a-z0-9])' + escaparRegex(semAcentos(apelidos[i])) + '(?![a-z0-9])');
        var r = re.exec(prep.norm);
        if (r) {
          var ini = r.index + r[1].length;
          achadas.push({ emissor: em.id, nome: em.nome, inicio: ini, fim: ini + apelidos[i].length });
          break;
        }
      }
    });
    return achadas;
  }

  /* ---------- fatos ---------- */

  function novoFatos() { return {}; }
  function anotar(fatos, nome, ocorrencia) { (fatos[nome] = fatos[nome] || []).push(ocorrencia || {}); }
  function tem(fatos, nome) { return !!(fatos[nome] && fatos[nome].length); }

  var FONTE_REGISTRO = 'Registro assinado';
  var FONTE_ENDERECO = 'Análise do formato do endereço';

  function fatosDosLinks(fatos, links, visao) {
    var dominiosAtivos = visao ? visao.itens.filter(function (i) { return i.tipo === 'dominio' && reg.ativo(i); }) : [];
    links.forEach(function (l) {
      var base = { entidade: l.host, fonte: FONTE_ENDERECO };
      if (l.temCredencial) anotar(fatos, 'link.arroba', base);
      if (l.protocolo === 'http:') anotar(fatos, 'link.semHttps', base);
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(l.host) || l.host.charAt(0) === '[') anotar(fatos, 'link.ip', base);
      if (l.host.split('.').some(function (p) { return p.indexOf('xn--') === 0; })) anotar(fatos, 'link.punycode', base);
      if (ENCURTADORES.indexOf(l.semWww) !== -1) anotar(fatos, 'link.encurtador', base);
      if (!visao) return;

      var registrados = reg.dominioRegistrado(visao, l.semWww).filter(reg.ativo);
      if (registrados.length) {
        var r = registrados[0];
        anotar(fatos, 'link.dominioRegistrado', { entidade: l.host, emissorId: r.emissor, emissor: r.nomeEmissor, oficial: r.chave,
          fonte: FONTE_REGISTRO, referencia: r.id, validade: r.validoAte, situacaoRevogacao: visao.situacaoRevogacao[r.emissor] || 'ausente' });
        return;
      }
      anotar(fatos, 'link.foraDoRegistro', { entidade: l.host, dominioLink: l.host, fonte: FONTE_REGISTRO });
      dominiosAtivos.forEach(function (d) {
        // Subdomínio de um domínio registrado sem "dominio-e-subdominios": fora do escopo, mas não é imitação.
        if (l.semWww.slice(-(d.chave.length + 1)) === '.' + d.chave) return;
        var d1 = distancia(l.semWww, d.chave);
        var rotulo = d.chave.split('.')[0];
        if (d1 > 0 && d1 <= 2) {
          anotar(fatos, 'link.dominioParecido', { entidade: l.host, oficial: d.chave, emissor: d.nomeEmissor, emissorId: d.emissor,
            distancia: d1, fonte: FONTE_REGISTRO, referencia: d.id, validade: d.validoAte });
        } else if (rotulo.length >= 4 && l.semWww.split(/[.-]/).indexOf(rotulo) !== -1) {
          anotar(fatos, 'link.marcaEmOutroDominio', { entidade: l.host, marca: rotulo, oficial: d.chave, emissor: d.nomeEmissor,
            emissorId: d.emissor, fonte: FONTE_REGISTRO, referencia: d.id, validade: d.validoAte });
        }
      });
    });
  }

  // Contexto próximo ao convite, sem considerar palavras dentro de URLs.
  function fatosDeNegociacao(fatos, links, prep, visao) {
    links.forEach(function (l) {
      if (visao && reg.dominioRegistrado(visao, l.semWww).some(reg.ativo)) return;
      (l.posicoes || []).forEach(function (pos) {
        var inicio = Math.max(0, pos.inicio - 200);
        var janela = preparar(prep.orig.slice(inicio, Math.min(prep.orig.length, pos.fim + 80))).norm;
        janela = janela.replace(new RegExp(RE_LINK.source, 'gi'), ' ');
        if (!/\b(carro|veiculo|moto|automovel|vender|comprar|negociar|negociacao|anuncio)\b/.test(janela)) return;
        var antes = preparar(prep.orig.slice(Math.max(0, pos.inicio - 90), pos.inicio)).norm;
        var convite = /\b(acesse|acessa|acessar|entre|entra|entrar|clique|clica|clicar|abra|abrir)\b/g;
        var m;
        while ((m = convite.exec(antes))) {
          if (negado(antes, m.index)) continue;
          // Um convite não atravessa outra frase ou outro endereço.
          if (/[!?;]|\.\s|https?:\/\//.test(antes.slice(m.index + m[0].length))) continue;
          anotar(fatos, 'contexto.negociacaoExterna', {
            entidade: l.host, fonte: 'Contexto da mensagem e registro local',
            trecho: 'Convite para acessar domínio durante uma negociação.',
            referencia: 'domínio sem vínculo confirmado; não prova fraude'
          });
          break;
        }
      });
    });
  }

  async function fatosDosCodigos(fatos, codigos, visao, textoNormalizado, truncada) {
    if (!visao || !codigos.length) return;
    var hashTexto = await reg.sha256Hex(textoNormalizado);
    codigos.forEach(function (codigo) {
      var itens = reg.procurar(visao, ['comunicado'], codigo);
      if (!itens.length) { anotar(fatos, 'comunicado.desconhecido', { entidade: codigo, fonte: FONTE_REGISTRO }); return; }
      var r = itens.find(function (i) { return i.assinaturaValida; }) || itens[0];
      var base = { entidade: codigo, referencia: r.id, fonte: FONTE_REGISTRO, validade: r.validoAte, validoAte: dataBR(r.validoAte),
        titulo: r.titulo, emissorId: r.emissor, emissor: r.nomeEmissor || r.emissor };
      if (!r.assinaturaValida) { anotar(fatos, 'comunicado.assinaturaInvalida', base); return; }
      base.situacaoRevogacao = visao.situacaoRevogacao[r.emissor] || 'ausente';
      var mesmoTexto = hashTexto === r.conteudoHash;
      if (!mesmoTexto) anotar(fatos, truncada ? 'comunicado.incomparavel' : 'comunicado.conteudoDiferente', base);
      if (r.revogado) anotar(fatos, 'comunicado.revogado', base);
      if (r.vigencia !== 'vigente') anotar(fatos, 'comunicado.foraValidade', base);
      if (mesmoTexto && !r.revogado && r.vigencia === 'vigente') anotar(fatos, 'comunicado.confirmado', base);
    });
  }

  function parecidaCom(a, b) {
    return a !== b && a.slice(2, 6) === b.slice(2, 6) && a.slice(-4) === b.slice(-4);
  }

  function fatosDasCarteiras(fatos, carteiras, visao) {
    if (!visao) return;
    var confiaveis = visao.itens.filter(function (i) { return (i.tipo === 'carteira' || i.tipo === 'contrato') && reg.ativo(i); });
    carteiras.forEach(function (c) {
      var itens = reg.procurar(visao, ['carteira', 'contrato'], c).filter(function (i) { return i.assinaturaValida; });
      var r = itens[0];
      if (r) {
        var base = { entidade: c, referencia: r.id, titulo: r.titulo, emissorId: r.emissor, emissor: r.nomeEmissor, fonte: FONTE_REGISTRO,
          validade: r.validoAte, situacaoRevogacao: visao.situacaoRevogacao[r.emissor] || 'ausente' };
        if (r.revogado) anotar(fatos, 'carteira.revogada', base);
        else if (r.vigencia === 'vigente') anotar(fatos, 'carteira.oficial', base);
        else anotar(fatos, 'carteira.foraDoRegistro', { entidade: c, fonte: FONTE_REGISTRO });
        return;
      }
      anotar(fatos, 'carteira.foraDoRegistro', { entidade: c, fonte: FONTE_REGISTRO });
      confiaveis.forEach(function (o) {
        if (parecidaCom(c, o.chave)) {
          anotar(fatos, 'carteira.parecida', { entidade: c, oficial: o.chave, emissor: o.nomeEmissor, emissorId: o.emissor,
            fonte: FONTE_REGISTRO, referencia: o.id, validade: o.validoAte });
        }
      });
    });
  }

  /** Empresas citadas no texto, com e sem vínculo verificável a um item assinado da própria empresa. */
  function fatosDasMencoes(fatos, citadas) {
    var VINCULOS = ['link.dominioRegistrado', 'comunicado.confirmado', 'comunicado.conteudoDiferente', 'comunicado.revogado',
      'comunicado.foraValidade', 'comunicado.incomparavel', 'carteira.oficial', 'carteira.revogada'];
    citadas.forEach(function (m) {
      var vinculado = VINCULOS.some(function (f) {
        return (fatos[f] || []).some(function (o) { return o.emissorId === m.emissor; });
      });
      if (!vinculado) anotar(fatos, 'marca.semVinculo', { entidade: m.nome, marca: m.nome, emissorId: m.emissor, trecho: m.trecho, fonte: 'Raiz de confiança' });
      var outros = (fatos['link.dominioRegistrado'] || []).filter(function (o) { return o.emissorId !== m.emissor; });
      var proprio = (fatos['link.dominioRegistrado'] || []).some(function (o) { return o.emissorId === m.emissor; });
      if (outros.length && !proprio) {
        anotar(fatos, 'marca.linkDeOutraEmpresa', { entidade: outros[0].entidade, marca: m.nome, emissor: outros[0].emissor,
          fonte: FONTE_REGISTRO, referencia: outros[0].referencia, validade: outros[0].validade });
      }
    });
  }

  function fatosDaRevogacao(fatos, visao) {
    if (!visao) return;
    var vistos = {};
    Object.keys(fatos).forEach(function (nome) {
      fatos[nome].forEach(function (o) {
        if (!o.situacaoRevogacao || o.situacaoRevogacao === 'valida' || vistos[o.emissorId]) return;
        vistos[o.emissorId] = true;
        anotar(fatos, 'fonte.revogacaoIndisponivel', { entidade: o.emissor, emissor: o.emissor, situacao: o.situacaoRevogacao,
          fonte: 'Lista de revogação assinada' });
      });
    });
  }

  /* ---------- regras e decisão ---------- */

  function cumpre(cond, fatos) {
    var t = function (n) { return tem(fatos, n); };
    if (cond.todos && !cond.todos.every(t)) return false;
    if (cond.algum && !cond.algum.some(t)) return false;
    if (cond.nenhum && cond.nenhum.some(t)) return false;
    return true;
  }

  function preencher(modelo, ctx) {
    return String(modelo || '').replace(/\{(\w+)\}/g, function (_, k) {
      return ctx[k] == null || ctx[k] === '' ? '—' : String(ctx[k]);
    });
  }

  function ordenar(a, b) {
    var cat = { alerta: 0, favoravel: 1, ausente: 2 };
    return (cat[a.categoria] - cat[b.categoria]) || (ORDEM_GRAVIDADE[a.gravidade] - ORDEM_GRAVIDADE[b.gravidade]) ||
      (ORDEM_FORCA[a.forca] - ORDEM_FORCA[b.forca]) || (a.id < b.id ? -1 : 1);
  }

  function rebaixar(n) { return NIVEIS[Math.max(0, NIVEIS.indexOf(n) - 1)]; }

  function evidenciasDa(regra, fatos, consultadoEm, versaoRegras) {
    var ocorrencias = (fatos[regra.evidencia] || []).slice(0, MAX_EVIDENCIAS_POR_REGRA);
    var contexto = {};
    ((regra.condicoes && regra.condicoes.todos) || []).forEach(function (f) { Object.assign(contexto, (fatos[f] || [])[0] || {}); });
    return ocorrencias.map(function (o) {
      var ctx = Object.assign({}, contexto, o);
      return {
        regra: regra.id,
        categoria: regra.categoria,
        gravidade: regra.gravidade,
        fato: regra.evidencia,
        trecho: ctx.trecho || null,
        entidade: ctx.entidade || null,
        fonte: ctx.fonte || ('Catálogo de regras ' + versaoRegras),
        referencia: ctx.referencia || null,
        consultadoEm: consultadoEm,
        validade: ctx.validade || null,
        conclusao: preencher(regra.conclusao, ctx)
      };
    });
  }

  function decidir(visiveis, flags) {
    var alertas = visiveis.filter(function (r) { return r.categoria === 'alerta'; });
    if (flags.naoAnalisado) return 'nao_analisado';
    if (alertas.some(function (r) { return r.gravidade === 'alta'; })) return 'alto';
    if (alertas.some(function (r) { return r.gravidade === 'media'; })) return 'atencao';
    if (visiveis.some(function (r) { return r.categoria === 'favoravel'; })) return 'baixo_nos_itens';
    return 'inconclusivo';
  }

  /**
   * Confiança na conclusão (documentada em docs/CONTRATOS.md):
   *  alto/atenção: alta se a regra decisiva é criptográfica, ou estrutural com outro alerta relevante;
   *                média se estrutural sozinha, ou 2+ regras heurísticas; baixa se uma regra heurística só.
   *  baixo nos itens: alta com evidência criptográfica; média com evidência estrutural.
   *  inconclusivo / não analisado: baixa.
   *  Desce um nível: mensagem incompleta, registro indisponível, informações contraditórias e,
   *  para resultado favorável, revogação não confirmada.
   */
  function calcularConfianca(risco, visiveis, disparadas, flags) {
    var nivel = 'baixa';
    if (risco === 'alto' || risco === 'atencao') {
      var g = risco === 'alto' ? 'alta' : 'media';
      var relevantes = visiveis.filter(function (r) { return r.categoria === 'alerta' && r.gravidade !== 'baixa'; });
      var decisivas = relevantes.filter(function (r) { return r.gravidade === g; });
      var heuristicas = disparadas.filter(function (r) { return r.categoria === 'alerta' && r.forca === 'heuristica' && r.gravidade !== 'baixa'; });
      if (decisivas.some(function (r) { return r.forca === 'criptografica'; })) nivel = 'alta';
      else if (decisivas.some(function (r) { return r.forca === 'estrutural'; })) nivel = relevantes.length >= 2 ? 'alta' : 'media';
      else nivel = heuristicas.length >= 2 ? 'media' : 'baixa';
    } else if (risco === 'baixo_nos_itens') {
      nivel = visiveis.some(function (r) { return r.categoria === 'favoravel' && r.forca === 'criptografica'; }) ? 'alta' : 'media';
      if (flags.revogacaoIndisponivel) nivel = rebaixar(nivel);
    }
    if (flags.truncada || flags.registroIndisponivel || flags.contraditorio) nivel = rebaixar(nivel);
    return nivel;
  }

  function cobertura(extraido, citadas, prep, flags, catalogo) {
    var analisado = [];
    var fora = [];
    if (flags.naoAnalisado) {
      return { nivel: 'nenhuma', rotulo: 'Nada analisado', analisado: [],
        foraDeAlcance: [flags.oculta ? 'Conteúdo ocultado pelo sistema ou pelo aplicativo' : 'Não havia texto para analisar (imagens não são lidas)'] };
    }
    analisado.push('Texto ' + (flags.truncada ? 'recebido (incompleto)' : 'da mensagem') + ': ' + Object.keys(catalogo.padroes).length +
      ' grupos de padrões de linguagem do catálogo ' + catalogo.versao);
    var n = extraido.links.length;
    if (n) analisado.push(n + (n === 1 ? ' link: formato do endereço' : ' links: formato do endereço') + (flags.registroIndisponivel ? '' : ' e domínio comparado ao registro assinado'));
    n = extraido.codigos.length;
    if (n && !flags.registroIndisponivel) analisado.push(n + (n === 1 ? ' código de comunicado' : ' códigos de comunicado') + ': assinatura, validade, revogação e texto assinado');
    n = extraido.carteiras.length;
    if (n && !flags.registroIndisponivel) analisado.push(n + (n === 1 ? ' carteira' : ' carteiras') + ': registro assinado e semelhança com carteiras registradas');
    if (citadas.length) analisado.push('Empresa citada: ' + citadas.map(function (c) { return c.nome; }).join(', '));
    if (flags.truncada) fora.push('A parte da mensagem que não chegou');
    if (flags.registroIndisponivel) fora.push('Registro assinado: indisponível nesta análise');
    if (extraido.links.length) fora.push('Os links não foram abertos: destino final, página e redirecionamentos');
    fora.push('Quem enviou a mensagem (número ou perfil)');
    fora.push('Imagens, áudios e anexos');
    if (extraido.carteiras.length) fora.push('Saldo e histórico das carteiras na blockchain');
    fora.push('Empresas fora do registro de laboratório');
    fora.push('Bancos, órgãos públicos e serviços de reputação (não integrados)');
    var parcial = flags.truncada || flags.registroIndisponivel;
    return { nivel: parcial ? 'parcial' : 'completa', rotulo: parcial ? 'Análise parcial' : 'Texto completo, no escopo abaixo',
      analisado: analisado, foraDeAlcance: fora };
  }

  function fontes(visao, fatos, catalogo, consultadoEm, erroFonte) {
    var lista = [];
    if (visao) {
      lista.push({ nome: 'Registro assinado' + (visao.laboratorio ? ' do laboratório (dados fictícios)' : ''),
        referencia: 'Gerado em ' + dataBR(visao.geradoEm) + ' · ' + reg.ALGORITMO, consultadoEm: consultadoEm, validade: null });
      lista.push({ nome: 'Raiz de confiança embarcada', referencia: visao.confianca.emissores.map(function (e) { return e.nome; }).join(', '),
        consultadoEm: consultadoEm, validade: null });
      var emissores = {};
      Object.keys(fatos).forEach(function (f) { fatos[f].forEach(function (o) { if (o.situacaoRevogacao) emissores[o.emissorId] = o.emissor; }); });
      Object.keys(emissores).forEach(function (id) {
        var l = visao.revogacoes[id];
        lista.push({ nome: 'Lista de revogação de ' + emissores[id],
          referencia: l ? 'Emitida em ' + dataBR(l.emitidaEm) + ' · situação: ' + (visao.situacaoRevogacao[id] || 'ausente') : 'Não encontrada',
          consultadoEm: consultadoEm, validade: l ? l.validaAte : null });
      });
    } else {
      lista.push({ nome: 'Registro assinado', referencia: 'Indisponível: ' + (erroFonte || 'não carregado'), consultadoEm: consultadoEm, validade: null });
    }
    lista.push({ nome: 'Catálogo de regras', referencia: 'Versão ' + catalogo.versao + ' · motor ' + VERSAO_MOTOR, consultadoEm: consultadoEm, validade: null });
    return lista;
  }

  var ACAO_PADRAO = {
    alto: 'Não siga as instruções da mensagem. Confirme com a empresa por um canal que você já conhece.',
    atencao: 'Confirme com a empresa por um canal que você já conhece antes de agir.',
    baixo_nos_itens: 'Leia com atenção antes de autorizar qualquer pagamento.',
    inconclusivo: 'Sem vínculo verificável: confirme com a empresa por um canal que você já conhece, não pelos contatos da mensagem.',
    nao_analisado: 'Abra a mensagem e cole o texto para analisar.'
  };

  function resumo(risco, principal, flags, segundo) {
    var c = principal ? principal.conclusao : '';
    var extra = segundo ? ' Além disso: ' + segundo.titulo.charAt(0).toLowerCase() + segundo.titulo.slice(1) + '.' : '';
    if (risco === 'alto') return 'Alto risco: ' + c + extra;
    if (risco === 'atencao') return 'Atenção: ' + c + extra;
    if (risco === 'baixo_nos_itens') {
      return c + (principal && principal.regra === 'TC-F01' ? ' Isso não garante a rentabilidade de uma oferta.' : ' Isso não confirma quem enviou a mensagem.');
    }
    if (risco === 'nao_analisado') return c || 'Conteúdo indisponível para análise.';
    var motivos = [];
    if (flags.truncada) motivos.push('só recebemos parte da mensagem');
    if (flags.semVinculo) motivos.push('não encontramos vínculo verificável com a empresa citada');
    if (flags.registroIndisponivel) motivos.push('o registro assinado não pôde ser consultado');
    if (!motivos.length) motivos.push('nenhuma evidência favorável nem sinal de alerta relevante foi encontrado nas regras verificadas');
    return 'Não foi possível confirmar: ' + motivos.join(' e ') + '. Isso não significa que a mensagem seja segura.';
  }

  /**
   * Analisa uma mensagem.
   * entrada:  { texto, truncada?, oculta?, origem? ('colado' | 'notificacao' | 'tela') }
   * contexto: { regras (de prepararRegras), visao (de TrustCodeRegistro.carregar) ou null, erroFonte?, agoraISO }
   */
  async function analisar(entrada, contexto) {
    var catalogo = contexto.regras;
    var visao = contexto.visao || null;
    var consultadoEm = contexto.agoraISO || new Date().toISOString();
    var bruto = String((entrada && entrada.texto) == null ? '' : entrada.texto);
    var flags = { truncada: !!(entrada && entrada.truncada), oculta: !!(entrada && entrada.oculta), registroIndisponivel: !visao };
    if (bruto.length > LIMITE_TEXTO) { bruto = bruto.slice(0, LIMITE_TEXTO); flags.truncada = true; }
    var texto = flags.oculta ? '' : reg.normalizarTexto(bruto);
    flags.naoAnalisado = flags.oculta || !texto;

    var fatos = novoFatos();
    var prep = preparar(texto);
    var extraido = { links: [], codigos: [], carteiras: [] };
    var citadas = [];
    if (flags.oculta) anotar(fatos, 'entrada.oculta', { fonte: 'Sistema' });
    else if (!texto) anotar(fatos, 'entrada.semTexto', { fonte: 'Entrada' });
    if (flags.truncada && texto) anotar(fatos, 'entrada.truncada', { fonte: 'Entrada' });
    if (!visao) anotar(fatos, 'fonte.registroIndisponivel', { trecho: contexto.erroFonte || 'o registro não foi carregado.', fonte: 'Registro assinado' });

    if (texto) {
      Object.keys(catalogo.padroes).forEach(function (nome) {
        avaliarPadrao(catalogo.padroes[nome], prep).slice(0, MAX_EVIDENCIAS_POR_REGRA).forEach(function (a) {
          anotar(fatos, 'texto.' + nome, { trecho: trecho(prep, a.inicio, a.fim), referencia: 'padrão ' + nome });
        });
      });
      extraido = extrair(texto);
      fatosDosLinks(fatos, extraido.links, visao);
      fatosDeNegociacao(fatos, extraido.links, prep, visao);
      await fatosDosCodigos(fatos, extraido.codigos, visao, texto, flags.truncada);
      fatosDasCarteiras(fatos, extraido.carteiras, visao);
      if (visao) {
        citadas = mencoes(prep, visao.confianca).map(function (m) { m.trecho = trecho(prep, m.inicio, m.fim); return m; });
        fatosDasMencoes(fatos, citadas);
      }
      fatosDaRevogacao(fatos, visao);
    }

    var disparadas = catalogo.regras.filter(function (r) { return cumpre(r.condicoes || {}, fatos); });
    var suprimidas = {};
    disparadas.forEach(function (r) { (r.suprime || []).forEach(function (id) { suprimidas[id] = r.id; }); });
    var visiveis = disparadas.filter(function (r) { return !suprimidas[r.id]; }).sort(ordenar);

    flags.revogacaoIndisponivel = tem(fatos, 'fonte.revogacaoIndisponivel');
    flags.semVinculo = tem(fatos, 'marca.semVinculo');
    var temFavoravel = visiveis.some(function (r) { return r.categoria === 'favoravel'; });
    var alertasRelevantes = visiveis.filter(function (r) { return r.categoria === 'alerta' && r.gravidade !== 'baixa'; });
    flags.contraditorio = temFavoravel && alertasRelevantes.length > 0;

    var risco = decidir(visiveis, flags);
    var nivelConfianca = calcularConfianca(risco, visiveis, disparadas, flags);

    var porRegra = {};
    visiveis.forEach(function (r) { porRegra[r.id] = evidenciasDa(r, fatos, consultadoEm, catalogo.versao); });
    var item = function (r) {
      return { regra: r.id, titulo: r.titulo, gravidade: r.gravidade, forca: r.forca, descricao: r.descricao,
        justificativa: r.justificativa, referencias: r.referencias || [], limitacoes: r.limitacoes, evidencias: porRegra[r.id] };
    };
    var favoraveis = visiveis.filter(function (r) { return r.categoria === 'favoravel'; }).map(item);
    var alertas = visiveis.filter(function (r) { return r.categoria === 'alerta'; }).map(item);
    var ausentes = visiveis.filter(function (r) { return r.categoria === 'ausente'; }).map(item);

    var regraPrincipal = risco === 'alto' || risco === 'atencao' ? alertasRelevantes[0]
      : risco === 'baixo_nos_itens' ? visiveis.find(function (r) { return r.categoria === 'favoravel'; })
      : visiveis.find(function (r) { return r.categoria === 'ausente'; }) || null;
    var principal = regraPrincipal ? { regra: regraPrincipal.id, titulo: regraPrincipal.titulo,
      conclusao: (porRegra[regraPrincipal.id][0] || {}).conclusao || regraPrincipal.descricao } : null;
    if (risco === 'inconclusivo' && flags.truncada) {
      var r1 = visiveis.find(function (r) { return r.id === 'TC-I01'; });
      if (r1) principal = { regra: r1.id, titulo: r1.titulo, conclusao: porRegra[r1.id][0].conclusao };
    }
    var acaoRegra = regraPrincipal && regraPrincipal.acao && risco !== 'inconclusivo' ? regraPrincipal.acao : null;
    if (risco === 'inconclusivo' && flags.truncada) acaoRegra = 'Abra a mensagem completa e analise de novo.';

    var cob = cobertura(extraido, citadas, prep, flags, catalogo);
    var canal = null;
    var emissorRef = (citadas[0] && citadas[0].emissor) || ((fatos['comunicado.conteudoDiferente'] || fatos['comunicado.assinaturaInvalida'] ||
      fatos['link.dominioParecido'] || fatos['link.marcaEmOutroDominio'] || [])[0] || {}).emissorId;
    if (emissorRef && visao) {
      var d = visao.itens.find(function (i) { return i.tipo === 'dominio' && i.emissor === emissorRef && reg.ativo(i); });
      if (d) canal = { emissor: d.nomeEmissor, dominio: d.chave, referencia: d.id };
    }

    var res = RESULTADOS[risco];
    return {
      formato: 'trustcode-relatorio-v1',
      versaoMotor: VERSAO_MOTOR,
      versaoRegras: catalogo.versao,
      origem: entrada && ['colado', 'notificacao', 'tela'].indexOf(entrada.origem) !== -1 ? entrada.origem : 'colado',
      analisadoEm: consultadoEm,
      // 1. Resultado curto, com texto e ícone (três dimensões independentes).
      resultado: {
        risco: risco,
        rotuloRisco: res.rotulo,
        icone: res.icone,
        confianca: nivelConfianca,
        rotuloConfianca: ROTULO_CONFIANCA[nivelConfianca],
        cobertura: cob.nivel,
        rotuloCobertura: cob.rotulo,
        resumo: resumo(risco, principal, flags, (risco === 'alto' || risco === 'atencao') ? alertasRelevantes[1] : null)
      },
      // 2. Principal motivo.
      motivoPrincipal: principal,
      // 3. Evidências favoráveis.  4. Sinais de alerta.  5. O que não foi possível verificar.
      favoraveis: favoraveis,
      alertas: alertas,
      naoVerificado: { regras: ausentes, foraDeAlcance: cob.foraDeAlcance },
      // 6. Fontes e horários.
      fontes: fontes(visao, fatos, catalogo, consultadoEm, contexto.erroFonte),
      // 7. Ação recomendada.
      acao: acaoRegra || ACAO_PADRAO[risco],
      canalRegistrado: canal,
      cobertura: cob,
      contraditorio: flags.contraditorio
        ? { existe: true, texto: 'Há evidências favoráveis e sinais de alerta na mesma mensagem. Os dois lados aparecem abaixo; a confiança foi reduzida.' }
        : { existe: false, texto: '' },
      regrasAplicadas: disparadas.slice().sort(ordenar).map(function (r) {
        return { id: r.id, titulo: r.titulo, categoria: r.categoria, gravidade: r.gravidade, suprimidaPor: suprimidas[r.id] || null };
      }),
      olho: res.olho
    };
  }

  return {
    VERSAO_MOTOR: VERSAO_MOTOR,
    LIMITE_TEXTO: LIMITE_TEXTO,
    prepararRegras: prepararRegras,
    analisar: analisar,
    extrair: extrair,
    mascarar: mascarar,
    distancia: distancia,
    parecidaCom: parecidaCom,
    semAcentos: semAcentos
  };
});
