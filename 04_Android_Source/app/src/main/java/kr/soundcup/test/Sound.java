package kr.soundcup.test;

import android.media.*;
import android.annotation.SuppressLint;
import java.io.*;
import java.util.concurrent.atomic.AtomicInteger;
import static kr.soundcup.test.Signal.*;

final class Sound {
    interface Result { void finish(byte[] sound,String error); }
    volatile boolean recording;
    volatile int samples;
    private final AtomicInteger token=new AtomicInteger();
    void silence(){token.incrementAndGet();}
    void play(byte[] data,long start,Result result){
        int job=token.incrementAndGet();
        if(data==null||data.length==0)return;
        new Thread(()->{
            AudioTrack track=null;
            try{
                short[] pcm=new short[data.length];
                for(int i=0;i<pcm.length;i++)pcm[i]=pcm(data[i]);
                int cap=Math.max(6400,AudioTrack.getMinBufferSize(RATE,AudioFormat.CHANNEL_OUT_MONO,AudioFormat.ENCODING_PCM_16BIT));
                track=new AudioTrack.Builder().setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                    .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                    .setTransferMode(AudioTrack.MODE_STREAM).setBufferSizeInBytes(cap).build();
                while(job==token.get()&&now()<start)Thread.sleep(8);
                if(job!=token.get())return;
                track.play();
                int p=0;
                while(p<pcm.length&&job==token.get()){
                    int count=track.write(pcm,p,Math.min(800,pcm.length-p));
                    if(count<=0)throw new IOException();
                    p+=count;
                }
                long end=now()+1800;
                while(job==token.get()&&track.getPlaybackHeadPosition()<p&&now()<end)Thread.sleep(15);
                track.pause();track.flush();
            }catch(Exception e){if(job==token.get())result.finish(null,"스피커를 열 수 없습니다");}
            finally{if(track!=null)track.release();}
        },"speaker").start();
    }
    @SuppressLint("MissingPermission")
    void record(Result result){
        silence();recording=true;samples=0;
        new Thread(()->{
            AudioRecord mic=null;
            byte[] bytes=null;String message=null;
            try{
                int n=AudioRecord.getMinBufferSize(RATE,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT);
                if(n<1)throw new IOException();
                mic=new AudioRecord(MediaRecorder.AudioSource.MIC,RATE,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT,Math.max(6400,n*2));
                mic.startRecording();
                if(mic.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING)throw new IOException();
                ByteArrayOutputStream out=new ByteArrayOutputStream(MAX);
                short[] block=new short[640];
                while(recording&&samples<MAX){
                    int r=mic.read(block,0,Math.min(MAX-samples,block.length));
                    if(r<=0)throw new IOException();
                    for(int i=0;i<r;i++)out.write(mu(block[i]));
                    samples+=r;
                }
                mic.stop();bytes=out.toByteArray();
                if(samples<8000)message="0.5초 이상 녹음해 주세요";
            }catch(Exception e){message="마이크를 열 수 없어요. 권한과 다른 녹음 앱을 확인하세요.";}
            finally{if(mic!=null)mic.release();recording=false;}
            result.finish(bytes,message);
        },"microphone").start();
    }
}
