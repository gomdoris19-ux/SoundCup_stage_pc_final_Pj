#pragma once
#include "CupBLE.h"
#include <Preferences.h>
static_assert(CUP_ID==0, "Main config");

// BLE로 미리 받은 악기는 숨긴 상태로 둡니다. 소등 완료 후 COMMIT으로만 층을 만듭니다.
Track tracks[5];
Preferences roundStore;
bool storeOK=false;
struct Remote {unsigned mode=0,slot=0,pct=0;bool present=false;} subs[2];
struct Preview {unsigned id=0,len=0,hash=0;} previews[4];
unsigned replayTicket=0;
unsigned bootID=0, epoch=0, wipe=0, usedMask=0, countIn=0, turns=0, playSerial=0;
uint32_t pcSeen=0, lastTurn=0, startAt=0, nextLed=0, tiltedAt=0;
bool sealed=false, upright=false;
enum Sound { SILENT, INSTRUMENTS, MASTER };
Sound sound=SILENT;
unsigned cursor=0, duration=0, layerOrder=0, listenID=0;
int layerIndex=-1;
int atLayer(unsigned order) {
  for(int k=0;k<4;k++) if(tracks[k].tx && tracks[k].order==order) return k;
  return -1;
}
unsigned progress() {
  return duration ? (cursor>=duration?100u:cursor*100u/duration) : 0u;
}
// 재료 조합별 조명표. 빨강(1) + 파랑(2)은 노랑입니다.
uint32_t mixedColor(){
  static constexpr uint32_t mixes[16]={
    0,0,0,0xffe000,0,0xff8236,0x00e4dd,0xffbd38,
    0,0xff4d9e,0x8154ff,0xff87c5,0x71e7ff,0xeaff63,0x55ffd2,0xfff0a0
  };
  if(countIn==1){int k=atLayer(1);return k<0?0:instrumentColor(k);}
  return mixes[usedMask&15];
}
void discardScratch(unsigned i){
  if(i>=4||tracks[i].tx)return;
  Preview &q=previews[i];
  if(q.len) memset(tracks[i].data,0,q.len);
  q=Preview{};
}
uint32_t blendColor(uint32_t a,uint32_t b,unsigned step) {
  if(step>=MIX_TURNS) return b;
  uint32_t v=0;
  for(int i=0;i<=16;i+=8) {
    unsigned component=(((a>>i)&255)*(MIX_TURNS-step)+((b>>i)&255)*step+MIX_TURNS/2)/MIX_TURNS;
    v|=component<<i;
  }
  return v;
}
void silence(){
  io.speaker(false); sound=SILENT; cursor=duration=layerOrder=0; layerIndex=-1;
  piezo.reset(millis());
}
void resetRound(bool clearSubs=false,unsigned ticket=0){
  Radio::cancel();replayTicket=0;silence();
  if(clearSubs) {
    wipe=ticket?ticket:freshID();
    if(storeOK && roundStore.putUInt("wipe",wipe)!=sizeof(uint32_t)) Serial.println("WARN | reset storage");
  }
  unsigned old=epoch; do {epoch=freshID();} while(old==epoch);
  sealed=upright=false;
  countIn=usedMask=turns=playSerial=listenID=0; lastTurn=tiltedAt=startAt=pcSeen=0;
  for(unsigned i=0;i<5;i++){auto &t=tracks[i]; if(t.len)memset(t.data,0,t.len); t.clear();if(i<4)discardScratch(i);}
  for(auto &p:previews) p=Preview{};
  for(auto &s:subs) s=Remote{};
  shake.clearSequence(); button.sync(); pixels.clear(); pixels.show(); nextLed=0;
  Serial.printf("NEW ROUND %u | WIPE=%u\n",epoch,wipe);
}

bool pcOnline(uint32_t now){return Radio::connected() && pcSeen && now-pcSeen<4200;}
bool outstanding(uint32_t now){
  for(auto &s:subs) if(pcOnline(now)&&s.present&&(s.mode==4||s.mode==6||s.mode==7))return true;
  return false;
}
void startLayer(unsigned order){
  layerOrder=order; layerIndex=atLayer(order); cursor=0;
  duration=layerIndex<0?0:tracks[layerIndex].len;
  Serial.printf("LAYER | order=%u slot=%d\n",order,layerIndex+1);
}
// 연주곡을 받기 전에 두드리면 예약 없이 기다립니다.
void startPlayback(){
  if(sealed && !tracks[4].tx) { Serial.println("SONG WAIT | tap again when the light is steady"); return; }
  if(!countIn) return;
  silence(); turns=sealed?MIX_TURNS:0; shake.clearSequence();
  const uint32_t now=millis();
  if(!sealed) {
    sound=INSTRUMENTS; startLayer(countIn); startAt=now; ++listenID;
  } else if(tracks[4].tx){
    sound=MASTER; duration=tracks[4].len; ++playSerial; startAt=now+400;
  }
}
void playBlock(uint32_t now) {
  if(sound==SILENT || !reached(now,startAt)) return;
  if(cursor>=duration && sound==INSTRUMENTS && layerOrder>1) startLayer(layerOrder-1);
  if(cursor>=duration+(DMA_BLOCKS+1)*BLOCK){
    silence(); return;
  }
  for(unsigned i=0;i<BLOCK;i++) {
    int a=0; unsigned j=cursor+i;
    if(j<duration) {
      if(sound==MASTER) a=decodeMu(tracks[4].data[j]);
      else if(sound==INSTRUMENTS && layerIndex>=0) a=decodeMu(tracks[layerIndex].data[j]);
    }
    io.sample(i,a);
  }
  io.emitBlock(); cursor+=BLOCK;
}

void command(const Radio::Packet &p){
  using namespace Radio;
  unsigned op=p.op(),slot=p.slot(),tx=p.val(2),len=p.val(3),hash=p.val(4);
  if(op==RESET_ALL){
    if(tx&&tx!=wipe)resetRound(true,tx);
    return;
  }
  if(op==PART){
    if(!rx.append(p))return;
    unsigned i=rx.slot-1;
    if(i<4){
      previews[i]={rx.tx,rx.len,rx.hash};
      Serial.printf("STAGED | slot=%u bytes=%u\n",i+1,rx.len);
    }else{
      Track &t=tracks[4];t.len=rx.len;t.hash=rx.hash;t.tx=rx.tx;
      piezo.reset(millis());nextLed=0;
      Serial.println("SONG STORED | tap to play");
    }
    rx=Incoming{};return;
  }
  if(p.val(1)!=epoch)return;
  if(op==PING){
    pcSeen=millis();
    for(int k=0;k<2;k++){
      subs[k].present=slot & (1<<k);
      subs[k].mode=p.bytes[8+3*k];subs[k].slot=p.bytes[9+3*k];subs[k].pct=p.bytes[10+3*k];
    }
    return;
  }
  if(!tx)return;
  if(op==REPLAY && sealed && tracks[4].tx && tx!=replayTicket){
    replayTicket=tx;startPlayback();return;
  }
  if(slot<1||slot>5)return;
  unsigned i=slot-1;Track &t=tracks[i];
  if(op==READ_TRACK){outgoing.request(p,t);return;}
  if(t.tx)return;
  if(op==BEGIN_TRACK){
    if(len<RATE/2 || (i==4?(!sealed||len>SONG_CAP):(sealed||len>LAYER_SAMPLES)))return;
    if(i<4){
      if(previews[i].id==tx && previews[i].hash==hash)return;
      discardScratch(i);
    }
    rx.start(p,t.data);return;
  }
  if(sealed||i==4)return;
  Preview &temp=previews[i];
  if(op==DISCARD){
    if(rx.slot==slot&&rx.tx==tx)rx.cancel();
    if(temp.id==tx)discardScratch(i);
  }else if(op==COMMIT && temp.id==tx && temp.hash==hash && temp.len==len){
    if(sound==INSTRUMENTS)silence();
    t.tx=tx;t.len=temp.len;t.hash=temp.hash;t.order=++countIn;
    usedMask|=1u<<i;temp=Preview{};turns=0;nextLed=0;shake.clearSequence();
    Serial.printf("MOVED | slot=%u layer=%u\n",slot,countIn);
  }
}
void publishMain(){
  Radio::Snapshot s; Radio::header(s,bootID,epoch,wipe);
  auto *w=s.w;
  w[11]=sealed;w[12]=turns;w[13]=mixedColor();w[14]=playSerial;
  w[15]=sound==MASTER?int32_t(millis()-startAt):-99999;
  w[16]=layerIndex+1;w[17]=progress();w[18]=listenID;w[19]=cursor/16;
  for(unsigned i=0;i<5;i++){
    auto &t=tracks[i];w[20+i*4]=t.tx;w[21+i*4]=t.len;w[22+i*4]=t.hash;w[23+i*4]=t.order;
    if(i<4){w[40+i]=previews[i].id;w[44+i]=previews[i].hash;}
  }
  w[48]=replayTicket;w[49]=usedMask;Radio::publish(s);
}
void lightMain(uint32_t now) {
  if(!reached(now,nextLed)) return;
  nextLed=now+40;
  pixels.clear();
  const unsigned L=PIXELS_PER_LAYER, all=LAYERS*L;
  const uint32_t mix=mixedColor();
  if(sealed){
    // 한 색으로 천천히 밝아졌다 어두워지며 PC 연주곡을 기다립니다.
    const unsigned phase=now%2400u;
    const unsigned waiting=32u+53u*(phase<1200u?phase:2400u-phase)/1200u;
    paint(0,all,mix,tracks[4].tx?85u:waiting);
  }else{
    for(int k=0;k<4;k++) if(tracks[k].tx){
      bool active=sound==INSTRUMENTS && k==layerIndex;
      paint((tracks[k].order-1)*L,L,blendColor(instrumentColor(k),mix,turns),active?100:85);
    }
  }
  pixels.show();
}
void beginCup(){
  hardware();
  for(int i=0;i<5;i++) tracks[i].alloc(i==4?SONG_CAP:LAYER_SAMPLES);
  storeOK=roundStore.begin("soundcup",false);
  if(storeOK) wipe=roundStore.getUInt("wipe",0);
  else Serial.println("WARN | reset storage unavailable");
  bootID=freshID(); resetRound();publishMain(); Radio::begin();
  Serial.println("INIT MAIN | SoundCup-Main | S = status");
}
void mixStep(uint32_t now){
  lastTurn=now;
  if(++turns>=MIX_TURNS){
    Radio::cancel(); for(int i=0;i<4;i++)discardScratch(i);
    sealed=true; turns=MIX_TURNS; upright=false; tiltedAt=0;
    piezo.reset(now); shake.clearSequence(); nextLed=now;
    Serial.println("MIX READY | waiting for PC instrumental");
  }
}
#include "Status.hpp"
void runCup(){
  Radio::service(command);
  uint32_t now=millis();
  button.pressed(now);sensor.poll(now);
  const bool imu=imuOK(now);
  if(!sealed && turns && now-lastTurn>MIX_WINDOW_MS){turns=0;shake.clearSequence();}
  bool idle=sound==SILENT;
  bool ready=!sealed && countIn>=2 && !outstanding(now);
  bool move=shake.poll(now,ready && imu && sensor.angle<55 && !button.raw);
  bool moving=shake.moving(now);
  const bool calm=!lastTurn || now-lastTurn>=SHAKE_QUIET_MS;
  if(imu && sensor.angle<40 && calm && !moving) upright=true;
  const bool tipping=imu && upright && now-sensor.lastAngle<80 && sensor.tilted && sensor.angle>=TILT_START_DEG && calm;
  // 버튼을 잡고 기울인 뒤 손을 떼어도 같은 기울기에서는 삭제하지 않습니다.
  if(tipping && (button.stable||button.raw)) upright=false;
  if(!tipping||!upright) tiltedAt=0;
  else if(!tiltedAt) tiltedAt=now;
  else if(now-tiltedAt>=POUR_HOLD_MS){
    upright=false; tiltedAt=0;
    if(countIn){resetRound(false);publishMain();return;}
  }
  bool tap=piezo.poll(now,idle&&countIn&&calm&&(!imu||sensor.angle<35),countIn!=0,moving||move);
  if(ready && move){
    if(!idle)silence();
    mixStep(now); tiltedAt=0; upright=false;
  }else if(tap && idle && countIn)startPlayback();
  lightMain(now);playBlock(millis());
  publishMain();
  Status::poll(millis());
  if(!io.speakerOn)delay(1);
}
