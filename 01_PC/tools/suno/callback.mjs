// Optional Quick Tunnel. A dedicated HTTP responder has no access to the PC routes or API key.
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';
import {GuideError} from './provider.mjs';

export function callbackTunnel(launch=spawn){
  let current;
  const stop=()=>{
    const x=current;
    if(!x)return;
    current=null;
    clearTimeout(x.timer);
    if(x.proc && x.proc.exitCode===null && !x.proc.killed)x.proc.kill();
    x.server.close();
    x.server.closeAllConnections?.();
    process.off('exit',stop);
    process.off('SIGINT',shutdown);process.off('SIGTERM',shutdown);
  };
  const shutdown=()=>{stop();process.exit(0);};
  const open=()=>{
    if(current)return current.ready;
    const path='/soundcup/'+randomUUID();
    const server=createServer({requestTimeout:15000,headersTimeout:10000},(req,res)=>{
      // No parsing, storage, logging, redirects, file access or proxying.
      req.resume();
      const accept=req.method==='POST'&&req.url===path;
      res.writeHead(accept?200:404,{'Content-Length':'0','Cache-Control':'no-store','Connection':'close'});
      res.end();
    });
    server.maxConnections=8;
    const x=current={server};
    process.once('exit',stop);
    process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
    x.ready=new Promise((resolve,reject)=>{
      const fail=err=>{
        if(current!==x)return;
        stop();
        reject(new GuideError(err?.code==='ENOENT'?
          'cloudflared가 없습니다. Windows에서는 01_PC에 cloudflared.exe를 넣거나 고급 설정에 내 HTTPS 주소를 입력하세요.':
          '임시 콜백을 열지 못했습니다. 네트워크를 확인하거나 고급 설정에서 내 HTTPS 주소를 입력하세요.'));
      };
      x.timer=setTimeout(fail,25000);
      server.once('error',fail);
      server.listen(0,'127.0.0.1',()=>{
        if(current!==x)return;
        const url='http://127.0.0.1:'+server.address().port;
        const names=['cloudflared.exe','cloudflared-windows-amd64.exe','cloudflared-windows-386.exe'];
        const local=process.platform==='win32'&&names.map(n=>fileURLToPath(new URL('../../'+n,import.meta.url))).find(existsSync);
        const cmd=local||'cloudflared';
        let lines='';
        function parse(data){
          if(current!==x||x.url)return;
          lines=(lines+data.toString()).slice(-8192);
          const match=lines.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com(?=[\s|"])/i);
          if(match){clearTimeout(x.timer);x.url=match[0]+path;resolve(x.url);}
        }
        try{
          x.proc=launch(cmd,['tunnel','--no-autoupdate','--url',url],{
            stdio:['ignore','pipe','pipe'],windowsHide:true,shell:false
          });
          x.proc.stdout.on('data',parse);x.proc.stderr.on('data',parse);
          x.proc.once('error',fail);x.proc.once('exit',fail);
        }catch(err){fail(err);}
      });
    });
    return x.ready;
  };
  return {open,stop};
}
