/*
 * Trust Code — interface do site.
 * Usa o mesmo motor do app (../motor/*.js) e o catálogo ../motor/regras.json.
 * Todo texto entra na página por textContent: nada vindo do usuário ou do registro vira HTML.
 * Nada é guardado (sem localStorage, sem cookies) e nada é enviado.
 */
(function () {
  'use strict';

  var Reg = window.TrustCodeRegistro;
  var Motor = window.TrustCodeMotor;
  var Tx = window.TrustCodeTransacao;
  var LAB = window.TRUSTCODE_LAB || { TEXTOS: {}, ENDERECOS: {} };
  var olho = window.TrustCodeOlho ? window.TrustCodeOlho.iniciar(document.getElementById('olho-canvas'), document.getElementById('olho-2d')) : null;

  var regras = null;
  var visao = null;
  var erroFonte = null;
  var ocupado = false;
  var ultimoRelatorio = null;
  var revisaoAnalise = 0;

  /* ---------- utilidades de DOM ---------- */

  function el(tag, props) {
    var e = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (k) {
        var v = props[k];
        if (v == null || v === false) return;
        if (k === 'texto') e.textContent = v;
        else if (k === 'classe') e.className = v;
        else e.setAttribute(k, v === true ? '' : v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var f = arguments[i];
      if (f == null || f === false) continue;
      if (Array.isArray(f)) f.forEach(function (x) { if (x) e.appendChild(typeof x === 'string' ? document.createTextNode(x) : x); });
      else e.appendChild(typeof f === 'string' ? document.createTextNode(f) : f);
    }
    return e;
  }

  var SVG = 'http://www.w3.org/2000/svg';
  function icone(nome) {
    var s = document.createElementNS(SVG, 'svg');
    s.setAttribute('class', 'icone');
    s.setAttribute('aria-hidden', 'true');
    var u = document.createElementNS(SVG, 'use');
    u.setAttribute('href', '#i-' + nome);
    s.appendChild(u);
    return s;
  }

  function dataHora(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return String(iso || '');
    return d.toLocaleDateString('pt-BR') + ' às ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }
  function dataBR(iso) {
    var p = String(iso || '').slice(0, 10).split('-');
    return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : String(iso || '');
  }
  var reduzMovimento = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function rolarAte(alvo) {
    alvo.scrollIntoView({ behavior: reduzMovimento ? 'auto' : 'smooth', block: 'start' });
  }

  /* ---------- legenda do olho ---------- */

  var LEGENDAS = {
    carregando: { tom: '', icone: 'duvida', texto: 'Carregando o motor…' },
    repouso: { tom: '', icone: 'verificado', texto: 'Pronto para analisar' },
    foco: { tom: '', icone: 'verificado', texto: 'Olhando o campo de texto' },
    lendo: { tom: '', icone: 'duvida', texto: 'Lendo a mensagem…' },
    alerta: { tom: 'alerta', icone: 'alerta', texto: 'Resultado: risco alto' },
    atencao: { tom: 'atencao', icone: 'atencao', texto: 'Resultado: atenção' },
    verificado: { tom: 'verificado', icone: 'verificado', texto: 'Resultado: baixo nos itens verificados' },
    inconclusivo: { tom: 'inconclusivo', icone: 'duvida', texto: 'Resultado: inconclusivo' },
    nao_analisado: { tom: 'erro', icone: 'oculto', texto: 'Resultado: não analisado' },
    erro: { tom: 'erro', icone: 'x', texto: 'Indisponível: o motor não carregou' }
  };
  var legenda = document.getElementById('olho-legenda');
  function estadoVisual(nome, textoProprio) {
    var l = LEGENDAS[nome] || LEGENDAS.repouso;
    legenda.replaceChildren(icone(l.icone), el('span', { texto: textoProprio || l.texto }));
    if (l.tom) legenda.setAttribute('data-tom', l.tom); else legenda.removeAttribute('data-tom');
    if (olho) olho.estado(nome === 'nao_analisado' ? 'repouso' : nome === 'carregando' ? 'repouso' : nome);
  }

  /* ---------- carga do motor ---------- */

  var estadoMotor = document.getElementById('estado-motor');
  var botaoAnalisar = document.getElementById('botao-analisar');
  var botaoTx = document.getElementById('botao-tx');

  async function carregar() {
    estadoVisual('carregando');
    if (!Reg || !Motor || !Tx) return falhaMotor('Os arquivos do motor não foram carregados.');
    try {
      var resp = await fetch('../motor/regras.json', { cache: 'no-store' });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      regras = Motor.prepararRegras(await resp.json());
    } catch (e) {
      return falhaMotor('O catálogo de regras não pôde ser carregado. Abra o site com "npm start" (arquivos abertos direto do disco não carregam o catálogo).');
    }
    try {
      visao = await Reg.carregar(window.TRUSTCODE_REGISTRO, window.TRUSTCODE_RAIZ, new Date().toISOString());
    } catch (e) {
      visao = null;
      erroFonte = e && e.message ? e.message : 'registro indisponível';
    }
    botaoAnalisar.disabled = false;
    botaoTx.disabled = false;
    estadoMotor.removeAttribute('data-tom');
    estadoMotor.textContent = visao
      ? 'Pronto. Registro assinado conferido: ' + visao.itens.length + ' itens, ' + visao.confianca.emissores.length + ' empresas fictícias.'
      : 'Pronto, mas sem o registro assinado (' + erroFonte + '). Origens não poderão ser confirmadas.';
    document.getElementById('versoes').textContent = 'Motor ' + Motor.VERSAO_MOTOR + ' · regras ' + regras.versao + ' · ' + regras.regras.length + ' regras';
    document.getElementById('contagem-regras').textContent = 'as ' + regras.regras.length;
    estadoVisual('repouso');
    montarDemo();
    montarExemplosTx();
    montarLaboratorio();
  }

  function falhaMotor(msg) {
    estadoMotor.setAttribute('data-tom', 'erro');
    estadoMotor.textContent = msg;
    document.getElementById('versoes').textContent = 'Motor indisponível';
    estadoVisual('erro');
  }

  /* ---------- verificador ---------- */

  var form = document.getElementById('form-verificar');
  var campo = document.getElementById('campo-texto');
  var campoTruncada = document.getElementById('campo-truncada');
  var erroTexto = document.getElementById('erro-texto');
  var contador = document.getElementById('contador-texto');
  var areaResultado = document.getElementById('resultado');

  function atualizarContador() {
    contador.textContent = campo.value.length.toLocaleString('pt-BR') + ' / 8.000';
  }
  campo.addEventListener('input', function () {
    atualizarContador();
    if (!erroTexto.hidden && campo.value.trim()) { erroTexto.hidden = true; campo.removeAttribute('aria-invalid'); }
  });
  campo.addEventListener('focus', function () {
    if (!ocupado && olho) olho.olharPara(campo);
    if (!ocupado && !ultimoRelatorio && regras) estadoVisual('foco');
  });
  campo.addEventListener('blur', function () {
    if (olho) olho.olharPara(null);
    if (!ocupado && !ultimoRelatorio && regras) estadoVisual('repouso');
  });

  function mostrarErroCampo(msg) {
    erroTexto.replaceChildren(icone('atencao'), el('span', { texto: msg }));
    erroTexto.hidden = false;
    campo.setAttribute('aria-invalid', 'true');
    campo.focus();
  }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    analisar();
  });

  async function analisar() {
    if (ocupado || !regras) return;
    var texto = campo.value;
    if (!texto.trim()) { mostrarErroCampo('Cole uma mensagem, link, código ou carteira para analisar.'); return; }
    ocupado = true;
    var revisao = ++revisaoAnalise;
    botaoAnalisar.disabled = true;
    botaoAnalisar.setAttribute('aria-busy', 'true');
    botaoAnalisar.textContent = 'Analisando…';
    estadoVisual('lendo');
    try {
      var t0 = performance.now();
      var rel = await Motor.analisar({ texto: texto, truncada: campoTruncada.checked, origem: 'colado' },
        { regras: regras, visao: visao, erroFonte: erroFonte, agoraISO: new Date().toISOString() });
      var ms = performance.now() - t0;
      if (revisao !== revisaoAnalise) return;
      ultimoRelatorio = rel;
      mostrarRelatorio(rel, ms);
      estadoVisual(rel.resultado.risco === 'nao_analisado' ? 'nao_analisado' : rel.olho);
    } catch (e) {
      if (revisao !== revisaoAnalise) return;
      ultimoRelatorio = null;
      mostrarFalha();
      estadoVisual('erro', 'A análise falhou. Nada foi concluído.');
    } finally {
      ocupado = false;
      botaoAnalisar.disabled = false;
      botaoAnalisar.removeAttribute('aria-busy');
      botaoAnalisar.textContent = 'Analisar';
    }
  }

  function mostrarFalha() {
    areaResultado.replaceChildren(
      el('div', { classe: 'res-cabeca', 'data-risco': 'erro' },
        el('h3', { classe: 'res-titulo', id: 'resultado-titulo' }, icone('x'), 'Não foi possível concluir a análise'),
        el('p', { classe: 'res-resumo', texto: 'Isso não significa que a mensagem seja segura. O texto continua no campo acima.' }),
        el('div', { classe: 'res-acoes' }, botao('Tentar de novo', 'botao botao-primario botao-pequeno', null, analisar)))
    );
    areaResultado.hidden = false;
    areaResultado.focus({ preventScroll: true });
    rolarAte(areaResultado);
  }

  function botao(texto, classe, nomeIcone, acao) {
    var b = el('button', { type: 'button', classe: classe }, nomeIcone ? icone(nomeIcone) : null, texto);
    b.addEventListener('click', acao);
    return b;
  }

  var ROTULO_FORCA = { criptografica: 'criptográfica', estrutural: 'estrutural', heuristica: 'padrão de texto' };
  var ROTULO_GRAV = { alta: 'gravidade alta', media: 'gravidade média', baixa: 'gravidade baixa' };
  var ICONE_RISCO = { alto: 'alerta', atencao: 'atencao', baixo_nos_itens: 'verificado', inconclusivo: 'duvida', nao_analisado: 'oculto' };

  function evidenciaDetalhe(ev) {
    var linhas = [
      ['Fato observado', ev.fato],
      ['Trecho', ev.trecho],
      ['Entidade', ev.entidade],
      ['Fonte', ev.fonte],
      ['Referência', ev.referencia],
      ['Validade', ev.validade ? 'até ' + dataBR(ev.validade) : null],
      ['Consultado em', dataHora(ev.consultadoEm)],
      ['Regra aplicada', ev.regra],
      ['Conclusão', ev.conclusao]
    ].filter(function (l) { return l[1]; });
    var dl = el('dl');
    linhas.forEach(function (l) { dl.appendChild(el('dt', { texto: l[0] })); dl.appendChild(el('dd', { texto: l[1], classe: l[0] === 'Entidade' ? 'mono' : null })); });
    return el('div', { classe: 'evidencia' }, dl);
  }

  function itemRegra(r, tipo) {
    var nomeIcone = tipo === 'favoravel' ? 'check' : tipo === 'alerta' ? (r.gravidade === 'baixa' ? 'menos' : 'alerta') : 'duvida';
    var conclusao = r.evidencias.length ? r.evidencias[0].conclusao : r.descricao;
    var etiquetas = el('div', { classe: 'etiquetas' },
      el('span', { classe: 'etiqueta', texto: r.regra }),
      tipo === 'alerta' ? el('span', { classe: 'etiqueta etiqueta-' + r.gravidade, texto: ROTULO_GRAV[r.gravidade] }) : null,
      el('span', { classe: 'etiqueta', texto: 'evidência ' + ROTULO_FORCA[r.forca] }));
    var detalhes = el('details', { classe: 'evidencias' },
      el('summary', { texto: 'Ver evidências' + (r.evidencias.length > 1 ? ' (' + r.evidencias.length + ')' : '') }),
      r.evidencias.map(evidenciaDetalhe),
      el('p', { classe: 'ajuda forasco', texto: 'Por que esta regra existe: ' + r.justificativa }),
      el('p', { classe: 'ajuda', texto: 'Limitação: ' + r.limitacoes }),
      (r.referencias || []).map(function (ref) { return el('p', { classe: 'ajuda', texto: 'Base da orientação (não é consulta de reputação): ' + ref.nome + ' - ' + ref.url }); }));
    return el('li', { classe: 'item item-' + tipo, 'data-gravidade': r.gravidade },
      icone(nomeIcone),
      el('p', { classe: 'item-titulo', texto: r.titulo }),
      el('div', null, el('p', { classe: 'item-texto', texto: conclusao }), etiquetas),
      detalhes);
  }

  function bloco(num, titulo, conteudo) {
    return el('section', { classe: 'bloco', 'aria-label': titulo },
      el('h3', null, el('span', { classe: 'bloco-num', 'aria-hidden': 'true', texto: String(num) }), titulo), conteudo);
  }

  function listaOuVazio(itens, tipo, textoVazio) {
    if (!itens.length) return el('p', { classe: 'vazio', texto: textoVazio });
    return el('ul', { classe: 'itens' }, itens.map(function (r) { return itemRegra(r, tipo); }));
  }

  function mostrarRelatorio(rel, ms) {
    var r = rel.resultado;
    var cabeca = el('div', { classe: 'res-cabeca', 'data-risco': r.risco },
      el('h3', { classe: 'res-titulo', id: 'resultado-titulo' }, icone(ICONE_RISCO[r.risco] || 'duvida'), r.rotuloRisco),
      el('ul', { classe: 'res-dimensoes', 'aria-label': 'Dimensões do resultado' },
        el('li', null, 'Risco: ', el('strong', { texto: r.rotuloRisco })),
        el('li', null, 'Confiança: ', el('strong', { texto: r.rotuloConfianca })),
        el('li', null, 'Cobertura: ', el('strong', { texto: r.rotuloCobertura }))),
      el('p', { classe: 'res-resumo', texto: r.resumo }),
      el('p', { classe: 'res-meta', texto: 'Analisado neste navegador em ' + (ms < 1 ? 'menos de 1' : Math.round(ms)) + ' ms · ' +
        dataHora(rel.analisadoEm) + ' · motor ' + rel.versaoMotor + ' · regras ' + rel.versaoRegras }));

    var partes = [cabeca];
    if (rel.contraditorio.existe) {
      partes.push(el('div', { classe: 'contraditorio', role: 'note' }, icone('atencao'), el('p', { texto: rel.contraditorio.texto })));
    }
    partes.push(bloco(2, 'Principal motivo', el('p', { texto: rel.motivoPrincipal ? rel.motivoPrincipal.conclusao : 'Nenhuma regra relevante foi acionada.' })));
    partes.push(bloco(3, 'Evidências favoráveis', listaOuVazio(rel.favoraveis, 'favoravel', 'Nenhuma evidência favorável. Isso, sozinho, não indica golpe.')));
    partes.push(bloco(4, 'Sinais de alerta', listaOuVazio(rel.alertas, 'alerta', 'Nenhum sinal de alerta nas regras verificadas. Isso não significa que a mensagem seja segura.')));
    var nv = el('div', null,
      rel.naoVerificado.regras.length ? listaOuVazio(rel.naoVerificado.regras, 'ausente', '') : null,
      el('p', { classe: 'ajuda forasco', texto: 'Fora do alcance desta análise:' }),
      el('ul', { classe: 'lista-simples' }, rel.naoVerificado.foraDeAlcance.map(function (t) { return el('li', { texto: t }); })));
    partes.push(bloco(5, 'O que não foi possível verificar', nv));
    partes.push(bloco(6, 'Fontes e horários', el('ul', { classe: 'fontes' }, rel.fontes.map(function (f) {
      return el('li', null, el('strong', { texto: f.nome }),
        el('span', { texto: f.referencia + ' · consultado em ' + dataHora(f.consultadoEm) + (f.validade ? ' · válido até ' + dataBR(f.validade) : '') }));
    }))));
    var acao = el('div', { classe: 'acao-final' }, el('p', { texto: rel.acao }),
      rel.canalRegistrado ? el('p', { classe: 'canal' }, 'Canal registrado de ' + rel.canalRegistrado.emissor + ': ',
        el('code', { texto: rel.canalRegistrado.dominio }), ' (registro ' + rel.canalRegistrado.referencia + '). Digite o endereço você mesmo; não use o link da mensagem.') : null);
    partes.push(bloco(7, 'O que fazer', acao));

    var feedback = el('p', { classe: 'feedback', role: 'status' });
    partes.push(el('div', { classe: 'res-acoes' },
      botao('Ver todas as evidências', 'botao botao-secundario botao-pequeno', 'fonte', function () {
        areaResultado.querySelectorAll('details.evidencias').forEach(function (d) { d.open = true; });
      }),
      botao('Copiar relatório técnico', 'botao botao-secundario botao-pequeno', 'copiar', function () { copiarRelatorio(feedback); }),
      botao('Apagar análise', 'botao botao-texto botao-pequeno', 'lixeira', apagarAnalise)));
    partes.push(feedback);
    partes.push(el('p', { classe: 'ajuda', texto: 'Achou que o resultado está errado? Copie o relatório técnico e envie à equipe. Ele não contém a mensagem inteira, só trechos curtos mascarados.' }));

    areaResultado.replaceChildren.apply(areaResultado, partes);
    areaResultado.hidden = false;
    areaResultado.focus({ preventScroll: true });
    rolarAte(areaResultado);
  }

  async function copiarRelatorio(feedback) {
    if (!ultimoRelatorio) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(ultimoRelatorio, null, 2));
      feedback.style.color = '';
      feedback.textContent = 'Relatório copiado.';
    } catch (e) {
      feedback.style.color = 'var(--cor-risco)';
      feedback.textContent = 'O navegador não permitiu copiar. Nada foi enviado.';
    }
  }

  function apagarAnalise() {
    revisaoAnalise++;
    ultimoRelatorio = null;
    campo.value = '';
    campoTruncada.checked = false;
    atualizarContador();
    areaResultado.replaceChildren();
    areaResultado.hidden = true;
    estadoMotor.removeAttribute('data-tom');
    estadoMotor.textContent = 'Análise apagada. Nada foi guardado.';
    estadoVisual('repouso');
    campo.focus();
  }

  document.getElementById('botao-limpar').addEventListener('click', apagarAnalise);

  /* ---------- demonstração ---------- */

  var CASOS = [
    { titulo: 'Negociação com link', nota: 'Convite para acessar um domínio não confirmado.', texto: 'Quero vender meu carro. Acesse https://oferta-carro.example para negociar.' },
    { titulo: 'Taxa para reservar carro', nota: 'Pagamento antecipado merece verificação.', texto: 'Pague uma taxa antecipada para reservar o carro.' },
    { titulo: 'Código na negociação', nota: 'Pedido de código de segurança para anúncio.', texto: 'Envie seu código de verificação para concluir o anúncio do carro.' },
    { titulo: 'Cobrança de entrega', nota: 'Verifique a cobrança diretamente no serviço.', texto: 'Pague a taxa para liberar sua encomenda.' },
    { titulo: 'Negociação neutra', nota: 'Falar de um carro não prova golpe.', texto: 'Quero vender meu carro. Podemos marcar uma visita amanhã?' },
    { titulo: 'Comunicado oficial', nota: 'Assinatura válida e texto igual ao assinado.', texto: LAB.TEXTOS['AUR-001'] },
    { titulo: 'Urgente e legítimo', nota: 'Teste de falso positivo: urgência sozinha não eleva o risco.', texto: LAB.TEXTOS['AUR-004'] },
    { titulo: 'Comunicado adulterado', falha: 'LAB-1 · falha inserida', nota: 'O texto foi alterado depois de assinado.', texto: LAB.TEXTOS['AUR-003-ADULTERADO'] },
    { titulo: 'Assinado por chave estranha', falha: 'LAB-2 · falha inserida', nota: 'Diz ser da Aurora, mas a chave não está na raiz.', texto: LAB.TEXTOS['AUR-900'] },
    { titulo: 'Comunicado revogado', falha: 'LAB-3 · falha inserida', nota: 'Ainda diz "ativo", mas a lista assinada revogou.', texto: LAB.TEXTOS['AUR-002'] },
    { titulo: 'Código verdadeiro copiado', nota: 'Código real colado em outro texto.', texto: 'Aurora Investimentos: para liberar seu bônus pague a taxa de liberação via pix. Comunicado AUR-001.' },
    { titulo: 'Domínio parecido', nota: 'Dois caracteres trocados.', texto: 'Acesse aurora.exampel/login para resgatar seu saldo.' },
    { titulo: 'Pedido de código', nota: 'Urgência, pedido de código e link fora do registro.', texto: 'URGENTE: sua conta será bloqueada. Informe o código que chegou por SMS em aurora-invest.example/verificar' },
    { titulo: 'Retorno garantido', nota: 'Promessa de rendimento e pedido de pix.', texto: 'Aurora Invest: rendimento garantido de 5% ao mês, sem risco. Faça um pix para entrar.' },
    { titulo: 'Carteira parecida', nota: 'Começa e termina como a carteira registrada.', texto: 'Nova carteira para aportes: ' + LAB.ENDERECOS.carteiraParecida },
    { titulo: 'Mensagem cortada', nota: 'Só a prévia da notificação.', texto: 'Aurora Investimentos: sua aplicação', truncada: true },
    { titulo: 'Conversa comum', nota: 'Sem itens verificáveis: resultado inconclusivo.', texto: 'Oi, tudo bem? Vamos almoçar amanhã?' }
  ];

  function montarDemo() {
    var lista = document.getElementById('lista-demo');
    lista.replaceChildren.apply(lista, CASOS.filter(function (c) { return c.texto; }).map(function (c) {
      var b = el('button', { type: 'button', classe: 'cartao-demo' },
        c.falha ? el('span', { classe: 'falha', texto: c.falha }) : null,
        el('strong', { texto: c.titulo }),
        el('span', { texto: c.nota }));
      b.addEventListener('click', function () {
        if (ocupado) return;
        campo.value = c.texto;
        campoTruncada.checked = !!c.truncada;
        atualizarContador();
        erroTexto.hidden = true;
        campo.removeAttribute('aria-invalid');
        analisar();
      });
      return el('li', null, b);
    }));
  }

  /* ---------- laboratório ---------- */

  async function montarLaboratorio() {
    var corpo = document.getElementById('tabela-lab');
    var raiz = document.getElementById('lista-raiz');
    if (!visao) {
      corpo.replaceChildren(el('tr', null, el('td', { colspan: '3', texto: 'Registro indisponível: ' + erroFonte })));
      return;
    }
    var item = function (id) { return visao.itens.find(function (i) { return i.id === id; }); };
    var situacao = function (i) {
      if (!i) return el('span', { classe: 'situacao situacao-falha' }, icone('x'), 'Não encontrado');
      if (!i.assinaturaValida) return el('span', { classe: 'situacao situacao-falha' }, icone('x'), 'Recusado: assinatura inválida');
      if (i.revogado) return el('span', { classe: 'situacao situacao-atencao' }, icone('atencao'), 'Recusado: revogado pela lista assinada');
      if (i.vigencia !== 'vigente') return el('span', { classe: 'situacao situacao-atencao' }, icone('atencao'), 'Fora da validade');
      return el('span', { classe: 'situacao situacao-ok' }, icone('check'), 'Aceito');
    };
    var linhas = [
      ['LAB-1', 'Comunicado AUR-003 alterado depois de assinado (carteira trocada no texto).', ['AUR-C-003']],
      ['LAB-2', 'AUR-900 diz ser da Aurora, mas foi assinado por uma chave que não está na raiz de confiança.', ['AUR-C-900']],
      ['LAB-3', 'AUR-002 e a carteira AUR-W-002 ainda dizem "ativo", mas foram revogados na lista assinada.', ['AUR-C-002', 'AUR-W-002']],
      ['Controle', 'Comunicado AUR-001, sem alteração (deve ser aceito).', ['AUR-C-001']]
    ];
    corpo.replaceChildren.apply(corpo, linhas.map(function (l) {
      return el('tr', null, el('th', { scope: 'row', texto: l[0] }), el('td', { texto: l[1] }),
        el('td', null, l[2].map(function (id) { return el('div', null, el('code', { texto: id + ' ' }), situacao(item(id))); })));
    }));
    var itensRaiz = [];
    for (var e of visao.confianca.emissores) {
      var impressao = await Reg.impressaoDaChave(e);
      var lista = visao.situacaoRevogacao[e.id];
      itensRaiz.push(el('li', null, el('strong', { texto: e.nome + (e.ficticio ? ' (fictícia)' : '') }),
        el('code', { texto: 'Impressão da chave: ' + impressao }),
        el('span', { classe: 'ajuda', texto: 'Lista de revogação: ' + (lista === 'valida' ? 'válida' : lista || 'ausente') +
          (visao.revogacoes[e.id] ? ', até ' + dataBR(visao.revogacoes[e.id].validaAte) : '') })));
    }
    raiz.replaceChildren.apply(raiz, itensRaiz);
  }

  /* ---------- transações ---------- */

  var formTx = document.getElementById('form-tx');
  var txDados = document.getElementById('tx-dados');
  var txContrato = document.getElementById('tx-contrato');
  var txEsperado = document.getElementById('tx-esperado');
  var txErro = document.getElementById('tx-erro');
  var areaTx = document.getElementById('resultado-tx');
  var CAMPOS_TX = { dados: txDados, contrato: txContrato, esperado: txEsperado };

  function montarExemplosTx() {
    var E = LAB.ENDERECOS;
    if (!E.carteiraOficial) return;
    var exemplos = [
      { rotulo: 'Permissão ilimitada', dados: Tx.codificarChamada('095ea7b3', E.carteiraParecida, Tx.ILIMITADO), contrato: E.contratoToken, esperado: '50' },
      { rotulo: 'Limite 20× maior', dados: Tx.codificarChamada('095ea7b3', E.carteiraOficial, 1000n * 10n ** 18n), contrato: E.contratoToken, esperado: '50' },
      { rotulo: 'Envio para carteira registrada', dados: Tx.codificarChamada('a9059cbb', E.carteiraOficial, 505n * 10n ** 17n), contrato: E.contratoToken, esperado: '50,5' },
      { rotulo: 'Envio para carteira revogada', dados: Tx.codificarChamada('a9059cbb', E.carteiraAntiga, 50n * 10n ** 18n), contrato: E.contratoToken, esperado: '50' }
    ];
    var area = document.getElementById('exemplos-tx');
    area.replaceChildren.apply(area, exemplos.map(function (x) {
      return botao(x.rotulo, 'botao botao-secundario botao-pequeno', null, function () {
        txDados.value = x.dados; txContrato.value = x.contrato; txEsperado.value = x.esperado;
        decodificar();
      });
    }));
  }

  formTx.addEventListener('submit', function (ev) { ev.preventDefault(); decodificar(); });

  function decodificar() {
    Object.keys(CAMPOS_TX).forEach(function (k) { CAMPOS_TX[k].removeAttribute('aria-invalid'); });
    txErro.hidden = true;
    var r;
    try {
      r = Tx.analisarTransacao({ dados: txDados.value, contrato: txContrato.value, esperado: txEsperado.value }, visao);
    } catch (e) {
      r = { estado: 'erro' };
    }
    if (r.estado === 'entrada_invalida') {
      txErro.replaceChildren(icone('atencao'), el('span', { texto: r.mensagem }));
      txErro.hidden = false;
      var c = CAMPOS_TX[r.campo] || txDados;
      c.setAttribute('aria-invalid', 'true');
      c.setAttribute('aria-describedby', 'tx-erro');
      c.focus();
      return;
    }
    if (r.estado === 'erro') {
      areaTx.replaceChildren(el('div', { classe: 'res-cabeca', 'data-risco': 'erro' },
        el('h3', { classe: 'res-titulo', id: 'tx-titulo' }, icone('x'), 'Não foi possível decodificar'),
        el('p', { texto: 'Nada foi concluído. Não assine o que não consegue entender.' })));
      areaTx.hidden = false;
      return;
    }
    var rotulos = { alto: 'Risco alto', atencao: 'Atenção', baixo_nos_itens: 'Baixo nos itens verificados', inconclusivo: 'Inconclusivo' };
    var conf = { baixa: 'Baixa', media: 'Média', alta: 'Alta' };
    var campos = el('dl', { classe: 'campos' });
    r.campos.forEach(function (c) {
      campos.appendChild(el('dt', { texto: c.rotulo }));
      campos.appendChild(el('dd', { classe: /^0x/.test(c.valor) ? 'mono' : null }, c.valor, c.nota ? el('span', { classe: 'nota', texto: c.nota }) : null));
    });
    var sinais = r.sinais.length
      ? el('ul', { classe: 'itens' }, r.sinais.map(function (s) {
        return el('li', { classe: 'item item-alerta', 'data-gravidade': s.nivel === 'alto' ? 'alta' : 'media' },
          icone('alerta'), el('p', { classe: 'item-titulo', texto: s.titulo }), el('p', { classe: 'item-texto', texto: s.texto }));
      }))
      : el('p', { classe: 'vazio', texto: 'Nenhum sinal nas regras verificadas. Isso não significa que seja seguro.' });
    areaTx.replaceChildren(
      el('div', { classe: 'res-cabeca', 'data-risco': r.risco },
        el('h3', { classe: 'res-titulo', id: 'tx-titulo' }, icone(ICONE_RISCO[r.risco] || 'duvida'), r.titulo),
        el('ul', { classe: 'res-dimensoes' },
          el('li', null, 'Risco: ', el('strong', { texto: rotulos[r.risco] })),
          el('li', null, 'Confiança: ', el('strong', { texto: conf[r.confianca] }))),
        el('p', { classe: 'res-resumo', texto: r.resumo }),
        el('p', { classe: 'res-meta', texto: r.limite })),
      bloco('·', 'O que a transação pede', campos),
      bloco('!', 'Sinais', sinais),
      bloco('?', 'Fora do alcance', el('ul', { classe: 'lista-simples' }, r.cobertura.foraDeAlcance.map(function (t) { return el('li', { texto: t }); }))),
      el('div', { classe: 'acao-final' }, el('p', { texto: r.acao })));
    areaTx.hidden = false;
    areaTx.focus({ preventScroll: true });
    if (window.matchMedia('(max-width: 59.99em)').matches) rolarAte(areaTx);
  }

  atualizarContador();
  carregar();
})();
