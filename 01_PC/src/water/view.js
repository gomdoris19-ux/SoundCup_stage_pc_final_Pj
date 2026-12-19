// ─────────────────────────────────────────────────────────────
// 잔과 수면의 캔버스 렌더링
// drawTable은 스냅샷을 기준으로 각 잔의 위치와 수위를 갱신한다.
// 색상은 전달받은 테마를 사용한다.
//
// 배치
//   잔의 입구와 바닥은 타원으로, 옆면은 다각형으로 그린다.
//   붓는 동안 큰 잔 쪽 입구 모서리를 회전축으로 삼는다.
//   남은 물의 단면적을 유지하면서 수면이 입구에 닿는 각도를 구한다.
//   물줄기의 도착점은 큰 잔의 수위 변화에 따라 결정한다.
//
// 혼합
//   수면은 잔의 움직임과 반대 방향으로 기울어진다.
//   층별 색상은 격자에 저장하고 프레임마다 이류와 확산을 계산한다.
//   혼합이 진행될수록 각 셀의 색을 mixHexOf 결과에 가깝게 보간한다.
//   흔들기를 멈추면 유속만 줄이고 이미 섞인 색은 유지한다.
//
// skins/poster.js가 렌더링 결과에 망점을 덧그린다.
import { mixHexOf } from './led.js';
const lerp = (a, b, u) => a + (b - a) * u;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (u) => u * u * (3 - 2 * u);
const rgbOf = (hex) => { const n = parseInt(hex.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const rgba = (hex, a) => { const [r, g, b] = rgbOf(hex); return `rgba(${r},${g},${b},${a})`; };
/** a를 t만큼 b 쪽으로 */
const mixHex = (a, b, t) => { const A = rgbOf(a), B = rgbOf(b); return `#${A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('')}`; };
const approach = (v, target, rate, dt) => v + (target - v) * (1 - Math.exp(-rate * dt));

const DEFAULT_THEME = { table: '#DADFD9', ink: '#1F2D4D', water: '#7FA6B8', dark: false };
const WOOD = '#A9784A';
let TH = DEFAULT_THEME; // 지금 그리는 장르 색 (drawTable에서 바뀜)
let lastTime = null;

// 움직임 상태 (화면에만 있는 값: 잔 위치 · 기울기 · 보이는 물 높이 · 물방울 …)
let ST = null;
export function resetView() {
  ST = { cups: {}, mainVis: 0, pourFrom: {}, drops: [], ripples: [], puddles: [], bubbles: [], notes: [], shakeI: 0, shakePh: 0, nudge: 0, swirl: 0, mixK: 0, mixKey: '', mixMax: 0, mixBase: 0, plume: {}, dye: null, rippleT: 0 };
}
resetView();
export const debugState = () => ST; // 애니메이션 상태 조회

/** 재료 잔이 세 개면 큰 잔을 기준으로 삼각형 배치 */
export const isTriangle = (cfg) => cfg.ROLES.length === 3;
/** 삼각형 배치에서 잔 순서(1 · 2 · 3번) → 자리: 1번 왼쪽 뒤, 2번 앞 가운데, 3번 오른쪽 뒤 (글자 칸도 왼쪽부터 1 · 2 · 3) */
export const TRI_SPOTS = ['back', 'front', 'back'];
/** 큰 잔 위에 띄우는 글자 칸 높이만큼 비워 둠 */
export const MAIN_LABEL_ROOM = 46;
/** 부을 때 재료 잔을 가장 많이 기울이는 각도(라디안, 약 106도). 더 기울이면 잔 밑동이 너무 높이 올라가 화면 위에서 잘림 */
export const POUR_TILT_MAX = 1.85;
/** POUR_TILT_MAX로 기울였을 때 잔에서 가장 높은 곳이 입구 모서리(붓는 축)보다 얼마나 위인지 (잔 입구 폭 × 이 값) */
const POUR_RISE = 1.22;
/** 큰 잔 입구 위로 붓는 잔이 다 보이려면 필요한 높이 (붓는 축은 큰 잔 입구보다 18·k 위) */
const pourRoom = (topW) => POUR_RISE * topW + 30 + 8;

/** 탁자 위 잔 자리
 * - 세 잔은 왼쪽 뒤, 앞 가운데, 오른쪽 뒤 순서로 배치한다.
 *    뒤 잔은 조금 위 · 조금 작게, 앞 잔은 아래 · 조금 크게 → 깊이감. 가로 위치 1/4 · 1/2 · 3/4 = 글자 칸(1:2:2:2:1 중 가운데 세 칸)과 맞음
 * - 그 외에는 큰 잔 양쪽에 한 줄로 배치한다. */
/** over는 캔버스 상단의 여유 높이. 잔 크기는 h - over를 기준으로 계산한다. */
export function layout(w, h, cfg, over = 0) {
  const ty = tableY(h);
  const hT = h - over;
  if (isTriangle(cfg)) {
    const fH = Math.min(hT * 0.3, w * 0.12 * 1.32), fTopW = fH / 1.32;  // 앞 잔
    const bTopW = fTopW * 0.86, bH = bTopW * 1.32;                       // 뒤 잔 (조금 작게)
    const mBase = ty - fH * 0.86;                                        // 큰 잔은 앞 잔보다 뒤 (앞 잔 입구가 큰 잔 밑동을 살짝만 가림 → 큰 잔 물은 거의 다 보임)
    const mTop = Math.max(over + MAIN_LABEL_ROOM, pourRoom(fTopW));      // 큰 잔 위: 이름 칸 + 붓는 잔이 다 보일 자리
    const mTopW = Math.min((mBase - mTop) / 1.4, w * 0.17, hT * 0.44);
    const bBase = mBase - Math.max(14, hT * 0.06);                       // 뒤 잔은 큰 잔보다 조금 더 뒤
    const cup = (cx, base, topW, H, spot) => ({ kind: 'tumbler', cx, base, topW, botW: topW * 0.72, H, k: Math.max(1, topW / 110), spot });
    const at = { back: [w / 4, w * 3 / 4], front: [w / 2] };
    let nb = 0;
    return {
      roles: cfg.ROLES.map((r, i) => {
        const spot = TRI_SPOTS[i];
        return { id: r.id, ...(spot === 'front' ? cup(at.front[0], ty, fTopW, fH, 'front') : cup(at.back[nb++], bBase, bTopW, bH, 'back')) };
      }),
      main: { kind: 'jar', cx: w / 2, base: mBase, topW: mTopW, botW: mTopW * 0.86, H: mTopW * 1.4, k: Math.max(1, mTopW / 150) },
      triangle: true,
      tableTop: bBase - 30 * Math.max(1, bTopW / 110),
    };
  }
  const col = w / 5;
  const topW = Math.min(col * 0.56, hT * 0.36);          // 화면이 커지면(전시 화면) 잔도 같이 커짐
  const H = Math.min(hT * 0.44, topW * 1.32);
  const base = ty;                                        // 탁자 선: 모든 잔이 여기 서 있음
  const n = cfg.ROLES.length, nl = Math.ceil(n / 2), nr = n - nl; // 왼쪽 · 오른쪽 잔 수
  const cxOf = (i) => (i < nl ? (i + 0.5) * (2 * col / nl) : 3 * col + (i - nl + 0.5) * (2 * col / nr));
  const role = (i) => ({ kind: 'tumbler', cx: cxOf(i), base, topW, botW: topW * 0.72, H, k: Math.max(1, topW / 110), spot: 'row' });
  const mainTopW = Math.min(col * 0.7, hT * 0.44, (base - pourRoom(topW)) / 1.4);
  return {
    roles: cfg.ROLES.map((r, i) => ({ id: r.id, ...role(i) })),
    main: { kind: 'jar', cx: w / 2, base, topW: mainTopW, botW: mainTopW * 0.86, H: Math.min(hT * 0.62, mainTopW * 1.4), k: Math.max(1, mainTopW / 150) },
  };
}

const tableY = (h) => h - 38;

/** 화면 좌표의 잔 찾기 (가상 모드에서 마우스로 누르기·끌기) */
export function hitTest(x, y, lay) {
  const inGlass = (g, wide = 1) => x > g.cx - (g.topW / 2) * wide - 14 && x < g.cx + (g.topW / 2) * wide + 14 && y > g.base - g.H - 20 && y < g.base + 22;
  for (const g of lay.roles) if (g.spot === 'front' && inGlass(g)) return g.id; // 앞 잔은 큰 잔 밑동 앞에 있어서 먼저
  if (inGlass(lay.main, 1.2)) return lay.main.id ?? 'M';
  for (const g of lay.roles) if (inGlass(g)) return g.id;
  return null;
}
// 끌어서 붓기 · 젓기에 쓰는 위치
const glassOf = (lay, id) => (id === (lay.main.id ?? 'M') ? lay.main : lay.roles.find((r) => r.id === id));
export const centerOf = (lay, id) => { const g = glassOf(lay, id); return [g.cx, g.base - g.H / 2]; };
export const overMain = (x, y, lay) => { const g = lay.main; return Math.abs(x - g.cx) < g.topW * 0.8 && y < g.base && y > g.base - g.H - 140; };
export const dragK = (x, y, lay) => Math.max(0, 1 - Math.hypot(x - lay.main.cx, y - (lay.main.base - lay.main.H)) / 240);

// ══════════════════ 잔 모양 (다각형) ══════════════════
// 바깥 반폭: f = 0(입구) → 1(바닥)
const halfOut = (g, f) => lerp(g.topW / 2, g.botW / 2, f) + (g.kind === 'jar' ? g.topW * 0.1 * Math.sin(Math.PI * clamp(f * 1.05, 0, 1)) : 0);
const rimRy = (g) => g.topW * 0.085;

/** 세워 둔 잔의 윤곽, 내부 영역, 입구 및 수위 계산용 좌표 */
function shape(g) {
  const top = g.base - g.H;
  const wall = 3 * g.k;            // 유리 두께
  const foot = (g.kind === 'jar' ? 12 : 10) * g.k; // 두꺼운 바닥
  const ryB = g.botW * 0.085;      // 바닥 타원
  const sideBot = g.base - ryB;
  const N = 14;
  const fOf = (y) => clamp((y - top) / (sideBot - top), 0, 1);
  const outer = [];
  for (let i = 0; i <= N; i++) { const y = lerp(top, sideBot, i / N); outer.push([g.cx - halfOut(g, i / N), y]); }
  for (let i = 1; i < 10; i++) { const a = Math.PI - (i / 10) * Math.PI; outer.push([g.cx + Math.cos(a) * (g.botW / 2), sideBot + Math.sin(a) * ryB]); }
  for (let i = N; i >= 0; i--) { const y = lerp(top, sideBot, i / N); outer.push([g.cx + halfOut(g, i / N), y]); }

  const inTop = top + 1;
  const inBotC = g.base - foot - ryB * 0.8; // 안쪽 바닥 타원 가운데
  const inRx = g.botW / 2 - wall * 1.6, inRy = ryB * 0.8;
  const halfIn = (y) => halfOut(g, fOf(y)) - wall;
  const inner = [];
  for (let i = 0; i <= N; i++) { const y = lerp(inTop, inBotC, i / N); inner.push([g.cx - halfIn(y), y]); }
  for (let i = 1; i < 10; i++) { const a = Math.PI - (i / 10) * Math.PI; inner.push([g.cx + Math.cos(a) * inRx, inBotC + Math.sin(a) * inRy]); }
  for (let i = N; i >= 0; i--) { const y = lerp(inTop, inBotC, i / N); inner.push([g.cx + halfIn(y), y]); }
  const inBot = inBotC + inRy;      // 물 0%가 닿는 곳
  const lvTop = top + 6 * g.k;      // 물 100%
  return { top, sideBot, ryB, wall, foot, outer, inner, inTop, inBot, lvTop, halfIn, inBotC, inRx, inRy };
}
const levelY = (S, lv) => S.inBot - (S.inBot - S.lvTop) * clamp(lv, 0, 100) / 100;

// 다각형 도우미
function polyArea(p) { let s = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += (p[j][0] + p[i][0]) * (p[j][1] - p[i][1]); return Math.abs(s / 2); }
/** y보다 아래(화면에서 y가 큰 쪽)만 남김 */
function clipBelow(p, y) {
  const out = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    const ina = a[1] >= y, inb = b[1] >= y;
    if (ina) out.push(a);
    if (ina !== inb) { const t = (y - a[1]) / (b[1] - a[1]); out.push([a[0] + (b[0] - a[0]) * t, y]); }
  }
  return out;
}
const areaBelow = (p, y) => { const c = clipBelow(p, y); return c.length > 2 ? polyArea(c) : 0; };
function ySpan(p) { let lo = Infinity, hi = -Infinity; for (const [, y] of p) { lo = Math.min(lo, y); hi = Math.max(hi, y); } return [lo, hi]; }
/** 물 넓이가 area가 되는 수면 높이 */
function surfaceFor(p, area) {
  let [lo, hi] = ySpan(p);
  if (area <= 0) return hi;
  for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; if (areaBelow(p, m) > area) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
/** 다각형이 높이 y에서 걸치는 왼쪽 · 오른쪽 끝 */
function chordAt(p, y) {
  let a = Infinity, b = -Infinity;
  for (let i = 0; i < p.length; i++) {
    const P = p[i], Q = p[(i + 1) % p.length];
    if ((P[1] - y) * (Q[1] - y) > 0 || P[1] === Q[1]) continue;
    const x = P[0] + (Q[0] - P[0]) * ((y - P[1]) / (Q[1] - P[1]));
    a = Math.min(a, x); b = Math.max(b, x);
  }
  return a <= b ? [a, b] : null;
}
const pathOf = (ctx, p) => { ctx.beginPath(); p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); };

/** 로컬 좌표 (px, py)를 화면의 (wx, wy)로 옮기고 a만큼 회전 */
const poseWorld = (pose) => { const c = Math.cos(pose.a), s = Math.sin(pose.a); return ([x, y]) => { const dx = x - pose.px, dy = y - pose.py; return [pose.wx + dx * c - dy * s, pose.wy + dx * s + dy * c]; }; };
const withPose = (ctx, pose, fn) => { ctx.save(); ctx.translate(pose.wx, pose.wy); ctx.rotate(pose.a); ctx.translate(-pose.px, -pose.py); fn(); ctx.restore(); };

/** 물이 입구에 딱 닿는 기울기 (남은 물 넓이 area). 0이면 안 기울여도 됨 */
function tiltToLip(S, lip, dir, area) {
  const f = (a) => {
    const W = poseWorld({ px: lip[0], py: lip[1], wx: 0, wy: 0, a: dir * a });
    return areaBelow(S.inner.map(W), 0);
  };
  if (f(0) <= area) return 0;
  let lo = 0, hi = 2.15;
  if (f(hi) > area) return hi;
  for (let i = 0; i < 16; i++) { const m = (lo + hi) / 2; if (f(m) > area) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

// ══════════════════ 탁자 ══════════════════
export function drawTable(ctx, { w, h, over = 0 }, snap, { cfg, clock, leds, colorOf, drag, toast = true, theme = DEFAULT_THEME, recs = {}, mainNudge = 0 }) {
  const time = clock.time;
  const dt = lastTime === null ? 0 : clamp(time - lastTime, 0, 0.05);
  lastTime = time;
  TH = theme;
  ctx.clearRect(0, 0, w, h);
  const lay = layout(w, h, cfg, over);
  lay.main.id = cfg.MAIN.id;
  const mainS = shape(lay.main);
  if (snap.phase === 'idle' && !snap.main.parts.length && snap.main.level < 1 && snap.roles.every((r) => r.level < 1)) { ST.pourFrom = {}; }

  // 탁자 띠 + 잔 그림자 (평평한 타원)
  const ty = tableY(h);
  ctx.fillStyle = TH.table;
  if (lay.triangle) { // 삼각형 배치: 뒤 잔까지 보이는 탁자 윗면 (멀수록 좁게)
    const top = lay.tableTop, inset = w * 0.035;
    ctx.beginPath();
    ctx.moveTo(inset, top); ctx.lineTo(w - inset, top); ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = rgba(TH.ink, 0.18); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(inset, top); ctx.lineTo(w - inset, top); ctx.stroke();
  } else ctx.fillRect(0, ty, w, h - ty);
  for (const g of [...lay.roles, lay.main]) {
    ctx.beginPath();
    ctx.ellipse(g.cx, g.base + 2, g.botW * 0.6, 5 * g.k, 0, 0, Math.PI * 2);
    ctx.fillStyle = TH.dark ? 'rgba(0,0,0,0.3)' : 'rgba(0,0,0,0.12)';
    ctx.fill();
  }
  drawPuddles(ctx, dt);

  // 재료 잔 움직임 계산 (붓기 · 끌기) → 큰 잔이 보일 물 높이
  const mainRising = snap.main.rate > 0.8;
  const plans = snap.roles.map((r, i) => planRole(lay.roles[i], r, lay.main, mainS, mainRising, drag, dt, cfg));
  const carrying = plans.some((p) => p.dest === 'main' && !p.streaming);
  const anyStream = plans.some((p) => p.streaming && p.dest === 'main');
  const mL = snap.main.level;
  if (mL < ST.mainVis) ST.mainVis = Math.max(mL, ST.mainVis - dt * 90);
  else if (!carrying || anyStream) ST.mainVis = Math.min(mL, ST.mainVis + dt * (anyStream ? 70 : 140));
  for (const p of plans) if (p.streaming && p.dest === 'main' && ST.pourFrom[p.r.id] === undefined) ST.pourFrom[p.r.id] = ST.mainVis;

  // 그리는 순서: 받침 LED → 제자리 뒤 잔 → 큰 잔 → 제자리 앞 잔 → 들린 재료 잔(맨 앞) → 물줄기 · 물방울
  plans.forEach((p) => drawCoaster(ctx, p.g0, cfg, leds?.[p.r.id], colorOf(p.r.id)));
  const lifted = (p) => p.lifted || (drag?.moved && drag.cup === p.r.id);
  const resting = plans.filter((p) => !lifted(p));
  resting.filter((p) => p.g0.spot !== 'front').forEach((p) => drawRoleCup(ctx, p, snap, cfg, clock, colorOf(p.r.id), dt));
  // 흔들기에 따른 큰 잔의 수평 이동과 회전
  const g = lay.main;
  const shaking = !!snap.shake && snap.shake.ago < 0.6 && snap.phase !== 'complete' && snap.phase !== 'done';
  ST.shakeI = approach(ST.shakeI, shaking ? 1 : 0, shaking ? 9 : 2.6, dt);
  ST.shakePh += dt * Math.PI * 2 * 3.1;
  ST.nudge = approach(ST.nudge, mainNudge, 16, dt);
  const offX = ST.shakeI * 9 * g.k * Math.sin(ST.shakePh) + ST.nudge;
  const rot = ST.shakeI * 0.07 * Math.sin(ST.shakePh - 0.6) + ST.nudge * 0.0025;
  const lift = ST.shakeI * 6 * g.k * (0.5 + 0.5 * Math.sin(ST.shakePh * 2));
  ctx.save();
  ctx.translate(g.cx + offX, g.base - lift); ctx.rotate(rot); ctx.translate(-g.cx, -g.base);
  const mainInfo = drawMainCup(ctx, lay.main, mainS, snap, cfg, clock, leds?.[cfg.MAIN.id], colorOf, plans, dt);
  ctx.restore();
  resting.filter((p) => p.g0.spot === 'front').forEach((p) => drawRoleCup(ctx, p, snap, cfg, clock, colorOf(p.r.id), dt));
  plans.filter(lifted).forEach((p) => drawRoleCup(ctx, p, snap, cfg, clock, colorOf(p.r.id), dt));
  lay.lifted = plans.some(lifted); // 큰 잔의 입구와 재료 잔이 겹치는지 표시
  plans.forEach((p) => drawStream(ctx, p, mainInfo, ty, colorOf(p.r.id), time, dt));
  plans.forEach((p) => drawRecMarks(ctx, p, recs[p.r.id], colorOf(p.r.id), time));
  drawDrops(ctx, dt);
  drawNotes(ctx, dt, snap, lay.main, colorOf);
  if (toast) drawNotice(ctx, w, snap);
  return lay;
}

// ══════════════════ 재료 잔 ══════════════════
/** 이번 프레임의 자세 · 보일 물 높이 · 물줄기 */
function planRole(g0, r, mainG, mainS, mainRising, drag, dt, cfg) {
  const S = shape(g0);
  const dir = Math.sign(mainG.cx - g0.cx) || 1;                  // 큰 잔 쪽 (+1 = 오른쪽)
  const lip = [g0.cx + dir * halfOut(g0, 0), S.top];             // 큰 잔 쪽 입구 모서리 = 돌아가는 축
  const lipIn = [g0.cx + dir * S.halfIn(S.inTop), S.inTop];
  const st = ST.cups[r.id] ??= { wx: lip[0], wy: lip[1], a: 0, vis: r.level, dest: null, t: 0, flow: 0, lastSplash: 0 };

  const dragging = !!(drag && drag.cup === r.id && drag.moved);
  const pourish = r.level > 1.5 && (r.draining || r.rate < -4);
  const active = !dragging && (pourish || st.vis > r.level + 1.5);
  const visArea = (lv) => areaBelow(S.inner, levelY(S, lv));
  let tx = lip[0], ty = lip[1], ta = 0, streaming = false;

  if (dragging) {
    st.dest = null;
    tx = drag.x + (lip[0] - g0.cx); ty = drag.y + (lip[1] - (g0.base - g0.H / 2));
    ta = dir * clamp(drag.k ?? 0, 0, 1) * 0.9;
    st.wx = approach(st.wx, tx, 30, dt); st.wy = approach(st.wy, ty, 30, dt);
    st.a = approach(st.a, ta, 10, dt);
  } else {
    if (active) {
      if (!st.dest) { st.dest = 'pending'; st.t = 0; }
      st.t += dt;
      if (mainRising) st.dest = 'main';
      // 흘림 판단: 천천히 줄면(잔 속 센서) 금방, 한 번에 0이 되면(받침 무게 센서 = 잔을 듦) 규칙처럼 POUR_WINDOW_SEC까지 기다림
      else if (st.dest === 'pending' && st.t > (r.level < 2 && st.vis > 20 ? cfg.POUR_WINDOW_SEC : 0.8)) st.dest = 'spill';
    } else st.dest = null;

    // 큰 잔 입구 안쪽 위. 앞 잔(삼각형 배치)은 입구 가운데 쪽에서 → 왼쪽 뒤 잔과 붓는 자리가 겹치지 않음
    const spot = [mainG.cx - dir * mainG.topW * (g0.spot === 'front' ? -0.12 : 0.3), mainG.base - mainG.H - 18 * mainG.k];
    if (st.dest === 'main') { tx = spot[0]; ty = spot[1]; }
    else if (st.dest) { tx = lip[0]; ty = lip[1] - 16 * g0.k; }       // 흘림 · 아직 모름: 제자리에서 살짝 들기
    const far = Math.hypot(st.wx - tx, st.wy - ty);
    const arrived = far < 10 * g0.k;
    if (st.dest === 'main' || st.dest === 'spill') {
      const need = tiltToLip(S, lipIn, dir, visArea(st.vis));
      ta = arrived ? dir * Math.min(POUR_TILT_MAX, need + 0.06) : dir * 0.14;
      streaming = arrived && Math.abs(st.a) > Math.abs(ta) - 0.1 && st.vis > 0.5;
    } else if (st.dest === 'pending') ta = dir * 0.1;
    // 돌아올 땐 먼저 세우고 → 옮김
    const upright = Math.abs(st.a) < 0.15;
    const goX = st.dest || upright ? tx : st.wx, goY = st.dest || upright ? ty : st.wy;
    const lift = st.dest === 'main' || (!st.dest && !upright) || far > 30 ? Math.min(70 * g0.k, Math.abs(st.wx - goX) * 0.35) : 0;
    st.wx = approach(st.wx, goX, 7, dt);
    st.wy = approach(st.wy, goY - lift, 7, dt);
    st.a = approach(st.a, ta, st.dest ? 4.5 : 6, dt);
  }

  // 보일 물 높이: 담을 땐 바로 따라감, 부을 땐 물줄기가 나오는 동안만 줄어듦
  if (r.level >= st.vis || (!active && !dragging)) st.vis = r.level;
  else if (streaming) st.vis = Math.max(r.level, st.vis - dt * clamp(-r.rate * 1.15, 30, 90));
  st.flow = approach(st.flow, streaming ? clamp(-r.rate / 45, 0.35, 1) : 0, 10, dt);
  const pose = { px: lip[0], py: lip[1], wx: st.wx, wy: st.wy, a: st.a };
  const lifted = Math.hypot(st.wx - lip[0], st.wy - lip[1]) > 4 || Math.abs(st.a) > 0.02;
  return { g0, S, r, st, dir, lip, lipIn, pose, dest: st.dest, streaming: streaming || st.flow > 0.08, dragging, lifted, cfg };
}

/** 받침 LED 링 (잔이 들려도 받침은 제자리) */
function drawCoaster(ctx, g0, cfg, px, color) {
  const ringY = g0.base + 15, rx = g0.botW / 2 + 14 * g0.k, ry = 5 * g0.k;
  ctx.beginPath();
  ctx.ellipse(g0.cx, ringY, rx, ry, 0, 0, Math.PI * 2);
  ctx.strokeStyle = rgba(TH.ink, 0.22);
  ctx.lineWidth = 1.4;
  ctx.stroke();
  for (let i = 0; i < cfg.LED_COUNT; i++) {
    const a = Math.PI / 2 + (i / cfg.LED_COUNT) * Math.PI * 2;
    ledDot(ctx, g0.cx + rx * Math.cos(a), ringY + ry * Math.sin(a), px?.slice(i * 6, i * 6 + 6), 3.4 * g0.k, [color]);
  }
}

function drawRoleCup(ctx, p, snap, cfg, clock, color, dt) {
  const { g0: g, S, r, st, pose } = p;
  const time = clock.time;
  const beat = (1 - clock.beatPhase) ** 3;
  const W = poseWorld(pose);
  const inner = S.inner.map(W);

  // 물 (수면은 늘 수평)
  if (st.vis > 0.3) {
    const area = areaBelow(S.inner, levelY(S, st.vis));
    let sy = surfaceFor(inner, area);
    const lipW = W(p.lipIn);
    if (Math.abs(st.a) > 0.05) sy = Math.max(sy, lipW[1] - 1);     // 입구보다 높을 순 없음 (넘친 건 물줄기로)
    const tapK = clamp(1 - r.tapAgo / 1.2, 0, 1);
    const amp = (0.8 + Math.min(3, Math.abs(r.rate) * 0.06) + (r.filled ? 1 * beat : 0) + 2.5 * tapK + st.flow * 1.5) * Math.min(1.5, g.k);
    let fill = TH.water, a = 0.55;
    if (r.filled || p.dest) { fill = color; a = 0.95; } else if (r.holding) { fill = color; a = 0.75; }
    const ch = chordAt(inner, sy + 0.5);
    ctx.save();
    pathOf(ctx, inner);
    ctx.clip();
    if (ch) waterBody(ctx, ch[0] - 4, ch[1] + 4, sy, ySpan(inner)[1] + 4, amp, time, rgba(fill, a));
    if (ch) surfaceDisk(ctx, (ch[0] + ch[1]) / 2, sy, (ch[1] - ch[0]) / 2, fill, a);
    if (tapK > 0 && ch) { // 톡: 수면에 물결 동그라미
      for (let k = 0; k < 2; k++) {
        const q = clamp((1 - tapK) * 1.4 - k * 0.3, 0, 1);
        if (q <= 0 || q >= 1) continue;
        ctx.beginPath();
        ctx.ellipse((ch[0] + ch[1]) / 2, sy + 1, ((ch[1] - ch[0]) / 2) * q, ((ch[1] - ch[0]) / 2) * 0.12 * q + 1, 0, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255,255,255,${0.85 * (1 - q)})`;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // 수면 위에 유리 앞면을 그린다.
  withPose(ctx, pose, () => drawGlassBody(ctx, g, S, false));

  // 물 붓기 (주전자 → 잔): 위에서 떨어지는 굵은 물줄기
  if (r.pouring && r.level < 99 && !p.lifted) {
    const sy = levelY(S, st.vis);
    const sx = g.cx - g.topW * 0.12;
    const wv = (1.6 + Math.min(2.2, r.rate / 14)) * g.k;
    ctx.beginPath();
    for (let y = S.top - 70 * g.k; y <= sy; y += 4) ctx.lineTo(sx - wv * (0.7 + 0.3 * (y - S.top) / g.H) - Math.sin(y * 0.15 + time * 18) * 0.6, y);
    for (let y = sy; y >= S.top - 70 * g.k; y -= 4) ctx.lineTo(sx + wv * (0.7 + 0.3 * (y - S.top) / g.H) + Math.sin(y * 0.13 + time * 16) * 0.6, y);
    ctx.closePath();
    ctx.fillStyle = rgba(TH.water, 0.85);
    ctx.fill();
    if (Math.random() < dt * 30) ST.drops.push({ x: sx + (Math.random() - 0.5) * 6, y: sy, vx: (Math.random() - 0.5) * 60 * g.k, vy: -(40 + Math.random() * 60) * g.k, life: 0, color: TH.water, r: 1.6 * g.k, floor: sy + 2 });
  }

  // 톡 치는 막대 (잠깐)
  if (r.tapAgo < 0.35 && !p.lifted) {
    const k = r.tapAgo / 0.35;
    const side = -p.dir;
    const hy = S.top + g.H * 0.35;
    const hitX = g.cx + side * (halfOut(g, 0.35) + 3);
    drawStick(ctx, hitX + side * 60 * g.k, S.top - 30 * g.k + 20 * k, hitX, hy, 1 - k, g.k);
  }
}

/** 재생 중에는 음파와 음표, 녹음 중에는 빨간 점을 표시한다. */
function drawRecMarks(ctx, p, rv, color, time) {
  const id = p.r.id;
  ST.recPrev ??= {};
  if (rv?.playSec !== null && rv?.playSec !== undefined && rv.notes?.length) {
    const prev = ST.recPrev[id] ?? -1;
    const g = p.g0;
    for (const t of rv.notes) {
      if (t > prev && t <= rv.playSec && rv.playSec - t < 0.25) ST.notes.push({ x: g.cx + (Math.random() - 0.5) * g.topW * 0.35, y: g.base - g.H - 6 * g.k, vy: 55 + Math.random() * 20, life: 0, ph: Math.random() * 6, color, s: 0.85 * g.k, max: 1.2 });
    }
    ST.recPrev[id] = rv.playSec;
  } else ST.recPrev[id] = -1;
  if (!rv || p.lifted) return;
  const g = p.g0;
  const cy = g.base - g.H * 0.55;
  const hw = g.topW / 2;
  if (rv.play !== null && rv.play !== undefined) {
    const fadeOut = clamp((1 - rv.play) * 6, 0, 1);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = color;
    ctx.lineWidth = 3.2 * g.k;
    for (let i = 0; i < 3; i++) {
      const ph = (time * 1.5 + i / 3) % 1;
      const r = hw + (10 + ph * 46) * g.k;
      ctx.globalAlpha = (1 - ph) * 0.9 * fadeOut;
      for (const side of [0, Math.PI]) {
        ctx.beginPath();
        ctx.arc(g.cx, cy, r, side - 0.42, side + 0.42);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  if (rv.recording) {
    const y = g.base - g.H - 26 * g.k;
    const pulse = 0.5 + 0.5 * Math.sin(time * 7);
    ctx.save();
    ctx.fillStyle = '#E5484D';
    ctx.globalAlpha = 0.35 + 0.65 * pulse;
    ctx.beginPath();
    ctx.arc(g.cx, y, 7 * g.k, 0, Math.PI * 2);
    ctx.fill();
    const ph = (time * 1.2) % 1;
    ctx.globalAlpha = (1 - ph) * 0.6;
    ctx.strokeStyle = '#E5484D';
    ctx.lineWidth = 2 * g.k;
    ctx.beginPath();
    ctx.arc(g.cx, y, (8 + ph * 16) * g.k, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

/** 물줄기 (재료 잔 입구 → 큰 잔 / 탁자) */
function drawStream(ctx, p, mainInfo, tableTop, color, time, dt) {
  const { st, dest, g0: g } = p;
  if (!(st.flow > 0.06) || !dest || dest === 'pending') return;
  const W = poseWorld(p.pose);
  const [lx, ly] = W(p.lip);
  const k = g.k;
  const vx = p.dir * (18 + 60 * st.flow) * k, G = 1500 * k;
  const intoMain = dest === 'main';
  const landY = intoMain ? mainInfo.surfaceAt(lx + vx * 0.12) : tableTop + 4;
  const T = Math.sqrt(Math.max(1, 2 * (landY - ly)) / G);
  const n = 14, w0 = (2.2 + 6 * st.flow) * k;
  const L = [], R = [];
  for (let i = 0; i <= n; i++) {
    const t = (T * i) / n;
    const x = lx + vx * t + Math.sin(time * 22 + i * 0.9) * 0.5 * (i / n);
    const y = ly + 0.5 * G * t * t;
    const ddx = vx, ddy = G * t + 1e-3, len = Math.hypot(ddx, ddy);
    const ww = w0 * (1 - 0.45 * (i / n)) * (i === 0 ? 0.8 : 1);
    L.push([x - (ddy / len) * ww, y + (ddx / len) * ww]);
    R.push([x + (ddy / len) * ww, y - (ddx / len) * ww]);
  }
  ctx.beginPath();
  L.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  for (let i = R.length - 1; i >= 0; i--) ctx.lineTo(R[i][0], R[i][1]);
  ctx.closePath();
  ctx.fillStyle = rgba(color, intoMain ? 0.95 : 0.8);
  ctx.fill();
  // 물줄기 위 반사 한 줄
  ctx.beginPath();
  for (let i = 1; i < n - 2; i++) { const t = (T * i) / n; const x = lx + vx * t - p.dir * w0 * 0.35, y = ly + 0.5 * G * t * t; i === 1 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // 떨어진 곳: 물보라 · 물결 · (탁자면) 물웅덩이
  const ex = lx + vx * T;
  if (Math.random() < dt * 40 * st.flow) {
    for (let j = 0; j < 2; j++) ST.drops.push({ x: ex, y: landY, vx: (Math.random() - 0.5) * 150 * k, vy: -(60 + Math.random() * 110) * k * st.flow, life: 0, color, r: (1.3 + Math.random() * 1.6) * k, floor: landY + 3 });
  }
  st.lastSplash += dt;
  if (st.lastSplash > 0.16) {
    st.lastSplash = 0;
    if (intoMain) ST.ripples.push({ x: ex, y: landY, life: 0, max: mainInfo.halfAt(landY) * 0.9 });
    else {
      const pd = ST.puddles.find((q) => Math.abs(q.x - ex) < 30 && q.life < 0.5);
      if (pd) { pd.rx = Math.min(pd.rx + 2.2 * k, 70 * k); pd.life = 0; } else ST.puddles.push({ x: ex, y: tableTop + 2, rx: 8 * k, life: 0, color });
    }
  }
  if (intoMain) ST.plume[p.r.id] = { x: ex, color, k: st.flow, t: 0 };
}

function drawPuddles(ctx, dt) {
  for (let i = ST.puddles.length - 1; i >= 0; i--) {
    const q = ST.puddles[i];
    q.life += dt;
    const a = clamp(1 - (q.life - 1.5) / 2.5, 0, 1);
    if (a <= 0) { ST.puddles.splice(i, 1); continue; }
    ctx.beginPath();
    ctx.ellipse(q.x, q.y, q.rx, q.rx * 0.16, 0, 0, Math.PI * 2);
    ctx.fillStyle = rgba(q.color, 0.55 * a);
    ctx.fill();
  }
}
function drawDrops(ctx, dt) {
  for (let i = ST.drops.length - 1; i >= 0; i--) {
    const d = ST.drops[i];
    d.life += dt;
    d.vy += 900 * dt;
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    if (d.life > 0.7 || (d.vy > 0 && d.y > d.floor)) { ST.drops.splice(i, 1); continue; }
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    ctx.fillStyle = rgba(d.color, 0.9);
    ctx.fill();
  }
}

// ══════════════════ 공통: 유리 · 물 ══════════════════
/** 잔의 로컬 좌표로 유리 외곽선을 그린다. 기울기는 withPose에서 적용한다. */
function drawGlassBody(ctx, g, S, strong) {
  const { cx } = g, top = S.top;
  const lw = (strong ? 2.8 : 2.4) * Math.min(1.4, g.k);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // 두꺼운 바닥 (유리 덩어리)
  ctx.beginPath();
  ctx.moveTo(cx - S.inRx, S.inBotC);
  ctx.ellipse(cx, S.inBotC, S.inRx, S.inRy, 0, Math.PI, 0, true);
  ctx.lineTo(cx + g.botW / 2 - S.wall * 0.3, S.sideBot);
  ctx.ellipse(cx, S.sideBot, g.botW / 2 - S.wall * 0.3, S.ryB, 0, 0, Math.PI);
  ctx.closePath();
  ctx.fillStyle = rgba(TH.ink, TH.dark ? 0.2 : 0.1);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx, S.inBotC, S.inRx, S.inRy, 0, 0, Math.PI);
  ctx.strokeStyle = rgba(TH.ink, 0.32);
  ctx.lineWidth = 1.3;
  ctx.stroke();
  // 유리 두께 (안쪽 선)
  ctx.beginPath();
  S.inner.slice(0, 15).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.moveTo(...S.inner[S.inner.length - 15]);
  S.inner.slice(S.inner.length - 15).forEach(([x, y]) => ctx.lineTo(x, y));
  ctx.strokeStyle = rgba(TH.ink, 0.22);
  ctx.lineWidth = 1.1;
  ctx.stroke();
  // 반사: 왼쪽 긴 선 + 짧은 선 (흰색 평평한 선)
  const hx = (f, d) => cx - halfOut(g, f) + d;
  ctx.strokeStyle = TH.dark ? 'rgba(255,255,255,0.34)' : 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 3 * g.k;
  ctx.beginPath();
  for (let i = 0; i <= 8; i++) { const f = 0.1 + (i / 8) * 0.62; const x = hx(f, 8 * g.k), y = lerp(top, S.sideBot, f); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  ctx.stroke();
  ctx.lineWidth = 2 * g.k;
  ctx.beginPath();
  ctx.moveTo(hx(0.78, 8 * g.k), lerp(top, S.sideBot, 0.78));
  ctx.lineTo(hx(0.84, 8 * g.k), lerp(top, S.sideBot, 0.84));
  ctx.stroke();
  // 입구를 가로지르는 선이 생기지 않도록 외곽선 경로를 열어 둔다.
  ctx.beginPath();
  S.outer.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.strokeStyle = TH.ink;
  ctx.lineWidth = lw;
  ctx.stroke();
  // 입구 타원: 뒤쪽 반은 옅게, 앞쪽 반은 진하게
  const rx = halfOut(g, 0), ry = rimRy(g);
  ctx.beginPath();
  ctx.ellipse(cx, top, rx, ry, 0, Math.PI, Math.PI * 2);
  ctx.strokeStyle = rgba(TH.ink, 0.55);
  ctx.lineWidth = lw * 0.75;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(cx, top, rx, ry, 0, 0, Math.PI);
  ctx.strokeStyle = TH.ink;
  ctx.lineWidth = lw;
  ctx.stroke();
}

/** 물 몸통: 수면(물결) 아래를 칠함. 이미 잔 안쪽으로 잘라 놓은 상태에서 부름 */
function waterBody(ctx, x0, x1, sy, bottom, amp, time, fill, dipAt = null) {
  ctx.beginPath();
  ctx.moveTo(x0, bottom);
  for (let x = x0; x <= x1 + 3; x += 3) ctx.lineTo(x, sy + surfaceWave(x, amp, time) + (dipAt ? dipAt(x) : 0));
  ctx.lineTo(x1 + 3, bottom);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
}
const surfaceWave = (x, amp, time) => amp * Math.sin(x * 0.085 + time * 4.5) * (0.6 + 0.4 * Math.sin(x * 0.03 - time * 1.7));
/** 위에서 살짝 보이는 수면 (평평한 밝은 타원) */
function surfaceDisk(ctx, cx, sy, rx, color, a) {
  if (rx < 2) return;
  ctx.beginPath();
  ctx.ellipse(cx, sy, rx, rx * 0.1, 0, 0, Math.PI * 2);
  ctx.fillStyle = rgba(mixHex(color, TH.dark ? '#000000' : '#FFFFFF', TH.dark ? 0.25 : 0.35), Math.min(1, a + 0.05));
  ctx.fill();
}

/**
 * 어두운 색의 LED도 구분할 수 있도록 색상과 밝기를 분리한다.
 * 가장 가까운 기준색에 밝기를 투명도로 적용하고 켜진 LED에 흰 테두리를 그린다.
 */
function ledDot(ctx, x, y, hex, r = 4, bases = []) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  const px = hex && hex !== '000000' ? rgbOf(hex) : null;
  if (!px) { ctx.fillStyle = rgba(TH.ink, 0.16); ctx.fill(); return; }
  const m = Math.max(...px);
  let base = null, best = Infinity;
  for (const b of bases) { // 밝기를 뺀 색 방향이 가장 비슷한 잔 색
    const c = rgbOf(b), cm = Math.max(...c) || 1;
    const d = c.reduce((s, v, i) => s + (v / cm - px[i] / m) ** 2, 0);
    if (d < best) { best = d; base = b; }
  }
  const alpha = base ? clamp(m / (Math.max(...rgbOf(base)) || 1), 0.15, 1) : clamp(m / 255, 0.15, 1);
  ctx.fillStyle = rgba(base ?? `#${hex}`, alpha);
  ctx.fill();
  if (alpha > 0.3) { ctx.strokeStyle = `rgba(255,255,255,${0.95 * alpha})`; ctx.lineWidth = 1.6; ctx.stroke(); }
}

/** 나무 막대 (톡 · 젓기) */
function drawStick(ctx, x0, y0, x1, y1, alpha, k = 1, color = WOOD) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;
  ctx.lineWidth = 5 * Math.min(1.5, k);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.restore();
}

// ══════════════════ 큰 잔의 색상 혼합 ══════════════════
// DW × DH 격자에 RGB 값을 저장하고 각 셀의 유속에 따라 색을 옮긴다.
// 막대로 저을 때는 막대 주변에, 흔들 때는 잔 내부에 소용돌이를 만든다.
// 중앙에서 위로, 양쪽 벽을 따라 아래로 흐르는 순환을 더한다.
// 확산 과정에서는 벽과 수면 바깥으로 색이 빠져나가지 않도록 한다.
// 렌더링할 때는 각 행의 너비를 해당 높이의 잔 내경에 맞춘다.
// pull은 격자 색상과 최종 혼합색 사이의 보간 비율이다.
const DW = 56, DH = 72, NY = 84; // 계산 칸 (가로 · 세로) · 그릴 때 세로 줄 수
const dyeNew = () => ({ a: new Float32Array(DW * DH * 3), b: new Float32Array(DW * DH * 3), rows: 0, key: '', first: '', count: 0,
  mixed: [128, 128, 128], pull: 0, flow: 0, moved: false, vort: [], vt: 0, sgn: 1, lastGx: null, cv: null, img: null, topHex: '#888888' });

/** 칸 사이 값을 부드럽게 읽기 (x: 0~DW-1, y: 0~top) */
function dyeAt(arr, x, y, top, out, o) {
  x = clamp(x, 0, DW - 1); y = clamp(y, 0, top);
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(DW - 1, x0 + 1), y1 = Math.min(top, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const i00 = (y0 * DW + x0) * 3, i10 = (y0 * DW + x1) * 3, i01 = (y1 * DW + x0) * 3, i11 = (y1 * DW + x1) * 3;
  for (let c = 0; c < 3; c++) {
    const a = arr[i00 + c] + (arr[i10 + c] - arr[i00 + c]) * fx, b = arr[i01 + c] + (arr[i11 + c] - arr[i01 + c]) * fx;
    out[o + c] = a + (b - a) * fy;
  }
}

/** 잔에 든 색이 바뀌면 맞춰 줌: 처음 · 비웠다 다시 = 층으로 새로 채움, 새 색을 부음 = 지금 보이는 대로 굳히고 그 위에 새 색.
 *  아직 한 번도 안 저었으면 매번 층 모양 그대로 다시 칠함 (붓는 동안 경계 높이가 늦게 정해져도 맞게) */
function dyeSync(D, layers, lo, colorAt, mixed, vis) {
  const key = layers.join(',');
  const rowsNow = clamp(Math.ceil((vis / 100) * DH), 0, DH);
  const fresh = layers[0] !== D.first || layers.length < D.count;
  if (key !== D.key) {
    if (fresh) { D.rows = 0; D.moved = false; }
    else if (D.moved) {
      if (D.pull > 0) { // 지금까지 섞여 보이던 색을 그대로 칸에 굳힘 → 새 층이 와도 아래 물이 다시 안 풀림
        const a = D.a, m = D.mixed, t = D.pull;
        for (let i = 0; i < a.length; i += 3) for (let c = 0; c < 3; c++) a[i + c] += (m[c] - a[i + c]) * t;
      }
      if (layers.length > D.count) { // 새 색이 붓기 시작한 높이부터 위는 새 색 (물 높이가 그림보다 먼저 오른 경우)
        const from = lo[lo.length - 1], col = colorAt(vis);
        for (let r = 0; r < D.rows; r++) if (((r + 0.5) * 100) / DH >= from) for (let i = 0; i < DW; i++) D.a.set(col, (r * DW + i) * 3);
      }
    }
    D.key = key; D.first = layers[0]; D.count = layers.length; D.mixed = mixed; D.pull = 0;
  }
  if (!D.moved) D.rows = 0;
  if (rowsNow > D.rows) { // 물이 올라온 만큼 그 높이 층 색으로 채움
    for (let r = D.rows; r < rowsNow; r++) {
      const col = colorAt(Math.min(vis - 0.01, ((r + 0.5) * 100) / DH));
      for (let i = 0; i < DW; i++) D.a.set(col, (r * DW + i) * 3);
    }
  }
  D.rows = rowsNow;
}

/** 흐름 한 번: 소용돌이 만들기 → 색 옮기기(이류) → 번지기(확산) */
function dyeStep(D, dtAll, P) {
  const H = D.rows;
  if (H < 3 || D.flow < 0.003) { D.vort.length = 0; D.lastGx = null; return; }
  const top = H - 1, Yt = H;
  D.moved = true;
  const steps = Math.max(1, Math.ceil(dtAll / 0.034)), dt = dtAll / steps;
  const vx = D.lastGx == null ? 0 : clamp((P.gx - D.lastGx) / Math.max(1e-3, dtAll), -60, 60);
  D.lastGx = P.gx;
  const tipRow = clamp(P.tipRow, 0, top);
  const shake = !!P.shake; // 흔들기 모드에서는 막대에 의한 유속을 제외한다.
  // 막대 뒤 소용돌이 (번갈아 반대 방향) + 가끔 막대 끝에서 큰 소용돌이(바닥 색을 끌어올림)
  D.vt -= dtAll;
  //   + 막대가 휘저어 놓은 물이 여기저기서 작게 맴돎(난류)
  if (D.flow > 0.25 && D.vt <= 0) {
    D.vt = 0.05 + Math.random() * 0.06;
    D.sgn = -D.sgn;
    const kind = Math.random();
    const atTip = !shake && kind < 0.25, loose = shake || kind > 0.75;
    D.vort.push({
      x: loose ? lerp(DW * 0.15, DW * 0.85, Math.random()) : P.gx - Math.sign(vx || 1) * (1 + Math.random() * 1.5),
      y: atTip ? tipRow + Math.random() * 2 : lerp(loose ? 1 : tipRow, top, Math.random()),
      g0: (D.sgn * (10 + Math.random() * 12) * D.flow * (loose ? 0.7 : 1)) / 0.43,
      c: atTip ? 3.5 + Math.random() * 2 : 2 + Math.random() * 2.6,
      age: 0, life: 1.2 + Math.random() * 1.4,
    });
    if (D.vort.length > 26) D.vort.shift();
  }
  const A = (0.2 * Yt * DW * D.flow) / (2 * Math.PI); // 찻잔 흐름 세기: 가운데 오르는 빠르기 ≈ 물 높이의 20%/초
  // 막대가 왼쪽 · 오른쪽으로 갈 때마다 물 전체가 그쪽으로 크게 한 바퀴씩 뒤집힘 (방향이 계속 바뀌어서 무늬가 고르지 않게 꼬임)
  const B = (0.4 * Yt * DW * D.flow * Math.cos(P.th)) / Math.PI;
  const kx2 = Math.PI / DW;
  const kx = (2 * Math.PI) / DW, ky = Math.PI / Yt;
  const out = new Float32Array(3);
  for (let s = 0; s < steps; s++) {
    for (let i = D.vort.length - 1; i >= 0; i--) {
      const q = D.vort[i];
      q.age += dt;
      if (q.age > q.life) { D.vort.splice(i, 1); continue; }
      q.g = q.g0 * (1 - q.age / q.life) ** 1.5;
      // 소용돌이도 물을 따라 떠다님
      q.x += A * Math.sin(kx * (q.x + 0.5)) * ky * Math.cos(ky * (q.y + 0.5)) * dt;
      q.y += -A * kx * Math.cos(kx * (q.x + 0.5)) * Math.sin(ky * (q.y + 0.5)) * dt;
    }
    const V = D.vort, a = D.a, b = D.b;
    for (let j = 0; j <= top; j++) {
      const sy = Math.sin(ky * (j + 0.5)), cy = Math.cos(ky * (j + 0.5));
      const along = clamp((j - tipRow) / Math.max(1, top - tipRow), 0, 1);
      const stickX = lerp(P.gx, P.gxS, along), below = clamp((j - tipRow + 2) / 2, 0, 1);
      for (let i = 0; i < DW; i++) {
        let u = A * Math.sin(kx * (i + 0.5)) * ky * cy + B * Math.sin(kx2 * (i + 0.5)) * ky * cy;
        let v = -A * kx * Math.cos(kx * (i + 0.5)) * sy - B * kx2 * Math.cos(kx2 * (i + 0.5)) * sy;
        if (below > 0 && !shake) u += vx * 0.35 * below * Math.exp(-(((i - stickX) / 2.6) ** 2)); // 막대 둘레 물이 막대를 따라감
        for (const q of V) {
          const dx = i - q.x, dy = j - q.y, r2 = dx * dx + dy * dy, cc = q.c * q.c;
          if (r2 > 9 * cc) continue;
          const f = (q.g * Math.exp(-r2 / cc)) / q.c;
          u -= dy * f; v += dx * f;
        }
        dyeAt(a, i - u * dt, j - v * dt, top, b, (j * DW + i) * 3);
      }
    }
    // 번지기 (벽 · 바닥 · 수면에서는 안 빠져나감)
    const kd = clamp((0.4 + 3.2 * D.flow) * dt, 0, 0.22);
    for (let j = 0; j <= top; j++) {
      const jd = Math.max(0, j - 1), ju = Math.min(top, j + 1);
      for (let i = 0; i < DW; i++) {
        const il = Math.max(0, i - 1), ir = Math.min(DW - 1, i + 1), o = (j * DW + i) * 3;
        for (let c = 0; c < 3; c++) {
          a[o + c] = b[o + c] + kd * (b[(j * DW + il) * 3 + c] + b[(j * DW + ir) * 3 + c] + b[(jd * DW + i) * 3 + c] + b[(ju * DW + i) * 3 + c] - 4 * b[o + c]);
        }
      }
    }
  }
}

/** 칸을 잔 모양에 맞춰 펴서 그림 (줄마다 그 높이의 잔 폭에 맞춤 → 부드럽게 늘려 그림) */
function dyeDraw(ctx, D, G, alpha) {
  if (!D.cv) {
    D.cv = document.createElement('canvas');
    D.cv.width = DW; D.cv.height = NY;
    D.img = D.cv.getContext('2d').createImageData(DW, NY);
  }
  const top = Math.max(0, D.rows - 1), px = D.img.data, m = D.mixed, t = D.pull, out = new Float32Array(3);
  for (let j = 0; j < NY; j++) {
    const y = lerp(G.y0, G.y1, (j + 0.5) / NY);
    const gy = (G.lvOfY(Math.max(y, G.wy)) / 100) * DH - 0.5;
    const hw = Math.max(4, y < G.wy ? G.hwS : G.hwAt(y));
    for (let i = 0; i < DW; i++) {
      const x = lerp(G.L, G.R, (i + 0.5) / DW);
      dyeAt(D.a, (((x - G.cx) / hw + 1) / 2) * DW - 0.5, gy, top, out, 0);
      const o = (j * DW + i) * 4;
      for (let c = 0; c < 3; c++) px[o + c] = out[c] + (m[c] - out[c]) * t;
      px[o + 3] = 255 * alpha;
    }
  }
  D.cv.getContext('2d').putImageData(D.img, 0, 0);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(D.cv, G.L, G.y0, G.R - G.L, G.y1 - G.y0);
  ctx.restore();
  // 맨 위 물 색 (위에서 본 수면에 씀)
  const s = [0, 0, 0];
  for (let i = 0; i < DW; i++) for (let c = 0; c < 3; c++) s[c] += D.a[(top * DW + i) * 3 + c] / DW;
  D.topHex = '#' + s.map((v, c) => Math.round(clamp(v + (m[c] - v) * t, 0, 255)).toString(16).padStart(2, '0')).join('');
}

// ══════════════════ 큰 잔 ══════════════════
function drawMainCup(ctx, g, S, snap, cfg, clock, px, colorOf, plans, dt) {
  const time = clock.time;
  const m = snap.main;
  const parts = m.parts;
  const complete = snap.phase === 'complete';
  const SI = m.level > 3 ? ST.shakeI : 0; // 흔드는 세기 (drawTable에서 계산, 0~1)
  // 지금 붓고 있는 잔(아직 parts에 없음)도 층으로
  const incoming = plans.filter((p) => p.dest === 'main' && p.streaming && !parts.includes(p.r.id) && ST.pourFrom[p.r.id] !== undefined).map((p) => p.r.id);
  const layers = [...parts, ...incoming];
  // 혼합 비율(0~1)은 같은 층 구성에서 도달한 최댓값을 유지한다.
  // 흔들기 횟수가 초기화돼도 색은 유지하고, 새 층이 생기면 다시 계산한다.
  const mixKey = layers.join(',');
  const shakes = snap.shake.count;
  if (ST.mixKey !== mixKey) { ST.mixKey = mixKey; ST.mixMax = 0; ST.mixK = 0; ST.mixBase = shakes; }
  if (shakes < ST.mixBase) ST.mixBase = shakes;
  ST.mixMax = Math.max(ST.mixMax, complete || snap.phase === 'done' ? 1 : clamp((shakes - ST.mixBase) / cfg.SHAKE_TO_MIX, 0, 1));
  ST.mixK = approach(ST.mixK, ST.mixMax, 1.6, dt);
  ST.swirl += dt * (0.25 + 3.2 * SI + (complete ? 0.6 : 0));
  const vis = ST.mainVis;
  const wy = levelY(S, vis);
  const inBot = S.inBot;
  const cx = g.cx;
  const hwAt = (y) => (y >= S.inBotC ? S.inRx * Math.sqrt(Math.max(0, 1 - ((y - S.inBotC) / S.inRy) ** 2)) : S.halfIn(y));

  // 수면: 물결 + 흔드는 동안 좌우로 출렁임(잔이 가는 반대쪽이 올라감) + 물줄기가 떨어지는 곳이 출렁임
  const hwS = hwAt(wy);
  const depth = clamp((inBot - wy) / (40 * g.k), 0, 1);
  const slope = -0.26 * SI * depth * Math.cos(ST.shakePh); // 수면 기울기 (흔드는 박자에 맞춰 좌우로)
  const dip = 0;
  const streams = Object.values(ST.plume).filter((q) => q.t < 0.25);
  const dipAt = (x) => {
    let d = slope * (x - cx) + 2 * g.k * SI * depth * Math.sin(ST.shakePh * 2 + (x - cx) * 0.05);
    for (const q of streams) d += 3 * g.k * q.k * Math.exp(-(((x - q.x) / (14 * g.k)) ** 2)) * Math.sin(time * 30);
    return d;
  };
  const amp = (1 + Math.min(3, Math.abs(m.rate) * 0.08) + 2.2 * SI) * Math.min(1.5, g.k);
  const surfaceAt = (x) => wy + surfaceWave(x, amp, time) + dipAt(x);

  if (vis > 0.3) {
    ctx.save();
    pathOf(ctx, S.inner);
    ctx.clip();
    waterBody(ctx, cx - hwS - 6, cx + hwS + 6, wy, inBot + 4, amp, time, null, dipAt);
    ctx.clip();
    const L = cx - g.topW, R = cx + g.topW;
    if (!layers.length) {
      ST.dye = null;
      ctx.fillStyle = rgba(TH.water, 0.55);
      ctx.fillRect(L, wy - 30, R - L, inBot - wy + 40);
    } else {
      // 먼저 부은 색부터 아래층에 배치하고 혼합 진행률에 따라 이류와 확산을 적용한다.
      const n = layers.length;
      const lo = layers.map((id, i) => (i === 0 ? 0 : ST.pourFrom[id] ?? (vis * i) / n));
      for (let i = 1; i < n; i++) lo[i] = clamp(lo[i], lo[i - 1] + 2, Math.max(lo[i - 1] + 2, vis - 1));
      const rgbs = layers.map((id) => rgbOf(colorOf(id)));
      const colorAt = (lv) => { let i = 0; while (i + 1 < n && lo[i + 1] <= lv) i++; return rgbs[i]; };
      const lvOfY = (y) => ((inBot - y) / (inBot - S.lvTop)) * 100;
      const D = (ST.dye ||= dyeNew());
      dyeSync(D, layers, lo, colorAt, rgbOf(mixHexOf(layers.map(colorOf))), vis);
      D.flow = approach(D.flow, SI, SI > D.flow ? 3 : 0.45, dt); // 흔들기를 멈춰도 물은 천천히 멈춤
      dyeStep(D, dt, { shake: true, tipRow: 0, th: ST.shakePh, gx: DW / 2 - 0.5, gxS: DW / 2 - 0.5 }); // 출렁일 때마다 물 전체가 좌우로 뒤집힘 + 여기저기 소용돌이
      D.pull = ST.mixK * ST.mixK; // 흔든 만큼 '섞인 한 색' 쪽으로 (흐름이 만든 무늬는 처음엔 그대로 보이고, 다 흔들면 한 색)
      dyeDraw(ctx, D, { L, R, y0: wy - 12 * g.k, y1: inBot + 4, wy, cx, hwAt, lvOfY, hwS }, complete ? 0.95 : 0.93);
      // 섞일수록 위는 조금 밝고 아래는 조금 깊게 (완성 땐 천천히 일렁이는 빛)
      const shade = D.pull;
      const grad = ctx.createLinearGradient(0, inBot, 0, wy);
      grad.addColorStop(0, `rgba(0,0,0,${0.12 * shade})`);
      grad.addColorStop(0.55, 'rgba(0,0,0,0)');
      grad.addColorStop(1, `rgba(255,255,255,${0.1 * shade})`);
      ctx.fillStyle = grad;
      ctx.fillRect(L, wy - 40, R - L, inBot - wy + 50);
      if (complete) {
        const shine = 0.06 + 0.04 * Math.sin(time * 0.9);
        const gy = lerp(wy, inBot, 0.35 + 0.1 * Math.sin(time * 0.5));
        const lg = ctx.createLinearGradient(0, gy - 30 * g.k, 0, gy + 30 * g.k);
        lg.addColorStop(0, 'rgba(255,255,255,0)'); lg.addColorStop(0.5, `rgba(255,255,255,${shine})`); lg.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = lg;
        ctx.fillRect(L, gy - 30 * g.k, R - L, 60 * g.k);
      } else {
        // 아직 안 섞인 소리 = 먹먹한 물 (흔들수록 걷힘)
        const veil = 0.5 * (1 - ST.mixK);
        if (veil > 0.01) { ctx.fillStyle = rgba(TH.dark ? '#FFFFFF' : TH.ink, veil * (TH.dark ? 0.6 : 0.5)); ctx.fillRect(L, wy - 30, R - L, inBot - wy + 40); }
      }
    }
    // 물줄기가 떨어지는 곳: 그 색이 물속으로 번져 내려감
    for (const [id, q] of Object.entries(ST.plume)) {
      q.t += dt;
      const fade = clamp(1 - q.t / 0.9, 0, 1);
      if (fade <= 0) { delete ST.plume[id]; continue; }
      for (let i = 0; i < 6; i++) {
        const y = wy + ((i + 1) / 7) * (inBot - wy) * 0.75;
        const x = q.x + Math.sin(time * 3 + i * 1.3) * 7 * g.k + (cx - q.x) * (i / 7) * 0.5;
        ctx.beginPath();
        ctx.arc(x, y, (5 + i * 3.2) * g.k * (0.5 + q.k * 0.5), 0, Math.PI * 2);
        ctx.fillStyle = rgba(q.color, (0.55 - i * 0.07) * fade);
        ctx.fill();
      }
    }
    // 기포 (흔드는 동안 살짝 흔들리며 올라감)
    if (SI > 0.3 && Math.random() < dt * 18 * SI) ST.bubbles.push({ th: Math.random() * Math.PI * 2, y: inBot - 6, r: (1.5 + Math.random() * 2) * g.k, v: (30 + Math.random() * 30) * g.k });
    for (let i = ST.bubbles.length - 1; i >= 0; i--) {
      const b = ST.bubbles[i];
      b.th += dt * 0.8;
      b.y -= b.v * dt;
      if (b.y < wy + 3) { ST.bubbles.splice(i, 1); continue; }
      const x = cx + hwAt(b.y) * 0.6 * Math.sin(b.th) + 3 * g.k * Math.sin(b.y * 0.08);
      ctx.beginPath();
      ctx.arc(x, b.y, b.r, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.restore();

    // 위에서 본 수면: 맨 위 층 색이 흔든 만큼 섞인 색으로 (완성이면 섞인 색)
    const topColor = layers.length && ST.dye ? ST.dye.topHex : TH.water; // 맨 위 물의 색 (흐름 그대로)
    ctx.save();
    pathOf(ctx, S.inner);
    ctx.clip();
    surfaceDisk(ctx, cx, wy - dip * 0.22, hwS, topColor, layers.length ? 0.93 : 0.55);
    // 흔드는 동안 벽에 부딪힌 물이 수면에 작은 물결을 만듦 (출렁이는 쪽 벽 가까이)
    if (SI > 0.3) {
      ST.rippleT -= dt;
      if (ST.rippleT <= 0) { ST.rippleT = 0.16; ST.ripples.push({ x: cx + hwS * (Math.cos(ST.shakePh) > 0 ? -1 : 1) * (0.55 + 0.3 * Math.random()), max: 14 * g.k, life: 0 }); }
    }
    // 물줄기가 만든 물결
    for (let i = ST.ripples.length - 1; i >= 0; i--) {
      const q = ST.ripples[i];
      q.life += dt;
      if (q.life > 0.8) { ST.ripples.splice(i, 1); continue; }
      const u = q.life / 0.8;
      ctx.beginPath();
      ctx.ellipse(q.x, surfaceAt(q.x), Math.max(1, q.max * u), Math.max(1, q.max * u * 0.1), 0, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255,255,255,${0.75 * (1 - u)})`;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    ctx.restore();
  }

  drawGlassBody(ctx, g, S, true);

  // 큰 잔 LED (세로, 아래부터)
  const n = cfg.MAIN_LED_COUNT, x = g.cx + halfOut(g, 0.45) + 18 * g.k;
  for (let i = 0; i < n; i++) {
    const y = g.base - 10 - (i / (n - 1)) * (g.H - 24);
    ledDot(ctx, x, y, px?.slice(i * 6, i * 6 + 6), 3.4 * g.k, cfg.ROLES.map((r) => colorOf(r.id)));
  }
  return { surfaceAt: (x) => (vis > 0.3 ? surfaceAt(x) : S.inBot - 2), halfAt: hwAt };
}

// ── 완성 때 떠오르는 음표 (그린 모양) ──
function noteShape(ctx, x, y, s, color) {
  ctx.fillStyle = color;
  ctx.strokeStyle = TH.ink;
  ctx.lineWidth = 1.6 * s;
  ctx.beginPath();
  ctx.ellipse(x, y, 4.2 * s, 3 * s, -0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 1.2 * s;
  ctx.stroke();
  ctx.lineWidth = 1.6 * s;
  ctx.beginPath();
  ctx.moveTo(x + 3.8 * s, y - 1 * s);
  ctx.lineTo(x + 3.8 * s, y - 15 * s);
  ctx.quadraticCurveTo(x + 9 * s, y - 11 * s, x + 8 * s, y - 6 * s);
  ctx.stroke();
}
function drawNotes(ctx, dt, snap, g, colorOf) {
  const notes = ST.notes;
  if (snap.phase === 'complete' && Math.random() < dt * 5) {
    const parts = snap.main.parts;
    const id = parts[Math.floor(Math.random() * parts.length)];
    notes.push({ x: g.cx + (Math.random() - 0.5) * g.topW * 0.6, y: g.base - g.H - 10, vy: 26 + Math.random() * 16, life: 0, ph: Math.random() * 6, color: id ? colorOf(id) : '#fff', s: (0.9 + Math.random() * 0.4) * g.k });
  }
  const minY = 18;
  for (let i = notes.length - 1; i >= 0; i--) {
    const p = notes[i];
    p.life += dt;
    p.y -= p.vy * dt;
    if (p.y < minY || (p.max && p.life > p.max)) { notes.splice(i, 1); continue; }
    ctx.globalAlpha = Math.min(1, (p.y - minY) / 30, p.life / 0.3, p.max ? (p.max - p.life) / 0.35 : 1);
    noteShape(ctx, p.x + Math.sin(p.life * 2.6 + p.ph) * 9, p.y, p.s, p.color);
  }
  ctx.globalAlpha = 1;
}

function drawNotice(ctx, w, snap) {
  const nt = snap.notice;
  if (!nt) return;
  ctx.globalAlpha = clamp((nt.until - snap.t) / 0.5, 0, 1);
  ctx.font = '700 15px "GothicA1", "Malgun Gothic", sans-serif';
  const tw = ctx.measureText(nt.text).width + 36;
  const x = w / 2 - tw / 2, y = 10;
  ctx.fillStyle = TH.ink;
  ctx.fillRect(x, y, tw, 34);
  ctx.fillStyle = TH.dark ? '#000' : '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(nt.text, w / 2, y + 17.5);
  ctx.globalAlpha = 1;
  ctx.textBaseline = 'alphabetic';
}
