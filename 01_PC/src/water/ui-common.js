// ─────────────────────────────────────────────────────────────
// 화면 공통 문자열 처리
// HTML 이스케이프, 한글 조사 선택, 텍스트 및 마크업 변경 감지
// ─────────────────────────────────────────────────────────────
export const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** 받침이 있으면 a, 없으면 b (을/를, 이/가 …) */
export const josa = (word, a, b) => { const c = String(word).trim().slice(-1).charCodeAt(0); return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? a : b; };
/** '으로/로': 받침이 없거나 ㄹ 받침이면 '로' */
export const ro = (w) => { const c = String(w).trim().slice(-1).charCodeAt(0) - 0xac00; return c < 0 || c > 11171 || c % 28 === 0 || c % 28 === 8 ? '로' : '으로'; };
export const listKo = (words) => words.join(', ');
export const setText = (el, v) => { if (el && el.textContent !== v) el.textContent = v; };
export const setHTML = (el, v) => { if (el && el.dataset.k !== v) { el.innerHTML = v; el.dataset.k = v; } };
