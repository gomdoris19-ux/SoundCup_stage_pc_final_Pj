// 전시 화면과 폰트, 예시 음원을 로컬 브라우저에 전달합니다.
import {readFile,stat} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {extname,join,normalize,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.jsonl': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.webm': 'audio/webm', '.opus': 'audio/ogg', '.m4a': 'audio/mp4', '.flac': 'audio/flac',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
};
const VERSION = (() => { try { return JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version; } catch { return '?'; } })();
/** /__kit 응답에 사용할 앱 이름, 버전 및 설치 경로 식별자 */
export const KIT = { app: 'sound-cup-sw', version: VERSION, id: createHash('sha1').update(ROOT).digest('hex').slice(0, 12) };

/** PC 앱 루트 아래의 정적 파일 제공 */
export async function serveStatic(req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/__kit') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(KIT));
      return;
    }
    let path = normalize(join(ROOT, decodeURIComponent(url.pathname)));
    if (path !== ROOT && !path.startsWith(ROOT + sep)) { res.writeHead(403).end(); return; }
    if (path.slice(ROOT.length).split(sep).some((seg) => seg.startsWith('.'))) { res.writeHead(403).end(); return; } // .env(키) · .git 등
    if ((await stat(path)).isDirectory()) path = join(path, 'stage.html');
    const body = await readFile(path);
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('없는 파일');
  }
}

