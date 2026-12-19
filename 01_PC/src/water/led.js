// ─────────────────────────────────────────────────────────────
// 화면의 잔 상태를 LED 배열로 변환
// 각 픽셀은 [r, g, b]이며 채널별 범위는 0~255다.
// 직렬화할 때는 픽셀 하나를 6자리 16진수로 표시한다.
//
// 재료 잔 (링 LED_COUNT개)
//   선 아래      그 잔의 색으로 '얼마나 찼는지'만 (링 한 바퀴 = 선)
//   담김         그 색, 박자마다 반짝 · 톡 치면 더 밝게 돌아감
//   큰 잔에 부음  꺼짐 (노래가 완성되면 그 잔도 같이 빛남)
//   잘못         빨간 깜빡 (안내 문구와 같이)
// 큰 잔 (세로 막대 MAIN_LED_COUNT개, 아래부터)
//   모인 소리     부은 순서대로 색 층 (물 높이만큼)
//   혼합 중      진행률에 따라 층 경계를 넓히고 혼합색을 반영
//   혼합 완료    전체를 같은 색으로 표시하고 박자에 따라 밝기 조절
// clock = { time: 초, beatPhase: 0~1, barSec: 한 장단 길이 }
// ─────────────────────────────────────────────────────────────
const hexToRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const toHex = (rgb) => rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
const scale = (rgb, k) => rgb.map((v) => v * k);
const add = (a, b) => a.map((v, i) => v + b[i]);
const OFF = [0, 0, 0];
const lerpRgb = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const mixMemo = { key: '', max: 0 }; // 큰 잔 LED가 지금까지 섞인 정도

/*
 * mixColors는 입력 RGB 목록을 하나의 RGB 값으로 변환한다.
 * 단순 평균에서 장르별 색 차이가 작아지는 문제를 줄이기 위해
 * OKLab에서 채도가 높은 색에 더 큰 가중치를 둔다.
 * 12개 장르의 대표 색상각을 기준으로 간격을 보정하고
 * SPREAD 비율만큼 보정된 색상각을 반영한다.
 * 출력 범위를 벗어나면 채도를 낮춰 RGB로 변환한다.
 */
import { GENRES } from './genres.js';
const SPREAD = 0.5;
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const srgb = (v) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const TAU = 2 * Math.PI;
const wrap = (a) => ((a % TAU) + TAU) % TAU;
function oklab(rgb) {
  const [r, g, b] = rgb.map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
/** OKLCH → [r,g,b]. 화면 · LED가 못 내는 색이면 채도만 줄여서 맞춤 */
function fromLch(L, C, h) {
  for (let c = C; c >= 0; c -= 0.004) {
    const a = c * Math.cos(h), b = c * Math.sin(h);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    if (rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4)) return rgb.map((v) => Math.round(srgb(Math.min(1, Math.max(0, v)))));
  }
  return [128, 128, 128];
}
/** ① 진한 색일수록 무겁게 섞은 [밝기, 채도, 색조] */
function vividLch(rgbs) {
  let x = 0, y = 0, W = 0, Ls = 0, Cs = 0;
  for (const rgb of rgbs) {
    const [L, a, b] = oklab(rgb), C = Math.hypot(a, b), w = C * C;
    if (C > 1e-6) { x += (w * a) / C; y += (w * b) / C; }
    W += w; Ls += L; Cs += w * C;
  }
  return [Ls / rgbs.length, W ? Cs / W : 0, Math.atan2(y, x)];
}
/** ② 색조 펴기 지도: 12장르 색조(작은 것부터) → 30도 간격 자리. 그 사이는 직선으로 이음 */
const HUE_MAP = (() => {
  const from = Object.values(GENRES).map((g) => wrap(vividLch(g.cups.map((c) => hexToRgb(c.color)))[2])).sort((a, b) => a - b);
  const n = from.length, step = TAU / n;
  const t0 = from.reduce((s, h, k) => s + (h - k * step), 0) / n; // 전체가 가장 덜 움직이는 출발점
  return { from, to: from.map((_, k) => t0 + k * step) };
})();
function spreadHue(h) {
  const { from, to } = HUE_MAP, n = from.length;
  if (n < 2) return h;
  h = wrap(h);
  for (let k = 0; k < n; k++) {
    const a = k ? from[k - 1] : from[n - 1] - TAU, b = from[k];
    const ta = k ? to[k - 1] : to[n - 1] - TAU, tb = to[k];
    const hh = h > b && k === 0 ? h - TAU : h;
    if (hh >= a && hh <= b) return ta + ((hh - a) / (b - a || 1)) * (tb - ta);
  }
  return to[n - 1] + (h - from[n - 1]) * ((to[0] + TAU - to[n - 1]) / (from[0] + TAU - from[n - 1] || 1)); // 마지막 장르 뒤 ~ 한 바퀴
}
export function mixColors(rgbs) {
  if (!rgbs.length) return [128, 128, 128];
  if (rgbs.every((c) => c.every((v, i) => v === rgbs[0][i]))) return rgbs[0].map(Math.round); // 한 색이면 그 색
  const [L, C, h] = vividLch(rgbs);
  const w = spreadHue(h), d = Math.atan2(Math.sin(w - h), Math.cos(w - h));
  return fromLch(Math.min(0.74, Math.max(0.58, L)), Math.max(0.12, C * 0.9), h + SPREAD * d);
}
/** 같은 값을 '#RRGGBB'로 (화면용) */
export const mixHexOf = (hexes) => `#${toHex(mixColors(hexes.map(hexToRgb)))}`;
const RED = [255, 40, 40];

const blinkRed = (snap, cup, n) => {
  const nt = snap.notice;
  if (!nt || nt.cup !== cup || snap.t - nt.at >= 0.6) return null;
  const on = Math.floor((snap.t - nt.at) * 10) % 2 === 0;
  return Array.from({ length: n }, () => (on ? RED : OFF));
};

/** 재료 잔 하나의 LED [[r,g,b], …] */
export function rolePixels(role, snap, cfg, clock) {
  const n = cfg.LED_COUNT;
  const { time = 0, beatPhase = 0 } = clock ?? {};
  const color = hexToRgb(cfg.ROLES.find((r) => r.id === role.id).color);
  const flash = (1 - beatPhase) ** 3;
  const red = blinkRed(snap, role.id, n);
  if (red) return red;

  if ((snap.phase === 'complete') && role.inMain) { // 노래에 들어간 잔도 같이 빛남
    const head = (time * n * 0.8) % n;
    return Array.from({ length: n }, (_, i) => scale(color, 0.35 + 0.45 * Math.max(0, 1 - ((head - i + n) % n) / 4) + 0.2 * flash));
  }
  let px;
  if (role.filled) {
    px = Array.from({ length: n }, () => scale(color, 0.5 + 0.5 * flash));
    if (role.tapAgo < cfg.PREVIEW_BARS * (clock?.barSec ?? 3)) { // 톡: 밝은 점이 돎 (듣는 동안)
      const head = (time * n * 1.6) % n;
      px = px.map((p, i) => { const d = (head - i + n) % n; return d < 3 ? add(p, scale([255, 255, 255], (1 - d / 3) * 0.55)) : p; });
    }
  } else if (role.holding) {
    px = Array.from({ length: n }, () => scale(color, 0.35));
  } else {
    const lit = Math.max(0, Math.min(1, role.level / cfg.FULL_LEVEL)) * n;
    px = Array.from({ length: n }, (_, i) => scale(color, 0.22 * Math.max(0, Math.min(1, lit - i))));
  }
  return px;
}

/** 큰 잔 LED (아래부터) */
export function mainPixels(snap, cfg, clock) {
  const n = cfg.MAIN_LED_COUNT;
  const { time = 0, beatPhase = 0 } = clock ?? {};
  const flash = (1 - beatPhase) ** 3;
  const red = blinkRed(snap, snap.main.id, n);
  if (red) return red;
  const colors = snap.main.parts.map((id) => hexToRgb(cfg.ROLES.find((r) => r.id === id).color));

  if (snap.phase === 'complete') { // 혼합색의 밝기를 박자에 맞춰 조절
    const mixed = mixColors(colors.length ? colors : cfg.ROLES.map((r) => hexToRgb(r.color)));
    return Array.from({ length: n }, (_, i) => scale(mixed, 0.72 + 0.18 * flash + 0.06 * Math.sin(time * 1.3 + i * 0.35)));
  }
  if (!colors.length) {
    const lit = Math.round((snap.main.level / 100) * n); // 물만 있으면 희미한 흰색
    return Array.from({ length: n }, (_, i) => (i < lit ? [40, 44, 52] : OFF));
  }
  const lit = Math.max(colors.length, Math.round((snap.main.level / 100) * n));
  const per = lit / colors.length;
  const shaking = snap.shake.ago < 0.8 && snap.phase === 'gathering';
  const shook = Math.max(0, Math.min(1, snap.shake.count / cfg.SHAKE_TO_MIX)); // 이번에 흔든 만큼 (0~1)
  const bright = snap.phase === 'done' ? 0.3 : 0.4 + 0.45 * shook;
  // 혼합 진행률에 따라 층 경계의 폭을 늘린다. done 상태는 완전히 섞인 색으로 표시한다.
  const mixed = mixColors(colors);
  // 한 번 섞인 만큼은 그대로 (흔들다 쉬어서 횟수가 0으로 돌아가도). 새로 붓거나 비우면 처음부터 — 화면 view.js와 같은 규칙
  const key = snap.main.parts.join(',');
  if (mixMemo.key !== key) { mixMemo.key = key; mixMemo.max = 0; }
  mixMemo.max = Math.max(mixMemo.max, snap.phase === 'done' ? 1 : shook);
  const k = mixMemo.max;
  const soft = 0.5 + 2.3 * k; // 경계 번짐 폭 (LED 칸) — 섞인 만큼만 (흔들기를 멈춰도 다시 또렷해지지 않음)
  return Array.from({ length: n }, (_, i) => {
    if (i >= lit) return OFF;
    const f = (i + 0.5) / per - 0.5; // 층 번호(실수)
    let c = [0, 0, 0], wsum = 0;
    colors.forEach((col, j) => { const w = Math.exp(-(((f - j) / soft) ** 2)); c = add(c, scale(col, w)); wsum += w; });
    c = lerpRgb(scale(c, 1 / wsum), mixed, k);
    return scale(c, bright + (shaking ? 0.25 * flash : 0));
  });
}

export const frame = (px) => px.map(toHex).join('');
export const ledMessage = (cup, px) => ({ type: 'led', cup, px });
