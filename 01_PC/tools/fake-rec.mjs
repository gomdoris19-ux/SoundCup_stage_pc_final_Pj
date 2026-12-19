// 리허설에서만 사용하는 예시 녹음입니다.
const RATE=16000;
/** 흥얼거림: 5음 가락, 떨림(비브라토) · 배음 · 숨소리 조금. seed마다 가락이 다름 */
export function makeVoice(sec, seed = 1) {
  const n = Math.round(sec * RATE);
  const out = new Float32Array(n);
  const scale = [0, 2, 4, 7, 9, 12];
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const noteLen = 0.42;
  const notes = Array.from({ length: Math.ceil(sec / noteLen) }, () => scale[Math.floor(rnd() * scale.length)]);
  const base = 196 + seed * 22; // 솔(G3) 근처, 잔마다 조금씩
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const k = Math.min(notes.length - 1, Math.floor(t / noteLen));
    const local = t - k * noteLen;
    const f = base * 2 ** (notes[k] / 12) * (1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * t));
    ph += (2 * Math.PI * f) / RATE;
    const env = Math.min(1, local / 0.05) * Math.min(1, (noteLen - local) / 0.08) * Math.min(1, t / 0.1) * Math.min(1, (sec - t) / 0.15);
    const v = Math.sin(ph) + 0.45 * Math.sin(2 * ph) + 0.22 * Math.sin(3 * ph) + 0.1 * Math.sin(4 * ph);
    out[i] = (v * 0.32 + (rnd() - 0.5) * 0.015) * Math.max(0, env);
  }
  return out;
}
/** 박자: 쿵(책상) · 짝(손뼉)을 ♩=110으로 */
export function makeBeat(sec, seed = 2) {
  const n = Math.round(sec * RATE);
  const out = new Float32Array(n);
  const beat = 60 / 110 / 2; // 8분음표
  const pattern = seed % 4 === 0 ? 'K.C.KKC.' : 'K.CK.KC.';
  let s = seed * 7919;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  for (let step = 0; step * beat < sec; step++) {
    const hit = pattern[step % pattern.length];
    if (hit === '.') continue;
    const at = Math.round(step * beat * RATE);
    const len = Math.round((hit === 'K' ? 0.18 : 0.12) * RATE);
    for (let j = 0; j < len && at + j < n; j++) {
      const t = j / RATE;
      const v = hit === 'K'
        ? Math.sin(2 * Math.PI * (60 + 90 * Math.exp(-t * 40)) * t) * Math.exp(-t * 22) * 0.9
        : (rnd() * 2 - 1) * Math.exp(-t * 38) * 0.6;
      out[at + j] += v;
    }
  }
  return out;
}
export function toPcm16(f32) {
  const b = Buffer.alloc(f32.length * 2);
  for (let i = 0; i < f32.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, f32[i])) * 32767), i * 2);
  return b;
}

