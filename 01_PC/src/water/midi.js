// ─────────────────────────────────────────────────────────────
// 녹음 분석과 악기 합성
// analyze는 YIN으로 기본 주파수를 찾고, 음량 변화로 타격 시점을 검출한다.
// arrange는 검출한 음표나 타격을 악기 음역에 맞춘다.
// render는 악보를 단일 채널 Float32Array로 합성한다.
// toMidiFile과 readMidiFile은 형식 0 MIDI를 쓰고 읽는다.
// fitToLoop는 장르의 박자와 조성에 맞춰 악보를 정렬한다.
// renderLoop는 반복 경계에서 남은 잔향을 첫 구간에 합친다.
// 음정 분석은 단선율 기준이며 한 프레임에서 한 음만 추적한다.
// ─────────────────────────────────────────────────────────────

// ══════════════════ 1) 듣기 ══════════════════
const A_SR = 16000;       // 분석은 16kHz로 줄여서
const HOP = 0.01;         // 10ms마다
const F_MIN = 70, F_MAX = 1000;

/** 여러 채널 · 높은 샘플레이트 → 16kHz 한 채널 */
function downmix(chs, sr) {
  const k = Math.max(1, Math.round(sr / A_SR));
  const n = Math.floor(chs[0].length / k);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const c of chs) for (let j = 0; j < k; j++) s += c[i * k + j];
    out[i] = s / (k * chs.length);
  }
  return { x: out, sr: sr / k };
}

const median = (a) => { if (!a.length) return 0; const b = [...a].sort((p, q) => p - q); return b[b.length >> 1]; };
const pct = (a, q) => { if (!a.length) return 0; const b = [...a].sort((p, r) => p - r); return b[Math.min(b.length - 1, Math.floor(q * b.length))]; };
export const hzToMidi = (f) => 69 + 12 * Math.log2(f / 440);
export const midiToHz = (m) => 440 * 2 ** ((m - 69) / 12);

/** YIN: 한 틀의 기본 주파수. 못 찾으면 0 */
function yin(x, s0, N, tauMin, tauMax, d) {
  for (let tau = 1; tau <= tauMax; tau++) {
    let s = 0;
    for (let j = 0; j < N; j++) { const v = x[s0 + j] - x[s0 + j + tau]; s += v * v; }
    d[tau] = s;
  }
  let run = 0;
  d[0] = 1;
  for (let tau = 1; tau <= tauMax; tau++) { run += d[tau]; d[tau] = run > 0 ? (d[tau] * tau) / run : 1; }
  let tau = -1;
  for (let t = tauMin; t <= tauMax; t++) {
    if (d[t] < 0.15) { while (t + 1 <= tauMax && d[t + 1] < d[t]) t++; tau = t; break; }
  }
  if (tau < 0) {
    let best = tauMin;
    for (let t = tauMin; t <= tauMax; t++) if (d[t] < d[best]) best = t;
    if (d[best] > 0.3) return 0;
    tau = best;
  }
  if (tau > 1 && tau < tauMax) {
    const a = d[tau - 1], b = d[tau], c = d[tau + 1];
    const den = a - 2 * b + c;
    if (den > 0) tau += (a - c) / (2 * den);
  }
  return tau > 0 ? A_SR / tau : 0;
}

/**
 * 녹음을 듣고 음표 · 타격을 찾음
 * @param {Float32Array[]|Float32Array} channels  채널별 샘플 (-1~1)
 * @returns {{kind:'melody'|'beat'|'silent', notes:{t,dur,midi,vel}[], hits:{t,vel,cls}[], len:number, voiced:number}}
 */
export function analyze(channels, sampleRate) {
  const chs = Array.isArray(channels) ? channels : [channels];
  const { x, sr } = downmix(chs, sampleRate);
  const len = x.length / sr;
  const hop = Math.round(HOP * sr);
  const N = Math.round(0.024 * sr);
  const tauMin = Math.floor(sr / F_MAX), tauMax = Math.ceil(sr / F_MIN);
  const frames = Math.max(0, Math.floor((x.length - N - tauMax) / hop));
  const rms = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0;
    const s0 = f * hop;
    for (let j = 0; j < N; j++) s += x[s0 + j] * x[s0 + j];
    rms[f] = Math.sqrt(s / N);
  }
  const peak = rms.reduce((a, b) => Math.max(a, b), 0);
  if (peak < 0.004) return { kind: 'silent', notes: [], hits: [], len, voiced: 0 };
  const floor = pct([...rms], 0.1);
  // 잡음 바닥 = 가장 조용한 10%. 쉬지 않고 계속 흥얼거린 녹음이면 그 10%도 목소리라서, 바닥 기준이 가장 큰 소리의 30%를 넘지 않게
  const gate = Math.max(peak * 0.1, Math.min(floor * 2.5, peak * 0.3), 0.003);

  // 음 높이
  const d = new Float32Array(tauMax + 2);
  const pitch = new Float32Array(frames); // MIDI (0 = 없음)
  let active = 0, voiced = 0;
  for (let f = 0; f < frames; f++) {
    if (rms[f] < gate) continue;
    active++;
    const hz = yin(x, f * hop, N, tauMin, tauMax, d);
    if (hz >= F_MIN && hz <= F_MAX) { pitch[f] = hzToMidi(hz); voiced++; }
  }
  // 튀는 값 다듬기 (앞뒤 5틀 가운데 값)
  const sm = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    if (!pitch[f]) continue;
    const win = [];
    for (let j = Math.max(0, f - 2); j <= Math.min(frames - 1, f + 2); j++) if (pitch[j]) win.push(pitch[j]);
    sm[f] = median(win);
  }

  // 음표 나누기: 소리가 끊기거나 · 음이 반음 넘게 바뀌어 머물거나 · 같은 음에서 소리가 다시 세지면 새 음표
  const notes = [];
  let cur = null;
  const close = (endF) => {
    if (!cur) return;
    const dur = (endF - cur.f0) * HOP;
    if (dur >= 0.07) notes.push({ t: cur.f0 * HOP, dur, midi: Math.round(median(cur.p)), vel: Math.round(48 + 72 * Math.sqrt(Math.min(1, cur.peak / peak))) });
    cur = null;
  };
  let gap = 0, off = 0;
  for (let f = 0; f < frames; f++) {
    const p = sm[f];
    if (!p) { gap++; if (gap >= 3) close(f - gap + 1); continue; }
    gap = 0;
    if (!cur) { cur = { f0: f, p: [p], peak: rms[f] }; off = 0; continue; }
    const m = median(cur.p.slice(0, Math.max(1, cur.p.length - off)).slice(-8)); // 기준 음: 바뀌기 시작한 틀은 빼고 (반음 차이도 나뉘게)
    const lo = Math.min(...Array.from(rms.slice(Math.max(cur.f0, f - 6), f - 1)));
    const reattack = f - cur.f0 > 6 && rms[f] > lo * 2.2 && rms[f] > gate * 1.5;
    if (Math.abs(p - m) > 0.8) off++; else off = 0;
    if (off >= 4 || reattack) {
      const at = reattack ? f : f - off + 1;
      cur.p = cur.p.slice(0, Math.max(1, cur.p.length - (reattack ? 0 : off - 1)));
      close(at);
      cur = { f0: at, p: [p], peak: rms[f] };
      off = 0;
      continue;
    }
    cur.p.push(p);
    cur.peak = Math.max(cur.peak, rms[f]);
  }
  close(frames);

  const hits = findHits(x, sr, gate);
  const noteSec = notes.reduce((s, n) => s + n.dur, 0);
  const voicedRatio = active ? voiced / active : 0;
  const kind = voicedRatio >= 0.45 && notes.length && noteSec >= 0.2 ? 'melody' : hits.length ? 'beat' : notes.length ? 'melody' : 'silent';
  return { kind, notes, hits, len, voiced: voicedRatio };
}

/** 박: 5ms마다 소리 크기 → 바로 앞보다 갑자기 커지는 곳. 그 뒤 40ms의 낮은 소리 비율 · 지글거림으로 낮은/중간/높은 */
function findHits(x, sr, gate) {
  const hop = Math.round(0.005 * sr), win = Math.round(0.01 * sr);
  const n = Math.floor((x.length - win) / hop);
  const e = new Float32Array(Math.max(0, n));
  for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < win; j++) s += x[i * hop + j] ** 2; e[i] = Math.sqrt(s / win); }
  const peak = e.reduce((a, b) => Math.max(a, b), 0);
  const hits = [];
  let last = -1e9;
  for (let i = 0; i < n; i++) {
    let before = 0, cnt = 0;
    for (let j = Math.max(0, i - 8); j < i - 1; j++) { before += e[j]; cnt++; }
    before = cnt ? before / cnt : 0; // 녹음 맨 처음 소리도 박으로
    if (e[i] < gate || e[i] < before * 2.2 || i * hop - last < 0.08 * sr) continue;
    let top = e[i];
    for (let j = i; j < Math.min(n, i + 8); j++) top = Math.max(top, e[j]);
    // 종류
    const s0 = i * hop, L = Math.min(Math.round(0.04 * sr), x.length - s0);
    let zc = 0, tot = 0, low = 0, lp = 0;
    const a = 1 - Math.exp((-2 * Math.PI * 220) / sr);
    for (let j = 1; j < L; j++) {
      if ((x[s0 + j] >= 0) !== (x[s0 + j - 1] >= 0)) zc++;
      lp += a * (x[s0 + j] - lp);
      tot += x[s0 + j] ** 2;
      low += lp * lp;
    }
    const zcr = zc / L, lowR = tot ? low / tot : 0;
    const cls = lowR > 0.4 ? 'low' : zcr > 0.18 ? 'high' : 'mid';
    hits.push({ t: s0 / sr, vel: Math.round(40 + 87 * Math.sqrt(Math.min(1, top / peak))), cls });
    last = s0;
  }
  return hits;
}

// ══════════════════ 2) 악기 고르기 · 맞추기 ══════════════════
// 음색은 개별 악기 설정, 아이콘, 스템 분류 순으로 조회한다. reg는 기준 음높이(MIDI, 가운데 C=60).
//   gm = 일반 MIDI 악기 번호(0부터) · drum = 타악기(MIDI 10번 채널)
const BY_ICON = {
  // 타악기
  drumkit: { drum: 'kit' }, brush: { drum: 'brush' }, edrum: { drum: 'e808' }, house: { drum: 'e808' }, trap: { drum: 'e808' },
  janggu: { drum: 'janggu' }, buk: { drum: 'buk' }, kkwaenggwari: { drum: 'kkwaenggwari' }, timpani: { drum: 'timpani' },
  snare: { drum: 'snare' }, triangle: { drum: 'triangle' }, cymbal: { drum: 'ride' }, shaker: { drum: 'shaker' }, bongo: { drum: 'bongo' },
  // 뜯는 현 · 기타
  gayageum: { v: 'gayageum', reg: 67, gm: 107 }, geomungo: { v: 'geomungo', reg: 50, gm: 107 }, yanggeum: { v: 'yanggeum', reg: 72, gm: 15 },
  acoustic: { v: 'guitar', reg: 60, gm: 25 }, nylon: { v: 'nylon', reg: 60, gm: 24 }, electric: { v: 'eguitar', reg: 60, gm: 27 },
  amp: { v: 'dist', reg: 55, gm: 30 }, lead: { v: 'leadguitar', reg: 67, gm: 29 }, harp: { v: 'harp', reg: 67, gm: 46 },
  // 베이스
  contrabass: { v: 'upright', reg: 40, gm: 32 }, sub: { v: 'sub', reg: 36, gm: 38 }, acid: { v: 'acid', reg: 40, gm: 87 },
  // 건반 · 종
  grand: { v: 'piano', reg: 62, gm: 0 }, upright: { v: 'piano', reg: 60, gm: 0 }, digital: { v: 'rhodes', reg: 62, gm: 4 },
  organ: { v: 'organ', reg: 60, gm: 16 }, accordion: { v: 'accordion', reg: 64, gm: 21 }, vibes: { v: 'vibes', reg: 69, gm: 11 },
  bell: { v: 'bell', reg: 79, gm: 14 }, musicbox: { v: 'musicbox', reg: 81, gm: 10 },
  // 켜는 현
  violin: { v: 'violin', reg: 72, gm: 40 }, cello: { v: 'cello', reg: 50, gm: 42 }, ensemble: { v: 'strings', reg: 64, gm: 48 },
  haegeum: { v: 'haegeum', reg: 72, gm: 110 }, ajaeng: { v: 'ajaeng', reg: 50, gm: 110 }, vinyl: { v: 'strings', reg: 64, gm: 48 },
  // 관악기
  flute: { v: 'flute', reg: 74, gm: 73 }, daegeum: { v: 'daegeum', reg: 72, gm: 77 }, danso: { v: 'danso', reg: 79, gm: 75 },
  piri: { v: 'piri', reg: 69, gm: 68 }, clarinet: { v: 'clarinet', reg: 64, gm: 71 }, sax: { v: 'sax', reg: 62, gm: 65 },
  whistle: { v: 'whistle', reg: 81, gm: 78 }, trumpet: { v: 'trumpet', reg: 67, gm: 56 }, horn: { v: 'horn', reg: 55, gm: 60 },
  // 신스
  pad: { v: 'pad', reg: 62, gm: 89 }, stab: { v: 'stab', reg: 62, gm: 81 }, arp: { v: 'arp', reg: 69, gm: 81 }, pluck: { v: 'pluck', reg: 67, gm: 84 },
  voice: { v: 'chop', reg: 69, gm: 54 },
  // 효과 (선율로 바꿀 수 없는 소리는 비슷한 것으로)
  turntable: { v: 'scratch', reg: 60, gm: 119 }, rain: { v: 'drops', reg: 76, gm: 12 }, lofi: { v: 'tape', reg: 62, gm: 4 },
};
const BY_STEM = {
  drumsUrl: { drum: 'kit' }, percussionUrl: { drum: 'bongo' }, bassUrl: { v: 'ebass', reg: 40, gm: 33 }, guitarUrl: { v: 'guitar', reg: 60, gm: 25 },
  keyboardUrl: { v: 'piano', reg: 62, gm: 0 }, stringsUrl: { v: 'strings', reg: 64, gm: 48 }, synthUrl: { v: 'lead', reg: 69, gm: 80 },
  brassUrl: { v: 'trumpet', reg: 67, gm: 56 }, woodwindsUrl: { v: 'flute', reg: 74, gm: 73 }, fxUrl: { v: 'drops', reg: 76, gm: 12 },
  backingVocalsUrl: { v: 'chop', reg: 69, gm: 54 },
};
// 같은 그림이라도 장르 · 잔에 따라 다른 것
const BY_ID = {
  'electronic:4:lead': { v: 'lead', reg: 72, gm: 80 }, 'citypop:4:synth': { v: 'lead', reg: 72, gm: 80 }, 'trot:4:synth': { v: 'lead', reg: 72, gm: 80 },
  'rock:4:solo': { v: 'leadguitar', reg: 67, gm: 29 }, 'electronic:2:pluck': { v: 'pluckbass', reg: 40, gm: 38 },
  'electronic:4:whistle': { v: 'whistle', reg: 81, gm: 80 }, 'kpop:4:whistle': { v: 'whistle', reg: 81, gm: 80 },
  'kpop:3:supersaw': { v: 'supersaw', reg: 62, gm: 81 }, 'citypop:3:pad': { v: 'pad', reg: 62, gm: 89 },
  'ballad:3:electric': { v: 'eguitar', reg: 60, gm: 27 }, 'citypop:3:cutting': { v: 'cutting', reg: 64, gm: 28 },
  'lofi:3:vinyl': { v: 'tape', reg: 62, gm: 4 }, 'hiphop:3:soul': { v: 'strings', reg: 64, gm: 48 },
};
const BASS_FAM = new Set(['electric', 'acid', 'sub']); // 베이스 잔에서 이 그림이면 베이스로

/** 그 잔에서 고른 악기 → 목소리 {name, drum?, v?, reg, gm} */
export function voiceFor(genreId, cupId, variant) {
  const key = `${genreId}:${cupId}:${variant?.id}`;
  const stem = variant?.sunoStem?.[0];
  let spec = BY_ID[key];
  if (!spec && stem === 'bassUrl' && BASS_FAM.has(variant?.icon)) spec = variant.icon === 'electric' ? { v: 'ebass', reg: 40, gm: 33 } : BY_ICON[variant.icon];
  spec ??= BY_ICON[variant?.icon] ?? BY_STEM[stem] ?? { v: 'piano', reg: 62, gm: 0 };
  return { name: variant?.name ?? '', ...spec };
}

/**
 * 분석 결과를 악보 {notes:[{t,dur,midi,vel,cls?}], drum, len}로 변환
 *   선율 악기: 흥얼거림은 옥타브만 옮겨서 그대로 · 박자는 낮은=으뜸음, 중간=5도, 높은=옥타브
 *   타악기: 박자는 그대로 · 흥얼거림은 음표마다 한 번 (가운데보다 낮으면 낮은 북, 높으면 높은 쪽)
 */
export function arrange(an, voice) {
  const len = an.len;
  if (voice.drum) {
    let hits = an.hits;
    if (an.kind === 'melody') {
      const mid = median(an.notes.map((n) => n.midi));
      hits = an.notes.map((n) => ({ t: n.t, vel: n.vel, cls: n.midi < mid - 1 ? 'low' : n.midi > mid + 1 ? 'high' : 'mid' }));
    }
    return { drum: voice.drum, len, notes: hits.map((h) => ({ t: h.t, dur: 0.1, midi: drumKey(voice.drum, h.cls), vel: h.vel, cls: h.cls })) };
  }
  if (an.kind === 'melody') {
    const mid = median(an.notes.map((n) => n.midi));
    const shift = 12 * Math.round((voice.reg - mid) / 12);
    return { len, notes: an.notes.map((n) => ({ ...n, midi: Math.max(24, Math.min(108, n.midi + shift)) })) };
  }
  const root = voice.reg - (voice.reg % 12); // 그 음역의 C
  const step = { low: 0, mid: 7, high: 12 };
  return {
    len,
    notes: an.hits.map((h, i) => {
      const next = an.hits[i + 1]?.t ?? h.t + 0.5;
      return { t: h.t, dur: Math.max(0.08, Math.min(0.45, next - h.t - 0.02)), midi: root + step[h.cls], vel: h.vel };
    }),
  };
}

// 일반 MIDI 타악기 번호 (낮은 · 중간 · 높은)
const DRUM_KEYS = {
  kit: [36, 38, 42], brush: [36, 38, 44], e808: [35, 39, 42], janggu: [41, 37, 37], buk: [36, 41, 37], kkwaenggwari: [56, 80, 81],
  timpani: [41, 43, 45], snare: [37, 38, 40], triangle: [81, 81, 80], ride: [51, 53, 51], shaker: [70, 70, 70], bongo: [61, 60, 60],
};
const drumKey = (drum, cls) => (DRUM_KEYS[drum] ?? DRUM_KEYS.kit)[{ low: 0, mid: 1, high: 2 }[cls] ?? 1];

// ══════════════════ 3) 연주 ══════════════════
const TAU = Math.PI * 2;
// 덧셈 합성 악기: wave(배음 모양) · n(배음 수) · bright(밝기: 높은 배음이 줄어드는 정도, 처음→나중, 시간) · ring(뜯는 악기: 울림 시간)
//   a/r(올라가기 · 끝 시간) · vib(떨림 빠르기 · 깊이(반음) · 시작) · slide(처음 반음 아래에서 미끄러져 올라옴) · noise(숨 · 활 · 퉁기는 소리)
//   layers(살짝 다른 높이로 겹치기, 센트) · drive(찌그러뜨리기) · trem(크기 떨림) · oct(옥타브 옮김) · gain
const SYN = {
  gayageum: { wave: 'pluck', n: 10, bright: [3.2, 1.4, 0.5], ring: 1.6, a: 0.004, r: 0.12, vib: [4.2, 0.55, 0.28], noise: { amp: 0.25, lp: 4000, dec: 40 }, gain: 0.9 },
  geomungo: { wave: 'pluck', n: 12, bright: [2.2, 1, 0.4], ring: 1.8, a: 0.003, r: 0.12, vib: [3.5, 0.4, 0.35], noise: { amp: 0.6, lp: 1500, dec: 30 }, gain: 1 },
  yanggeum: { wave: 'pluck', n: 9, bright: [4, 2, 0.6], ring: 1.4, a: 0.002, r: 0.1, layers: [-7, 7], noise: { amp: 0.2, lp: 7000, dec: 70 }, gain: 0.7 },
  guitar: { wave: 'pluck', n: 12, bright: [3.5, 1.5, 0.5], ring: 1.5, a: 0.003, r: 0.1, noise: { amp: 0.15, lp: 5000, dec: 60 }, gain: 0.9 },
  nylon: { wave: 'pluck', n: 9, bright: [2.4, 1.2, 0.5], ring: 1.4, a: 0.004, r: 0.12, gain: 0.95 },
  eguitar: { wave: 'pluck', n: 12, bright: [3, 2, 0.8], ring: 1.8, a: 0.003, r: 0.1, gain: 0.9 },
  cutting: { wave: 'pluck', n: 12, bright: [4, 2.5, 0.3], ring: 0.25, a: 0.002, r: 0.04, noise: { amp: 0.3, lp: 3500, dec: 80 }, gain: 0.9 },
  dist: { wave: 'saw', n: 14, bright: [5, 4, 1], a: 0.004, r: 0.08, drive: 6, layers: [-6, 6], gain: 0.35 },
  leadguitar: { wave: 'saw', n: 14, bright: [5, 4, 1], a: 0.006, r: 0.12, drive: 5, vib: [5.5, 0.3, 0.25], slide: [-1, 0.06], gain: 0.4 },
  harp: { wave: 'pluck', n: 7, bright: [2.2, 1.2, 0.6], ring: 2.2, a: 0.004, r: 0.2, gain: 0.95 },
  ebass: { wave: 'pluck', n: 8, bright: [2.2, 1.2, 0.5], ring: 1.2, a: 0.004, r: 0.08, gain: 1.1 },
  upright: { wave: 'pluck', n: 6, bright: [1.8, 1, 0.4], ring: 0.9, a: 0.006, r: 0.1, noise: { amp: 0.3, lp: 800, dec: 40 }, gain: 1.2 },
  pluckbass: { wave: 'saw', n: 10, bright: [5, 1, 0.12], a: 0.002, r: 0.06, gain: 0.6 },
  sub: { wave: 'sine', n: 2, bright: [1, 1, 1], a: 0.005, r: 0.1, slide: [2, 0.04], gain: 1.3 },
  acid: { wave: 'saw', n: 16, bright: [7, 1.2, 0.18], a: 0.003, r: 0.06, drive: 2, gain: 0.45 },
  piano: { wave: 'piano', n: 10, bright: [3.5, 1.6, 0.7], ring: 2.2, a: 0.002, r: 0.18, noise: { amp: 0.06, lp: 3000, dec: 90 }, gain: 0.9 },
  rhodes: { wave: 'rhodes', n: 6, bright: [2.5, 1, 0.5], ring: 2, a: 0.003, r: 0.2, trem: [4.5, 0.12], gain: 1 },
  tape: { wave: 'rhodes', n: 5, bright: [1.6, 0.9, 0.5], ring: 1.8, a: 0.006, r: 0.2, vib: [0.8, 0.18, 0], noise: { amp: 0.08, lp: 2500, dec: 0 }, gain: 1 },
  organ: { wave: 'organ', n: 8, bright: [4, 4, 1], a: 0.01, r: 0.06, trem: [6.2, 0.15], gain: 0.5 },
  accordion: { wave: 'square', n: 10, bright: [3, 3, 1], a: 0.04, r: 0.08, layers: [-9, 9], trem: [5, 0.1], gain: 0.3 },
  vibes: { wave: 'bell', n: 3, ring: 2.5, a: 0.002, r: 0.3, trem: [5.5, 0.35], gain: 0.9 },
  bell: { wave: 'fmbell', n: 4, ring: 2.4, a: 0.001, r: 0.3, gain: 0.7 },
  musicbox: { wave: 'bell', n: 3, ring: 1.2, a: 0.001, r: 0.2, gain: 0.75 },
  drops: { wave: 'sine', n: 1, bright: [1, 1, 1], ring: 0.18, a: 0.001, r: 0.05, slide: [5, 0.03], gain: 0.9 },
  violin: { wave: 'saw', n: 14, bright: [3, 4, 0.3], a: 0.07, r: 0.15, vib: [5.6, 0.25, 0.18], noise: { amp: 0.05, lp: 3000, dec: 0 }, gain: 0.45 },
  cello: { wave: 'saw', n: 14, bright: [2.5, 3.5, 0.3], a: 0.09, r: 0.2, vib: [5, 0.22, 0.2], noise: { amp: 0.05, lp: 1500, dec: 0 }, gain: 0.55 },
  strings: { wave: 'saw', n: 10, bright: [2.5, 3, 0.4], a: 0.18, r: 0.35, vib: [5, 0.12, 0.25], layers: [-10, 0, 10], gain: 0.3 },
  haegeum: { wave: 'saw', n: 14, bright: [4.5, 5, 0.3], a: 0.05, r: 0.12, vib: [5.2, 0.45, 0.15], slide: [-1.5, 0.12], noise: { amp: 0.08, lp: 3500, dec: 0 }, nasal: 1, gain: 0.4 },
  ajaeng: { wave: 'saw', n: 16, bright: [3, 3.5, 0.3], a: 0.06, r: 0.2, vib: [4, 0.35, 0.2], slide: [-1, 0.15], noise: { amp: 0.25, lp: 2000, dec: 0 }, drive: 1.5, gain: 0.45 },
  flute: { wave: 'flute', n: 4, bright: [1.4, 1.2, 0.3], a: 0.05, r: 0.1, vib: [5, 0.15, 0.2], noise: { amp: 0.12, lp: 5000, dec: 0 }, gain: 0.8 },
  daegeum: { wave: 'flute', n: 5, bright: [1.8, 1.5, 0.3], a: 0.07, r: 0.15, vib: [4.5, 0.35, 0.25], slide: [-0.8, 0.1], noise: { amp: 0.22, lp: 4000, dec: 0 }, buzz: 0.25, gain: 0.8 },
  danso: { wave: 'flute', n: 3, bright: [1.2, 1.1, 0.3], a: 0.05, r: 0.1, vib: [5, 0.2, 0.2], noise: { amp: 0.18, lp: 6000, dec: 0 }, gain: 0.8 },
  piri: { wave: 'square', n: 12, bright: [4, 4, 1], a: 0.03, r: 0.08, vib: [5.5, 0.4, 0.15], slide: [-1, 0.08], nasal: 1.5, gain: 0.35 },
  clarinet: { wave: 'square', n: 9, bright: [2.2, 2.6, 0.3], a: 0.04, r: 0.08, vib: [5, 0.08, 0.3], gain: 0.4 },
  sax: { wave: 'saw', n: 12, bright: [2.5, 3.5, 0.2], a: 0.04, r: 0.1, vib: [5, 0.2, 0.25], slide: [-0.7, 0.06], noise: { amp: 0.1, lp: 3000, dec: 0 }, nasal: 0.7, gain: 0.45 },
  whistle: { wave: 'sine', n: 1, bright: [1, 1, 1], a: 0.03, r: 0.08, vib: [5.5, 0.25, 0.1], slide: [-1, 0.05], noise: { amp: 0.05, lp: 7000, dec: 0 }, gain: 0.75 },
  trumpet: { wave: 'saw', n: 14, bright: [1.5, 4, 0.08], a: 0.03, r: 0.08, vib: [5.5, 0.12, 0.3], slide: [-0.5, 0.04], gain: 0.45 },
  horn: { wave: 'saw', n: 10, bright: [1.2, 2.4, 0.15], a: 0.06, r: 0.15, vib: [4.5, 0.08, 0.3], gain: 0.55 },
  lead: { wave: 'saw', n: 16, bright: [5, 4, 0.3], a: 0.005, r: 0.08, layers: [-8, 8], vib: [5.5, 0.15, 0.25], gain: 0.3 },
  supersaw: { wave: 'saw', n: 12, bright: [4, 3, 0.3], a: 0.01, r: 0.15, layers: [-18, -7, 0, 7, 18], gain: 0.2 },
  pad: { wave: 'saw', n: 10, bright: [1.5, 3, 0.8], a: 0.35, r: 0.6, layers: [-12, 0, 12], gain: 0.25 },
  stab: { wave: 'saw', n: 12, bright: [5, 1.5, 0.08], a: 0.003, r: 0.05, layers: [-8, 8], chord: [0, 4, 7], len: 0.22, gain: 0.18 },
  arp: { wave: 'square', n: 10, bright: [5, 1.5, 0.1], a: 0.003, r: 0.05, len: 0.16, arp: [0, 7, 12, 7], gain: 0.3 },
  pluck: { wave: 'saw', n: 12, bright: [6, 1, 0.1], a: 0.002, r: 0.05, len: 0.3, layers: [-6, 6], gain: 0.3 },
  chop: { wave: 'voice', n: 18, bright: [3, 3, 1], a: 0.01, r: 0.04, len: 0.18, vib: [5, 0.1, 0.1], gain: 0.4 },
  scratch: { wave: 'saw', n: 8, bright: [3, 3, 1], a: 0.002, r: 0.02, len: 0.14, scratch: 1, noise: { amp: 0.5, lp: 2500, dec: 0 }, gain: 0.5 },
};

/** 배음 크기 (k = 1, 2, …) */
function harmonic(wave, k) {
  switch (wave) {
    case 'sine': return k === 1 ? 1 : 0;
    case 'square': case 'clar': return k % 2 ? 1 / k : 0.04 / k;
    case 'flute': return [1, 0.35, 0.12, 0.06, 0.03][k - 1] ?? 0;
    case 'organ': return { 1: 1, 2: 0.8, 3: 0.5, 4: 0.6, 6: 0.3, 8: 0.35 }[k] ?? 0;
    case 'rhodes': return [1, 0.5, 0.12, 0.25, 0.05, 0.05][k - 1] ?? 0;
    case 'piano': return 1 / k ** 1.1;
    case 'pluck': return 1 / k ** 0.9;
    case 'voice': { const f = [1, 0.6, 0.9, 0.7, 0.35, 0.2, 0.25, 0.3, 0.15][k - 1]; return f ?? 0.08 / k; } // '아' 소리 비슷하게
    default: return 1 / k; // saw
  }
}
// 종: 맞지 않는 배음
const BELL = { bell: [[1, 1, 1.2], [2.76, 0.45, 2.6], [5.4, 0.25, 5]], fmbell: [[1, 1, 1], [2.4, 0.6, 2.2], [3.9, 0.35, 3.5], [5.95, 0.2, 6]] };

/** 덧셈 합성으로 한 음 */
function synthNote(out, sr, n, s, until = Infinity) {
  const notes = s.chord ? s.chord.map((c) => n.midi + c) : [n.midi];
  const dur = s.len ? Math.min(n.dur, s.len) : n.dur;
  const plucked = !!s.ring || ['bell', 'fmbell'].includes(s.wave);
  const ringT = s.ring ?? 2;
  // 음이 겹치지 않게 다음 음의 시작점에서 감쇠한다. 종과 하프는 잔향을 더 길게 둔다.
  const damp = until - n.t + (['bell', 'fmbell'].includes(s.wave) || s === SYN.harp ? 0.25 : 0.06);
  const total = Math.min(damp + s.r, plucked ? Math.min(ringT * 1.5, Math.max(dur, 0.15) + ringT * 0.8) : dur + s.r);
  const i0 = Math.round(n.t * sr);
  const L = Math.min(out.length - i0, Math.round(total * sr));
  if (L <= 0) return;
  const amp = (n.vel / 127) ** 1.3 * s.gain / Math.sqrt(notes.length);
  const layers = s.layers ?? [0];
  const nyq = sr * 0.45;
  const buf = new Float32Array(L);
  const BLK = 64;
  for (const [ci, m] of notes.entries()) {
    const f0 = midiToHz(m);
    for (const cents of layers) {
      const detune = 2 ** (cents / 1200);
      let ph = Math.random() * TAU * (layers.length > 1 ? 1 : 0);
      const parts = BELL[s.wave]
        ? BELL[s.wave].map(([r, a, dec]) => ({ r, a, dec }))
        : Array.from({ length: s.n }, (_, i) => ({ r: i + 1, a: harmonic(s.wave, i + 1), dec: 0 })).filter((p) => p.a > 0);
      const w = new Float32Array(parts.length);
      for (let b = 0; b < L; b += BLK) {
        const t = b / sr;
        // 높이: 미끄러지기 + 떨림 (+ 아르페지오 · 스크래치)
        let semi = 0;
        if (s.slide) semi += s.slide[0] * Math.exp(-t / s.slide[1]);
        if (s.vib && t > s.vib[2]) semi += s.vib[1] * Math.min(1, (t - s.vib[2]) / 0.25) * Math.sin(TAU * s.vib[0] * t);
        if (s.arp) semi += s.arp[Math.floor(t / 0.09) % s.arp.length];
        if (s.scratch) semi += 7 * Math.sin(TAU * 7 * t);
        const f = f0 * detune * 2 ** (semi / 12);
        // 밝기
        const B = s.bright ? s.bright[1] + (s.bright[0] - s.bright[1]) * Math.exp(-t / s.bright[2]) : 99;
        for (let k = 0; k < parts.length; k++) {
          const p = parts[k];
          if (f * p.r > nyq) { w[k] = 0; continue; }
          let a = p.a * Math.exp(-(p.r - 1) / B);
          if (plucked) a *= Math.exp(-t * ((p.dec || 1) / ringT) * (1 + 0.35 * (p.r - 1)));
          if (s.nasal) a *= 1 + s.nasal * Math.exp(-((((f * p.r) - 1400) / 700) ** 2)); // 코맹맹이(해금 · 피리 · 색소폰)
          w[k] = a;
        }
        const inc = (TAU * f) / sr;
        const end = Math.min(L, b + BLK);
        for (let i = b; i < end; i++) {
          ph += inc;
          let v = 0;
          for (let k = 0; k < parts.length; k++) if (w[k]) v += w[k] * Math.sin(ph * parts[k].r);
          if (s.buzz) v += s.buzz * Math.sin(ph * 2) * Math.sin(ph * 7) * 0.3; // 대금 청 울림
          buf[i] += v / layers.length;
        }
      }
    }
    if (ci > 3) break;
  }
  // 숨 · 활 · 퉁김 소리
  if (s.noise) {
    let lp = 0;
    const a = 1 - Math.exp((-TAU * s.noise.lp) / sr);
    for (let i = 0; i < L; i++) {
      lp += a * (Math.random() * 2 - 1 - lp);
      const t = i / sr;
      const e = s.noise.dec ? Math.exp(-t * s.noise.dec) : 1;
      buf[i] += lp * s.noise.amp * e;
    }
  }
  // 크기 모양 + 찌그러뜨리기 + 크기 떨림
  const aS = Math.max(1, Math.round(s.a * sr)), rS = Math.max(1, Math.round(s.r * sr));
  const stop = plucked ? L - rS : Math.min(L - rS, Math.round(dur * sr));
  for (let i = 0; i < L; i++) {
    let e = i < aS ? i / aS : 1;
    if (i > stop) e *= Math.max(0, 1 - (i - stop) / rS);
    if (s.trem) e *= 1 - s.trem[1] * (0.5 + 0.5 * Math.sin((TAU * s.trem[0] * i) / sr));
    let v = buf[i] * e;
    if (s.drive) v = Math.tanh(v * s.drive) / Math.tanh(s.drive) * 0.9;
    out[i0 + i] += v * amp;
  }
}

/** 타악기 한 번 */
function drumHit(out, sr, n, kit) {
  const i0 = Math.round(n.t * sr);
  const amp = (n.vel / 127) ** 1.2;
  const cls = n.cls ?? 'mid';
  const add = (L, fn) => { const m = Math.min(out.length - i0, Math.round(L * sr)); for (let i = 0; i < m; i++) out[i0 + i] += fn(i / sr) * amp; };
  const noise = () => Math.random() * 2 - 1;
  const tone = (f0, f1, k, dec, L, a = 1) => { let ph = 0; add(L, (t) => { ph += (TAU * (f1 + (f0 - f1) * Math.exp(-t * k))) / sr; return Math.sin(ph) * Math.exp(-t * dec) * a; }); };
  const hiss = (dec, L, a, hp = 0.7) => { let prev = 0; add(L, (t) => { const x = noise(); const y = x - hp * prev; prev = x; return y * Math.exp(-t * dec) * a; }); };
  const band = (fc, q, dec, L, a) => { let y1 = 0, y2 = 0; const w = (TAU * fc) / sr, al = Math.sin(w) / (2 * q), c = Math.cos(w); add(L, (t) => { const x = noise(); const y = (al * x + 2 * c * y1 - (1 - al) * y2) / (1 + al); y2 = y1; y1 = y; return y * Math.exp(-t * dec) * a * 3; }); };
  const metal = (fs, dec, L, a) => { const ph = fs.map(() => 0); add(L, (t) => { let v = 0; fs.forEach((f, j) => { ph[j] += (TAU * f) / sr; v += Math.sign(Math.sin(ph[j])) * 0.25; }); return v * Math.exp(-t * dec) * a * 0.5; }); };
  switch (kit) {
    case 'janggu': // 궁(낮은 북편) · 덕(채편, 날카로운 딱)
      if (cls === 'low') { tone(160, 95, 30, 9, 0.5, 1); band(300, 1, 30, 0.1, 0.2); }
      else { tone(520, 330, 60, 28, 0.18, 0.6); band(2200, 2, 60, 0.08, 0.5); }
      break;
    case 'buk':
      if (cls === 'low') { tone(120, 70, 18, 6, 0.8, 1.1); band(200, 1, 25, 0.12, 0.25); }
      else { band(1800, 3, 120, 0.05, 0.8); tone(420, 380, 30, 40, 0.06, 0.4); }
      break;
    case 'kkwaenggwari': metal(cls === 'low' ? [740, 1110, 1640] : [960, 1420, 2130, 3010], cls === 'low' ? 18 : 6, 0.9, 0.9); break;
    case 'timpani': tone(cls === 'high' ? 140 : cls === 'mid' ? 110 : 90, cls === 'high' ? 136 : 105, 8, 2.5, 1.6, 1); band(150, 1, 20, 0.15, 0.2); break;
    case 'snare': band(1800, 0.8, 22, 0.25, 0.9); tone(220, 180, 30, 25, 0.12, cls === 'low' ? 0.8 : 0.4); break;
    case 'triangle': metal([2700, 4100, 5600], 3.2, 1.4, 0.5); break;
    case 'ride': metal([520, 2400, 3500, 5100], cls === 'low' ? 5 : 3, 1.2, 0.35); hiss(6, 0.6, 0.15); break;
    case 'shaker': hiss(cls === 'high' ? 35 : 22, 0.15, 0.6, 0.95); break;
    case 'bongo': tone(cls === 'low' ? 230 : 380, cls === 'low' ? 210 : 350, 40, 18, 0.3, 0.9); break;
    case 'brush':
      if (cls === 'low') tone(90, 55, 30, 12, 0.35, 0.8);
      else hiss(cls === 'high' ? 20 : 9, 0.4, cls === 'high' ? 0.3 : 0.45, 0.4);
      break;
    case 'e808':
      if (cls === 'low') { tone(160, 48, 25, 3.5, 1.2, 1.2); }
      else if (cls === 'mid') { for (let k = 0; k < 3; k++) { const j0 = i0 + Math.round(k * 0.011 * sr); for (let i = 0; i < 0.12 * sr && j0 + i < out.length; i++) { const t = i / sr; out[j0 + i] += noise() * Math.exp(-t * (k === 2 ? 25 : 120)) * amp * 0.5; } } }
      else hiss(60, 0.08, 0.45, 0.95);
      break;
    default: // kit
      if (cls === 'low') tone(150, 52, 30, 9, 0.5, 1.1);
      else if (cls === 'mid') { band(1500, 0.7, 20, 0.25, 0.8); tone(200, 170, 25, 22, 0.15, 0.5); }
      else hiss(45, 0.12, 0.45, 0.95);
  }
}

/**
 * 악보를 그 악기로 연주 → 샘플 (sr, 한 채널, 최대 크기 0.9로 맞춤)
 * @param {{notes, drum?, len}} score  arrange()가 만든 것
 * @param voice  voiceFor()가 만든 것
 */
export function render(score, voice, sr = 32000) {
  const lastEnd = score.notes.reduce((m, n) => Math.max(m, n.t + n.dur), 0);
  const tail = voice.drum ? 1.4 : (SYN[voice.v]?.ring ?? 0.6) + 0.3;
  const out = new Float32Array(Math.ceil((Math.max(score.len ?? 0, lastEnd) + tail) * sr));
  score.notes.forEach((n, i) => {
    if (voice.drum) drumHit(out, sr, n, voice.drum);
    else synthNote(out, sr, n, SYN[voice.v] ?? SYN.piano, score.notes[i + 1]?.t ?? (score.loop ? score.len + score.notes[0].t : Infinity)); // 반복이면 마지막 음은 다음 바퀴 첫 음에서 멈춤
  });
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0) { const g = 0.9 / peak; for (let i = 0; i < out.length; i++) out[i] *= g; }
  return out;
}

// ══════════════════ 4) MIDI 파일 ══════════════════
/** 단일 트랙 MIDI 파일(형식 0). bpm은 트랙의 템포 메타 이벤트에 기록한다. */
export function toMidiFile(score, voice, { bpm = 120, name = '' } = {}) {
  const PPQ = 480;
  const ticks = (sec) => Math.max(0, Math.round((sec * bpm * PPQ) / 60));
  const ch = voice.drum ? 9 : 0;
  const ev = [];
  for (const n of score.notes) {
    const key = Math.max(0, Math.min(127, n.midi | 0));
    const vel = Math.max(1, Math.min(127, n.vel | 0));
    ev.push({ at: ticks(n.t), on: true, key, vel });
    ev.push({ at: Math.max(ticks(n.t) + 1, ticks(n.t + n.dur)), on: false, key, vel: 0 });
  }
  ev.sort((a, b) => a.at - b.at || (a.on === b.on ? 0 : a.on ? 1 : -1)); // 같은 때면 끄기 먼저
  const bytes = [];
  const vlq = (v) => { const s = [v & 0x7f]; while ((v >>= 7)) s.unshift((v & 0x7f) | 0x80); bytes.push(...s); };
  const text = new TextEncoder().encode(name.slice(0, 60));
  vlq(0); bytes.push(0xff, 0x03); vlq(text.length); bytes.push(...text);                        // 트랙 이름
  const us = Math.round(60e6 / bpm);
  vlq(0); bytes.push(0xff, 0x51, 0x03, (us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff);           // 빠르기
  vlq(0); bytes.push(0xff, 0x58, 0x04, 4, 2, 24, 8);                                               // 4/4
  if (!voice.drum) { vlq(0); bytes.push(0xc0 | ch, (voice.gm ?? 0) & 0x7f); }                      // 악기
  let prev = 0;
  for (const e of ev) { vlq(e.at - prev); prev = e.at; bytes.push((e.on ? 0x90 : 0x80) | ch, e.key, e.vel); }
  vlq(0); bytes.push(0xff, 0x2f, 0x00);
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (PPQ >> 8) & 0xff, PPQ & 0xff];
  const len = bytes.length;
  return new Uint8Array([...head, 0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff, ...bytes]);
}

/** .mid 파싱 결과는 음표 목록 [{t, midi, vel, dur, ch}], 템포 및 악기 정보 */
export function readMidiFile(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const ppq = dv.getUint16(12);
  let p = 14 + 8;
  const end = 22 + dv.getUint32(18);
  let tick = 0, us = 500000, program = null, running = 0;
  const open = new Map(), notes = [];
  const vlq = () => { let v = 0, b; do { b = u8[p++]; v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
  while (p < end) {
    tick += vlq();
    let st = u8[p];
    if (st & 0x80) p++; else st = running;
    running = st;
    if (st === 0xff) { const type = u8[p++]; const l = vlq(); if (type === 0x51) us = (u8[p] << 16) | (u8[p + 1] << 8) | u8[p + 2]; p += l; continue; }
    const kind = st & 0xf0, ch = st & 0x0f;
    if (kind === 0xc0) { program = u8[p++]; continue; }
    const key = u8[p++], vel = u8[p++];
    const sec = (tick * us) / 1e6 / ppq;
    if (kind === 0x90 && vel) open.set(`${ch}:${key}`, { t: sec, midi: key, vel, ch });
    else if (kind === 0x80 || kind === 0x90) { const o = open.get(`${ch}:${key}`); if (o) { notes.push({ ...o, dur: sec - o.t }); open.delete(`${ch}:${key}`); } }
  }
  return { notes: notes.sort((a, b) => a.t - b.t), bpm: 60e6 / us, program };
}

// ══════════════════ 5) 장르별 루프 정렬 ══════════════════
// 입력 음표와 타격을 BARS 길이의 반복 악보로 변환한다.
//   빠르기  손님 박자를 장르 박 눈금(박 ÷ SUBDIV)에 가장 잘 맞는 배율로 늘이거나 줄임 (0.5~2배, 1배에 가까울수록 좋음)
//   박      첫 소리를 첫 박에 놓고 눈금에 붙임. 짧은 가락은 반복 길이(1 · 2 · 4 … 마디)만큼 되풀이, 길면 뒤를 자름
//   음      가락: 장르 조(GENRES[].KEY)에 가장 잘 맞게 통째로 옮김 → 음계 밖 음은 옆 음계 음으로 → 한 박 넘는 긴 음은 그 마디 화음 음으로
//           선율 악기에 박자를 담으면 그 마디 화음의 베이스(낮음) · 5도(중간) · 옥타브(높음)
const MAJOR_KEY = { tonic: 0, scale: [0, 2, 4, 5, 7, 9, 11], chords: [[0, 4, 7]] };
const mod12 = (x) => ((x % 12) + 12) % 12;

/**
 * @param an    analyze() 결과
 * @param voice voiceFor() 결과
 * @param G     GENRES[장르] (BPM · BEATS_PER_BAR · SUBDIV · BARS · KEY)
 * @returns {{notes, drum?, len, loop:true, bars, stretch, shift}}  len = 반복 길이(초), bars = 가락 한 번 길이(마디)
 */
export function fitToLoop(an, voice, G) {
  const beat = 60 / G.BPM, perBar = G.BEATS_PER_BAR * G.SUBDIV, grid = beat / G.SUBDIV, bar = beat * G.BEATS_PER_BAR;
  const total = perBar * G.BARS, L = total * grid;
  const key = G.KEY ?? MAJOR_KEY;
  const out = { notes: [], drum: voice.drum, len: L, loop: true, bars: 0, stretch: 1, shift: 0 };
  const melody = an.kind === 'melody';
  const ev = melody ? an.notes.map((n) => ({ t: n.t, dur: n.dur, midi: Math.round(n.midi), vel: n.vel }))
    : an.kind === 'beat' ? an.hits.map((h) => ({ t: h.t, dur: 0, vel: h.vel, cls: h.cls })) : [];
  if (!ev.length) return out;
  const t0 = ev[0].t;
  const times = ev.map((e) => e.t - t0);
  const gaps = times.slice(1).map((t, i) => t - times[i]).filter((g) => g > 0.06);
  const ioi = gaps.length ? median(gaps) : beat;
  const phrase = Math.max(grid, melody ? Math.max(...ev.map((e) => e.t + e.dur)) - t0 : times.at(-1) + ioi);
  const fits = [1, 2, 4, 8, 16].filter((d) => d <= G.BARS && G.BARS % d === 0);
  const s = bestStretch(times, phrase, ioi, grid, bar, total, fits);

  // 눈금에 붙이기 (같은 칸에 둘이면 먼저 것만)
  const q = [];
  for (const [i, e] of ev.entries()) {
    const k = Math.round((times[i] * s) / grid);
    if (k >= total) break;
    if (q.length && q.at(-1).k === k) continue;
    q.push({ ...e, k, n: Math.max(1, Math.round((e.dur * s) / grid)) });
  }
  const need = Math.max(q.at(-1).k + 1, Math.round((phrase * s) / grid - G.SUBDIV / 2));
  const nb = fits.find((d) => d * perBar >= need) ?? G.BARS;
  const span = nb * perBar;
  const one = q.filter((x) => x.k < span);
  const chordAt = (k) => key.chords[Math.floor(k / perBar) % key.chords.length];

  // 음 높이: 조 맞추기 → 음계 → 긴 음은 화음
  let shift = 0;
  if (melody) {
    shift = bestShift(one, key, chordAt);
    const inScale = (m) => key.scale.includes(mod12(m - key.tonic));
    for (const x of one) {
      let m = x.midi + shift;
      if (!inScale(m)) m += [-1, 1, -2, 2].find((d) => inScale(m + d)) ?? 0;
      const ch = chordAt(x.k);
      if (x.n * grid >= beat * 0.99 && !ch.includes(mod12(m))) {
        const d = [-1, 1, -2, 2].find((d2) => ch.includes(mod12(m + d2)) && inScale(m + d2));
        if (d !== undefined) m += d;
      }
      x.midi = m;
    }
    if (!voice.drum) { // 악기 음역으로 옥타브만 (arrange와 같은 규칙)
      const o = 12 * Math.round((voice.reg - median(one.map((x) => x.midi))) / 12);
      for (const x of one) x.midi = Math.max(24, Math.min(108, x.midi + o));
    }
  }
  const mid = melody ? median(one.map((x) => x.midi)) : 0;
  const step = { low: 0, mid: 7, high: 12 };

  // 반복 길이만큼 되풀이 → 초
  const notes = [];
  for (let r = 0; r < total / span; r++) {
    one.forEach((x, i) => {
      const k = x.k + r * span;
      const gap = ((one[i + 1]?.k ?? one[0].k + span) - x.k) * grid; // 다음 음까지 (마지막 음은 다음 되풀이의 첫 음까지)
      const t = k * grid;
      if (voice.drum) {
        const cls = melody ? (x.midi < mid - 1 ? 'low' : x.midi > mid + 1 ? 'high' : 'mid') : x.cls;
        notes.push({ t, dur: 0.1, midi: drumKey(voice.drum, cls), vel: x.vel, cls });
      } else if (melody) {
        notes.push({ t, dur: Math.max(grid * 0.5, Math.min(x.n * grid, gap) - 0.02), midi: x.midi, vel: x.vel });
      } else {
        const bass = chordAt(k)[0];
        const root = voice.reg - mod12(voice.reg - bass); // 음역 아래쪽에서 그 마디 베이스 음
        notes.push({ t, dur: Math.max(0.08, Math.min(0.45, gap - 0.02)), midi: root + step[x.cls], vel: x.vel });
      }
    });
  }
  return { ...out, notes, bars: nb, stretch: s, shift };
}

/** 늘이고 줄일 배율: 후보(마디에 맞춤 · 박에 맞춤) 중 눈금에서 덜 벗어나고 · 덜 겹치고 · 1배에 가까운 것 */
function bestStretch(times, phrase, ioi, grid, bar, total, fits) {
  const cands = new Set([1]);
  for (const d of fits) cands.add((d * bar) / phrase);
  for (const m of [1, 2, 3, 4, 6, 8]) cands.add((m * grid) / ioi);
  let best = 1, bestCost = Infinity;
  for (const s of cands) {
    if (!(s >= 0.5 && s <= 2)) continue;
    let err = 0, lost = 0;
    const seen = new Set();
    for (const t of times) {
      const x = (t * s) / grid, k = Math.round(x);
      err += Math.abs(x - k);
      if (seen.has(k) || k >= total) lost++;
      seen.add(k);
    }
    const b = (phrase * s) / bar;
    const barErr = Math.min(...fits.map((d) => Math.abs(b - d))) / Math.max(1, b);
    const cost = (3 * err) / times.length + (3 * lost) / times.length + 0.4 * Math.min(0.5, barErr) + 0.5 * Math.abs(Math.log2(s));
    if (cost < bestCost - 1e-9) { bestCost = cost; best = s; }
  }
  return best;
}

/** 조 옮기기(반음 -6~+5): 음계 안 · 화음 안 · 첫 음과 끝 음이 으뜸음/화음 바탕음이면 점수 */
function bestShift(notes, key, chordAt) {
  let best = 0, bestScore = -Infinity;
  for (let x = -6; x < 6; x++) {
    let sc = -0.001 * Math.abs(x);
    for (const n of notes) {
      const pc = mod12(n.midi + x), w = n.n;
      if (key.scale.includes(mod12(pc - key.tonic))) sc += w;
      if (chordAt(n.k).includes(pc)) sc += 0.5 * w;
    }
    for (const n of [notes[0], notes.at(-1)]) {
      const pc = mod12(n.midi + x);
      if (pc === key.tonic || pc === chordAt(n.k)[0]) sc += 0.3 * n.n;
    }
    if (sc > bestScore) { bestScore = sc; best = x; }
  }
  return best;
}

/**
 * fitToLoop 악보 → 이음매 없는 반복 소리. 끝에서 넘치는 울림은 앞에 겹쳐 놓음
 * 양 끝의 패딩은 반대쪽 구간을 복사한다. [끝 pad초] [루프 len초] [시작 pad초]
 */
export function renderLoop(score, voice, sr = 24000, { pad = 0 } = {}) {
  const n = Math.round(score.len * sr), p = Math.round(pad * sr);
  const raw = render(score, voice, sr);
  const loop = new Float32Array(n);
  for (let i = 0; i < raw.length; i++) loop[i % n] += raw[i];
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(loop[i]));
  if (peak > 0) { const g = 0.9 / peak; for (let i = 0; i < n; i++) loop[i] *= g; }
  const out = new Float32Array(n + 2 * p);
  out.set(loop, p);
  for (let i = 0; i < p; i++) { out[i] = loop[mod(n - p + i, n)]; out[p + n + i] = loop[i % n]; }
  return out;
}
const mod = (a, n) => ((a % n) + n) % n;
