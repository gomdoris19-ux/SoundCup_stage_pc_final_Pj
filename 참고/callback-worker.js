// Cloudflare Workers용 SunoAPI.org 콜백 수신기
// PC의 고급 설정에 배포 주소와 /soundcup 경로를 함께 등록한다.
// POST /soundcup 요청에는 본문을 저장하지 않고 200으로 응답한다.
// 결과 조회와 음원 다운로드는 PC 서버에서 처리한다.
export default {
  async fetch(request) {
    const accept = request.method === 'POST' && new URL(request.url).pathname === '/soundcup';
    return new Response(null, {status: accept ? 200 : 404, headers:{'Cache-Control':'no-store'}});
  }
};
