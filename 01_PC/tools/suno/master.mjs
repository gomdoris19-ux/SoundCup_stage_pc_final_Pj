import {pcmToWav} from '../rec.mjs';
import {FINAL_RATE,FINAL_BYTES,FRAME_BYTES,FINAL_SECONDS} from '../../src/water/final-format.js';
import {GuideError} from './provider.mjs';
const rate=16000,ratio=FINAL_RATE/rate;
// Low-pass at 7 kHz before 3:1 decimation. A symmetric FIR keeps the two
// outputs aligned. Preserve stereo on PC and use mono μ-law on the cup.
const radius=24,fc=7000/FINAL_RATE;
const taps=Float64Array.from({length:2*radius+1},(_,i)=>{
  const k=i-radius,x=2*Math.PI*fc*k;
  return (k?Math.sin(x)/x:1)*(.42+.50*Math.cos(Math.PI*k/radius)+.08*Math.cos(2*Math.PI*k/radius));
});
const gain=taps.reduce((a,b)=>a+b,0);
for(let i=0;i<taps.length;i++)taps[i]/=gain;
export function cupAudio(pcm,encode){
  if(!Buffer.isBuffer(pcm)||pcm.length%2||pcm.length<rate||pcm.length>2*rate*FINAL_SECONDS)
    throw new GuideError('컵용 연주곡 길이를 확인하세요.');
  const bytes=Buffer.alloc(pcm.length/2);
  let peak=0;
  for(let i=0;i<bytes.length;i++){
    const s=pcm.readInt16LE(2*i)/32768;
    peak=Math.max(peak,Math.abs(s));bytes[i]=encode(s);
  }
  if(peak<.001)throw new GuideError('완성 구간에서 소리가 감지되지 않았습니다.');
  return bytes;
}
export function makeFinal(input,encode){
  if(!Buffer.isBuffer(input)||input.length%FRAME_BYTES||input.length<FINAL_RATE*FRAME_BYTES/2)
    throw new GuideError('완성곡의 길이나 형식을 확인하세요.');
  const n=Math.floor(Math.min(input.length,FINAL_BYTES)/FRAME_BYTES/ratio);
  const frames=n*ratio,pcm=Buffer.alloc(frames*FRAME_BYTES);
  const mono=new Float32Array(frames+2*radius);
  const fade=Math.min(FINAL_RATE/2,Math.floor(frames/6));
  let l2=0,r2=0,m2=0;
  for(let i=0;i<frames;i++){
    const w=Math.min(1,i/240,(frames-1-i)/fade);
    const l=Math.round(input.readInt16LE(4*i)*w),r=Math.round(input.readInt16LE(4*i+2)*w);
    pcm.writeInt16LE(l,4*i);pcm.writeInt16LE(r,4*i+2);
    const m=(l+r)*.5;
    mono[radius+i]=m;l2+=l*l;r2+=r*r;m2+=m*m;
  }
  // Opposite stereo polarity would remove the music when summed.
  if(m2<.001*Math.max(l2,r2)){
    const channel=l2>=r2?0:2;
    for(let i=0;i<frames;i++)mono[radius+i]=pcm.readInt16LE(4*i+channel);
  }
  const down=Buffer.alloc(2*n);
  for(let i=1;i<n-1;i++){
    let s=0;
    for(let j=0;j<taps.length;j++)s+=mono[i*ratio+j]*taps[j];
    down.writeInt16LE(Math.round(Math.max(-32768,Math.min(32767,s))),i*2);
  }
  return {output:cupAudio(down,encode),full:{mime:'audio/wav',audio:pcmToWav(pcm,{rate:FINAL_RATE,ch:2})}};
}
