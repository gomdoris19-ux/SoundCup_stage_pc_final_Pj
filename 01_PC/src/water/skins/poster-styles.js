// ─────────────────────────────────────────────────────────────
// 장르별 포스터 색상과 글꼴
// paper는 배경, ink는 본문, accent는 제목과 버튼에 쓰는 색이다.
// mark는 선택한 항목의 배경색이다.
// onMark는 dark 값에 따라 선택 항목의 글자색을 결정한다.
// fs는 글꼴별 한글 크기를 맞추기 위한 배율이다.
// 글꼴 파일 경로는 assets/fonts/<file 또는 font>-subset.woff다.
// poster.js에서 fs를 적용한 본문용 글꼴을 별도로 등록한다.
// 등록되지 않은 장르는 POSTER_DEFAULT를 사용한다.
// ─────────────────────────────────────────────────────────────
export const POSTER = {
  ballad:     { font: 'HiMelody',             kind: '손글씨 (가사 쓰듯)',      fs: 1.22, paper: '#F8EFEC', ink: '#5A2440', accent: '#D9466F', mark: '#FAD0DA' },
  kpop:       { font: 'GasoekOne',            kind: '아주 굵은 포스터 글씨',    fs: 0.93, paper: '#F2EFFA', ink: '#3A1C8C', accent: '#F0368F', mark: '#DDF56A' },
  hiphop:     { font: 'BlackHanSans',         kind: '굵은 간판 글씨',          fs: 1.06, paper: '#EEF0F0', ink: '#2440A8', accent: '#F03C94', mark: '#FFE14A' },
  rock:       { font: 'KirangHaerang',        kind: '거칠게 긁힌 글씨',        fs: 1.02, paper: '#E9E5DC', ink: '#161412', accent: '#D92B23', mark: '#F5C2BD' },
  electronic: { font: 'Orbit',                kind: '전자 기기 글씨',          fs: 0.94, paper: '#0D1433', ink: '#EAF2FF', accent: '#2CE5D3', mark: '#FF5BD6', dark: true },
  trot:       { font: 'BlackAndWhitePicture', kind: '옛날 영화 포스터 글씨',    fs: 1.09, paper: '#F6EAD2', ink: '#8E1A16', accent: '#127C7A', mark: '#F7C548' },
  gugak:      { font: 'EastSeaDokdo',         kind: '붓글씨',                 fs: 1.22, paper: '#EFE7D6', ink: '#1D1B18', accent: '#C0392B', mark: '#EFC94C' },
  jazz:       { font: 'Diphylleia',           kind: '가늘고 멋 부린 글씨',      fs: 0.91, paper: '#241910', ink: '#F3E5CF', accent: '#E3A83E', mark: '#F3D49A', dark: true },
  citypop:    { font: 'Stylish',              kind: '도시적인 붓펜 글씨',       fs: 1.13, paper: '#FDE3D3', ink: '#1D2C6B', accent: '#E2407F', mark: '#8DE3DB' },
  lofi:       { font: 'Gaegu', file: 'Gaegu-Bold', kind: '동글동글한 손글씨',  fs: 1.21, paper: '#E3E7DA', ink: '#263122', accent: '#6E5BB8', mark: '#F2CDB9' },
  classical:  { font: 'SongMyung',            kind: '옛 활자 명조',            fs: 0.98, paper: '#F5F4EE', ink: '#1B294A', accent: '#9C2C3B', mark: '#E8D59A' },
  bossa:      { font: 'Jua',                  kind: '둥근 글씨',              fs: 1.00, paper: '#F2EAD3', ink: '#1F4D3A', accent: '#2E6FB5', mark: '#F4D35E' },
};
export const POSTER_DEFAULT = POSTER.hiphop;
export const posterOf = (id) => POSTER[id] ?? POSTER_DEFAULT;
/** 형광펜(mark) 위 글자색 */
export const onMark = (p) => (p.dark ? p.paper : p.ink);
