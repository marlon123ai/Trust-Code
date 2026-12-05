/*
 * Trust Code — olho 3D do site.
 * Renderização em tempo real com WebGL 1 e um shader escrito à mão (sem bibliotecas): globo esférico
 * iluminado, íris com profundidade, pupila, reflexos fixos na tela, pálpebras e aro externo.
 * Não usa câmera nem qualquer dado da pessoa: só a posição do ponteiro/toque na página, para olhar.
 *
 * Estados: repouso, foco, lendo, verificado, atencao, alerta, inconclusivo, pausado, erro.
 * Desempenho: resolução limitada (DPR até 1,5), pausa fora da tela e com a aba em segundo plano.
 * Movimento reduzido: sem seguir, sem piscar, sem varredura; desenha só quando o estado muda.
 * Sem WebGL (ou se o contexto cair): alternativa 2D em SVG com as mesmas cores de estado.
 */
(function () {
  'use strict';

  var VERT = 'attribute vec2 aPos; void main() { gl_Position = vec4(aPos, 0.0, 1.0); }';

  var FRAG = [
    'precision mediump float;',
    'uniform vec2 uRes; uniform float uTempo; uniform vec2 uOlhar; uniform float uAbertura; uniform float uInferior;',
    'uniform float uPupila; uniform vec3 uCor; uniform float uSat; uniform float uLeitura; uniform float uBrilho; uniform float uFalha;',
    'const vec3 FUNDO = vec3(0.027, 0.067, 0.122);',
    'const vec3 SUPERF = vec3(0.063, 0.122, 0.200);',
    'const vec3 ELEV = vec3(0.090, 0.165, 0.263);',
    'const vec3 CLARO = vec3(0.957, 0.969, 0.984);',
    'float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
    'float ruido(vec2 p) {',
    '  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);',
    '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);',
    '}',
    'void main() {',
    '  float escala = 1.08;',
    '  vec2 p = (gl_FragCoord.xy * 2.0 - uRes) / min(uRes.x, uRes.y) * escala;',
    '  float px = 2.0 / min(uRes.x, uRes.y) * escala;',
    '  float r = length(p);',
    '  vec3 L = normalize(vec3(-0.45, 0.6, 0.85));',
    '  float R = 0.64; float aroIn = R + 0.035; float aroOut = R + 0.17;',
    // halo suave do estado
    '  float halo = exp(-max(r - aroOut, 0.0) * 9.0) * smoothstep(aroOut - px, aroOut + px, r) * 0.22 * uBrilho;',
    '  vec3 cor = uCor * halo; float a = halo;',
    // aro externo: seção de um tubo iluminado, com marcas digitais
    '  if (r > aroIn - px && r < aroOut + px) {',
    '    float t = clamp((r - aroIn) / (aroOut - aroIn), 0.0, 1.0);',
    '    float s = t * 2.0 - 1.0; float h = sqrt(max(0.0, 1.0 - s * s));',
    '    vec3 n = normalize(vec3((p / max(r, 0.0001)) * s * 0.9, h));',
    '    float dif = max(dot(n, L), 0.0);',
    '    float esp = pow(max(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0), 28.0);',
    '    vec3 c = mix(FUNDO, ELEV, 0.25 + 0.75 * dif) + esp * 0.45 * CLARO;',
    '    float ang = atan(p.y, p.x);',
    '    float traco = step(0.62, fract(ang / 6.2831853 * 48.0)) * smoothstep(0.35, 0.5, t) * (1.0 - smoothstep(0.5, 0.65, t));',
    '    c += uCor * traco * 0.35 * (1.0 - uFalha * 0.6);',
    '    float m = smoothstep(aroIn - px, aroIn + px, r) * (1.0 - smoothstep(aroOut - px, aroOut + px, r));',
    '    cor = mix(cor, c, m); a = mix(a, 1.0, m);',
    '  }',
    // cavidade e globo
    '  if (r < aroIn + px) {',
    '    float mc = 1.0 - smoothstep(aroIn - px, aroIn + px, r);',
    '    vec3 c = FUNDO * 0.6;',
    '    if (r < R + px) {',
    '      float mg = 1.0 - smoothstep(R - px, R + px, r);',
    '      vec3 n = vec3(p / R, sqrt(max(0.0, 1.0 - dot(p, p) / (R * R))));',
    '      vec3 g = vec3(sin(uOlhar.x) * cos(uOlhar.y), sin(uOlhar.y), cos(uOlhar.x) * cos(uOlhar.y));',
    '      float ang = acos(clamp(dot(n, g), -1.0, 1.0));',
    '      vec3 u = normalize(cross(vec3(0.0, 1.0, 0.0), g)); vec3 v = cross(g, u);',
    '      float phi = atan(dot(n, v), dot(n, u));',
    '      float irisA = 0.50; float pupA = 0.17 * uPupila;',
    '      vec3 globo = mix(SUPERF, ELEV, 0.55) * (0.55 + 0.6 * max(dot(n, L), 0.0));',
    '      globo += uCor * smoothstep(0.93, 1.0, cos(ang * 16.0)) * 0.045 * step(irisA, ang);',
    '      float ti = ang / irisA;',
    '      float fibras = ruido(vec2(phi * 7.0, ti * 5.0 + 3.0)) * 0.6 + ruido(vec2(phi * 23.0, ti * 11.0)) * 0.4;',
    '      fibras = mix(fibras, 0.5, uFalha * 0.7);',
    '      vec3 iris = uCor * (0.35 + 0.75 * fibras);',
    '      iris = mix(iris, uCor * 1.2 + 0.06, smoothstep(0.55, 0.25, ti) * 0.5);',
    '      float seg = step(0.5, fract(phi / 6.2831853 * 24.0)) * smoothstep(0.66, 0.70, ti) * (1.0 - smoothstep(0.74, 0.78, ti));',
    '      iris += uCor * seg * 0.3;',
    '      iris *= mix(1.0, 0.25, smoothstep(0.82, 1.0, ti));',
    '      float varre = uLeitura * smoothstep(0.9, 1.0, cos(phi - uTempo * 3.2)) * smoothstep(0.2, 0.5, ti);',
    '      iris += uCor * varre * 0.6;',
    '      float mi = 1.0 - smoothstep(irisA - 0.012, irisA + 0.012, ang);',
    '      vec3 c2 = mix(globo, iris, mi);',
    '      float mp = 1.0 - smoothstep(pupA - 0.01, pupA + 0.01, ang);',
    '      vec3 pupila = FUNDO * 0.5 + uCor * 0.12 * smoothstep(pupA * 0.5, pupA, ang);',
    '      c2 = mix(c2, pupila, mp);',
    '      float esp = pow(max(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0), 60.0);',
    '      vec2 q = p - vec2(-0.22, 0.24);',
    '      float janela = smoothstep(0.075, 0.045, length(q * vec2(1.0, 1.5)));',
    '      c2 += CLARO * (esp * 0.45 + janela * 0.22);',
    '      c2 += uCor * pow(1.0 - n.z, 3.0) * 0.28;',
    // pálpebras
    '      float x = p.x / R; float borda = sqrt(max(0.0, 1.0 - x * x)) * R;',
    '      float abInf = uAbertura * (1.0 - uInferior);',
    '      float topo = mix(-0.05, 1.02, uAbertura) * borda;',
    '      float base = -mix(0.05, 1.02, abInf) * borda;',
    '      float dentro = smoothstep(base - px, base + px, p.y) * (1.0 - smoothstep(topo - px, topo + px, p.y));',
    '      c2 *= mix(0.55, 1.0, smoothstep(0.0, 0.12, topo - p.y));',
    '      vec3 palp = mix(SUPERF, ELEV, 0.3 + 0.55 * max(dot(n, L), 0.0));',
    '      float lS = (1.0 - smoothstep(0.0, 0.012 + px, abs(p.y - topo))) * (1.0 - smoothstep(0.93, 1.0, uAbertura));',
    '      float lI = (1.0 - smoothstep(0.0, 0.012 + px, abs(p.y - base))) * (1.0 - smoothstep(0.93, 1.0, abInf));',
    '      vec3 c3 = mix(palp, c2, dentro) + uCor * (lS + lI) * 0.5;',
    '      c = mix(c, c3, mg);',
    '    }',
    '    cor = mix(cor, c, mc); a = mix(a, 1.0, mc);',
    '  }',
    '  float lum = dot(cor, vec3(0.299, 0.587, 0.114));',
    '  cor = mix(vec3(lum), cor, uSat);',
    '  gl_FragColor = vec4(cor, a);',
    '}'
  ].join('\n');

  var COR = {
    marca: [0.271, 0.839, 0.816], evidencia: [0.388, 0.839, 0.627], atencao: [0.961, 0.749, 0.388],
    risco: [1.0, 0.478, 0.522], destaque: [0.443, 0.549, 1.0], cinza: [0.357, 0.42, 0.502]
  };
  var BASE = { cor: COR.marca, abertura: 0.86, inferior: 0, pupila: 1, sat: 1, leitura: 0, brilho: 0.6, falha: 0, segue: true, pisca: true };
  function estadoDe(p) { var e = {}; for (var k in BASE) e[k] = BASE[k]; for (var j in p) e[j] = p[j]; return e; }
  var ESTADOS = {
    repouso: estadoDe({}),
    foco: estadoDe({ abertura: 0.95, pupila: 0.9, brilho: 0.8 }),
    lendo: estadoDe({ abertura: 0.92, inferior: 0.08, pupila: 0.8, leitura: 1, brilho: 1, segue: false, pisca: false, varredura: true }),
    verificado: estadoDe({ cor: COR.evidencia, abertura: 0.88, inferior: 0.2, pupila: 1.05, brilho: 0.8 }),
    atencao: estadoDe({ cor: COR.atencao, abertura: 0.72, inferior: 0.12, pupila: 0.85, brilho: 0.8 }),
    alerta: estadoDe({ cor: COR.risco, abertura: 1.0, pupila: 0.62, brilho: 1.2 }),
    inconclusivo: estadoDe({ cor: COR.destaque, abertura: 0.8, inferior: 0.05, pupila: 1.1, olharFixo: [-0.12, 0.1] }),
    pausado: estadoDe({ abertura: 0.14, sat: 0.35, brilho: 0.2, segue: false, pisca: false, respira: true }),
    erro: estadoDe({ cor: COR.cinza, abertura: 0.5, sat: 0.15, falha: 1, brilho: 0, segue: false, pisca: false, olharFixo: [0, -0.18] })
  };

  function limitar(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function iniciar(canvas, alternativa) {
    var reduz = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var nomeEstado = 'repouso';
    var alvo = ESTADOS.repouso;
    var atual = { cor: alvo.cor.slice(), abertura: alvo.abertura, inferior: 0, pupila: 1, sat: 1, leitura: 0, brilho: 0.6, falha: 0, yaw: 0, pitch: 0 };
    var olharAlvo = [0, 0];
    var ponteiro = null;          // último ponto do mouse/toque na tela
    var toqueAte = 0;             // toque recente: olha para ele por um tempo
    var elementoAlvo = null;
    var proximaPiscada = 2500;
    var piscando = -1;
    var deriva = [0, 0], proximaDeriva = 0;
    var visivel = true, abaAtiva = !document.hidden;
    var t0 = performance.now(), ultimo = t0, quadro = 0;

    function usarAlternativa() {
      canvas.hidden = true;
      if (alternativa) { alternativa.hidden = false; alternativa.setAttribute('data-estado', nomeEstado); }
      return {
        estado: function (n) { nomeEstado = ESTADOS[n] ? n : 'repouso'; if (alternativa) alternativa.setAttribute('data-estado', nomeEstado); },
        olharPara: function () {}, modo: '2d'
      };
    }

    var gl = null;
    try { gl = canvas.getContext('webgl', { antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: 'low-power' }); } catch (e) { gl = null; }
    if (!gl) return usarAlternativa();

    function compilar(tipo, fonte) {
      var s = gl.createShader(tipo);
      gl.shaderSource(s, fonte);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    }
    var prog;
    try {
      prog = gl.createProgram();
      gl.attachShader(prog, compilar(gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, compilar(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    } catch (e) {
      return usarAlternativa();
    }
    gl.useProgram(prog);
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    var U = {};
    ['uRes', 'uTempo', 'uOlhar', 'uAbertura', 'uInferior', 'uPupila', 'uCor', 'uSat', 'uLeitura', 'uBrilho', 'uFalha'].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });

    var perdido = false;
    var api = { modo: '3d' };
    canvas.addEventListener('webglcontextlost', function (e) {
      e.preventDefault();
      perdido = true;
      var alt = usarAlternativa();
      api.estado = alt.estado; api.olharPara = alt.olharPara; api.modo = '2d';
    });

    function ajustarTamanho() {
      var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      var lado = Math.round(canvas.clientWidth * dpr) || 320;
      if (canvas.width !== lado || canvas.height !== lado) { canvas.width = lado; canvas.height = lado; }
    }

    function desenhar(tempo) {
      if (perdido) return;
      ajustarTamanho();
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(U.uRes, canvas.width, canvas.height);
      gl.uniform1f(U.uTempo, tempo);
      gl.uniform2f(U.uOlhar, atual.yaw, atual.pitch);
      var ab = atual.abertura;
      if (piscando >= 0) {
        var f = piscando < 70 ? 1 - piscando / 70 : Math.min(1, (piscando - 70) / 120);
        ab *= f;
      }
      gl.uniform1f(U.uAbertura, ab);
      gl.uniform1f(U.uInferior, atual.inferior);
      gl.uniform1f(U.uPupila, atual.pupila);
      gl.uniform3f(U.uCor, atual.cor[0], atual.cor[1], atual.cor[2]);
      gl.uniform1f(U.uSat, atual.sat);
      gl.uniform1f(U.uLeitura, atual.leitura);
      gl.uniform1f(U.uBrilho, atual.brilho);
      gl.uniform1f(U.uFalha, atual.falha);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    function direcaoPara(x, y) {
      var r = canvas.getBoundingClientRect();
      var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      var dx = (x - cx) / Math.max(window.innerWidth * 0.5, 1);
      var dy = (y - cy) / Math.max(window.innerHeight * 0.5, 1);
      return [limitar(dx, -1, 1) * 0.42, -limitar(dy, -1, 1) * 0.32];
    }

    function calcularOlhar(agora, seg) {
      if (alvo.varredura) return [0.26 * Math.sin(seg * 4.2), -0.08 + 0.04 * Math.sin(seg * 1.1)];
      if (elementoAlvo) {
        var r = elementoAlvo.getBoundingClientRect();
        return direcaoPara(r.left + r.width * 0.35, r.top + Math.min(r.height, 120) / 2);
      }
      if (ponteiro && alvo.segue && (ponteiro.tipo === 'mouse' || agora < toqueAte)) return direcaoPara(ponteiro.x, ponteiro.y);
      if (alvo.olharFixo) return alvo.olharFixo;
      if (agora > proximaDeriva) {
        deriva = alvo.segue ? [(Math.random() - 0.5) * 0.16, (Math.random() - 0.5) * 0.1] : [0, 0];
        proximaDeriva = agora + 1800 + Math.random() * 2200;
      }
      return deriva;
    }

    function passo(agora) {
      quadro = 0;
      if (!visivel || !abaAtiva || perdido) return;
      var dt = Math.min(64, agora - ultimo);
      ultimo = agora;
      var seg = (agora - t0) / 1000;
      var k = 1 - Math.exp(-dt / 1000 * 7);
      ['abertura', 'inferior', 'pupila', 'sat', 'leitura', 'brilho', 'falha'].forEach(function (c) { atual[c] += (alvo[c] - atual[c]) * k; });
      for (var i = 0; i < 3; i++) atual.cor[i] += (alvo.cor[i] - atual.cor[i]) * k;
      if (alvo.respira) atual.abertura = alvo.abertura + 0.04 * Math.sin(seg * 1.3);
      olharAlvo = calcularOlhar(agora, seg);
      var kOlhar = 1 - Math.exp(-dt / 1000 * (alvo.varredura ? 14 : 9));
      atual.yaw += (olharAlvo[0] - atual.yaw) * kOlhar;
      atual.pitch += (olharAlvo[1] - atual.pitch) * kOlhar;
      if (piscando >= 0) {
        piscando += dt;
        if (piscando > 190) piscando = -1;
      } else if (alvo.pisca) {
        proximaPiscada -= dt;
        if (proximaPiscada <= 0) { piscando = 0; proximaPiscada = 2800 + Math.random() * 3600; }
      }
      desenhar(seg);
      quadro = requestAnimationFrame(passo);
    }

    function retomar() {
      if (reduz) { desenhar(0); return; }
      if (!quadro && visivel && abaAtiva) { ultimo = performance.now(); quadro = requestAnimationFrame(passo); }
    }

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) { visivel = es[0].isIntersecting; if (visivel) retomar(); }, { threshold: 0.01 }).observe(canvas);
    }
    document.addEventListener('visibilitychange', function () { abaAtiva = !document.hidden; if (abaAtiva) retomar(); });
    window.addEventListener('resize', function () { if (reduz) desenhar(0); });

    if (!reduz) {
      window.addEventListener('pointermove', function (e) {
        if (e.pointerType === 'mouse') ponteiro = { x: e.clientX, y: e.clientY, tipo: 'mouse' };
      }, { passive: true });
      window.addEventListener('pointerdown', function (e) {
        ponteiro = { x: e.clientX, y: e.clientY, tipo: e.pointerType };
        if (e.pointerType !== 'mouse') toqueAte = performance.now() + 1600;
        if (e.target === canvas && piscando < 0 && alvo.pisca) piscando = 0; // reage ao toque no próprio olho
      }, { passive: true });
      document.documentElement.addEventListener('pointerleave', function () { if (ponteiro && ponteiro.tipo === 'mouse') ponteiro = null; });
    }

    api.estado = function (nome) {
      nomeEstado = ESTADOS[nome] ? nome : 'repouso';
      alvo = ESTADOS[nomeEstado];
      if (reduz) {
        ['abertura', 'inferior', 'pupila', 'sat', 'brilho', 'falha'].forEach(function (c) { atual[c] = alvo[c]; });
        atual.leitura = 0;
        atual.cor = alvo.cor.slice();
        var o = alvo.olharFixo || [0, 0];
        atual.yaw = o[0]; atual.pitch = o[1];
        desenhar(0);
      } else retomar();
    };
    api.olharPara = function (elemento) { elementoAlvo = reduz ? null : elemento; };
    api.estadoAtual = function () { return nomeEstado; };

    ajustarTamanho();
    if (reduz) desenhar(0); else retomar();
    return api;
  }

  window.TrustCodeOlho = { iniciar: iniciar, ESTADOS: Object.keys(ESTADOS) };
})();
