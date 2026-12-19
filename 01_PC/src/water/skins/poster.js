// ─────────────────────────────────────────────────────────────
// 장르 및 악기 선택 화면
// 장르별 색상과 글꼴은 poster-styles.js의 설정을 읽는다.
//
// 장르 이름을 ROWS 순으로 배치하고 줄마다 글자 크기를 조절한다.
// 글꼴 로딩이 끝나거나 화면 크기가 바뀌면 줄 너비를 다시 계산한다.
// 악기 선택 화면은 슬롯마다 악기 목록과 현재 선택값을 표시한다.
//
// 장르명에는 원본 글꼴을, 본문에는 크기를 보정한 글꼴을 쓴다.
// 본문용 글꼴 이름에는 ' T'를 붙인다.
// size-adjust에 맞춰 METRIC을 보정해 기준선과 줄 높이를 유지한다.
// 장르 선택 전에는 GothicA1을 기본 글꼴로 사용한다.
// 캔버스의 잔과 수면에는 망점 효과를 적용한다.
import { esc, josa, listKo, ro, setText } from '../ui-common.js';
import { slotLabel } from '../cups.js';
import * as side from '../view.js';
import { POSTER, posterOf, onMark } from './poster-styles.js';
import { icon } from '../icons.js';

// 장르 표시 순서. 목록에 없는 장르는 마지막 줄에 추가한다.
const ROWS = [['ballad', 'kpop', 'hiphop', 'rock'], ['electronic', 'jazz', 'gugak', 'trot'], ['citypop', 'lofi', 'classical', 'bossa']];
const bars = '<span class="bars" aria-hidden="true"><i></i><i></i><i></i></span>';
const fontStack = (p) => `'${p.font}', 'GothicA1', 'Malgun Gothic', sans-serif`;
const BODY = "'GothicA1', 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif";
/** 화면 글자 전체에 쓰는 장르 글씨체: 크기를 fs만큼 맞춘 'XX T' (없는 글자 · 기호는 고딕 A1로) */
const textStack = (p) => `'${p.font} T', ${BODY}`;
/** 고딕 A1의 글자 위 · 아래 · 줄 간격 (글자 크기에 대한 비율). water.css의 GothicA1 @font-face와 같은 값 */
const METRIC = { ascent: 0.8, descent: 0.2, gap: 0.25 };
/** size-adjust가 메트릭에도 적용되므로 각 값을 fs로 나눈다. */
const metricCss = (fs) => Object.entries({ 'ascent-override': METRIC.ascent, 'descent-override': METRIC.descent, 'line-gap-override': METRIC.gap }).map(([k, v]) => `${k}: ${((v / fs) * 100).toFixed(2)}%;`).join(' ');
(function textFaces() {
  if (typeof document === 'undefined' || document.getElementById('text-faces')) return;
  const seen = new Set();
  const css = Object.values(POSTER).filter((p) => !seen.has(p.font) && seen.add(p.font)).map((p) => `@font-face { font-family: '${p.font} T'; src: url('assets/fonts/${p.file ?? p.font}-subset.woff') format('woff'); size-adjust: ${Math.round(p.fs * 100)}%; ${metricCss(Math.round(p.fs * 100) / 100)} font-display: block; }`).join(' ');
  const el = Object.assign(document.createElement('style'), { id: 'text-faces', textContent: css });
  document.head.append(el);
})();
/** a를 t만큼, b를 나머지만큼 섞은 색 */
const mix = (a, b, t) => {
  const A = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const B = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `#${A.map((v, i) => Math.round(v * t + B[i] * (1 - t)).toString(16).padStart(2, '0')).join('')}`;
};

// 리소 인쇄 망점: 캔버스에 이미 칠한 곳(물 · 잔 · LED)에만 점을 찍음. 종이(빈 곳)에는 안 찍힘
let dots = { key: '', pat: null };
function halftone(ctx, w, h, ink, dark) {
  const dpr = ctx.getTransform().a || 1;
  const key = `${ink}|${dark}|${dpr}`;
  if (dots.key !== key) {
    const S = 7;
    const c = document.createElement('canvas');
    c.width = c.height = Math.round(S * dpr);
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    g.fillStyle = ink;
    g.globalAlpha = dark ? 0.34 : 0.24;
    g.beginPath();
    g.arc(S / 2, S / 2, 1.25, 0, Math.PI * 2);
    g.fill();
    const pat = ctx.createPattern(c, 'repeat');
    pat.setTransform?.(new DOMMatrix([1 / dpr, 0, 0, 1 / dpr, 0, 0]));
    dots = { key, pat };
  }
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = dots.pat;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}
const view = {
  ...side,
  drawTable(ctx, size, snap, opts) {
    const lay = side.drawTable(ctx, size, snap, opts);
    halftone(ctx, size.w, size.h, opts.theme.ink, opts.theme.dark);
    return lay;
  },
};

export const poster = {
  view,
  /** body에 적용할 색상 및 글꼴 변수 */
  look(ui) {
    const p = posterOf(ui.cfg.GENRE);
    return {
      dark: !!p.dark,
      vars: {
        '--wall': p.paper, '--table': p.paper, '--ink': p.ink, '--dim': p.ink, '--warn': p.ink,
        '--accent': p.accent, '--mark': p.mark, '--on-mark': onMark(p), '--gfont': fontStack(p), '--gfs': String(p.fs),
        '--tfont': ui.app.fontOn ? textStack(p) : BODY, // 장르를 누른 뒤에만 화면 전체가 그 글씨체
      },
    };
  },
  /** 탁자 캔버스: 탁자 띠는 칠하지 않음 (종이 그대로, 선은 CSS) */
  theme(ui) {
    const p = posterOf(ui.cfg.GENRE);
    return { table: 'transparent', ink: p.ink, water: mix(p.ink, p.paper, 0.26), dark: !!p.dark };
  },

  // 장르 선택 화면
  renderGenre(ui, el) {
    const listed = ROWS.flat();
    const rows = ROWS.map((r) => r.filter((id) => ui.GENRES[id]));
    const extra = ui.GENRE_ORDER.filter((id) => !listed.includes(id));
    if (extra.length) rows[rows.length - 1].push(...extra);
    el.innerHTML = `<div class="ask"><h1 class="title">어떤 음악을 담아 볼까요?</h1><p class="lede">이름을 누르면 맛보기 소리가 나와요.</p></div>
      <div id="c-lineup" class="c-lineup">${rows.map((r, i) => `<div class="c-row" data-row="${i}">${r.map((id) => {
        const p = posterOf(id);
        return `<button class="c-name" type="button" data-genre="${id}" aria-pressed="false" style="font-family:${esc(fontStack(p))};--fs:${p.fs}">${esc(ui.GENRES[id].name)}</button>`;
      }).join('')}</div>`).join('')}</div>
      <div class="c-sel">
        <div class="c-sel-t"><p id="c-sel-name" class="c-sel-name"></p><p id="c-sel-line" class="c-sel-line"></p><p id="c-sel-desc" class="c-sel-desc"></p></div>
        <button id="c-go" class="cta" type="button"></button>
      </div>`;
    el.querySelectorAll('.c-name').forEach((b) => { b.onclick = () => { ui.app.cTapped = true; ui.chooseGenre(b.dataset.genre, { stay: true }); }; });
    el.querySelector('#c-go').onclick = () => ui.show('pick');
    ui.app.cTapped = false;
    this.genreChanged(ui);
    // 글씨체가 다 들어온 다음, 그리고 화면 크기가 바뀔 때마다 한 줄에 맞춤
    const fonts = [...new Set(rows.flat().map((id) => posterOf(id).font))];
    Promise.all(fonts.map((f) => document.fonts.load(`64px '${f}'`, '가').catch(() => null))).then(() => this.fit());
    this.sizer?.disconnect();
    this.sizer = new ResizeObserver(() => this.fit());
    this.sizer.observe(el.querySelector('#c-lineup'));
  },
  /** 줄마다 이름 넷이 화면 너비에 들어가게, 세 줄이 높이에 들어가게 글자 크기를 줄임 */
  fit() {
    const lineup = document.querySelector('#c-lineup');
    if (!lineup || !lineup.offsetParent) return;
    lineup.style.setProperty('--vfit', '1');
    for (const row of lineup.querySelectorAll('.c-row')) {
      row.style.setProperty('--fit', '1');
      const names = [...row.children];
      const gap = parseFloat(getComputedStyle(row).columnGap) || 24;
      const total = names.reduce((s, b) => s + b.offsetWidth, 0);
      const room = row.clientWidth - gap * (names.length - 1);
      if (total > room) row.style.setProperty('--fit', (room / total).toFixed(3));
    }
    if (lineup.scrollHeight > lineup.clientHeight + 1) lineup.style.setProperty('--vfit', (lineup.clientHeight / lineup.scrollHeight).toFixed(3));
  },
  genreChanged(ui) {
    const g = ui.genre();
    const id = ui.cfg.GENRE;
    document.querySelectorAll('.c-name').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.genre === id)));
    setText(document.querySelector('#c-sel-name'), g.name);
    setText(document.querySelector('#c-sel-line'), g.line);
    const fam = listKo(ui.cfg.ROLES.map((c) => c.family));
    const n = ['', '한', '두', '세', '네'][g.cups.length] ?? g.cups.length;
    setText(document.querySelector('#c-sel-desc'), ui.cfg.FINAL_VOCAL ? `${fam} ${n} 잔에 ${g.vocal.name}${josa(g.vocal.name, '을', '를')} 더해요.` : `${fam} ${n} 잔으로 한 곡을 만들어요.`); // FINAL_VOCAL에 따라 설명 문구 선택
    setText(document.querySelector('#c-go'), `${g.name}${ro(g.name)} 시작`);
    this.fit();
  },

  // 악기 선택 화면
  renderPick(ui, el) {
    const g = ui.genre();
    el.innerHTML = `<div class="c-head"><div class="ask"><h1 class="title">잔마다 넣을 악기를 골라 주세요</h1><p class="lede">누르면 미리 들을 수 있어요.</p></div><p class="c-tag">${esc(g.name)}</p></div>
      <div class="c-cols" style="--n:${ui.cfg.ROLES.length}">${ui.cfg.ROLES.map((c) => `<div class="c-col" data-cup="${c.id}" style="--c:${c.color}">
        <div class="c-ch"><h2>${esc(c.family)}</h2><span><i></i>${esc(slotLabel(ui.cfg, c.id))}</span></div>
        <div class="c-opts" role="radiogroup" aria-label="${esc(c.family)}">${c.variants.map((v) => `<button class="c-opt" type="button" role="radio" data-v="${v.id}" aria-checked="false"><span class="c-opt-t"><b><span>${esc(v.name)}</span>${bars}</b><span class="c-feel">${esc(v.feel)}</span></span><span class="c-opt-ic">${icon(v.icon)}</span></button>`).join('')}</div>
      </div>`).join('')}</div>
      <div class="c-foot">
        <p id="c-sum" class="c-sum"></p>
        <button id="c-make" class="cta c-make" type="button">음악 만들기</button>
      </div>`;
    el.querySelectorAll('.c-opt').forEach((b) => { b.onclick = () => ui.pickVariant(b.closest('.c-col').dataset.cup, b.dataset.v); });
    el.querySelector('#c-make').onclick = () => ui.placeOrder();
    this.updatePick(ui);
  },
  updatePick(ui) {
    const { app, cfg } = ui;
    for (const col of document.querySelectorAll('.c-col')) {
      const cup = col.dataset.cup;
      col.querySelectorAll('.c-opt').forEach((b) => {
        const on = b.dataset.v === app.picks[cup];
        if (b.getAttribute('aria-checked') !== String(on)) b.setAttribute('aria-checked', String(on));
        b.classList.toggle('playing', ui.isPlaying(cup, b.dataset.v));
      });
    }
    const g = ui.genre();
    const names = cfg.ROLES.map((c) => ui.variantOf(c.id).name);
    setText(document.querySelector('#c-sum'), ui.cfg.FINAL_VOCAL ? `${listKo(names)}에 ${g.vocal.name}${josa(g.vocal.name, '을', '를')} 더해 한 곡을 만들어요.` : `${listKo(names)}${ro(listKo(names))} 한 곡을 만들어요.`);
  },
};
