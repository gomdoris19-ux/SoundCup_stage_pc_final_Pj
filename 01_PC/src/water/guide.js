// 장르별 녹음 예시
// 악기 역할에 따라 박자, 베이스, 가락 중 하나를 선택한다.
//
// 박자     낮은 타격과 높은 타격을 장르별 리듬으로 배치한다.
// 베이스   타격 시점에 해당 마디의 베이스 음을 배정한다.
// 가락     으뜸음 기준의 음정을 장르 음계에 맞춘다.
//
// 예시 악보도 녹음과 같은 fitToLoop, renderLoop를 거친다.
// 박자 단위는 장르의 BPM과 SUBDIV로 계산한다.
import { fitToLoop, renderLoop, render } from './midi.js';

const NAMES = ['도', '도#', '레', '레#', '미', '파', '파#', '솔', '솔#', '라', '라#', '시'];
const FLATS = ['도', '레♭', '레', '미♭', '미', '파', '솔♭', '솔', '라♭', '라', '시♭', '시'];
/** 고정 도 (C = 도). flat이면 ♭으로 (F장조 · C단조처럼 ♭ 조) */
export const noteName = (m, flat = false) => (flat ? FLATS : NAMES)[((m % 12) + 12) % 12];
const flatKey = (k) => !!k && (k.tonic === 5 || (k.tonic === 0 && k.scale.includes(3)));

// 장르마다: drum = 한 마디 리듬 (K 쿵 · C 짝 · . 쉼, 칸 = 박 ÷ SUBDIV), bass = 베이스 잔 리듬,
//           mel = 두 마디 가락 [시작 칸, 길이 칸, 으뜸음에서 반음], tip = 장르 요령 한 줄, call = 리듬을 입으로
export const GUIDE = {
  gugak: {
    drum: 'K..C.CK..CCC', bass: 'K.....K..C..', call: '덩 – 기덕 쿵 – 더러러러',
    mel: [[0, 3, 0], [3, 2, 3], [5, 1, 5], [6, 6, 7], [12, 3, 5], [15, 3, 3], [18, 6, 0]],
    tip: '한 박을 셋으로 나눠 굴리듯 (굿거리). 가락은 라 · 도 · 레 · 미 · 솔 다섯 음이면 충분해요.',
  },
  ballad: {
    drum: 'K..KC...', bass: 'K...K...', call: '쿵 – 쿵짝 –',
    mel: [[0, 2, 4], [2, 2, 7], [4, 3, 9], [7, 1, 7], [8, 4, 4], [12, 2, 2], [14, 2, 0]],
    tip: '느리게, 한 음을 길게 끌어 주세요. 숨 쉬듯 "라~ 라라~".',
  },
  electronic: {
    drum: 'K...C...K.K.C...', bass: 'K.K.K.K.K.K.K.C.', call: '쿵 짝 쿵쿵 짝',
    mel: [[0, 3, 7], [3, 3, 5], [6, 2, 3], [8, 6, 0], [16, 3, 7], [19, 3, 10], [22, 2, 7], [24, 8, 3]],
    tip: '빠르고 일정하게. 기계처럼 똑같은 간격이 잘 어울려요.',
  },
  jazz: {
    drum: 'K.CC.CK.CC.C', bass: 'K..K..K..C..', call: '둥 – 다둥 – 다둥',
    mel: [[0, 2, 4], [2, 1, 2], [3, 3, 0], [6, 6, -3], [12, 3, -1], [15, 3, 2], [18, 6, 0]],
    tip: '튀듯이 "둥 다둥" (스윙). 가락은 "두비 두바"처럼 짧게 끊어도 좋아요.',
  },
  hiphop: {
    drum: 'K...C..K..K.C...', bass: 'K......K..K.....', call: '붐 – 탁 – 붐붐 탁',
    mel: [[0, 2, 3], [2, 2, 0], [4, 4, -2], [10, 2, -5], [12, 4, -2], [16, 2, 0], [18, 2, 3], [20, 4, 5], [26, 2, 3], [28, 4, 0]],
    tip: '묵직하게 "붐 · 탁". 쉬는 칸을 살려야 멋있어요.',
  },
  rock: {
    drum: 'K.C.KKC.', bass: 'KKKKKKCK', call: '쿵 짝 쿵쿵 짝',
    mel: [[0, 2, 3], [2, 2, 5], [4, 3, 7], [7, 1, 5], [8, 2, 3], [10, 2, 0], [12, 4, -2]],
    tip: '세게! 손뼉도 목소리도 힘 있게.',
  },
  classical: {
    drum: 'K...K.C.', bass: 'K...K...', call: '둥 – – 둥 짠',
    mel: [[0, 2, 7], [2, 2, 5], [4, 2, 4], [6, 2, 2], [8, 4, 0], [12, 2, 2], [14, 2, 4]],
    tip: '부드럽고 길게, 한 음 한 음 또박또박. 세게보다 곱게.',
  },
  citypop: {
    drum: 'K...C..KK...C...', bass: 'K..K..C.K..K..C.', call: '쿵 짝 – 쿵쿵 짝',
    mel: [[0, 3, 0], [3, 3, 4], [6, 2, 5], [8, 6, 4], [14, 2, 2], [16, 3, 2], [19, 3, 0], [22, 2, -1], [24, 8, -5]],
    tip: '가볍게 통통 튀게. 가락은 밝게 "빠빠빠~".',
  },
  lofi: {
    drum: 'K....C.K..K.C...', bass: 'K.......K.......', call: '쿵 – 탁 쿵 – 쿵 탁',
    mel: [[0, 4, 4], [6, 2, 2], [8, 8, 0], [16, 4, 2], [22, 2, -1], [24, 8, -5]],
    tip: '느슨하게, 작게 흥얼거리듯. 조금 늘어져도 괜찮아요.',
  },
  trot: {
    drum: 'K.C.K.C.', bass: 'K.C.K.C.', call: '쿵짝 쿵짝',
    mel: [[0, 3, 7], [3, 1, 5], [4, 2, 3], [6, 2, 0], [8, 4, 5], [12, 2, 3], [14, 2, 2]],
    tip: '"쿵짝 쿵짝" 두 박. 가락은 구성지게 꺾어 불러도 좋아요.',
  },
  kpop: {
    drum: 'K..KC..KK.K.C...', bass: 'K..K..K.K..K..C.', call: '쿵 – 쿵짝 – 쿵쿵 쿵짝',
    mel: [[0, 2, 7], [2, 2, 7], [4, 2, 8], [6, 2, 10], [8, 4, 12], [12, 2, 10], [14, 2, 7], [16, 4, 10], [20, 4, 12], [24, 8, 7]],
    tip: '또렷하고 신나게. 짧게 끊어 부르면 더 잘 맞아요.',
  },
  bossa: {
    drum: 'K.CKK.C.', bass: 'K..CK..C', call: '쿵 따 쿵쿵 따',
    mel: [[0, 3, 4], [3, 1, 2], [4, 4, 0], [8, 2, 2], [10, 2, 5], [12, 4, 4]],
    tip: '살랑살랑 가볍게. 가락은 속삭이듯 작게.',
  },
};

const FEEL = { 2: '한 박을 둘로 (8분)', 3: '한 박을 셋으로 (셋잇단 · 굴리듯)', 4: '한 박을 넷으로 (16분 · 촘촘하게)' };

/** 그 잔 악기의 역할: 'beat' 박자 · 'bass' 베이스 · 'melody' 가락 */
export function roleOf(voice) {
  if (voice?.drum) return 'beat';
  return (voice?.reg ?? 60) < 52 ? 'bass' : 'melody';
}

/** 장르 한 줄: 빠르기 · 나눔 · 조 · 요령 */
export function genreLine(G, genreId) {
  const k = G.KEY;
  const scale = k ? k.scale.map((s) => noteName(k.tonic + s, flatKey(k))).join(' ') : '';
  const sec = (60 / G.BPM) * G.BEATS_PER_BAR;
  return { tempo: `♩=${G.BPM} · 한 마디 ${sec.toFixed(1)}초`, feel: FEEL[G.SUBDIV] ?? '', scale, tip: (GUIDE[genreId] ?? GUIDE.ballad).tip };
}

/** 가락 잔이 여럿이면 서로 다른 일: 0 = 주 가락, 1 = 긴 음(두 박에 한 음), 2 = 대답 가락(같은 리듬, 장르 음계에서 두 칸 위) */
function partOf(mel, part, perBar, sub, scale = [0, 2, 4, 5, 7, 9, 11]) {
  if (part === 1) {
    const step = sub * 2, out = [];
    for (let k = 0; k < perBar * 2; k += step) {
      const n = [...mel].reverse().find(([s]) => s <= k) ?? mel[0];
      out.push([k, step, n[2]]);
    }
    return out;
  }
  if (part === 2) {
    const up2 = (st) => { // 음계 칸으로 두 칸 위 (옥타브 넘어가도)
      const o = Math.floor(st / 12), r = ((st % 12) + 12) % 12;
      const i = scale.reduce((b, x, j) => (Math.abs(x - r) < Math.abs(scale[b] - r) ? j : b), 0) + 2;
      return (o + Math.floor(i / scale.length)) * 12 + scale[i % scale.length];
    };
    return mel.map(([k, len, st]) => [k, len, up2(st)]);
  }
  return mel;
}
const PART = [
  { what: '흥얼거리기 · 허밍', how: '"음~" 이나 "따 따" 로 한 음씩 또렷하게. 아래 가락을 따라 해도 되고, 아는 노래 한 소절도 좋아요.' },
  { what: '길게 "아~" · "우~"', how: '한 음을 두 박씩 길게 끌어요. 다른 잔 가락 밑을 받쳐 줘요.' },
  { what: '대답하는 가락', how: '앞 잔 가락과 같은 리듬으로, 조금 높게 대답하듯. 짧게 "따 따" 도 좋아요.' },
];

/**
 * part는 같은 장르 안에서 가락을 담당하는 슬롯의 순번
 * @returns {{role, what, how, call, perBar, cells:[{k, cls}], notes:[{k, len, midi, name}], bars}}
 */
export function guideFor(genreId, G, voice, part = 0) {
  const g = GUIDE[genreId] ?? GUIDE.ballad;
  const role = roleOf(voice);
  const perBar = G.BEATS_PER_BAR * G.SUBDIV;
  const fit = (pat) => Array.from({ length: perBar }, (_, i) => pat[i % pat.length] ?? '.').join('');
  if (role === 'melody') {
    const tonic = 57 + ((((G.KEY?.tonic ?? 0) - 57) % 12) + 12) % 12; // 흥얼거리기 편한 높이 (라3 ~ 솔#4)
    const p = Math.min(part, PART.length - 1);
    const notes = partOf(g.mel, p, perBar, G.SUBDIV, G.KEY?.scale).map(([k, len, s]) => ({ k, len, midi: tonic + s, name: noteName(tonic + s, flatKey(G.KEY)) }));
    return { role, perBar, bars: 2, notes, cells: [], call: '', what: PART[p].what, how: PART[p].how };
  }
  const pat = fit(role === 'beat' ? g.drum : g.bass);
  const cells = [...pat].map((c, k) => ({ k, cls: c === 'K' ? 'low' : c === 'C' ? 'high' : null }));
  return {
    role, perBar, bars: 1, cells, notes: [], call: role === 'beat' ? g.call : '',
    what: role === 'beat' ? '손뼉 · 책상 두드리기' : '박자만 (음은 몰라도 돼요)',
    how: role === 'beat'
      ? '쿵 = 낮은 소리 (손바닥으로 책상 · 배), 짝 = 높은 소리 (손뼉). 아래 칸대로 두 번 넘게 되풀이해 주세요.'
      : '낮게 "둥" (또는 책상 쿵) 은 베이스 음, 높게 "짝" 은 한 옥타브 위로 바뀌어요. 음은 장르 화음에 맞춰 저절로.',
  };
}

/** 두 번 반복한 예시를 fitToLoop 입력 형식으로 변환 */
function sampleAnalysis(gd, G) {
  const grid = 60 / G.BPM / G.SUBDIV, span = gd.perBar * gd.bars * grid;
  if (gd.role === 'melody') {
    const notes = [0, 1].flatMap((r) => gd.notes.map((n) => ({ t: r * span + n.k * grid, dur: n.len * grid * 0.92, midi: n.midi, vel: 96 })));
    return { kind: 'melody', notes, hits: [], len: span * 2, voiced: 1 };
  }
  const hits = [0, 1].flatMap((r) => gd.cells.filter((c) => c.cls).map((c) => ({ t: r * span + c.k * grid, vel: c.cls === 'low' ? 110 : 92, cls: c.cls })));
  return { kind: 'beat', notes: [], hits, len: span * 2, voiced: 0 };
}

/**
 * 예시 소리 (Float32Array, sr)
 *   as 'model' = 따라 할 소리 (흥얼거림은 부드러운 피리 소리, 박자는 북 · 손뼉 같은 소리)
 *   as 'voice' = 그 잔 악기로 바뀐 소리 (실제 녹음처럼 장르에 맞춰 → 반복 두 마디 · 네 마디)
 */
export function sampleSound(gd, G, voice, as, sr = 24000) {
  const an = sampleAnalysis(gd, G);
  if (as === 'model') {
    const v = gd.role === 'melody' ? { v: 'flute', reg: 62 } : { drum: 'kit' };
    const score = gd.role === 'melody'
      ? { notes: an.notes, len: an.len }
      : { drum: 'kit', len: an.len, notes: an.hits.map((h) => ({ t: h.t, dur: 0.1, midi: h.cls === 'low' ? 36 : 39, vel: h.vel, cls: h.cls })) };
    return render(score, v, sr);
  }
  const score = fitToLoop(an, voice, G);
  return renderLoop(score, voice, sr);
}
