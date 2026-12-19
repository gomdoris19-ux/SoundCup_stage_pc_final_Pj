// ─────────────────────────────────────────────────────────────
// 센서 입력을 가상 수위(0~100%)로 변환한다.
// level이 숫자로 들어온 메시지는 계산 대상에서 제외한다.
// 한 프레임의 경과 시간은 최대 0.5초로 제한한다.
//
// 입력 필드
//   tilt  수직 기준 기울기 (도)
//   rec   녹음 중이면 1
//   vol   정규화한 음량 (0~1)
//
// 녹음 중에는 REC_VOL_MIN 이상의 입력만 수위에 반영한다.
// fillTo는 지정한 시간 동안 목표 수위까지 남은 양을 채운다.
// 기울기가 POUR_TILT를 넘으면 canPour가 허용한 잔에서만 물을 뺀다.
// 빠진 양에 POUR_TO_MAIN을 곱한 만큼 큰 잔에 더한다.
// 큰 잔의 기울기가 FLIP_TILT를 넘으면 FLIP_PER_SEC 속도로 비운다.
//
// step은 재료 잔과 큰 잔의 수위를 소수점 첫째 자리까지 반환한다.
// ─────────────────────────────────────────────────────────────
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** 직접 측정한 수위 없이 기울기, 녹음 상태 또는 음량이 들어온 경우 */
export const isHardwareStyle = (msg) => msg.type === 'sensor' && typeof msg.level !== 'number' && ['tilt', 'rec', 'vol'].some((k) => k in msg);

export class VirtualWater {
  /** @param canPour (cup) => 그 잔을 지금 부을 수 있는지 (담겼거나 · 이미 큰 잔에 들어가서 남은 물을 마저 붓는 중) */
  constructor(cfg, { canPour = () => true } = {}) {
    this.cfg = cfg;
    this.canPour = canPour;
    this.on = false; // 이런 메시지를 한 번이라도 받으면 켜짐
    this.reset();
  }

  reset() {
    this.level = {};   // 잔마다 소리 물 높이 (%)
    this.input = {};   // 잔마다 마지막으로 받은 { tilt, rec, vol }
    this.fills = {};   // 마저 채우는 중 { to, per }
    this.poured = new Set(); // 큰 잔으로 부은 적 있는 잔
    this.t = null;
    this.fedAt = -1; // 마지막 수위 전달 시각
  }

  /** 잔이 보낸 센서값 (tilt · rec · vol만 씀) */
  take(cup, msg) {
    this.on = true;
    const p = (this.input[cup] ||= { tilt: 0, rec: 0, vol: 0 });
    for (const k of ['tilt', 'rec', 'vol']) if (typeof msg[k] === 'number' && Number.isFinite(msg[k])) p[k] = msg[k];
    this.level[cup] ??= 0;
  }

  /** 녹음이 준비됨 → sec초 동안 to%까지 마저 채움 (이미 넘었으면 그대로) */
  fillTo(cup, to, sec = 0.9) {
    const now = this.level[cup] ?? 0;
    if (now < to) this.fills[cup] = { to, per: (to - now) / Math.max(0.05, sec) };
  }

  /** 큰 잔에 부었던 잔의 잔량과 진행 중인 채우기 상태를 초기화한다. */
  clearPoured() {
    for (const id of this.poured) { this.level[id] = 0; delete this.fills[id]; }
    this.poured.clear();
  }

  /** 시간 t(초)까지 계산 → [{ cup, level }] (규칙에 넣을 값) */
  step(t) {
    const c = this.cfg, main = c.MAIN.id;
    const dt = this.t === null ? 0 : clamp(t - this.t, 0, 0.5);
    this.t = t;
    for (const id of c.ROLES.map((r) => r.id)) {
      const p = this.input[id] ?? { tilt: 0, rec: 0, vol: 0 };
      let lv = this.level[id] ?? 0;
      // ① 녹음하며 소리를 냄 → 차오름
      if (p.rec && p.vol >= c.REC_VOL_MIN && lv < c.REC_FILL_CAP) lv = Math.min(c.REC_FILL_CAP, lv + c.REC_FILL_PER_SEC * Math.min(1, p.vol * 1.5) * dt);
      // 녹음 준비됨 → 마저 채움
      const f = this.fills[id];
      if (f) { lv = Math.min(f.to, lv + f.per * dt); if (lv >= f.to) delete this.fills[id]; }
      // ② 담긴 잔을 기울임 → 큰 잔으로
      if (p.tilt > c.POUR_TILT && lv > 0 && this.canPour(id)) {
        const out = Math.min(lv, c.POUR_PER_SEC * clamp((p.tilt - c.POUR_TILT) / 30, 0.35, 1) * dt);
        lv -= out;
        delete this.fills[id];
        this.poured.add(id);
        this.level[main] = Math.min(100, (this.level[main] ?? 0) + out * c.POUR_TO_MAIN);
      }
      this.level[id] = lv;
    }
    // ③ 큰 잔을 뒤집음 → 쏟아짐
    const pm = this.input[main];
    if (pm && pm.tilt > c.FLIP_TILT) this.level[main] = Math.max(0, (this.level[main] ?? 0) - c.FLIP_PER_SEC * dt);
    return [...c.ROLES.map((r) => r.id), main].map((cup) => ({ cup, level: Math.round((this.level[cup] ?? 0) * 10) / 10 }));
  }
}
