package kr.soundcup.test;

import static kr.soundcup.test.Signal.*;
import java.net.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.nio.charset.StandardCharsets;
import org.json.*;

// real = 0 실물 메인컵, 1/2 실물 서브컵, 3 모든 컵을 앱에서 실행
public final class Cups implements Closeable {
    interface Route {
        void bind(Socket socket)throws IOException;
        void bind(DatagramSocket socket)throws IOException;
    }
    final int real;
    final boolean host;
    final String device;
    final Route route;
    final Track[] local=new Track[4],store=new Track[5];
    final long[] tx=new long[4],check=new long[4],subTime=new long[2];
    final int[] size=new int[4],orders=new int[4],remoteMask=new int[2],mode=new int[2],
            active=new int[2],pct=new int[2],tilt=new int[2],sensor={1,1};
    final boolean watch;
    final boolean[] instrument=new boolean[4];
    final Track[] temp=new Track[4];
    final int[] phase=new int[4],shakes=new int[2];
    final long[] tempAt=new long[4],since=new long[2],subMotion=new long[2],request=new long[2];
    final String[] colors={"ff2020","205aff","08cc7a","a344ff"};
    static final int[] MIX={0,0,0,0xffe000,0,0xff8236,0x00e4dd,0xffbd38,
        0,0xff4d9e,0x8154ff,0xff87c5,0x71e7ff,0xeaff63,0x55ffd2,0xfff0a0};
    final ArrayDeque<String> log=new ArrayDeque<>();
    long boot,epoch,lastPC,lastMain,lastMotion,masterID,playAt,serial,seq,seen,revision,wipe;
    long stamp=now(),queuedAt,listenID,soloPos;
    int filled,turns,mainAngle,mainImu=1,playNumber,layer,progress,clientsCount=-1;
    int source=-1; // 0,1 서브컵, 2 층별, 3 합주, 4 자체 합주
    boolean done,queued,pcKnown;
    interface WipeStore {void save(long token);}
    WipeStore persistence;
    volatile boolean closed;
    volatile DatagramSocket udp;
    volatile ServerSocket server;
    volatile Socket outgoing;
    volatile String error="";
    byte[] output;
    String localIP="";
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final ExecutorService readers=Executors.newFixedThreadPool(3);
    private final Set<Socket> clients=Collections.synchronizedSet(new HashSet<Socket>());
    // 0 실물 메인+가상 서브, 1/2 실물 서브, 3 모두 가상, 4 실물 세 컵 관찰
    Cups(int real,String device,Route route){
        this.real=real;this.device=device;this.route=route;watch=real==4;
        host=real>0&&!watch;
        if(host){boot=id();epoch=id();pcKnown=true;}
    }
    synchronized void log(String s){
        long t=(now()-stamp)/1000;
        log.addFirst(String.format(Locale.US,"%02d:%02d   %s",t/60,t%60,s));
        if(log.size()>12)log.removeLast();
    }
    boolean virtual(int id){return !watch&&id!=real;}
    boolean connected(){return host||(epoch!=0&&now()-lastMain<3500);}
    boolean pc(){return lastPC!=0&&now()-lastPC<3500;}
    boolean subOnline(int k){return virtual(k+1)||(subTime[k]!=0&&now()-subTime[k]<3500);}
    int used(){int m=0;for(int i=0;i<4;i++)if(tx[i]!=0)m|=1<<i;return m;}
    int index(int k){return local[k]!=null?k:local[k+2]!=null?k+2:-1;}
    int mask(int k){if(!virtual(k+1))return remoteMask[k]&~used();int i=index(k);return i<0?0:1<<i;}
    int free(int id){
        int k=id-1;if(done||!virtual(id)||index(k)>=0)return -1;
        return tx[k]==0?k:tx[k+2]==0?k+2:-1;
    }
    int color(int i,boolean changed){
        int rgb=Integer.parseInt(colors[i],16);
        if(!changed)return rgb;
        int v=0;for(int b=0;b<24;b+=8)v|=((((rgb>>b)&255)*7+259)/8)<<b;
        return v;
    }
    int mixedColor(){return filled==1?color(Integer.numberOfTrailingZeros(used()),true):MIX[used()];}
    int atLayer(int n){for(int i=0;i<4;i++)if(tx[i]!=0&&orders[i]==n)return i;return -1;}
    boolean moving(int k){return mode[k]==4||mode[k]==6;}
    boolean pending(){
        for(int k=0;k<2;k++)if(subOnline(k)&&(moving(k)||mode[k]==7))return true;
        for(int i=0;i<4;i++)if(phase[i]==3&&now()-tempAt[i]<6000)return true;
        return false;
    }
    void stop(){
        if(source==0||source==1){
            int k=source,i=index(k);
            if(mode[k]==3||mode[k]==8){mode[k]=i<0?0:instrument[i]?5:1;pct[k]=0;}
        }
        output=null;source=-1;serial++;layer=progress=0;soloPos=playAt=0;
    }
    void forget(int i){
        if(temp[i]!=null&&(local[i]==null||temp[i].data!=local[i].data)&&temp[i]!=store[i])Arrays.fill(temp[i].data,(byte)0);
        temp[i]=null;phase[i]=0;tempAt[i]=0;
    }
    void release(int k,boolean erase){
        if(source==k)stop();
        int i=index(k);
        if(i>=0){
            if(erase)Arrays.fill(local[i].data,(byte)0);
            local[i]=null;instrument[i]=false;forget(i);
        }
        mode[k]=active[k]=pct[k]=shakes[k]=tilt[k]=0;
        request[k]=since[k]=subMotion[k]=0;
    }
    synchronized void emptySub(int id){
        int k=id-1;
        if(!virtual(id)||moving(k))return;
        release(k,true);log("서브컵 "+id+"만 비웠습니다");
    }
    synchronized void clear(boolean drop){
        if(drop||source>=2)stop();
        for(int k=0;k<2;k++){
            if(drop){release(k,true);subTime[k]=0;}
            else if(virtual(k+1)&&(moving(k)||mode[k]==7))fail(k);
        }
        for(int i=0;i<4;i++)forget(i);
        for(Track t:store)if(t!=null)Arrays.fill(t.data,(byte)0);
        Arrays.fill(store,null);Arrays.fill(tx,0);Arrays.fill(check,0);
        Arrays.fill(size,0);Arrays.fill(orders,0);Arrays.fill(remoteMask,0);
        turns=filled=playNumber=0;done=queued=false;masterID=lastMotion=listenID=0;
        if(drop)revision++;
        log(drop?"전체 초기화":"메인컵만 비움 · 서브컵 유지");
    }
    synchronized void emptyMain(){
        if(!host)return;
        epoch=id();clear(false);
    }
    void full(long token){
        if(token==wipe)return;
        wipe=token;epoch=id();clear(true);if(persistence!=null)persistence.save(wipe);
    }
    synchronized void reset(){
        if(watch||!connected())return;
        if(host)full(id());else control("RESET "+epoch+" "+id());
    }
    void control(String cmd){
        worker.execute(()->{
            try{String r=exchange(cmd,null);if(r.startsWith("ERR"))log("메인컵 상태를 확인하세요");}
            catch(Exception e){log("메인컵 연결 확인");}
        });
    }
    synchronized boolean arm(int id){
        int k=id-1,i=free(id);
        if(i<0||mode[k]!=0)return false;
        stop();mode[k]=2;active[k]=i+1;pct[k]=0;return true;
    }
    synchronized void cancel(int id){
        int k=id-1;if(mode[k]==2)mode[k]=active[k]=pct[k]=0;
    }
    synchronized boolean record(int id,byte[] bytes){
        int k=id-1;cancel(id);int i=free(id);
        if(closed||i<0||bytes==null||bytes.length<8000||bytes.length>MAX)return false;
        local[i]=new Track(bytes);instrument[i]=false;mode[k]=1;active[k]=i+1;
        log("서브컵 "+id+" · 원음 저장");return true;
    }
    void play(byte[] data,int role){
        stop();source=role;output=data;playAt=now()+(role==3?400:90);serial++;
        if(role==3)playNumber++;
        if(role==2)listenID++;
    }
    synchronized void tapSub(int id){
        int k=id-1,i=index(k);
        if(i<0||moving(k)||mode[k]==7)return;
        play(local[i].data,k);mode[k]=instrument[i]?8:3;
        log("서브컵 "+id+(instrument[i]?" · 악기 재생":" · 원음 재생"));
    }
    void accept(int i,Track t){
        if(tx[i]!=0||done)return;
        if(source==2)stop();
        Track saved=new Track(t.tx,t.data,++filled);
        store[i]=saved;tx[i]=saved.tx;check[i]=saved.check;size[i]=saved.data.length;orders[i]=filled;
        turns=0;log("악기 "+(i+1)+" · 메인컵 "+filled+"층에 담김");
    }
    void fail(int k){
        int i=index(k);if(i>=0)forget(i);
        mode[k]=i<0?0:instrument[i]?10:9;request[k]=0;pct[k]=0;since[k]=now();shakes[k]=0;
        log("서브컵 "+(k+1)+(mode[k]==10?" · 이동 실패, 악기 유지":" · 변환 실패, 원음 유지"));
    }
    void replace(int i,Track song){
        if(local[i]==null||instrument[i]||mode[i%2]!=7)return;
        Arrays.fill(local[i].data,(byte)0);local[i]=new Track(song.data);instrument[i]=true;
        int k=i%2;mode[k]=5;request[k]=0;pct[k]=0;shakes[k]=0;
        log("서브컵 "+(k+1)+" · MIDI 변환 완료, 원음 삭제");
    }
    synchronized void shakeSub(int id){
        int k=id-1,i=index(k);long t=now();
        if(i<0||done||instrument[i]||mode[k]==7||moving(k))return;
        if(t-subMotion[k]>2500)shakes[k]=0;
        subMotion[k]=t;
        if(source==k)stop();
        if(++shakes[k]<3)return;
        shakes[k]=0;
        if(!connected()||!pc()){fail(k);return;}
        since[k]=t;mode[k]=7;request[k]=id();pct[k]=0;
        log("서브컵 "+id+" · PC에 MIDI 변환 요청");
        if(host){
            temp[i]=new Track(request[k],local[i].data,0);phase[i]=1;tempAt[i]=t;
        }else transfer(i,true);
    }
    synchronized void pour(int id){
        int k=id-1,i=index(k);
        if(i<0||done||!instrument[i]||moving(k)||mode[k]==7)return;
        if(source==k||source==2)stop();
        if(!connected()){fail(k);return;}
        since[k]=now();mode[k]=host?6:4;pct[k]=0;
        if(!host)transfer(i,false);
        log("서브컵 "+id+" · 소리 없이 이동");
    }
    void transfer(final int i,final boolean convert){
        final int k=i%2;final long e=epoch,token=convert?request[k]:local[i].tx;final Track t=local[i];
        worker.execute(()->{
            try{
                synchronized(this){if(!valid(i,e,t,convert,token))return;}
                String h=(convert?"PRE":"LOAD")+" "+e+" "+(k+1)+" "+(i+1)+" "+token+" "+t.data.length+" "+t.check;
                if(!exchange(h,t).equals("OK "+e+" "+(i+1)+" "+token))throw new IOException();
                if(!convert){
                    synchronized(this){if(valid(i,e,t,false,token)){mode[k]=6;since[k]=now();pct[k]=0;}}
                    return;
                }
                while(!closed){
                    Thread.sleep(180);
                    synchronized(this){if(!valid(i,e,t,true,token))return;}
                    Track r=fetch("FETCH "+e+" "+(i+1)+" "+token);
                    if(r==null)continue;
                    synchronized(this){if(valid(i,e,t,true,token))replace(i,r);}
                    return;
                }
            }catch(Exception ex){synchronized(this){if(valid(i,e,t,convert,token))fail(k);}}
        });
    }
    boolean valid(int i,long e,Track t,boolean convert,long token){
        return !closed&&epoch==e&&local[i]==t&&mode[i%2]==(convert?7:4)&&(!convert||request[i%2]==token);
    }
    synchronized void shake(){
        if(!host||done||filled<2||pending())return;
        if(source>=2)stop();
        long t=now();if(t-lastMotion>2500)turns=0;
        lastMotion=t;
        if(++turns==8){done=true;log("혼합 완료 · 툭 치면 재생");}
    }
    synchronized void replay(){
        if(!connected()||watch||filled==0)return;
        if(!host){if(masterID!=0)control("REPLAY "+epoch);return;}
        if(!done){
            turns=0;ByteArrayOutputStream audio=new ByteArrayOutputStream();
            for(int n=filled;n>=1;n--){Track t=store[atLayer(n)];audio.write(t.data,0,t.data.length);}
            play(audio.toByteArray(),2);log("맨 위층부터 악기 재생");return;
        }
        if(store[4]!=null){queued=false;play(store[4].data,3);return;}
        queued=true;queuedAt=now();log("툭 치기 접수 · 곡 준비 중");
    }
    void localMix(){
        int n=0;for(int i:size)n=Math.max(n,i);
        byte[] a=new byte[n];
        for(int j=0;j<n;j++){
            int sample=0;for(int i=0;i<4;i++)if(store[i]!=null)sample+=pcm(store[i].data[j%size[i]]);
            a[j]=mu(sample/filled);
        }
        queued=false;play(a,4);
    }
    Socket openSocket()throws IOException{
        Socket s=new Socket();
        try{
            outgoing=s;if(route!=null)route.bind(s);
            s.connect(new InetSocketAddress(device,7401),2600);s.setSoTimeout(6000);s.setTcpNoDelay(true);return s;
        }catch(IOException ex){s.close();throw ex;}
    }
    String exchange(String header,Track track)throws IOException{
        try(Socket s=openSocket()){
            OutputStream out=s.getOutputStream();InputStream in=s.getInputStream();
            write(out,header);String answer=read(in);
            if(track!=null&&answer.equals("GO")){out.write(track.data);out.flush();answer=read(in);}
            return answer;
        }finally{outgoing=null;}
    }
    Track fetch(String header)throws IOException{
        try(Socket s=openSocket()){
            write(s.getOutputStream(),header);InputStream in=s.getInputStream();String line=read(in);
            if(line.equals("WAIT"))return null;
            String[] f=fields(line);
            if(f.length!=3||!f[0].equals("DATA"))throw new IOException();
            int n=(int)num(f[1]);if(n<8000||n>MAX)throw new IOException();
            byte[] bytes=new byte[n];new DataInputStream(in).readFully(bytes);
            Track t=new Track(bytes);if(t.check!=num(f[2]))throw new IOException();return t;
        }finally{outgoing=null;}
    }
    void tcp(Socket socket){
        try(Socket s=socket){
            s.setSoTimeout(6000);s.setTcpNoDelay(true);
            InputStream in=new BufferedInputStream(s.getInputStream());OutputStream out=s.getOutputStream();
            String[] f=fields(read(in));if(f.length<2)return;
            long e=num(f[1]);String op=f[0];
            boolean pre=op.equals("PRE"),solo=op.equals("SOLO"),load=op.equals("LOAD"),put=op.equals("PUT");
            if(!pre&&!solo&&!load&&!put){
                String line="ERR request";Track payload=null;
                synchronized(this){
                    if(e!=epoch)line="ERR epoch";
                    else if(op.equals("RESET")){
                        long key=f.length>2?num(f[2]):id();if(key!=0)full(key);line="NEW "+epoch;
                    }else if(op.equals("REPLAY")&&store[4]!=null){replay();line="PLAY";}
                    else if(f.length==4){
                        int i=(int)num(f[2])-1;long nonce=num(f[3]);
                        if(i>=0&&i<5&&op.equals("GET")&&store[i]!=null&&store[i].tx==nonce)payload=store[i];
                        else if(i>=0&&i<4&&temp[i]!=null&&temp[i].tx==nonce){
                            if(op.equals("READ")&&phase[i]==1)payload=temp[i];
                            if(op.equals("FETCH")){
                                if(phase[i]==2)payload=temp[i];else if(phase[i]==1)line="WAIT";
                            }
                            if(op.equals("FAIL")&&phase[i]==1){
                                temp[i]=null;phase[i]=0;
                                if(virtual(i%2+1))fail(i%2);
                                line="OK";
                            }
                        }
                        if(payload!=null)line="DATA "+payload.data.length+" "+payload.check;
                    }
                }
                write(out,line);if(payload!=null){out.write(payload.data);out.flush();}return;
            }
            if(f.length!=7){write(out,"ERR request");return;}
            long owner=num(f[2]),key=num(f[4]),h=num(f[6]);int i=(int)num(f[3])-1,len=(int)num(f[5]);
            if(key==0||i<0||i>4||len<8000||(put?(i!=4||owner!=0||len>448000):
                (i==4||len>MAX||(solo?owner!=0:owner!=real||owner!=i%2+1)))){
                write(out,"ERR slot");return;
            }
            String ok="OK "+e+" "+(i+1)+" "+key;
            synchronized(this){
                if(e!=epoch||put!=done){write(out,"ERR epoch");return;}
                if(store[i]!=null){write(out,store[i].tx==key&&store[i].check==h?ok:"ERR occupied");return;}
                if(solo&&(phase[i]!=1||temp[i].tx!=key)){write(out,"ERR changed");return;}
            }
            write(out,"GO");byte[] data=new byte[len];new DataInputStream(in).readFully(data);
            Track t=new Track(key,data,0);if(t.check!=h){write(out,"ERR hash");return;}
            synchronized(this){
                if(closed||e!=epoch||store[i]!=null||put!=done){write(out,"ERR state");return;}
                if(put){
                    store[4]=t;masterID=key;log("완성곡 도착 · 툭 치면 재생");
                    if(queued)replay();
                }else if(solo){
                    if(phase[i]!=1||temp[i].tx!=key){write(out,"ERR changed");return;}
                    if(virtual(i%2+1)){
                        temp[i]=null;phase[i]=0;replace(i,t);
                    }else{
                        forget(i);temp[i]=t;phase[i]=2;tempAt[i]=now();
                    }
                }else{
                    forget(i);temp[i]=t;phase[i]=pre?1:3;tempAt[i]=now();
                    if(load&&source==2)stop();
                }
            }
            write(out,ok);
        }catch(Exception ex){if(!closed)log("전송 확인 · "+ex.getClass().getSimpleName());}
        finally{clients.remove(socket);}
    }
    synchronized void tick(){
        long t=now();
        if(host&&!done&&turns>0&&t-lastMotion>2500)turns=0;
        if(host&&queued&&(!pc()||t-queuedAt>8000))localMix();
        for(int k=0;k<2;k++){
            if(!virtual(k+1))continue;
            if(t-subMotion[k]>2500)shakes[k]=0;
            int i=index(k);long age=t-since[k];
            if(i<0)continue;
            if(mode[k]==6){
                pct[k]=25*(int)Math.min(4,age/300);
                if(pct[k]==100&&host){
                    accept(i,local[i]);release(k,false);
                }else if(age>6300)fail(k);
            }else if((mode[k]==4||mode[k]==7)&&age>18000)fail(k);
            else if((mode[k]==9||mode[k]==10)&&age>2600)mode[k]=instrument[i]?5:1;
        }
        for(int i=0;i<4;i++)if(temp[i]!=null&&t-tempAt[i]>20000)forget(i);
        if(output!=null){
            long ms=Math.max(0,t-playAt);
            if(ms*16>=output.length){stop();return;}
            if(source<2)pct[source]=(int)(ms*1600/output.length);
            if(source==2){
                long offset=ms*16;layer=0;
                for(int n=filled;n>=1;n--){
                    int i=atLayer(n);if(i<0)continue;
                    if(offset<size[i]){layer=i+1;soloPos=offset/16;progress=(int)(offset*100/size[i]);break;}
                    offset-=size[i];
                }
            }else if(source>=3)progress=(int)(ms*1600/output.length);
        }
    }
    String describe(int i){return store[i]==null?"[0,0,0,0]":store[i].json();}
    String subJSON(int k){
        long age=virtual(k+1)?0:subTime[k]==0?999999:Math.max(0,now()-subTime[k]);
        return "["+age+","+mask(k)+","+mode[k]+","+active[k]+","+pct[k]+","+tilt[k]+","+sensor[k]+"]";
    }
    synchronized String reply(String msg){
        String[] f=fields(msg);if(f.length<3||!f[0].equals("SC1"))return null;
        if(f[1].equals("FIND")&&f[2].matches("[a-f0-9]{16}"))return "SC1 MOBILE "+f[2];
        long seqNo=num(f[2]);
        if(f[1].equals("S")&&f.length==13){
            int k=(int)num(f[3])-1;
            if(k<0||k>1||virtual(k+1))return null;
            if(num(f[4])==epoch){
                if(!subOnline(k))log("실물 서브컵 "+(k+1)+" 연결");
                subTime[k]=now();remoteMask[k]=(int)num(f[5])&15;
                mode[k]=(int)num(f[6]);active[k]=(int)num(f[7]);pct[k]=(int)num(f[8]);
                tilt[k]=(int)num(f[9]);sensor[k]=(int)num(f[10]);
                int i=active[k]-1;long commit=num(f[11]);
                if(i>=0&&i<4&&i%2==k&&mode[k]==6&&pct[k]==100&&commit!=0&&phase[i]==3&&temp[i].tx==commit&&!done){
                    accept(i,temp[i]);temp[i]=null;phase[i]=0;
                }
                for(int j=k;j<4;j+=2)if(phase[j]!=0&&phase[j]!=3&&mode[k]!=7&&now()-tempAt[j]>700)forget(j);
            }
            return "SC1 A "+seqNo+" "+boot+" "+epoch+" "+(done?1:0)+" "+used()+" "+
                String.join(" ",colors)+" "+tx[k]+" "+check[k]+" "+tx[k+2]+" "+check[k+2]+" "+wipe+" "+(pc()?1:0);
        }
        if(!f[1].equals("P")||f.length!=8)return null;
        if(num(f[3])==epoch){if(!pc())log("전시 PC 연결");lastPC=now();}
        String song=store[4]==null?"[0,0,0]":"["+masterID+","+store[4].data.length+","+store[4].check+"]";
        String pre="[0,0,0,0]";
        for(int i=0;i<4;i++)if(phase[i]==1){Track x=temp[i];pre="["+(i+1)+","+x.tx+","+x.data.length+","+x.check+"]";break;}
        return "{\"v\":3,\"seq\":"+seqNo+",\"boot\":"+boot+",\"epoch\":"+epoch+",\"done\":"+(done?1:0)+
                ",\"shake\":"+turns+",\"imu\":1,\"tilt\":"+mainAngle+",\"slots\":["+describe(0)+","+describe(1)+","+describe(2)+","+describe(3)+
                "],\"subs\":["+subJSON(0)+","+subJSON(1)+"],\"song\":"+song+",\"play\":"+playNumber+
                ",\"pos\":"+(source==3?now()-playAt:-99999)+",\"raw\":"+(source==4?1:0)+",\"waiting\":"+(pending()?1:0)+
                ",\"wipe\":"+wipe+",\"mix\":"+mixedColor()+",\"pre\":"+pre+",\"drain\":0,\"queued\":"+(queued?1:0)+
                ",\"layer\":"+layer+",\"listen\":"+listenID+",\"progress\":"+progress+",\"soloPos\":"+soloPos+"}";
    }
    synchronized void snapshot(String msg)throws Exception{
        if(!msg.startsWith("{"))return;
        JSONObject q=new JSONObject(msg);long rq=q.getLong("seq"),e=q.getLong("epoch"),b=q.getLong("boot");
        if(q.getInt("v")!=3||rq<=seen||rq>seq||seq-rq>35||e==0)return;
        seen=rq;long key=q.getLong("wipe");
        if(!connected())log("실물 메인컵 연결");
        if(key!=0&&wipe!=key){clear(true);if(persistence!=null)persistence.save(key);}
        else if(epoch!=0&&(epoch!=e||b!=boot))clear(false);
        wipe=key;epoch=e;boot=b;lastMain=now();clientsCount=q.optInt("clients",-1);
        pcKnown=true;long age=q.getLong("pcAge");
        if(!pc()&&age<3500)log("전시 PC 연결");
        lastPC=age>=3500?0:now()-age;
        filled=0;
        for(int i=0;i<4;i++){
            JSONArray t=q.getJSONArray("slots").getJSONArray(i);
            tx[i]=t.getLong(0);size[i]=t.getInt(1);check[i]=t.getLong(2);orders[i]=t.getInt(3);
            if(tx[i]!=0)filled++;
            if(local[i]!=null&&instrument[i]&&tx[i]==local[i].tx&&check[i]==local[i].check&&size[i]==local[i].data.length){
                release(i%2,true);log("악기 "+(i+1)+" · 실물 메인컵 수신 확인");
            }
        }
        if(watch)for(int k=0;k<2;k++){
            JSONArray a=q.getJSONArray("subs").getJSONArray(k);
            subTime[k]=a.getLong(0)>=3500?0:now()-a.getLong(0);
            remoteMask[k]=a.getInt(1);mode[k]=a.getInt(2);active[k]=a.getInt(3);pct[k]=a.getInt(4);tilt[k]=a.getInt(5);sensor[k]=a.getInt(6);
        }
        mainAngle=q.getInt("tilt");mainImu=q.getInt("imu");turns=q.getInt("shake");done=q.getInt("done")==1;
        masterID=q.getJSONArray("song").getLong(0);playNumber=q.getInt("play");
        layer=q.getInt("layer");progress=q.getInt("progress");queued=q.getInt("queued")==1;
        remoteSong=q.getInt("pos")!=-99999||q.getInt("raw")==1;
    }
    boolean remoteSong;
    synchronized void announce(InetAddress address)throws IOException{
        if(!watch)for(int k=0;k<2;k++){
            int i=index(k);long commit=mode[k]==6&&pct[k]==100&&i>=0?local[i].tx:0;
            String msg="SC1 S "+(++seq)+" "+(k+1)+" "+epoch+" "+mask(k)+" "+mode[k]+" "+active[k]+" "+pct[k]+" "+tilt[k]+" 1 "+commit+" "+request[k];
            sendUDP(udp,address,7400,msg);
        }
        // M은 휴대폰 관찰 요청입니다. 이전 v3 보드에는 회차 0으로만 상태를 조회합니다.
        String op=!connected()&&seq%4==0?"P":"M";
        sendUDP(udp,address,7400,"SC1 "+op+" "+(++seq)+" 0 0 0 0 0");
    }
    boolean allowed(InetAddress ip){return ip.isSiteLocalAddress()||ip.isLoopbackAddress();}
    private void udpLoop()throws IOException{
        InetAddress address=InetAddress.getByName(device);
        try(DatagramSocket socket=new DatagramSocket(host?7400:0)){
            udp=socket;
            if(!host&&route!=null)route.bind(socket);
            socket.setSoTimeout(60);
            long deadline=0;
            byte[] b=new byte[1600];
            while(!closed){
                tick();
                if(!host&&now()>=deadline){announce(address);deadline=now()+115;}
                DatagramPacket packet=new DatagramPacket(b,b.length);
                try{socket.receive(packet);}catch(SocketTimeoutException ex){continue;}
                InetAddress ip=packet.getAddress();
                if(!allowed(ip)||(!host&&(!address.equals(ip)||packet.getPort()!=7400)))continue;
                String data=new String(b,0,packet.getLength(),StandardCharsets.US_ASCII);
                try{
                    if(host){
                        String msg=reply(data);
                        if(msg!=null)sendUDP(socket,ip,packet.getPort(),msg);
                    }else snapshot(data);
                }catch(Exception ignored){/* 잘못된 패킷 하나가 연결을 끊지 않도록 합니다. */}
            }
        }
    }
    void start(){
        if(host)new Thread(()->{
            while(!closed){
                try(ServerSocket s=new ServerSocket()){
                    server=s;s.setReuseAddress(true);s.bind(new InetSocketAddress(7401),5);
                    while(!closed){
                        Socket x=s.accept();
                        if(closed||!allowed(x.getInetAddress())||clients.size()>=5){x.close();continue;}
                        synchronized(this){localIP=x.getLocalAddress().getHostAddress();}
                        clients.add(x);readers.execute(()->tcp(x));
                    }
                }catch(Exception ex){if(!closed){log("TCP 7401 연결 대기");pause();}}
            }
        },"cup-tcp").start();
        new Thread(()->{
            while(!closed){
                try{error="";udpLoop();}
                catch(IOException ex){if(!closed){error=host?"UDP 7400 연결 대기":"SoundCup-Stage Wi-Fi 확인";pause();}}
            }
        },"cup-udp").start();
        log(host?"휴대폰이 메인컵을 맡습니다":watch?"관찰 모드 · 상태만 조회":"가상 서브컵 1 · 2 준비");
    }
    private void pause(){try{Thread.sleep(1150);}catch(InterruptedException ignored){}}
    public void close(){
        closed=true;
        if(udp!=null)udp.close();
        try{if(server!=null)server.close();}catch(IOException ignored){}
        try{if(outgoing!=null)outgoing.close();}catch(IOException ignored){}
        synchronized(clients){for(Socket s:clients)try{s.close();}catch(IOException ignored){}}
        worker.shutdownNow();readers.shutdownNow();
    }
}
