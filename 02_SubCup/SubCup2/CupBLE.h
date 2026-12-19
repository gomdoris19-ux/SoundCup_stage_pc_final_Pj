#pragma once
#include "Board.h"
#include <esp_arduino_version.h>
#include "esp32-hal-alloc-ble-mem.h"
#if !defined(CONFIG_BT_NIMBLE_ENABLED)
#error "SoundCup BLE needs ESP32-S3 with Arduino ESP32 core 3.3.13 or 4.0.0 (NimBLE)."
#endif
extern "C" {
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "host/ble_hs.h"
#include "host/ble_store.h"
#include "host/util/util.h"
#include "services/gap/ble_svc_gap.h"
#include "services/gatt/ble_svc_gatt.h"
void ble_store_config_init(void);
}
#include <atomic>
#include "SecureLink.h"
// The host only handles GATT messages. All changes to audio, LEDs and sensor state
// happen on the Arduino loop task. Little-endian wire format, version SC5.
namespace Radio {
enum Command:uint8_t { PING=1, SYNC=2, BEGIN_TRACK=3, PART=4, READ_TRACK=5, DRAIN_NOW=6,
                        COMMIT=7, REJECT=8, REPLAY=9, RESET_ALL=10, DISCARD=11 };
constexpr unsigned WORDS=50, MAX_FRAME=244;
struct Packet {
  uint16_t size;
  uint8_t bytes[MAX_FRAME];
  uint32_t val(int i) const {uint32_t v; memcpy(&v,bytes+i*4,4);return v;}
  uint8_t op() const{return bytes[0];}
  unsigned slot() const{return bytes[1];}
};
struct Snapshot {uint32_t w[WORDS]{};};
static Snapshot latest,readCopy;
static portMUX_TYPE mux=portMUX_INITIALIZER_UNLOCKED;
static QueueHandle_t queue;
static std::atomic<uint16_t> handle{BLE_HS_CONN_HANDLE_NONE},payload{20};
static std::atomic<bool> notify{false};
static std::atomic<unsigned> drops{0},generation{0};
static uint8_t addrType;
static uint16_t notifyHandle=0;
static ble_gatt_svc_def gattTable[2]{};
static ble_gatt_chr_def chars[5]{};
static const ble_uuid128_t uuid[]={
#define SC_UUID(x) BLE_UUID128_INIT(0x83,0x6b,0x0b,0x96,0x8f,0x23,0x66,0xbb,0x54,0x44,0xb2,0x9b,x,0x00,0x34,0x5c)
  SC_UUID(0), SC_UUID(1), SC_UUID(2), SC_UUID(3), SC_UUID(4)
#undef SC_UUID
};
static bool connected(){return handle.load()!=BLE_HS_CONN_HANDLE_NONE && SecureLink::active.load();}
static void trace(const char *type,int rc,int detail=0);
static std::atomic<uint32_t> linkAt{0},lastReadMs{0};
static std::atomic<unsigned> attMtu{0};
static uint8_t wireRead[220],wireWrite[244],hello[20];
static int access(uint16_t conn,uint16_t,ble_gatt_access_ctxt *ctx,void *arg){
  if(conn!=handle.load())return BLE_ATT_ERR_UNLIKELY;
  const bool exchange=arg==&chars[3];
  if(ctx->op==BLE_GATT_ACCESS_OP_READ_CHR){
    if(exchange){
      if(ctx->offset==0){
        if(SecureLink::call(SecureLink::Hello,nullptr,0,hello))return BLE_ATT_ERR_UNLIKELY;
        if(ble_att_mtu(conn)<63)hello[2]=0;
        trace("HELLO",0);
      }
      return os_mbuf_append(ctx->om,hello,sizeof hello)?BLE_ATT_ERR_INSUFFICIENT_RES:0;
    }
    if(!connected())return BLE_ATT_ERR_UNLIKELY;
    if(ctx->offset==0){
      portENTER_CRITICAL(&mux);readCopy=latest;portEXIT_CRITICAL(&mux);
      readCopy.w[4]=payload;
      int rc=SecureLink::call(SecureLink::Status,(const uint8_t*)&readCopy,sizeof readCopy,wireRead);
      if(rc){trace("STATUS FAIL",rc);return BLE_ATT_ERR_UNLIKELY;}
    }
    if(os_mbuf_append(ctx->om,wireRead,sizeof wireRead))return BLE_ATT_ERR_INSUFFICIENT_RES;
    if(ctx->offset==0)lastReadMs=millis();
    return 0;
  }
  if(ctx->op!=BLE_GATT_ACCESS_OP_WRITE_CHR)return BLE_ATT_ERR_UNLIKELY;
  const size_t n=OS_MBUF_PKTLEN(ctx->om);
  if(n>sizeof wireWrite||os_mbuf_copydata(ctx->om,0,n,wireWrite))return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
  if(exchange){
    if(n!=60||ble_att_mtu(conn)<63)return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
    int rc=SecureLink::call(SecureLink::Open,wireWrite,n);
    trace(rc?"AUTH FAIL":"AUTH OK",rc);
    if(rc)return BLE_ATT_ERR_UNLIKELY;
    attMtu=ble_att_mtu(conn);lastReadMs=0;
    payload=min(224u,unsigned(ble_att_mtu(conn)-23));
    ++generation;xQueueReset(queue);
    return 0;
  }
  if(!connected()||n<33)return BLE_ATT_ERR_UNLIKELY;
  Packet p{};p.size=n-SecureLink::overhead;
  if(SecureLink::call(SecureLink::Control,wireWrite,n,p.bytes)){
    ++drops;return BLE_ATT_ERR_UNLIKELY;
  }
  if(p.op()!=PART&&p.size!=20)return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
  if(xQueueSend(queue,&p,0)!=pdTRUE){++drops;return BLE_ATT_ERR_INSUFFICIENT_RES;}
  return 0;
}
// The application task is the sole owner of advertising setup. GAP callbacks
// only request a check, so the controller has time to finish a disconnect.
#if MYNEWT_VAL(BLE_EXT_ADV)
static constexpr char advAPI[]="EXT/legacy-PDU";
static bool advActive(){return ble_gap_ext_adv_active(0);}
#else
static constexpr char advAPI[]="LEGACY";
static bool advActive(){return ble_gap_adv_active();}
#endif
static std::atomic<bool> hostReady{false},checkSoon{false},newSync{false};
static const char *advStep="sync";
static int advError=0;
static bool advConfigured=false,advLoaded=false;
static int lastAuth=-1,lastEnd=-1;
static void describe(){
  const char *state=handle!=BLE_HS_CONN_HANDLE_NONE?(connected()?"CONNECTED":"AUTH"):
    !hostReady?"SYNC":advActive()?"ON":advError?"ERROR":"WAIT";
  Serial.printf("BLE STATUS | %s | ADV=%s | api=%s | step=%s rc=%d | core=%d.%d.%d\n",
    CUP_NAME,state,advAPI,advStep,advError,ESP_ARDUINO_VERSION_MAJOR,ESP_ARDUINO_VERSION_MINOR,ESP_ARDUINO_VERSION_PATCH);
  Serial.printf("BLE LAST | auth=%d end=%d | SC5=%u notify=%u crypto=%d | -1=none\n",
    lastAuth,lastEnd,unsigned(connected()),unsigned(notify.load()),SecureLink::code.load());
}
static void synced(){newSync=true;hostReady=true;checkSoon=true;}

// Send short messages to the application loop. A closed serial monitor must
// never block NimBLE's host during a GATT operation.
struct LinkEvent {const char *type;int rc;int detail;};
static QueueHandle_t linkEvents;
static void trace(const char *type,int rc,int detail){
  LinkEvent e{type,rc,detail};
  xQueueSend(linkEvents,&e,0);
}
static void drainEvents(){
  LinkEvent e;
  while(xQueueReceive(linkEvents,&e,0)==pdTRUE){
    if(!strcmp(e.type,"LINK")&&!e.rc){lastAuth=lastEnd=-1;}
    if(!strncmp(e.type,"AUTH ",5))lastAuth=e.rc;
    if(!strcmp(e.type,"END"))lastEnd=e.rc;
    Serial.printf("BLE %s | %s | rc=%d (0x%X)",e.type,CUP_NAME,e.rc,unsigned(e.rc));
    if(!strcmp(e.type,"END")&&e.rc==0x213)Serial.print(" | PC ended link");
    if(!strcmp(e.type,"LINK")&&!e.rc)Serial.print(" | waiting for PC");
    if(!strcmp(e.type,"NOTIFY"))Serial.printf(" | enabled=%d",e.detail);
    if(!strcmp(e.type,"MTU"))Serial.printf(" | ATT=%d",e.detail);
    Serial.println();
  }
}
// Explicit USB command only. Never erase audio, preferences or other NVS data.
static void clearBonds(){
  if(!hostReady||!ble_hs_synced()||handle!=BLE_HS_CONN_HANDLE_NONE){
    Serial.println("BLE UNPAIR BUSY | close the PC tab and wait for ADV=ON");return;
  }
  ble_addr_t peers[CONFIG_BT_NIMBLE_MAX_BONDS]{};
  int count=0,done=0;
  int rc=ble_store_util_bonded_peers(peers,&count,CONFIG_BT_NIMBLE_MAX_BONDS);
  for(int i=0;!rc&&i<count;i++){
    if(handle!=BLE_HS_CONN_HANDLE_NONE){rc=BLE_HS_EBUSY;break;}
    rc=ble_gap_unpair(&peers[i]);
    if(!rc)++done;
  }
  Serial.printf("BLE UNPAIR %s | %s | removed=%d rc=%d\n",rc?"FAIL":"OK",CUP_NAME,done,rc);
}
static bool serialByte(char c){
  static const char token[]="!UNPAIR!";
  static unsigned pos=0;
  static uint32_t last=0;
  uint32_t now=millis();
  if(now-last>2500)pos=0;
  if(!pos&&c!='!')return false;
  last=now;
  if(c==token[pos]){
    if(++pos==sizeof(token)-1){pos=0;clearBonds();}
  }else pos=c=='!'?1:0;
  return true;
}
static int events(ble_gap_event *ev,void*){
  switch(ev->type){
    case BLE_GAP_EVENT_CONNECT:{
      trace("LINK",ev->connect.status);
      if(ev->connect.status){checkSoon=true;break;}
      const uint16_t h=ev->connect.conn_handle;
      if(handle!=BLE_HS_CONN_HANDLE_NONE){ble_gap_terminate(h,BLE_ERR_REM_USER_CONN_TERM);break;}
      payload=20;notify=false;lastReadMs=0;attMtu=23;linkAt=millis();handle=h;++generation;
      break;
    }
    case BLE_GAP_EVENT_MTU:
      if(ev->mtu.conn_handle==handle && ev->mtu.value>=23){
        attMtu=ev->mtu.value;
        payload=ev->mtu.value>=63?min(unsigned(ev->mtu.value-23),224u):20u;
        trace("MTU",0,ev->mtu.value);
      }
      break;
    case BLE_GAP_EVENT_SUBSCRIBE:
      if(ev->subscribe.conn_handle==handle && ev->subscribe.attr_handle==notifyHandle){
        notify=ev->subscribe.cur_notify;trace("NOTIFY",0,notify?1:0);
      }
      break;
    case BLE_GAP_EVENT_DISCONNECT:
      if(ev->disconnect.conn.conn_handle==handle){
        trace("END",ev->disconnect.reason);
        handle=BLE_HS_CONN_HANDLE_NONE;attMtu=0;lastReadMs=0;notify=false;SecureLink::call(SecureLink::Close);payload=20;++generation;
        xQueueReset(queue);checkSoon=true;
      }
      break;
    case BLE_GAP_EVENT_ADV_COMPLETE:checkSoon=true;break;
    default:break;
  }
  return 0;
}
// Wait until the protected read and subscription are finished before asking
// for a shorter interval. Windows can also choose to keep its own interval.
static void tuneLink(){
  static unsigned session=0;
  static uint32_t since=0;
  static bool sent=false;
  if(!connected()||!notify){since=0;return;}
  const unsigned current=generation;
  if(session!=current){session=current;since=0;sent=false;}
  if(sent)return;
  if(!since){since=millis();return;}
  if(millis()-since<1600)return;
  const uint16_t h=handle;
  if(h==BLE_HS_CONN_HANDLE_NONE||current!=generation)return;
  sent=true;
  ble_gap_upd_params p{};
  p.itvl_min=12;p.itvl_max=24;p.latency=0;p.supervision_timeout=500;
  int rc=ble_gap_update_params(h,&p);
  if(rc)trace("INTERVAL",rc);
}
static int startAdvertising(){
  if(!advLoaded){
    advStep="address";
    int rc=ble_hs_util_ensure_addr(0);
    if(rc)return rc;
    if((rc=ble_hs_id_infer_auto(0,&addrType)))return rc;
    // Flags and complete name in the first packet, even on passive scans.
    // The complete 128-bit SC5 service UUID is in the scan response.
    constexpr size_t n=sizeof(CUP_NAME)-1;
    static_assert(n>0 && n+5<=31,"CUP_NAME must fit in a legacy advertisement");
    uint8_t data[n+5]={2,0x01,0x06,uint8_t(n+1),0x09};
    memcpy(data+5,CUP_NAME,n);
    uint8_t rsp[18]={17,0x07};
    memcpy(rsp+2,uuid[0].value,16);
#if MYNEWT_VAL(BLE_EXT_ADV)
    // This NimBLE build replaces the old ble_gap_adv_* setters with ENOTSUP.
    // Use the extended API, with a connectable BLE 4-compatible ADV_IND PDU.
    if(!advConfigured){
      advStep="configure";
      ble_gap_ext_adv_params p{};
      p.legacy_pdu=1;p.connectable=1;p.scannable=1;p.own_addr_type=addrType;
      p.primary_phy=BLE_HCI_LE_PHY_1M;p.secondary_phy=BLE_HCI_LE_PHY_1M;
      p.channel_map=7;p.itvl_min=160;p.itvl_max=240;
      if((rc=ble_gap_ext_adv_configure(0,&p,nullptr,events,nullptr)))return rc;
      advConfigured=true;
    }
    advStep="name";
    auto *ad=ble_hs_mbuf_from_flat(data,sizeof data);
    if(!ad)return BLE_HS_ENOMEM;
    if((rc=ble_gap_ext_adv_set_data(0,ad)))return rc;
    advStep="response";
    auto *sr=ble_hs_mbuf_from_flat(rsp,sizeof rsp);
    if(!sr)return BLE_HS_ENOMEM;
    if((rc=ble_gap_ext_adv_rsp_set_data(0,sr)))return rc;
#else
    advStep="name";
    if((rc=ble_gap_adv_set_data(data,sizeof data)))return rc;
    advStep="response";
    if((rc=ble_gap_adv_rsp_set_data(rsp,sizeof rsp)))return rc;
#endif
    advLoaded=true;
  }
  advStep="start";
#if MYNEWT_VAL(BLE_EXT_ADV)
  return ble_gap_ext_adv_start(0,0,0);
#else
  ble_gap_adv_params p{};
  p.conn_mode=BLE_GAP_CONN_MODE_UND;p.disc_mode=BLE_GAP_DISC_MODE_GEN;
  p.itvl_min=160;p.itvl_max=240;
  return ble_gap_adv_start(addrType,nullptr,BLE_HS_FOREVER,&p,events,nullptr);
#endif
}
static void monitorAdvertising(){
  static uint32_t last=0;
  uint32_t now=millis();
  if(!hostReady || handle!=BLE_HS_CONN_HANDLE_NONE)return;
  if(!checkSoon.exchange(false) && now-last<(advError?3000u:1000u))return;
  last=now;
  if(!ble_hs_synced())return;
  if(newSync.exchange(false)){advLoaded=advConfigured=false;advError=0;advStep="sync";}
  if(advActive())return;
  int rc=startAdvertising();
  if(handle!=BLE_HS_CONN_HANDLE_NONE || !hostReady)return;
  if(!rc && !advActive()){advStep="confirm";rc=BLE_HS_EAGAIN;}
  advError=rc;
  if(rc){
    if(!advActive())advLoaded=false;
    Serial.printf("BLE ADV FAIL | %s | step=%s rc=%d%s | api=%s | retry=3s\n",
      CUP_NAME,advStep,rc,rc==BLE_HS_ENOTSUP?" ENOTSUP":"",advAPI);
    return;
  }
  advStep="active";
  Serial.printf("BLE ADV OK | %s | SC5 | api=%s\n",CUP_NAME,advAPI);
}
static void host(void*){nimble_port_run();nimble_port_freertos_deinit();}
static void begin(){
  SecureLink::begin();
  linkEvents=xQueueCreate(20,sizeof(LinkEvent));if(!linkEvents)fail("BLE event queue");
  queue=xQueueCreate(40,sizeof(Packet));if(!queue)fail("BLE queue");
  if(nimble_port_init()!=ESP_OK)fail("NimBLE init");
  ble_hs_cfg.sync_cb=synced;
  ble_hs_cfg.reset_cb=[](int reason){trace("HOST RESET",reason);hostReady=false;payload=20;handle=BLE_HS_CONN_HANDLE_NONE;attMtu=0;lastReadMs=0;notify=false;SecureLink::call(SecureLink::Close);++generation;xQueueReset(queue);};
  ble_hs_cfg.store_status_cb=ble_store_util_status_rr;
  ble_hs_cfg.sm_io_cap=BLE_HS_IO_NO_INPUT_OUTPUT;ble_hs_cfg.sm_bonding=0;ble_hs_cfg.sm_mitm=0;ble_hs_cfg.sm_sc=1;
  ble_hs_cfg.sm_our_key_dist=ble_hs_cfg.sm_their_key_dist=BLE_SM_PAIR_KEY_DIST_ENC|BLE_SM_PAIR_KEY_DIST_ID;
  ble_store_config_init();ble_svc_gap_init();ble_svc_gatt_init();
  ble_svc_gap_device_name_set(CUP_NAME);ble_att_set_preferred_mtu(247);
  gattTable[0].type=BLE_GATT_SVC_TYPE_PRIMARY;gattTable[0].uuid=&uuid[0].u;gattTable[0].characteristics=chars;
  for(int i=0;i<4;i++){chars[i].uuid=&uuid[i+1].u;chars[i].access_cb=access;chars[i].arg=&chars[i];}
  chars[0].flags=BLE_GATT_CHR_F_READ;
  chars[1].flags=BLE_GATT_CHR_F_WRITE|BLE_GATT_CHR_F_WRITE_NO_RSP;
  chars[2].flags=BLE_GATT_CHR_F_NOTIFY;chars[2].val_handle=&notifyHandle;
  chars[3].flags=BLE_GATT_CHR_F_READ|BLE_GATT_CHR_F_WRITE;
  if(ble_gatts_count_cfg(gattTable)||ble_gatts_add_svcs(gattTable))fail("GATT service");
  Serial.printf("BLE INIT | %s | v3.4.1 SC5 | direct AES-GCM | api=%s | core=%d.%d.%d\n",CUP_NAME,advAPI,
    ESP_ARDUINO_VERSION_MAJOR,ESP_ARDUINO_VERSION_MINOR,ESP_ARDUINO_VERSION_PATCH);
  nimble_port_freertos_init(host);
}
struct Incoming {
  uint8_t *dest=nullptr;
  unsigned slot=0,tx=0,len=0,hash=0,pos=0;
  uint32_t touched=0;
  void cancel(){if(dest&&pos)memset(dest,0,pos);*this=Incoming{};}
  void start(const Packet &p,uint8_t *buf){
    if(dest==buf&&slot==p.slot()&&tx==p.val(2)&&len==p.val(3)&&hash==p.val(4)){touched=millis();return;}
    cancel();dest=buf;slot=p.slot();tx=p.val(2);len=p.val(3);hash=p.val(4);touched=millis();
  }
  bool append(const Packet &p){
    if(!dest||p.slot()!=slot||p.val(1)!=tx||p.val(2)!=pos||p.size-12u>len-pos)return false;
    memcpy(dest+pos,p.bytes+12,p.size-12);pos+=p.size-12;touched=millis();
    if(pos!=len)return false;
    if(digest(dest,len)!=hash){Serial.println("BLE RETRY | hash");++drops;cancel();return false;}
    return true;
  }
} rx;
struct Outgoing {
  const uint8_t *source=nullptr;
  unsigned tx=0,offset=0,end=0,session=0;
  void cancel(){source=nullptr;}
  void request(const Packet &p,Track &t){
    if(!t.tx||t.tx!=p.val(2)||p.val(3)>=t.len||!connected()||!notify)return;
    tx=t.tx;source=t.data;offset=p.val(3);session=generation;
    end=offset+min(min(unsigned(p.val(4)),t.len-offset),8192u);
  }
  void pump(){
    if(!source)return;
    if(!connected()||!notify||session!=generation||offset>=end){cancel();return;}
    // One short burst at a time, retried from the first missing byte by the PC.
    for(int i=0;i<3 && offset<end;i++){
      unsigned n=min(unsigned(payload.load())-8,end-offset);
      uint8_t frame[MAX_FRAME];memcpy(frame,&tx,4);memcpy(frame+4,&offset,4);memcpy(frame+8,source+offset,n);
      uint8_t sealed[244];
      const uint16_t dest=handle;
      if(session!=generation||!connected())return;
      if(SecureLink::call(SecureLink::Audio,frame,n+8,sealed)||session!=generation||dest!=handle)return;
      auto *om=ble_hs_mbuf_from_flat(sealed,n+8+SecureLink::overhead);
      if(!om || ble_gatts_notify_custom(dest,notifyHandle,om)!=0)return;
      offset+=n;
    }
    if(offset>=end)cancel();
  }
} outgoing;
static void cancel(){rx.cancel();outgoing.cancel();}
static void service(void (*command)(const Packet &)){
  drainEvents();
  monitorAdvertising();
  tuneLink();
  if(handle!=BLE_HS_CONN_HANDLE_NONE&&!connected()&&millis()-linkAt.load()>25000u){
    linkAt=millis();trace("AUTH TIMEOUT",BLE_HS_ETIMEOUT);
    ble_gap_terminate(handle,BLE_ERR_REM_USER_CONN_TERM);
  }
  Packet p;
  for(int i=0;i<32&&xQueueReceive(queue,&p,0)==pdTRUE;i++)command(p);
  if(rx.dest && millis()-rx.touched>30000u)rx.cancel();
  outgoing.pump();
}
static void header(Snapshot &s,unsigned boot,unsigned epoch,unsigned wipe){
  s.w[0]=0x53430050+CUP_ID;s.w[1]=boot;s.w[2]=epoch;s.w[3]=wipe;s.w[4]=payload;
  s.w[5]=rx.tx;s.w[6]=rx.pos;s.w[7]=rx.slot;s.w[8]=drops;
  s.w[9]=unsigned(sensor.angle);s.w[10]=imuOK(millis());
}
static void publish(const Snapshot &s){portENTER_CRITICAL(&mux);latest=s;portEXIT_CRITICAL(&mux);}
}
