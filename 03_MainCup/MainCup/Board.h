#pragma once
// 메인컵과 서브컵 공통 배선, 센서 보정, μ-law 코덱 및 I2S 설정
#include "Config.h"
#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_NeoPixel.h>
#include <driver/i2s_std.h>
#include <esp_heap_caps.h>
#include <math.h>


#include <esp_system.h>
#include <esp_random.h>

#if !defined(CONFIG_IDF_TARGET_ESP32S3)
#error "Select ESP32S3 Dev Module (ESP32-S3)."
#endif

// ----- 실제 제작물에 맞춰 바꿀 값 -----
constexpr uint16_t PIXELS_PER_LAYER = 13;
constexpr bool TOP_FIRST = true; // 배열 인덱스 0~12가 4층, 39~51이 1층
constexpr bool PIEZO_DIGITAL = false; // 기본은 ADC. 짧은 펄스가 나오는 DO 모듈이면 true
constexpr int TAP_THRESHOLD = 350; // 12비트 ADC에서 평상시 값과의 차이. 낮을수록 민감
constexpr bool PRINT_PIEZO = false; // 센서 감도 조정 시 true. 시리얼 모니터 115200
constexpr uint32_t TAP_CONFIRM_MS = 90; // 버튼을 누르거나 기울일 때 생긴 진동은 취소
constexpr uint32_t TAP_QUIET_MS = 450; // 재생·녹음 종료 후 잔진동 차단
constexpr int MIC_GAIN = 16;               // 소리가 찢어지면 8로 낮추기
constexpr int VOLUME_PERCENT = 55;         // 0~100
constexpr uint32_t HOLD_BUTTON_MS = 350; // 옮기기 버튼 길게 누르기
constexpr float TILT_START_DEG = 60.0f;
constexpr float TILT_PAUSE_DEG = 55.0f;
constexpr bool PRINT_ANGLE = false;        // 장착 각도 점검 시 true

// 섞듯이 흔드는 동작. 가속도 단위 g는 중력 가속도 1배를 뜻합니다.
constexpr float SHAKE_THRESHOLD_G = 0.18f; // 낮출수록 작은 움직임에도 반응
constexpr uint32_t SHAKE_WINDOW_MS = 1700; // 첫 움직임부터 방향 전환을 셀 시간
constexpr uint32_t SHAKE_QUIET_MS = 450;   // 멈춘 뒤 다음 동작을 허용하기까지
constexpr bool PRINT_SHAKE = false;        // true면 시리얼에 운동 세기와 횟수 출력

// 핀 상수는 ESP32-S3의 GPIO 번호 기준.
constexpr int MPU_SDA = 1, MPU_SCL = 2;
constexpr gpio_num_t MIC_BCLK = GPIO_NUM_5, MIC_WS = GPIO_NUM_6, MIC_SD = GPIO_NUM_7;
constexpr int PIEZO_PIN = 8, LED_PIN = 9, BUTTON_PIN = 10;
constexpr gpio_num_t AMP_DIN = GPIO_NUM_11, AMP_BCLK = GPIO_NUM_12, AMP_LRC = GPIO_NUM_13;

constexpr uint8_t LAYERS = 4;
constexpr uint32_t RATE = 16000;
constexpr uint32_t LAYER_SAMPLES = RATE * 20;
constexpr uint32_t CAPACITY = LAYER_SAMPLES * LAYERS; // μ-law 1바이트/샘플, 1,280,000바이트
constexpr uint32_t BLOCK = 128;                       // 8ms 단위 처리
constexpr uint8_t DMA_BLOCKS = 4;
static_assert(LAYER_SAMPLES % BLOCK == 0, "Layer length must align with audio blocks");
static_assert(TILT_PAUSE_DEG < TILT_START_DEG, "Check angle thresholds");
static_assert(VOLUME_PERCENT >= 0 && VOLUME_PERCENT <= 100, "Volume must be 0..100");
static_assert(PIXELS_PER_LAYER > 0 && PIXELS_PER_LAYER <= 256, "Check pixel count");
static_assert(MIC_GAIN > 0 && MIC_GAIN <= 128, "Check MIC_GAIN");
static_assert(TAP_THRESHOLD > 0 && TAP_THRESHOLD <= 4095, "Check TAP_THRESHOLD");

Adafruit_NeoPixel pixels(LAYERS * PIXELS_PER_LAYER, LED_PIN, NEO_GRB + NEO_KHZ800);
void fail(const char *reason) {
  pixels.fill(pixels.Color(36, 0, 0));
  pixels.show();
  for (;;) {
    Serial.printf("ERROR | %s\n", reason);
    delay(1500);
  }
}

void checkI2S(esp_err_t err, const char *where) {
  if (err != ESP_OK) {
    Serial.printf("I2S | %s | %s\n", where, esp_err_to_name(err));
    fail(where);
  }
}

// 16비트 선형 PCM ↔ 8비트 μ-law. 임의 지점에서 바로 복호화할 수 있습니다.
uint8_t encodeMu(int16_t pcm) {
  int value = pcm;
  const uint8_t sign = (value < 0) ? 0x80 : 0;
  if (value < 0) value = -value;
  if (value > 32635) value = 32635;
  value += 132;
  int exp = 7;
  for (int mask = 0x4000; exp > 0 && !(value & mask); mask >>= 1) --exp;
  const int mantissa = (value >> (exp + 3)) & 15;
  return uint8_t(~(sign | (exp << 4) | mantissa));
}

int16_t decodeMu(uint8_t code) {
  const uint8_t u = uint8_t(~code);
  int value = ((u & 15) << 3) + 132;
  value = (value << ((u >> 4) & 7)) - 132;
  return int16_t((u & 0x80) ? -value : value);
}

// 디바운스 후 눌림만 한 번 반환. 누른 채 재생이 끝나도 새 입력으로 세지 않습니다.
struct Button {
  unsigned pressCount = 0;
  bool raw = false, stable = false;
  uint32_t changedAt = 0;
  void sync() {
    raw = stable = (digitalRead(BUTTON_PIN) == LOW);
    changedAt = millis();
  }
  bool pressed(uint32_t now) {
    const bool down = digitalRead(BUTTON_PIN) == LOW;
    if (down != raw) {
      raw = down;
      changedAt = now;
    }
    if (stable == raw || now - changedAt < 22) return false;
    stable = raw;
    if(stable)++pressCount;
    return stable;
  }
} button;

// DO 모듈의 짧은 펄스는 인터럽트로 기억합니다. 인터럽트 안에서는 재생하지 않습니다.
volatile bool hitEdge = false;
void ARDUINO_ISR_ATTR onPiezoEdge() {
  hitEdge = true;
}

struct TapSensor {
  int latest=0,windowPeak=0;
  unsigned edges=0,accepted=0;
  float baseline = 0;
  int idleLevel = LOW, maxDelta = 0;
  bool pending = false, armed = false;
  uint32_t blockedAt = 0, candidateAt = 0, lastReport = 0;

  void begin() {
    if (PIEZO_DIGITAL) {
      pinMode(PIEZO_PIN, INPUT_PULLUP);
      delay(20);
      idleLevel = digitalRead(PIEZO_PIN);
      attachInterrupt(digitalPinToInterrupt(PIEZO_PIN), onPiezoEdge,
                      idleLevel == HIGH ? FALLING : RISING);
      Serial.printf("PIEZO | digital idle=%d\n", idleLevel);
    } else {
      pinMode(PIEZO_PIN, INPUT);
      analogReadResolution(12);
      analogRead(PIEZO_PIN); // 첫 변환은 버립니다.
      analogSetPinAttenuation(PIEZO_PIN, ADC_11db);
      // 충격을 주지 않은 상태에서 기준값을 정합니다. 절댓값으로 양쪽 극성을 감지합니다.
      uint32_t sum = 0;
      for (int i = 0; i < 100; ++i) {
        sum += analogRead(PIEZO_PIN);
        delay(1);
      }
      baseline = float(sum) / 100.0f;
      Serial.printf("PIEZO | ADC baseline=%.0f threshold=%d\n", baseline, TAP_THRESHOLD);
    }
    reset(millis());
  }

  void reset(uint32_t now) {
    pending = armed = false;
    blockedAt = now;
    maxDelta = 0;
    if (PIEZO_DIGITAL) {
      noInterrupts();
      hitEdge = false;
      interrupts();
    }
  }

  bool poll(uint32_t now, bool idle, bool hasSound, bool moving) {
    // 버튼 접점이 안정되기 전의 물리적 충격도 취소합니다.
    const bool canTrigger=idle && !button.raw && !button.stable;
    bool hit, quiet;
    if (PIEZO_DIGITAL) {
      noInterrupts();
      const bool edge = hitEdge;
      hitEdge = false;
      interrupts();
      latest=digitalRead(PIEZO_PIN);
      if(edge)++edges;
      quiet = latest == idleLevel;
      hit = edge || !quiet;
      if (PRINT_PIEZO && edge) Serial.println("PIEZO | digital pulse");
    } else {
      const int sample = analogRead(PIEZO_PIN);
      const int delta = abs(sample - int(baseline + 0.5f));
      latest=sample;
      if(delta>windowPeak)windowPeak=delta;
      hit = delta >= TAP_THRESHOLD;
      quiet = delta <= TAP_THRESHOLD / 2;
      if (canTrigger && quiet && !pending) baseline += 0.001f * (sample - baseline);
      if (PRINT_PIEZO) {
        if (delta > maxDelta) maxDelta = delta;
        if (now - lastReport >= 250) {
          Serial.printf("PIEZO | peak=%d threshold=%d\n", maxDelta, TAP_THRESHOLD);
          maxDelta = 0;
          lastReport = now;
        }
      }
    }
    if(!canTrigger){reset(now);return false;}
    if (!hasSound) { pending = armed = false; return false; }
    if (pending) {
      if (now - candidateAt < TAP_CONFIRM_MS) return false;
      // 흔들기 첫 박자에 피에조가 먼저 울리면 가속도가 가라앉을 때까지 판정을 잠시 미룹니다.
      if (moving) {
        if (now - candidateAt >= TAP_CONFIRM_MS + 30) reset(now);
        return false;
      }
      reset(now);
      ++accepted;
      return true;
    }
    // 새 충격을 받으려면 먼저 신호가 안정돼야 합니다. 지속적인 HIGH/LOW는 한 번만 인식합니다.
    if (!armed) {
      if (!quiet || hit) blockedAt = now;
      else if (now - blockedAt >= TAP_QUIET_MS) armed = true;
      return false;
    }
    if (hit) {
      pending = true;
      armed = false;
      candidateAt = now;
    }
    return false;
  }
} piezo;

// MPU-6050을 어느 방향으로 붙여도 부팅 시 중력 방향이 0도가 됩니다.
struct TiltSensor {
  struct Vector {
    float x, y, z;
    float norm() const { return sqrtf(x*x + y*y + z*z); }
    void add(const Vector &v) { x += v.x; y += v.y; z += v.z; }
    void scale(float k) { x *= k; y *= k; z *= k; }
    float dot(const Vector &v) const { return x*v.x + y*v.y + z*v.z; }
  };
  uint8_t addr = 0x68;
  bool ready = false;
  uint32_t lastReport = 0;
  char status[152]{};
  int busSda = MPU_SDA, busScl = MPU_SCL;
  uint8_t deviceId = 0;
  bool sawAck = false, sawId = false, busStarted = false, busError = false;
  int otherAddr = -1, otherSda = -1;
  uint8_t seenAddr = 0, seenId = 0;
  int seenSda = 0, seenScl = 0;
  Vector up{}, avg{}, rawAccel{};
  bool fresh = false; // 이번 루프에서 정상적으로 읽은 새 가속도만 한 번 처리
  float angle = 0;
  bool tilted = false, aboveStart = false;
  uint32_t lastRead = 0, lastGood = 0, lastTrace = 0, lastAngle = 0;
  uint8_t votes = 0;

  bool put(uint8_t reg, uint8_t val) {
    Wire.beginTransmission(addr);
    Wire.write(reg);
    Wire.write(val);
    return Wire.endTransmission() == 0;
  }
  bool get(uint8_t reg, uint8_t *buf, size_t n) {
    Wire.beginTransmission(addr);
    Wire.write(reg);
    if (Wire.endTransmission(false) != 0 || Wire.requestFrom(addr, n) != n) return false;
    for (size_t i = 0; i < n; ++i) buf[i] = uint8_t(Wire.read());
    return true;
  }
  static float axis(const uint8_t *p) {
    const int16_t v = int16_t((uint16_t(p[0]) << 8) | p[1]);
    return v / 16384.0f; // ±2g
  }
  bool read(Vector &v) {
    uint8_t bytes[6];
    if (!get(0x3B, bytes, sizeof(bytes))) return false;
    v = {axis(bytes), axis(bytes+2), axis(bytes+4)};
    return true;
  }
  void report() {
    Serial.println(status);
    lastReport = millis();
  }
  void reportIfDue(uint32_t now) {
    // 업로드 후 모니터를 늦게 열어도 결과를 볼 수 있습니다. 오디오 처리 중에는 출력하지 않습니다.
    if (now - lastReport >= (ready ? 12000u : 3000u)) report();
  }
  void disable(const char *reason) {
    Wire.end();
    ready = tilted = aboveStart = false;
    snprintf(status, sizeof(status), "MPU %s | SDA=%d SCL=%d | TILT OFF | SHAKE OFF", reason, busSda, busScl);
    report();
  }
  uint8_t probe(uint8_t address) {
    Wire.beginTransmission(address);
    return Wire.endTransmission(); // 주소 응답만 확인, 레지스터 값은 쓰지 않음
  }
  bool checkPins(int sda, int scl) {
    if (!Wire.begin(sda, scl, 100000)) {
      busError = true;
      Wire.end();
      return false;
    }
    busStarted = true;
    Wire.setTimeOut(10);
    delay(15);
    for (int attempt = 0; attempt < 3; ++attempt) {
      for (addr = 0x68; addr <= 0x69; ++addr) {
        const uint8_t err = probe(addr);
        if (err) {
          if (err != 2) busError = true;
          continue;
        }
        sawAck = true;
        if (!sawId) {
          seenSda = sda; seenScl = scl; seenAddr = addr;
        }
        uint8_t id = 0;
        if (!get(0x75, &id, 1)) continue;
        sawId = true;
        seenSda = sda; seenScl = scl; seenAddr = addr; seenId = id;
        // MPU-6050의 WHO_AM_I 기본값은 0x68입니다. 6개 식별 비트를 확인합니다.
        if ((id & 0x7E) != 0x68) continue;
        uint8_t again = 0;
        if (!get(0x75, &again, 1) || again != id) continue;
        busSda = sda;
        busScl = scl;
        deviceId = id;
        return true; // 이 핀 조합으로 계속 사용
      }
      delay(25);
    }
    // 0x68, 0x69 외의 장치가 응답하는 경우 첫 주소만 보고합니다.
    if (!sawAck && otherAddr < 0 && !busError) {
      for (uint8_t a = 0x08; a <= 0x77; ++a) {
        if (a == 0x68 || a == 0x69) continue;
        const uint8_t err = probe(a);
        if (!err) { otherAddr = a; otherSda = sda; break; }
        if (err != 2) { busError = true; break; }
      }
    }
    Wire.end();
    delay(10);
    return false;
  }
  bool findSensor() {
    // I2C가 핀을 점유하기 전에 두 선의 유휴 상태를 읽습니다.
    pinMode(MPU_SDA, INPUT_PULLUP);
    pinMode(MPU_SCL, INPUT_PULLUP);
    delay(20);
    const int a = digitalRead(MPU_SDA), b = digitalRead(MPU_SCL);
    if (!a || !b) {
      snprintf(status, sizeof(status),
               "MPU LINE LOW | GPIO%d=%d GPIO%d=%d | TILT OFF | SHAKE OFF", MPU_SDA, a, MPU_SCL, b);
      return false;
    }
    if (checkPins(MPU_SDA, MPU_SCL) || checkPins(MPU_SCL, MPU_SDA)) return true;
    if (sawId) {
      snprintf(status, sizeof(status),
               "MPU ID CHECK | SDA=%d SCL=%d ADDR=0x%02X WHO_AM_I=0x%02X | TILT OFF | SHAKE OFF",
               seenSda, seenScl, unsigned(seenAddr), unsigned(seenId));
    } else if (sawAck) {
      snprintf(status, sizeof(status),
               "MPU READ ERROR | SDA=%d SCL=%d ADDR=0x%02X | TILT OFF | SHAKE OFF",
               seenSda, seenScl, unsigned(seenAddr));
    } else if (otherAddr >= 0) {
      snprintf(status, sizeof(status),
               "MPU OTHER ADDRESS | SDA=%d SCL=%d ADDR=0x%02X | TILT OFF | SHAKE OFF",
               otherSda, otherSda == MPU_SDA ? MPU_SCL : MPU_SDA, unsigned(otherAddr));
    } else {
      snprintf(status, sizeof(status), "MPU %s | GPIO1/2 both orders, 0x68/0x69 | TILT OFF | SHAKE OFF",
               !busStarted ? "BUS INIT ERROR" : busError ? "BUS ERROR" : "NO ACK");
    }
    return false;
  }
  void begin() {
    if (!findSensor()) { report(); return; }
    if (!put(0x6B, 0x01)) { disable("WAKE ERROR"); return; }
    delay(100);
    if (!put(0x6C, 0) || !put(0x1C, 0) || !put(0x1A, 0x03) || !put(0x19, 4)) {
      disable("CONFIG ERROR"); return;
    }
    delay(100);
    Serial.println("CAL | Hold cup upright and still");
    Vector first{}, sum{};
    unsigned count = 0;
    const uint32_t start = millis();
    while (count < 70) {
      if (millis() - start > 10000) { disable("CAL ERROR"); return; }
      Vector v{};
      if (!read(v)) { disable("ACCEL READ ERROR"); return; }
      const float magnitude = v.norm();
      if (magnitude < 0.84f || magnitude > 1.16f) count = 0;
      else {
        v.scale(1.0f / magnitude);
        if (count == 0 || first.dot(v) < 0.996f) {
          count = 0;
          sum = {};
          first = v;
        }
        sum.add(v);
        ++count;
      }
      delay(10);
    }
    sum.scale(1.0f / sum.norm());
    avg = up = sum;
    lastGood = millis();
    ready = true;
    snprintf(status, sizeof(status),
             "MPU OK | SDA=%d SCL=%d ADDR=0x%02X WHO_AM_I=0x%02X 100kHz | TILT ON | SHAKE ON",
             busSda, busScl, unsigned(addr), unsigned(deviceId));
    report();
  }
  // poll은 60도 진입 순간에만 true. 녹음 중 지나간 진입 이벤트는 저장하지 않습니다.
  bool poll(uint32_t now) {
    fresh = false;
    if (!ready || now - lastRead < 10) return false;
    lastRead = now;
    Vector v{};
    if (!read(v)) {
      votes = 0;
      if (now - lastGood > 350) tilted = aboveStart = false;
      return false;
    }
    lastGood = now;
    // 기울기용 정규화와 크기 제한 전에 저장합니다. I2C를 두 번 읽지 않습니다.
    rawAccel = v;
    fresh = true;
    const float mag = v.norm();
    if (mag < 0.70f || mag > 1.30f) { votes = 0; return false; }
    v.scale(1.0f / mag);
    // 녹음 종료 직전에 기울인 경우 필터의 지연으로 곧바로 부어지는 것을 방지합니다.
    aboveStart = up.dot(v) <= cosf(TILT_START_DEG * 0.01745329252f);
    avg.scale(0.68f);
    v.scale(0.32f);
    avg.add(v);
    const float size = avg.norm();
    if (size < 0.15f) return false;
    lastAngle = now;
    const float c = up.dot(avg) / size;
    angle = acosf(fmaxf(-1.0f, fminf(1.0f, c))) * 57.2957795f;
    angle = roundf(angle * 10.0f) * 0.1f; // 판정과 시리얼 표시 모두 0.1도 단위
    if (PRINT_ANGLE && now - lastTrace >= 250) {
      lastTrace = now;
      Serial.printf("ANGLE %.1f deg\n", angle);
    }
    const bool crossing = tilted ? (angle <= TILT_PAUSE_DEG) : (angle >= TILT_START_DEG);
    if (!crossing) { votes = 0; return false; }
    if (++votes < 3) return false;
    votes = 0;
    tilted = !tilted;
    return tilted;
  }
} sensor;

// 가속도 방향을 따라가므로 센서의 부착 방향이나 원을 그리는 방향에 무관합니다.
struct ShakeDetector {
  using Vec = TiltSensor::Vector;
  Vec fast{}, slow{}, direction{};
  uint32_t sampledAt = 0, firstAt = 0, turnAt = 0, motionAt = 0, traceAt = 0;
  uint8_t turns = 0, strong = 0, opposite = 0;
  bool initialized = false, tracking = false, armed = true;
  float peak = 0, strength = 0, windowPeak = 0;

  void clearSequence() {
    tracking = false;
    turns = opposite = 0;
  }

  // 한 번의 짧은 타격은 피에조에 맡깁니다. 지속적인 움직임은 두드림으로 먼저 재생하지 않습니다.
  bool moving(uint32_t now) const {
    return sensor.ready && initialized && now - sampledAt < 80 &&
           (strength > 0.35f * SHAKE_THRESHOLD_G || (tracking && turns > 0) ||
            (!armed && now - motionAt < 120));
  }

  bool poll(uint32_t now, bool eligible) {
    if (!eligible) clearSequence();
    if (!sensor.ready || !sensor.fresh) return false;
    // 데이터가 끊기면 앞뒤 움직임을 한 번의 동작으로 합치지 않습니다.
    if (!initialized || now - sampledAt >= 80) {
      fast = slow = sensor.rawAccel;
      initialized = true;
      clearSequence();
      strong = 0;
    }
    sampledAt = now;

    // 빠른 평균에서 느린 평균을 빼면 중력과 천천히 바뀌는 자세의 영향이 줄어듭니다.
    Vec part = sensor.rawAccel;
    fast.scale(0.60f); part.scale(0.40f); fast.add(part);
    part = sensor.rawAccel;
    slow.scale(0.97f); part.scale(0.03f); slow.add(part);
    Vec move = {fast.x - slow.x, fast.y - slow.y, fast.z - slow.z};
    strength = move.norm();
    if(strength>windowPeak)windowPeak=strength;
    if (PRINT_SHAKE && eligible) {
      if (strength > peak) peak = strength;
      if (now - traceAt >= 200) {
        Serial.printf("MOTION | peak=%.2fg turns=%u armed=%d\n", peak, unsigned(turns), int(armed));
        traceAt = now;
        peak = 0;
      }
    }
    if (strength >= SHAKE_THRESHOLD_G * 0.50f) motionAt = now;
    if (!armed && now - motionAt >= SHAKE_QUIET_MS) armed = true;
    if (strength >= SHAKE_THRESHOLD_G) {
      if (strong < 10) ++strong;
    } else strong = 0;

    // 녹음·재생 중 시작한 흔들림이 대기로 돌아온 순간 재생을 다시 시작하지 않게 합니다.
    if (!eligible && strong >= 5) armed = false;
    if (!eligible || !armed) return false;

    if (tracking && (now - firstAt > SHAKE_WINDOW_MS || now - turnAt > 650)) clearSequence();
    if (strong == 0) { opposite = 0; return false; }
    move.scale(1.0f / strength);
    if (!tracking) {
      if (strong >= 3) {
        tracking = true;
        firstAt = turnAt = now;
        direction = move;
      }
      return false;
    }

    // 이전 방향에서 120도 이상 돌아선 상태가 세 표본 이어질 때 한 번만 셉니다.
    // 원을 그리며 돌릴 때 가속도 크기가 거의 일정해도 방향은 계속 바뀝니다.
    if (now - turnAt < 90 || direction.dot(move) > -0.50f) {
      opposite = 0;
      return false;
    }
    if (++opposite < 3) return false;
    opposite = 0;
    direction = move;
    turnAt = now;
    ++turns;
    return true;  // 방향 전환 1번을 1회로 보냅니다.
  }
} shake;

struct AudioIO {
  i2s_chan_handle_t rx = nullptr, tx = nullptr;
  bool micOn = false, speakerOn = false;
  int32_t inLR[2 * BLOCK]{};
  int16_t outLR[2 * BLOCK]{};
  float dc = 0;
  unsigned micPeak=0,clipped=0;

  void begin() {
#if CUP_ID != 0
    // INMP441 L/R=GND → 왼쪽 채널. 32비트 슬롯 2개로 WS당 64클럭을 보냅니다.
    i2s_chan_config_t mic = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
    mic.dma_desc_num = 6;
    mic.dma_frame_num = BLOCK;
    checkI2S(i2s_new_channel(&mic, nullptr, &rx), "RX channel");
    i2s_std_config_t inCfg{};
    inCfg.clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(RATE);
    inCfg.slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_STEREO);
    inCfg.gpio_cfg.mclk = I2S_GPIO_UNUSED;
    inCfg.gpio_cfg.bclk = MIC_BCLK;
    inCfg.gpio_cfg.ws = MIC_WS;
    inCfg.gpio_cfg.dout = I2S_GPIO_UNUSED;
    inCfg.gpio_cfg.din = MIC_SD;
    checkI2S(i2s_channel_init_std_mode(rx, &inCfg), "RX config");

#endif
    // MAX98357A의 모노 채널 선택 방식과 관계없이 두 채널에 같은 데이터를 보냅니다.
    i2s_chan_config_t amp = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_1, I2S_ROLE_MASTER);
    amp.dma_desc_num = DMA_BLOCKS;
    amp.dma_frame_num = BLOCK;
    amp.auto_clear = true;
    checkI2S(i2s_new_channel(&amp, &tx, nullptr), "TX channel");
    i2s_std_config_t outCfg{};
    outCfg.clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(RATE);
    outCfg.slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO);
    outCfg.gpio_cfg.mclk = I2S_GPIO_UNUSED;
    outCfg.gpio_cfg.bclk = AMP_BCLK;
    outCfg.gpio_cfg.ws = AMP_LRC;
    outCfg.gpio_cfg.dout = AMP_DIN;
    outCfg.gpio_cfg.din = I2S_GPIO_UNUSED;
    checkI2S(i2s_channel_init_std_mode(tx, &outCfg), "TX config");
  }

  void mic(bool on) {
    if (micOn == on) return;
    dc = 0;
    if(on)micPeak=clipped=0;
    checkI2S(on ? i2s_channel_enable(rx) : i2s_channel_disable(rx), "Mic");
    micOn = on;
  }
  void capture(uint8_t *to) {
    size_t n=0;
    checkI2S(i2s_channel_read(rx,inLR,sizeof(inLR),&n,100),"RX");
    if(n!=sizeof(inLR)) fail("Short RX");
    for(unsigned i=0;i<BLOCK;i++) {
      float x=float(inLR[2*i]>>8)/256;
      dc+=0.015f*(x-dc);
      int a=int((x-dc)*MIC_GAIN);
      if(to){
        const unsigned mag=unsigned(abs(a));
        if(mag>micPeak)micPeak=mag;
        if(a>32767||a< -32768)++clipped;
      }
      if(to) to[i]=encodeMu(int16_t(a>32767?32767:a< -32768?-32768:a));
    }
  }
  void speaker(bool on) {
    if (speakerOn == on) return;
    checkI2S(on ? i2s_channel_enable(tx) : i2s_channel_disable(tx), "Amp");
    speakerOn=on;
  }
  void sample(unsigned i,int pcm) {
    outLR[2*i]=outLR[2*i+1]=int16_t(pcm*VOLUME_PERCENT/100);
  }
  void emitBlock() {
    speaker(true);
    size_t n=0;
    checkI2S(i2s_channel_write(tx,outLR,sizeof(outLR),&n,100),"TX");
    if(n!=sizeof(outLR)) fail("Short TX");
  }
} io;

struct Track {
  uint8_t *data=nullptr;
  unsigned tx=0, len=0, hash=0, order=0;
  void clear() { tx=len=hash=order=0; }
  void alloc(unsigned n) {
    data=(uint8_t*)heap_caps_malloc(n, MALLOC_CAP_SPIRAM|MALLOC_CAP_8BIT);
    if(!data) fail("Insufficient PSRAM. Check board setting.");
  }
};
unsigned digest(const uint8_t *buf, unsigned n) {
  uint32_t h=2166136261u;
  for(unsigned i=0;i<n;i++) h=(h^buf[i])*16777619u;
  return h;
}
unsigned freshID() { unsigned id=esp_random(); return id?id:1; }
bool reached(uint32_t now,uint32_t target) { return int32_t(now-target)>=0; }
bool imuOK(uint32_t now) { return sensor.ready && now-sensor.lastGood<150; }


// 홀수 슬롯은 서브컵 1, 짝수는 서브컵 2. 변환 시 흰색 약 12%를 더합니다.
constexpr uint32_t colors[4]={0xff2020,0x205aff,0x08cc7a,0xa344ff};
uint32_t instrumentColor(int i){
  uint32_t out=0;
  for(unsigned n=0;n<24;n+=8)out|=((((colors[i]>>n)&255)*7+255+4)/8)<<n;
  return out;
}
void paint(unsigned first,unsigned count,uint32_t rgb,unsigned percent=100) {
  unsigned level=percent*42;
  auto scale=[level](uint32_t v){return uint8_t(((v&255)*level)/25500);};
  auto c=pixels.Color(scale(rgb>>16),scale(rgb>>8),scale(rgb));
  for(unsigned j=first;j<first+count && j<LAYERS*PIXELS_PER_LAYER;j++) {
    unsigned layer=j/PIXELS_PER_LAYER;
    pixels.setPixelColor((TOP_FIRST?LAYERS-1-layer:layer)*PIXELS_PER_LAYER+j%PIXELS_PER_LAYER,c);
  }
}
void hardware() {
  Serial.begin(115200);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pixels.begin();
  if(pixels.numPixels()!=LAYERS*PIXELS_PER_LAYER) fail("LED init");
  pixels.clear(); pixels.show(); delay(350);
  if(!psramFound()) fail("Enable PSRAM");
  piezo.begin(); sensor.begin(); io.begin(); button.sync();
}
