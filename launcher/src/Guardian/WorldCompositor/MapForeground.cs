using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian.WorldCompositor;

// Authoritative room selection is in the stage XML. An unknown or incomplete hint has
// no visual effect, never a reason to reject the associated lighting/scene message.
internal sealed record MapCue(string Profile, string Stage, int Room, string Url, int Epoch,
    int Wave, int Started, int Members, bool Ended)
{
    internal static MapCue Read(JToken token)
    {
        if (token is not JObject o || o["profile"]?.Type != JTokenType.String ||
            o["stage"]?.Type != JTokenType.String || o["url"]?.Type != JTokenType.String ||
            o["ended"]?.Type != JTokenType.Boolean) return null;
        int Field(string name, int max) => o[name]?.Type == JTokenType.Integer &&
            int.TryParse(o[name].ToString(), out var v) && v >= 0 && v <= max ? v : -1;
        int epoch = Field("epoch",int.MaxValue), wave = Field("wave",1024);
        int start = Field("started",int.MaxValue), members = Field("members",7), room = Field("room",1024);
        if (epoch < 0 || wave < 1 || start < 0 || members < 0 || room < 0) return null;
        string profile = (string)o["profile"], stage = (string)o["stage"], url = (string)o["url"];
        const string venue = "flashswf/backgrounds/gk15_5_BG.swf";
        bool known = (profile,stage,room,url) switch {
            ("concert","摇滚公园",4,venue) => true,
            ("riot","堕落城的骚动",0,venue) => true,
            ("overpass","深入禁区",3,"flashswf/backgrounds/deep-zone/gk24_dz_4_BG.swf") => true,
            _ => false
        };
        return known ? new MapCue(profile,stage,room,url,epoch,wave,start,members,(bool)o["ended"]) : null;
    }
}

internal sealed class MapArtwork
{
    internal readonly record struct Strip(float X,float Y,float W,float H,float U,float V,float Du,float Dv);
    internal readonly Dictionary<string,Strip[]> Pieces = new(StringComparer.Ordinal);
    internal readonly int Width,Height;
    internal readonly byte[] Pixels;
    internal MapArtwork(string root)
    {
        var dir=Path.Combine(root,"data","environment","foreground");
        string index=Path.Combine(dir,"atlas.json"), source=Path.Combine(dir,"atlas.png");
        if (new FileInfo(index).Length>131072 || new FileInfo(source).Length>4194304)
            throw new InvalidDataException("Foreground asset size");
        var doc=JObject.Parse(File.ReadAllText(index));
        byte[] bytes=File.ReadAllBytes(source);
        Width=(int)doc["width"]; Height=(int)doc["height"];
        if ((int)doc["version"]!=1 || Width is <1 or >2048 || Height is <1 or >2048 ||
            !string.Equals((string)doc["sha256"],Convert.ToHexString(SHA256.HashData(bytes)),StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("Foreground asset identity");
        using var stream=new MemoryStream(bytes);
        using var bmp=new Bitmap(stream);
        if(bmp.Width!=Width || bmp.Height!=Height) throw new InvalidDataException("Foreground bounds");
        var bits=bmp.LockBits(new Rectangle(0,0,Width,Height),ImageLockMode.ReadOnly,PixelFormat.Format32bppPArgb);
        try {
            Pixels=new byte[Width*Height*4];
            for(int y=0;y<Height;y++)
                Marshal.Copy(bits.Scan0+bits.Stride*y,Pixels,y*Width*4,Width*4);
        } finally { bmp.UnlockBits(bits); }
        foreach(var item in ((JObject)doc["sprites"]).Properties()){
            int[] box=item.Value["box"].ToObject<int[]>();
            var parts=(JArray)item.Value["slices"];
            if(box.Length!=4 || parts.Count is <1 or >32 || !Fits(box,Width,Height))
                throw new InvalidDataException("Foreground tile");
            var strips=new Strip[parts.Count];
            for(int i=0;i<parts.Count;i++){
                int[] s=parts[i].ToObject<int[]>();
                if(s.Length!=4 || !Fits(s,box[2],box[3]))throw new InvalidDataException("Foreground cut");
                strips[i]=new Strip((s[0]+s[2]*.5f)/box[2]-.5f,(s[1]+s[3]*.5f)/box[3]-.5f,
                    (float)s[2]/box[2],(float)s[3]/box[3],(float)(box[0]+s[0])/Width,(float)(box[1]+s[1])/Height,
                    (float)s[2]/Width,(float)s[3]/Height);
            }
            Pieces.Add(item.Name,strips);
        }
        static bool Fits(int[] r,int w,int h) => r[0]>=0 && r[1]>=0 && r[2]>0 && r[3]>0 &&
            r[0]<=w-r[2] && r[1]<=h-r[3];
    }
}

// Poses use 1024x576 stage units, never source-raster pixels. Pack only visible cuts.
// The F-packet camera and the packet's logical clock travel together to the capture ring.
internal sealed partial class MapPerformance
{
    internal const int Limit=512;
    internal readonly float[] Quads=new float[Limit*16];
    internal int Count {get;private set;}
    private readonly MapArtwork _art;
    private float _zoom,_dx,_dy,_fade;
    private int _lastTick=-1,_ended=-1,_seen;
    private float _level;
    private readonly float[] _members={1,1,1};
    internal MapPerformance(MapArtwork art) { _art=art; }

    private void Sprite(string key,float x,float y,float w,float h,float angle=0,float alpha=1,
        int rgb=0xffffff,float glow=0)
    {
        alpha=Math.Clamp(alpha*_fade,0,1);
        if(alpha<.004f || w<=0 || h<=0)return;
        float c=MathF.Cos(angle),s=MathF.Sin(angle);
        float hx=(MathF.Abs(w*c)+MathF.Abs(h*s))*.5f,hy=(MathF.Abs(h*c)+MathF.Abs(w*s))*.5f;
        if(x+hx<=0 || x-hx>=1024 || y+hy<=0 || y-hy>=576)return;
        foreach(var part in _art.Pieces[key]){
            float ox=part.X*w,oy=part.Y*h;
            float u=x+ox*c-oy*s,v=y+ox*s+oy*c,bw=w*part.W,bh=h*part.H;
            if(u+bw+bh<0 || u-bw-bh>1024 || v+bw+bh<0 || v-bw-bh>576)continue;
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
        if(!float.IsFinite(x+y+scale) || scale<.2f || scale>5 || tick<cue.Started)return 0;
        int dt=_lastTick<0 ? 1 : Math.Clamp(tick-_lastTick,0,12);
        _lastTick=tick;
        _dx=x;_dy=y;_zoom=scale;
        _level+=(Unit(music)-_level)*Math.Min(1,dt*(music>_level?.51f:.16f));
        if(cue.Ended && _ended<0)_ended=tick;
        int age=tick-cue.Started;
        _fade=(_ended<0?1:Unit(1-(tick-_ended)/34f))*(cue.Profile=="riot"?1:Unit((age+1)/17f));
        if(_fade<=0)return 0;
        float t=tick/30f;
        if(cue.Profile=="overpass") Overpass(t);
        else Concert(cue,t,age,dt);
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
