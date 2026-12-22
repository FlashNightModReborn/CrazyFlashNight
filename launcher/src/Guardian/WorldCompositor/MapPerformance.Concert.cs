using System;

namespace CF7Launcher.Guardian.WorldCompositor;

internal sealed partial class MapPerformance
{
    // Guitar, singer and keys. Keep their color and screen order through all camera moves.
    private static readonly int[] Neon={0x4ddfff,0xff459d,0xffc34d};
    private static readonly int[] Alarm={0xff6736,0xffb736,0xff474b};
    private readonly int[] _lostAt={-1000,-1000,-1000};
    private int _previousBand;

    private void Concert(MapCue cue,string template,float time,int age,int dt)
    {
        bool riot=template=="riot";
        int[] colors=riot?Alarm:Neon;
        int members=riot?0:cue.Members;
        _seen|=members;
        bool solo=!riot && _seen==7 && members is 1 or 2 or 4;
        // Measured in-game peaks are typically 0.1–0.3. Use headroom for loud passages.
        float level=Unit(_level*2.65f);
        float accent=Unit(1-age/33f);
        float z=Math.Clamp(_zoom,.82f,1.13f);
        float top=Math.Clamp(_dy*.026f,-7,0);
        float curtain=riot?0:MathF.Pow(1-Unit(age/41f),2);
        float bar=top+(riot?38:49);
        float pan=Math.Clamp((1129*_zoom+_dx-512)*.064f,-38,38);
        for(int j=0;j<3;j++){
            int bit=1<<j;
            bool on=riot || (_seen&bit)==0 || (members&bit)!=0;
            if(!on && (_previousBand&bit)!=0)_lostAt[j]=_lastTick;
            _members[j]+=((on?1:.075f)-_members[j])*Math.Min(1,dt*.14f);
        }
        _previousBand=members;

        // Rail sweeps faster than the scenery. Drapes and fixtures move on a separate plane.
        for(int i=-1;i<14;i++){
            float x=X(103+i*196,1.18f);
            float size=196*1.18f*_zoom;
            if(x<-size || x>1024+size)continue;
            Sprite("truss",x,bar,size+2,27);
            for(int j=0;j<8;j++){
                int index=(i*8+j+96)%3;
                float pos=x+size*((j+.5f)/8-.5f);
                float k=riot?Unit(Sin(time*4+cue.Wave+2.2f*j)):.5f+.5f*Sin(4*time-.79f*(i*8+j));
                float power=riot?.38f+k*.48f:_members[index]*(.32f+.32f*k+.36f*level);
                int color=colors[riot?(index+cue.Wave)%3:index];
                Sprite("pixel",pos,bar,14*z,4+8*power,0,power,color,1);
            }
        }

        for(int i=0;i<3;i++){
            // Clear the three boss bars on the left and the objective prompt on the right.
            float x=riot ? X(709+420*i) : 512+pan+(i-1)*(327-74*curtain);
            float y=bar+(riot?47:i==0?90:i==2?73:45);
            float strength=_members[i];
            float a=riot?.14f*Sin(time*1.45f+2*i):
                (.41f+.22f*level)*Sin(time*1.08f+i*2.09f)+(i-1)*(.31f+curtain*.25f);
            int color=colors[i];
            float cord=y-bar-23*z;
            Sprite("cord",x,bar+cord*.5f,7*z,cord);
            if(!riot) {
                for(int d=-1;d<=1;d+=2)for(int j=0;j<6;j++){
                    float k=(level*.73f+.23f*(1+Sin(4*time+i*j+1.2f*j)))*strength;
                    float h=3+18*k;
                    Sprite("pixel",x+z*d*(28+j*7),y-z*(4+h*.5f),5*z,h*z,0,.28f+.65f*k,color,1);
                }
            }
            float power=(riot?.15f+.17f*accent:.42f+.29f*level+.18f*accent)*strength;
            if(solo && strength>.9f)power+=.16f;
            float length=riot?107:i==1?162:126;
            Cone("beam",x,y,126,length+30*level,a,power,color);
            if(!riot) {
                float r=-a*.69f+Sin(time*.94f)*.31f;
                Cone("beam",x,y,63,length,r,.57f*power,colors[(i+1)%3]);
                float spread=.11f+.14f*level+(solo?.16f:0);
                for(int j=-1;j<=1;j++) {
                    float direction=a+j*spread;
                    Cone("ray",x,y,j==0?9:6,length+52,direction,power,j==0?0xfff6e1:color);
                }
                float reach=length*.72f;
                Sprite("spot",x-reach*Sin(a),y+reach*MathF.Cos(a),112+56*level,19+8*level,
                    0,.49f*power,color,1);
                float f=(_lastTick-_lostAt[i])/32f;
                if(f>=0 && f<1)CurtainCall(x,y,f,color);
            }
            Sprite("head",x+13*z*Sin(a),y-13*z*MathF.Cos(a),44*z,39*z,a);
            Sprite("lens",x,y,25*z,9*z,a,strength,color,1);
            Sprite("flare",x,y,z*(72+65*level),z*(48+28*level),a,.78f*strength,color,1);
            Sprite("lens",x,y,14*z,4*z,a,strength*(.5f+level*.45f),0xfff7e5,1);
        }
        if(riot){
            // Tags are above the playing field. No overlay on the three spawn lamps.
            for(int i=0;i<7;i++){
                float x=X(162+i*329,1.36f),y=bar+38*z;
                float r=.3f+.25f*Sin(3*time+i);
                Sprite("cord",x,bar+12*z,5*z,24*z);
                Sprite("grip",x,y-21*z,28*z,17*z);
                Sprite("ribbon",x+27*z*MathF.Cos(r),y-19*z+28*z*Sin(r),56*z,13*z,r,.93f);
                Sprite("lamp",x,y,23*z,31*z,0,1,0xffffff,.6f);
                Sprite("glow",x,y+5*z,55*z,60*z,0,.33f+.51f*accent+.22f*Sin(3*time+i+cue.Wave),0xffb684,1);
            }
        }else{
            for(int d=-1;d<=1;d+=2){
                float x=512+d*(466-53*curtain)-pan*.65f;
                float y=bar+(d<0?81:65)+4*Sin(2*time+d);
                float r=-d*(.085f+.035f*Sin(2.1f*time+d));
                Stack(x,y,z,r,colors[d+1],level,bar);
                float cloth=.16f*Sin(time*3+d)-d*(.13f+curtain*.41f);
                Sprite("pennant",x-d*39*z,y+z*3,21*z,79*z,cloth,.96f,colors[d+1],.47f);
                float bx=512+d*(158-58*curtain)+pan*.42f;
                float by=bar+34+22*curtain;
                Sprite("cord",bx,(by+bar)*.5f,7,by-bar);
                Sprite("badge",bx,by,43,38,-d*.12f);
                Sprite("flare",bx-d*14,by-8,25,21,0,.44f+.27f*level,colors[d+1],1);
            }
        }
        int n=riot?16:60;
        for(int i=0;i<n;i++){
            float h=Seed(i+57);
            float f=(time*(.16f+.12f*h)+Seed(i+431))%1;
            float drift=Sin(f*6.28f+i)*30;
            float x=(Seed(i+134)*1210+_dx*(.17f+.32f*h)+drift+8192)%1130-55;
            float k=Sin(f*3.14159f);
            if(riot) {
                Sprite("spark",x,128-124*f,5,9,-.36f,.65f*k,0xffac67,1);
            }else{
                float y=59+f*(113+47*h);
                float flip=.2f+MathF.Abs(Sin(time*4.3f+i));
                Sprite("foil",x,y,4.7f*flip,4+4*h,Sin(f*7+i)+time*2.5f,
                    (.53f+.32f*level+.24f*accent)*k,colors[i%3],.85f);
            }
        }
    }

    private void Cone(string sprite,float x,float y,float width,float length,float angle,float power,int color)
    {
        Sprite(sprite,x-length*.5f*Sin(angle),y+length*.5f*MathF.Cos(angle),width,length,angle,power,color,1);
    }

    // One fading spray when a previously observed member leaves. Keep its reach above combat.
    private void CurtainCall(float x,float y,float f,int color)
    {
        for(int i=0;i<18;i++) {
            float r=(Seed(i+351)-.5f)*2.8f;
            float reach=(42+55*Seed(i+18))*f;
            Sprite("foil",x+reach*Sin(r),y+reach*MathF.Cos(r)-68*f*(1-f),
                5,9,8*f+i,(1-f)*.87f,i%4==0?0xfff7dd:color,1);
        }
    }

    private void Stack(float x,float y,float z,float r,int color,float energy,float bar)
    {
        if(x<-125 || x>1149)return;
        for(int d=-1;d<=1;d+=2) {
            float u=x+d*18*z;
            float length=y-24*z-bar;
            Sprite("cord",u+length*.5f*Sin(r),bar+length*.5f,5*z,length,r);
            Sprite("hook",u,y-29*z,9*z,12*z,r);
        }
        Sprite("speaker",x,y,50*z,67*z,r);
        float w=(25+6*energy)*z;
        Sprite("diode",x-6*z*Sin(r)-2*z,y+6*z,w,w,r+energy*.13f,.53f+energy*.44f,color,1);
        Sprite("pixel",x,y-20*z,19*z,3*z,r,.73f,color,1);
    }
}
