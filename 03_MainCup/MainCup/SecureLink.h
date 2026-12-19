#pragma once
#include "CupKey.h"
#include <psa/crypto.h>
#include <freertos/semphr.h>
#include <atomic>

// SC5. A new, random AES-256 session key is wrapped by the local PC for
// each one-use cup challenge. Distinct IV domains for the three streams.
namespace SecureLink {
static_assert(sizeof(CUP_LINK_KEY)==32,"Cup key must be 32 bytes");
enum Action:uint8_t { Init,Close,Hello,Open,Status,Control,Audio };
static constexpr size_t overhead=20;
struct Work {Action what;const uint8_t *in;size_t n;uint8_t *out;};
static psa_key_id_t root{},key{};
static uint8_t challenge[20]{'S','C',5,CUP_ID};
static bool waiting=false;
static uint32_t statusSeq=0,controlSeq=0,audioSeq=0;
static std::atomic<bool> active{false};
static std::atomic<int> code{0};
static void wipe(uint8_t *b,size_t n){volatile uint8_t *v=b;while(n--)*v++=0;}
static psa_status_t loadAES(const uint8_t *raw,psa_key_id_t *dest,bool send){
  psa_key_attributes_t a=PSA_KEY_ATTRIBUTES_INIT;
  psa_set_key_type(&a,PSA_KEY_TYPE_AES);
  psa_set_key_bits(&a,256);
  psa_set_key_usage_flags(&a,PSA_KEY_USAGE_DECRYPT|(send?PSA_KEY_USAGE_ENCRYPT:0));
  psa_set_key_algorithm(&a,PSA_ALG_GCM);
  auto rc=psa_import_key(&a,raw,32,dest);
  psa_reset_key_attributes(&a);
  return rc;
}
static int execute(const Work &w){
  size_t len=0;
  if(w.what==Init){
    auto rc=psa_crypto_init();if(rc!=PSA_SUCCESS)return rc;
    return loadAES(CUP_LINK_KEY,&root,false);
  }
  if(w.what==Close){
    active=false;waiting=false;
    wipe(challenge+4,16);
    if(key){auto rc=psa_destroy_key(key);key=0;return rc;}
    return 0;
  }
  if(w.what==Hello){
    esp_fill_random(challenge+4,16);
    waiting=true;memcpy(w.out,challenge,20);return 0;
  }
  if(w.what==Open){
    if(!waiting||w.n!=60)return -1001;
    waiting=false;
    uint8_t raw[32]={};
    auto rc=psa_aead_decrypt(root,PSA_ALG_GCM,w.in,12,challenge,20,w.in+12,48,raw,32,&len);
    wipe(challenge+4,16);
    if(rc||len!=32){wipe(raw,32);return rc?rc:-1002;}
    psa_key_id_t next{};
    rc=loadAES(raw,&next,true);wipe(raw,32);
    if(rc)return rc;
    if(key)psa_destroy_key(key);
    key=next;
    controlSeq=statusSeq=audioSeq=0;
    active=true;return 0;
  }
  if(!active)return -1003;
  uint8_t iv[12]={'S','C',5,CUP_ID,0,0,0,0,0,0,0,0};
  if(w.what==Control){
    if(w.n<=overhead||w.n>244)return -1004;
    uint32_t n;memcpy(&n,w.in,4);
    if(n<=controlSeq)return -1005;
    iv[4]=2;memcpy(iv+8,&n,4);
    auto rc=psa_aead_decrypt(key,PSA_ALG_GCM,iv,12,nullptr,0,w.in+4,w.n-4,w.out,w.n-overhead,&len);
    if(rc||len!=w.n-overhead)return rc?rc:-1006;
    controlSeq=n;return 0;
  }
  if(w.what!=Status&&w.what!=Audio)return -1007;
  if(w.n>224)return -1008;
  uint32_t &seq=w.what==Status?statusSeq:audioSeq;
  if(seq==UINT32_MAX)return -1009;
  ++seq;
  iv[4]=w.what==Status?1:3;memcpy(iv+8,&seq,4);memcpy(w.out,&seq,4);
  auto rc=psa_aead_encrypt(key,PSA_ALG_GCM,iv,12,nullptr,0,w.in,w.n,w.out+4,w.n+16,&len);
  return rc?rc:(len==w.n+16?0:-1010);
}
// Avoid placing PSA call frames on the small NimBLE host stack. The worker
// never calls BLE or acquires the host lock. The caller owns both buffers.
static SemaphoreHandle_t gate,request,finished;
static Work job{};
static int result=0;
static void worker(void*){
  for(;;){
    xSemaphoreTake(request,portMAX_DELAY);
    result=execute(job);
    xSemaphoreGive(finished);
  }
}
static int call(Action what,const uint8_t *in=nullptr,size_t n=0,uint8_t *out=nullptr){
  xSemaphoreTake(gate,portMAX_DELAY);
  job={what,in,n,out};xSemaphoreGive(request);
  xSemaphoreTake(finished,portMAX_DELAY);
  int rc=result;
  if(rc||what==Open)code=rc;
  xSemaphoreGive(gate);
  return rc;
}
static void begin(){
  gate=xSemaphoreCreateMutex();request=xSemaphoreCreateBinary();finished=xSemaphoreCreateBinary();
  if(!gate||!request||!finished||xTaskCreate(worker,"SC5",8192,nullptr,configMAX_PRIORITIES-3,nullptr)!=pdPASS)fail("SC5 queue");
  int rc=call(Init);
  if(rc){Serial.printf("BLE CRYPTO INIT FAIL | rc=%d\n",rc);fail("AES-GCM init");}
}
}
