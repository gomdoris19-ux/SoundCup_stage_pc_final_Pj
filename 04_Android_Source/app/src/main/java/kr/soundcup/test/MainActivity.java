package kr.soundcup.test;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.graphics.drawable.*;
import android.hardware.SensorManager;
import android.net.*;
import android.os.*;
import android.view.*;
import android.widget.*;
import android.provider.Settings;
import java.net.*;
import java.util.*;
import java.io.IOException;
import static kr.soundcup.test.Signal.*;

public final class MainActivity extends Activity {
    final int ink=0xff132e34,dim=0xff496168,teal=0xff006c61,mint=0xffd8f1e8,paper=0xffeff4f2,white=Color.WHITE,
            amber=0xff954018,peach=0xffffe5cf,blue=0xff2754ae,sky=0xffe1eaff;
    final Handler handler=new Handler(Looper.getMainLooper());
    final Sound sound=new Sound();
    Motion motion;
    Cups cups;
    LinearLayout root;
    TextView status,pcStatus,summary,info,meters,events,details;
    TextView[] labels=new TextView[2];
    Button[] rec=new Button[2],example=new Button[2],listen=new Button[2],send=new Button[2],tilt=new Button[2];
    Button shake,motionShake,replay,reset;
    long played=-1,recordVersion=0,prevRevision;
    int recording=0,permissionCup=0;
    String ips="";
    String[] titles={"실물 메인컵","실물 서브컵 1","실물 서브컵 2","가상 세 컵","상태 관찰"};
    final String[] actions={"비어 있음","원음 보관","녹음 중","원음 듣는 중","전송 준비","악기 보관 · 툭 치면 재생","무음 이동","MIDI 변환 중","악기 듣는 중","변환 대기 · 원음 유지","이동 대기 · 악기 유지"};
    int dp(int i){return Math.round(i*getResources().getDisplayMetrics().density);}
    GradientDrawable bg(int color,int radius){
        GradientDrawable g=new GradientDrawable();g.setColor(color);g.setCornerRadius(dp(radius));return g;
    }
    LinearLayout layout(LinearLayout parent,boolean across,int space){
        LinearLayout box=new LinearLayout(this);
        box.setOrientation(across?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);box.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.topMargin=dp(space);
        parent.addView(box,lp);return box;
    }
    LinearLayout card(){
        LinearLayout v=layout(root,false,12);v.setBackground(bg(white,19));v.setPadding(dp(16),dp(14),dp(16),dp(14));return v;
    }
    TextView text(LinearLayout parent,String s,int size,int color,boolean bold){
        TextView v=new TextView(this);v.setText(s);v.setTextColor(color);v.setTextSize(size);
        if(bold)v.setTypeface(Typeface.DEFAULT_BOLD);
        v.setPadding(0,dp(2),0,dp(2));v.setLineSpacing(dp(2),1);
        if(parent.getOrientation()==LinearLayout.HORIZONTAL){
            LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(0,-2,1);lp.setMarginEnd(dp(3));parent.addView(v,lp);
        }else parent.addView(v,new LinearLayout.LayoutParams(-1,-2));
        return v;
    }
    Button button(LinearLayout parent,String label,int color,int fg,Runnable f){
        Button b=new Button(this);
        b.setAllCaps(false);b.setText(label);b.setTextSize(14);b.setTypeface(Typeface.DEFAULT_BOLD);b.setTextColor(fg);
        b.setBackground(new RippleDrawable(android.content.res.ColorStateList.valueOf(0x2234525c),bg(color,12),null));
        b.setPadding(dp(4),dp(7),dp(4),dp(7));b.setMinHeight(dp(46));b.setMinimumHeight(dp(46));b.setMinWidth(0);
        b.setStateListAnimator(null);b.setOnClickListener(v->f.run());
        boolean across=parent.getOrientation()==LinearLayout.HORIZONTAL;
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(across?0:-1,-2,across?1:0);
        if(across&&parent.getChildCount()>0)lp.setMarginStart(dp(6));
        if(!across)lp.topMargin=dp(9);parent.addView(b,lp);return b;
    }
    void enable(Button b,boolean yes){b.setEnabled(yes);b.setAlpha(yes?1f:0.42f);}
    void say(String s){Toast.makeText(this,s,Toast.LENGTH_SHORT).show();}
    void page(){
        ScrollView view=new ScrollView(this);view.setBackgroundColor(paper);view.setFillViewport(true);
        root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(16),dp(20),dp(16),dp(30));view.addView(root,new ScrollView.LayoutParams(-1,-2));
        setContentView(view);
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        getWindow().setStatusBarColor(paper);getWindow().setNavigationBarColor(paper);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        motion=new Motion((SensorManager)getSystemService(SENSOR_SERVICE),
            this::tilted,this::turned);
        home();handler.post(ticker);
    }
    void home(){
        closeSession();page();
        text(root,"SOUND CUP     /     STAGE  3.1",13,teal,true);
        text(root,"어떤 컵을 연결할까요?",24,ink,true);
        text(root,"실물 컵에 맞는 구성을 고르세요. MIDI 변환에는 PC 프로그램이 필요합니다.",14,dim,false);
        LinearLayout v=card();
        text(v,"실물 컵 세 대",19,ink,true);
        text(v,"휴대폰도 메인컵 Wi-Fi에 연결하세요. 녹음과 재생을 건드리지 않고 상태만 확인합니다.",14,dim,false);
        button(v,"세 컵 상태 보기",teal,white,()->open(4));
        v=card();text(v,"실물 메인컵 한 대",19,ink,true);
        text(v,"PC와 휴대폰을 SoundCup-Stage에 연결하고 PC에서 start.bat을 실행하세요. 실물 서브컵은 꺼 두세요.",14,dim,false);
        button(v,"가상 서브컵 두 개 열기",mint,teal,()->open(0));
        v=card();text(v,"휴대폰을 메인컵으로",19,ink,true);
        text(v,"2.4GHz 핫스팟을 켜고 PC에서 phone_main.bat을 실행하세요. 실물 서브컵이 있으면 번호를 고르세요.",14,dim,false);
        LinearLayout row=layout(v,true,8);
        button(row,"실물 서브 1",blue,white,()->open(1));button(row,"실물 서브 2",blue,white,()->open(2));
        button(v,"실물 없이 세 컵 열기",sky,blue,()->open(3));
        text(root,"Wi-Fi  SoundCup-Stage    ·    기본 암호  SoundCup!2026",13,dim,true);
        button(root,"네트워크 설정 열기",white,dim,()->settings(Settings.ACTION_WIRELESS_SETTINGS));
    }
    void settings(String action){try{startActivity(new Intent(action));}catch(Exception e){startActivity(new Intent(Settings.ACTION_SETTINGS));}}
    Network wifi(){
        ConnectivityManager cm=(ConnectivityManager)getSystemService(CONNECTIVITY_SERVICE);
        for(Network n:cm.getAllNetworks()){
            NetworkCapabilities cap=cm.getNetworkCapabilities(n);LinkProperties lp=cm.getLinkProperties(n);
            if(cap!=null&&lp!=null&&cap.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)){
                for(LinkAddress ip:lp.getLinkAddresses())if(ip.getAddress().getHostAddress().startsWith("192.168.4."))return n;
            }
        }
        return null;
    }
    Network pinned;
    Cups.Route route=new Cups.Route(){
        Network selected()throws IOException{Network n=wifi();if(n==null)throw new IOException("Wi-Fi");pinned=n;return n;}
        public void bind(Socket s)throws IOException{selected().bindSocket(s);}
        public void bind(DatagramSocket s)throws IOException{selected().bindSocket(s);}
    };
    String addresses(){
        ArrayList<String> list=new ArrayList<>();
        try{
            for(NetworkInterface ni:Collections.list(NetworkInterface.getNetworkInterfaces())){
                for(InetAddress a:Collections.list(ni.getInetAddresses())){
                    if(a instanceof Inet4Address&&a.isSiteLocalAddress()){
                        String ip=a.getHostAddress();
                        if(ip.startsWith("192.168."))list.add(0,ip);else list.add(ip);
                    }
                }
            }
        }catch(Exception ignored){}
        return list.isEmpty()?"자동 검색 중":String.join("  ·  ",list);
    }
    final class Lamps extends View{
        final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
        final int[] rows=new int[4];
        Lamps(LinearLayout box){
            super(MainActivity.this);setBackground(bg(0xff132e34,12));
            LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,dp(74));p.topMargin=dp(8);box.addView(this,p);
        }
        void update(int[] values){
            if(!Arrays.equals(rows,values)){System.arraycopy(values,0,rows,0,4);invalidate();}
        }
        @Override protected void onDraw(Canvas canvas){
            super.onDraw(canvas);
            float dx=getWidth()/14f,dy=getHeight()/5f;
            for(int j=0;j<4;j++){
                paint.setColor(rows[j]==0?0xff355057:0xff000000|rows[j]);
                for(int i=0;i<13;i++)canvas.drawCircle(dx*(i+1),dy*(4-j),Math.min(dx,dy)*.31f,paint);
            }
        }
    }
    Lamps mainLights;
    final Lamps[] subLights=new Lamps[2];
    final Button[] turn=new Button[2],erase=new Button[2],hold=new Button[2];
    final TextView[] remoteInfo=new TextView[2];
    int holding=0;long heldAt=0;
    void open(int role){
        closeSession();page();
        Cups c=new Cups(role,"192.168.4.1",role==0||role==4?route:null);
        SharedPreferences prefs=getSharedPreferences("cup",MODE_PRIVATE);
        String key=c.host?"hostWipe":"peerWipe";
        if(!c.watch){c.wipe=prefs.getLong(key,0);c.persistence=n->prefs.edit().putLong(key,n).apply();}
        cups=c;played=prevRevision=0;ips=addresses();lastNet=now();
        LinearLayout top=layout(root,true,0);
        text(top,"SOUND CUP   /   "+titles[role],13,teal,true);
        TextView back=text(top,"역할 바꾸기  ›",14,dim,true);back.setGravity(Gravity.END);back.setOnClickListener(v->leave());
        LinearLayout box=card();
        text(box,c.host?"휴대폰 메인컵":c.watch?"세 컵 상태판":"휴대폰 서브컵 1 · 2",22,ink,true);
        status=text(box,"",15,teal,true);pcStatus=text(box,"",15,teal,true);info=text(box,"",13,dim,false);
        summary=text(root,"",17,ink,true);summary.setPadding(dp(2),dp(14),0,0);
        if(!c.watch)text(root,"버튼 없이 기울이면 해당 컵을 비워요. 휴대폰 동작은 ‘센서 켜기’를 누른 컵만 인식해요.",13,amber,true);
        if(c.watch)mainPanel(c);
        for(int k=0;k<2;k++){
            if(c.virtual(k+1))subPanel(k);
            else {
                LinearLayout p=card();text(p,"실물 서브컵 "+(k+1),17,ink,true);
                remoteInfo[k]=text(p,"연결 대기",14,dim,false);subLights[k]=new Lamps(p);
            }
        }
        if(!c.watch)mainPanel(c);
        if(!c.watch)reset=button(root,"모든 컵 초기화",peach,amber,()->confirmReset(c));
        box=card();text(box,"통신 기록",16,ink,true);events=text(box,"",13,dim,false);
        button(root,"네트워크 설정",white,dim,()->settings(c.host?Settings.ACTION_WIRELESS_SETTINGS:Settings.ACTION_WIFI_SETTINGS));
        button(root,"역할 선택으로 돌아가기",white,dim,this::leave);
        c.start();refresh();
    }
    void mainPanel(Cups c){
        LinearLayout box=card();text(box,c.host?"가상 메인컵":"실물 메인컵",18,ink,true);
        mainLights=new Lamps(box);mainLights.setContentDescription("메인컵 LED");
        meters=text(box,"",15,ink,true);meters.setPadding(0,dp(11),0,dp(4));details=text(box,"",13,dim,false);
        if(c.watch)return;
        if(c.host){
            LinearLayout row=layout(box,true,7);
            shake=button(row,"흔들기 +1",teal,white,()->{c.shake();refresh();});
            motionShake=button(row,"센서 켜기",mint,teal,()->armMotion(3));
            mainLights.setOnClickListener(v->{c.replay();refresh();});
            row=layout(box,true,7);
            replay=button(row,"툭 치기",ink,white,()->{c.replay();refresh();});
            button(row,"메인컵 비우기",peach,amber,()->{disarm();c.emptyMain();refresh();});
            text(box,"PC와 소리가 겹치면 전시 화면의 PC 소리를 끄세요.",12,dim,false);
        }else replay=button(box,"완성곡 듣기",ink,white,c::replay);
    }
    void subPanel(int k){
        int id=k+1;
        LinearLayout v=card();
        text(v,"가상 서브컵 "+id+"    ·    악기 "+id+" / "+(id+2),17,ink,true);
        labels[k]=text(v,"",14,dim,false);
        subLights[k]=new Lamps(v);subLights[k].setContentDescription("서브컵 "+id+" 소리 듣기");
        subLights[k].setOnClickListener(view->{if(recording==0){cups.tapSub(id);refresh();}});
        LinearLayout row=layout(v,true,6);
        rec[k]=button(row,"녹음",peach,amber,()->mic(id));
        example[k]=button(row,"예시 넣기",sky,blue,()->{
            Cups c=cups;if(c==null)return;
            synchronized(c){int i=c.free(id);if(i>=0)c.record(id,example(i));}refresh();
        });
        listen[k]=button(row,"툭 치기",ink,white,()->{cups.tapSub(id);refresh();});
        row=layout(v,true,6);
        turn[k]=button(row,"흔들기 +1",teal,white,()->{cups.shakeSub(id);refresh();});
        tilt[k]=button(row,"센서 켜기",mint,teal,()->armMotion(id));
        erase[k]=button(row,"비우기",peach,amber,()->{disarm();cups.emptySub(id);refresh();});
        hold[k]=button(v,"여기를 꾹 누른 채 기울이기",teal,white,()->say("버튼을 계속 누르면서 기울이세요."));
        hold[k].setOnTouchListener((view,event)->{
            if(!view.isEnabled())return false;
            int a=event.getActionMasked();
            if(a==MotionEvent.ACTION_DOWN){
                disarm();if(!motion.arm(id)){say("센서 대신 아래의 옮기기 버튼을 사용하세요.");return true;}
                holding=id;heldAt=now();view.setPressed(true);view.getParent().requestDisallowInterceptTouchEvent(true);
            }else if(a==MotionEvent.ACTION_UP||a==MotionEvent.ACTION_CANCEL){
                if(holding==id)disarm();view.setPressed(false);view.getParent().requestDisallowInterceptTouchEvent(false);
            }
            return true;
        });
        send[k]=button(v,"화면으로 옮기기  ·  기울임 대신",paper,ink,()->{disarm();cups.pour(id);refresh();});
    }
    void disarm(){
        if(holding!=0 && hold[holding-1]!=null){
            View b=hold[holding-1];b.setPressed(false);
            if(b.getParent()!=null)b.getParent().requestDisallowInterceptTouchEvent(false);
        }
        if(cups!=null&&motion.target>0)synchronized(cups){
            if(motion.target==3)cups.mainAngle=0;else cups.tilt[motion.target-1]=0;
        }
        holding=0;motion.off();
    }
    void tilted(){
        int id=motion.target;boolean pressed=holding==id;long elapsed=now()-heldAt;
        disarm();if(cups==null||id==0)return;
        if(id==3)cups.emptyMain();
        else if(!pressed)cups.emptySub(id);
        else if(elapsed>=350)cups.pour(id);
        refresh();
    }
    void turned(){
        if(cups==null||holding!=0)return;
        int id=motion.target;
        if(id==3){cups.shake();if(cups.done)disarm();}
        else if(id>0){cups.shakeSub(id);if(cups.mode[id-1]==7||cups.mode[id-1]==9)disarm();}
        refresh();
    }
    void speakerDone(byte[] data,String message){runOnUiThread(()->say(message));}
    void armMotion(int n){
        if(motion.target==n){disarm();return;}
        disarm();
        if(!motion.arm(n)){say("가속도 센서가 없습니다. 화면 버튼을 이용하세요.");return;}
        say("현재 자세를 기준으로 흔들면 섞고, 60° 이상 기울이면 비웁니다.");
    }
    void mic(int id){
        if(recording!=0){sound.recording=false;return;}
        if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){
            permissionCup=id;requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},91);return;
        }
        final Cups c=cups;
        if(c==null||!c.arm(id))return;
        disarm();recording=id;final long v=c.revision,token=++recordVersion;
        sound.record((data,message)->runOnUiThread(()->{
            if(token!=recordVersion||cups!=c)return;
            recording=0;c.cancel(id);
            if(message!=null)say(message);else if(c.revision==v)c.record(id,data);
            refresh();
        }));
    }
    @Override public void onRequestPermissionsResult(int r,String[] p,int[] g){
        super.onRequestPermissionsResult(r,p,g);
        if(r!=91||cups==null||permissionCup==0)return;
        if(g.length>0&&g[0]==PackageManager.PERMISSION_GRANTED)mic(permissionCup);
        else say("마이크 대신 샘플 넣기를 사용할 수 있습니다.");
        permissionCup=0;
    }
    void set(TextView v,String t){if(!v.getText().toString().equals(t))v.setText(t);}
    void link(TextView v,String label,boolean ok){
        v.setTextColor(ok?teal:amber);set(v,(ok?"●  ":"○  ")+label);
    }
    long lastNet;
    final Runnable ticker=new Runnable(){public void run(){if(cups!=null)refresh();handler.postDelayed(this,145);}};
    void stopMic(){sound.recording=false;recording=0;recordVersion++;permissionCup=0;}
    void refresh(){
        Cups c=cups;if(c==null)return;
        if(now()-lastNet>3000){
            lastNet=now();ips=addresses();
            if(!c.host&&!c.connected()&&c.udp!=null){
                Network current=wifi();
                if(current!=null&&!current.equals(pinned))c.udp.close();
            }
        }
        synchronized(c){
            if(prevRevision!=c.revision){
                stopMic();disarm();sound.silence();prevRevision=c.revision;
            }
            if(motion.target==3&&c.host)c.mainAngle=motion.angle;
            if(motion.target>0&&motion.target<=2)c.tilt[motion.target-1]=motion.angle;
            if(played!=c.serial){
                played=c.serial;
                if(c.output!=null)sound.play(c.output,c.playAt,this::speakerDone);else sound.silence();
            }
            boolean connected=c.connected();
            if(!c.error.isEmpty())link(status,c.error,false);
            else if(!c.host)link(status,connected?"실물 메인컵 연결됨":"메인컵의 Wi-Fi 연결 대기",connected);
            else if(c.real==3)link(status,"가상 컵 3개 작동 중",true);
            else link(status,"실물 서브컵 "+c.real+(c.subOnline(c.real-1)?" 연결됨":" 연결 대기"),c.subOnline(c.real-1));
            boolean ok=connected&&c.pc();
            link(pcStatus,ok?"PC 프로그램 연결됨":"PC 프로그램 연결 대기",ok);
            set(info,c.host?"PC에서 phone_main 실행  ·  휴대폰 IP\n"+(c.localIP.length()==0?ips:c.localIP):
                    "SoundCup-Stage  ·  192.168.4.1"+(connected&&c.clientsCount>=0?"  ·  Wi-Fi "+c.clientsCount+"대":""));
            String title=!connected?"메인컵 연결을 확인하세요":c.queued?"요청한 곡을 준비 중이에요":
                c.done?(c.masterID==0?"색 섞기 완료 · 완성곡 준비 중":"완성곡 준비 완료 · 툭 치면 재생"):
                c.pending()?"변환 또는 이동 중이에요":c.filled>=2?"메인컵을 흔들어 섞을 수 있어요":
                c.filled==1?"악기를 한 층 더 담아 주세요":"서브컵에 녹음하고 흔들어 보세요";
            set(summary,title);
            for(int k=0;k<2;k++){
                int id=k+1,m=c.mode[k],i=c.active[k]-1;
                boolean my=c.virtual(id),live=my||(connected&&c.subOnline(k));
                boolean mine=recording==id,prepared=c.mask(k)!=0;
                boolean inst=m==4||m==5||m==6||m==8||m==10;
                if(mine)c.pct[k]=100*sound.samples/MAX;
                int[] a=new int[4];
                if(live&&i>=0&&i<4&&(prepared||m==2)){
                    int lit=m==6?4-Math.min(4,c.pct[k]/25):m==2?1+Math.min(3,c.pct[k]/25):4;
                    for(int j=0;j<lit;j++)a[j]=m==2?0xff3220:c.color(i,inst);
                }
                subLights[k].update(a);
                String line=m>=0&&m<actions.length?actions[m]:"상태 확인";
                if(m==6||m==2||m==3||m==8)line+="  "+c.pct[k]+"%";
                if(!my){
                    link(remoteInfo[k],live?line+"  ·  "+c.tilt[k]+"°"+(c.sensor[k]==0?"  ·  센서 확인":""):"통신 대기",live);
                    continue;
                }
                boolean moving=c.moving(k),can=connected&&prepared&&inst&&!moving&&recording==0&&!c.done;
                int next=c.free(id);
                set(labels[k],mine?String.format(Locale.US,"녹음 중  %.1f / 20초",sound.samples/16000.0):
                    prepared?line+(m==1?"  ·  흔들기 "+c.shakes[k]+" / 3":""):
                    c.done?"메인컵을 비운 뒤 녹음하세요":next<0?"두 악기가 메인컵에 있어요":"다음 녹음  ·  악기 "+(next+1));
                enable(example[k],next>=0&&recording==0);enable(rec[k],mine||next>=0&&recording==0);
                set(rec[k],mine?"정지":"녹음");
                enable(listen[k],prepared&&recording==0&&!moving&&m!=7);
                enable(turn[k],prepared&&!inst&&m!=7&&recording==0&&!c.done);
                enable(send[k],can);enable(hold[k],can);
                enable(erase[k],prepared&&!moving&&recording==0);
                enable(tilt[k],prepared&&!moving&&m!=7&&recording==0);
                if(motion.target==id&&(!tilt[k].isEnabled()||holding==id&&!can))disarm();
                set(tilt[k],motion.target==id&&holding==0?motion.angle+"° · 끄기":"센서 켜기");
                set(hold[k],holding==id?"누른 채 기울이세요  "+motion.angle+"° / 60°":"여기를 꾹 누른 채 기울이기");
                hold[k].setVisibility(inst?View.VISIBLE:View.GONE);
                send[k].setVisibility(inst?View.VISIBLE:View.GONE);
            }
            int[] lamps=new int[4];
            StringBuilder names=new StringBuilder();
            for(int n=c.filled;n>0;n--){
                int i=c.atLayer(n);if(i<0)continue;
                int a=c.color(i,true),b=c.mixedColor(),v=0;
                for(int j=0;j<24;j+=8)v|=((((a>>j)&255)*(8-c.turns)+((b>>j)&255)*c.turns+4)/8)<<j;
                lamps[n-1]=v;
                if(names.length()>0)names.append("  ›  ");
                names.append("악기 ").append(i+1);
            }
            if(c.done)Arrays.fill(lamps,c.mixedColor());
            mainLights.update(lamps);
            set(meters,c.filled+" / 4층    ·    흔들기 "+c.turns+" / 8    ·    "+c.mainAngle+"°");
            set(details,!connected?"마지막으로 받은 상태입니다.":c.mainImu==0?"메인컵 센서 확인":
                c.layer>0?"악기 "+c.layer+" 재생 중  "+c.progress+"%":
                c.source>=3||c.remoteSong?"합주 재생 중  "+c.progress+"%":
                c.done?"혼합색 "+String.format(Locale.US,"#%06X",c.mixedColor())+"  ·  완성곡 재생 "+c.playNumber+"회":
                c.filled>0?"위층부터  "+names:"담긴 악기가 없어요.");
            if(c.host){
                boolean can=c.filled>=2&&!c.pending()&&!c.done&&recording==0;
                if(motion.target==3&&(c.filled==0||recording!=0))disarm();
                enable(shake,can);enable(motionShake,c.filled>0&&recording==0);
                set(motionShake,motion.target==3?motion.angle+"° · 끄기":"센서 켜기");
            }
            if(!c.watch){
                enable(reset,connected&&recording==0);
                enable(replay,connected&&recording==0&&(c.host?c.filled>0:c.masterID!=0));
            }
            set(events,String.join("\n",c.log));
        }
    }
    void confirmReset(Cups c){
        new AlertDialog.Builder(this).setTitle("모든 컵을 비울까요?").setMessage("현재 녹음과 완성곡을 지우고 PC도 처음 화면으로 돌아갑니다.")
            .setNegativeButton("취소",null).setPositiveButton("초기화",(d,w)->{if(c==cups)c.reset();}).show();
    }
    void closeSession(){
        stopMic();sound.silence();disarm();
        if(cups!=null)cups.close();cups=null;
    }
    void leave(){
        if(cups!=null&&cups.watch){home();return;}
        new AlertDialog.Builder(this).setTitle("역할을 바꿀까요?").setMessage("휴대폰 안의 녹음은 사라집니다. 실물 메인컵에 남은 음악은 회차 초기화로 비울 수 있습니다.")
            .setNegativeButton("취소",null).setPositiveButton("처음으로",(d,w)->home()).show();
    }
    @Override public void onBackPressed(){if(cups!=null)leave();else super.onBackPressed();}
    @Override protected void onPause(){disarm();sound.recording=false;super.onPause();}
    @Override protected void onDestroy(){handler.removeCallbacks(ticker);closeSession();super.onDestroy();}
}
