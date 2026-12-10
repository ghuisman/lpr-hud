/* LPR-HUD web-app: camera + objectdetectie + HUD + GPS + opnemen met overlay. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const video = $('v'), cv = $('c'), ctx = cv.getContext('2d');

// ------------------------------------------------------------------ instellingen
const DEF = { unit: 'MOBILE UNIT 2893', units: 'kmh', fov: 70, conf: 45, plate: true, face: true, mic: true };
let S = { ...DEF };
try { S = { ...DEF, ...JSON.parse(localStorage.getItem('lprhud') || '{}') }; } catch (e) {}
const saveS = () => { try { localStorage.setItem('lprhud', JSON.stringify(S)); } catch (e) {} };

const COL = { white: '#ebeef0', dim: '#969ba0', red: '#eb3c3c', amber: '#f5aa28', teal: '#5ad2c8', panel: 'rgba(12,14,16,0.66)' };
const CLS = { person: 'PERSON', bicycle: 'BICYCLE', car: 'CAR', motorcycle: 'MOTORCYCLE', bus: 'BUS', truck: 'TRUCK' };
const VEH = new Set(['car', 'motorcycle', 'bus', 'truck']);
const REAL_H = { person: 1.7, bicycle: 1.1, car: 1.5, motorcycle: 1.2, bus: 3.1, truck: 3.0 };

// ------------------------------------------------------------------ state
let model = null, running = false, W = 0, H = 0, focal = 1;
let dets = [];                         // laatste detecties [{id,cls,score,x,y,w,h}]
const tracks = new Map(); let nextId = 1;
const recent = []; const logged = new Set();
let targetId = null, t0 = performance.now(), frameNo = 0, detFps = 0;
let gps = { speed: null, acc: null, last: null, ok: false };
let rec = null, chunks = [], recStart = 0, micStream = null, lastBlob = null, lastName = '';

// ------------------------------------------------------------------ start
$('bGo').onclick = start;
async function start() {
  const msg = $('msg');
  $('bGo').disabled = true;
  try {
    msg.textContent = 'Camera openen…';
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
    W = cv.width = video.videoWidth; H = cv.height = video.videoHeight;
    focal = (W / 2) / Math.tan((S.fov * Math.PI / 180) / 2);

    msg.textContent = 'Detectiemodel laden (eerste keer ±5 MB)…';
    model = window.LPR_DETECTOR || await loadModel();

    startGps();
    keepAwake();
    $('start').classList.add('hide');
    $('bar').classList.remove('hide'); $('rec').classList.remove('hide');
    running = true; t0 = performance.now();
    requestAnimationFrame(draw);
    detectLoop();
  } catch (e) {
    msg.textContent = 'Fout: ' + (e && e.message ? e.message : e) +
      (location.protocol !== 'https:' && location.hostname !== 'localhost' ? ' — de camera werkt alleen via https.' : '');
    $('bGo').disabled = false;
  }
}

async function loadModel() {
  try { await tf.setBackend('webgl'); } catch (e) {}
  await tf.ready();
  const m = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
  return { detect: el => m.detect(el, 25, S.conf / 100) };
}

// ------------------------------------------------------------------ detectie + tracking
async function detectLoop() {
  let last = performance.now();
  while (running) {
    if (video.readyState >= 2) {
      let preds = [];
      try { preds = await model.detect(video); } catch (e) { console.warn(e); }
      const now = performance.now();
      detFps = 0.8 * detFps + 0.2 * (1000 / Math.max(1, now - last)); last = now;
      track(preds.filter(p => CLS[p.class] && p.score >= S.conf / 100), now / 1000);
    }
    await new Promise(r => setTimeout(r, 0));
  }
}

function iou(a, b) {
  const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h);
  const i = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  return i / (a.w * a.h + b.w * b.h - i || 1);
}

function track(preds, t) {
  const live = [...tracks.values()].filter(tr => t - tr.seen < 1.2);
  const used = new Set(), out = [];
  preds.sort((a, b) => b.score - a.score);
  for (const p of preds) {
    const [x, y, w, h] = p.bbox, box = { x, y, w, h };
    let best = null, bi = 0.25;
    for (const tr of live) {
      if (used.has(tr.id) || tr.cls !== p.class) continue;
      const v = iou(tr.box, box); if (v > bi) { bi = v; best = tr; }
    }
    if (!best) {
      best = { id: nextId++, cls: p.class, box, first: t, seen: t, dist: null, rel: 0, hist: [], color: 'UNKNOWN', thumb: null, score: p.score };
      tracks.set(best.id, best);
    }
    used.add(best.id);
    const b = best.box, k = 0.6;                    // box gladstrijken
    best.box = { x: b.x + (x - b.x) * k, y: b.y + (y - b.y) * k, w: b.w + (w - b.w) * k, h: b.h + (h - b.h) * k };
    best.seen = t; best.score = p.score;
    const d = focal * REAL_H[p.class] / Math.max(1, best.box.h);
    best.dist = best.dist == null ? d : best.dist * 0.8 + d * 0.2;
    best.hist.push([t, best.dist]); if (best.hist.length > 15) best.hist.shift();
    if (best.hist.length >= 6) {
      const [ta, da] = best.hist[0], [tb, db] = best.hist[best.hist.length - 1];
      if (tb > ta) best.rel = best.rel * 0.7 + 0.3 * ((da - db) / (tb - ta));
    }
    if (VEH.has(p.class) && !logged.has(best.id) && t - best.first > 0.5) {
      logged.add(best.id); recent.unshift(best.id); if (recent.length > 3) recent.pop();
    }
    out.push(best);
  }
  // doel kiezen: grootste voertuig, met wat plakkerigheid
  const veh = out.filter(tr => VEH.has(tr.cls));
  const area = tr => tr.box.w * tr.box.h;
  if (veh.length) {
    const best = veh.reduce((a, b) => area(a) > area(b) ? a : b);
    const cur = veh.find(tr => tr.id === targetId);
    if (!cur || area(best) > 1.6 * area(cur)) targetId = best.id;
  } else if (!tracks.has(targetId) || t - tracks.get(targetId).seen > 1.2) targetId = null;
  for (const [id, tr] of tracks) if (t - tr.seen > 30 && !recent.includes(id)) tracks.delete(id);
  dets = out;
}

// ------------------------------------------------------------------ GPS
function startGps() {
  if (!navigator.geolocation) return;
  navigator.geolocation.watchPosition(pos => {
    const c = pos.coords, now = pos.timestamp / 1000;
    let v = c.speed;
    if ((v == null || isNaN(v)) && gps.last) {
      const [la, lo, tt] = gps.last, dt = now - tt;
      if (dt > 0.5) v = hav(la, lo, c.latitude, c.longitude) / dt;
    }
    if (v != null && !isNaN(v)) gps.speed = gps.speed == null ? v : gps.speed * 0.5 + v * 0.5;
    gps.acc = c.accuracy; gps.ok = true;
    gps.last = [c.latitude, c.longitude, now];
  }, () => { gps.ok = false; }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
}
function hav(a, b, c, d) {
  const R = 6371000, r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

// ------------------------------------------------------------------ tekenhulpjes
let s = 1;
const F = (px, bold) => `${bold ? 700 : 400} ${Math.round(px * s)}px 'JetBrains Mono', ui-monospace, monospace`;
function text(t, x, y, px, col = COL.white, bold = false) {
  ctx.font = F(px, bold); ctx.fillStyle = '#000'; ctx.fillText(t, x + 1, y + 1);
  ctx.fillStyle = col; ctx.fillText(t, x, y);
}
function panel(x, y, w, h, border = COL.dim, a = COL.panel) {
  ctx.fillStyle = a; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = border; ctx.lineWidth = 1; ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
}
function brackets(x, y, w, h, col, lw) {
  const L = Math.max(8, Math.min(w, h) * 0.22);
  ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath();
  for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) {
    ctx.moveTo(cx + dx * L, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy + dy * L);
  }
  ctx.stroke();
}
const pix = document.createElement('canvas'), pctx = pix.getContext('2d');
function pixelate(x, y, w, h) {
  x = Math.max(0, x | 0); y = Math.max(0, y | 0); w = Math.min(W - x, w | 0); h = Math.min(H - y, h | 0);
  if (w < 4 || h < 4) return;
  pix.width = Math.max(1, w / 10 | 0); pix.height = Math.max(1, h / 10 | 0);
  pctx.drawImage(cv, x, y, w, h, 0, 0, pix.width, pix.height);
  ctx.save(); ctx.imageSmoothingEnabled = false; ctx.filter = 'blur(2px)';
  ctx.drawImage(pix, 0, 0, pix.width, pix.height, x, y, w, h); ctx.restore();
}
function colorName(c2) {
  const d = c2.getImageData(0, 0, c2.canvas.width, c2.canvas.height).data;
  const w = c2.canvas.width, h = c2.canvas.height, S2 = [], V = [], Hs = [];
  for (let yy = h / 5 | 0; yy < h * 3 / 5; yy += 2) for (let xx = w / 5 | 0; xx < w * 4 / 5; xx += 2) {
    const i = (yy * w + xx) * 4, r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), df = mx - mn;
    const sat = mx ? df / mx : 0; S2.push(sat); V.push(mx);
    if (sat > 0.25 && df) {
      let hu = mx === r ? ((g - b) / df) % 6 : mx === g ? (b - r) / df + 2 : (r - g) / df + 4;
      Hs.push((hu * 60 + 360) % 360);
    }
  }
  const med = a => a.length ? a.sort((p, q) => p - q)[a.length >> 1] : 0;
  const sm = med(S2), vm = med(V);
  if (sm < 0.18 || !Hs.length) return vm > .67 ? 'WHITE' : vm > .43 ? 'SILVER' : vm > .24 ? 'GRAY' : 'BLACK';
  const hu = med(Hs);
  return hu < 16 || hu >= 330 ? 'RED' : hu < 40 ? 'ORANGE' : hu < 68 ? 'YELLOW' : hu < 170 ? 'GREEN' : hu < 260 ? 'BLUE' : 'PURPLE';
}

// ------------------------------------------------------------------ frame tekenen
function draw() {
  if (!running) return;
  requestAnimationFrame(draw);
  if (video.readyState < 2) return;
  if (video.videoWidth !== W || video.videoHeight !== H) {     // telefoon gedraaid
    W = cv.width = video.videoWidth; H = cv.height = video.videoHeight;
    focal = (W / 2) / Math.tan((S.fov * Math.PI / 180) / 2);
  }
  const now = performance.now() / 1000, t = (performance.now() - t0) / 1000;
  frameNo++;
  s = Math.min(W, H) / 1080 * (W < H ? 1.35 : 1);
  const m = 28 * s, port = W < H;
  ctx.drawImage(video, 0, 0, W, H);

  const vis = dets.filter(tr => now - tr.seen < 0.6);

  // privacy eerst, zodat thumbnails ook geblurd zijn
  for (const tr of vis) {
    const { x, y, w, h } = tr.box;
    if (S.plate && (tr.cls === 'car' || tr.cls === 'bus' || tr.cls === 'truck')) pixelate(x + w * .28, y + h * .58, w * .44, h * .30);
    else if (S.plate && tr.cls === 'motorcycle') pixelate(x + w * .25, y + h * .55, w * .5, h * .3);
    else if (S.face && tr.cls === 'person') pixelate(x + w * .1, y, w * .8, Math.min(h * .2, w * 1.1));
  }
  // thumbnails + kleur (elke 10 frames)
  for (const tr of vis) {
    if (!VEH.has(tr.cls) || (tr.thumb && frameNo % 10)) continue;
    const { x, y, w, h } = tr.box; if (w < 8 || h < 8) continue;
    if (!tr.thumb) { tr.thumb = document.createElement('canvas'); tr.tctx = tr.thumb.getContext('2d', { willReadFrequently: true }); }
    tr.thumb.width = 200; tr.thumb.height = Math.max(1, Math.round(200 * h / w));
    tr.tctx.drawImage(cv, x, y, w, h, 0, 0, tr.thumb.width, tr.thumb.height);
    tr.color = colorName(tr.tctx);
  }

  ctx.textBaseline = 'alphabetic';
  // dradenkruis
  const cx = W / 2, cy = H * .47; ctx.strokeStyle = COL.white; ctx.lineWidth = Math.max(1, s * 1.5); ctx.beginPath();
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(cx + dx * 8 * s, cy + dy * 8 * s); ctx.lineTo(cx + dx * 22 * s, cy + dy * 22 * s); }
  ctx.stroke();

  // objecten
  for (const tr of vis) {
    const { x, y, w, h } = tr.box, isT = tr.id === targetId;
    const col = isT ? COL.red : VEH.has(tr.cls) ? COL.white : COL.amber;
    if (isT) { ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.strokeRect(x, y, w, h); }
    brackets(x, y, w, h, col, (isT ? 3 : 2) * s);
    const tag = `${isT ? 'TARGET' : VEH.has(tr.cls) ? 'VEH' : 'OBJ'} // ${String(tr.id).padStart(3, '0')}`;
    const sub = `${CLS[tr.cls]}  ${Math.round(tr.score * 100)}%  ${tr.dist ? Math.round(tr.dist) + 'M' : ''}`;
    ctx.font = F(17); const tw = Math.max(ctx.measureText(tag).width, ctx.measureText(sub).width);
    const ty = y > 50 * s ? y - 40 * s : y + h + 4 * s;
    panel(x, ty, tw + 12 * s, 38 * s, col, 'rgba(12,14,16,0.55)');
    text(tag, x + 6 * s, ty + 16 * s, 16, col);
    text(sub, x + 6 * s, ty + 33 * s, 15);
  }

  // header
  const d = new Date(), pad = n => String(n).padStart(2, '0');
  const ts = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}  ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(Math.floor(d.getMilliseconds() / 10))}`;
  const kf = S.units === 'kmh' ? 3.6 : 2.23694, ul = S.units === 'kmh' ? 'KM/H' : 'MPH';
  const own = gps.speed != null ? gps.speed * kf : null;
  const lines = [
    [`LPR // ${S.unit.toUpperCase()}`, COL.white, 22, true],
    [ts, COL.dim, 17],
    [`FRAME ${String(frameNo).padStart(6, '0')} // DET ${detFps.toFixed(1)} HZ // CAM 01`, COL.dim, 17],
    [own != null ? `UNIT SPEED  ${own.toFixed(1).padStart(5)} ${ul}` : `UNIT SPEED  -- ${ul}  // ${gps.ok ? 'GPS WAIT' : 'NO GPS'}`, COL.teal, 18],
  ];
  const hw = (port ? 560 : 500) * s;
  panel(m, m, hw, (26 + 26 * lines.length) * s);
  lines.forEach(([tt, c, px, b], i) => text(tt, m + 12 * s, m + (30 + 26 * i) * s, px, c, b));

  // rechtsboven (in portret onder de header)
  const vn = vis.filter(tr => VEH.has(tr.cls)).length, pn = vis.filter(tr => tr.cls === 'person').length;
  const rw = 320 * s, rx = port ? m : W - m - rw, ry = port ? m + (40 + 26 * lines.length) * s : m;
  panel(rx, ry, rw, 100 * s);
  if (Math.floor(t * 2) % 2 === 0) { ctx.fillStyle = COL.red; ctx.beginPath(); ctx.arc(rx + 22 * s, ry + 24 * s, 7 * s, 0, 7); ctx.fill(); }
  const recTxt = rec ? `REC ${fmtDur((performance.now() - recStart) / 1000)}` : 'REC // LIVE';
  text(recTxt, rx + 40 * s, ry + 31 * s, 21, COL.red, true);
  text(`VEH IN VIEW ${pad(vn)}   PED ${pad(pn)}`, rx + 12 * s, ry + 60 * s, 16);
  text(`LOGGED ${String(logged.size).padStart(3, '0')}   PLATES MASKED`, rx + 12 * s, ry + 84 * s, 16, COL.dim);
  if (gps.acc != null) text(`GPS ±${Math.round(gps.acc)}M`, rx + rw - 110 * s, ry + 31 * s, 15, COL.dim);

  // doelpaneel
  const tr = targetId != null ? tracks.get(targetId) : null;
  const ph = 240 * s, pw = port ? W - 2 * m : 660 * s, py = H - m - ph - (port ? 110 * s : 0);
  panel(m, py, pw, ph, tr ? COL.red : COL.dim, 'rgba(12,14,16,0.72)');
  text(tr ? 'ACTIVE TARGET' : 'NO TARGET // SCANNING', m + 12 * s, py + 26 * s, 19, tr ? COL.red : COL.dim, true);
  if (tr) {
    const tw = 230 * s;
    if (tr.thumb) {
      const th = Math.min(ph - 54 * s, tw * tr.thumb.height / tr.thumb.width);
      ctx.drawImage(tr.thumb, m + 12 * s, py + 40 * s, tw, th);
      ctx.strokeStyle = COL.red; ctx.strokeRect(m + 12 * s, py + 40 * s, tw, th);
    }
    const rel = tr.rel * kf, trend = rel > 1.5 ? 'CLOSING' : rel < -1.5 ? 'OPENING' : 'PACING';
    const rows = [['TRACK', String(tr.id).padStart(4, '0')], ['CLASS', CLS[tr.cls]], ['COLOR', tr.color], ['PLATE', '######  (MASKED)'],
      ['DIST', tr.dist ? tr.dist.toFixed(1) + ' M' : '--'], ['REL SPD', `${rel >= 0 ? '+' : ''}${rel.toFixed(1)} ${ul}  ${trend}`],
      ['EST SPD', own != null ? `${Math.max(0, own - rel).toFixed(1)} ${ul}` : 'N/A'], ['IN VIEW', (tr.seen - tr.first).toFixed(1) + ' S'],
      ['CONF', Math.round(tr.score * 100) + ' %']];
    const x0 = m + 262 * s;
    rows.forEach(([k, v], i) => { const yy = py + (54 + 20.5 * i) * s; text(k, x0, yy, 15, COL.dim); text(v, x0 + 110 * s, yy, 15, k === 'PLATE' ? COL.red : COL.white); });
  }

  // recent reads (alleen liggend)
  if (!port) {
    const rw2 = 580 * s, rx2 = W - m - rw2 - 100 * s;
    panel(rx2, py, rw2, ph, COL.dim, 'rgba(12,14,16,0.72)');
    text('RECENT READS', rx2 + 12 * s, py + 26 * s, 19, COL.white, true);
    const cw = (rw2 - 48 * s) / 3;
    recent.forEach((id, i) => {
      const r = tracks.get(id); if (!r || !r.thumb) return;
      const xx = rx2 + 12 * s + i * (cw + 12 * s), yy = py + 42 * s, ch = Math.min(ph - 104 * s, cw * r.thumb.height / r.thumb.width);
      ctx.drawImage(r.thumb, xx, yy, cw, ch); ctx.strokeStyle = COL.dim; ctx.strokeRect(xx, yy, cw, ch);
      const ft = new Date(Date.now() - (now - r.first) * 1000);
      text(`${String(r.id).padStart(4, '0')} // ${r.color}`, xx, yy + ch + 20 * s, 14);
      text(`${CLS[r.cls]}  ${pad(ft.getHours())}:${pad(ft.getMinutes())}:${pad(ft.getSeconds())}`, xx, yy + ch + 38 * s, 14, COL.dim);
    });
  }
  text(`SYS OK // DET COCO-SSD // PRIVACY MASK ${S.plate ? 'ON' : 'OFF'} // T+${t.toFixed(2).padStart(7, '0')}`, m, H - 8 * s, 13, COL.dim);
}
const fmtDur = x => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(Math.floor(x % 60)).padStart(2, '0')}`;

// ------------------------------------------------------------------ opnemen
function pickMime() {
  const c = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return c.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
}
$('rec').onclick = async () => {
  if (rec) { rec.stop(); return; }
  const stream = cv.captureStream(30);
  if (S.mic) {
    try {
      micStream = micStream || await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false } });
      micStream.getAudioTracks().forEach(tk => stream.addTrack(tk));
    } catch (e) { console.warn('geen microfoon', e); }
  }
  const mime = pickMime();
  try { rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 10_000_000 }); }
  catch (e) { rec = new MediaRecorder(stream); }
  chunks = [];
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  rec.onstop = () => {
    const type = rec.mimeType || mime || 'video/webm';
    const ext = type.includes('mp4') ? 'mp4' : 'webm';
    lastBlob = new Blob(chunks, { type });
    const d = new Date(), p = n => String(n).padStart(2, '0');
    lastName = `LPR ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
    const url = URL.createObjectURL(lastBlob);
    $('bSave').href = url; $('bSave').download = lastName;
    $('sInfo').textContent = `${lastName} — ${(lastBlob.size / 1048576).toFixed(1)} MB`;
    $('bShare').classList.toggle('hide', !(navigator.canShare && navigator.canShare({ files: [new File([lastBlob], lastName, { type })] })));
    $('sheet').classList.remove('hide');
    rec = null; $('rec').classList.remove('on');
  };
  rec.start(1000); recStart = performance.now(); $('rec').classList.add('on');
};
$('bShare').onclick = async () => {
  try { await navigator.share({ files: [new File([lastBlob], lastName, { type: lastBlob.type })], title: lastName }); } catch (e) {}
};
$('bDiscard').onclick = () => { $('sheet').classList.add('hide'); URL.revokeObjectURL($('bSave').href); };

// ------------------------------------------------------------------ overige knoppen
function keepAwake() {
  const lock = async () => { try { if (navigator.wakeLock) await navigator.wakeLock.request('screen'); } catch (e) {} };
  lock(); document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && lock());
}
$('bFs').onclick = async () => {
  try {
    if (!document.fullscreenElement) { await document.documentElement.requestFullscreen(); try { await screen.orientation.lock('landscape'); } catch (e) {} }
    else await document.exitFullscreen();
  } catch (e) {}
};
const fields = { sUnit: 'unit', sUnits: 'units', sFov: 'fov', sConf: 'conf', sPlate: 'plate', sFace: 'face', sMic: 'mic' };
$('bSet').onclick = () => {
  for (const [id, k] of Object.entries(fields)) { const el = $(id); if (el.type === 'checkbox') el.checked = S[k]; else el.value = S[k]; }
  $('settings').classList.remove('hide');
};
$('bClose').onclick = () => {
  for (const [id, k] of Object.entries(fields)) {
    const el = $(id);
    S[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Math.min(+el.max, Math.max(+el.min, +el.value || DEF[k])) : (el.value || DEF[k]);
  }
  focal = (W / 2) / Math.tan((S.fov * Math.PI / 180) / 2);
  saveS(); $('settings').classList.add('hide');
};

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
