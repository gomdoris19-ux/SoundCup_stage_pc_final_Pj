package kr.soundcup.test;
import static org.junit.Assert.*;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.LooperMode;
@RunWith(RobolectricTestRunner.class)
@Config(sdk=34,manifest=Config.NONE)
@LooperMode(LooperMode.Mode.PAUSED)
public class AndroidSmoke {
 @Test public void session(){
  try(ActivityController<MainActivity> ctl=Robolectric.buildActivity(MainActivity.class).setup()){
   MainActivity a=ctl.get();
   assertNull(a.cups);
   a.open(3);
   a.example[0].performClick();a.example[1].performClick();
   Cups c=a.cups;
   assertEquals(1,c.mask(0));assertFalse(a.send[0].isEnabled());
   c.pour(1);assertEquals(0,c.filled);
   synchronized(c){
    c.lastPC=Signal.now();
    for(int i=0;i<2;i++){
      a.turn[i].performClick();a.turn[i].performClick();a.turn[i].performClick();
      assertEquals(7,c.mode[i]);
      byte[] raw=c.local[i].data;
      c.temp[i]=null;c.phase[i]=0;
      c.replace(i,new Signal.Track(Signal.example(1-i)));a.refresh();
      assertEquals(0,raw[0]);assertTrue(a.send[i].isEnabled());
      a.send[i].performClick();assertEquals(6,c.mode[i]);
      c.since[i]=Signal.now()-650;c.tick();a.refresh();
      assertEquals(50,c.pct[i]);assertEquals(i,c.filled);assertNull(c.output);
      c.since[i]=Signal.now()-1250;c.tick();a.refresh();assertEquals(i+1,c.filled);
    }
    for(int i=0;i<8;i++)a.shake.performClick();
    a.refresh();assertTrue(c.done);assertNull(c.output);
    for(int rgb:a.mainLights.rows)assertEquals(0xffe000,rgb);
    c.emptyMain();a.refresh();assertEquals(0,c.filled);
    a.example[0].performClick();a.erase[0].performClick();assertEquals(0,c.mask(0));
   }
   a.home();a.open(2);assertNull(a.cups.local[1]);a.home();
   a.open(1);a.example[1].performClick();assertEquals(2,a.cups.mask(1));a.home();
   a.open(0);a.example[0].performClick();assertFalse(a.send[0].isEnabled());a.home();
   a.open(4);assertTrue(a.cups.watch);assertFalse(a.cups.virtual(1));a.home();
  }
 }
}
