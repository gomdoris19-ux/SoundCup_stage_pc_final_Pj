#pragma once
#include <stdarg.h>
// Read only the state already sampled by the application. Never reread the
// MPU, consume button/piezo events or start the microphone for monitoring.
namespace Status {
static bool automatic=true,asked=true,help=false;
static uint32_t interval=1000,last=0;
static char report[1800];
static size_t usedBytes=0,sent=0;
static const char *subName(unsigned n){
  static const char* names[]={"빈 컵","원음 보관","녹음","원음 재생","옮기기 준비","악기 보관",
    "옮기는 중","MIDI 변환","악기 재생","변환 확인","이동 확인"};
  return n<11?names[n]:"알 수 없음";
}
static void add(const char *fmt,...){
  if(usedBytes>=sizeof(report)-1)return;
  va_list ap;va_start(ap,fmt);
  const size_t freeBytes=sizeof(report)-usedBytes;
  const int n=vsnprintf(report+usedBytes,freeBytes,fmt,ap);va_end(ap);
  if(n>0)usedBytes+=size_t(n)<freeBytes?size_t(n):freeBytes-1;
}
// Drain small chunks into currently free USB/UART buffer space. A closed or
// slow serial monitor must not hold up I2S recording, playback or BLE.
static void pump(){
  if(sent>=usedBytes)return;
  const int room=Serial.availableForWrite();
  if(room<=0)return;
  size_t n=min(size_t(room),min(usedBytes-sent,size_t(96)));
  sent+=Serial.write((const uint8_t*)report+sent,n);
}
static void snapshot(uint32_t now){
  sent=usedBytes=0;
  const bool link=Radio::handle.load()!=BLE_HS_CONN_HANDLE_NONE;
  const bool auth=Radio::connected();
  const char *adv=link?(auth?"CONNECTED":"AUTH"):!Radio::hostReady?"SYNC":
     Radio::advActive()?"ON":Radio::advError?"ERROR":"WAIT";
  add("\n=== %s | 3.4.1 | %lus | %s %lums ===\n",CUP_NAME,(unsigned long)(now/1000),
    automatic?"AUTO":"수동",(unsigned long)interval);
  add("BLE STATUS | ADV=%s api=%s step=%s rc=%d | core=%d.%d.%d\n",adv,Radio::advAPI,
    Radio::advStep,Radio::advError,ESP_ARDUINO_VERSION_MAJOR,ESP_ARDUINO_VERSION_MINOR,ESP_ARDUINO_VERSION_PATCH);
  add("BLE LAST | auth=%d end=%d | SC5=%u notify=%u crypto=%d | MTU=%u data=%uB drop=%u\n",
    Radio::lastAuth,Radio::lastEnd,unsigned(auth),unsigned(Radio::notify.load()),SecureLink::code.load(),
    unsigned(Radio::attMtu.load()),link?unsigned(Radio::payload.load()):0u,Radio::drops.load());
  const uint32_t seen=Radio::lastReadMs.load();
  // A GATT read can finish on the BLE task just after the loop sampled now.
  const uint32_t readAge=seen-now<1000u?0u:now-seen;
  const bool pc=auth&&seen&&readAge<4200u;
  add("전시 PC    %s",pc?"응답 정상":auth?"응답 대기":link?"인증 대기":"연결 대기");
  if(auth&&seen)add("  최근 상태 읽기 %lums 전",(unsigned long)readAge);
  add("  회차 %u\n",epoch);
  if(Radio::rx.dest)add("수신 중    슬롯 %u  %u / %u B\n",Radio::rx.slot,Radio::rx.pos,Radio::rx.len);
  if(Radio::outgoing.source)add("송신 중    현재 구간 %u / %u B\n",Radio::outgoing.offset,Radio::outgoing.end);
  add("버튼       %s  누름 누계 %u  |  스피커 %s\n",button.stable?"눌림":"놓임",button.pressCount,io.speakerOn?"재생":"대기");
  if(PIEZO_DIGITAL)
    add("피에조 DO  현재=%d 대기=%d 펄스=%u",piezo.latest,piezo.idleLevel,piezo.edges);
  else
    add("피에조 ADC 현재=%d 기준=%.0f 최대편차=%d 임계=%d",piezo.latest,piezo.baseline,piezo.windowPeak,TAP_THRESHOLD);
  add("  유효 타격 누계 %u\n",piezo.accepted);
  piezo.windowPeak=0;
  const bool valid=imuOK(now);
  if(valid){
    const auto &v=sensor.rawAccel;
    add("MPU6050    OK | XYZ=(%.2f, %.2f, %.2f)g  ",v.x,v.y,v.z);
    if(sensor.lastAngle&&now-sensor.lastAngle<150)
      add("기울기 %.1f도 %s\n",sensor.angle,sensor.tilted?"기울임":"");
    else add("기울기 갱신 대기\n");
    add("흔들기     %s  현재 %.2fg  최대 %.2fg  임계 %.2fg\n",
      shake.moving(now)?"움직임":"대기",shake.strength,shake.windowPeak,SHAKE_THRESHOLD_G);
  }else if(!sensor.ready)add("MPU6050    초기화 실패 | %s\n",sensor.status);
  else add("MPU6050    수신 끊김 | 마지막 정상값 %lums 전\n",(unsigned long)(now-sensor.lastGood));
  shake.windowPeak=0;
#if CUP_ID == 0
  add("메인컵     %u/4층  섞기 %u/%u  %s",countIn,turns,MIX_TURNS,
    sound==MASTER?"완성곡 재생":sound==INSTRUMENTS?"위층부터 재생":sealed?
      (tracks[4].tx?"완성 · 툭 치면 재생":"완성곡 대기"):"담기 가능");
  if(sound!=SILENT)add(" %u%%",progress());
  if(tracks[4].tx)add("  곡 %.2f초",tracks[4].len/float(RATE));
  add("\n");
  for(int i=0;i<2;i++){
    const auto &r=subs[i];
    if(pc&&pcOnline(now)&&r.present)add("서브컵 %d   연결됨  %s  슬롯 %u  %u%%\n",i+1,subName(r.mode),r.slot,r.pct);
    else add("서브컵 %d   PC 경유 응답 대기\n",i+1);
  }
#else
  add("메인컵     %s\n",pc&&epoch&&now-lastSync<4200?
      (pcAvailable?"PC 경유 연결됨":"PC 경유 연결됨 · 악기 선택 대기"):"PC 경유 응답 대기");
  add("서브컵 %u   %s  슬롯 %u  진행 %u%%  흔들기 %u/%u\n",unsigned(CUP_ID),
      subName(stateCode(now)),clip.tx||mode==REC?slotNo(bank):0u,pct,shakes,SUB_TURNS);
  if(io.micOn)add("INMP441    녹음 %.2f초  최대 입력 %u%%  포화 %u회  LED %u/4층\n",
    pos/float(RATE),min(100u,(io.micPeak*100u+16384u)/32768u),io.clipped,recordLayers(pct));
  else add("INMP441    대기 · 녹음할 때만 측정\n");
  io.micPeak=0;io.clipped=0;
#endif
  add("S 상태 | A 자동 %s | F 간격 | ? 도움말\n",automatic?"켜짐":"꺼짐");
  if(help){
    add("F 1초/0.25초 전환 · A 자동 출력 전환 · S 즉시 한 번\n");
    add("auth/end -1=기록 없음 · SC5=1 인증 · notify=1 구독 · 최대값은 출력 구간 기준\n");
    help=false;
  }
}
static void poll(uint32_t now){
  for(int i=0;i<32&&Serial.available();i++){
    const char c=char(Serial.read());
    if(Radio::serialByte(c))continue;
    if(c=='a'||c=='A'){automatic=!automatic;asked=true;}
    if(c=='f'||c=='F'){interval=interval==1000?250:1000;asked=true;}
    if(c=='s'||c=='S'||c=='?'){asked=true;if(c=='?')help=true;}
  }
  if(asked||(automatic&&now-last>=interval)){
    last=now;asked=false;snapshot(now);
  }
  pump();
}
}
