package kr.soundcup.test;

import java.io.*;
import java.net.*;
import java.util.*;
import java.nio.charset.StandardCharsets;

final class Signal {
    static final int RATE=16000, MAX=RATE*20;
    static final Random rng=new Random();
    static long id(){return 1L+(rng.nextInt()&0x7fffffffL);}
    static long now(){return System.nanoTime()/1000000;}
    static long hash(byte[] a){
        int h=0x811c9dc5;
        for(byte b:a)h=(h^(b&255))*16777619;
        return h&0xffffffffL;
    }
    static byte mu(int sample){
        int a=Math.min(32635,Math.abs(sample))+132;
        int exp=24-Integer.numberOfLeadingZeros(a);
        return (byte)~((sample<0?128:0)|(exp<<4)|((a>>(exp+3))&15));
    }
    static short pcm(byte b){
        int u=(~b)&255;
        int a=((((u&15)*8+132)<<((u>>4)&7))-132);
        return (short)((u&128)==0?a:-a);
    }
    static byte[] example(int i){
        byte[] data=new byte[RATE*3];
        Random random=new Random(i+4);
        int[] notes={0,4,7,9,7,4,2,0};
        for(int j=0;j<data.length;j++){
            int n=j/6000; double t=(j%6000)/(double)RATE;
            double level;
            if(i%2==0){
                double tone=(i==0?95:146)+120*Math.exp(-t*45);
                double wave=n%2==0?Math.sin(2*Math.PI*t*tone):(random.nextDouble()*2-1);
                level=wave*Math.exp(-t*(n%2==0?18:32));
            }else{
                double f=(i==1?220:330)*Math.pow(2,notes[n]/12.0);
                level=Math.sin(2*Math.PI*t*f)*Math.min(1,t*110)*Math.min(1,(0.375-t)*26);
            }
            data[j]=mu((int)(19000*level));
        }
        return data;
    }
    static void write(OutputStream os,String header)throws IOException {
        os.write((header+"\n").getBytes(StandardCharsets.US_ASCII));os.flush();
    }
    static String read(InputStream is)throws IOException {
        StringBuilder out=new StringBuilder();
        while(out.length()<130){
            int b=is.read();
            if(b==10)return out.toString();
            if(b<0)throw new EOFException();
            out.append((char)b);
        }
        throw new IOException("invalid header");
    }
    static String[] fields(String msg){return msg.trim().split(" +");}
    static long num(String s){
        long n=Long.parseLong(s);
        if(n<0||n>0xffffffffL)throw new IllegalArgumentException();
        return n;
    }
    static void sendUDP(DatagramSocket udp,InetAddress address,int port,String msg)throws IOException{
        byte[] b=msg.getBytes(StandardCharsets.US_ASCII);
        udp.send(new DatagramPacket(b,b.length,address,port));
    }
    static class Track {
        final long tx,check;
        final byte[] data;
        final int order;
        Track(byte[] samples){this(id(),samples,0);}
        Track(long id,byte[] samples,int order){
            data=samples;tx=id;check=hash(data);this.order=order;
        }
        String json(){return "["+tx+","+data.length+","+check+","+order+"]";}
    }
}
