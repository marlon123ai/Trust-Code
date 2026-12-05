/*
 * Trust Code — decodificação de transações (transfer e approve de tokens ERC-20).
 * Portado do Confere. Decodificar não é executar nem simular: lemos o que os dados pedem.
 * Usa a visão já verificada do registro (assinatura, revogação e validade), não o arquivo cru.
 * Roda no navegador (window.TrustCodeTransacao) e no Node (module.exports).
 */
(function (raiz, fabrica) {
  'use strict';
  var reg = typeof module === 'object' && module.exports ? require('./registro.js') : raiz.TrustCodeRegistro;
  var api = fabrica(reg);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.TrustCodeTransacao = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (reg) {
  'use strict';

  var FUNCOES = {
    a9059cbb: { nome: 'transfer(address,uint256)', acao: 'Transferir tokens', papel: 'Destinatário', aprovacao: false },
    '095ea7b3': { nome: 'approve(address,uint256)', acao: 'Conceder permissão', papel: 'Quem recebe a permissão', aprovacao: true }
  };
  var ILIMITADO = 1n << 255n;
  var LIMITE_DADOS = 20000;

  function milhar(s) { return s.replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }

  function formatarUnidades(v, decimais) {
    var neg = v < 0n;
    if (neg) v = -v;
    var base = 10n ** BigInt(decimais);
    var inteiro = milhar((v / base).toString());
    var frac = decimais ? (v % base).toString().padStart(decimais, '0').replace(/0+$/, '') : '';
    return (neg ? '-' : '') + inteiro + (frac ? ',' + frac : '');
  }

  function lerValor(bruto, decimais) {
    var t = String(bruto == null ? '' : bruto).trim();
    if (!t) return null;
    if (t.indexOf(',') !== -1) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
    var m = /^(\d{1,30})(?:\.(\d+))?$/.exec(t);
    if (!m) return { erro: 'Use apenas números, por exemplo 50 ou 50,5.' };
    var frac = m[2] || '';
    if (frac.length > decimais) return { erro: 'Use no máximo ' + decimais + ' casas decimais.' };
    return { valor: BigInt(m[1]) * 10n ** BigInt(decimais) + BigInt(frac.padEnd(decimais, '0') || '0') };
  }

  function normalizarEndereco(bruto) {
    var t = String(bruto == null ? '' : bruto).trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(t)) return { erro: 'Endereços têm 0x seguido de 40 caracteres de 0 a 9 e a até f.' };
    return { chave: t.toLowerCase() };
  }

  function codificarChamada(seletor, endereco, valor) {
    return '0x' + seletor + endereco.replace(/^0x/, '').toLowerCase().padStart(64, '0') + BigInt(valor).toString(16).padStart(64, '0');
  }

  function parecidaCom(a, b) {
    return a !== b && a.slice(2, 6) === b.slice(2, 6) && a.slice(-4) === b.slice(-4);
  }

  function itemAtivo(visao, tipos, chave) {
    return reg.procurar(visao, tipos, chave).find(reg.ativo) || null;
  }

  var COBERTURA = {
    analisado: ['Função e parâmetros lidos dos dados da transação', 'Contrato e endereço comparados ao registro assinado (assinatura, revogação e validade)',
      'Limite autorizado comparado ao valor que você informou'],
    foraDeAlcance: ['A transação não foi executada nem simulada', 'Saldo atual e permissões já existentes',
      'Funções além de transfer e approve', 'Se o contrato informado é mesmo o destino da transação']
  };

  function invalida(campo, mensagem) { return { estado: 'entrada_invalida', campo: campo, mensagem: mensagem }; }

  /**
   * entrada: { dados: '0x…', contrato?: '0x…', esperado?: '50,5' }
   * visao:   resultado de TrustCodeRegistro.carregar, ou null se o registro não carregou.
   */
  function analisarTransacao(entrada, visao) {
    var dados = String(entrada.dados == null ? '' : entrada.dados).replace(/\s+/g, '');
    if (!dados) return invalida('dados', 'Cole os dados da transação (começam com 0x).');
    if (dados.length > LIMITE_DADOS) return invalida('dados', 'Os dados são longos demais para esta análise.');
    if (!/^0x[0-9a-fA-F]*$/.test(dados)) return invalida('dados', 'Os dados devem começar com 0x e ter só números e letras de a até f.');
    if (dados.length < 10) return invalida('dados', 'Faltam dados: uma chamada tem pelo menos 0x + 8 caracteres da função.');

    var contrato = null;
    if (String(entrada.contrato || '').trim()) {
      var nc = normalizarEndereco(entrada.contrato);
      if (nc.erro) return invalida('contrato', nc.erro);
      contrato = nc.chave;
    }

    var seletor = dados.slice(2, 10).toLowerCase();
    var funcao = FUNCOES[seletor];
    var cobertura = { analisado: COBERTURA.analisado.slice(), foraDeAlcance: COBERTURA.foraDeAlcance.slice() };
    if (!visao) cobertura.foraDeAlcance.unshift('Registro assinado indisponível: contrato e endereço não foram comparados');
    if (!funcao) {
      return {
        estado: 'nao_disponivel', risco: 'inconclusivo', confianca: 'baixa', olho: 'inconclusivo', cobertura: cobertura,
        titulo: 'Não sabemos ler esta função',
        resumo: 'A função 0x' + seletor + ' não está entre as reconhecidas nesta versão (transfer e approve). Não dá para explicar o que ela autoriza.',
        campos: [{ rotulo: 'Função', valor: '0x' + seletor + ' (desconhecida)' }],
        sinais: [],
        limite: 'Não reconhecer a função não significa que ela seja perigosa, nem que seja segura.',
        acao: 'Não assine o que você não consegue entender. Peça explicação à empresa pelo canal registrado.'
      };
    }
    var corpo = dados.slice(10);
    if (corpo.length !== 128 || !/^0{24}/.test(corpo)) {
      return invalida('dados', 'Os parâmetros de ' + funcao.nome + ' estão incompletos ou fora do formato esperado.');
    }
    var alvo = '0x' + corpo.slice(24, 64).toLowerCase();
    var quantia = BigInt('0x' + corpo.slice(64));

    var rContrato = contrato && visao ? itemAtivo(visao, ['contrato'], contrato) : null;
    var rAlvo = visao ? itemAtivo(visao, ['carteira', 'contrato'], alvo) : null;
    var alvoRevogado = visao ? reg.procurar(visao, ['carteira', 'contrato'], alvo).some(function (i) { return i.assinaturaValida && i.revogado; }) : false;
    var decimais = rContrato && rContrato.decimais != null ? rContrato.decimais : null;
    var simbolo = rContrato ? (rContrato.simbolo || 'tokens') : 'unidades';
    var ilimitado = funcao.aprovacao && quantia >= ILIMITADO;
    var quantiaTxt = ilimitado ? 'Ilimitado' : decimais != null ? formatarUnidades(quantia, decimais) + ' ' + simbolo : quantia.toString() + ' unidades brutas';

    var sinais = [];
    var campos = [
      { rotulo: 'Ação', valor: funcao.acao },
      { rotulo: funcao.papel, valor: alvo, nota: rAlvo ? 'Consta no registro: ' + rAlvo.titulo + ' (' + rAlvo.nomeEmissor + ')' : 'Não consta no registro' },
      { rotulo: funcao.aprovacao ? 'Limite autorizado' : 'Quantia', valor: quantiaTxt },
      { rotulo: 'Contrato', valor: contrato || 'Não informado',
        nota: contrato ? (rContrato ? 'Consta no registro: ' + rContrato.titulo : 'Origem não reconhecida no registro') : 'Informe o contrato para identificar o token' }
    ];

    if (ilimitado) sinais.push({ nivel: 'alto', forca: 'estrutural', titulo: 'Permissão ilimitada', texto: 'O contrato poderá movimentar todo o saldo deste token, agora e no futuro, até você revogar a permissão.' });
    if (String(entrada.esperado || '').trim()) {
      if (decimais == null) {
        cobertura.foraDeAlcance.push('Comparação com o valor informado: o token não é reconhecido, então não sabemos as casas decimais');
      } else {
        var esperado = lerValor(entrada.esperado, decimais);
        if (esperado && esperado.erro) return invalida('esperado', esperado.erro);
        campos.push({ rotulo: 'Valor informado da compra', valor: formatarUnidades(esperado.valor, decimais) + ' ' + simbolo });
        if (funcao.aprovacao && !ilimitado && esperado.valor > 0n && quantia > esperado.valor * 10n) {
          sinais.push({ nivel: 'medio', forca: 'estrutural', titulo: 'Limite muito maior que a compra',
            texto: 'O limite autorizado é ' + milhar((quantia / esperado.valor).toString()) + ' vezes maior que o valor informado. A permissão não significa que os tokens já foram transferidos.' });
        }
        if (!funcao.aprovacao && quantia !== esperado.valor) {
          sinais.push({ nivel: 'medio', forca: 'estrutural', titulo: 'Quantia diferente do combinado',
            texto: 'A transação envia ' + quantiaTxt + ', mas você informou ' + formatarUnidades(esperado.valor, decimais) + ' ' + simbolo + '.' });
        }
      }
    }
    if (visao) {
      visao.itens.filter(function (i) { return (i.tipo === 'carteira' || i.tipo === 'contrato') && reg.ativo(i); }).forEach(function (r) {
        if (parecidaCom(alvo, r.chave)) sinais.push({ nivel: 'alto', forca: 'estrutural', titulo: 'Endereço parecido com um registrado', texto: 'O ' + funcao.papel.toLowerCase() + ' começa e termina como "' + r.titulo + '", mas não é o mesmo endereço.' });
      });
      if (alvoRevogado) sinais.push({ nivel: 'medio', forca: 'criptografica', titulo: 'Endereço revogado', texto: 'Este endereço já foi registrado, mas a empresa revogou o registro.' });
      else if (!rAlvo) sinais.push({ nivel: 'medio', forca: 'estrutural', titulo: funcao.papel + ' fora do registro', texto: 'Este endereço não foi cadastrado por nenhuma empresa do registro. Isso não comprova fraude.' });
      if (contrato && !rContrato) sinais.push({ nivel: 'medio', forca: 'estrutural', titulo: 'Contrato não reconhecido', texto: 'A origem do contrato não consta no registro assinado.' });
    }

    var alto = sinais.some(function (s) { return s.nivel === 'alto'; });
    var risco = alto ? 'alto' : sinais.length ? 'atencao' : (rAlvo ? 'baixo_nos_itens' : 'inconclusivo');
    var confianca = alto ? (sinais.length >= 2 ? 'alta' : 'media') : sinais.length ? 'media' : (rAlvo ? 'media' : 'baixa');
    if (!visao) confianca = 'baixa';
    return {
      estado: 'decodificado', risco: risco, confianca: confianca, cobertura: cobertura, campos: campos, sinais: sinais,
      olho: alto ? 'alerta' : sinais.length ? 'atencao' : rAlvo ? 'verificado' : 'inconclusivo',
      titulo: funcao.aprovacao ? 'Você está concedendo uma permissão' : 'Você está enviando tokens',
      resumo: funcao.aprovacao
        ? 'O endereço ' + alvo.slice(0, 10) + '…' + alvo.slice(-4) + ' poderá movimentar ' + (ilimitado ? 'uma quantidade ilimitada' : 'até ' + quantiaTxt) + ' em seu nome.'
        : 'Esta transação envia ' + quantiaTxt + ' para ' + alvo.slice(0, 10) + '…' + alvo.slice(-4) + '.',
      limite: 'Decodificar não é simular: lemos o que a transação pede, mas nada foi executado.',
      acao: funcao.aprovacao ? 'Prefira autorizar só o valor da compra. Se não reconhece quem recebe a permissão, não assine.'
        : 'Confira o endereço inteiro, caractere por caractere, antes de assinar.',
      tecnico: [{ rotulo: 'Seletor', valor: '0x' + seletor }, { rotulo: 'Função', valor: funcao.nome }, { rotulo: 'Quantia bruta', valor: quantia.toString() }]
    };
  }

  return {
    FUNCOES: FUNCOES,
    ILIMITADO: ILIMITADO,
    analisarTransacao: analisarTransacao,
    codificarChamada: codificarChamada,
    formatarUnidades: formatarUnidades,
    lerValor: lerValor
  };
});
