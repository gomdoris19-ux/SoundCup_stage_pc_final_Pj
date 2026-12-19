// Shared by the browser decoder and the local server. 48 kHz stereo, PCM16.
export const FINAL_SECONDS=20,FINAL_RATE=48000,FINAL_FRAMES=FINAL_SECONDS*FINAL_RATE;
export const FRAME_BYTES=4,FINAL_BYTES=FINAL_FRAMES*FRAME_BYTES;
export function stereoPCM(buffer){
  if(buffer.sampleRate!==FINAL_RATE||!buffer.numberOfChannels)throw Error('오디오 형식 확인');
  const n=Math.min(FINAL_FRAMES,buffer.length);
  const left=buffer.getChannelData(0),right=buffer.numberOfChannels>1?buffer.getChannelData(1):left;
  const pcm=new DataView(new ArrayBuffer(n*FRAME_BYTES));
  const sample=x=>Math.round(Math.max(-1,Math.min(1,x))*32767);
  for(let i=0;i<n;i++){
    pcm.setInt16(4*i,sample(left[i]),true);
    pcm.setInt16(4*i+2,sample(right[i]),true);
  }
  return pcm.buffer;
}
