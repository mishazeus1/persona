// Персона — ретушь лица и ИИ-причёски в браузере.
// Модели лица и сегментации работают локально (MediaPipe), новая причёска
// генерируется на бесплатном FLUX.1 Fill в Hugging Face, лицо всегда возвращается оригинальное.

const VISION = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21';
const MODELS = {
  seg: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite',
  face: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
};
const GRADIO = 'https://cdn.jsdelivr.net/npm/@gradio/client@2.8.0/+esm';
// Two engines on free Hugging Face GPUs. The daily quota counts GPU seconds, so the faster SDXL gives more generations.
const ENGINES = {
  fast: { space: 'diffusers/stable-diffusion-xl-inpainting', name: 'Быстрая' },
  best: { space: 'black-forest-labs/FLUX.1-Fill-dev', name: 'Качество' },
};
let engine = 'fast';
try { engine = localStorage.getItem('engine') || 'fast'; } catch {}
const MAX = 1600;

// Presets only set the "own settings" sliders; the prompt and mask are built from the sliders.
const STYLES = [
  { id: 'curls', name: 'Объём и кудри', note: 'крупные упругие локоны', v: { vol: 80, curl: 75, len: 0, gloss: 50 } },
  { id: 'blowout', name: 'Объём и гладкость', note: 'гладкая укладка с объёмом', v: { vol: 75, curl: 10, len: 0, gloss: 80 } },
  { id: 'long', name: 'Длинные гладкие', note: 'прямые, ниже плеч', v: { vol: 40, curl: 5, len: 70, gloss: 80 } },
  { id: 'waves', name: 'Лёгкие волны', note: 'мягкие волны, чуть объёма', v: { vol: 50, curl: 50, len: 0, gloss: 50 } },
  { id: 'hollywood', name: 'Голливудские локоны', note: 'гламурные волны на бок', v: { vol: 60, curl: 60, len: 20, gloss: 90 }, extra: 'glamorous hollywood waves with a deep side part' },
  { id: 'bob', name: 'Каре', note: 'ровное, до подбородка', v: { vol: 40, curl: 5, len: -70, gloss: 60 }, extra: 'neat blunt bob haircut' },
  { id: 'afro', name: 'Мелкие кудри', note: 'пышные спиральки', v: { vol: 90, curl: 95, len: 0, gloss: 30 } },
  { id: 'roots', name: 'Прикорневой объём', note: 'прямые, пышные у корней', v: { vol: 65, curl: 5, len: 0, gloss: 60 }, extra: 'lifted roots at the crown' },
];
const AI_SLIDERS = [['vol', 'Объём', 0, 100], ['curl', 'Кудрявость', 0, 100], ['len', 'Длина: короче ← → длиннее', -100, 100], ['gloss', 'Блеск', 0, 100]];

const FACE_SLIDERS = [['skin', 'Гладкость кожи', 25], ['glow', 'Сияние', 15], ['eyes', 'Выразительность глаз', 30], ['lips', 'Цвет губ', 0]];
const HAIR_SLIDERS = [['hsmooth', 'Гладкость', 0], ['shine', 'Блеск', 0], ['tex', 'Текстура', 0], ['hcolor', 'Окрашивание', 0]];
const LIP_COLORS = ['#c2185b', '#e0566b', '#a83a3a', '#d98a7a', '#7b1f3a'];
const HAIR_COLORS = ['#2a1d16', '#5a3825', '#a5532b', '#c9a06a', '#8d4a6b'];

const $ = (id) => document.getElementById(id);
const defaults = () => Object.fromEntries([...FACE_SLIDERS, ...HAIR_SLIDERS].map(([k, , v]) => [k, v]));
let P = { ...defaults(), lipColor: LIP_COLORS[0], hairColor: HAIR_COLORS[1] };
let style = STYLES[0];
const A = { ...STYLES[0].v };

// ---------- UI ----------
const sliderHTML = ([k, label]) =>
  `<div class="row"><label for="s-${k}">${label}<span id="v-${k}">${P[k]}</span></label><input type="range" id="s-${k}" data-k="${k}" min="0" max="100" value="${P[k]}"></div>`;
const aiSliderHTML = ([k, label, min, max]) =>
  `<div class="row"><label for="a-${k}">${label}<span id="av-${k}">${A[k]}</span></label><input type="range" id="a-${k}" data-a="${k}" min="${min}" max="${max}" value="${A[k]}"></div>`;
const swatches = (key, list) => list.map((c) => `<button data-sw="${key}" data-c="${c}" style="background:${c}" aria-label="${c}" aria-pressed="${P[key] === c}"></button>`).join('');

function buildUI() {
  $('faceSliders').innerHTML = FACE_SLIDERS.map(sliderHTML).join('');
  $('hairSliders').innerHTML = HAIR_SLIDERS.map(sliderHTML).join('');
  $('lipColors').innerHTML = swatches('lipColor', LIP_COLORS);
  $('hairColors').innerHTML = swatches('hairColor', HAIR_COLORS);
  $('aiSliders').innerHTML = AI_SLIDERS.map(aiSliderHTML).join('');
  $('styles').innerHTML = STYLES.map((s) => `<button class="style" data-style="${s.id}" aria-pressed="${s === style}"><b>${s.name}</b><span>${s.note}</span></button>`).join('');
}
buildUI();

for (const t of ['hair', 'face']) {
  $('t-' + t).onclick = () => {
    for (const u of ['hair', 'face']) {
      $('t-' + u).setAttribute('aria-selected', u === t);
      $('p-' + u).hidden = u !== t;
    }
  };
}
document.addEventListener('input', (e) => {
  const a = e.target.dataset.a;
  if (a) {
    A[a] = +e.target.value;
    $('av-' + a).textContent = e.target.value;
    style = null;
    for (const b of document.querySelectorAll('[data-style]')) b.setAttribute('aria-pressed', false);
    return;
  }
  const k = e.target.dataset.k;
  if (!k) return;
  P[k] = +e.target.value;
  $('v-' + k).textContent = e.target.value;
  draw();
});
document.addEventListener('click', (e) => {
  const sw = e.target.closest('[data-sw]');
  if (sw) {
    P[sw.dataset.sw] = sw.dataset.c;
    for (const b of document.querySelectorAll(`[data-sw="${sw.dataset.sw}"]`)) b.setAttribute('aria-pressed', b === sw);
    if (sw.dataset.sw === 'hairColor' && !P.hcolor) setSlider('hcolor', 45);
    if (sw.dataset.sw === 'lipColor' && !P.lips) setSlider('lips', 35);
    draw();
  }
  const st = e.target.closest('[data-style]');
  if (st) {
    style = STYLES.find((s) => s.id === st.dataset.style);
    Object.assign(A, style.v);
    for (const [k] of AI_SLIDERS) { $('a-' + k).value = A[k]; $('av-' + k).textContent = A[k]; }
    for (const b of document.querySelectorAll('[data-style]')) b.setAttribute('aria-pressed', b === st);
    if (current && !$('gen').disabled) $('gen').click();
  }
});
function setSlider(k, v) {
  P[k] = v;
  $('s-' + k).value = v;
  $('v-' + k).textContent = v;
}
$('pick').onclick = $('pick2').onclick = () => $('file').click();
$('file').onchange = (e) => { const f = e.target.files[0]; if (f) load(f); e.target.value = ''; };
$('stage').ondragover = (e) => e.preventDefault();
$('stage').ondrop = (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f?.type.startsWith('image/')) load(f); };
$('cmp').oninput = syncCompare;
function syncCompare() {
  const v = $('cmp').value;
  $('orig').style.clipPath = `inset(0 ${100 - v}% 0 0)`;
  $('div').style.left = v + '%';
}
$('reset').onclick = () => {
  P = { ...P, ...defaults() };
  buildUI();
  history.length = 1;
  setBase(history[0]);
  $('undo').hidden = true;
};
$('undo').onclick = () => {
  if (history.length > 1) history.pop();
  setBase(history[history.length - 1]);
  $('undo').hidden = history.length < 2;
};
$('engines').innerHTML = Object.entries(ENGINES).map(([k, e]) => `<button class="chip" data-engine="${k}" aria-pressed="${k === engine}">${e.name}</button>`).join('');
$('engines').onclick = (e) => {
  const b = e.target.closest('[data-engine]'); if (!b) return;
  engine = b.dataset.engine;
  try { localStorage.setItem('engine', engine); } catch {}
  for (const x of $('engines').children) x.setAttribute('aria-pressed', x === b);
};
try { $('token').value = localStorage.getItem('hf_token') || ''; } catch {}
$('token').oninput = () => { try { localStorage.setItem('hf_token', $('token').value.trim()); } catch {} };

function busy(text) {
  $('busy').hidden = !text;
  if (text) $('busyText').textContent = text;
}
function note(text, isErr) {
  $('genNote').textContent = text;
  $('genNote').classList.toggle('err', !!isErr);
}

// ---------- models ----------
let models;
async function getModels() {
  if (models) return models;
  busy('Загружаю модели (один раз, около 10 МБ)…');
  const { FilesetResolver, ImageSegmenter, FaceLandmarker } = await import(VISION + '/vision_bundle.mjs');
  const fs = await FilesetResolver.forVisionTasks(VISION + '/wasm');
  const [seg, face] = await Promise.all([
    ImageSegmenter.createFromOptions(fs, { baseOptions: { modelAssetPath: MODELS.seg }, runningMode: 'IMAGE', outputCategoryMask: false, outputConfidenceMasks: true }),
    FaceLandmarker.createFromOptions(fs, { baseOptions: { modelAssetPath: MODELS.face }, runningMode: 'IMAGE', numFaces: 1 }),
  ]);
  models = { seg, face };
  return models;
}

// ---------- image state ----------
let W, H, geo, original;
const history = [];
const cv = (w = W, h = H) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const ctx = (c) => c.getContext('2d', { willReadFrequently: true });

async function load(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
  W = Math.round(bmp.width * k);
  H = Math.round(bmp.height * k);
  original = cv();
  ctx(original).drawImage(bmp, 0, 0, W, H);
  $('empty').hidden = true;
  $('wrap').hidden = false;
  for (const id of ['out', 'orig']) { $(id).width = W; $(id).height = H; }
  ctx($('orig')).drawImage(original, 0, 0);
  $('cmp').value = 0;
  syncCompare();
  history.length = 0;
  history.push(original);
  $('undo').hidden = true;
  try {
    await getModels();
    await setBase(original);
    $('gen').disabled = $('save').disabled = $('reset').disabled = false;
    note('Генерация идёт на бесплатных серверах Hugging Face.');
  } catch (err) {
    console.error(err);
    busy('');
    note('Не удалось загрузить модели: ' + err.message, true);
  }
}

// Analyse an image: segmentation + face landmarks -> masks + blurred copies -> GPU.
async function setBase(img) {
  busy('Ищу лицо и волосы…');
  await new Promise(requestAnimationFrame);
  const seg = models.seg.segment(img);
  const conf = seg.confidenceMasks;
  const hair = conf[1].getAsFloat32Array().slice();
  const faceSkin = conf[3].getAsFloat32Array().slice();
  seg.close();
  const res = models.face.detect(img);
  const lm = res.faceLandmarks?.[0]?.map((p) => [p.x * W, p.y * H]);
  geo = faceGeometry(lm, faceSkin);
  if (!geo) { busy(''); note('Лицо не найдено. Попробуйте фото, где лицо видно анфас.', true); return; }
  const f = Math.max(2, geo.fw / 60);

  const oval = lm ? maskOf((g) => poly(g, lm, OVAL, 0.98), f * 1.5) : new Float32Array(W * H);
  const lock = new Float32Array(W * H);
  for (let i = 0; i < lock.length; i++) lock[i] = Math.max(oval[i], faceSkin[i] > 0.5 ? 1 : faceSkin[i]);
  const holes = lm ? maskOf((g) => { for (const s of [EYE_L, EYE_R]) poly(g, lm, s, 1.6); for (const s of [BROW_L, BROW_R]) poly(g, lm, s, 1.3); poly(g, lm, LIP_O, 1.2); }, f) : new Float32Array(W * H);
  const eyes = lm ? maskOf((g) => { for (const s of [EYE_L, EYE_R]) poly(g, lm, s, 1.15); }, f * 0.5) : new Float32Array(W * H);
  const lips = lm ? maskOf((g) => { poly(g, lm, LIP_O, 1); g.fillStyle = '#000'; poly(g, lm, LIP_I, 1.05); }, f * 0.4) : new Float32Array(W * H);

  const m1 = new Uint8ClampedArray(W * H * 4), m2 = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    m1[i * 4] = 255 * Math.min(faceSkin[i], oval[i]) * (1 - holes[i]);
    m1[i * 4 + 1] = 255 * eyes[i];
    m1[i * 4 + 2] = 255 * lips[i];
    m1[i * 4 + 3] = 255 * hair[i] * (1 - lock[i]);
    m2[i * 4] = 255 * lock[i];
    m2[i * 4 + 3] = 255;
  }
  current = { img, hair, lock };
  gpu.upload(img, blur(img, Math.max(1, geo.fw / 220)), blur(img, Math.max(3, geo.fw / 30)), blur(img, Math.max(2, geo.fw / 70)), m1, m2);
  busy('');
  draw();
}
let current;

function faceGeometry(lm, faceSkin) {
  if (lm) {
    const [L, R, T, C] = [lm[234], lm[454], lm[10], lm[152]];
    const fw = Math.hypot(R[0] - L[0], R[1] - L[1]);
    const fh = Math.hypot(C[0] - T[0], C[1] - T[1]);
    return { fw, fh, chin: C[1], cx: (L[0] + R[0]) / 2 };
  }
  // fallback: bounding box of face skin
  let x0 = W, x1 = 0, y0 = H, y1 = 0, n = 0;
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (faceSkin[y * W + x] > 0.5) { n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (n < 50) return null;
  return { fw: x1 - x0, fh: y1 - y0, chin: y1, cx: (x0 + x1) / 2 };
}

const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
const EYE_L = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
const EYE_R = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466];
const BROW_L = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46];
const BROW_R = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276];
const LIP_O = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
const LIP_I = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191];

function poly(g, lm, idx, scale) {
  const pts = idx.map((i) => lm[i]);
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  g.beginPath();
  pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](cx + (p[0] - cx) * scale, cy + (p[1] - cy) * scale));
  g.closePath();
  g.fill();
}
function maskOf(paint, feather) {
  const c = cv(), g = ctx(c);
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.fillStyle = '#fff';
  paint(g);
  return readMask(c, feather);
}
function readMask(c, feather) {
  const o = cv(), g = ctx(o);
  g.filter = `blur(${feather}px)`;
  g.drawImage(c, 0, 0);
  const d = g.getImageData(0, 0, W, H).data, a = new Float32Array(W * H);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4] / 255;
  return a;
}
function maskCanvas(arr) {
  const c = cv(), g = ctx(c), im = g.createImageData(W, H);
  for (let i = 0; i < arr.length; i++) { const v = arr[i] * 255; im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255; }
  g.putImageData(im, 0, 0);
  return c;
}
function blur(img, r) {
  const c = cv(), g = ctx(c);
  g.filter = `blur(${r}px)`;
  g.drawImage(img, 0, 0);
  return c;
}

// ---------- GPU retouch ----------
const FRAG = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D O,BS,BM,BH,M1,M2;
uniform float skin,glow,eyes,lips,hsmooth,shine,tex,hcolor;
uniform vec3 lipC,hairC;
vec3 ov(vec3 a,vec3 b){return mix(2.*a*b,1.-2.*(1.-a)*(1.-b),step(.5,a));}
float lum(vec3 c){return dot(c,vec3(.299,.587,.114));}
void main(){
  vec3 src=texture(O,uv).rgb,bs=texture(BS,uv).rgb,bm=texture(BM,uv).rgb,bh=texture(BH,uv).rgb;
  vec4 m=texture(M1,uv);float lock=texture(M2,uv).r;
  vec3 c=src;float h=m.a;
  c=mix(c,bh,hsmooth*.85*h);
  c+=(src-bh)*tex*1.8*h;
  c=mix(c,ov(c,hairC),hcolor*h);
  c+=(1.-c)*shine*h*smoothstep(.3,.8,lum(bh))*.55;
  vec3 smooth_=bm+(src-bm)*.25;
  c=mix(c,smooth_,skin*.9*m.r);
  c+=(src-bs)*eyes*2.2*m.g+eyes*.04*m.g;
  c=mix(c,ov(c,lipC),lips*.9*m.b);
  c+=(1.-c)*glow*.22*lock;
  o=vec4(clamp(c,0.,1.),1.);
}`;
const VERT = `#version 300 es
in vec2 p;out vec2 uv;void main(){uv=vec2(p.x*.5+.5,.5-p.y*.5);gl_Position=vec4(p,0,1);}`;

const gpu = (() => {
  const gl = $('out').getContext('webgl2', { preserveDrawingBuffer: true });
  if (!gl) return null;
  const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const names = ['O', 'BS', 'BM', 'BH', 'M1', 'M2'];
  const tex = names.map((n, i) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.uniform1i(gl.getUniformLocation(prog, n), i);
    return t;
  });
  const u = (n) => gl.getUniformLocation(prog, n);
  return {
    upload(...srcs) {
      gl.viewport(0, 0, W, H);
      srcs.forEach((s, i) => {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, tex[i]);
        if (s instanceof Uint8ClampedArray) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, s);
        else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, s);
      });
    },
    draw() {
      for (const k of ['skin', 'glow', 'eyes', 'lips', 'hsmooth', 'shine', 'tex', 'hcolor']) gl.uniform1f(u(k), P[k] / 100);
      gl.uniform3fv(u('lipC'), hex(P.lipColor));
      gl.uniform3fv(u('hairC'), hex(P.hairColor));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  };
})();
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
let queued = false;
function draw() {
  if (!current || !gpu || queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; gpu.draw(); });
}
if (!gpu) note('Ваш браузер не поддерживает WebGL2, ретушь недоступна.', true);

// ---------- AI hairstyle ----------
// Turn the sliders into a text prompt for the model and into the size of the repaint area.
function recipe() {
  const { vol, curl, len, gloss } = A;
  const parts = [
    vol < 25 ? 'sleek flat hair close to the head' : vol < 60 ? 'hair with natural volume' : vol < 85 ? 'big voluminous hair' : 'extremely big voluminous hair',
    curl < 15 ? 'perfectly straight' : curl < 40 ? 'slightly wavy' : curl < 65 ? 'soft loose S-shaped waves' : curl < 85 ? 'defined bouncy curls' : 'tight spiral ringlet curls all over',
    len < -50 ? 'short chin-length cut' : len < -15 ? 'shoulder-length cut' : len > 60 ? 'very long hair down to the waist' : len > 15 ? 'long hair falling below the shoulders' : 'same length as before',
    gloss > 60 ? 'glossy shiny' : gloss < 25 ? 'soft matte texture' : '',
    style?.extra || '',
  ].filter(Boolean);
  return {
    prompt: parts.join(', '),
    grow: 0.06 + vol / 100 * 0.28 + curl / 100 * 0.08,
    down: len > 15 ? 0.3 + len / 100 * 1.6 : 0.3,
  };
}
$('gen').onclick = async () => {
  const s = recipe(), hint = $('hint').value.trim();
  $('gen').disabled = true;
  try {
    busy('Готовлю фото…');
    const { mask, send } = buildAiMask(s);
    // Send only the head-and-hair area, scaled up to the model's 1024 px: far more detail than the whole photo.
    const box = maskBox(send, geo.fw * 0.35);
    const k = 1024 / Math.max(box.w, box.h);
    const sw = Math.round(box.w * k / 8) * 8, sh = Math.round(box.h * k / 8) * 8;
    const bg = cv(sw, sh), bgc = ctx(bg);
    bgc.imageSmoothingQuality = 'high';
    bgc.drawImage(current.img, box.x, box.y, box.w, box.h, 0, 0, sw, sh);
    const mk = cv(sw, sh); ctx(mk).drawImage(send, box.x, box.y, box.w, box.h, 0, 0, sw, sh);
    // white + opaque where the hair may change, transparent black elsewhere: both engines read this correctly
    { const g2 = ctx(mk), im = g2.getImageData(0, 0, sw, sh), d = im.data;
      for (let i = 0; i < d.length; i += 4) { const v = d[i] > 127 ? 255 : 0; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = v; }
      g2.putImageData(im, 0, 0); }
    const [bgBlob, mkBlob] = await Promise.all([toBlob(bg, 'image/png'), toBlob(mk, 'image/png')]);

    busy('Подключаюсь к серверу Hugging Face…');
    const { Client, handle_file } = await import(GRADIO);
    let token = $('token').value.trim();
    try { token ||= localStorage.getItem('hf_token') || ''; } catch {}
    const client = await Client.connect(ENGINES[engine].space, token ? { hf_token: token } : {});
    busy(engine === 'fast' ? 'ИИ рисует новую причёску, обычно 10–30 секунд…' : 'ИИ рисует новую причёску, обычно 20–60 секунд…');
    const prompt = `${s.prompt}${hint ? ', ' + hint : ''}. Photorealistic portrait photo, natural hair with sharp detailed strands, keep the original hair color and lighting`;
    const editor = { background: handle_file(bgBlob), layers: [handle_file(mkBlob)], composite: handle_file(bgBlob) };
    const res = engine === 'fast'
      ? await client.predict('/predict', [editor, prompt, 'blurry, low quality, deformed, extra face, extra eyes, bad anatomy, hat, text', 8, 25, 0.99, 'DPMSolverMultistepScheduler-Karras'])
      : await client.predict('/infer', {
          edit_images: editor, prompt, seed: 0, randomize_seed: true, width: sw, height: sh, guidance_scale: 30, num_inference_steps: 28,
        });
    const url = fileUrl(res.data[0]);
    const blob = await (await fetch(url)).blob();
    const ai = await createImageBitmap(blob);

    busy('Возвращаю ваше лицо…');
    const merged = cv(), g = ctx(merged);
    g.drawImage(current.img, 0, 0);
    const layer = cv(), lg = ctx(layer);
    lg.imageSmoothingQuality = 'high';
    lg.drawImage(sharpen(ai, sw, sh), box.x, box.y, box.w, box.h);
    lg.globalCompositeOperation = 'destination-in';
    lg.drawImage(alphaCanvas(mask), 0, 0);
    g.drawImage(layer, 0, 0);
    // the original face goes back on top, pixel for pixel
    const face = cv(), fg = ctx(face);
    fg.drawImage(original, 0, 0);
    fg.globalCompositeOperation = 'destination-in';
    fg.drawImage(alphaCanvas(current.lock), 0, 0);
    g.drawImage(face, 0, 0);

    history.push(merged);
    $('undo').hidden = false;
    await setBase(merged);
    note('Готово. Сравните с исходным фото ползунком на картинке.');
  } catch (err) {
    console.error(err);
    busy('');
    const msg = String(err?.message || err);
    note(/quota|GPU|limit/i.test(msg)
      ? (($('token').value.trim()) ? 'Дневной бесплатный лимит вашего аккаунта Hugging Face исчерпан. Он восстановится примерно через сутки. С подпиской Hugging Face PRO генераций в десятки раз больше.' : 'Бесплатный лимит генераций на сегодня закончился. Подождите или добавьте ключ Hugging Face внизу панели.')
      : 'Не получилось сгенерировать: ' + msg, true);
  } finally {
    $('gen').disabled = false;
  }
};

// What the AI may repaint: the hair, grown outward (volume) and downward (length), never the face.
function buildAiMask(s) {
  const base = new Float32Array(W * H);
  for (let i = 0; i < base.length; i++) base[i] = current.hair[i] > 0.4 ? 1 : 0;
  const grown = readMask(maskCanvas(base), Math.max(4, geo.fw * s.grow));
  let x0 = W, x1 = 0, y1 = 0;
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (base[y * W + x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const pad = geo.fw * 0.25, yEnd = Math.min(H, Math.max(y1, geo.chin) + geo.fh * s.down);
  const sharp = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    let v = grown[i] > 0.08 ? 1 : 0;
    // longer hair may fall beside the neck, down to the length the style asks for
    if (s.down > 0.5 && y > geo.chin && y < yEnd && x > x0 - pad && x < x1 + pad && Math.abs(x - geo.cx) > geo.fw * 0.28) v = 1;
    sharp[i] = v * (1 - (current.lock[i] > 0.3 ? 1 : 0));
  }
  const send = maskCanvas(sharp);
  const soft = readMask(send, Math.max(1.5, geo.fw / 90));
  for (let i = 0; i < soft.length; i++) soft[i] *= 1 - current.lock[i];
  return { mask: soft, send };
}
// Gradio returns a file object, a URL or, for an image slider, a pair (before, after).
function fileUrl(x) {
  if (!x) throw new Error('пустой ответ сервера');
  if (typeof x === 'string') return x;
  if (Array.isArray(x)) return fileUrl(x[x.length - 1]);
  if (x.url) return x.url;
  if (x.image) return fileUrl(x.image);
  if (x.value) return fileUrl(x.value);
  throw new Error('неожиданный ответ сервера');
}
function maskBox(c, pad) {
  const d = ctx(c).getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (d[(y * W + x) * 4] > 20) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 <= x0) return { x: 0, y: 0, w: W, h: H };
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(W, x1 + pad); y1 = Math.min(H, y1 + pad);
  return { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
}
// Light unsharp mask so the generated strands stay crisp after scaling.
function sharpen(img, w, h) {
  const c = cv(w, h), g = ctx(c); g.drawImage(img, 0, 0, w, h);
  const b = cv(w, h), bg = ctx(b); bg.filter = 'blur(1.2px)'; bg.drawImage(img, 0, 0, w, h);
  const o = g.getImageData(0, 0, w, h), bl = bg.getImageData(0, 0, w, h).data, d = o.data;
  for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 3; j++) d[i + j] = d[i + j] + (d[i + j] - bl[i + j]) * 0.6;
  g.putImageData(o, 0, 0);
  return c;
}
function alphaCanvas(arr) {
  const c = cv(), g = ctx(c), im = g.createImageData(W, H);
  for (let i = 0; i < arr.length; i++) im.data[i * 4 + 3] = arr[i] * 255;
  g.putImageData(im, 0, 0);
  return c;
}
const toBlob = (c, type) => new Promise((ok) => c.toBlob(ok, type, 0.92));

// ---------- save ----------
$('save').onclick = async () => {
  const blob = await toBlob($('out'), 'image/jpeg');
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'persona.jpg' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
};
