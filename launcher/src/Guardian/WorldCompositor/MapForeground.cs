using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian.WorldCompositor;

// This parses the optional hint. The generated catalog separately authorizes its
// exact stage/room/background/profile tuple; a syntactically valid hint grants no pixels.
internal sealed partial record MapCue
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
        if (epoch < 0 || wave < 0 || start < 0 || members < 0 || room < 0) return null;
        string profile = (string)o["profile"], stage = (string)o["stage"], url = (string)o["url"];
        return MapForegroundCatalog.Identifier(profile) && MapForegroundCatalog.Stage(stage) && MapForegroundCatalog.Url(url)
            ? new MapCue(profile,stage,room,url,epoch,wave,start,members,(bool)o["ended"]) : null;
    }
}

internal sealed class MapArtwork
{
    internal readonly Dictionary<string,MapForegroundStrip[]> Pieces = new(StringComparer.Ordinal);
    internal readonly int Width,Height;
    internal readonly byte[] Pixels;
    internal readonly MapForegroundCatalog Catalog;
    internal MapArtwork(string root)
    {
        var dir=Path.Combine(root,"data","environment","foreground");
        string index=Path.Combine(dir,"atlas.json"), source=Path.Combine(dir,"atlas.png"), catalog=Path.Combine(dir,"catalog.json");
        if (new FileInfo(index).Length>131072 || new FileInfo(source).Length>4194304 ||
            new FileInfo(catalog).Length>MapForegroundCatalog.MaximumTextLength)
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
            var strips=new MapForegroundStrip[parts.Count];
            for(int i=0;i<parts.Count;i++){
                int[] s=parts[i].ToObject<int[]>();
                if(s.Length!=4 || !Fits(s,box[2],box[3]))throw new InvalidDataException("Foreground cut");
                strips[i]=new MapForegroundStrip((s[0]+s[2]*.5f)/box[2]-.5f,(s[1]+s[3]*.5f)/box[3]-.5f,
                    (float)s[2]/box[2],(float)s[3]/box[3],(float)(box[0]+s[0])/Width,(float)(box[1]+s[1])/Height,
                    (float)s[2]/Width,(float)s[3]/Height);
            }
            Pieces.Add(item.Name,strips);
        }
        var counts=new Dictionary<string,int>(StringComparer.Ordinal);
        foreach(var piece in Pieces)counts.Add(piece.Key,piece.Value.Length);
        Catalog=MapForegroundCatalog.Parse(File.ReadAllText(catalog),(string)doc["sha256"],counts);
        static bool Fits(int[] r,int w,int h) => r[0]>=0 && r[1]>=0 && r[2]>0 && r[3]>0 &&
            r[0]<=w-r[2] && r[1]<=h-r[3];
    }
}
