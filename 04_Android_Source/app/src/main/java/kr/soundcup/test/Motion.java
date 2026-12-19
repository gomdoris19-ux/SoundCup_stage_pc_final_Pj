package kr.soundcup.test;

import android.hardware.*;
import static kr.soundcup.test.Signal.*;

// 기울이기를 켠 순간의 휴대폰 자세를 0도로 간주합니다. 한 차례 전송 후 자동 해제합니다.
final class Motion implements SensorEventListener {
    final SensorManager mgr;
    final Sensor acc;
    final Runnable pour,shake;
    int target,angle;
    long above,lastTurn;
    boolean first=true;
    float[] gravity=new float[3],base=new float[3],prev=new float[3];
    Motion(SensorManager m,Runnable p,Runnable s){mgr=m;acc=m.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);pour=p;shake=s;}
    boolean arm(int id){
        off();
        if(acc==null||!mgr.registerListener(this,acc,SensorManager.SENSOR_DELAY_GAME))return false;
        target=id;first=true;above=lastTurn=angle=0;return true;
    }
    void off(){mgr.unregisterListener(this);target=0;angle=0;}
    public void onAccuracyChanged(Sensor sensor,int accuracy){}
    public void onSensorChanged(SensorEvent event){
        if(target==0)return;
        float[] a=event.values;
        if(first){for(int i=0;i<3;i++){gravity[i]=base[i]=a[i];prev[i]=0;}first=false;return;}
        long t=now();double dot=0,mag=0,zero=0,energy=0,opp=0;
        for(int i=0;i<3;i++){
            gravity[i]+=0.14f*(a[i]-gravity[i]);
            dot+=base[i]*gravity[i];mag+=gravity[i]*gravity[i];zero+=base[i]*base[i];
            float d=a[i]-gravity[i];energy+=d*d;opp+=d*prev[i];
        }
        angle=(int)Math.toDegrees(Math.acos(Math.max(-1,Math.min(1,dot/Math.sqrt(Math.max(1,mag*zero))))));
        if(angle<45&&energy>6.25&&t-lastTurn>=115&&(lastTurn==0||t-lastTurn>750||opp/Math.sqrt(energy)<-0.35)){
            boolean reversed=lastTurn!=0&&t-lastTurn<=750;
            lastTurn=t;
            for(int i=0;i<3;i++)prev[i]=(float)((a[i]-gravity[i])/Math.sqrt(energy));
            if(reversed)shake.run();
        }
        if(target==0||angle<60||mag<45||mag>165)above=0;
        else if(above==0)above=t;
        else if(t-above>=350)pour.run();
    }
}
