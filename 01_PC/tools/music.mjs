// 세 보드와 동일한 G.711 μ-law, 모노 16 kHz
import {analyze, voiceFor, fitToLoop, renderLoop, toMidiFile, readMidiFile} from '../src/water/midi.js';
import {GENRES, WATER} from '../src/water/config.js';
import {pcmToWav} from './rec.mjs';
export const rate=16000;
export function digest(bytes) {
  let h=2166136261;
  for(const x of bytes) h=Math.imul(h^x,16777619);
  return h>>>0;
}
export function encode(sample) {
  let x=Math.round(sample*32768);
  let a=Math.min(32635,Math.abs(x))+132;
  const exp=24-Math.clz32(a);
  return ~( (x<0?128:0) | (exp<<4) | ((a>>(exp+3))&15) )&255;
}
export function decode(b) {
  let u=(~b)&255;
  return ((((u&15)*8+132)<<((u>>4)&7))-132) * (u&128?-1:1);
}
export function wav(bytes){
  const pcm=Buffer.alloc(bytes.length*2);
  for(let i=0;i<bytes.length;i++) pcm.writeInt16LE(decode(bytes[i]),i*2);
  return pcmToWav(pcm,{rate});
}
// 소리를 악기로 바꾸는 유일한 시점은 서브컵을 흔들었을 때입니다.
// 형식 0 MIDI로 변환하고, 그 악보를 다시 읽어 선택한 음색으로 합성합니다.
export function convertRecording(data,slot,genre,picks){
  const g=GENRES[genre], c=g.cups[slot-1];
  const variant=c.variants.find(v=>v.id===picks[c.id])??c.variants[0];
  const voice=voiceFor(genre,c.id,variant);
  const samples=Float32Array.from(data,b=>decode(b)/32768);
  let score;
  try{score=fitToLoop(analyze([samples],rate),voice,g);}finally{samples.fill(0);}
  if(!score.notes.length)return null;
  const midi=toMidiFile(score,voice,{bpm:g.BPM,name:variant.name});
  const parsed=readMidiFile(midi);
  if(!parsed.notes.length)return null;
  const notes=parsed.notes.map((note,i)=>({...note,cls:score.notes[i]?.cls}));
  const loop=renderLoop({...score,notes},voice,rate);
  if(loop.length<8000||loop.length>320000||!loop.some(v=>Math.abs(v)>.01))return null;
  const bytes=Buffer.alloc(loop.length);
  for(let i=0;i<loop.length;i++)bytes[i]=encode(loop[i]*Math.min(1,i/48,(loop.length-1-i)/160));
  return {midi,bytes};
}

// 각 층에 확정된 악기 음원만 합칩니다. 원음 분석이나 악기 변환을 반복하지 않습니다.
export function mixInstruments(clips,genre){
  const g=GENRES[genre], n=Math.round(WATER.COMPLETE_BARS*g.BEATS_PER_BAR*60*rate/g.BPM);
  if(n>448000)throw Error('완성곡 길이 확인');
  const stems=clips.filter(Boolean);
  if(stems.length<2 || stems.some(s=>!s.data?.length||s.kind!=='instrument'))throw Error('변환된 악기 두 개가 필요합니다.');
  const sum=new Float32Array(n);
  for(const {data} of stems){
    for(let i=0;i<n;i++)sum[i]+=decode(data[i%data.length])/32768;
  }
  let peak=0;
  for(const x of sum)peak=Math.max(peak,Math.abs(x));
  const gain=Math.min(1.4,1.24/Math.max(peak,.01));
  const bytes=Buffer.alloc(n);
  for(let i=0;i<n;i++)bytes[i]=encode(Math.tanh(sum[i]*gain)*Math.min(1,i/96,(n-1-i)/3200));
  return {bytes};
}
