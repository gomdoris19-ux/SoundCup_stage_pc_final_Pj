import {FINAL_BYTES} from '../../src/water/final-format.js';
import {readFileSync} from 'node:fs';
import {GuideError,explain} from './provider.mjs';
import {Session} from './controller.mjs';
const page=readFileSync(new URL('panel.html',import.meta.url));
const js=readFileSync(new URL('panel.js',import.meta.url));
const css=readFileSync(new URL('panel.css',import.meta.url));

function serve(session){
  return async function handle(req,res){
    const origin='http://'+req.headers.host;
    res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    const send=(code,mime,b)=>{res.writeHead(code,{'Content-Type':mime,'Content-Length':b.length});res.end(b);};
    const json=(v,code=200)=>send(code,'application/json; charset=utf-8',Buffer.from(JSON.stringify(v)));
    if(!['127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))
      return json({},403);
    try{
      const url=new URL(req.url,origin);
      const path=url.pathname.slice('/suno'.length);
      if(req.method==='GET'){
        if(path==='/')return send(200,'text/html; charset=utf-8',page);
        if(path==='/panel.js')return send(200,'text/javascript; charset=utf-8',js);
        if(path==='/panel.css')return send(200,'text/css; charset=utf-8',css);
        if(path==='/status')return json(session.state());
        if(path==='/full'){
          const r=session.round;
          if(!r?.full||r.id!==url.searchParams.get('id'))return json({},404);
          if(url.searchParams.has('save'))
            res.setHeader('Content-Disposition','attachment; filename="SoundCup-Instrumental.'+session.state().ext+'"');
          res.setHeader('Accept-Ranges','bytes');
          const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
          if(range){
            const n=r.full.audio.length,start=Number(range[1]);
            const end=range[2]?Math.min(n-1,Number(range[2])):n-1;
            if(start>end){
              res.setHeader('Content-Range','bytes */'+n);
              return send(416,r.full.mime,Buffer.alloc(0));
            }
            res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+n);
            return send(206,r.full.mime,r.full.audio.subarray(start,end+1));
          }
          return send(200,r.full.mime,r.full.audio);
        }
        return json({},404);
      }
      if(req.method!=='POST'||req.headers.origin!==origin||req.headers['x-soundcup']!=='1')return json({},403);
      if(path==='/source'){
        const r=session.round;
        if(r?.phase!=='decode'||!r.decoding||r.id!==url.searchParams.get('id')||
          r.decodeId!==url.searchParams.get('nonce'))return json({},404);
        return send(200,r.decoding.mime,r.decoding.audio);
      }
      const pcm=path==='/preview';
      if(req.headers['content-type']!==(pcm?'application/octet-stream':'application/json'))return json({},415);
      const max=pcm?FINAL_BYTES:4096;
      const chunks=[];let length=0;
      for await(const chunk of req){
        length+=chunk.length;if(length>max)return json({},413);
        chunks.push(chunk);
      }
      const bytes=Buffer.concat(chunks);
      if(pcm){
        const ok=session.receive(url.searchParams.get('id'),url.searchParams.get('nonce'),bytes);
        return json({ok},ok?200:409);
      }
      let input;
      try{input=JSON.parse(bytes.toString());}catch{return json({},400);}
      if(path==='/activate'){
        const balance=await session.setKey(input.key,input.callback);
        return json({balance});
      }
      if(path==='/forget'){session.forget();return json({ok:true});}
      if(path==='/action'){
        session.action(input.id,input.action);return json({ok:true});
      }
      if(path==='/decode-error'){session.receive(input.id,input.nonce,null);return json({ok:true});}
      return json({},404);
    }catch(e){ if(!res.headersSent)json({error:e instanceof GuideError?e.message:explain(e)},400); }
  };
}

// PC가 이미 검증한 악기 데이터만 입력으로 받습니다. 상태 신호는 생성 중에도 계속 처리합니다.
export function connectStage(readState,tools,provider){
  const session=new Session(provider);
  const observe=()=>{
    const {s,pending,revision,online}=readState();
    const mark=s?[s.boot,s.epoch,revision].join('-'):null;
    session.watch(mark,!!s?.done,!!online,!!pending,s?.song?.[0]);
    return mark;
  };
  const ticker=setInterval(observe,200);
  ticker.unref();

  return {
    observe, route:serve(session), state:()=>session.state(),
    mix(clips,genre,picks){
      const mark=observe();
      const state=readState();
      if(!state.s?.done||state.pending||!state.online)return null;
      const slots=state.s.slots;
      if(!Array.isArray(slots)||slots.length!==4||slots.some(([id],i)=>id&&id!==clips[i]?.tx))return null;
      const active=slots.map(([id],i)=>id?clips[i]:null);
      return session.select({mark,clips:active,g:tools.genres[genre],genre,picks,encode:tools.encode,
                             makeMix:()=>tools.mixInstruments(active,genre),wav:tools.wav});
    },
    assigned:tx=>session.assigned(tx),
  };
}
