import net from 'node:net';
import {digest} from './music.mjs';

// 한 연결에 한 동작만 보냅니다. 헤더와 데이터가 분리되거나 한꺼번에 도착할 수 있습니다.
export function exchange(host,port,request,body=null,expected=null) {
  return new Promise((resolve,reject)=>{
    const socket=net.createConnection({host,port});
    let header=Buffer.alloc(0), response=null, offset=0, sent=false, ended=false;
    const deadline=setTimeout(()=>finish(Error('시간 초과')),20000);
    function finish(error,value){
      if(ended) return;
      ended=true; clearTimeout(deadline); socket.destroy();
      if(error) reject(error); else resolve(value);
    }
    socket.setTimeout(5500,()=>finish(Error('응답 대기 중')));
    socket.once('error',err=>finish(err));
    socket.once('close',()=>finish(Error('연결 재시도 중')));
    socket.once('connect',()=>socket.write(request+'\n'));
    socket.on('data',data=>{
      if(!response){
        const nl=data.indexOf(10);
        if(header.length+(nl<0?data.length:nl)>160) return finish(Error('헤더 길이 오류'));
        header=Buffer.concat([header,nl<0?data:data.subarray(0,nl)]);
        if(nl<0) return;
        const line=header.toString('ascii'); header=Buffer.alloc(0);
        data=data.subarray(nl+1);
        if(line.startsWith('ERR ')) return finish(Error(line));
        if(body && line==='GO' && !sent){sent=true; socket.write(body); return;}
        if(!expected) return finish(null,line);
        if(line!=='DATA '+expected[1]+' '+expected[2]) return finish(Error('녹음 정보 불일치'));
        response=Buffer.alloc(expected[1]);
      }
      if(offset+data.length>response.length) return finish(Error('데이터 길이 오류'));
      data.copy(response,offset);offset+=data.length;
      if(offset===response.length) {
        if(digest(response)!==expected[2]) return finish(Error('검사값 불일치'));
        finish(null,response);
      }
    });
  });
}
