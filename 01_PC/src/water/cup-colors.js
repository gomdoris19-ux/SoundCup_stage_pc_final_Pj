// 순서대로 서브컵 1, 서브컵 2, 서브컵 1의 두 번째, 서브컵 2의 두 번째입니다.
export const pigments=[0xff2020,0x205aff,0x08cc7a,0xa344ff];
export const hex=v=>'#'+v.toString(16).padStart(6,'0');
export const tint=i=>[0,8,16].reduce((a,b)=>a|(Math.round((((pigments[i]>>b)&255)*7+255)/8)<<b),0);
const palette=[0,0,0,0xffe000,0,0xff8236,0x00e4dd,0xffbd38,0,0xff4d9e,0x8154ff,0xff87c5,0x71e7ff,0xeaff63,0x55ffd2,0xfff0a0];
export function blended(mask){
  return mask&&(mask&(mask-1))===0?tint(Math.log2(mask)):palette[mask];
}
