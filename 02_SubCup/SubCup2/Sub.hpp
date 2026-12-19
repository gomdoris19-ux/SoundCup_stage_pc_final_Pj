#pragma once
#include "CupBLE.h"
#include <Preferences.h>
Preferences subStore;
bool subStoreOK=false;
static_assert(CUP_ID==1 || CUP_ID==2,"Sub config");

// 한 번에 한 소리. 같은 서브컵을 다시 채우면 다음 악기를 맡습니다.
Track clip, target;
unsigned bank=0;
unsigned slotNo(unsigned i){return CUP_ID+2*i;}
unsigned bitAt(unsigned i){return 1u<<(slotNo(i)-1);}
unsigned localMask(){return clip.tx?bitAt(bank):0;}
enum Mode { REST, REC, REVIEW, LOAD_AUDIO, DRAIN, REQUEST };
Mode mode=REST;
bool instrument=false,closedRound=false,armedPour=false,pcAvailable=false;
unsigned pos=0,pct=0,epoch=0,used=0,lastWipe=0,bootID=0;
uint32_t lastSync=0,nextLed=0,since=0,tiltedAt=0,warnAt=0;
uint32_t lastShake=0,buttonAt=0,recordAt=0;
bool withButton=false,recordCandidate=false;
constexpr unsigned SUB_TURNS=3,EMPTY_MS=1200;
unsigned shakes=0;
bool linked(uint32_t now){return epoch && Radio::connected() && pcAvailable && now-lastSync<4200;}
void rest(){
  Radio::cancel();io.mic(false);io.speaker(false);mode=REST;pct=pos=0;
  recordCandidate=false;piezo.reset(millis());nextLed=0;
  shakes=0;shake.clearSequence();
}
void wipeLocal(){
  rest();memset(clip.data,0,LAYER_SAMPLES);memset(target.data,0,LAYER_SAMPLES);
  clip.clear();target.clear();instrument=false;warnAt=tiltedAt=lastShake=0;armedPour=false;
  button.sync();pixels.clear();pixels.show();
  Serial.printf("SUB %u | CLEARED\n",unsigned(CUP_ID));
}
int vacant(){
  if(clip.tx||closedRound)return -1;
  for(unsigned i=0;i<2;i++)if(!(used&bitAt(i)))return int(i);
  return -1;
}
unsigned stateCode(uint32_t now){
  if(mode==REC)return 2;
  if(mode==REVIEW)return instrument?8:3;
  if(mode==LOAD_AUDIO)return 4;
  if(mode==DRAIN)return 6;
  if(mode==REQUEST)return 7;
  if(warnAt&&now-warnAt<2600)return instrument?10:9;
  if(!clip.tx)return 0;
  return instrument?5:1;
}
// Record from the bottom up. One complete ring at 0, 5, 10 and 15 seconds.
static unsigned recordLayers(unsigned progress){
  return min(unsigned(LAYERS),1u+min(100u,progress)*unsigned(LAYERS)/100u);
}
void lightSub(uint32_t now){
  if(!reached(now,nextLed))return;
  nextLed=now+30;pixels.clear();
  const unsigned all=PIXELS_PER_LAYER*LAYERS;
  const uint32_t c=instrument?instrumentColor(slotNo(bank)-1):colors[slotNo(bank)-1];
  if(mode==REC)paint(0,recordLayers(pct)*PIXELS_PER_LAYER,0xff2114);
  else if(clip.tx){
    if(mode==DRAIN){
      // 맨 위층부터 꺼집니다. paint의 논리 인덱스 0은 맨 아래입니다.
      const unsigned off=(pct/25)*PIXELS_PER_LAYER;
      paint(0,all-off,c,85);
    }else{
      paint(0,all,c,mode==REVIEW?100:85);
      if(mode==REQUEST||mode==LOAD_AUDIO)paint((now/45)%all,1,0xfffaf5);
      if(warnAt && now-warnAt<1600 && (now/200)%2)paint(0,3,0xff9200);
    }
  }
  pixels.show();
}
void transferError(){
  Serial.println(mode==REQUEST?"MIDI FAILED | original retained":"MOVE FAILED | instrument retained");
  rest();warnAt=millis();
}

void submit(bool convert){
  if(!clip.tx||convert==instrument||mode==DRAIN||mode==LOAD_AUDIO||mode==REQUEST)return;
  rest();warnAt=0;mode=convert?REQUEST:LOAD_AUDIO;since=millis();
  if(!linked(since)||closedRound||(used&bitAt(bank))){transferError();return;}
  Serial.println(convert?"MIDI | PC requested":"MOVE | waiting for verified layer");
}
void command(const Radio::Packet &p){
  using namespace Radio;
  const unsigned op=p.op(),tx=p.val(2),len=p.val(3),hash=p.val(4);
  if(op==RESET_ALL){
    if(tx && tx!=lastWipe){
      wipeLocal();lastWipe=tx;epoch=0;used=0;closedRound=false;pcAvailable=false;
      if(subStoreOK&&subStore.putUInt("bleWipe",tx)!=sizeof(uint32_t))Serial.println("WARN | reset storage");
    }
    return;
  }
  if(op==SYNC){
    if(!p.val(1))return;
    if(epoch && epoch!=p.val(1) && (mode==REQUEST||mode==LOAD_AUDIO||mode==DRAIN))rest();
    epoch=p.val(1);closedRound=p.bytes[2]&1;pcAvailable=p.bytes[2]&2;used=p.bytes[3];
    lastSync=millis();
    if(instrument&&clip.tx&&p.slot()==slotNo(bank)&&(used & bitAt(bank))&&tx==clip.tx&&len==clip.hash){
      Serial.printf("MOVED %u\n",slotNo(bank));wipeLocal();
    }
    if(closedRound && (mode==LOAD_AUDIO||mode==REQUEST||mode==DRAIN))rest();
    return;
  }
  if(!clip.tx||p.slot()!=slotNo(bank))return;
  if(op==PART){
    if(mode!=REQUEST || !rx.append(p))return;
    outgoing.cancel();
    memset(clip.data,0,LAYER_SAMPLES);
    uint8_t *old=clip.data;clip.data=target.data;target.data=old;
    clip.len=rx.len;clip.hash=rx.hash;instrument=true;
    rx=Incoming{};rest();warnAt=0;
    Serial.printf("MIDI OK slot=%u bytes=%u\n",slotNo(bank),clip.len);
    return;
  }
  if(p.val(1)!=epoch||tx!=clip.tx||!linked(millis())||closedRound)return;
  if(op==READ_TRACK && (instrument||mode==REQUEST)){
    outgoing.request(p,clip);return;
  }
  if(op==BEGIN_TRACK && mode==REQUEST && !instrument && len>=RATE/2 && len<=LAYER_SAMPLES){
    outgoing.cancel();rx.start(p,target.data);return;
  }
  if(op==DRAIN_NOW && mode==LOAD_AUDIO && instrument && len==clip.len && hash==clip.hash){
    mode=DRAIN;since=millis();pct=0;nextLed=0;Serial.println("MOVE | silent LED sequence");
  }
  if(op==REJECT && (mode==REQUEST||mode==LOAD_AUDIO))transferError();
}
void publishSub(){
  Radio::Snapshot s;Radio::header(s,bootID,epoch,lastWipe);
  auto *w=s.w;w[11]=stateCode(millis());w[12]=(clip.tx||mode==REC)?slotNo(bank):0;w[13]=pct;
  w[14]=clip.tx;w[15]=clip.len;w[16]=clip.hash;w[17]=instrument;w[18]=localMask();
  Radio::publish(s);
}
void review(){
  if(!clip.tx||mode!=REST)return;
  mode=REVIEW;pos=pct=0;nextLed=0;warnAt=0;
}
void reviewBlock(){
  if(pos>=clip.len+(DMA_BLOCKS+1)*BLOCK){rest();return;}
  for(unsigned i=0;i<BLOCK;i++)io.sample(i,pos+i<clip.len?decodeMu(clip.data[pos+i]):0);
  io.emitBlock();pos+=BLOCK;pct=pos>=clip.len?100:100*pos/clip.len;
}
void endRecord(){
  io.mic(false);
  if(pos>=RATE/2){
    clip.len=pos;clip.hash=digest(clip.data,pos);clip.tx=freshID();instrument=false;warnAt=0;
    Serial.printf("REC OK slot=%u bytes=%u\n",slotNo(bank),pos);
    rest();
  }else{wipeLocal();warnAt=millis();}
}
void beginCup(){
  hardware();
  subStoreOK=subStore.begin("soundcup-sub",false);
  if(subStoreOK) lastWipe=subStore.getUInt("bleWipe",0);
  else Serial.println("WARN | reset storage unavailable");
  clip.alloc(LAYER_SAMPLES);
  target.alloc(LAYER_SAMPLES);

  bootID=freshID(); publishSub();Radio::begin();
}
// 한 번의 기울임은 한 번만 처리합니다. 도중에 버튼을 놓아도 초기화로 바뀌지 않습니다.
bool tiltAction(uint32_t now){
  if(mode==LOAD_AUDIO||mode==DRAIN)return false;
  if(imuOK(now)&&sensor.angle<35 && (!lastShake||now-lastShake>=SHAKE_QUIET_MS))armedPour=true;
  bool tilt=imuOK(now)&&armedPour&&now-sensor.lastAngle<80&&sensor.tilted&&sensor.angle>=TILT_START_DEG;
  if(!tilt){tiltedAt=0;return false;}
  if(!tiltedAt){tiltedAt=now;withButton=button.raw||button.stable;}
  if((withButton && !button.raw&&!button.stable)||(!withButton&&(button.raw||button.stable))){
    armedPour=false;tiltedAt=0;return false;
  }
  if(now-tiltedAt<POUR_HOLD_MS)return false;
  armedPour=false;tiltedAt=0;recordCandidate=false;
  if(!withButton)wipeLocal();
  else if(button.stable&&button.raw&&now-buttonAt>=HOLD_BUTTON_MS&&instrument&&clip.tx)submit(false);
  else if(clip.tx&&!instrument)warnAt=now;
  return true;
}
#include "Status.hpp"
void runCup(){
  Radio::service(command);
  uint32_t now=millis();
  bool wasDown=button.stable,press=button.pressed(now);
  if(press)buttonAt=now;
  bool released=wasDown&&!button.stable;
  sensor.poll(now);
  const bool still=(!imuOK(now)||sensor.angle<35);
  bool canShake=(mode==REST||mode==REVIEW)&&!instrument&&clip.tx&&imuOK(now)&&sensor.angle<55&&!button.raw&&!button.stable;
  bool move=shake.poll(now,canShake);
  if(shakes && now-lastShake>MIX_WINDOW_MS)shakes=0;
  bool calm=!lastShake||now-lastShake>=SHAKE_QUIET_MS;
  bool tap=piezo.poll(now,mode==REST&&still&&calm,clip.tx!=0,move||shake.moving(now));
  if(mode==DRAIN){
    // 자세와 버튼을 무시하고 마지막 층이 꺼진 뒤에만 확정을 요청합니다.
    unsigned elapsed=now-since;
    unsigned step=elapsed>=EMPTY_MS?4:elapsed/(EMPTY_MS/4);
    if(step*25!=pct){
      pct=step*25;nextLed=0;lightSub(now);
    }
    if(elapsed>EMPTY_MS+30000u)transferError();
  }else if(tiltAction(now)){
    // 이번 기울기는 이미 처리했습니다.
  }else if(mode==REQUEST||mode==LOAD_AUDIO){
    // 잠깐의 연결 손실에는 현재 위치부터 이어 받습니다. 실패하면 기존 소리를 유지합니다.
    if((!linked(now) && now-lastSync>30000u) || now-since>300000u)transferError();
  }
  else if(mode==REC){
    if(press)endRecord();
    else if(now-recordAt<140)io.capture(nullptr);
    else{
      io.capture(clip.data+pos);pos+=BLOCK;pct=100*pos/LAYER_SAMPLES;
      if(pos==LAYER_SAMPLES)endRecord();
    }
  }else if(move && canShake){
    lastShake=now;armedPour=false;tiltedAt=0;piezo.reset(now);
    if(++shakes>=SUB_TURNS)submit(true);
    else if(mode==REVIEW){io.speaker(false);mode=REST;pos=pct=0;}
  }else if(mode==REVIEW){
    if(press)rest();else reviewBlock();
  }else if(tap)review();
  else if(press){
    recordCandidate=!clip.tx && still && vacant()>=0;
  }else if(released && recordCandidate){
    recordCandidate=false;int i=vacant();
    if(now-buttonAt<HOLD_BUTTON_MS && still && i>=0){
      bank=unsigned(i);mode=REC;pos=pct=0;recordAt=now;warnAt=0;
      nextLed=0;io.mic(true);
    }
  }
  lightSub(millis());
  publishSub();Status::poll(millis());
  if(!io.speakerOn&&!io.micOn)delay(1);
}
