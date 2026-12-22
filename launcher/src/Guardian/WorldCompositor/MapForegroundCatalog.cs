using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;

namespace CF7Launcher.Guardian.WorldCompositor;

// Derived, bounded data only. This does not authorize hiding a retained Flash layer.
// Selection and template dispatch are independent: new rooms never enter a code allow-list.
internal sealed class MapForegroundCatalog
{
    internal const int MaximumTextLength=1048576;
    private static readonly string[] ConcertSprites={"truss","pixel","cord","beam","ray","spot","head","lens","flare","foil","pennant","badge","hook","speaker","diode"};
    private static readonly string[] RiotSprites={"truss","pixel","cord","beam","head","lens","flare","grip","ribbon","lamp","glow","spark"};
    private static readonly string[] OverpassSprites={"wire","cable","spar","grip","cord","lamp","glow","ribbon","spark"};
    private readonly Dictionary<(string Stage,int Room,string Url),MapForegroundProfile> _rooms;
    private MapForegroundCatalog(Dictionary<(string,int,string),MapForegroundProfile> rooms) => _rooms=rooms;

    internal MapForegroundProfile Resolve(string profile,string stage,int room,string url,int wave)
    {
        if(profile==null || stage==null || url==null || wave<0 || wave>1024)return null;
        if(!_rooms.TryGetValue((stage,room,url),out var found) || found.Id!=profile)return null;
        return found.Template=="static" || wave>0 ? found : null;
    }

    internal static MapForegroundCatalog Parse(string json,string atlasSha256,IReadOnlyDictionary<string,int> slices)
    {
        if(json==null || json.Length>MaximumTextLength || !Digest(atlasSha256) || slices==null)
            throw Bad("catalog input");
        using var document=JsonDocument.Parse(json,new JsonDocumentOptions { MaxDepth=16 });
        var root=document.RootElement;
        Fields(root,"version","atlasSha256","profiles","rooms");
        if(Integer(root,"version",1,1)!=1 ||
            !string.Equals(Text(root,"atlasSha256",64),atlasSha256,StringComparison.OrdinalIgnoreCase))
            throw Bad("catalog atlas identity");
        var profiles=new Dictionary<string,MapForegroundProfile>(StringComparer.Ordinal);
        foreach(var value in Array(root,"profiles",1,256).EnumerateArray()) {
            string id=Text(value,"id",64),template=Text(value,"template",32);
            if(!Identifier(id))throw Bad("profile id");
            MapForegroundItem[] items;
            if(template=="static") {
                Fields(value,"id","template","items");
                var source=Array(value,"items",1,512);
                items=new MapForegroundItem[source.GetArrayLength()];
                int index=0,previous=-1,count=0;
                foreach(var item in source.EnumerateArray()) {
                    Fields(item,"sprite","x","y","width","height","parallaxX","parallaxY","layer");
                    string sprite=Text(item,"sprite",64);
                    if(!Identifier(sprite) || !slices.TryGetValue(sprite,out int cuts) || cuts is <1 or >32)
                        throw Bad("missing sprite");
                    int layer=Integer(item,"layer",0,511);
                    if(layer<=previous || count+cuts>512)throw Bad("layer order or quad budget");
                    previous=layer;count+=cuts;
                    items[index++]=new MapForegroundItem(sprite,
                        Number(item,"x",-1000000,1000000),Number(item,"y",-1000000,1000000),
                        Number(item,"width",.001f,1600),Number(item,"height",.001f,1600),
                        Number(item,"parallaxX",0,2),Number(item,"parallaxY",0,2),layer);
                }
            } else {
                Fields(value,"id","template");
                if(template is not ("concert" or "riot" or "overpass"))throw Bad("unsupported template");
                foreach(string sprite in RequiredSprites(template)) {
                    if(!slices.TryGetValue(sprite,out int count) || count is <1 or >32)throw Bad("missing template sprite");
                }
                items=System.Array.Empty<MapForegroundItem>();
            }
            if(!profiles.TryAdd(id,new MapForegroundProfile(id,template,items)))throw Bad("duplicate profile");
        }
        var rooms=new Dictionary<(string,int,string),MapForegroundProfile>();
        foreach(var value in Array(root,"rooms",0,4096).EnumerateArray()) {
            Fields(value,"stage","room","url","profile");
            string stage=Text(value,"stage",128),url=Text(value,"url",512),profile=Text(value,"profile",64);
            int room=Integer(value,"room",0,1024);
            if(!Stage(stage) || !Url(url) || !profiles.TryGetValue(profile,out var definition))throw Bad("room reference");
            if(!rooms.TryAdd((stage,room,url),definition))throw Bad("duplicate room");
        }
        return new MapForegroundCatalog(rooms);
    }

    // The ordinary/chain identity still comes from the existing exact capture history.
    // A clock or a matching background alone never supplies capture authority.
    internal static bool FrameMatches(int cueEpoch,int epoch,int frame,int chainEpoch,int chainFrame) =>
        cueEpoch>=0 && epoch==cueEpoch && frame>=0 && chainEpoch>=0 && chainFrame==frame;

    internal static IReadOnlyList<string> RequiredSprites(string template) => template switch {
        "concert" => ConcertSprites,"riot" => RiotSprites,"overpass" => OverpassSprites,
        _ => System.Array.Empty<string>()
    };

    internal static bool Identifier(string value)
    {
        if(string.IsNullOrEmpty(value) || value.Length>64)return false;
        foreach(char c in value)if(!((c>='a' && c<='z') || (c>='A' && c<='Z') ||
            (c>='0' && c<='9') || c is '_' or '-' or '.'))return false;
        char first=value[0];
        return (first>='a' && first<='z') || (first>='A' && first<='Z') || (first>='0' && first<='9');
    }
    internal static bool Stage(string value)
    {
        if(string.IsNullOrWhiteSpace(value) || value.Length>128 || value!=value.Trim() || value[0]=='\ufeff' || value[^1]=='\ufeff')return false;
        foreach(char c in value)if(char.IsControl(c))return false;
        return true;
    }
    internal static bool Url(string value)
    {
        if(string.IsNullOrEmpty(value) || value.Length>512 ||
            !value.StartsWith("flashswf/backgrounds/",StringComparison.Ordinal) ||
            !value.EndsWith(".swf",StringComparison.Ordinal))return false;
        foreach(char c in value)if(char.IsControl(c) || c is '\\' or ':' or '?' or '#')return false;
        foreach(string part in value.Split('/'))if(part.Length==0 || part is "." or "..")return false;
        return true;
    }
    private static bool Digest(string value)
    {
        if(value==null || value.Length!=64)return false;
        foreach(char c in value)if(!((c>='a' && c<='f') || (c>='A' && c<='F') || (c>='0' && c<='9')))return false;
        return true;
    }
    private static void Fields(JsonElement value,params string[] names)
    {
        if(value.ValueKind!=JsonValueKind.Object)throw Bad("object required");
        var seen=new HashSet<string>(StringComparer.Ordinal);
        foreach(var property in value.EnumerateObject()) {
            if(System.Array.IndexOf(names,property.Name)<0 || !seen.Add(property.Name))throw Bad("unknown or duplicate field");
        }
        if(seen.Count!=names.Length)throw Bad("missing field");
    }
    private static JsonElement Array(JsonElement parent,string name,int minimum,int maximum)
    {
        if(!parent.TryGetProperty(name,out var value) || value.ValueKind!=JsonValueKind.Array ||
            value.GetArrayLength()<minimum || value.GetArrayLength()>maximum)throw Bad(name+" array");
        return value;
    }
    private static string Text(JsonElement parent,string name,int maximum)
    {
        if(parent.ValueKind!=JsonValueKind.Object || !parent.TryGetProperty(name,out var value) ||
            value.ValueKind!=JsonValueKind.String)throw Bad(name+" string");
        string text=value.GetString();
        if(string.IsNullOrWhiteSpace(text) || text.Length>maximum || text!=text.Trim() || text[0]=='\ufeff' || text[^1]=='\ufeff')throw Bad(name+" length");
        foreach(char c in text)if(char.IsControl(c))throw Bad(name+" control");
        return text;
    }
    private static int Integer(JsonElement parent,string name,int minimum,int maximum)
    {
        if(!parent.TryGetProperty(name,out var value) || value.ValueKind!=JsonValueKind.Number ||
            !value.TryGetInt32(out int result) || result<minimum || result>maximum)throw Bad(name+" integer");
        return result;
    }
    private static float Number(JsonElement parent,string name,float minimum,float maximum)
    {
        if(!parent.TryGetProperty(name,out var value) || value.ValueKind!=JsonValueKind.Number ||
            !value.TryGetSingle(out float result) || !float.IsFinite(result) || result<minimum || result>maximum)
            throw Bad(name+" number");
        return result;
    }
    private static InvalidDataException Bad(string reason) => new("Foreground "+reason);
}

internal sealed record MapForegroundProfile(string Id,string Template,MapForegroundItem[] Items);
internal readonly record struct MapForegroundItem(string Sprite,float X,float Y,float Width,float Height,
    float ParallaxX,float ParallaxY,int Layer)
{
    // Coordinates are authored world units after source origin/scale resolution.
    // Parallax pivots around the 1024x576 logical viewport; it does not alter sprite size.
    internal (float X,float Y,float Width,float Height) Project(float x,float y,float zoom) =>
        (512+(X*zoom+x-512)*ParallaxX,288+(Y*zoom+y-288)*ParallaxY,Width*zoom,Height*zoom);
}
