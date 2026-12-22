using System;
using System.Collections.Generic;

namespace CF7Launcher.Guardian.WorldCompositor;

internal sealed partial record MapCue(string Profile,string Stage,int Room,string Url,int Epoch,
    int Wave,int Started,int Members,bool Ended);
internal readonly record struct MapForegroundStrip(float X,float Y,float W,float H,float U,float V,float Du,float Dv);

// Poses use 1024x576 stage units, never source-raster pixels. Pack only visible cuts.
// The F-packet camera and the packet's logical clock travel together to the capture ring.
internal sealed partial class MapPerformance
{
    internal const int Limit=512;
    internal readonly float[] Quads=new float[Limit*16];
    internal int Count {get;private set;}
    private readonly IReadOnlyDictionary<string,MapForegroundStrip[]> _pieces;
    private readonly MapForegroundCatalog _catalog;
    private float _zoom,_dx,_dy,_fade;
    private int _lastTick=-1,_ended=-1,_seen;
    private float _level;
    private readonly float[] _members={1,1,1};
    internal MapPerformance(IReadOnlyDictionary<string,MapForegroundStrip[]> pieces,MapForegroundCatalog catalog)
    { _pieces=pieces;_catalog=catalog; }

    private void Sprite(string key,float x,float y,float w,float h,float angle=0,float alpha=1,
        int rgb=0xffffff,float glow=0)
    {
        alpha=Math.Clamp(alpha*_fade,0,1);
        if(alpha<.004f || w<=0 || h<=0)return;
        float c=MathF.Cos(angle),s=MathF.Sin(angle);
        float hx=(MathF.Abs(w*c)+MathF.Abs(h*s))*.5f,hy=(MathF.Abs(h*c)+MathF.Abs(w*s))*.5f;
        if(x+hx<=0 || x-hx>=1024 || y+hy<=0 || y-hy>=576)return;
        foreach(var part in _pieces[key]){
            float ox=part.X*w,oy=part.Y*h;
            float u=x+ox*c-oy*s,v=y+ox*s+oy*c,bw=w*part.W,bh=h*part.H;
            float px=(MathF.Abs(bw*c)+MathF.Abs(bh*s))*.5f,py=(MathF.Abs(bw*s)+MathF.Abs(bh*c))*.5f;
            if(u+px<=0 || u-px>=1024 || v+py<=0 || v-py>=576)continue;
            if(Count==Limit)return;
            int p=Count++*16;
            Quads[p]=u;Quads[p+1]=v;Quads[p+2]=bw;Quads[p+3]=bh;
            Quads[p+4]=c;Quads[p+5]=s;Quads[p+6]=glow;Quads[p+7]=0;
            Quads[p+8]=part.U;Quads[p+9]=part.V;Quads[p+10]=part.Du;Quads[p+11]=part.Dv;
            Quads[p+12]=((rgb>>16)&255)/255f;Quads[p+13]=((rgb>>8)&255)/255f;
            Quads[p+14]=(rgb&255)/255f;Quads[p+15]=alpha;
        }
    }

    private float X(float world,float speed=1) => 512+(world*_zoom+_dx-512)*speed;
    private static float Sin(float x) => MathF.Sin(x);
    private static float Unit(float n) => Math.Clamp(n,0,1);
    private static float Seed(int n) {uint h=unchecked((uint)n*2654435761u);h^=h>>16;return (h&65535u)/65535f;}
    internal int Draw(MapCue cue,int tick,float x,float y,float scale,float music)
    {
        Count=0;
        if(cue==null || !float.IsFinite(x) || !float.IsFinite(y) || !float.IsFinite(scale) ||
            scale<.2f || scale>5 || tick<cue.Started)return 0;
        var profile=_catalog.Resolve(cue.Profile,cue.Stage,cue.Room,cue.Url,cue.Wave);
        if(profile==null)return 0;
        _dx=x;_dy=y;_zoom=scale;
        if(profile.Template=="static") {
            _fade=1;
            foreach(var item in profile.Items) {
                var at=item.Project(x,y,scale);
                Sprite(item.Sprite,at.X,at.Y,at.Width,at.Height);
            }
            return Count;
        }
        int dt=_lastTick<0 ? 1 : Math.Clamp(tick-_lastTick,0,12);
        _lastTick=tick;
        _level+=(Unit(music)-_level)*Math.Min(1,dt*(music>_level?.51f:.16f));
        if(cue.Ended && _ended<0)_ended=tick;
        int age=tick-cue.Started;
        _fade=(_ended<0?1:Unit(1-(tick-_ended)/34f))*(profile.Template=="riot"?1:Unit((age+1)/17f));
        if(_fade<=0)return 0;
        float t=tick/30f;
        if(profile.Template=="overpass") Overpass(t);
        else Concert(cue,profile.Template,t,age,dt);
        return Count;
    }

    private void Overpass(float t)
    {
        float z=Math.Clamp(_zoom,.7f,1.25f);
        for(int i=-2;i<=7;i++){
            float x=X(225+i*352,1.5f),y=-11+Math.Clamp(_dy*.08f,-14,2);
            float sway=1+.043f*Sin(3.14f*t+i*1.8f);
            Sprite("wire",x-35*z,y+20*z,354*z,51*z*sway,-.07f);
            Sprite("cable",x,y+42*z*sway,356*z,84*z*sway);
            Sprite("spar",x-155*z,y+19*z,111*z,47*z,.024f);
            y+=73*z*sway;
            Sprite("grip",x,y,29*z,18*z);
            float r=.14f*Sin(3.14f*t+2*i)+.045f*Sin(4.71f*t+i);
            float len=(i%2==0?36:22)*z;
            float dx=-len*Sin(r),dy=len*MathF.Cos(r);
            Sprite("cord",x+dx*.5f,y+dy*.5f,6*z,len,r);
            x+=dx;y+=dy;
            if(i%2==0){
                Sprite("lamp",x-19*z*Sin(r),y+19*z,34*z,44*z,r,1,0xffffff,.51f);
                float power=MathF.Max(0,Sin(4*t+i*1.4f));
                Sprite("glow",x-25*z*Sin(r),y+25*z,77*z,72*z,0,.18f+.74f*power*power,0xffffff,1);
            }else{
                float a=.49f+.20f*Sin(4*t+i)+.1f*Sin(10*t+i);
                Sprite("grip",x,y,18*z,11*z,r);
                Sprite("ribbon",x+18*z*MathF.Cos(a),y+18*z*Sin(a),39*z,10*z,a);
            }
        }
        for(int i=0;i<16;i++){
            float k=(t*.23f+Seed(i))%1;
            Sprite("spark",((Seed(18+i)*1200+132*k+_dx*.17f+4096)%1152)-60,141-124*k,6,6,0,.64f*Sin(k*3.14f),0xffffff,1);
        }
    }
}
