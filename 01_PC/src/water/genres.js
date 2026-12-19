// 장르별 편성 및 MIDI 설정
// 각 장르의 cups에는 녹음 순서에 대응하는 네 개의 슬롯이 있다.
//
//   family     악기 분류
//   variants   슬롯에서 선택 가능한 악기
//   color      악기 선택 화면에서 쓰는 기본색
//   stem       dummy/stems/ 아래의 미리 듣기 경로 (확장자 제외)
//   word       편곡 요청에 쓰는 악기 이름
//   sunoStem   음색 매핑에 쓰는 악기 분류 후보
// 글꼴과 화면 색상은 skins/poster-styles.js에 정의한다.

// midi.js의 fitToLoop에서 사용하는 박자와 조성
//   BARS는 한 루프의 마디 수, SUBDIV는 한 박의 분할 수다.
//   KEY.tonic은 으뜸음의 음고류다 (C = 0, A = 9).
//   KEY.scale은 으뜸음에서 잰 반음 간격의 목록이다.
//   KEY.chords는 마디별 구성음이며 첫 원소가 베이스 음이다.
//   루프보다 짧은 화성 진행은 첫 마디부터 반복한다.
const MAJOR = [0, 2, 4, 5, 7, 9, 11], MINOR = [0, 2, 3, 5, 7, 8, 10], PENTA_M = [0, 3, 5, 7, 10];
const v = (genre, file, id, name, feel, icon, word, sunoStem) => ({ id, name, feel, icon, word, stem: `${genre}/${file}`, sunoStem });

export const GENRES = {
  gugak: {
    name: '국악', group: '우리 소리',
    line: '장구 장단에 가야금과 대금이 얹혀요',
    lead: 'Korean traditional gugak, gutgeori rhythm in 12/8, gyemyeonjo pentatonic, about 80 bpm, Korean instruments only (no erhu, guzheng or koto)',
    style: 'Korean gugak, gutgeori 12/8, pentatonic',
    BPM: 80, BEATS_PER_BAR: 4, SUBDIV: 3, BARS: 4,      // 굿거리: 점4분 80, 한 장단 3초, 4장단 12초 반복
    KEY: { tonic: 9, scale: PENTA_M, chords: [[9, 0, 4]] },                       // A 계면조 5음 (A C D E G)
    // 청자(고려 청자 빛) 벽 · 쪽빛 글자 · 잔은 오방색(적 황 청 백)
    vocal: { name: '소리', feel: '노랫소리', icon: 'voice', stem: 'gugak/5_sori', word: 'a traditional Korean pansori-style vocal' },
    cups: [
      { id: '1', family: '타악기', color: '#C8432E', variants: [
        v('gugak', '1_janggu', 'janggu', '장구', '흥겹게 두드리는', 'janggu', 'janggu hourglass drum', ['percussionUrl', 'drumsUrl']),
        v('gugak', '1_buk', 'buk', '북', '묵직하게 받치는', 'buk', 'buk barrel drum', ['drumsUrl', 'percussionUrl']),
        v('gugak', '1_kkwaenggwari', 'kkwaenggwari', '꽹과리', '쨍쨍 신나는', 'kkwaenggwari', 'kkwaenggwari small gong', ['percussionUrl', 'drumsUrl']),
      ] },
      { id: '2', family: '뜯는 현', color: '#E2A52C', variants: [
        v('gugak', '2_gayageum', 'gayageum', '가야금', '맑게 튕기는', 'gayageum', 'gayageum zither', ['guitarUrl', 'keyboardUrl']),
        v('gugak', '2_geomungo', 'geomungo', '거문고', '깊게 뜯는', 'geomungo', 'geomungo deep plucked bass zither', ['bassUrl', 'guitarUrl']),
        v('gugak', '2_yanggeum', 'yanggeum', '양금', '반짝이는', 'yanggeum', 'yanggeum hammered dulcimer', ['keyboardUrl', 'guitarUrl']),
      ] },
      { id: '3', family: '켜는 현', color: '#2E5CA6', variants: [
        v('gugak', '3_haegeum', 'haegeum', '해금', '애틋하게 켜는', 'haegeum', 'haegeum two-string fiddle', ['stringsUrl']),
        v('gugak', '3_ajaeng', 'ajaeng', '아쟁', '낮게 긋는', 'ajaeng', 'ajaeng low raspy bowed zither', ['stringsUrl', 'bassUrl']),
      ] },
      { id: '4', family: '관악기', color: '#F7F3EA', variants: [
        v('gugak', '4_daegeum', 'daegeum', '대금', '시원하게 부는', 'daegeum', 'daegeum bamboo flute', ['woodwindsUrl']),
        v('gugak', '4_piri', 'piri', '피리', '또렷하게 우는', 'piri', 'piri double-reed pipe', ['woodwindsUrl', 'brassUrl']),
        v('gugak', '4_danso', 'danso', '단소', '가볍고 맑은', 'danso', 'danso small bamboo flute', ['woodwindsUrl']),
      ] },
    ],
  },
  ballad: {
    name: '발라드', group: '잔잔한',
    line: '피아노와 현악기로 부르는 노래',
    lead: 'Emotional Korean ballad, slow tempo around 72 bpm, warm and cinematic',
    style: 'Korean ballad, slow, emotional, 72 bpm',
    BPM: 72, BEATS_PER_BAR: 4, SUBDIV: 2, BARS: 4,      // 4박 72, 한 마디 3.33초, 4마디 13.3초 반복
    KEY: { tonic: 0, scale: MAJOR, chords: [[0, 4, 7], [11, 2, 7], [9, 0, 4], [5, 9, 0]] }, // C – G/B – Am – F
    // 진사(백자에 번진 구리 붉은빛) 벽 · 검붉은 글자
    vocal: { name: '보컬', feel: '따뜻한 목소리', icon: 'voice', stem: 'ballad/5_vocal', word: 'a warm emotional vocal' },
    cups: [
      { id: '1', family: '드럼', color: '#7C2637', variants: [
        v('ballad', '1_acoustic', 'acoustic', '어쿠스틱 드럼', '부드럽게 치는', 'drumkit', 'soft acoustic drums', ['drumsUrl', 'percussionUrl']),
        v('ballad', '1_brush', 'brush', '브러시 드럼', '사각사각 쓰는', 'brush', 'brushed drums', ['drumsUrl', 'percussionUrl']),
        v('ballad', '1_edrum', 'edrum', '전자 드럼', '또각또각 깔끔한', 'edrum', 'electronic drums', ['drumsUrl', 'percussionUrl']),
      ] },
      { id: '2', family: '피아노', color: '#F7F1E9', variants: [
        v('ballad', '2_grand', 'grand', '그랜드 피아노', '울림이 큰', 'grand', 'grand piano', ['keyboardUrl']),
        v('ballad', '2_digital', 'digital', '디지털 피아노', '동글동글 맑은', 'digital', 'electric piano', ['keyboardUrl']),
        v('ballad', '2_upright', 'upright', '업라이트 피아노', '오래된 방 같은', 'upright', 'upright piano', ['keyboardUrl']),
      ] },
      { id: '3', family: '기타', color: '#D38A2C', variants: [
        v('ballad', '3_acoustic', 'acoustic', '통기타', '포근하게 퉁기는', 'acoustic', 'acoustic guitar', ['guitarUrl']),
        v('ballad', '3_electric', 'electric', '일렉 기타', '길게 울리는', 'electric', 'clean electric guitar', ['guitarUrl']),
        v('ballad', '3_nylon', 'nylon', '클래식 기타', '부드럽게 뜯는', 'nylon', 'nylon classical guitar', ['guitarUrl']),
      ] },
      { id: '4', family: '현악기', color: '#5A4A98', variants: [
        v('ballad', '4_violin', 'violin', '바이올린', '높이 노래하는', 'violin', 'violin melody', ['stringsUrl']),
        v('ballad', '4_cello', 'cello', '첼로', '낮게 안아 주는', 'cello', 'cello', ['stringsUrl']),
        v('ballad', '4_ensemble', 'ensemble', '스트링 앙상블', '넓게 감싸는', 'ensemble', 'string ensemble', ['stringsUrl']),
      ] },
    ],
  },
  electronic: {
    name: '일렉트로닉', group: '신나는',
    line: '비트와 신스를 쌓아 춤추는 노래',
    lead: 'Upbeat electronic dance track, 120 bpm, bright synths',
    style: 'electronic dance, 120 bpm, synth',
    BPM: 120, BEATS_PER_BAR: 4, SUBDIV: 4, BARS: 8,     // 4박 120, 한 마디 2초, 8마디 16초 반복
    KEY: { tonic: 9, scale: MINOR, chords: [[9, 0, 4], [5, 9, 0], [0, 4, 7], [7, 11, 2]] }, // Am – F – C – G
    // 청화(백자에 그린 코발트 파랑) 벽 · 흰 글자
    vocal: { name: '보컬', feel: '잘게 자른 목소리', icon: 'voice', stem: 'electronic/5_vocal', word: 'chopped vocal hooks' },
    cups: [
      { id: '1', family: '비트', color: '#FFD449', variants: [
        v('electronic', '1_house', 'house', '하우스', '쿵쿵 네 박', 'house', 'four-on-the-floor house beat', ['drumsUrl', 'percussionUrl']),
        v('electronic', '1_trap', 'trap', '트랩', '하이햇이 촘촘한', 'trap', 'trap beat with fast hi-hats', ['drumsUrl', 'percussionUrl']),
        v('electronic', '1_lofi', 'lofi', '로파이', '먼지 낀 느슨한', 'lofi', 'dusty lo-fi beat', ['drumsUrl', 'percussionUrl']),
      ] },
      { id: '2', family: '베이스', color: '#FF6B9A', variants: [
        v('electronic', '2_sub', 'sub', '서브 베이스', '바닥이 울리는', 'sub', 'deep sub bass', ['bassUrl']),
        v('electronic', '2_acid', 'acid', '애시드 베이스', '꿀렁꿀렁', 'acid', 'acid bass line', ['bassUrl', 'synthUrl']),
        v('electronic', '2_pluck', 'pluck', '플럭 베이스', '톡톡 튀는', 'pluck', 'plucky bass', ['bassUrl', 'synthUrl']),
      ] },
      { id: '3', family: '신스', color: '#B7EE55', variants: [
        v('electronic', '3_pad', 'pad', '패드', '구름처럼 넓은', 'pad', 'lush synth pad', ['synthUrl', 'keyboardUrl']),
        v('electronic', '3_stab', 'stab', '코드 스탭', '짧게 끊는', 'stab', 'synth chord stabs', ['synthUrl', 'keyboardUrl']),
        v('electronic', '3_arp', 'arp', '아르페지오', '빙글빙글 도는', 'arp', 'arpeggiated synth', ['synthUrl', 'keyboardUrl']),
      ] },
      { id: '4', family: '멜로디', color: '#63E3DA', variants: [
        v('electronic', '4_lead', 'lead', '리드 신스', '앞으로 나서는', 'lead', 'bright lead synth', ['synthUrl']),
        v('electronic', '4_bell', 'bell', '벨', '반짝반짝', 'bell', 'bell melody', ['keyboardUrl', 'synthUrl', 'percussionUrl']),
        v('electronic', '4_whistle', 'whistle', '휘슬', '휘파람 같은', 'whistle', 'whistle-like synth', ['synthUrl', 'woodwindsUrl', 'fxUrl']),
      ] },
    ],
  },
  // 장르별 악기 구성
  jazz: {
    name: '재즈', group: '분위기 있는',
    line: '늦은 밤 작은 클럽의 연주',
    lead: 'Late-night jazz club, medium swing around 92 bpm, warm and smoky',
    style: 'jazz, swing, 92 bpm, smoky club',
    BPM: 92, BEATS_PER_BAR: 4, SUBDIV: 3, BARS: 4,      // 셋잇단 8분 = 스윙
    KEY: { tonic: 5, scale: MAJOR, chords: [[7, 10, 2, 5], [0, 4, 7, 10], [5, 9, 0, 4], [2, 5, 9, 0]] }, // Gm7 C7 Fmaj7 Dm7
    vocal: { name: '재즈 보컬', feel: '허스키한 목소리', icon: 'voice', stem: 'jazz/5_vocal', word: 'a smoky jazz vocal' },
    cups: [
      { id: '1', family: '드럼', color: '#D9A441', variants: [
        v('jazz', '1_brush', 'brush', '브러시 드럼', '사각사각 쓰는', 'brush', 'brushed swing drums', ['drumsUrl', 'percussionUrl']),
        v('jazz', '1_sticks', 'sticks', '스틱 드럼', '또렷하게 스윙하는', 'drumkit', 'swing drums with sticks', ['drumsUrl', 'percussionUrl']),
        v('jazz', '1_ride', 'ride', '라이드 심벌', '찰랑찰랑 이어지는', 'cymbal', 'ride cymbal swing pattern', ['drumsUrl', 'percussionUrl']),
      ] },
      { id: '2', family: '베이스', color: '#B23A48', variants: [
        v('jazz', '2_upright', 'upright', '콘트라베이스', '둥둥 걸어가는', 'contrabass', 'walking upright bass', ['bassUrl']),
        v('jazz', '2_electric', 'electric', '일렉 베이스', '매끄럽게 깔리는', 'electric', 'smooth electric bass', ['bassUrl']),
      ] },
      { id: '3', family: '화음', color: '#F0E2C4', variants: [
        v('jazz', '3_piano', 'piano', '재즈 피아노', '화음이 굴러가는', 'grand', 'jazz piano comping', ['keyboardUrl']),
        v('jazz', '3_vibes', 'vibes', '비브라폰', '맑게 울리는', 'vibes', 'vibraphone', ['keyboardUrl', 'percussionUrl']),
        v('jazz', '3_hollow', 'hollow', '할로우 기타', '부드럽게 퉁기는', 'acoustic', 'hollow-body jazz guitar', ['guitarUrl']),
      ] },
      { id: '4', family: '관악기', color: '#4F7FE0', variants: [
        v('jazz', '4_tenor', 'tenor', '테너 색소폰', '허스키하게 우는', 'sax', 'tenor saxophone melody', ['woodwindsUrl', 'brassUrl']),
        v('jazz', '4_trumpet', 'trumpet', '뮤트 트럼펫', '작게 속삭이는', 'trumpet', 'muted trumpet melody', ['brassUrl']),
        v('jazz', '4_clarinet', 'clarinet', '클라리넷', '나무처럼 따뜻한', 'clarinet', 'clarinet melody', ['woodwindsUrl']),
      ] },
    ],
  },
  hiphop: {
    name: '힙합', group: '신나는',
    line: '묵직한 비트 위에 랩을 얹어요',
    lead: 'Boom bap hip-hop, 88 bpm, gritty and warm',
    style: 'hip-hop, boom bap, 88 bpm',
    BPM: 88, BEATS_PER_BAR: 4, SUBDIV: 4, BARS: 4,
    KEY: { tonic: 0, scale: MINOR, chords: [[0, 3, 7, 10], [8, 0, 3, 7], [5, 8, 0, 3], [7, 11, 2, 5]] }, // Cm9 Abmaj7 Fm7 G7
    vocal: { name: '랩', feel: '또박또박 뱉는', icon: 'voice', stem: 'hiphop/5_rap', word: 'a confident Korean rap' },
    cups: [
      { id: '1', family: '비트', color: '#F0B429', variants: [
        v('hiphop', '1_boombap', 'boombap', '붐뱁', '쿵 탁, 묵직하게', 'drumkit', 'boom bap drums', ['drumsUrl', 'percussionUrl']),
        v('hiphop', '1_trap', 'trap', '트랩', '하이햇을 잘게 쪼개는', 'trap', 'trap drums with rolling hi-hats', ['drumsUrl', 'percussionUrl']),
        v('hiphop', '1_drill', 'drill', '드릴', '어둡게 미끄러지는', 'edrum', 'drill beat', ['drumsUrl', 'percussionUrl']),
      ] },
      { id: '2', family: '베이스', color: '#E03C31', variants: [
        v('hiphop', '2_808', 'b808', '808 베이스', '바닥을 울리는', 'sub', 'deep 808 bass', ['bassUrl', 'drumsUrl']),
        v('hiphop', '2_funky', 'funky', '펑키 베이스', '통통 튀는', 'electric', 'funky bass guitar', ['bassUrl']),
      ] },
      { id: '3', family: '샘플', color: '#3466F6', variants: [
        v('hiphop', '3_soul', 'soul', '소울 샘플', '옛 레코드 한 토막', 'vinyl', 'a dusty soul sample of strings and horns', ['stringsUrl', 'keyboardUrl', 'brassUrl']),
        v('hiphop', '3_pianoloop', 'pianoloop', '재즈 피아노 루프', '돌고 도는 화음', 'grand', 'a jazz piano loop', ['keyboardUrl']),
        v('hiphop', '3_guitarloop', 'guitarloop', '기타 루프', '먼지 낀 기타', 'acoustic', 'a dusty guitar loop', ['guitarUrl']),
      ] },
      { id: '4', family: '양념', color: '#C9CED6', variants: [
        v('hiphop', '4_scratch', 'scratch', '스크래치', '턴테이블을 긁는', 'turntable', 'turntable scratches', ['fxUrl', 'percussionUrl']),
        v('hiphop', '4_brass', 'brass', '브라스 스탭', '빵 하고 터지는', 'trumpet', 'brass stabs', ['brassUrl']),
        v('hiphop', '4_flute', 'flute', '플루트 루프', '가볍게 맴도는', 'flute', 'a looping flute riff', ['woodwindsUrl']),
      ] },
    ],
  },
  rock: {
    name: '록', group: '신나는',
    line: '기타는 크게, 드럼은 세게',
    lead: 'Energetic Korean rock, 120 bpm, loud guitars and live drums',
    style: 'rock, 120 bpm, electric guitars',
    BPM: 120, BEATS_PER_BAR: 4, SUBDIV: 2, BARS: 4,
    KEY: { tonic: 4, scale: MINOR, chords: [[4, 7, 11], [0, 4, 7], [7, 11, 2], [2, 6, 9]] }, // Em C G D
    vocal: { name: '록 보컬', feel: '시원하게 지르는', icon: 'voice', stem: 'rock/5_vocal', word: 'a powerful rock vocal' },
    cups: [
      { id: '1', family: '드럼', color: '#E8412C', variants: [
        v('rock', '1_rock', 'rock', '록 드럼', '쿵쾅 시원한', 'drumkit', 'driving rock drums', ['drumsUrl', 'percussionUrl']),
        v('rock', '1_punk', 'punk', '펑크 드럼', '빠르게 몰아치는', 'edrum', 'fast punk drums', ['drumsUrl', 'percussionUrl']),
      ] },
      { id: '2', family: '베이스', color: '#F2F0E8', variants: [
        v('rock', '2_pick', 'pick', '일렉 베이스', '단단하게 받치는', 'electric', 'picked electric bass', ['bassUrl']),
        v('rock', '2_fuzz', 'fuzz', '퍼즈 베이스', '거칠게 울리는', 'acid', 'fuzz bass', ['bassUrl']),
      ] },
      { id: '3', family: '기타', color: '#2F5BD3', variants: [
        v('rock', '3_dist', 'dist', '디스토션 기타', '크게 찢어지는', 'amp', 'distorted power chords', ['guitarUrl']),
        v('rock', '3_crunch', 'crunch', '크런치 기타', '살짝 거친', 'electric', 'crunchy rhythm guitar', ['guitarUrl']),
      ] },
      { id: '4', family: '리드', color: '#F4B829', variants: [
        v('rock', '4_solo', 'solo', '기타 솔로', '길게 우는', 'lead', 'a soaring guitar solo', ['guitarUrl']),
        v('rock', '4_organ', 'organ', '오르간', '웅웅 받치는', 'organ', 'a rock organ', ['keyboardUrl']),
        v('rock', '4_synth', 'synth', '리드 신스', '앞으로 나서는', 'arp', 'a bright synth lead', ['synthUrl', 'keyboardUrl']),
      ] },
    ],
  },
  classical: {
    name: '클래식', group: '잔잔한',
    line: '오케스트라가 함께 연주해요',
    lead: 'Cinematic orchestral piece, 76 bpm, warm strings and woodwinds',
    style: 'orchestral, classical, 76 bpm',
    BPM: 76, BEATS_PER_BAR: 4, SUBDIV: 2, BARS: 4,
    KEY: { tonic: 2, scale: MAJOR, chords: [[2, 6, 9], [9, 1, 4], [11, 2, 6], [7, 11, 2]] }, // D A Bm G
    vocal: { name: '합창', feel: '여럿이 아- 하는', icon: 'voice', stem: 'classical/5_choir', word: 'a soft choir' },
    cups: [
      { id: '1', family: '타악기', color: '#D9B24C', variants: [
        v('classical', '1_timpani', 'timpani', '팀파니', '둥 둥 울리는', 'timpani', 'timpani', ['percussionUrl', 'drumsUrl']),
        v('classical', '1_snare', 'snare', '스네어', '또르르 구르는', 'snare', 'orchestral snare drum', ['drumsUrl', 'percussionUrl']),
        v('classical', '1_triangle', 'triangle', '트라이앵글', '팅 하고 맑은', 'triangle', 'triangle', ['percussionUrl']),
      ] },
      { id: '2', family: '저음 현', color: '#A8323E', variants: [
        v('classical', '2_cello', 'cello', '첼로', '낮게 노래하는', 'cello', 'cello', ['stringsUrl', 'bassUrl']),
        v('classical', '2_bass', 'bass', '콘트라베이스', '퉁퉁 뜯는', 'contrabass', 'pizzicato double bass', ['bassUrl', 'stringsUrl']),
      ] },
      { id: '3', family: '고음 현', color: '#3E8E7E', variants: [
        v('classical', '3_violin', 'violin', '바이올린', '높이 노래하는', 'violin', 'violin melody', ['stringsUrl']),
        v('classical', '3_strings', 'strings', '현악 합주', '넓게 감싸는', 'ensemble', 'string section', ['stringsUrl']),
        v('classical', '3_harp', 'harp', '하프', '물결처럼 흐르는', 'harp', 'harp arpeggios', ['keyboardUrl', 'guitarUrl', 'stringsUrl']),
      ] },
      { id: '4', family: '관악기', color: '#5B6FB5', variants: [
        v('classical', '4_flute', 'flute', '플루트', '새처럼 맑은', 'flute', 'flute', ['woodwindsUrl']),
        v('classical', '4_horn', 'horn', '호른', '둥글게 감싸는', 'horn', 'French horn', ['brassUrl']),
        v('classical', '4_oboe', 'oboe', '오보에', '살짝 콧소리 나는', 'clarinet', 'oboe', ['woodwindsUrl']),
      ] },
    ],
  },
  citypop: {
    name: '시티팝', group: '분위기 있는',
    line: '밤에 드라이브하며 듣는 노래',
    lead: 'Nostalgic 80s city pop, 108 bpm, groovy and bright',
    style: 'city pop, 80s, 108 bpm',
    BPM: 108, BEATS_PER_BAR: 4, SUBDIV: 4, BARS: 4,
    KEY: { tonic: 0, scale: MAJOR, chords: [[5, 9, 0, 4], [4, 7, 11, 2], [9, 0, 4, 7], [2, 5, 9, 0]] }, // Fmaj7 Em7 Am7 Dm7
    vocal: { name: '시티팝 보컬', feel: '맑고 달콤한', icon: 'voice', stem: 'citypop/5_vocal', word: 'a sweet city pop vocal' },
    cups: [
      { id: '1', family: '드럼', color: '#FF7BAC', variants: [
        v('citypop', '1_disco', 'disco', '디스코 드럼', '쿵 치 쿵 치', 'drumkit', 'disco drums', ['drumsUrl', 'percussionUrl']),
        v('citypop', '1_machine', 'machine', '드럼머신', '또각또각 80년대', 'house', 'an 80s drum machine', ['drumsUrl', 'percussionUrl']),
      ] },
      { id: '2', family: '베이스', color: '#FF9F45', variants: [
        v('citypop', '2_slap', 'slap', '슬랩 베이스', '퉁퉁 튕기는', 'electric', 'slap bass', ['bassUrl']),
        v('citypop', '2_synth', 'synth', '신스 베이스', '동글동글 80년대', 'sub', 'an 80s synth bass', ['bassUrl', 'synthUrl']),
      ] },
      { id: '3', family: '키보드', color: '#2BC4C4', variants: [
        v('citypop', '3_rhodes', 'rhodes', '로즈 피아노', '몽글몽글한', 'digital', 'Rhodes electric piano', ['keyboardUrl']),
        v('citypop', '3_pad', 'pad', '신스 패드', '구름처럼 넓은', 'pad', 'lush synth pad', ['synthUrl', 'keyboardUrl']),
        v('citypop', '3_cutting', 'cutting', '커팅 기타', '착착 끊는', 'electric', 'funky cutting guitar', ['guitarUrl']),
      ] },
      { id: '4', family: '리드', color: '#8C6CF0', variants: [
        v('citypop', '4_alto', 'alto', '알토 색소폰', '달콤하게 우는', 'sax', 'alto saxophone', ['woodwindsUrl', 'brassUrl']),
        v('citypop', '4_brass', 'brass', '브라스', '빵빵 화려한', 'trumpet', 'brass section', ['brassUrl']),
        v('citypop', '4_synth', 'synth', '리드 신스', '반짝이는', 'lead', 'a bright synth lead', ['synthUrl']),
      ] },
    ],
  },
  lofi: {
    name: '로파이', group: '잔잔한',
    line: '공부할 때 틀어 두는 잔잔한 비트',
    lead: 'Chill lo-fi hip-hop, 78 bpm, dusty and calm',
    style: 'lo-fi hip-hop, chill, 78 bpm',
    BPM: 78, BEATS_PER_BAR: 4, SUBDIV: 4, BARS: 4,
    KEY: { tonic: 0, scale: MAJOR, chords: [[2, 5, 9, 0], [7, 11, 2, 5], [0, 4, 7, 11], [9, 0, 4, 7]] }, // Dm9 G13 Cmaj9 Am7
    vocal: { name: '허밍', feel: '음- 하고 흥얼거리는', icon: 'voice', stem: 'lofi/5_hum', word: 'soft humming' },
    cups: [
      { id: '1', family: '비트', color: '#A99BDB', variants: [
        v('lofi', '1_dusty', 'dusty', '먼지 낀 드럼', '느슨하게 밀리는', 'drumkit', 'dusty lo-fi drums', ['drumsUrl', 'percussionUrl']),
        v('lofi', '1_boombap', 'boombap', '느린 붐뱁', '쿵 탁 천천히', 'trap', 'slow boom bap drums', ['drumsUrl', 'percussionUrl']),
      ] },
      { id: '2', family: '화음', color: '#F2A38A', variants: [
        v('lofi', '2_rhodes', 'rhodes', '로즈 피아노', '몽글몽글한', 'digital', 'mellow Rhodes chords', ['keyboardUrl']),
        v('lofi', '2_guitar', 'guitar', '재즈 기타', '부드럽게 퉁기는', 'acoustic', 'soft jazz guitar chords', ['guitarUrl']),
      ] },
      { id: '3', family: '질감', color: '#7FCFB8', variants: [
        v('lofi', '3_vinyl', 'vinyl', 'LP 지직', '레코드판 잡음', 'vinyl', 'vinyl crackle', ['fxUrl']),
        v('lofi', '3_rain', 'rain', '빗소리', '창밖에 내리는 비', 'rain', 'rain ambience', ['fxUrl']),
        v('lofi', '3_tape', 'tape', '카세트 테이프', '늘어진 테이프', 'lofi', 'warm cassette tape hiss', ['fxUrl']),
      ] },
      { id: '4', family: '멜로디', color: '#EFE3C8', variants: [
        v('lofi', '4_flute', 'flute', '플루트', '산들바람 같은', 'flute', 'airy flute', ['woodwindsUrl']),
        v('lofi', '4_bell', 'bell', '벨', '반짝반짝', 'bell', 'soft bells', ['keyboardUrl', 'synthUrl', 'percussionUrl']),
        v('lofi', '4_musicbox', 'musicbox', '오르골', '태엽 감는 소리', 'musicbox', 'music box melody', ['keyboardUrl', 'synthUrl']),
      ] },
    ],
  },
  trot: {
    name: '트로트', group: '우리 소리',
    line: '꺾고 흔드는 신나는 노래',
    lead: 'Upbeat Korean trot, 128 bpm, festive and catchy',
    style: 'trot, Korean, 128 bpm, festive',
    BPM: 128, BEATS_PER_BAR: 4, SUBDIV: 2, BARS: 4,
    KEY: { tonic: 9, scale: MINOR, chords: [[9, 0, 4], [2, 5, 9], [4, 8, 11, 2], [9, 0, 4]] }, // Am Dm E7 Am
    vocal: { name: '트로트 보컬', feel: '꺾고 떠는', icon: 'voice', stem: 'trot/5_vocal', word: 'a soulful trot vocal with vibrato' },
    cups: [
      { id: '1', family: '리듬', color: '#E4322B', variants: [
        v('trot', '1_ppong', 'ppong', '뽕짝 드럼', '쿵짝 쿵짝', 'drumkit', 'bouncy trot drums', ['drumsUrl', 'percussionUrl']),
        v('trot', '1_disco', 'disco', '디스코 드럼', '쿵 치 쿵 치', 'house', 'disco drums', ['drumsUrl', 'percussionUrl']),
      ] },
      { id: '2', family: '베이스', color: '#F7F2E6', variants: [
        v('trot', '2_electric', 'electric', '일렉 베이스', '통통 뛰는', 'electric', 'bouncy electric bass', ['bassUrl']),
        v('trot', '2_synth', 'synth', '신스 베이스', '동글동글', 'sub', 'synth bass', ['bassUrl', 'synthUrl']),
      ] },
      { id: '3', family: '반주', color: '#FF6FA3', variants: [
        v('trot', '3_accordion', 'accordion', '아코디언', '흥겹게 접었다 폈다', 'accordion', 'accordion', ['keyboardUrl', 'woodwindsUrl']),
        v('trot', '3_organ', 'organ', '전자 오르간', '뽕짝 오르간', 'organ', 'electric organ', ['keyboardUrl']),
        v('trot', '3_guitar', 'guitar', '기타', '쿵짝 반주', 'acoustic', 'strummed guitar', ['guitarUrl']),
      ] },
      { id: '4', family: '멜로디', color: '#2FAE5B', variants: [
        v('trot', '4_sax', 'sax', '색소폰', '구성지게 우는', 'sax', 'alto saxophone', ['woodwindsUrl', 'brassUrl']),
        v('trot', '4_trumpet', 'trumpet', '트럼펫', '빵빠레', 'trumpet', 'trumpet', ['brassUrl']),
        v('trot', '4_synth', 'synth', '신스', '삐요삐요', 'lead', 'a retro synth lead', ['synthUrl']),
      ] },
    ],
  },
  kpop: {
    name: '케이팝', group: '신나는',
    line: '무대 위 아이돌처럼 화려하게',
    lead: 'Bright K-pop dance track, 124 bpm, catchy hook',
    style: 'K-pop, dance pop, 124 bpm',
    BPM: 124, BEATS_PER_BAR: 4, SUBDIV: 4, BARS: 4,
    KEY: { tonic: 4, scale: MINOR, chords: [[0, 4, 7], [2, 6, 9], [11, 2, 6], [4, 7, 11]] }, // C D Bm Em
    vocal: { name: '아이돌 보컬', feel: '반짝이는 목소리', icon: 'voice', stem: 'kpop/5_vocal', word: 'a bright idol vocal' },
    cups: [
      { id: '1', family: '비트', color: '#FF3D8B', variants: [
        v('kpop', '1_dance', 'dance', '댄스 비트', '쿵짝 쿵짝', 'house', 'punchy dance beat', ['drumsUrl', 'percussionUrl']),
        v('kpop', '1_future', 'future', '퓨처 베이스 드럼', '통통 튀는', 'trap', 'future bass drums', ['drumsUrl', 'percussionUrl']),
        v('kpop', '1_jersey', 'jersey', '저지 클럽', '빠르게 쪼개는', 'edrum', 'jersey club beat', ['drumsUrl', 'percussionUrl']),
      ] },
      { id: '2', family: '베이스', color: '#2F7BFF', variants: [
        v('kpop', '2_synth', 'synth', '신스 베이스', '단단하게 미는', 'acid', 'punchy synth bass', ['bassUrl', 'synthUrl']),
        v('kpop', '2_808', 'b808', '808 베이스', '낮게 울리는', 'sub', 'deep 808 bass', ['bassUrl', 'drumsUrl']),
      ] },
      { id: '3', family: '신스', color: '#C6F432', variants: [
        v('kpop', '3_pluck', 'pluck', '플럭 신스', '톡톡 튀는', 'pluck', 'plucky synth chords', ['synthUrl', 'keyboardUrl']),
        v('kpop', '3_supersaw', 'supersaw', '슈퍼소 코드', '넓게 퍼지는', 'pad', 'supersaw chords', ['synthUrl', 'keyboardUrl']),
        v('kpop', '3_arp', 'arp', '아르페지오', '반짝이며 오르는', 'arp', 'arpeggiated synth', ['synthUrl', 'keyboardUrl']),
      ] },
      { id: '4', family: '훅', color: '#A35BFF', variants: [
        v('kpop', '4_chop', 'chop', '보컬 찹', '잘게 자른 목소리', 'voice', 'chopped vocal hook', ['backingVocalsUrl', 'fxUrl']),
        v('kpop', '4_brass', 'brass', '브라스 훅', '빵빵 터지는', 'trumpet', 'brass hook', ['brassUrl']),
        v('kpop', '4_whistle', 'whistle', '휘슬 신스', '휘파람 같은', 'whistle', 'whistle synth hook', ['synthUrl', 'woodwindsUrl']),
      ] },
    ],
  },
  bossa: {
    name: '보사노바', group: '잔잔한',
    line: '나른한 오후 카페 음악',
    lead: 'Breezy bossa nova, 128 bpm in a relaxed two feel, soft and warm',
    style: 'bossa nova, Brazilian, relaxed',
    BPM: 128, BEATS_PER_BAR: 4, SUBDIV: 2, BARS: 4,
    KEY: { tonic: 0, scale: MAJOR, chords: [[2, 5, 9, 0], [7, 11, 2, 5], [0, 4, 7, 11], [9, 1, 4, 7]] }, // Dm9 G7 Cmaj9 A7
    vocal: { name: '속삭이는 보컬', feel: '숨결 섞인', icon: 'voice', stem: 'bossa/5_vocal', word: 'a soft whispered vocal' },
    cups: [
      { id: '1', family: '리듬', color: '#F2D15A', variants: [
        v('bossa', '1_shaker', 'shaker', '셰이커', '사각사각', 'shaker', 'shaker', ['percussionUrl']),
        v('bossa', '1_rim', 'rim', '림샷 드럼', '톡 톡 가볍게', 'snare', 'bossa nova rimshot drums', ['drumsUrl', 'percussionUrl']),
        v('bossa', '1_bongo', 'bongo', '봉고', '손으로 통통', 'bongo', 'bongos', ['percussionUrl']),
      ] },
      { id: '2', family: '베이스', color: '#F08A6C', variants: [
        v('bossa', '2_upright', 'upright', '콘트라베이스', '둥글게 걷는', 'contrabass', 'upright bass', ['bassUrl']),
        v('bossa', '2_soft', 'soft', '부드러운 일렉 베이스', '낮게 감싸는', 'electric', 'soft electric bass', ['bassUrl']),
      ] },
      { id: '3', family: '화음', color: '#8DB255', variants: [
        v('bossa', '3_nylon', 'nylon', '나일론 기타', '보사노바의 기본', 'nylon', 'nylon string guitar', ['guitarUrl']),
        v('bossa', '3_rhodes', 'rhodes', '로즈 피아노', '몽글몽글한', 'digital', 'Rhodes electric piano', ['keyboardUrl']),
      ] },
      { id: '4', family: '멜로디', color: '#74B6E6', variants: [
        v('bossa', '4_flute', 'flute', '플루트', '산들바람 같은', 'flute', 'flute melody', ['woodwindsUrl']),
        v('bossa', '4_vibes', 'vibes', '비브라폰', '맑고 동그란', 'vibes', 'vibraphone melody', ['keyboardUrl', 'percussionUrl']),
        v('bossa', '4_whistle', 'whistle', '휘파람', '가볍게 부는', 'whistle', 'whistling melody', ['woodwindsUrl', 'fxUrl']),
      ] },
    ],
  },
};

// 슬롯별로 악기 후보의 sunoStem 목록을 중복 없이 합친다.
for (const g of Object.values(GENRES)) for (const c of g.cups) c.sunoStem = [...new Set(c.variants.flatMap((x) => x.sunoStem))];

/** 화면마다 장르를 늘어놓는 순서 */
export const GENRE_ORDER = ['ballad', 'kpop', 'hiphop', 'rock', 'electronic', 'trot', 'gugak', 'jazz', 'citypop', 'lofi', 'classical', 'bossa'];
export const GENRE_GROUPS = ['잔잔한', '신나는', '분위기 있는', '우리 소리'];
