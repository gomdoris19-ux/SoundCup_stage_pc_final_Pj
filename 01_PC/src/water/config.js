// 장르, 악기 슬롯 및 화면 기본값
// 미리 듣기는 stem 경로의 OGG 파일을 사용한다.
// tools/suno/controller.mjs에서 확정된 악기와 장르 정보로 편곡을 요청한다.
import { GENRES, GENRE_ORDER, GENRE_GROUPS } from './genres.js';
export { GENRES, GENRE_ORDER, GENRE_GROUPS };

export const WATER = {
  GENRE: 'gugak',              // 초기 장르
  GENRES,
  ROLES: GENRES.gugak.cups,    // 선택한 장르의 악기 슬롯 4개
  // PHYS_SETS는 서브컵별 녹음 순서와 악기 슬롯의 대응표다.
  // stage.js에서 setPhys(cfg, 2)로 두 서브컵을 등록한다.
  // 화면에 표시할 컵 번호와 녹음 순서는 cups.js의 slotLabel에서 계산한다.
  PHYS_COUNT: 2,
  PHYS_SETS: {
    1: { 1: ['1', '2', '3', '4'] },       // 실물 컵 1개: 1번 컵이 녹음할 때마다 잔 1 → 2 → 3 → 4
    2: { 1: ['1', '3'], 2: ['2', '4'] },  // 실물 컵 2개: 1번 컵 = 잔 1 → 3, 2번 컵 = 잔 2 → 4
  },
  PHYS_CUPS: null,     // setPhys에서 PHYS_SETS[PHYS_COUNT]로 초기화
  MAIN: { id: 'M', name: '한 잔' },

  // 화면의 수위 판정 기준 (%)
  FULL_LEVEL: 70,      // 이 이상으로 HOLD_SEC 동안 → 담김 (LED + 그 소리 한 번)
  EMPTY_LEVEL: 30,     // 담긴 잔이 이 아래로 → 부었다고 봄
  HOLD_SEC: 0.5,
  POUR_RATE: 3,
  POUR_WINDOW_SEC: 4,  // 재료 잔이 빈 뒤 큰 잔이 늘기를 기다리는 최대 시간 (잔을 들고 옮기는 시간) → 넘으면 '흘림'
  POUR_MIN_RISE: 8,    // 재료 잔이 비는 동안 큰 잔이 8% 넘게 늘면 '모임', 아니면 '흘림'
  CLEAR_LEVEL: 5,      // 큰 잔이 이 아래로 비면 → 처음으로

  // vwater.js에서 녹음 상태, 음량, 기울기로 계산하는 가상 수위
  REC_FILL_PER_SEC: 18, // 최대 수위 증가율 (%/초)
  REC_VOL_MIN: 0.15,    // 수위에 반영할 최소 음량 (0~1)
  REC_FILL_CAP: 92,     // 녹음 중 수위 상한 (%)
  POUR_TILT: 60,        // 담긴 재료 잔을 이 각도(도) 넘게 기울이면 큰 잔에 붓는 중
  POUR_PER_SEC: 45,     // 기울였을 때 재료 잔에서 빠지는 빠르기 (%/초, 90도 이상이면 이만큼, 60도 근처면 느리게)
  POUR_TO_MAIN: 0.25,   // 재료 잔에서 줄어든 수위의 25%를 큰 잔에 더함
  FLIP_TILT: 110,       // 큰 잔을 이 각도 넘게 뒤집으면 쏟아짐 → 비면 처음으로
  FLIP_PER_SEC: 60,     // 뒤집었을 때 큰 잔에서 빠지는 빠르기 (%/초)

  // 메인컵의 혼합 조건
  // shake는 방향 전환 횟수, tap은 타격 횟수다.
  SHAKE_TO_MIX: 8,       // 혼합을 마치는 방향 전환 횟수
  SHAKE_WINDOW_SEC: 2.5, // 연속 동작으로 인정하는 최대 간격 (초)
  MIN_TO_MIX: 2,
  MUFFLE_HZ: [380, 900, 2400, 20000], // 모인 소리: 물속처럼 먹먹 → 흔들수록 맑게

  FINAL_VOCAL: false,  // 장르 설명에 보컬 포함 여부
  MIX_SILENT: true,    // 옮기기와 혼합 중 음소거
  COMPLETE_BARS: 8,    // Suno에 보낼 합주의 바탕이 되는 마디 수
  PREVIEW_BARS: 1,     // 톡 · 고르기에서 들려주는 길이

  // 실제 연주곡 생성은 tools/suno/에서 수행합니다. 키는 서버의 현재 세션에서만 유지합니다.

  IDLE_SEC: 75,        // 유휴 시간 (초)
  LED_COUNT: 8,
  MAIN_LED_COUNT: 12,
  LED_SEND_HZ: 10,
  SENSOR_HZ: 10,
};

setPhys(WATER, WATER.PHYS_COUNT); // PHYS_CUPS 채우기

// ── 도우미 ──
/** 실물 서브 컵 개수 바꾸기 (1 · 2) — PHYS_CUPS도 그 나눔으로. 없는 개수면 false */
export function setPhys(cfg, n) {
  const set = cfg.PHYS_SETS?.[n];
  if (!set) return false;
  cfg.PHYS_COUNT = Number(n);
  cfg.PHYS_CUPS = set;
  return true;
}
export const genreOf = (cfg = WATER) => cfg.GENRES[cfg.GENRE];
export const cupOf = (cfg, id) => genreOf(cfg).cups.find((c) => c.id === id);
export const variantsOf = (cfg, id) => cupOf(cfg, id)?.variants ?? [];
export const roleOf = cupOf;
export const beatSec = (cfg = WATER) => 60 / genreOf(cfg).BPM;
export const barSec = (cfg = WATER) => beatSec(cfg) * genreOf(cfg).BEATS_PER_BAR;
export const loopSec = (cfg = WATER) => barSec(cfg) * genreOf(cfg).BARS;
/** 톡·고르기에서 들려줄 길이: PREVIEW_BARS 마디, 단 3초쯤은 되게 (빠른 곡은 2마디) */
export const previewSec = (cfg = WATER) => barSec(cfg) * Math.max(cfg.PREVIEW_BARS, Math.round(3 / barSec(cfg)));
/** 장르 바꾸기 — 잔 4개(ROLES)도 그 장르 것으로 */
export function setGenre(cfg, id) {
  if (!cfg.GENRES[id]) return false;
  cfg.GENRE = id;
  cfg.ROLES = cfg.GENRES[id].cups;
  return true;
}
/** 지금 고른 악기 { 잔id: 악기id } 의 기본값 (잔마다 첫 번째) */
export const defaultPicks = (cfg, id = cfg.GENRE) => Object.fromEntries(cfg.GENRES[id].cups.map((c) => [c.id, c.variants[0].id]));
