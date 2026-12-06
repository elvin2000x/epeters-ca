/* Cat pics: a client-side filter so a photo keeps the shapes and colours a cat can use.
   WebGL does the work. If WebGL is missing, the same steps run on canvas.
   Nothing is uploaded. */
(function () {
  'use strict';

  var MAX_SIDE = 2048;

  // Machado, Oliveira and Fernandes 2009, deuteranopia, severity 1.0.
  // Linear sRGB. From the authors' table:
  // https://www.inf.ufrgs.br/~oliveira/pubs_files/CVD_Simulation/CVD_Simulation.html
  var DEUTAN = [
    0.367322, 0.860646, -0.227968,
    0.280085, 0.672501, 0.047413,
    -0.011820, 0.042940, 0.968881
  ];

  function $(id) { return document.getElementById(id); }

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  function toLin(c) {
    c = c / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function toByte(c) {
    if (c < 0) c = 0;
    else if (c > 1) c = 1;
    var s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    return s < 0 ? 0 : s > 1 ? 255 : Math.round(s * 255);
  }

  function gradePixel(r, g, b, colour, lift, warm) {
    r = toLin(r); g = toLin(g); b = toLin(b);
    var l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
    var m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
    var s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
    var l_ = Math.pow(Math.max(l, 0), 1 / 3);
    var m_ = Math.pow(Math.max(m, 0), 1 / 3);
    var s_ = Math.pow(Math.max(s, 0), 1 / 3);
    var L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
    var a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
    var bb = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;

    bb += a * colour * 0.82;
    a *= (1 - colour * 0.65);
    bb *= 1 + warm * 0.42;
    a *= 1 - warm * 0.28;
    if (a > 0.4) a = 0.4; else if (a < -0.4) a = -0.4;
    if (bb > 0.4) bb = 0.4; else if (bb < -0.4) bb = -0.4;

    var shadow = L < 0.05 ? 1 : L > 0.70 ? 0 : 1 - (L - 0.05) / 0.65;
    var toe = Math.pow(Math.max(L, 0), 1 - 0.22 * lift);
    L = L + (toe - L) * shadow * lift;
    L += lift * shadow * 0.06 * (1 - L);
    if (L < 0) L = 0;

    var l2 = L + 0.3963377774 * a + 0.2158037573 * bb;
    var m2 = L - 0.1055613458 * a - 0.0638541728 * bb;
    var s2 = L - 0.0894841775 * a - 1.2914855480 * bb;
    l2 = l2 * l2 * l2; m2 = m2 * m2 * m2; s2 = s2 * s2 * s2;
    var R = 4.0767416621 * l2 - 3.3077115913 * m2 + 0.2309699292 * s2;
    var G = -1.2684380046 * l2 + 2.6097574011 * m2 - 0.3413193965 * s2;
    var B = -0.0041960863 * l2 - 0.7034186147 * m2 + 1.7076147010 * s2;
    var peak = Math.max(R, G, B);
    if (peak > 1) { R /= peak; G /= peak; B /= peak; }
    return [toByte(R), toByte(G), toByte(B)];
  }

  function deutanPixel(r, g, b, keep) {
    r = toLin(r); g = toLin(g); b = toLin(b);
    var R = DEUTAN[0] * r + DEUTAN[1] * g + DEUTAN[2] * b;
    var G = DEUTAN[3] * r + DEUTAN[4] * g + DEUTAN[5] * b;
    var B = DEUTAN[6] * r + DEUTAN[7] * g + DEUTAN[8] * b;
    if (R < 0) R = 0;
    if (G < 0) G = 0;
    if (B < 0) B = 0;
    var peak = Math.max(R, G, B);
    if (peak > 1) { R /= peak; G /= peak; B /= peak; }
    var y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    R = y + (R - y) * keep;
    G = y + (G - y) * keep;
    B = y + (B - y) * keep;
    return [toByte(R), toByte(G), toByte(B)];
  }

  function canvas2d(w, h) {
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  function fit(src, maxSide) {
    var sw = src.width, sh = src.height;
    var scale = Math.min(1, maxSide / Math.max(sw, sh));
    var w = Math.max(1, Math.round(sw * scale));
    var h = Math.max(1, Math.round(sh * scale));
    var c = canvas2d(w, h);
    var ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, w, h);
    return c;
  }

  function sigmas(catblur, w, h) {
    var shortSide = Math.min(w, h);
    var mild = shortSide * (0.0055 + 0.0095 * catblur);
    return { mild: mild, strong: mild * 2.2 };
  }

  /* ---------- WebGL ---------- */

  var VERT = [
    'attribute vec2 aPos;',
    'varying vec2 vUv;',
    'void main(){',
    '  vUv = aPos * 0.5 + 0.5;',
    '  gl_Position = vec4(aPos, 0.0, 1.0);',
    '}'
  ].join('\n');

  var FS_BLIT = [
    'precision highp float;',
    'uniform sampler2D uTex;',
    'varying vec2 vUv;',
    'void main(){ gl_FragColor = texture2D(uTex, vUv); }'
  ].join('\n');

  var FS_GRADE = [
    'precision highp float;',
    'uniform sampler2D uTex;',
    'uniform float uColour;',
    'uniform float uLift;',
    'uniform float uWarm;',
    'varying vec2 vUv;',
    'float toLin(float c){ return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4); }',
    'vec3 toSrgb(vec3 c){',
    '  c = clamp(c, 0.0, 1.0);',
    '  return vec3(',
    '    c.r <= 0.0031308 ? c.r * 12.92 : 1.055 * pow(c.r, 1.0/2.4) - 0.055,',
    '    c.g <= 0.0031308 ? c.g * 12.92 : 1.055 * pow(c.g, 1.0/2.4) - 0.055,',
    '    c.b <= 0.0031308 ? c.b * 12.92 : 1.055 * pow(c.b, 1.0/2.4) - 0.055);',
    '}',
    'void main(){',
    '  vec3 rgb = texture2D(uTex, vUv).rgb;',
    '  rgb = vec3(toLin(rgb.r), toLin(rgb.g), toLin(rgb.b));',
    '  float l = dot(rgb, vec3(0.4122214708, 0.5363325363, 0.0514459929));',
    '  float m = dot(rgb, vec3(0.2119034982, 0.6806995451, 0.1073969566));',
    '  float s = dot(rgb, vec3(0.0883024619, 0.2817188376, 0.6299787005));',
    '  float l_ = pow(max(l, 0.0), 0.3333333);',
    '  float m_ = pow(max(m, 0.0), 0.3333333);',
    '  float s_ = pow(max(s, 0.0), 0.3333333);',
    '  float L = 0.2104542553*l_ + 0.7936177850*m_ - 0.0040720468*s_;',
    '  float a = 1.9779984951*l_ - 2.4285922050*m_ + 0.4505937099*s_;',
    '  float b = 0.0259040371*l_ + 0.7827717662*m_ - 0.8086757660*s_;',
    '  b += a * uColour * 0.82;',
    '  a *= (1.0 - uColour * 0.65);',
    '  b *= 1.0 + uWarm * 0.42;',
    '  a *= 1.0 - uWarm * 0.28;',
    '  a = clamp(a, -0.4, 0.4);',
    '  b = clamp(b, -0.4, 0.4);',
    '  float shadow = 1.0 - smoothstep(0.05, 0.70, L);',
    '  float toe = pow(max(L, 0.0), mix(1.0, 0.78, uLift));',
    '  L = mix(L, toe, shadow * uLift);',
    '  L += uLift * shadow * 0.06 * (1.0 - L);',
    '  float l2 = L + 0.3963377774*a + 0.2158037573*b;',
    '  float m2 = L - 0.1055613458*a - 0.0638541728*b;',
    '  float s2 = L - 0.0894841775*a - 1.2914855480*b;',
    '  l2 = l2*l2*l2; m2 = m2*m2*m2; s2 = s2*s2*s2;',
    '  vec3 o = vec3(',
    '    4.0767416621*l2 - 3.3077115913*m2 + 0.2309699292*s2,',
    '   -1.2684380046*l2 + 2.6097574011*m2 - 0.3413193965*s2,',
    '   -0.0041960863*l2 - 0.7034186147*m2 + 1.7076147010*s2);',
    '  o = max(o, 0.0);',
    '  float peak = max(o.r, max(o.g, o.b));',
    '  if (peak > 1.0) o /= peak;',
    '  gl_FragColor = vec4(toSrgb(o), 1.0);',
    '}'
  ].join('\n');

  var FS_SIMPLE = [
    'precision highp float;',
    'uniform sampler2D uFine;',
    'uniform sampler2D uQuarter;',
    'uniform sampler2D uEighth;',
    'uniform float uAmt;',
    'varying vec2 vUv;',
    'void main(){',
    '  vec3 fine = texture2D(uFine, vUv).rgb;',
    '  vec3 coarse = mix(texture2D(uQuarter, vUv).rgb, texture2D(uEighth, vUv).rgb, smoothstep(0.2, 0.85, uAmt));',
    '  gl_FragColor = vec4(mix(fine, coarse, uAmt * 0.92), 1.0);',
    '}'
  ].join('\n');

  var FS_EDGE = [
    'precision highp float;',
    'uniform sampler2D uSmooth;',
    'uniform vec2 uTexel;',
    'varying vec2 vUv;',
    'float luma(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }',
    'void main(){',
    '  vec2 t = uTexel * 2.0;',
    '  float gx = luma(texture2D(uSmooth, vUv + vec2(t.x, 0.0)).rgb) - luma(texture2D(uSmooth, vUv - vec2(t.x, 0.0)).rgb);',
    '  float gy = luma(texture2D(uSmooth, vUv + vec2(0.0, t.y)).rgb) - luma(texture2D(uSmooth, vUv - vec2(0.0, t.y)).rgb);',
    '  float g1 = luma(texture2D(uSmooth, vUv + t).rgb) - luma(texture2D(uSmooth, vUv - t).rgb);',
    '  float g2 = luma(texture2D(uSmooth, vUv + vec2(t.x, -t.y)).rgb) - luma(texture2D(uSmooth, vUv + vec2(-t.x, t.y)).rgb);',
    '  float mag = length(vec2(gx, gy)) + 0.5 * length(vec2(g1, g2));',
    '  gl_FragColor = vec4(vec3(mag), 1.0);',
    '}'
  ].join('\n');

  var FS_COMP = [
    'precision highp float;',
    'uniform sampler2D uSmooth;',
    'uniform sampler2D uLow;',
    'uniform sampler2D uEdge;',
    'uniform float uContrast;',
    'uniform float uOutline;',
    'uniform vec2 uTexel;',
    'uniform float uScale;',
    'varying vec2 vUv;',
    'void main(){',
    '  vec3 sharp = texture2D(uSmooth, vUv).rgb;',
    '  vec3 low = texture2D(uLow, vUv).rgb;',
    '  vec3 col = clamp(sharp + (sharp - low) * (0.72 * uContrast), 0.0, 1.0);',
    '  float m = texture2D(uEdge, vUv).r;',
    '  float s = max(uScale, 0.5);',
    '  for (int i = 0; i < 8; i++) {',
    '    float ang = 0.78539816 * float(i);',
    '    vec2 d = vec2(cos(ang), sin(ang));',
    '    m = max(m, texture2D(uEdge, vUv + d * uTexel * 3.5 * s).r);',
    '    m = max(m, texture2D(uEdge, vUv + d * uTexel * 7.0 * s).r);',
    '  }',
    '  float line = smoothstep(0.14, 0.34, m);',
    '  float core = smoothstep(0.28, 0.55, m);',
    '  float ink = max(line * 0.72, core);',
    '  float border = smoothstep(0.0, 0.02, vUv.x) * smoothstep(0.0, 0.02, vUv.y)',
    '    * smoothstep(0.0, 0.02, 1.0 - vUv.x) * smoothstep(0.0, 0.02, 1.0 - vUv.y);',
    '  ink *= border * uOutline;',
    '  vec3 paper = col * vec3(0.05, 0.06, 0.09);',
    '  col = mix(col, paper, clamp(ink, 0.0, 0.82));',
    '  gl_FragColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  var FS_DEUTAN = [
    'precision highp float;',
    'uniform sampler2D uTex;',
    'uniform float uKeep;',
    'varying vec2 vUv;',
    'float toLin(float c){ return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4); }',
    'vec3 toSrgb(vec3 c){',
    '  c = clamp(c, 0.0, 1.0);',
    '  return vec3(',
    '    c.r <= 0.0031308 ? c.r * 12.92 : 1.055 * pow(c.r, 1.0/2.4) - 0.055,',
    '    c.g <= 0.0031308 ? c.g * 12.92 : 1.055 * pow(c.g, 1.0/2.4) - 0.055,',
    '    c.b <= 0.0031308 ? c.b * 12.92 : 1.055 * pow(c.b, 1.0/2.4) - 0.055);',
    '}',
    'void main(){',
    '  vec3 c = texture2D(uTex, vUv).rgb;',
    '  c = vec3(toLin(c.r), toLin(c.g), toLin(c.b));',
    '  vec3 s = vec3(',
    '    dot(c, vec3( 0.367322, 0.860646, -0.227968)),',
    '    dot(c, vec3( 0.280085, 0.672501,  0.047413)),',
    '    dot(c, vec3(-0.011820, 0.042940,  0.968881)));',
    '  s = max(s, 0.0);',
    '  float peak = max(s.r, max(s.g, s.b));',
    '  if (peak > 1.0) s /= peak;',
    '  float y = dot(s, vec3(0.2126, 0.7152, 0.0722));',
    '  s = mix(vec3(y), s, uKeep);',
    '  gl_FragColor = vec4(toSrgb(s), 1.0);',
    '}'
  ].join('\n');

  var FS_BLUR = [
    'precision highp float;',
    'uniform sampler2D uTex;',
    'uniform vec2 uDir;',
    'uniform float uSigma;',
    'varying vec2 vUv;',
    'void main(){',
    '  float sigma = max(uSigma, 0.001);',
    '  float stepPx = max(sigma / 2.6, 1.0);',
    '  vec3 acc = vec3(0.0);',
    '  float wsum = 0.0;',
    '  for (int i = 0; i < 15; i++) {',
    '    float o = float(i) - 7.0;',
    '    float px = o * stepPx;',
    '    float w = exp(-0.5 * px * px / (sigma * sigma));',
    '    acc += texture2D(uTex, vUv + uDir * px).rgb * w;',
    '    wsum += w;',
    '  }',
    '  gl_FragColor = vec4(acc / wsum, 1.0);',
    '}'
  ].join('\n');

  var FS_RADIAL = [
    'precision highp float;',
    'uniform sampler2D uMild;',
    'uniform sampler2D uStrong;',
    'uniform float uAspect;',
    'varying vec2 vUv;',
    'void main(){',
    '  vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);',
    '  float r = length(p);',
    '  float edge = length(vec2(uAspect * 0.5, 0.5));',
    '  float m = smoothstep(0.20 * edge, 0.98 * edge, r);',
    '  gl_FragColor = vec4(mix(texture2D(uMild, vUv).rgb, texture2D(uStrong, vUv).rgb, m), 1.0);',
    '}'
  ].join('\n');

  function GLEngine() {
    var canvas = document.createElement('canvas');
    var gl = canvas.getContext('webgl', {
      alpha: false, antialias: false, depth: false, stencil: false,
      premultipliedAlpha: false, preserveDrawingBuffer: true
    });
    if (!gl) throw new Error('no webgl');
    this.gl = gl;
    this.canvas = canvas;
    this.name = 'webgl';
    var maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048;
    this.maxSide = Math.min(MAX_SIDE, maxTex);

    function compile(type, src) {
      var sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(sh) || 'shader');
      }
      return sh;
    }
    var vert = compile(gl.VERTEX_SHADER, VERT);
    function prog(fs) {
      var p = gl.createProgram();
      gl.attachShader(p, vert);
      gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
      gl.bindAttribLocation(p, 0, 'aPos');
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
      return p;
    }
    this.blit = prog(FS_BLIT);
    this.grade = prog(FS_GRADE);
    this.simple = prog(FS_SIMPLE);
    this.edge = prog(FS_EDGE);
    this.comp = prog(FS_COMP);
    this.deutan = prog(FS_DEUTAN);
    this.blur = prog(FS_BLUR);
    this.radial = prog(FS_RADIAL);

    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1, 1, -1, -1, 1,
      -1, 1, 1, -1, 1, 1
    ]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    this.srcTex = gl.createTexture();
  }

  GLEngine.prototype.target = function (w, h) {
    var gl = this.gl;
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('framebuffer');
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex: tex, fb: fb, w: w, h: h };
  };

  GLEngine.prototype.dropTargets = function () {
    var gl = this.gl;
    (this.targets || []).forEach(function (t) {
      gl.deleteTexture(t.tex);
      gl.deleteFramebuffer(t.fb);
    });
    this.targets = [];
  };

  GLEngine.prototype.init = function (source) {
    var gl = this.gl;
    this.dropTargets();
    var w = source.width, h = source.height;
    this.w = w;
    this.h = h;
    this.canvas.width = w;
    this.canvas.height = h;
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    var half = function (n) { return Math.max(1, Math.floor(n / 2)); };
    var self = this;
    function t(tw, th) {
      var made = self.target(tw, th);
      self.targets.push(made);
      return made;
    }
    this.gradeT = t(w, h);
    this.d1 = t(half(w), half(h));
    this.d2 = t(half(this.d1.w), half(this.d1.h));
    this.d3 = t(half(this.d2.w), half(this.d2.h));
    this.d4 = t(half(this.d3.w), half(this.d3.h));
    this.smoothT = t(w, h);
    this.outT = t(w, h);
    this.catT = t(w, h);
    this.blurT = t(w, h);
    this.mildT = t(w, h);
    this.strongT = t(w, h);
    // Small buffers so a wide cat-view blur is a dense kernel, not a sparse one.
    var hw = half(w), hh = half(h);
    this.bh = t(hw, hh); this.ph = t(hw, hh);
    var qw = half(hw), qh = half(hh);
    this.bq = t(qw, qh); this.pq = t(qw, qh);
    this.be = t(half(qw), half(qh)); this.pe = t(half(qw), half(qh));
    this.enhanced = canvas2d(w, h);
    this.catOrig = canvas2d(w, h);
    this.catEnh = canvas2d(w, h);
    this.resultTex = this.srcTex;
  };

  GLEngine.prototype.bind = function (unit, tex) {
    var gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
  };

  GLEngine.prototype.draw = function (program, target) {
    var gl = this.gl;
    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
    gl.viewport(0, 0, target ? target.w : this.w, target ? target.h : this.h);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    // Detach the colour texture so the next pass can sample it.
    if (target) gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };

  GLEngine.prototype.passBlit = function (tex, target) {
    this.bind(0, tex);
    this.gl.useProgram(this.blit);
    this.gl.uniform1i(this.gl.getUniformLocation(this.blit, 'uTex'), 0);
    this.draw(this.blit, target);
  };

  GLEngine.prototype.present = function (tex, dest) {
    this.passBlit(tex, null);
    var ctx = dest.getContext('2d');
    ctx.drawImage(this.canvas, 0, 0);
  };

  GLEngine.prototype.enhance = function (p) {
    var gl = this.gl;
    if (p.colour < 0.004 && p.lift < 0.004 && p.warm < 0.004) {
      this.passBlit(this.srcTex, this.gradeT);
    } else {
      this.bind(0, this.srcTex);
      gl.useProgram(this.grade);
      gl.uniform1i(gl.getUniformLocation(this.grade, 'uTex'), 0);
      gl.uniform1f(gl.getUniformLocation(this.grade, 'uColour'), p.colour);
      gl.uniform1f(gl.getUniformLocation(this.grade, 'uLift'), p.lift);
      gl.uniform1f(gl.getUniformLocation(this.grade, 'uWarm'), p.warm);
      this.draw(this.grade, this.gradeT);
    }
    this.passBlit(this.gradeT.tex, this.d1);
    this.passBlit(this.d1.tex, this.d2);
    this.passBlit(this.d2.tex, this.d3);
    this.passBlit(this.d3.tex, this.d4);
    if (p.simplify < 0.01) {
      this.passBlit(this.gradeT.tex, this.smoothT);
    } else {
      this.bind(0, this.gradeT.tex);
      this.bind(1, this.d2.tex);
      this.bind(2, this.d3.tex);
      gl.useProgram(this.simple);
      gl.uniform1i(gl.getUniformLocation(this.simple, 'uFine'), 0);
      gl.uniform1i(gl.getUniformLocation(this.simple, 'uQuarter'), 1);
      gl.uniform1i(gl.getUniformLocation(this.simple, 'uEighth'), 2);
      gl.uniform1f(gl.getUniformLocation(this.simple, 'uAmt'), p.simplify);
      this.draw(this.simple, this.smoothT);
    }
    if (p.contrast < 0.01 && p.outline < 0.01) {
      this.resultTex = this.smoothT.tex;
    } else {
      // gradeT is free once the pyramid exists. Reuse it as the edge buffer.
      this.bind(0, this.smoothT.tex);
      gl.useProgram(this.edge);
      gl.uniform1i(gl.getUniformLocation(this.edge, 'uSmooth'), 0);
      gl.uniform2f(gl.getUniformLocation(this.edge, 'uTexel'), 1 / this.w, 1 / this.h);
      this.draw(this.edge, this.gradeT);
      this.bind(0, this.smoothT.tex);
      this.bind(1, this.d4.tex);
      this.bind(2, this.gradeT.tex);
      gl.useProgram(this.comp);
      gl.uniform1i(gl.getUniformLocation(this.comp, 'uSmooth'), 0);
      gl.uniform1i(gl.getUniformLocation(this.comp, 'uLow'), 1);
      gl.uniform1i(gl.getUniformLocation(this.comp, 'uEdge'), 2);
      gl.uniform1f(gl.getUniformLocation(this.comp, 'uContrast'), p.contrast);
      gl.uniform1f(gl.getUniformLocation(this.comp, 'uOutline'), p.outline);
      gl.uniform2f(gl.getUniformLocation(this.comp, 'uTexel'), 1 / this.w, 1 / this.h);
      gl.uniform1f(gl.getUniformLocation(this.comp, 'uScale'), Math.min(this.w, this.h) / 1000);
      this.draw(this.comp, this.outT);
      this.resultTex = this.outT.tex;
    }
    this.present(this.resultTex, this.enhanced);
  };

  GLEngine.prototype.separable = function (tex, ping, dest, sigma, w, h) {
    var gl = this.gl;
    gl.useProgram(this.blur);
    this.bind(0, tex);
    gl.uniform1i(gl.getUniformLocation(this.blur, 'uTex'), 0);
    gl.uniform2f(gl.getUniformLocation(this.blur, 'uDir'), 1 / w, 0);
    gl.uniform1f(gl.getUniformLocation(this.blur, 'uSigma'), sigma);
    this.draw(this.blur, ping);
    this.bind(0, ping.tex);
    gl.uniform1i(gl.getUniformLocation(this.blur, 'uTex'), 0);
    gl.uniform2f(gl.getUniformLocation(this.blur, 'uDir'), 0, 1 / h);
    gl.uniform1f(gl.getUniformLocation(this.blur, 'uSigma'), sigma);
    this.draw(this.blur, dest);
  };

  GLEngine.prototype.blurTo = function (tex, dest, sigma) {
    if (sigma < 0.8) {
      this.passBlit(tex, dest);
      return;
    }
    // Shrink until the kernel is dense, blur there, then scale back up.
    var guards = [this.bh, this.bq, this.be];
    var pongs = [this.ph, this.pq, this.pe];
    var src = tex;
    var w = this.w;
    var h = this.h;
    var hold = null;
    var level = 0;
    var s = sigma;
    while (s > 6 && level < 3 && w > 16) {
      this.passBlit(src, guards[level]);
      hold = guards[level];
      src = hold.tex;
      w = hold.w;
      h = hold.h;
      s *= 0.5;
      level++;
    }
    if (!hold) {
      this.separable(src, this.blurT, dest, s, this.w, this.h);
      return;
    }
    this.separable(src, pongs[level - 1], hold, s, w, h);
    this.passBlit(hold.tex, dest);
  };

  GLEngine.prototype.catOne = function (tex, dest, sig) {
    var gl = this.gl;
    this.bind(0, tex);
    gl.useProgram(this.deutan);
    gl.uniform1i(gl.getUniformLocation(this.deutan, 'uTex'), 0);
    gl.uniform1f(gl.getUniformLocation(this.deutan, 'uKeep'), 0.62);
    this.draw(this.deutan, this.catT);
    this.blurTo(this.catT.tex, this.mildT, sig.mild);
    this.blurTo(this.catT.tex, this.strongT, sig.strong);
    this.bind(0, this.mildT.tex);
    this.bind(1, this.strongT.tex);
    gl.useProgram(this.radial);
    gl.uniform1i(gl.getUniformLocation(this.radial, 'uMild'), 0);
    gl.uniform1i(gl.getUniformLocation(this.radial, 'uStrong'), 1);
    gl.uniform1f(gl.getUniformLocation(this.radial, 'uAspect'), this.w / this.h);
    this.draw(this.radial, null);
    dest.getContext('2d').drawImage(this.canvas, 0, 0);
  };

  GLEngine.prototype.cats = function (p) {
    var sig = sigmas(p.catblur, this.w, this.h);
    this.catOne(this.srcTex, this.catOrig, sig);
    this.catOne(this.resultTex, this.catEnh, sig);
  };

  /* ---------- Canvas fallback (same steps, slower) ---------- */

  function CanvasEngine() {
    this.name = 'canvas';
    this.maxSide = 1600;
  }

  function paintPixels(dest, fn) {
    var ctx = dest.getContext('2d', { willReadFrequently: true });
    var img = ctx.getImageData(0, 0, dest.width, dest.height);
    var d = img.data;
    for (var i = 0; i < d.length; i += 4) {
      var px = fn(d[i], d[i + 1], d[i + 2]);
      d[i] = px[0];
      d[i + 1] = px[1];
      d[i + 2] = px[2];
    }
    ctx.putImageData(img, 0, 0);
  }

  function downHalf(src) {
    var w = Math.max(1, Math.floor(src.width / 2));
    var h = Math.max(1, Math.floor(src.height / 2));
    var c = canvas2d(w, h);
    var ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, w, h);
    return c;
  }

  function upTo(src, w, h) {
    var c = canvas2d(w, h);
    var ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, w, h);
    return c;
  }

  CanvasEngine.prototype.init = function (source) {
    this.w = source.width;
    this.h = source.height;
    this.src = source;
    this.enhanced = canvas2d(this.w, this.h);
    this.catOrig = canvas2d(this.w, this.h);
    this.catEnh = canvas2d(this.w, this.h);
    this.graded = canvas2d(this.w, this.h);
    this.smooth = canvas2d(this.w, this.h);
  };

  CanvasEngine.prototype.enhance = function (p) {
    var w = this.w, h = this.h;
    this.graded.getContext('2d').drawImage(this.src, 0, 0);
    if (p.colour >= 0.004 || p.lift >= 0.004 || p.warm >= 0.004) {
      var colour = p.colour, lift = p.lift, warm = p.warm;
      paintPixels(this.graded, function (r, g, b) { return gradePixel(r, g, b, colour, lift, warm); });
    }
    var d1 = downHalf(this.graded);
    var d2 = downHalf(d1);
    var d3 = downHalf(d2);
    var d4 = downHalf(d3);
    var quarter = upTo(d2, w, h);
    var eighth = upTo(d3, w, h);
    var low = upTo(d4, w, h);
    var gCtx = this.graded.getContext('2d', { willReadFrequently: true });
    var qImg = quarter.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    var eImg = eighth.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    var fine = gCtx.getImageData(0, 0, w, h);
    var fd = fine.data;
    var amt = p.simplify < 0.01 ? 0 : p.simplify;
    var t = amt < 0.2 ? 0 : amt > 0.85 ? 1 : (amt - 0.2) / 0.65;
    var m = amt * 0.92;
    var sd = new Uint8ClampedArray(fd.length);
    var i;
    for (i = 0; i < fd.length; i += 4) {
      var cr = qImg[i] + (eImg[i] - qImg[i]) * t;
      var cg = qImg[i + 1] + (eImg[i + 1] - qImg[i + 1]) * t;
      var cb = qImg[i + 2] + (eImg[i + 2] - qImg[i + 2]) * t;
      sd[i] = fd[i] + (cr - fd[i]) * m;
      sd[i + 1] = fd[i + 1] + (cg - fd[i + 1]) * m;
      sd[i + 2] = fd[i + 2] + (cb - fd[i + 2]) * m;
      sd[i + 3] = 255;
    }
    if (p.contrast >= 0.01 || p.outline >= 0.01) {
      var lowD = low.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
      var scale = Math.min(w, h) / 1000;
      var rads = [3, 7, 12].map(function (r) { return Math.max(1, Math.round(r * Math.max(scale, 0.45))); });
      var contrast = p.contrast, outline = p.outline;
      function at(x, y) {
        x = x < 0 ? 0 : x >= w ? w - 1 : x;
        y = y < 0 ? 0 : y >= h ? h - 1 : y;
        var k = (y * w + x) * 4;
        return sd[k] * 0.299 + sd[k + 1] * 0.587 + sd[k + 2] * 0.114;
      }
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          var k = (y * w + x) * 4;
          var r0 = sd[k], g0 = sd[k + 1], b0 = sd[k + 2];
          var rr = r0 + (r0 - lowD[k]) * 0.72 * contrast;
          var gg = g0 + (g0 - lowD[k + 1]) * 0.72 * contrast;
          var bb = b0 + (b0 - lowD[k + 2]) * 0.72 * contrast;
          if (rr < 0) rr = 0; else if (rr > 255) rr = 255;
          if (gg < 0) gg = 0; else if (gg > 255) gg = 255;
          if (bb < 0) bb = 0; else if (bb > 255) bb = 255;
          var l0 = r0 * 0.299 + g0 * 0.587 + b0 * 0.114;
          var emax = 0;
          for (var a = 0; a < 8; a++) {
            var ang = 0.78539816 * a;
            var dx = Math.cos(ang), dy = Math.sin(ang);
            for (var ri = 0; ri < 3; ri++) {
              var diff = Math.abs(l0 - at(Math.round(x + dx * rads[ri]), Math.round(y + dy * rads[ri])));
              if (diff > emax) emax = diff;
            }
          }
          var line = emax < 0.09 * 255 ? 0 : emax > 0.22 * 255 ? 1 : (emax / 255 - 0.09) / 0.13;
          var core = emax < 0.18 * 255 ? 0 : emax > 0.36 * 255 ? 1 : (emax / 255 - 0.18) / 0.18;
          var ink = Math.max(line * 0.62, core) * outline;
          var border = Math.min(x / (0.02 * w), y / (0.02 * h), (w - 1 - x) / (0.02 * w), (h - 1 - y) / (0.02 * h));
          if (border < 1) ink *= border < 0 ? 0 : border;
          if (ink > 0.88) ink = 0.88;
          if (ink < 0) ink = 0;
          sd[k] = rr * (1 - ink) + rr * 0.07 * ink;
          sd[k + 1] = gg * (1 - ink) + gg * 0.08 * ink;
          sd[k + 2] = bb * (1 - ink) + bb * 0.11 * ink;
        }
      }
    }
    var out = this.smooth.getContext('2d');
    var img = new ImageData(sd, w, h);
    this.smooth.getContext('2d').putImageData(img, 0, 0);
    this.enhanced.getContext('2d').drawImage(this.smooth, 0, 0);
  };

  function blurCanvas(src, sigma) {
    var c = canvas2d(src.width, src.height);
    var ctx = c.getContext('2d');
    if (sigma < 0.7) {
      ctx.drawImage(src, 0, 0);
      return c;
    }
    ctx.filter = 'blur(' + sigma.toFixed(2) + 'px)';
    ctx.drawImage(src, 0, 0);
    return c;
  }

  function radialMix(mild, strong) {
    var w = mild.width, h = mild.height;
    var c = canvas2d(w, h);
    var ctx = c.getContext('2d');
    ctx.drawImage(mild, 0, 0);
    ctx.globalCompositeOperation = 'destination-in';
    var inner = Math.min(w, h) * 0.18;
    var outer = Math.max(w, h) * 0.72;
    var g = ctx.createRadialGradient(w / 2, h / 2, inner, w / 2, h / 2, outer);
    g.addColorStop(0, 'rgba(0,0,0,1)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'destination-over';
    ctx.drawImage(strong, 0, 0);
    return c;
  }

  CanvasEngine.prototype.catFrom = function (srcCanvas, dest) {
    var coloured = canvas2d(srcCanvas.width, srcCanvas.height);
    coloured.getContext('2d').drawImage(srcCanvas, 0, 0);
    paintPixels(coloured, function (r, g, b) { return deutanPixel(r, g, b, 0.62); });
    var sig = this._sig;
    var mild = blurCanvas(coloured, sig.mild);
    var strong = blurCanvas(coloured, sig.strong);
    dest.getContext('2d').drawImage(radialMix(mild, strong), 0, 0);
  };

  CanvasEngine.prototype.cats = function (p) {
    this._sig = sigmas(p.catblur, this.w, this.h);
    this.catFrom(this.src, this.catOrig);
    this.catFrom(this.enhanced, this.catEnh);
  };

  /* ---------- Page ---------- */

  var SLIDERS = ['strength', 'colour', 'simplify', 'contrast', 'outline', 'lift', 'warm', 'catblur'];
  var defaults = {};
  SLIDERS.forEach(function (id) { defaults[id] = $(id).value; });

  var engine = null;
  var source = null;
  var catOn = false;
  var side = false;
  var catFresh = false;
  var queued = false;
  var running = false;

  function say(text, bad) {
    var el = $('status');
    el.textContent = text || '';
    el.classList.toggle('bad', !!bad);
  }

  function sync(id) {
    var el = $(id);
    var out = $(id + 'Val');
    if (el && out) out.textContent = el.value;
  }

  function readParams() {
    function v(id) { return Number($(id).value) / 100; }
    var master = v('strength');
    return {
      colour: master * v('colour'),
      simplify: master * v('simplify'),
      contrast: master * v('contrast'),
      outline: master * v('outline'),
      lift: master * v('lift'),
      warm: master * v('warm'),
      catblur: v('catblur')
    };
  }

  function paint() {
    var left = catOn ? engine.catOrig : source;
    var right = catOn ? engine.catEnh : engine.enhanced;
    drawInto($('before'), left);
    drawInto($('after'), right);
  }

  function drawInto(dest, src) {
    if (dest.width !== src.width || dest.height !== src.height) {
      dest.width = src.width;
      dest.height = src.height;
    }
    dest.getContext('2d').drawImage(src, 0, 0);
  }

  function captions() {
    $('tagL').textContent = catOn ? 'Cat: original' : 'Original';
    $('tagR').textContent = catOn ? 'Cat: cat-friendly' : 'Cat-friendly';
    $('caption').textContent = catOn
      ? 'Both sides are a model of cat vision. The right started from the cat-friendly picture, so the face and the colour blocks should read more clearly.'
      : 'Left is your photo. Right is the picture to show a cat. Drag the handle.';
    $('frame').setAttribute('aria-label', catOn
      ? 'Cat view of the original and cat view of the cat-friendly picture'
      : 'Original and cat-friendly comparison');
  }

  function render() {
    if (!engine || running) { queued = true; return; }
    running = true;
    queued = false;
    try {
      var p = readParams();
      engine.enhance(p);
      if (catOn) {
        engine.cats(p);
        catFresh = true;
      } else {
        catFresh = false;
      }
      paint();
      $('save').disabled = false;
      document.documentElement.dataset.catpics = 'ready';
      document.documentElement.dataset.engine = engine.name;
      say('');
    } catch (err) {
      console.error(err);
      say('Something went wrong while processing that photo.', true);
    }
    running = false;
    if (queued) render();
  }

  function ensureCats() {
    if (!engine) return;
    if (!catFresh) {
      engine.cats(readParams());
      catFresh = true;
    }
    paint();
  }

  function makeEngine() {
    var want = new URLSearchParams(location.search).get('engine');
    if (want !== 'canvas') {
      try { return new GLEngine(); }
      catch (err) { console.warn(err); }
    }
    return new CanvasEngine();
  }

  function start(bitmap) {
    var trial = makeEngine();
    var cap = trial.maxSide || MAX_SIDE;
    if (Math.min(window.innerWidth, window.innerHeight) < 700) cap = Math.min(cap, 1600);
    source = fit(bitmap, cap);
    if (bitmap.close) bitmap.close();
    try {
      engine = trial;
      engine.init(source);
    } catch (err) {
      console.warn(err);
      source = fit(source, 1280);
      engine = new CanvasEngine();
      engine.init(source);
    }
    $('empty').hidden = true;
    $('work').hidden = false;
    catFresh = false;
    say('Working on the picture.');
    render();
  }

  function loadBlob(blob) {
    say('Reading the photo.');
    var decode = window.createImageBitmap
      ? createImageBitmap(blob, { imageOrientation: 'from-image' }).catch(function () { return createImageBitmap(blob); })
      : new Promise(function (resolve, reject) {
        var url = URL.createObjectURL(blob);
        var img = new Image();
        img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('read')); };
        img.src = url;
      });
    decode.then(start).catch(function () {
      say('That picture could not be read. Try a JPEG or PNG.', true);
    });
  }

  function setWipe(pct) {
    pct = clamp(pct, 0, 100);
    $('frame').style.setProperty('--wipe', pct + '%');
    $('wipe').value = String(Math.round(pct));
    sync('wipe');
  }

  $('file').addEventListener('change', function () {
    var f = $('file').files && $('file').files[0];
    if (f) loadBlob(f);
    $('file').value = '';
  });

  $('sample').addEventListener('click', function () {
    say('Loading the sample photo.');
    fetch('/catpics/sample.jpg').then(function (r) {
      if (!r.ok) throw new Error('sample');
      return r.blob();
    }).then(loadBlob).catch(function () {
      say('The sample photo did not load.', true);
    });
  });

  $('change').addEventListener('click', function () { $('file').click(); });

  document.addEventListener('dragover', function (e) {
    if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') !== -1) e.preventDefault();
  });
  document.addEventListener('drop', function (e) {
    if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
    var f = e.dataTransfer.files[0];
    if (!f.type || f.type.indexOf('image/') === 0) {
      e.preventDefault();
      loadBlob(f);
    }
  });

  SLIDERS.forEach(function (id) {
    var el = $(id);
    sync(id);
    el.addEventListener('input', function () {
      sync(id);
      if (!engine) return;
      if (id === 'catblur') {
        catFresh = false;
        if (catOn) ensureCats();
        return;
      }
      if (queued || running) { queued = true; return; }
      render();
    });
  });

  $('reset').addEventListener('click', function () {
    SLIDERS.forEach(function (id) {
      $(id).value = defaults[id];
      sync(id);
    });
    if (engine) render();
  });

  sync('wipe');
  $('wipe').addEventListener('input', function () {
    setWipe(Number($('wipe').value));
  });

  var drag = null;
  $('frame').addEventListener('pointerdown', function (e) {
    if (side || e.button > 0) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  });
  $('frame').addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var dx = e.clientX - drag.x;
    var dy = e.clientY - drag.y;
    if (!drag.moved) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx)) { drag = null; return; }
      drag.moved = true;
      $('frame').setPointerCapture(e.pointerId);
    }
    var rect = $('frame').getBoundingClientRect();
    setWipe((e.clientX - rect.left) / rect.width * 100);
  });
  function endDrag(e) {
    if (drag && (!e || e.pointerId === drag.id)) drag = null;
  }
  $('frame').addEventListener('pointerup', endDrag);
  $('frame').addEventListener('pointercancel', endDrag);

  function setSide(next) {
    side = next;
    $('frame').classList.toggle('side', side);
    $('modeWipe').classList.toggle('on', !side);
    $('modeSide').classList.toggle('on', side);
    $('modeWipe').setAttribute('aria-pressed', String(!side));
    $('modeSide').setAttribute('aria-pressed', String(side));
    $('wipeLabel').hidden = side;
  }
  $('modeWipe').addEventListener('click', function () { setSide(false); });
  $('modeSide').addEventListener('click', function () { setSide(true); });

  $('cat').addEventListener('click', function () {
    catOn = !catOn;
    $('cat').setAttribute('aria-pressed', String(catOn));
    $('cat').classList.toggle('primary', catOn);
    captions();
    if (!engine) return;
    if (catOn) {
      say('Building the cat view.');
      ensureCats();
      say('');
    } else {
      paint();
    }
  });

  $('save').addEventListener('click', function () {
    if (!engine || !engine.enhanced) return;
    engine.enhanced.toBlob(function (blob) {
      if (!blob) { say('The download did not start.', true); return; }
      var a = document.createElement('a');
      var url = URL.createObjectURL(blob);
      a.href = url;
      a.download = 'cat-friendly.jpg';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    }, 'image/jpeg', 0.92);
  });

  if (new URLSearchParams(location.search).get('sample') === '1') {
    $('sample').click();
  }
})();
