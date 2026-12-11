// WebGL2 渲染：每個圖層是一張貼圖＋一片可變形的網格
const VS = `#version 300 es
in vec2 aPos;
in vec2 aUV;
uniform vec2 uScale;
uniform vec2 uOffset;
out vec2 vUV;
void main() {
  gl_Position = vec4(aPos * uScale + uOffset, 0.0, 1.0);
  vUV = aUV;
}`;

const FS = `#version 300 es
precision mediump float;
in vec2 vUV;
uniform sampler2D uTex;
uniform float uAlpha;
uniform float uAlphaTest;
out vec4 outColor;
void main() {
  vec4 c = texture(uTex, vUV);
  if (c.a < uAlphaTest) discard;
  outColor = c * uAlpha;
}`;

const LINE_FS = `#version 300 es
precision mediump float;
uniform vec4 uColor;
out vec4 outColor;
void main() { outColor = uColor; }`;

// 把兩張畫好的圖依比例混合（正面 ↔ 側臉換圖時用）
const MIX_VS = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
const MIX_FS = `#version 300 es
precision mediump float;
uniform sampler2D uA;
uniform sampler2D uB;
uniform float uMix;
uniform vec4 uSpot; // 一小塊橢圓（中心、半徑）用自己的混合比例
uniform float uSpotMix;
out vec4 outColor;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float k = mix(uSpotMix, uMix, smoothstep(0.6, 1.0, length((gl_FragCoord.xy - uSpot.xy) / uSpot.zw)));
  outColor = mix(texelFetch(uA, p, 0), texelFetch(uB, p, 0), k);
}`;

function compile(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.bindAttribLocation(p, 0, 'aPos');
  gl.bindAttribLocation(p, 1, 'aUV');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const name = gl.getActiveUniform(p, i).name;
    u[name] = gl.getUniformLocation(p, name);
  }
  return { p, u };
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      stencil: true,
      antialias: true,
    });
    if (!gl) throw new Error('這個瀏覽器不支援 WebGL2');
    this.gl = gl;
    this.prog = compile(gl, VS, FS);
    this.line = compile(gl, VS, LINE_FS);
    this.mixer = compile(gl, MIX_VS, MIX_FS);
    this.mixVao = gl.createVertexArray();
    this.targets = [];
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.handles = [];
    this.scale = [1, 1];
    this.offset = [0, 0];
  }

  // source：HTMLImageElement 或 canvas；mesh：{ uvs, indices, lines, vertexCount }
  createLayer(source, mesh) {
    const gl = this.gl;
    let src = source;
    const sw = source.naturalWidth || source.width, sh = source.naturalHeight || source.height;
    if (Math.max(sw, sh) > this.maxTex) {
      const k = this.maxTex / Math.max(sw, sh);
      const c = document.createElement('canvas');
      c.width = Math.floor(sw * k);
      c.height = Math.floor(sh * k);
      c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
      src = c;
    }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertexCount * 8, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const uvBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.uvs, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    const idxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);

    // 網格線（除錯用）
    const lineVao = gl.createVertexArray();
    gl.bindVertexArray(lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const lineBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, lineBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.lines, gl.STATIC_DRAW);
    gl.bindVertexArray(null);

    const h = {
      tex, vao, lineVao, posBuf, uvBuf, idxBuf, lineBuf,
      count: mesh.indices.length,
      lineCount: mesh.lines.length,
    };
    this.handles.push(h);
    return h;
  }

  destroyAll() {
    const gl = this.gl;
    for (const h of this.handles) {
      gl.deleteTexture(h.tex);
      gl.deleteVertexArray(h.vao);
      gl.deleteVertexArray(h.lineVao);
      for (const b of [h.posBuf, h.uvBuf, h.idxBuf, h.lineBuf]) gl.deleteBuffer(b);
    }
    this.handles = [];
  }

  updatePositions(h, positions) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, h.posBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, positions);
  }

  resize() {
    const c = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    return { w, h, dpr };
  }

  // view：模型座標 → 畫面像素 的縮放與位移
  begin(bg, view) {
    const gl = this.gl;
    const { w, h } = this.resize();
    gl.viewport(0, 0, w, h);
    gl.clearColor(bg[0] * bg[3], bg[1] * bg[3], bg[2] * bg[3], bg[3]);
    gl.clearStencil(0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.scale = [(2 * view.scale) / w, (-2 * view.scale) / h];
    this.offset = [(2 * view.x) / w - 1, 1 - (2 * view.y) / h];
    this.maskId = null;
  }

  // 離屏畫布：先把一整組圖層畫上去，再整張混合（直接半透明疊圖會看到後面的圖層透出來）
  _target(i) {
    const gl = this.gl, { width: w, height: h } = this.canvas;
    let t = this.targets[i];
    if (t && t.w === w && t.h === h) return t;
    if (t) {
      gl.deleteTexture(t.tex);
      gl.deleteRenderbuffer(t.rb);
      gl.deleteFramebuffer(t.fb);
    }
    t = { w, h, tex: gl.createTexture(), rb: gl.createRenderbuffer(), fb: gl.createFramebuffer() };
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindRenderbuffer(gl.RENDERBUFFER, t.rb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, t.rb);
    return (this.targets[i] = t);
  }

  // 兩組圖層混合後畫到畫面上：drawA、drawB 各自畫一組，k = 0 全部是 A、1 全部是 B
  // spot = { x, y, rx, ry, k }：畫面上的一塊橢圓用另一個比例
  blend(drawA, drawB, k, spot) {
    const gl = this.gl;
    [drawA, drawB].forEach((fn, i) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this._target(i).fb);
      this.clearMask();
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      fn();
      this.clearMask();
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(this.mixer.p);
    gl.bindVertexArray(this.mixVao);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.targets[1].tex);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.targets[0].tex);
    gl.uniform1i(this.mixer.u.uA, 0);
    gl.uniform1i(this.mixer.u.uB, 1);
    gl.uniform1f(this.mixer.u.uMix, k);
    gl.uniform1f(this.mixer.u.uSpotMix, spot ? spot.k : k);
    if (spot) gl.uniform4f(this.mixer.u.uSpot, spot.x, this.canvas.height - spot.y, spot.rx, spot.ry);
    else gl.uniform4f(this.mixer.u.uSpot, 0, 0, 1, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  _use(prog) {
    const gl = this.gl;
    gl.useProgram(prog.p);
    gl.uniform2fv(prog.u.uScale, this.scale);
    gl.uniform2fv(prog.u.uOffset, this.offset);
  }

  // 把遮罩圖層畫進模板緩衝（stencil），之後的圖層只會畫在遮罩裡
  setMask(h, id) {
    const gl = this.gl;
    if (this.maskId === id) return;
    this.maskId = id;
    gl.enable(gl.STENCIL_TEST);
    gl.clear(gl.STENCIL_BUFFER_BIT);
    gl.colorMask(false, false, false, false);
    gl.stencilFunc(gl.ALWAYS, 1, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    this._use(this.prog);
    gl.uniform1f(this.prog.u.uAlpha, 1);
    gl.uniform1f(this.prog.u.uAlphaTest, 0.35);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, h.tex);
    gl.bindVertexArray(h.vao);
    gl.drawElements(gl.TRIANGLES, h.count, gl.UNSIGNED_SHORT, 0);
    gl.colorMask(true, true, true, true);
    gl.stencilFunc(gl.EQUAL, 1, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
  }

  clearMask() {
    this.gl.disable(this.gl.STENCIL_TEST);
    this.maskId = null;
  }

  draw(h, alpha) {
    const gl = this.gl;
    this._use(this.prog);
    gl.uniform1f(this.prog.u.uAlpha, alpha);
    gl.uniform1f(this.prog.u.uAlphaTest, 0.002);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, h.tex);
    gl.bindVertexArray(h.vao);
    gl.drawElements(gl.TRIANGLES, h.count, gl.UNSIGNED_SHORT, 0);
  }

  drawWire(h, color) {
    const gl = this.gl;
    this._use(this.line);
    gl.uniform4fv(this.line.u.uColor, color);
    gl.bindVertexArray(h.lineVao);
    gl.drawElements(gl.LINES, h.lineCount, gl.UNSIGNED_SHORT, 0);
  }
}
