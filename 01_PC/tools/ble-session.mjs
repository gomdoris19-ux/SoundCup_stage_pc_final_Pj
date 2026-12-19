// The three kit keys live with the sketches, outside the HTTP document root.
// The local tab gets one ephemeral key, never the firmware key.
import {readFileSync} from 'node:fs';
import {createCipheriv,randomBytes} from 'node:crypto';
const paths=['03_MainCup/MainCup','02_SubCup/SubCup1','02_SubCup/SubCup2'];
function kitKey(id){
  const file=new URL('../../'+paths[id]+'/CupKey.h',import.meta.url);
  const text=readFileSync(file,'utf8');
  const fields=/CUP_LINK_KEY\[32\]=\{([^}]+)\}/.exec(text)?.[1].split(',');
  if(fields?.length!==32||fields.some(x=>!/^0x[\da-f]{2}$/i.test(x)))throw Error('kit key');
  return Buffer.from(fields.map(Number));
}
export function wrap(hello){
  if(hello.length!==20||hello[0]!==83||hello[1]!==67||hello[2]!==5||hello[3]>2)throw Error('SC5');
  const root=kitKey(hello[3]),iv=randomBytes(12),session=randomBytes(32);
  try{
    const gcm=createCipheriv('aes-256-gcm',root,iv);
    gcm.setAAD(hello);
    return Buffer.concat([session,iv,gcm.update(session),gcm.final(),gcm.getAuthTag()]);
  }finally{root.fill(0);session.fill(0);}
}
