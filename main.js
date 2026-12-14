// Flower Dome: a lying-down dome of flowers that bud, bloom, scatter and die.
//
// Architecture
//   1. Flowers live in a 3D "universe" around the viewer. Each frame the CPU advances
//      ~thousands of flower records and uploads them as a float texture.
//   2. The GPU builds every petal in the vertex shader and projects it with a fisheye
//      projection into one square "dome master" texture (rendered once, not per eye).
//   3. Glow is added in dome-texture space.
//   4. Each eye then just draws a textured hemisphere plus its mirror image (the floor).

const canvas = document.getElementById('c');
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
// ?seed=N makes every random choice repeatable, so two builds can be compared picture for picture
if (params.has('seed')) {
  let a = (parseInt(params.get('seed'), 10) || 1) >>> 0;
  Math.random = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------------------------------------------------------------- settings
// flowers / petals / specks: 0 means 'whatever the Detail level gives'
const DEFAULTS = { bright: 1.0, drift: 1.0, year: 12, glow: 1.0, close: 1.0, bloom: 1.0, death: 1.0, flowers: 0, petals: 0, specks: 0, quality: 'auto', gaze: true };
const settings = { ...DEFAULTS };
try { Object.assign(settings, JSON.parse(localStorage.getItem('flowerdome') || '{}')); } catch { /* storage unavailable */ }
const save = () => { try { localStorage.setItem('flowerdome', JSON.stringify(settings)); } catch { /* ignore */ } };

const isQuest = /OculusBrowser|Quest/i.test(navigator.userAgent);
const QUALITY = {
  low:    { flowers: 700,  loose: 1200, dust: 2500, size: 1536, msaa: 4 },
  medium: { flowers: 3000, loose: 4000, dust: 12000, size: 2048, msaa: 4 },
  high:   { flowers: 2600, loose: 3000, dust: 9000, size: 3072, msaa: 4 },
};
const qualitySet = params.get('quality') || settings.quality;   // ?quality= overrides the saved choice, for testing
const qualityName = qualitySet === 'auto' ? (isQuest ? 'medium' : 'high') : qualitySet;
const Q = { ...(QUALITY[qualityName] || QUALITY.medium) };
const PRESET = { ...Q };
if (settings.flowers > 0) Q.flowers = Math.min(5000, Math.max(100, settings.flowers | 0));
if (settings.petals > 0) Q.loose = Math.min(12000, Math.max(100, settings.petals | 0));
if (settings.specks > 0) Q.dust = Math.min(40000, Math.max(100, settings.specks | 0));

function bindSlider(key, fmt) {
  const el = $('s-' + key), out = $('v-' + key);
  const show = () => { out.textContent = fmt(settings[key]); el.value = settings[key]; };
  el.addEventListener('input', () => { settings[key] = parseFloat(el.value); show(); save(); });
  show();
  return show;
}
const refreshUI = [
  bindSlider('bright', (v) => v.toFixed(2)),
  bindSlider('drift', (v) => v.toFixed(2)),
  bindSlider('year', (v) => v.toFixed(0)),
  bindSlider('glow', (v) => v.toFixed(2)),
  bindSlider('close', (v) => v.toFixed(2)),
  bindSlider('bloom', (v) => (10 * v).toFixed(0) + ' s'),
  bindSlider('death', (v) => (24 * v).toFixed(0) + ' s'),
];
// The three counts size the buffers, so they take effect by reloading once the slider is let go.
for (const [key, from] of [['flowers', 'flowers'], ['petals', 'loose'], ['specks', 'dust']]) {
  const el = $('s-' + key), out = $('v-' + key);
  el.value = Q[from]; out.textContent = Q[from] + (settings[key] > 0 ? '' : ' (auto)');
  el.addEventListener('input', () => { out.textContent = el.value; });
  el.addEventListener('change', () => { settings[key] = parseInt(el.value, 10); save(); location.reload(); });
}
$('reset').addEventListener('click', () => { Object.assign(settings, DEFAULTS); save(); location.reload(); });
$('s-quality').value = settings.quality;
$('s-quality').addEventListener('change', (e) => { settings.quality = e.target.value; save(); location.reload(); });
$('s-gaze').checked = settings.gaze;
$('s-gaze').addEventListener('change', (e) => { settings.gaze = e.target.checked; save(); });
const panel = $('panel');
const togglePanel = () => { const hide = panel.style.display !== 'none'; panel.style.display = hide ? 'none' : ''; $('show').style.display = hide ? '' : 'none'; };
$('show').addEventListener('click', togglePanel);
$('hide').addEventListener('click', togglePanel);
if (params.get('ui') === '0') panel.style.display = 'none';   // (and no settings button either: a clean picture)

// ---------------------------------------------------------------- species
// A year of Japanese seasonal flowers. season: 0 = January, 0.5 = July.
//  n petals, layers, len, wid, point (0 round..1 pointed), notch, cup, open (rad), bend,
//  cen (centre disc radius), peak (where the petal is widest), base / tip / centre colours.
const SPECIES = [
  { name: 'plum',      n: 5,  layers: 1, len: 0.80, wid: 0.50, point: 0.0, notch: 0.0, cup: 0.50, open: 1.35, bend: 0.10, cen: 0.16, peak: 0.62, base: [1.00, 0.15, 0.50], tip: [1.00, 0.72, 0.88], centre: [1.00, 0.80, 0.20], season: 0.10, width: 0.06, size: 0.85, stem: 0 },
  { name: 'nanohana',  n: 4,  layers: 1, len: 0.60, wid: 0.42, point: 0.0, notch: 0.3, cup: 0.30, open: 1.45, bend: 0.10, cen: 0.10, peak: 0.65, base: [1.00, 0.70, 0.00], tip: [0.95, 1.00, 0.15], centre: [0.55, 0.90, 0.10], season: 0.18, width: 0.05, size: 0.65, stem: 1 },
  { name: 'sakura',    n: 5,  layers: 1, len: 0.90, wid: 0.44, point: 0.1, notch: 1.0, cup: 0.35, open: 1.40, bend: 0.15, cen: 0.12, peak: 0.62, base: [1.00, 0.10, 0.55], tip: [1.00, 0.80, 0.93], centre: [0.90, 0.10, 0.45], season: 0.26, width: 0.06, size: 0.95, stem: 0 },
  { name: 'peony',     n: 21, layers: 3, len: 1.00, wid: 0.62, point: 0.0, notch: 0.4, cup: 0.90, open: 1.25, bend: -0.35, cen: 0.14, peak: 0.68, base: [0.65, 0.00, 0.42], tip: [1.00, 0.25, 0.72], centre: [1.00, 0.75, 0.10], season: 0.34, width: 0.05, size: 1.30, stem: 0 },
  { name: 'iris',      n: 6,  layers: 2, len: 1.10, wid: 0.34, point: 0.7, notch: 0.0, cup: 0.40, open: 1.50, bend: 0.60, cen: 0.08, peak: 0.50, base: [0.95, 0.70, 0.05], tip: [0.42, 0.12, 1.00], centre: [1.00, 0.85, 0.20], season: 0.42, width: 0.05, size: 1.00, stem: 1 },
  { name: 'hydrangea', n: 4,  layers: 1, len: 0.55, wid: 0.52, point: 0.15, notch: 0.0, cup: 0.30, open: 1.50, bend: 0.05, cen: 0.07, peak: 0.60, base: [0.45, 0.35, 1.00], tip: [0.12, 0.28, 1.00], centre: [0.75, 0.80, 1.00], season: 0.49, width: 0.05, size: 0.60, stem: 0 },
  { name: 'lily',      n: 6,  layers: 2, len: 1.30, wid: 0.30, point: 0.9, notch: 0.0, cup: 0.50, open: 1.10, bend: 0.90, cen: 0.10, peak: 0.45, base: [1.00, 0.30, 0.02], tip: [1.00, 0.72, 0.25], centre: [1.00, 0.45, 0.05], season: 0.56, width: 0.05, size: 1.20, stem: 1 },
  { name: 'glory',     n: 5,  layers: 1, len: 0.85, wid: 0.78, point: 0.0, notch: 0.15, cup: 0.20, open: 1.00, bend: 0.50, cen: 0.10, peak: 0.75, base: [0.85, 0.75, 1.00], tip: [0.18, 0.18, 1.00], centre: [1.00, 1.00, 0.70], season: 0.60, width: 0.05, size: 0.95, stem: 0 },
  { name: 'sunflower', n: 27, layers: 2, len: 1.00, wid: 0.17, point: 0.55, notch: 0.0, cup: 0.35, open: 1.50, bend: 0.10, cen: 0.36, peak: 0.50, base: [1.00, 0.55, 0.00], tip: [1.00, 0.95, 0.12], centre: [0.55, 0.33, 0.05], season: 0.66, width: 0.05, size: 1.30, stem: 1 },
  { name: 'higanbana', n: 6,  layers: 1, len: 1.15, wid: 0.10, point: 0.6, notch: 0.0, cup: 0.30, open: 1.25, bend: 2.40, cen: 0.55, peak: 0.50, base: [0.75, 0.00, 0.02], tip: [1.00, 0.10, 0.04], centre: [1.00, 0.12, 0.04], season: 0.725, width: 0.035, size: 1.10, stem: 1 },
  { name: 'cosmos',    n: 8,  layers: 1, len: 1.00, wid: 0.31, point: 0.1, notch: 0.5, cup: 0.25, open: 1.45, bend: 0.10, cen: 0.15, peak: 0.70, base: [0.80, 0.05, 0.85], tip: [0.72, 0.32, 1.00], centre: [1.00, 0.60, 0.05], season: 0.79, width: 0.04, size: 1.00, stem: 1 },
  { name: 'chrysanth', n: 27, layers: 3, len: 1.00, wid: 0.16, point: 0.4, notch: 0.0, cup: 0.60, open: 1.35, bend: -0.30, cen: 0.12, peak: 0.60, base: [1.00, 0.28, 0.00], tip: [1.00, 0.72, 0.08], centre: [0.85, 0.50, 0.05], season: 0.86, width: 0.05, size: 1.10, stem: 0 },
  { name: 'camellia',  n: 7,  layers: 2, len: 0.85, wid: 0.62, point: 0.0, notch: 0.2, cup: 0.70, open: 1.15, bend: 0.05, cen: 0.20, peak: 0.65, base: [0.65, 0.00, 0.02], tip: [1.00, 0.06, 0.08], centre: [1.00, 0.70, 0.10], season: 0.96, width: 0.07, size: 1.00, stem: 0 },
];
const NS = SPECIES.length;
const PER = 32; // instances per flower: 1 centre disc + up to 27 petals + 3 leaves + 1 stem

function pickSpecies(season) {
  let total = 0;
  const w = SPECIES.map((s) => {
    let d = Math.abs(season - s.season); d = Math.min(d, 1 - d);
    const x = Math.exp(-(d * d) / (s.width * s.width)) + 0.02;   // a few out-of-season flowers keep the colours mixed
    total += x; return x;
  });
  let r = Math.random() * total;
  for (let i = 0; i < NS; i++) { r -= w[i]; if (r <= 0) return i; }
  return NS - 1;
}

// ---------------------------------------------------------------- GL setup
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, xrCompatible: true, powerPreference: 'high-performance' });
if (!gl) { $('status').textContent = 'This browser has no WebGL2.'; throw new Error('no webgl2'); }

function compile(type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s); console.error(log); $('status').textContent = 'Shader error:\n' + log; throw new Error(log);
  }
  return s;
}
function program(vs, fs, feedback) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
  if (feedback) gl.transformFeedbackVaryings(p, feedback, gl.INTERLEAVED_ATTRIBS);
  gl.bindAttribLocation(p, 0, 'aPos'); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { const log = gl.getProgramInfoLog(p); console.error(log); throw new Error(log); }
  const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, ''); u[name] = gl.getUniformLocation(p, name); }
  return { p, u };
}
function target(w, h, filter = gl.LINEAR) {
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  return { tex, fbo, w, h };
}

const S = Math.min(Q.size, gl.getParameter(gl.MAX_TEXTURE_SIZE));
const THMAX = (100 * Math.PI) / 180; // fisheye covers 100 degrees from the zenith
const FAR = 220;

// ---------------------------------------------------------------- flower shader
// The flower shaders work in two steps.
//   instVS runs once per part (a petal, a leaf, a heart, a stem): it reads the flower's
//   record, works out where the part sits, how it is turned, its colours and how far through
//   its life it is, and writes that to a buffer (transform feedback).
//   flowerVS then runs for every corner of every part and only has to bend the petal
//   outline and project it onto the dome.
const SHADER_COMMON = `#version 300 es
precision highp float;
precision highp int;
#define NS ${NS}
#define PI 3.14159265
float h1(float n){ return fract(sin(n*127.1+311.7)*43758.5453); }
vec3 h3(float n){ return fract(sin(vec3(n*127.1+1.7, n*269.5+13.3, n*419.2+27.1))*43758.5453); }
mat3 rotAxis(vec3 a, float t){
  float c=cos(t), s=sin(t), k=1.0-c;
  return mat3(c+a.x*a.x*k, a.y*a.x*k+a.z*s, a.z*a.x*k-a.y*s,
              a.x*a.y*k-a.z*s, c+a.y*a.y*k, a.z*a.y*k+a.x*s,
              a.x*a.z*k+a.y*s, a.y*a.z*k-a.x*s, c+a.z*a.z*k);
}
`;

const instVS = SHADER_COMMON + `
uniform highp sampler2D uData;     // 2 texels per flower
uniform highp sampler2D uMap;      // list of (flower row, part number) to draw
uniform int uPer, uRow0, uLoose, uMapOff;
uniform mat3 uField;
uniform float uTime, uThMax, uZoom, uBloom, uDeath;
uniform vec4 uSpA[NS], uSpB[NS], uSpC[NS];
uniform vec3 uColBase[NS], uColTip[NS], uColCen[NS];
out vec4 o1;   // centre of the part (xyz), size (w)
out vec4 o2;   // first axis of its frame (xyz), kind (w): 0 heart, 1 stem, 2 petal, 3 leaf, -1 nothing
out vec4 o3;   // third axis of its frame (xyz), visibility (w)
out vec4 o4;   // shape number, then two shape values (petal: layer scale, opening angle; heart: its size)
out vec4 o5;   // colour at the base
out vec4 o6;   // colour at the tip
void main(){
  gl_Position = vec4(0.0,0.0,0.0,1.0);
  o1 = vec4(0.0); o2 = vec4(0.0,0.0,0.0,-1.0); o3 = vec4(0.0); o4 = vec4(0.0); o5 = vec4(0.0); o6 = vec4(0.0);
  int fi = gl_VertexID / uPer; int pi = gl_VertexID - fi*uPer;
  int row = uRow0+fi;
  if (uMapOff >= 0) {
    int mi = uMapOff + gl_VertexID;
    int m = int(texelFetch(uMap, ivec2(mi % 256, mi / 256), 0).r + 0.5);
    row = m / 32; pi = m - row*32;
  }
  ivec2 tc = ivec2((row % 128)*2, row / 128);
  vec4 d0 = texelFetch(uData, tc, 0);                // xyz position, w size
  vec4 d1 = texelFetch(uData, tc + ivec2(1,0), 0);   // age 0..1, species, seed, life seconds
  // w packs the size (below 8) with a 0..1 visibility in steps of 1/100
  float fq = floor(d0.w/8.0)/100.0; d0.w = mod(d0.w, 8.0);
  if (d0.w < 0.001 || fq < 0.004) return;
  // drop whole flowers that sit well below the dome's rim (never single vertices)
  vec3 cdir = normalize(uField*d0.xyz);
  if (acos(clamp(cdir.y, -1.0, 1.0)) > uThMax + 0.45) return;
  int sp = int(d1.y + 0.5);
  float age = d1.x, seed = d1.z, life = d1.w;
  // a flower's life shares its number with the offset to the root of the plant it grows on
  vec3 ro = vec3(0.0); float plant = 0.0;
  if (uLoose == 0) {
    float code = floor(life/256.0); life = (life - code*256.0)*0.5;
    if (code > 0.5) {
      code -= 1.0; float qz = floor(code/1024.0), qy = floor((code - qz*1024.0)/32.0), qx = code - qz*1024.0 - qy*32.0;
      ro = (vec3(qx, qy, qz) - 16.0)*0.4; plant = 1.0;
    }
  }
  vec4 A = uSpA[sp], B = uSpB[sp], C = uSpC[sp];
  float count = A.x, layers = A.y, Lp = A.z;
  float openMax = B.w, cen = C.y;
  bool leaf = (uLoose == 1 && life < 0.0);
  if (leaf) Lp = 1.5;

  // Life in seconds, as timed from footage: leaves first, then a dim bud that swells and
  // brightens over about three seconds; at the end the flower comes apart in a second or two.
  float tsec = age*abs(life);
  // every flower dies by letting its petals go; they drift for about ten seconds, then fade
  float tail = 24.0*uDeath;
  float tdie = life - tail;
  float tb = tsec/uBloom;   // bloom runs on its own clock, so its length can be set
  float grow = smoothstep(1.0, 9.0, tb);
  // on a plant the head waits as a small closed bud at the end of its stem before it opens
  // (the stem reaches the head 3.5 s after the plant starts; 'since' counts from that start)
  float since = tsec + 6.0*fract(seed) + 3.5;
  if (plant > 0.5) grow = mix(0.2, 1.0, grow)*smoothstep(3.2, 4.8, since);
  float open = smoothstep(2.0, 12.0, tb);
  float bud = (uLoose == 1) ? 1.0 : mix(0.22, 1.0, smoothstep(1.0, 8.0, tb));
  float splay = smoothstep(tdie-4.0*uDeath, tdie, tsec);
  float gone = smoothstep(tdie+8.0*uDeath, tdie+13.0*uDeath, tsec);  // the bare heart, stem and leaves dim out after the petals have left
  float pfade = 1.0;
  vec3 tint = 0.86 + 0.28*h3(seed*1.7);
  vec3 fall = vec3(0.0);
  vec3 zf = normalize(normalize(-d0.xyz) + 1.1*(h3(seed*3.3)-0.5) + 0.25*sin(uTime*0.11 + seed*vec3(1.0,2.0,3.0)));
  vec3 xf0 = normalize(cross(normalize(h3(seed*5.1)-0.5) + vec3(0.0,0.0,0.001), zf));
  vec3 yf0 = cross(zf, xf0);
  float spin = seed*6.2832 + uTime*(0.03+0.07*h1(seed*5.1))*(h1(seed*9.9) < 0.5 ? -1.0 : 1.0);
  mat3 Rf = mat3(cos(spin)*xf0 + sin(spin)*yf0, -sin(spin)*xf0 + cos(spin)*yf0, zf);

  // The part's own frame inside the flower (Raz), an extra turn for loose or falling petals
  // (R), and a shift T in flower space; the corner shader places a point q of the part at
  //   centre + Rf*(T + R*Raz*q)*size
  mat3 Raz = mat3(1.0), R = mat3(1.0);
  vec3 T = vec3(0.0);
  float kind, shape = float(sp), p1 = 0.0, p2 = 0.0, p3 = 0.0;
  vec3 cA, cB = vec3(0.0);
  if (uLoose == 0 && pi == 0) {
    // heart of the flower
    kind = 0.0; pfade = 1.0-gone;
    cA = uColCen[sp]*bud; p1 = cen;
  } else if (uLoose == 0 && pi == uPer-1) {
    // stem: a thin green curve trailing behind the flower head
    if (C.w < 0.5) return;
    float sa = seed*17.0;
    Raz = mat3(vec3(cos(sa), sin(sa), 0.0), vec3(-sin(sa), cos(sa), 0.0), vec3(0.0,0.0,1.0));
    kind = 1.0;
    grow = smoothstep(0.0, 1.5, tsec); pfade = 1.0-gone;
    cA = vec3(0.10,0.80,0.16)*mix(0.3, 1.0, smoothstep(0.0, 2.0, tsec));
    if (plant > 0.5) {
      // a stem that runs from the head back to the plant's root, there before the head opens
      grow = 1.0; pfade = (1.0-gone)*smoothstep(0.0, 0.8, since);
      cA = vec3(0.16,1.00,0.22)*mix(0.45, 1.0, smoothstep(0.0, 5.0, since));
      p3 = smoothstep(0.0, 3.5, since);   // how far the stem has grown from the root toward the head
      p1 = length(ro)/max(d0.w, 1e-3); p2 = 1.0;
    }
  } else {
    bool aleaf = (uLoose == 0 && pi >= uPer-4);        // three leaves behind the flower head
    float k = float(pi-1);
    if (aleaf) { k = float(pi-(uPer-4)); count = 3.0; layers = 1.0; Lp = 0.75; shape = float(NS+1); }
    else if (uLoose == 1) { k = 0.0; if (pi > 0) return; } else if (k >= count) return;
    if (leaf) shape = float(NS);
    float perLayer = ceil(count/layers);
    float layer = floor(k/perLayer), idx = k - layer*perLayer;
    float az = 6.2832*(idx + 0.5*layer + 0.2*h1(seed+layer*3.0))/perLayer;
    float ls = 1.0 - 0.20*layer;
    float oa = openMax*mix(0.10, 1.0, open)*(1.0 - 0.28*layer) + splay*0.35;
    if (aleaf) oa = 1.95 + 0.25*h1(seed + k);
    if (uLoose == 1) { oa = 1.5708; az = 0.0; }
    vec3 rad = vec3(cos(az), sin(az), 0.0), tan_ = vec3(-sin(az), cos(az), 0.0), ax = vec3(0.0,0.0,1.0);
    Raz = mat3(rad, tan_, ax);
    vec3 c = (sin(oa)*rad + cos(oa)*ax)*Lp*ls*0.5;
    float kc = 0.86 + 0.28*h1(seed*2.9 + k*5.3);
    if (layers > 1.5) kc *= mix(0.72, 1.0, layer/(layers-1.0));   // outer rings sit in shade, so the rings read apart
    cA = uColBase[sp]*kc; cB = uColTip[sp]*kc; kind = 2.0;
    if (leaf) { cA = vec3(0.012,0.16,0.045); cB = cA; kind = 3.0; }
    if (aleaf) { cA = vec3(0.008,0.10,0.03)*mix(0.3, 1.0, smoothstep(0.0, 2.0, tsec)); cB = cA; tint = vec3(1.0); kind = 3.0; grow = smoothstep(0.0, 1.5, tsec); pfade = 1.0-gone; }
    else { cA *= bud; cB *= bud; }
    if (uLoose == 1) {
      R = rotAxis(normalize(h3(seed*9.1)-0.5), uTime*(0.12+0.30*h1(seed*2.3)) + seed*40.0);
      Rf = mat3(1.0); grow = 1.0;
      T = -(R*c);
    } else {
      float tr = tdie + 7.0*uDeath*h1(seed*7.3 + k*3.1);         // each petal lets go at its own moment
      float ds = max(tsec - tr, 0.0)/uDeath;
      if (ds > 0.0 && !aleaf) {
        // e eases in from rest (zero speed at the moment of release), then runs linearly
        float e = 0.6*ds*ds/(ds+2.0);
        float hk = h1(seed*4.7 + k*1.9), ph = hk*6.2832;
        R = rotAxis(normalize(h3(seed + k*0.37)-0.5), e*(0.25+0.50*hk));
        T = c - R*c + rad*(0.30*e) + ax*(0.12*e*(hk-0.3)) + tan_*0.22*(sin(0.45*e + ph) - sin(ph));
        fall = vec3(0.14*(sin(0.35*e + ph*1.7) - sin(ph*1.7)), -0.16*e, 0.14*(cos(0.30*e + ph*0.8) - cos(ph*0.8)));
        // petals keep their size and colour; they only dim away
        pfade = 1.0 - smoothstep(9.0, 16.0, ds);
      }
    }
    p1 = ls; p2 = oa;
  }
  mat3 M = Rf*R*Raz;
  if (p2 > 0.5 && kind == 1.0) {
    vec3 rd = ro/max(length(ro), 1e-3);
    vec3 m0 = normalize(cross(rd, normalize(h3(seed*2.1)-0.5) + vec3(0.0,0.0,0.001)));
    M = mat3(m0, cross(-rd, m0), -rd);
  }
  float size = d0.w*grow;
  vec3 dimTint = (leaf ? vec3(1.0) : tint)*mix(0.4, 1.0, pfade);
  o1 = vec4(d0.xyz*uZoom + (Rf*T)*size + fall*d0.w, size);
  o2 = vec4(M[0], kind);
  o3 = vec4(M[2], fq*pfade);
  o4 = vec4(shape, p1, p2, p3);
  o5 = vec4(cA*dimTint, 0.0);
  o6 = vec4(cB*dimTint, 0.0);
}`;
const instFS = `#version 300 es
precision mediump float; out vec4 o; void main(){ o = vec4(0.0); }`;

const flowerVS = SHADER_COMMON + `
layout(location=0) in vec2 aPos;   // x: across petal -1..1, y: along petal 0..1
layout(location=1) in vec4 i1;
layout(location=2) in vec4 i2;
layout(location=3) in vec4 i3;
layout(location=4) in vec4 i4;
layout(location=5) in vec4 i5;
layout(location=6) in vec4 i6;
uniform mat3 uField;
uniform float uThMax, uFar;
uniform vec4 uShA[NS+2], uShB[NS+2];   // petal outline per species, plus loose leaf and attached leaf
out vec3 vCol; out vec3 vNrm; out vec3 vView; out vec2 vUV; out float vDist; out float vDisc; out float vLeaf; out float vFade;
void main(){
  gl_Position = vec4(2.0,2.0,2.0,1.0);
  float kind = i2.w;
  if (kind < -0.5) return;
  float u = aPos.x, v = aPos.y;
  vec3 M0 = i2.xyz, M2 = i3.xyz, M1 = cross(M2, M0);
  vec3 q, n, col;
  vDisc = 0.0; vLeaf = 0.0;
  if (kind < 0.5) {
    // heart: square grid mapped onto a round disc; its outer part becomes a ring of stamens
    float y = 2.0*v - 1.0;
    vec2 dp = vec2(u*sqrt(1.0 - 0.5*y*y), y*sqrt(1.0 - 0.5*u*u));
    float cen = i4.y, r = cen*1.45;
    q = vec3(dp*r, 0.07*cen*(1.0-dot(dp,dp)));
    n = vec3(0.0,0.0,1.0);
    col = i5.xyz*(0.75+0.5*length(dp));
    vDisc = 1.0;
    if (cen > 0.3 && cen < 0.5) { vLeaf = -0.25; q.z = cen*(0.16 + 0.16*(1.0-dot(dp,dp))); }   // a broad seed head (sunflower): solid, domed, standing proud of the petals
  } else if (kind < 1.5) {
    if (i4.z > 0.5) {
      // plant: bows out and meets the root; it grows from the root, its tip tapered until it arrives
      float g = i4.w, w = 1.0 - g*(1.0-v);
      q = vec3(0.22*i4.y*w*(1.0-w), u*0.06*(1.0-0.35*w)*mix(smoothstep(0.0, 0.3, v), 1.0, smoothstep(0.85, 1.0, g)), -i4.y*w);
    }
    else q = vec3(0.9*v*v, u*0.024*(1.0-0.6*v), -2.8*v);
    n = vec3(1.0,0.0,0.0);
    col = i5.xyz*(1.0-0.75*v);
    vDisc = 1.0; vLeaf = -1.0;   // -1 marks a stem
  } else {
    int sh = int(i4.x + 0.5);
    vec4 A = uShA[sh], B = uShB[sh];
    float Lp = A.x, Wp = A.y, notch = A.z, cup = A.w, bend = B.z;
    float ls = i4.y, oa = i4.z;
    float vv = v*(1.0 - 0.11*notch);
    float prof = pow(max(sin(PI*pow(vv, B.x)), 0.0), B.y);
    float x = u*Wp*ls*prof;
    float len = Lp*ls*v*(1.0 - notch*0.20*pow(1.0-abs(u), 2.0)*smoothstep(0.55, 1.0, v));
    float a = oa + bend*v*0.6;
    float sa = sin(a), ca = cos(a);
    float cu = cup*Wp*prof*(0.4+0.6*v)*u*u;
    q = vec3(sa*len - ca*cu, x, ca*len + sa*cu);
    n = normalize(vec3(-ca, -1.6*cup*u, sa));
    col = mix(i5.xyz, i6.xyz, smoothstep(0.05, 0.75, v));
    if (kind < 2.5) col *= mix(0.45, 1.0, smoothstep(0.0, 0.4, v));          // darker throat: flowers read as rings from afar
    else vLeaf = 1.0;
  }
  vec3 P = i1.xyz + (M0*q.x + M1*q.y + M2*q.z)*i1.w;
  vec3 W = uField*P;
  vec3 N = uField*(M0*n.x + M1*n.y + M2*n.z);
  float dist = length(W);
  vec3 d = W/max(dist, 1e-4);
  float th = acos(clamp(d.y, -1.0, 1.0));
  float r = th/uThMax;
  vec2 xy = d.xz*(r/max(sin(th), 1e-4));
  gl_Position = vec4(xy, dist/uFar*2.0-1.0, 1.0);
  vCol = col; vNrm = N; vView = -d; vUV = aPos; vDist = dist; vFade = i3.w;
}`;

// Specks: tens of thousands of tiny flecks, most gathered into clouds. They are placed by
// hashing their index, so they cost the CPU nothing.
const dustVS = SHADER_COMMON + `
layout(location=0) in vec2 aPos;
uniform mat3 uField;
uniform float uTime, uThMax, uFar, uZoom, uDustMix;
uniform vec3 uDustOff, uBoxMin, uBoxSize;
uniform ivec2 uDustSp;
uniform vec3 uColBase[NS], uColTip[NS];
out vec3 vCol; out vec3 vNrm; out vec3 vView; out vec2 vUV; out float vDist; out float vDisc; out float vLeaf; out float vFade;
void main(){
  gl_Position = vec4(2.0,2.0,2.0,1.0);
  float id = float(gl_InstanceID);
  float cl = floor(id/48.0);
  vec3 hc = h3(cl*0.917 + 5.0), hi = h3(id*0.731 + 3.0);
  float clump = step(0.3, h1(cl*3.3));
  vec3 bp = fract(mix(hi, hc + (hi-0.5)*0.11, clump) + uDustOff);
  vec3 e3 = min(bp, 1.0-bp)*uBoxSize;
  float fade = smoothstep(0.0, 5.0, min(e3.x, min(e3.y, e3.z)));
  vec3 pos = uBoxMin + bp*uBoxSize;
  float hs = h1(id*1.37);
  int dsp = hs < uDustMix ? uDustSp.x : uDustSp.y;
  float sz = (0.05 + 0.11*h1(id*2.11))*mix(0.55, 1.0, smoothstep(0.5, 1.5, uZoom));
  if (fade < 0.004) return;
  vec3 cd0 = normalize(uField*pos);
  if (acos(clamp(cd0.y, -1.0, 1.0)) > uThMax + 0.2) return;
  mat3 Rd = rotAxis(normalize(hi-0.5), id + uTime*(0.1+0.3*hs));
  vec3 ql = vec3(aPos.x*0.55*sin(PI*aPos.y), aPos.y-0.5, 0.0);
  vec3 Wd = uField*(pos*uZoom + Rd*ql*sz);
  float dd = length(Wd); vec3 dn = Wd/max(dd, 1e-4);
  float thd = acos(clamp(dn.y, -1.0, 1.0));
  gl_Position = vec4(dn.xz*(thd/uThMax/max(sin(thd), 1e-4)), dd/uFar*2.0-1.0, 1.0);
  vCol = mix(uColBase[dsp], uColTip[dsp], h1(id*4.4))*(0.8+0.5*h1(id*7.7));
  vNrm = uField*(Rd*vec3(0.0,0.0,1.0)); vView = -dn; vUV = aPos; vDist = dd; vDisc = 0.0; vLeaf = 0.0; vFade = fade;
}`;

const flowerFS = `#version 300 es
precision highp float;
in vec3 vCol; in vec3 vNrm; in vec3 vView; in vec2 vUV; in float vDist; in float vDisc; in float vLeaf; in float vFade;
uniform float uFog;
out vec4 o;
void main(){
  float ndv = abs(dot(normalize(vNrm), normalize(vView)));
  vec3 c = vCol*(0.72 + 0.34*ndv);
  c += vCol*0.22*pow(1.0-ndv, 2.0);                     // light through the petal edge
  float leafF = max(vLeaf, 0.0), disc = vDisc*step(-0.5, vLeaf);
  float petal = (1.0-vDisc)*(1.0-leafF);
  // each kind of surface only pays for its own detail (the skipped terms are exactly zero for it)
  if (petal > 0.0) {
    float stripe = 0.5+0.5*sin(vUV.x*22.0);
    c *= 1.0 - (0.14*stripe + 0.10*(0.5+0.5*sin(vUV.x*7.0 + 1.3)))*smoothstep(0.05, 0.6, vUV.y)*petal;      // fine lines running the length of the petal
    // a pale streak down the middle of each petal
    float streak = smoothstep(0.32, 0.0, abs(vUV.x))*smoothstep(0.08, 0.45, vUV.y)*(1.0-smoothstep(0.55, 0.95, vUV.y))*petal;
    c = mix(c, vec3(max(c.r, max(c.g, c.b))), 0.50*streak);
  }
  if (leafF > 0.0) {
    // leaves: dark blade, bright midrib and side veins
    float rib = smoothstep(0.07, 0.0, abs(vUV.x)) + 0.6*smoothstep(0.80, 1.0, sin((vUV.y*8.0 - abs(vUV.x)*3.5)*6.2832));
    c += vec3(0.10, 0.50, 0.16)*rib*0.40*leafF;                // faint veins toward the tip
  }
  if (vDisc > 0.0) c *= mix(1.0, 0.82 + 0.3*fract(sin(dot(floor(vUV*vec2(9.0,9.0)), vec2(12.9,78.2)))*437.5), vDisc);
  c *= 1.0 - 0.55*smoothstep(0.58, 1.0, abs(vUV.x))*petal;   // a shaded rim, so each petal stands apart from its neighbours
  c *= mix(0.10, 1.0, exp(-vDist/uFog));                 // far flowers sink into the dark
  float discA = 1.0;
  if (disc > 0.0) {
    // flower centre: solid heart, then a ring of separate stamens with bright tips
    float sy = 2.0*vUV.y - 1.0;
    vec2 dp = vec2(vUV.x*sqrt(1.0-0.5*sy*sy), sy*sqrt(1.0-0.5*vUV.x*vUV.x));
    float dr = length(dp);
    float fil = smoothstep(0.30, 0.80, 0.5+0.5*cos(atan(dp.y, dp.x)*13.0));
    discA = mix(1.0, fil, smoothstep(0.42, 0.58, dr));
    c *= mix(1.0, 1.0 + 1.0*smoothstep(0.72, 1.0, dr), disc);
    if (vLeaf < -0.1) {
      // seed head: packed spiral of seeds, dark in the middle, a paler ring toward the petals
      float sa = atan(dp.y, dp.x), seeds = 0.5 + 0.5*cos(sa*21.0 + dr*34.0)*cos(sa*13.0 - dr*21.0);
      discA = 1.0;
      c *= (0.45 + 0.85*smoothstep(0.15, 0.85, dr))*(0.70 + 0.45*seeds)/(1.0 + 1.0*smoothstep(0.72, 1.0, dr));
    }
  }
  // translucent: nearer petals let more of what is behind them through
  float alpha = mix(0.50, 0.94, smoothstep(1.0, 7.0, vDist)) + 0.30*vUV.x*vUV.x*petal;
  alpha = mix(alpha, 1.0, vDisc)*mix(1.0, discA, disc);
  // Anything about to pass through you, or leaving the edge of the universe, dissolves at
  // full size. (Shrinking it instead reads as the flower shooting away into the distance.)
  float vis = vFade*smoothstep(0.35, 1.3, vDist);
  float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)))*43758.5453) - 0.5;
  alpha = alpha*vis + dither*0.25*(1.0-vis)*step(0.004, vis);
  o = vec4(c, clamp(alpha, 0.0, 1.0));
}`;

const quadVS = `#version 300 es
layout(location=0) in vec2 aPos; out vec2 vUV;
void main(){ vUV = aPos*0.5+0.5; gl_Position = vec4(aPos,0.0,1.0); }`;

const copyFS = `#version 300 es
precision mediump float; in vec2 vUV; uniform sampler2D uTex; uniform vec2 uTexel; out vec4 o;
void main(){
  o = 0.25*(texture(uTex, vUV+uTexel*vec2(-1.0,-1.0)) + texture(uTex, vUV+uTexel*vec2(1.0,-1.0))
          + texture(uTex, vUV+uTexel*vec2(-1.0,1.0)) + texture(uTex, vUV+uTexel*vec2(1.0,1.0)));
}`;

const blurFS = `#version 300 es
precision mediump float; in vec2 vUV; uniform sampler2D uTex; uniform vec2 uDir; out vec4 o;
void main(){
  vec4 c = texture(uTex, vUV)*0.2270270;
  c += (texture(uTex, vUV+uDir*1.3846154)+texture(uTex, vUV-uDir*1.3846154))*0.3162162;
  c += (texture(uTex, vUV+uDir*3.2307692)+texture(uTex, vUV-uDir*3.2307692))*0.0702703;
  o = c;
}`;

const compositeFS = `#version 300 es
precision highp float; in vec2 vUV;
uniform sampler2D uScene, uB1, uB2; uniform float uG1, uG2, uT; uniform vec3 uBg; out vec4 o;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
void main(){
  vec3 s = texture(uScene, vUV).rgb, b1 = texture(uB1, vUV).rgb, b2 = texture(uB2, vUV).rgb;
  vec2 p = vUV*2.0-1.0;
  float nz = 0.6*noise(p*2.5 + uT*0.011) + 0.4*noise(p*6.0 - uT*0.017);
  vec3 c = uBg*(0.25 + 1.3*nz) + s + b1*uG1 + b2*uG2;
  c = 1.0 - exp(-c*1.25);
  o = vec4(c, 1.0);
}`;

const domeVS = `#version 300 es
layout(location=0) in vec3 aPos; uniform mat4 uVP, uModel; out vec3 vDir;
void main(){ vDir = aPos; gl_Position = uVP*uModel*vec4(aPos,1.0); }`;

const domeFS = `#version 300 es
precision highp float; in vec3 vDir; uniform sampler2D uDome; uniform float uThMax, uBright, uMirror, uFlat; out vec4 o;
void main(){
  vec3 d = normalize(vDir);
  float th = acos(clamp(d.y, -1.0, 1.0));
  vec2 uv = 0.5 + 0.5*(th/uThMax)*d.xz/max(length(d.xz), 1e-4);
  vec3 c = texture(uDome, uv).rgb*uBright;
  // the mirrored floor: dimmer, and fading as the reflection gets deeper
  c *= mix(1.0, 0.50*(0.35+0.65*smoothstep(1.0, 0.0, d.y)), uMirror);
  o = vec4(c, 1.0);
}`;

const flatFS = `#version 300 es
precision mediump float; in vec2 vUV; uniform sampler2D uTex; out vec4 o;
void main(){ o = texture(uTex, vUV); }`;

const pFlower = program(flowerVS, flowerFS), pDust = program(dustVS, flowerFS);
const pInst = program(instVS, instFS, ['o1', 'o2', 'o3', 'o4', 'o5', 'o6']);
const pCopy = program(quadVS, copyFS), pBlur = program(quadVS, blurFS), pComp = program(quadVS, compositeFS);
const pDome = program(domeVS, domeFS), pFlat = program(quadVS, flatFS);

// species uniforms
{
  const A = [], B = [], C = [], cb = [], ct = [], cc = [], shA = [], shB = [];
  const outline = (len, wid, notch, cup, peak, point, bend) => {
    shA.push(len, wid, notch, cup);
    // the outline's two exponents, worked out once: log(0.5)/log(peak) and mix(0.55, 1.5, point)
    shB.push(Math.log(0.5) / Math.log(peak), 0.55 + (1.5 - 0.55) * point, bend, 0);
  };
  for (const s of SPECIES) {
    A.push(s.n, s.layers, s.len, s.wid); B.push(s.point, s.notch, s.cup, s.open); C.push(s.bend, s.cen, s.peak, s.stem);
    cb.push(...s.base); ct.push(...s.tip); cc.push(...s.centre);
    outline(s.len, s.wid, s.notch, s.cup, s.peak, s.point, s.bend);
  }
  outline(1.5, 0.44, 0.0, 0.25, 0.42, 0.9, 0.3);     // loose leaf
  outline(0.75, 0.32, 0.0, 0.25, 0.42, 0.9, 0.3);    // leaf attached behind a flower
  gl.useProgram(pInst.p);
  gl.uniform4fv(pInst.u.uSpA, A); gl.uniform4fv(pInst.u.uSpB, B); gl.uniform4fv(pInst.u.uSpC, C);
  gl.uniform3fv(pInst.u.uColBase, cb); gl.uniform3fv(pInst.u.uColTip, ct); gl.uniform3fv(pInst.u.uColCen, cc);
  gl.useProgram(pFlower.p);
  gl.uniform4fv(pFlower.u.uShA, shA); gl.uniform4fv(pFlower.u.uShB, shB);
  gl.useProgram(pDust.p);
  gl.uniform3fv(pDust.u.uColBase, cb); gl.uniform3fv(pDust.u.uColTip, ct);
}

// ---------------------------------------------------------------- geometry
// petal grid
const GU = 4, GV = 9;
const petalVAO = gl.createVertexArray();
let petalIndexCount = 0;
{
  const v = [], idx = [];
  for (let j = 0; j <= GV; j++) for (let i = 0; i <= GU; i++) v.push((i / GU) * 2 - 1, j / GV);
  for (let j = 0; j < GV; j++) for (let i = 0; i < GU; i++) {
    const a = j * (GU + 1) + i, b = a + 1, c = a + GU + 1, d = c + 1; idx.push(a, b, c, b, d, c);
  }
  petalIndexCount = idx.length;
  gl.bindVertexArray(petalVAO);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
}
// coarse petal grid for flowers too small on the dome for the fine one to show
const petalLoVAO = gl.createVertexArray();
let petalLoIndexCount = 0;
{
  const U = 3, V = 5, v = [], idx = [];
  for (let j = 0; j <= V; j++) for (let i = 0; i <= U; i++) v.push((i / U) * 2 - 1, j / V);
  for (let j = 0; j < V; j++) for (let i = 0; i < U; i++) { const a = j * (U + 1) + i, b = a + 1, c = a + U + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
  petalLoIndexCount = idx.length;
  gl.bindVertexArray(petalLoVAO);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
}
// coarse 2x2 grid for specks
const dustVAO = gl.createVertexArray();
let dustIndexCount = 0;
{
  const v = [], idx = [];
  for (let j = 0; j <= 2; j++) for (let i = 0; i <= 2; i++) v.push(i - 1, j / 2);
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const a = j * 3 + i, b = a + 1, c = a + 3, d = c + 1; idx.push(a, b, c, b, d, c); }
  dustIndexCount = idx.length;
  gl.bindVertexArray(dustVAO);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
}
// full-screen quad
const quadVAO = gl.createVertexArray();
{
  gl.bindVertexArray(quadVAO);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
}
// unit hemisphere (y >= 0)
const domeVAO = gl.createVertexArray();
let domeIndexCount = 0;
{
  const LON = 64, LAT = 24, v = [], idx = [];
  for (let j = 0; j <= LAT; j++) {
    const th = (j / LAT) * Math.PI * 0.5;
    for (let i = 0; i <= LON; i++) { const ph = (i / LON) * Math.PI * 2; v.push(Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)); }
  }
  for (let j = 0; j < LAT; j++) for (let i = 0; i < LON; i++) {
    const a = j * (LON + 1) + i, b = a + 1, c = a + LON + 1, d = c + 1; idx.push(a, b, c, b, d, c);
  }
  domeIndexCount = idx.length;
  gl.bindVertexArray(domeVAO);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
}
gl.bindVertexArray(null);

// ---------------------------------------------------------------- render targets
const tScene = target(S, S), tHalf = target(S / 2, S / 2);
// Headset chips can smooth edges while drawing and keep only the finished picture
// (multisampled render-to-texture). Elsewhere the samples are kept and merged afterwards.
let msFBO = gl.createFramebuffer(), msDirect = false;
{
  const samples = Math.min(Q.msaa, gl.getParameter(gl.MAX_SAMPLES));
  const ext = params.get('msrtt') === '0' ? null : gl.getExtension('WEBGL_multisampled_render_to_texture');
  if (ext) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, msFBO);
    ext.framebufferTexture2DMultisampleEXT(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tScene.tex, 0, samples);
    const dep = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, dep);
    ext.renderbufferStorageMultisampleEXT(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, S, S);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, dep);
    msDirect = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    if (!msDirect) msFBO = gl.createFramebuffer();
  }
  if (!msDirect) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, msFBO);
    const col = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, col);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, S, S);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, col);
    const dep = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, dep);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, S, S);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, dep);
  }
}
const tB1a = target(S / 4, S / 4), tB1b = target(S / 4, S / 4);
const tB2a = target(S / 16, S / 16), tB2b = target(S / 16, S / 16), tEighth = target(S / 8, S / 8);
const tDome = target(S, S);

// ---------------------------------------------------------------- simulation
const NF = Q.flowers, NL = Q.loose, ROWS = NF + NL;
const LOD_ANGLE = 0.05;                       // size/distance below which the coarse petal grid is used
const CULL_COS = Math.cos(THMAX + 0.45);      // items further than this below the rim are never drawn
const DATA_H = Math.ceil(ROWS / 128);
const data = new Float32Array(DATA_H * 128 * 8);
// Part list: one entry (row*32 + part) for every disc, petal, leaf and stem that exists.
// Detailed flowers fill it from the front, simple ones from the back.
const MAP_H = Math.ceil((NF * PER) / 256), MAPLEN = MAP_H * 256;
const map = new Float32Array(MAPLEN);
const mapTex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, mapTex);
gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32F, 256, MAP_H);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
const SPN = SPECIES.map((sp) => sp.n), SPSTEM = SPECIES.map((sp) => sp.stem);
// n: the eight inward-facing edge planes of the wearer's view in dome space (four for the
// view itself, four for its reflection in the floor); m: the same in the flowers' space
const viewCull = { on: false, n: new Float32Array(24), m: new Float32Array(24) };
const VIEW_MARGIN = (20 * Math.PI) / 180;   // drawn beyond the edge of view, to cover head turns
// one 24-number record per part, written by instVS and read back as per-instance attributes
const INST_BYTES = 96;
const instBuf = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
gl.bufferData(gl.ARRAY_BUFFER, (NF * PER + NL) * INST_BYTES, gl.DYNAMIC_COPY);
for (const vao of [petalVAO, petalLoVAO]) {
  gl.bindVertexArray(vao);
  for (let i = 1; i <= 6; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribDivisor(i, 1); }
}
gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
const dataTex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, dataTex);
gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 256, DATA_H);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

const L = 26, YMIN = -0.45 * L, YMAX = L, EDGE = 5;
// A flower only dissolves when it is about to pass through you (its size divided by its
// distance, roughly its radius in radians, between these two values).
const BIG_FROM = parseFloat(params.get('bigfrom')) || 0.45, BIG_TO = parseFloat(params.get('bigto')) || 0.7;
// The picture moves through a cycle, as timed from footage of the room (lit area peaks about
// every three minutes): mostly sparse and far, then the field fills, sweeps in close so single
// flowers tower over you, breaks into a storm of loose petals, and thins out again.
const CYCLE = parseFloat(params.get('cycle')) || 170, Z_FAR = parseFloat(params.get('zfar')) || 1.6, NEAR_DIP = 1.0;
const bump = (c, at, pw) => Math.pow(0.5 + 0.5 * Math.cos(6.2832 * (c - at)), pw);
const rnd = (a, b) => a + Math.random() * (b - a);
const sim = { shedList: new Int32Array(512), shedN: 0, t: 0, season: 0, yaw: 0, zph: params.has('zph') ? parseFloat(params.get('zph')) : Math.random() * 600, cyc: 0, zoom: 1, dust: [0, 0, 0], dsp: [0, 0], dmix: 1, items: [] };
{
  const now = new Date();
  const start = new Date(now.getFullYear(), 0, 1);
  sim.season = params.has('season') ? parseFloat(params.get('season')) : ((now - start) / (365.25 * 864e5)) % 1;
}
// Flowers gather along a few great curved streams, like arms of a galaxy, with the
// rest scattered between them. One stream is replaced every so often.
const gauss = () => Math.random() + Math.random() + Math.random() - 1.5;
function newArm() {
  const a = rnd(0, 6.283), b = rnd(-0.9, 0.9);
  return { cx: rnd(-8, 8), cy: rnd(4, 14), cz: rnd(-8, 8), r: rnd(7, 22), ca: Math.cos(a), sa: Math.sin(a), cb: Math.cos(b), sb: Math.sin(b), spread: rnd(1.2, 3.2) };
}
const arms = Array.from({ length: 6 }, newArm);
let armTimer = 0;
function armPoint(it) {
  const k = arms[(Math.random() * arms.length) | 0], t = rnd(0, 6.283);
  const x = k.r * Math.cos(t), z = k.r * Math.sin(t);
  // tilt the ring about x by b, then spin about y by a
  const y1 = -z * k.sb, z1 = z * k.cb;
  it.x = k.cx + x * k.ca + z1 * k.sa + gauss() * k.spread;
  it.y = k.cy + y1 + gauss() * k.spread;
  it.z = k.cz - x * k.sa + z1 * k.ca + gauss() * k.spread;
  it.x = Math.max(-L + 0.1, Math.min(L - 0.1, it.x)); it.z = Math.max(-L + 0.1, Math.min(L - 0.1, it.z));
  it.y = Math.max(YMIN + 0.1, Math.min(YMAX - 0.1, it.y));
}
// the universe breathes between sparse and dense
const density = (loose) => loose ? 0.20 + 0.80 * bump(sim.cyc, 0.52, 2) : 0.48 + 0.34 * bump(sim.cyc, 0.40, 2);
// Flowers that grow together. A plant is three to eight heads of one kind on stems that
// branch from a shared root, opening one after another; a cluster is a tight ball of small
// heads, like hydrangea. RO_STEP is the grid the root's offset is rounded to for the shader.
const RO_STEP = 0.4;
// A flower may not open where it would already look larger than this (its size over its
// distance, about 10 degrees across); it starts farther away along the same line instead.
const BLOOM_MAX = 0.09;
const inBox = (it) => Math.abs(it.x) < L - 1 && Math.abs(it.z) < L - 1 && it.y < YMAX - 1 && it.y > YMIN + 1;
const bunch = { left: 0, x: 0, y: 0, z: 0, sp: 0, size: 0.4, r: 1, plant: false, off: false, ax: [0, 1, 0], j: [0, 0, 0], life: 30 };
const clampBox = (it) => {
  it.x = Math.max(-L + 0.1, Math.min(L - 0.1, it.x)); it.z = Math.max(-L + 0.1, Math.min(L - 0.1, it.z));
  it.y = Math.max(YMIN + 0.1, Math.min(YMAX - 0.1, it.y));
};
function spawn(it, fresh) {
  it.leaf = false; it.code = 0;
  let sp = pickSpecies(sim.season), inBunch = false, late = 0;
  // a loose petal starts at a flower that is letting its petals go
  const src = it.loose && sim.shedN ? sim.items[sim.shedList[(Math.random() * sim.shedN) | 0]] : null;
  it.jx = gauss() * 0.10; it.jy = gauss() * 0.10; it.jz = gauss() * 0.10;
  if (!it.loose && Math.random() < 0.45) {
    if (bunch.left <= 0) {
      armPoint(bunch); bunch.sp = sp; bunch.plant = SPECIES[sp].stem === 1;
      bunch.left = bunch.plant ? 3 + ((Math.random() * 6) | 0) : 6 + ((Math.random() * 22) | 0);
      bunch.size = bunch.plant ? rnd(0.30, 0.80) : rnd(0.28, 0.6); bunch.r = rnd(0.5, 1.5);
      bunch.off = Math.random() > density(false);   // whole bunches sit out in the sparse phase
      {
        const d = Math.hypot(bunch.x, bunch.y, bunch.z) || 1, need = (bunch.size * 1.2 * SPECIES[sp].size) / (BLOOM_MAX * sim.zoom) + (bunch.plant ? 4 : 1.5);
        if (d < need) { const k = need / d; bunch.x *= k; bunch.y *= k; bunch.z *= k; if (!inBox(bunch)) bunch.off = true; }
      }
      const ax = [gauss(), gauss() + 0.6, gauss()], al = Math.hypot(ax[0], ax[1], ax[2]) || 1;
      bunch.ax = [ax[0] / al, ax[1] / al, ax[2] / al];
      bunch.j = [it.jx, it.jy, it.jz]; bunch.life = rnd(46, 58);
    }
    bunch.left--; inBunch = true; sp = bunch.sp;
    if (bunch.plant) {
      // a head at the end of its own stem, leaning away from the plant's axis
      const d = [bunch.ax[0] + 0.55 * gauss(), bunch.ax[1] + 0.55 * gauss(), bunch.ax[2] + 0.55 * gauss()];
      const dl = Math.hypot(d[0], d[1], d[2]) || 1, len = Math.min(6, bunch.size * SPECIES[sp].size * rnd(3.0, 6.5));
      it.x = bunch.x + (d[0] / dl) * len; it.y = bunch.y + (d[1] / dl) * len; it.z = bunch.z + (d[2] / dl) * len;
      clampBox(it);
      const q = (v) => Math.max(0, Math.min(31, Math.round(v / RO_STEP) + 16));
      it.code = 1 + q(bunch.x - it.x) + 32 * q(bunch.y - it.y) + 1024 * q(bunch.z - it.z);
      it.jx = bunch.j[0]; it.jy = bunch.j[1]; it.jz = bunch.j[2];   // the whole plant drifts as one
      late = -1;                                                    // heads wait as buds, then open in turn (set from the seed below)
    } else {
      it.x = bunch.x + gauss() * bunch.r; it.y = bunch.y + gauss() * bunch.r; it.z = bunch.z + gauss() * bunch.r;
      clampBox(it);
    }
  } else if (it.loose) {
    if (src) {
      const r = src.size * 0.9;
      it.x = src.x + gauss() * r; it.y = src.y + gauss() * r; it.z = src.z + gauss() * r; clampBox(it);
      sp = src.sp; it.jx = src.jx + gauss() * 0.22; it.jy = src.jy + gauss() * 0.22; it.jz = src.jz + gauss() * 0.22;
    } else { it.x = 0; it.y = 5; it.z = 0; }
  } else if (Math.random() < 0.55) armPoint(it);
  else { it.x = rnd(-L, L); it.y = rnd(YMIN, YMAX); it.z = rnd(-L, L); }
  it.sp = sp;
  it.seed = Math.random() * 100;
  if (late < 0) late = 6 * (Math.fround(it.seed) % 1) + 3.5;   // the shader reads the same delay from the seed
  if (it.loose) {
    it.leaf = Math.random() < 0.04;
    if (!src) { it.leaf = false; it.sp = sp; it.seed = 0; it.size = 0; it.life = rnd(2, 5); it.age = 0; it.sc = 1; it.ss = 0; return; }   // nothing is shedding: wait
    it.size = it.leaf ? rnd(0.5, 1.7) : src.size * rnd(0.75, 1.0); it.life = rnd(12, 24);   // the size of the petals it fell among
    const ph = Math.random() * 6.28; it.sc = Math.cos(ph); it.ss = Math.sin(ph);
  } else {
    const r = Math.random();
    it.size = (inBunch ? bunch.size * rnd(0.8, 1.2) : 0.22 + 1.10 * r * r * r) * SPECIES[sp].size;
    it.life = Math.min(127, (inBunch && bunch.plant ? bunch.life * rnd(0.92, 1.08) : rnd(46, 62)) + 12 * (settings.bloom - 1) + 24 * (settings.death - 1));
  }
  if (!it.loose && !inBunch) {
    const d = Math.hypot(it.x, it.y, it.z) || 1, need = it.size / (BLOOM_MAX * sim.zoom);
    if (d < need) { const k = need / d; it.x *= k; it.y *= k; it.z *= k; if (!inBox(it)) { it.x /= k; it.y /= k; it.z /= k; it.size = 0; it.life = rnd(4, 10); } }
  }
  if (it.size > 0 && (inBunch ? bunch.off : Math.random() > density(it.loose))) { it.size = 0; it.life = rnd(8, 20); }   // sit this round out
  if (!it.loose) { it.life = Math.round(it.life * 2) / 2; it.lw = it.life * 2 + 256 * it.code; }   // life and root offset share one number
  it.age = fresh ? Math.random() * it.life : -late;
}
for (let i = 0; i < ROWS; i++) { const it = { loose: i >= NF }; spawn(it, true); sim.items.push(it); }

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// The step is split into a start, a run over any range of items, and a finish, so a headset
// can spread the per-item work over two frames. stepSim does all of it at once.
const simP = { half: false, shed: new Int32Array(512), shedN: 0 };
function stepSim(dt) { simBegin(dt); simRun(0, ROWS); simEnd(); }
function simBegin(dt) {
  const drift = settings.drift;
  sim.t += dt;
  const lockSeason = params.has('season') && params.get('lock') !== '0';
  if (!lockSeason) sim.season = (sim.season + dt / (settings.year * 60)) % 1;
  sim.zph += dt * drift;
  sim.cyc = (sim.zph / CYCLE) % 1;
  const Z = params.has('zoom') ? parseFloat(params.get('zoom')) : Z_FAR * Math.exp(0.10 * Math.sin(sim.zph / 41) - NEAR_DIP * bump(sim.cyc, 0.5, 8));
  sim.zoom = params.has('zoom') ? Z : Z / settings.close;
  // the field turns quickly when you are in among the flowers and barely at all far out
  sim.yaw += dt * 0.032 * drift / Math.pow(Z, 1.5);
  armTimer += dt; if (armTimer > 45) { armTimer = 0; arms[(Math.random() * arms.length) | 0] = newArm(); }
  const t = sim.t;
  // The universe falls past you on a strong sideways current whose direction comes round
  // about every 80 seconds (footage: about 3 degrees a second, slowly turning).
  const cur = t / 12.7 + 0.8 * Math.sin(t / 31), ch = 0.72 * (0.75 + 0.25 * Math.sin(t / 23)) * drift;
  const vx = ch * Math.cos(cur), vy = -0.38 * drift, vz = ch * Math.sin(cur);
  const wrap1 = (x) => ((x % 1) + 1) % 1;
  sim.dust[0] = wrap1(sim.dust[0] + (vx * dt) / (2 * L)); sim.dust[1] = wrap1(sim.dust[1] + (vy * dt) / (YMAX - YMIN)); sim.dust[2] = wrap1(sim.dust[2] + (vz * dt) / (2 * L));
  // specks take the colours of the two flowers most in season
  {
    let b1 = 0, b2 = 0, w1 = -1, w2 = -1;
    for (let i = 0; i < NS; i++) {
      let d = Math.abs(sim.season - SPECIES[i].season); d = Math.min(d, 1 - d);
      const w = Math.exp(-(d * d) / (SPECIES[i].width * SPECIES[i].width));
      if (w > w1) { b2 = b1; w2 = w1; b1 = i; w1 = w; } else if (w > w2) { b2 = i; w2 = w; }
    }
    sim.dsp[0] = b1; sim.dsp[1] = b2; sim.dmix = w1 / (w1 + w2 + 1e-6);
  }
  // Each record is written from the front of its section if the item is large on the dome
  // (fine petal grid), from the back if small (coarse grid), and not at all if unseen.
  const tl = 0.07 * Math.sin(sim.t / 53) * Math.min(1, settings.drift);
  // In a headset, only what the wearer can see (plus a margin, and its reflection in the
  // floor) is drawn. The view's edge planes are turned into the flowers' own space here.
  const vc = viewCull.on ? viewCull.m : null;
  if (vc) {
    const ctl = Math.cos(tl), stl = Math.sin(tl), cyw = Math.cos(sim.yaw), syw = Math.sin(sim.yaw);
    const F = [cyw, stl * syw, -ctl * syw, 0, ctl, stl, syw, -stl * cyw, ctl * cyw], n = viewCull.n;
    for (let i = 0; i < 24; i += 3) {
      vc[i] = F[0] * n[i] + F[1] * n[i + 1] + F[2] * n[i + 2];
      vc[i + 1] = F[3] * n[i] + F[4] * n[i + 1] + F[5] * n[i + 2];
      vc[i + 2] = F[6] * n[i] + F[7] * n[i + 1] + F[8] * n[i + 2];
    }
  }
  const P = simP;
  P.dt = dt; P.drift = drift; P.vx = vx; P.vy = vy; P.vz = vz; P.vc = vc;
  P.lodK = LOD_ANGLE * sim.zoom; P.reach = -3.5 / sim.zoom; P.zoom = sim.zoom;
  P.upx = Math.sin(tl) * Math.sin(sim.yaw); P.upy = Math.cos(tl); P.upz = -Math.sin(tl) * Math.cos(sim.yaw);
  P.s1 = Math.sin(t * 0.4); P.c1 = Math.cos(t * 0.4); P.s2 = Math.sin(t * 0.33); P.c2 = Math.cos(t * 0.33);
  P.fN = 0; P.fF = 0; P.lN = 0; P.lF = 0; P.mN = 0; P.mB = MAPLEN - 1; P.seen = 0; P.shedN = 0;
  P.half = true;
}
function simRun(from, to) {
  const P = simP, items = sim.items;
  const dt = P.dt, drift = P.drift, vx = P.vx, vy = P.vy, vz = P.vz, vc = P.vc, lodK = P.lodK, reach = P.reach, zoom = P.zoom;
  const upx = P.upx, upy = P.upy, upz = P.upz, s1 = P.s1, c1 = P.c1, s2 = P.s2, c2 = P.c2;
  let fN = P.fN, fF = P.fF, lN = P.lN, lF = P.lF, mN = P.mN, mB = P.mB, seen = P.seen;
  for (let i = from; i < to; i++) {
    const it = items[i];
    it.age += dt;
    if (it.age >= it.life) spawn(it, false);
    let ax = vx + it.jx * drift, ay = vy + it.jy * drift, az = vz + it.jz * drift;
    if (it.loose) { ax += 0.18 * (s1 * it.sc + c1 * it.ss); ay -= 0.30; az += 0.18 * (c2 * it.sc - s2 * it.ss); }
    it.x += ax * dt; it.y += ay * dt; it.z += az * dt;
    if (it.x > L) it.x -= 2 * L; else if (it.x < -L) it.x += 2 * L;
    if (it.z > L) it.z -= 2 * L; else if (it.z < -L) it.z += 2 * L;
    if (it.y > YMAX) it.y -= YMAX - YMIN; else if (it.y < YMIN) it.y += YMAX - YMIN;
    if (!(it.size > 0)) continue;
    if (i < NF && P.shedN < 512) { const left = it.life - it.age; if (left < 22 * settings.death && left > 6 * settings.death) P.shed[P.shedN++] = i; }
    const x = it.x, y = it.y, z = it.z;
    const dist = Math.sqrt(x * x + y * y + z * z);
    // cheap tests first: beyond the dome's rim, or outside the wearer's view and its reflection
    if (upx * x + upy * y + upz * z < CULL_COS * dist) continue;
    if (vc) {
      const lim = reach * it.size;
      if (!((vc[0] * x + vc[1] * y + vc[2] * z > lim && vc[3] * x + vc[4] * y + vc[5] * z > lim && vc[6] * x + vc[7] * y + vc[8] * z > lim && vc[9] * x + vc[10] * y + vc[11] * z > lim) ||
            (vc[12] * x + vc[13] * y + vc[14] * z > lim && vc[15] * x + vc[16] * y + vc[17] * z > lim && vc[18] * x + vc[19] * y + vc[20] * z > lim && vc[21] * x + vc[22] * y + vc[23] * z > lim))) continue;
    }
    const edge = Math.min(L - Math.abs(x), L - Math.abs(z), YMAX - y, y - YMIN);
    let fade = smooth(0, EDGE, edge);
    fade *= 1 - smooth(BIG_FROM, BIG_TO, it.size / (dist * zoom));
    const a01 = it.age / it.life;
    if (it.loose) fade *= smooth(0, 0.12, a01) * (1 - smooth(0.85, 1, a01));
    const s = it.size + 8 * Math.round(fade * 100);
    if (s < 8) continue;
    seen++;
    const near = it.size > (it.loose ? 0.4 * lodK : lodK) * dist;   // loose petals keep the fine outline further out, or they read as squares
    const o = 8 * (it.loose ? (near ? NF + lN++ : ROWS - 1 - lF++) : (near ? fN++ : NF - 1 - fF++));
    data[o] = x; data[o + 1] = y; data[o + 2] = z; data[o + 3] = s;
    data[o + 4] = a01; data[o + 5] = it.sp; data[o + 6] = it.seed; data[o + 7] = it.loose ? (it.leaf ? -1 : it.life) : it.lw;
    if (!it.loose) {
      const base = (o >> 3) * 32, n = SPN[it.sp];
      if (near) {
        for (let k = 0; k <= n; k++) map[mN++] = base + k;
        map[mN++] = base + PER - 4; map[mN++] = base + PER - 3; map[mN++] = base + PER - 2;
        if (SPSTEM[it.sp]) map[mN++] = base + PER - 1;
      } else {
        for (let k = 0; k <= n; k++) map[mB--] = base + k;
        map[mB--] = base + PER - 4; map[mB--] = base + PER - 3; map[mB--] = base + PER - 2;
        if (SPSTEM[it.sp]) map[mB--] = base + PER - 1;
      }
    }
  }
  P.fN = fN; P.fF = fF; P.lN = lN; P.lF = lF; P.mN = mN; P.mB = mB; P.seen = seen;
}
function simEnd() {
  const P = simP;
  sim.fN = P.fN; sim.fF = P.fF; sim.lN = P.lN; sim.lF = P.lF; sim.mN = P.mN; sim.mF = MAPLEN - 1 - P.mB; sim.seen = P.seen;
  P.half = false;
  sim.shedList.set(P.shed); sim.shedN = P.shedN;
}

// ---------------------------------------------------------------- matrices
const M = {
  mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; },
  persp(fovy, asp, n, f) { const t = 1 / Math.tan(fovy / 2), o = new Float32Array(16); o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = (2 * f * n) / (n - f); return o; },
  view(eye, f, up) { // forward f, up (both unit, orthogonal)
    const s = [f[1] * up[2] - f[2] * up[1], f[2] * up[0] - f[0] * up[2], f[0] * up[1] - f[1] * up[0]];
    const o = new Float32Array(16);
    o[0] = s[0]; o[4] = s[1]; o[8] = s[2]; o[1] = up[0]; o[5] = up[1]; o[9] = up[2]; o[2] = -f[0]; o[6] = -f[1]; o[10] = -f[2]; o[15] = 1;
    o[12] = -(s[0] * eye[0] + s[1] * eye[1] + s[2] * eye[2]); o[13] = -(up[0] * eye[0] + up[1] * eye[1] + up[2] * eye[2]); o[14] = f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2];
    return o;
  },
  // translate(c) * rotate(quaternion q) * scale(sx, sy, sz)
  trs(c, q, sx, sy, sz) {
    const [x, y, z, w] = q, o = new Float32Array(16);
    o[0] = (1 - 2 * (y * y + z * z)) * sx; o[1] = 2 * (x * y + z * w) * sx; o[2] = 2 * (x * z - y * w) * sx;
    o[4] = 2 * (x * y - z * w) * sy; o[5] = (1 - 2 * (x * x + z * z)) * sy; o[6] = 2 * (y * z + x * w) * sy;
    o[8] = 2 * (x * z + y * w) * sz; o[9] = 2 * (y * z - x * w) * sz; o[10] = (1 - 2 * (x * x + y * y)) * sz;
    o[12] = c[0]; o[13] = c[1]; o[14] = c[2]; o[15] = 1; return o;
  },
};
// quaternion rotating +Y onto unit vector b
function quatFromUp(b) {
  const d = b[1];
  if (d < -0.9999) return [1, 0, 0, 0];
  const q = [b[2], 0, -b[0], 1 + d], l = Math.hypot(...q);
  return q.map((v) => v / l);
}

// ---------------------------------------------------------------- dome pass (once per frame)
const DOME_R = 7.0;     // metres to the dome surface
const HEAD_H = 0.30;    // your head above the mirrored floor
function quadPass(prog, dst, bind) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo); gl.viewport(0, 0, dst.w, dst.h);
  gl.useProgram(prog.p); bind(prog.u); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}
function tex(unit, t, loc) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(loc, unit); }

// The dome picture is made in two halves so a headset can spread them over two frames:
// renderDomeA draws the flowers, renderDomeB resolves them and adds the glow.
function renderDome() { renderDomeA(); renderDomeB(); }
function renderDomeA() {
  gl.bindTexture(gl.TEXTURE_2D, dataTex);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, DATA_H, gl.RGBA, gl.FLOAT, data);
  gl.bindTexture(gl.TEXTURE_2D, mapTex);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, MAP_H, gl.RED, gl.FLOAT, map);

  const cy = Math.cos(sim.yaw), sy = Math.sin(sim.yaw), tilt = 0.07 * Math.sin(sim.t / 53) * Math.min(1, settings.drift);
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  // Rx(tilt) * Ry(yaw), column-major
  const F = [cy, st * sy, -ct * sy, 0, ct, st, sy, -st * cy, ct * cy];

  // Step 1: work out every part once. The four groups are written one after another:
  // detailed flowers, simple flowers, detailed loose petals, simple loose petals.
  const groups = [
    [sim.mN, PER, 0, 0, 0],
    [sim.mF, PER, 0, 0, MAPLEN - sim.mF],
    [sim.lN, 1, NF, 1, -1],
    [sim.lF, 1, ROWS - sim.lF, 1, -1],
  ];
  {
    const u = pInst.u;
    gl.useProgram(pInst.p);
    tex(0, dataTex, u.uData); tex(1, mapTex, u.uMap);
    gl.uniformMatrix3fv(u.uField, false, F);
    gl.uniform1f(u.uTime, sim.t); gl.uniform1f(u.uZoom, sim.zoom); gl.uniform1f(u.uThMax, THMAX); gl.uniform1f(u.uBloom, settings.bloom); gl.uniform1f(u.uDeath, settings.death);
    gl.bindVertexArray(null);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, instBuf);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    for (const [n, per, row0, loose, mapOff] of groups) {
      if (!(n > 0)) continue;
      gl.uniform1i(u.uPer, per); gl.uniform1i(u.uRow0, row0); gl.uniform1i(u.uLoose, loose); gl.uniform1i(u.uMapOff, mapOff);
      gl.drawArrays(gl.POINTS, 0, n);
    }
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
  }

  // Step 2: flowers into the fisheye dome master
  gl.bindFramebuffer(gl.FRAMEBUFFER, msFBO); gl.viewport(0, 0, S, S);
  gl.clearColor(0, 0, 0, 1); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
  gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);   // order-independent see-through petals
  const fog = 22.0 * Math.max(1, sim.zoom);
  {
    const u = pFlower.u;
    gl.useProgram(pFlower.p);
    gl.uniformMatrix3fv(u.uField, false, F);
    gl.uniform1f(u.uThMax, THMAX); gl.uniform1f(u.uFar, FAR); gl.uniform1f(u.uFog, fog);
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    let first = 0;
    groups.forEach(([n], g) => {
      if (n > 0) {
        gl.bindVertexArray(g % 2 ? petalLoVAO : petalVAO);
        for (let i = 0; i < 6; i++) gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, INST_BYTES, first * INST_BYTES + i * 16);
        gl.drawElementsInstanced(gl.TRIANGLES, g % 2 ? petalLoIndexCount : petalIndexCount, gl.UNSIGNED_SHORT, 0, n);
        first += n;
      }
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }
  {
    const u = pDust.u;
    gl.useProgram(pDust.p);
    gl.uniformMatrix3fv(u.uField, false, F);
    gl.uniform1f(u.uTime, sim.t); gl.uniform1f(u.uZoom, sim.zoom); gl.uniform1f(u.uThMax, THMAX); gl.uniform1f(u.uFar, FAR); gl.uniform1f(u.uFog, fog);
    gl.bindVertexArray(dustVAO);
    gl.uniform3f(u.uDustOff, sim.dust[0], sim.dust[1], sim.dust[2]);
    gl.uniform3f(u.uBoxMin, -L, YMIN, -L); gl.uniform3f(u.uBoxSize, 2 * L, YMAX - YMIN, 2 * L);
    gl.uniform2i(u.uDustSp, sim.dsp[0], sim.dsp[1]); gl.uniform1f(u.uDustMix, sim.dmix);
    gl.drawElementsInstanced(gl.TRIANGLES, dustIndexCount, gl.UNSIGNED_SHORT, 0, Q.dust);
  }

  gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  if (msDirect) gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);   // depth is never needed again
}
function renderDomeB() {
  if (!msDirect) {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, msFBO); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, tScene.fbo);
    gl.blitFramebuffer(0, 0, S, S, 0, 0, S, S, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  }

  // glow
  gl.disable(gl.DEPTH_TEST);
  gl.bindVertexArray(quadVAO);
  const down = (src, dst) => quadPass(pCopy, dst, (q) => { tex(0, src.tex, q.uTex); gl.uniform2f(q.uTexel, 0.5 / src.w, 0.5 / src.h); });
  const blur = (src, dst, dx, dy) => quadPass(pBlur, dst, (q) => { tex(0, src.tex, q.uTex); gl.uniform2f(q.uDir, dx / src.w, dy / src.h); });
  down(tScene, tHalf); down(tHalf, tB1a); blur(tB1a, tB1b, 1, 0); blur(tB1b, tB1a, 0, 1);
  down(tB1a, tEighth); down(tEighth, tB2a); blur(tB2a, tB2b, 1, 0); blur(tB2b, tB2a, 0, 1);
  quadPass(pComp, tDome, (q) => {
    tex(0, tScene.tex, q.uScene); tex(1, tB1a.tex, q.uB1); tex(2, tB2a.tex, q.uB2);
    gl.uniform1f(q.uG1, 0.50 * settings.glow); gl.uniform1f(q.uG2, 1.00 * settings.glow); gl.uniform1f(q.uT, sim.t);
    gl.uniform3f(q.uBg, 0.010, 0.003, 0.018);
  });
}

// draw the dome and its floor reflection for one view
function drawView(vp, domeCentre, domeQuat) {
  gl.useProgram(pDome.p);
  const u = pDome.u;
  tex(0, tDome.tex, u.uDome);
  gl.uniformMatrix4fv(u.uVP, false, vp);
  gl.uniform1f(u.uThMax, THMAX); gl.uniform1f(u.uBright, settings.bright);
  gl.bindVertexArray(domeVAO);
  for (const mirror of [0, 1]) {
    gl.uniformMatrix4fv(u.uModel, false, M.trs(domeCentre, domeQuat, DOME_R, mirror ? -DOME_R : DOME_R, DOME_R));
    gl.uniform1f(u.uMirror, mirror);
    gl.drawElements(gl.TRIANGLES, domeIndexCount, gl.UNSIGNED_SHORT, 0);
  }
}

// ---------------------------------------------------------------- desktop preview
const look = { yaw: 0, pitch: params.has('pitch') ? parseFloat(params.get('pitch')) : Math.PI / 2 - 0.001 };
let showFlat = params.get('fisheye') === '1';
{
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    look.yaw -= (e.clientX - drag[0]) * 0.004; look.pitch += (e.clientY - drag[1]) * 0.004;
    look.pitch = Math.max(-1.2, Math.min(Math.PI / 2 - 0.001, look.pitch)); drag = [e.clientX, e.clientY];
  });
  addEventListener('keydown', (e) => { if (e.key === 'h' || e.key === 'H') togglePanel(); if (e.key === 'f' || e.key === 'F') showFlat = !showFlat; });
}
function resize() {
  const dpr = Math.min(devicePixelRatio || 1, 2), w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
}

const SPEED = params.has('speed') ? parseFloat(params.get('speed')) : 1;
let last = 0, frames = 0, fpsT = 0, fps = 0;
function tick(ms) {
  const dt = Math.min(0.1, Math.max(0, (ms - last) / 1000)); last = ms;
  frames++; if (ms - fpsT > 1000) { fps = (frames * 1000) / (ms - fpsT); frames = 0; fpsT = ms; }
  return dt * SPEED;
}
function desktopFrame(ms) {
  if (xr.session) return;
  requestAnimationFrame(desktopFrame);
  stepSim(tick(ms)); resize(); renderDome();
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  if (showFlat) {
    const m = Math.min(canvas.width, canvas.height);
    gl.viewport((canvas.width - m) / 2, (canvas.height - m) / 2, m, m);
    gl.useProgram(pFlat.p); tex(0, tDome.tex, pFlat.u.uTex); gl.bindVertexArray(quadVAO); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  } else {
    const cp = Math.cos(look.pitch), sp = Math.sin(look.pitch), cyw = Math.cos(look.yaw), syw = Math.sin(look.yaw);
    const f = [cp * syw, sp, -cp * cyw], up = [-sp * syw, cp, sp * cyw];
    const fov = ((parseFloat(params.get('fov')) || 100) * Math.PI) / 180;
    const vp = M.mul(M.persp(fov, canvas.width / canvas.height, 0.05, 100), M.view([0, HEAD_H, 0], f, up));
    drawView(vp, [0, 0, 0], [0, 0, 0, 1]);
  }
  $('status').textContent = `${qualityName} detail · ${NF} flowers · ${Q.dust} specks · ${S}px dome · ${fps.toFixed(0)} fps\nseason ${(sim.season * 12).toFixed(1)} / 12 · depth ${sim.zoom.toFixed(2)}`;
}

// ---------------------------------------------------------------- VR
// every: the flower image is redrawn once per this many headset frames. Head tracking
// always runs at full rate because each eye only draws the finished dome texture.
const xr = { session: null, space: null, layer: null, recentre: true, centre: [0, 0, 0], quat: [0, 0, 0, 1], holdStart: 0,
  every: isQuest ? 2 : 1, count: 0, acc: 0, ema: 0, best: 1 };
const enterBtn = $('enter');

function recentreFrom(pose) {
  const p = pose.transform.position, o = pose.transform.orientation;
  let zen = [0, 1, 0];
  if (settings.gaze) {
    // head forward (-Z) in reference space
    const { x, y, z, w } = o;
    zen = [-(2 * (x * z + y * w)), -(2 * (y * z - x * w)), -(1 - 2 * (x * x + y * y))];
  }
  xr.quat = quatFromUp(zen);
  xr.centre = [p.x - zen[0] * HEAD_H, p.y - zen[1] * HEAD_H, p.z - zen[2] * HEAD_H];
  xr.recentre = false;
}

// rotate vector v by quaternion q
function qrot(q, v) {
  const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
}
// work out the edges of what the wearer sees, in the dome's own space
function setViewCull(pose) {
  if (params.get('cull') === '0') { viewCull.on = false; return; }
  let tl = 0, tr = 0, tu = 0, td = 0;
  for (const view of pose.views) {
    const P = view.projectionMatrix;
    tl = Math.max(tl, (1 - P[8]) / P[0]); tr = Math.max(tr, (1 + P[8]) / P[0]);
    tu = Math.max(tu, (1 + P[9]) / P[5]); td = Math.max(td, (1 - P[9]) / P[5]);
  }
  const o = pose.transform.orientation, hq = [o.x, o.y, o.z, o.w], inv = [-xr.quat[0], -xr.quat[1], -xr.quat[2], xr.quat[3]];
  const r = qrot(inv, qrot(hq, [1, 0, 0])), u = qrot(inv, qrot(hq, [0, 1, 0])), f = qrot(inv, qrot(hq, [0, 0, -1]));
  const n = viewCull.n;
  const plane = (i, side, sign, tanHalf) => {
    const a = Math.min(Math.atan(tanHalf) + VIEW_MARGIN, 1.55), c = Math.cos(a), sn = Math.sin(a);
    for (let k = 0; k < 3; k++) n[i * 3 + k] = sign * c * side[k] + sn * f[k];
    n[(i + 4) * 3] = n[i * 3]; n[(i + 4) * 3 + 1] = -n[i * 3 + 1]; n[(i + 4) * 3 + 2] = n[i * 3 + 2];   // the floor's reflection
  };
  plane(0, r, -1, tr); plane(1, r, 1, tl); plane(2, u, -1, tu); plane(3, u, 1, td);
  viewCull.on = true;
}

const SIM_SPLIT = ROWS >> 1;
function xrFrame(ms, frame) {
  const session = frame.session;
  session.requestAnimationFrame(xrFrame);
  const dt = tick(ms);

  // thumbstick: left/right drift, up/down brightness
  for (const src of session.inputSources) {
    const gp = src.gamepad; if (!gp || gp.axes.length < 2) continue;
    const ax = gp.axes.length >= 4 ? gp.axes[2] : gp.axes[0], ay = gp.axes.length >= 4 ? gp.axes[3] : gp.axes[1];
    if (Math.abs(ax) > 0.5) { settings.drift = Math.min(2.5, Math.max(0, settings.drift + ax * dt * 0.5)); xr.dirty = true; }
    if (Math.abs(ay) > 0.5) { settings.bright = Math.min(1.6, Math.max(0.3, settings.bright - ay * dt * 0.4)); xr.dirty = true; }
  }

  // adapt: if the headset is missing frames, redraw the flowers less often
  const raw = dt / SPEED;
  if (raw > 0 && raw < 0.1) {
    xr.ema = xr.ema ? xr.ema * 0.97 + raw * 0.03 : raw; xr.best = Math.min(xr.best, raw);
    const nominal = session.frameRate ? 1 / session.frameRate : xr.best;
    if (xr.count > 0 && xr.count % 180 === 0 && xr.ema > nominal * 1.2 && xr.every < 4) { xr.every++; xr.calm = 0; }
    // once the heavy stretch has passed, go back to redrawing more often
    else if (xr.count % 180 === 0 && xr.ema < nominal * 1.04 && xr.every > 2 && ++xr.calm >= 6) { xr.every--; xr.calm = 0; }
  }
  xr.acc += dt;
  const pose = frame.getViewerPose(xr.space);
  const phase = xr.count++ % xr.every;
  // the flower drawing gets a frame to itself; the simulation shares the lighter glow frame
  if (xr.every === 1) { stepSim(xr.acc); xr.acc = 0; renderDome(); }
  else if (phase === 0) {
    if (simP.half) { simRun(SIM_SPLIT, ROWS); simEnd(); }   // only if the rhythm just changed
    renderDomeA(); simBegin(xr.acc); xr.acc = 0; simRun(0, SIM_SPLIT);
  } else if (phase === 1) { renderDomeB(); if (simP.half) { simRun(SIM_SPLIT, ROWS); simEnd(); } }
  if (!pose) return;
  if (xr.recentre) recentreFrom(pose);
  setViewCull(pose);
  const layer = session.renderState.baseLayer;
  gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
  gl.disable(gl.DEPTH_TEST);
  gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  for (const view of pose.views) {
    const v = layer.getViewport(view);
    gl.viewport(v.x, v.y, v.width, v.height);
    drawView(M.mul(view.projectionMatrix, view.transform.inverse.matrix), xr.centre, xr.quat);
  }
}

async function enterVR() {
  try {
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local', 'hand-tracking'] });
    await gl.makeXRCompatible();
    const layer = new XRWebGLLayer(session, gl, { antialias: true, depth: false, alpha: false, framebufferScaleFactor: 1.2 });
    session.updateRenderState({ baseLayer: layer });
    xr.space = await session.requestReferenceSpace('local');
    xr.space.addEventListener('reset', () => { xr.recentre = true; });
    xr.recentre = true; xr.session = session;
    session.addEventListener('selectstart', () => { xr.holdStart = performance.now(); });
    session.addEventListener('selectend', () => { if (performance.now() - xr.holdStart > 700) xr.recentre = true; });
    session.addEventListener('squeeze', () => { xr.recentre = true; });
    session.addEventListener('end', () => {
      xr.session = null; viewCull.on = false; if (xr.dirty) { save(); refreshUI.forEach((f) => f()); }
      requestAnimationFrame(desktopFrame);
    });
    session.requestAnimationFrame(xrFrame);
  } catch (err) {
    console.error(err); $('status').textContent = 'Could not start VR: ' + err.message;
  }
}

if (navigator.xr && navigator.xr.isSessionSupported) {
  navigator.xr.isSessionSupported('immersive-vr').then((ok) => {
    enterBtn.textContent = ok ? 'Enter VR' : 'VR not available here (preview only)';
    enterBtn.disabled = !ok;
    if (ok) enterBtn.addEventListener('click', enterVR);
  }).catch(() => { enterBtn.textContent = 'VR not available here (preview only)'; });
} else {
  enterBtn.textContent = isSecureContext ? 'VR not available here (preview only)' : 'VR needs a secure (https) address';
}

window.__dome = { sim, settings, Q, S, gl, tDome, msDirect, viewCull, renderDome, renderDomeA, renderDomeB, stepSim, xr };
requestAnimationFrame(desktopFrame);
