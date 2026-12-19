// 서브컵 번호와 악기 슬롯 매핑
// PHYS_CUPS의 키는 컵 번호, 값은 녹음 순서대로 나열한 슬롯 ID다.
//
// 두 서브컵을 쓰는 전시 화면의 배정 순서
//   서브컵 1 → 슬롯 1, 3
//   서브컵 2 → 슬롯 2, 4
// slotLabel은 이 목록에서 슬롯을 찾아 컵 번호와 녹음 순서를 표시한다.
// 목록에 없는 슬롯에는 슬롯 번호만 표시한다.
//
// CupRouter는 컵마다 녹음 순서와 현재 슬롯을 따로 관리한다.
// recStart는 같은 녹음의 중복 시작 알림을 무시한다.
// recStop 이후에도 음원이 도착할 때까지 pending을 유지한다.
// recReady에서 음원을 해당 슬롯에 배정하고 pending을 비운다.
// 시작 알림 없이 음원이 먼저 도착하면 그때 슬롯을 배정한다.
//
// 센서값 배분
//   rec, vol, level은 현재 슬롯에만 전달한다.
//   tilt는 같은 컵에 배정된 모든 슬롯에 전달한다.
//   tap은 직전 수치와의 차이만 현재 슬롯에 누적한다.
//   보드 재시작으로 누계가 줄어든 경우에는 기준값만 갱신한다.
// 슬롯을 직접 지정한 입력은 재배정하지 않는다.
import { isHardwareStyle } from './vwater.js';

/** 몇 번째: 1 → '첫' · 2 → '두 번째' · 3 → '세 번째' · 4 → '네 번째' */
export const ordinalKo = (n) => ['첫', '두 번째', '세 번째', '네 번째', '다섯 번째'][n - 1] ?? `${n}번째`;

/** 잔(악기) 이름표: '1번 컵 첫 녹음' (나누지 않으면 '1번 잔') */
export function slotLabel(cfg, slot) {
  for (const [phys, list] of Object.entries(cfg.PHYS_CUPS ?? {})) {
    const k = list.indexOf(String(slot));
    if (k >= 0) return `${phys}번 컵 ${ordinalKo(k + 1)} 녹음`;
  }
  return `${slot}번 잔`;
}

/**
 * 센서 메시지의 컵 ID, 유형, 숫자 필드 정규화
 *   "cup":1 (숫자) → "1" · "cup":"m" → "M" · type이 없고 센서값이 있으면 "sensor"
 *   "rec":true / false → 1 / 0 · "tilt":"35" 같은 글자 숫자 → 35
 */
const NUM_KEYS = ['rec', 'vol', 'tilt', 'tap', 'shake', 'level', 'pick'];
export function normalizeMsg(msg, main = 'M') {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return null;
  const m = { ...msg };
  if (typeof m.cup === 'number') m.cup = String(m.cup);
  if (typeof m.cup === 'string' && m.cup.toUpperCase() === main) m.cup = main;
  if (m.type === undefined && m.cup !== undefined && NUM_KEYS.some((k) => k in m)) m.type = 'sensor';
  for (const k of NUM_KEYS) {
    if (typeof m[k] === 'boolean') m[k] = m[k] ? 1 : 0;
    else if (typeof m[k] === 'string' && m[k].trim() !== '' && Number.isFinite(Number(m[k]))) m[k] = Number(m[k]);
  }
  return m;
}

/** 컵별 슬롯 배정 순서를 한 줄로 표시 */
export const physLine = (cfg) => Object.entries(cfg.PHYS_CUPS ?? {}).map(([p, l]) => `${p}번 컵 잔 ${l.join(' → ')}`).join(' · ') || '나누지 않음 (보드가 잔 이름을 직접 보냄)';

export class CupRouter {
  constructor(cfg) {
    this.cfg = cfg;
    this.reset();
  }

  get map() { return this.cfg.PHYS_CUPS ?? {}; }
  /** 실물 컵 이름인지 ("1" · "2") */
  isPhys(id) { return !!this.map[String(id)]; }
  /** 그 실물 컵이 맡은 잔들 */
  slots(phys) { return this.map[String(phys)] ?? [String(phys)]; }
  /** 그 잔을 맡은 실물 컵 */
  physOf(slot) {
    for (const [p, l] of Object.entries(this.map)) if (l.includes(String(slot))) return p;
    return String(slot);
  }

  /** 회차별 녹음 상태와 센서 누계 초기화 */
  reset() {
    this.turn = {};     // 실물 컵 → 몇 번째 녹음까지 했는지 (0 = 아직)
    this.active = {};   // 실물 컵 → 지금 녹음 중
    this.pending = {};  // 실물 컵 → 녹음 중이거나 소리가 아직 안 올라온 녹음의 잔
    this.recEdge = {};  // 실물 컵 → 마지막 센서 rec 값 (0 → 1을 잡으려고)
    this.taps = {};     // 실물 컵 → 마지막 tap 누적값
    this.slotTaps = {}; // 잔 → 톡 누적 (규칙에 넣는 값)
  }

  /** 지금 잔: 녹음 중이면 그 잔, 아니면 가장 최근에 녹음한 잔 (아직 녹음 전이면 첫 잔) */
  current(phys) {
    phys = String(phys);
    if (!this.isPhys(phys)) return phys;
    if (this.active[phys] && this.pending[phys]) return this.pending[phys];
    const l = this.slots(phys);
    return l[Math.min(l.length, Math.max(1, this.turn[phys] ?? 0)) - 1];
  }
  /** 몇 번째 녹음까지 했는지 (화면 버튼 글자용) */
  turnOf(phys) { return this.turn[String(phys)] ?? 0; }

  /** 녹음 시작 시 슬롯 배정. 중복 이벤트에는 현재 슬롯 반환 */
  recStart(phys) {
    phys = String(phys);
    if (!this.isPhys(phys)) return phys;
    if (!this.active[phys]) {
      this.active[phys] = true;
      this.turn[phys] = Math.min(this.slots(phys).length, (this.turn[phys] ?? 0) + 1);
      this.pending[phys] = this.slots(phys)[this.turn[phys] - 1];
    }
    return this.pending[phys];
  }
  /** 녹음 취소 시 순서 복원 */
  recCancel(phys) {
    phys = String(phys);
    if (!this.isPhys(phys) || !this.active[phys]) return;
    this.active[phys] = false;
    this.pending[phys] = null;
    this.turn[phys] = Math.max(0, (this.turn[phys] ?? 1) - 1);
  }
  /** 녹음 종료 후 음원 수신 대기 */
  recStop(phys) {
    phys = String(phys);
    if (!this.isPhys(phys)) return phys;
    this.active[phys] = false;
    return this.pending[phys] ?? this.current(phys);
  }
  /** 음원이 도착하면 대기 중인 슬롯을 확정 */
  recReady(phys) {
    phys = String(phys);
    if (!this.isPhys(phys)) return phys;
    const slot = this.pending[phys] ?? this.recStart(phys);
    this.pending[phys] = null;
    this.active[phys] = false;
    return slot;
  }

  /**
   * 녹음 알림 {cup, state, …} → 잔 이름으로 바꾼 알림 (phys: 원래 실물 컵)
   * state: 'start' · 'stop' · 'ready'(소리가 올라옴)
   */
  recEvent(m) {
    const phys = String(m.cup);
    if (!this.isPhys(phys)) return m;
    const cup = m.state === 'start' ? this.recStart(phys) : m.state === 'stop' ? this.recStop(phys) : m.state === 'ready' ? this.recReady(phys) : this.current(phys);
    return { ...m, cup, phys };
  }

  /**
   * 실물 컵 센서 한 줄 → { cur: 지금 잔, slots: 그 컵의 잔들, tap: 지금 잔의 톡 누적, msgFor(잔) → 그 잔에 넣을 값 }
   * rec 0 → 1이면 다음 잔으로 넘김 (녹음 시작)
   */
  sensor(msg) {
    const phys = String(msg.cup);
    if (typeof msg.rec === 'number') {
      const was = this.recEdge[phys] ?? 0;
      if (msg.rec && !was) this.recStart(phys);
      else if (!msg.rec && was) this.recStop(phys);
      this.recEdge[phys] = msg.rec ? 1 : 0;
    }
    const cur = this.current(phys);
    if (typeof msg.tap === 'number') {
      const last = this.taps[phys];
      const d = last === undefined || msg.tap < last ? 0 : msg.tap - last; // 처음 받은 값 · 보드가 다시 켜져 0부터 → 늘어난 것 없음
      this.taps[phys] = msg.tap;
      this.slotTaps[cur] = (this.slotTaps[cur] ?? 0) + d;
    }
    const tap = this.slotTaps[cur] ?? 0;
    const msgFor = (slot) => {
      if (slot === cur) return { ...msg, cup: slot, ...(typeof msg.tap === 'number' ? { tap } : {}) };
      const out = { type: msg.type, cup: slot, rec: 0, vol: 0 }; // 다른 잔: 기울기만 (같이 부어짐) · 녹음 · 소리 크기는 0
      if (typeof msg.tilt === 'number') out.tilt = msg.tilt;
      if (typeof msg.t === 'number') out.t = msg.t;
      return out;
    };
    return { phys, cur, slots: this.slots(phys), tap, msgFor };
  }

  /**
   * 센서 입력을 수위 계산용 값과 현재 슬롯의 이벤트로 분리
   * hw는 수위 계산 여부, vw는 슬롯별 입력, rule은 현재 슬롯의 나머지 필드
   */
  split(msg) {
    const r = this.sensor(msg);
    const hw = isHardwareStyle(msg);
    const own = r.msgFor(r.cur);
    if (!hw) return { ...r, hw, vw: [], rule: own };
    const { level, tilt, rec, vol, ...rule } = own; // 물 높이는 vwater가 계산해서 따로 넣음
    return { ...r, hw, vw: r.slots.map((slot) => [slot, r.msgFor(slot)]), rule };
  }
}
