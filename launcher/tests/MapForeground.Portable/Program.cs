using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using CF7Launcher.Guardian.WorldCompositor;

// Production logic replay; this is deliberately not a claim about WGC, Flash or GPU pixels.
internal static class Program
{
    private static readonly string Digest=new('a',64);
    private static readonly Dictionary<string,int> Cuts=new(StringComparer.Ordinal) { ["tile"]=1 };
    private static readonly Dictionary<string,MapForegroundStrip[]> Tiles=new(StringComparer.Ordinal) {
        ["tile"]=new[]{new MapForegroundStrip(0,0,1,1,0,0,1,1)}
    };
    private static int _passed,_failed;

    private static int Main(string[] args)
    {
        if(args.Length!=1) {
            Console.Error.WriteLine("Usage: dotnet run --project launcher/tests/MapForeground.Portable -- <repository-root>");
            return 2;
        }
        string root=Path.GetFullPath(args[0]);
        Run("static-before-wave",()=>{
            var catalog=Parse(Fixture());
            Check(catalog.Resolve("generic","example",0,Url,0)!=null);
        });
        Run("exact-room-selection",()=>{
            var catalog=Parse(Fixture());
            Check(catalog.Resolve("other","example",0,Url,0)==null);
            Check(catalog.Resolve("generic","other",0,Url,0)==null);
            Check(catalog.Resolve("generic","example",1,Url,0)==null);
            Check(catalog.Resolve("generic","example",0,"flashswf/backgrounds/other.swf",0)==null);
        });
        Run("shared-background-independent-profile",()=>{
            var value=Fixture();
            var profile=(JsonObject)value["profiles"][0].DeepClone();profile["id"]="other";
            ((JsonArray)value["profiles"]).Add(profile);
            var room=(JsonObject)value["rooms"][0].DeepClone();room["stage"]="second";room["profile"]="other";
            ((JsonArray)value["rooms"]).Add(room);
            var catalog=Parse(value);
            Check(catalog.Resolve("other","second",0,Url,0)!=null);
            Check(catalog.Resolve("generic","second",0,Url,0)==null);
        });
        Run("one-profile-many-rooms",()=>{
            var value=Fixture();
            var room=(JsonObject)value["rooms"][0].DeepClone();room["room"]=1;
            ((JsonArray)value["rooms"]).Add(room);
            var catalog=Parse(value);
            Check(ReferenceEquals(catalog.Resolve("generic","example",0,Url,0),catalog.Resolve("generic","example",1,Url,0)));
        });
        Run("legacy-template-still-needs-wave",()=>{
            foreach(string template in new[]{"concert","riot","overpass"}) {
                var value=Fixture();var profile=(JsonObject)value["profiles"][0];
                profile["template"]=template;profile.Remove("items");
                var cuts=MapForegroundCatalog.RequiredSprites(template).ToDictionary(s=>s,_=>1);
                var catalog=MapForegroundCatalog.Parse(value.ToJsonString(),Digest,cuts);
                Check(catalog.Resolve("generic","example",0,Url,0)==null);
                Check(catalog.Resolve("generic","example",0,Url,1)?.Template==template);
            }
        });
        Run("unknown-config",()=>Reject(v=>v["camera"]=new JsonObject()));
        Run("missing-config-field",()=>Reject(v=>v.Remove("rooms")));
        Run("duplicate-json-field",()=>{
            string json=Fixture().ToJsonString().Replace("\"version\":1","\"version\":1,\"version\":1");
            RejectText(json);
        });
        Run("wrong-version",()=>Reject(v=>v["version"]=2));
        Run("wrong-atlas-hash",()=>Reject(v=>v["atlasSha256"]=new string('b',64)));
        Run("duplicate-profile-id",()=>Reject(v=>((JsonArray)v["profiles"]).Add(v["profiles"][0].DeepClone())));
        Run("duplicate-room",()=>Reject(v=>((JsonArray)v["rooms"]).Add(v["rooms"][0].DeepClone())));
        Run("unknown-profile-reference",()=>Reject(v=>v["rooms"][0]["profile"]="missing"));
        Run("unsupported-fixed-occlusion",()=>Reject(v=>v["profiles"][0]["template"]="fixed-occlusion"));
        Run("unsupported-interaction",()=>Reject(v=>v["profiles"][0]["interaction"]=true));
        Run("unsupported-mask",()=>Reject(v=>Item(v)["mask"]="window"));
        Run("missing-sprite",()=>Reject(v=>Item(v)["sprite"]="missing"));
        Run("missing-specialized-template-sprite",()=>{
            var value=Fixture();var profile=(JsonObject)value["profiles"][0];
            profile["template"]="concert";profile.Remove("items");
            var cuts=MapForegroundCatalog.RequiredSprites("concert").ToDictionary(s=>s,_=>1);cuts.Remove("cord");
            RejectText(value.ToJsonString(),cuts);
        });
        Run("unknown-item-field",()=>Reject(v=>Item(v)["alpha"]=.5));
        Run("duplicate-layer",()=>Reject(v=>((JsonArray)v["profiles"][0]["items"]).Add(Item(v).DeepClone())));
        Run("reversed-layer",()=>Reject(v=>{
            Item(v)["layer"]=1;var next=Item(v).DeepClone();next["layer"]=0;
            ((JsonArray)v["profiles"][0]["items"]).Add(next);
        }));
        Run("slice-budget",()=>{
            var value=Fixture();var items=(JsonArray)value["profiles"][0]["items"];
            for(int i=1;i<17;i++){var item=Item(value).DeepClone();item["layer"]=i;items.Add(item);}
            RejectText(value.ToJsonString(),new Dictionary<string,int> { ["tile"]=32 });
        });
        Run("empty-profile-items",()=>Reject(v=>((JsonArray)v["profiles"][0]["items"]).Clear()));
        Run("negative-size",()=>Reject(v=>Item(v)["width"]=-1));
        Run("oversized-quad",()=>Reject(v=>Item(v)["width"]=1601));
        Run("out-of-range-coordinate",()=>Reject(v=>Item(v)["x"]=1000001));
        Run("out-of-range-parallax",()=>Reject(v=>Item(v)["parallaxX"]=2.1));
        Run("fractional-layer",()=>Reject(v=>Item(v)["layer"]=.5));
        Run("nonfinite-number",()=>RejectText(Fixture().ToJsonString().Replace("\"x\":400","\"x\":1e400")));
        Run("url-traversal",()=>Reject(v=>v["rooms"][0]["url"]="flashswf/backgrounds/../example.swf"));
        Run("url-basename-is-not-an-identity",()=>Reject(v=>v["rooms"][0]["url"]="example.swf"));
        Run("stage-control-character",()=>Reject(v=>v["rooms"][0]["stage"]="example\n"));
        Run("stage-del-and-c1-control",()=>{
            Reject(v=>v["rooms"][0]["stage"]="example\u007f");
            Reject(v=>v["rooms"][0]["stage"]="example\u0085");
        });
        Run("trimmed-stage-identity",()=>Reject(v=>v["rooms"][0]["stage"]=" example"));
        Run("identifier-starts-with-alphanumeric",()=>Reject(v=>v["profiles"][0]["id"]="_generic"));
        Run("negative-room",()=>Reject(v=>v["rooms"][0]["room"]=-1));
        Run("oversized-catalog",()=>RejectText(new string(' ',MapForegroundCatalog.MaximumTextLength+1)));
        Run("static-registration-camera-and-scale",()=>{
            var pose=new MapPerformance(Tiles,Parse(Fixture()));
            Check(pose.Draw(Cue(),0,-300,-70,2,0)==1);
            Equal(500,pose.Quads[0]);Equal(330,pose.Quads[1]);Equal(200,pose.Quads[2]);Equal(80,pose.Quads[3]);
        });
        Run("parallax-pivots-at-logical-viewport",()=>{
            var value=Fixture();Item(value)["parallaxX"]=.5;Item(value)["parallaxY"]=.25;
            var pose=new MapPerformance(Tiles,Parse(value));
            Check(pose.Draw(Cue(),0,-300,-70,2,0)==1);
            Equal(506,pose.Quads[0]);Equal(298.5f,pose.Quads[1]);Equal(200,pose.Quads[2]);Equal(80,pose.Quads[3]);
        });
        Run("layer-order-is-draw-order",()=>{
            var value=Fixture();var next=Item(value).DeepClone();next["x"]=420;next["layer"]=10;
            ((JsonArray)value["profiles"][0]["items"]).Add(next);
            var pose=new MapPerformance(Tiles,Parse(value));
            Check(pose.Draw(Cue(),0,0,0,1,0)==2);Equal(400,pose.Quads[0]);Equal(420,pose.Quads[16]);
        });
        Run("static-does-not-fade-on-wave-end",()=>{
            var pose=new MapPerformance(Tiles,Parse(Fixture()));
            int count=pose.Draw(Cue(),0,0,0,1,0);
            Check(count>0);var initial=pose.Quads.Take(count*16).ToArray();
            count=pose.Draw(Cue() with { Ended=true },900,0,0,1,1);
            var ended=pose.Quads.Take(count*16).ToArray();
            Check(initial.SequenceEqual(ended));
        });
        Run("unknown-room-produces-no-pose",()=>{
            var pose=new MapPerformance(Tiles,Parse(Fixture()));
            Check(pose.Draw(Cue() with { Room=1 },0,0,0,1,0)==0);
            Check(pose.Draw(Cue() with { Profile="missing" },0,0,0,1,0)==0);
        });
        Run("invalid-camera-and-clock-produce-no-pose",()=>{
            var pose=new MapPerformance(Tiles,Parse(Fixture()));
            Check(pose.Draw(Cue(),-1,0,0,1,0)==0);
            Check(pose.Draw(Cue(),0,float.NaN,0,1,0)==0);
            Check(pose.Draw(Cue(),0,0,float.PositiveInfinity,1,0)==0);
            Check(pose.Draw(Cue(),0,0,0,5.1f,0)==0);
            Check(pose.Draw(Cue(),0,0,0,.19f,0)==0);
        });
        Run("offscreen-culls-without-quads",()=>{
            var pose=new MapPerformance(Tiles,Parse(Fixture()));
            Check(pose.Draw(Cue(),0,-1000000,0,1,0)==0);
        });
        Run("abi-bounds-at-maximum-scale",()=>{
            var value=Fixture();Item(value)["width"]=1600;Item(value)["height"]=1600;
            var pose=new MapPerformance(Tiles,Parse(value));
            foreach(float x in new[]{-4500f,-3000f,0,3000f,4500f}) {
                int count=pose.Draw(Cue(),0,x,-1000,5,0);
                Check(pose.Quads.Take(count*16).All(n=>float.IsFinite(n) && Math.Abs(n)<=8192));
            }
        });
        Run("empty-heartbeat-exact-identity",()=>Check(MapForegroundCatalog.FrameMatches(9,9,400,2,400)));
        Run("mismatched-identity-is-suppressed",()=>{
            Check(!MapForegroundCatalog.FrameMatches(9,8,400,2,400));
            Check(!MapForegroundCatalog.FrameMatches(9,9,400,2,399));
            Check(!MapForegroundCatalog.FrameMatches(9,9,400,-1,400));
            Check(!MapForegroundCatalog.FrameMatches(9,9,-1,2,-1));
        });
        ReplayProduction(root);
        Console.WriteLine(JsonSerializer.Serialize(new { suite="map-foreground-portable",passed=_passed,failed=_failed,total=_passed+_failed,
            evidence="production parsing, selection and pose logic; no WGC/CS6/GPU execution" }));
        return _failed==0?0:1;
    }

    private const string Url="flashswf/backgrounds/example.swf";
    private static MapCue Cue() => new("generic","example",0,Url,9,0,0,0,false);
    private static JsonObject Fixture() => new() {
        ["version"]=1,["atlasSha256"]=Digest,
        ["profiles"]=new JsonArray(new JsonObject {
            ["id"]="generic",["template"]="static",["items"]=new JsonArray(new JsonObject {
                ["sprite"]="tile",["x"]=400,["y"]=200,["width"]=100,["height"]=40,
                ["parallaxX"]=1,["parallaxY"]=1,["layer"]=0
            })
        }),
        ["rooms"]=new JsonArray(new JsonObject { ["stage"]="example",["room"]=0,["url"]=Url,["profile"]="generic" })
    };
    private static JsonObject Item(JsonObject root) => (JsonObject)root["profiles"][0]["items"][0];
    private static MapForegroundCatalog Parse(JsonObject value) => MapForegroundCatalog.Parse(value.ToJsonString(),Digest,Cuts);
    private static void Reject(Action<JsonObject> edit) { var value=Fixture();edit(value);RejectText(value.ToJsonString()); }
    private static void RejectText(string value,IReadOnlyDictionary<string,int> cuts=null)
    {
        try { MapForegroundCatalog.Parse(value,Digest,cuts??Cuts); }
        catch(InvalidDataException) { return; }
        catch(JsonException) { return; }
        throw new InvalidOperationException("Invalid catalog was accepted");
    }
    private static void Run(string name,Action test)
    {
        try { test();_passed++;Console.WriteLine("PASS "+name); }
        catch(Exception error) { _failed++;Console.Error.WriteLine("FAIL "+name+": "+error); }
    }
    private static void Check(bool condition) { if(!condition)throw new InvalidOperationException("Assertion failed"); }
    private static void Equal(float expected,float actual) { if(Math.Abs(expected-actual)>.0001f)throw new InvalidOperationException($"Expected {expected}, got {actual}"); }
    private static float[] Draw(MapPerformance pose,MapCue cue,int tick,float music)
    {
        int count=pose.Draw(cue,tick,-593,0,1,music);
        return pose.Quads.Take(count*16).ToArray();
    }

    private static void ReplayProduction(string root)
    {
        Run("production-artwork-and-registered-rooms",()=>{
            string dir=Path.Combine(root,"data","environment","foreground");
            byte[] png=File.ReadAllBytes(Path.Combine(dir,"atlas.png"));
            string digest=Convert.ToHexString(SHA256.HashData(png));
            var atlas=JsonNode.Parse(File.ReadAllText(Path.Combine(dir,"atlas.json")));
            Check(string.Equals(digest,(string)atlas["sha256"],StringComparison.OrdinalIgnoreCase));
            int width=(int)atlas["width"],height=(int)atlas["height"];
            var pieces=new Dictionary<string,MapForegroundStrip[]>(StringComparer.Ordinal);
            var cuts=new Dictionary<string,int>(StringComparer.Ordinal);
            foreach(var property in (JsonObject)atlas["sprites"]) {
                int[] box=property.Value["box"].AsArray().Select(n=>(int)n).ToArray();
                var parts=property.Value["slices"].AsArray();
                var strips=new MapForegroundStrip[parts.Count];
                for(int i=0;i<parts.Count;i++) {
                    int[] s=parts[i].AsArray().Select(n=>(int)n).ToArray();
                    strips[i]=new((s[0]+s[2]*.5f)/box[2]-.5f,(s[1]+s[3]*.5f)/box[3]-.5f,
                        (float)s[2]/box[2],(float)s[3]/box[3],(float)(box[0]+s[0])/width,(float)(box[1]+s[1])/height,
                        (float)s[2]/width,(float)s[3]/height);
                }
                pieces.Add(property.Key,strips);cuts.Add(property.Key,parts.Count);
            }
            string source=File.ReadAllText(Path.Combine(dir,"catalog.json"));
            var catalog=MapForegroundCatalog.Parse(source,digest,cuts);
            // Replay every authored static room, including future data-only additions.
            // Center the first item so off-camera placement cannot hide a broken binding.
            foreach(var room in JsonNode.Parse(source)["rooms"].AsArray()) {
                var cue=new MapCue((string)room["profile"],(string)room["stage"],(int)room["room"],
                    (string)room["url"],9,0,0,0,false);
                var profile=catalog.Resolve(cue.Profile,cue.Stage,cue.Room,cue.Url,1);
                Check(profile!=null);
                if(profile.Template!="static")continue;
                var first=profile.Items[0];
                var pose=new MapPerformance(pieces,catalog);
                int count=pose.Draw(cue,0,512-first.X,288-first.Y,1,0);
                Check(count>0 && count<=MapPerformance.Limit);
                Check(pose.Quads.Take(count*16).All(float.IsFinite));
            }
            var cues=new[]{
                new MapCue("concert","摇滚公园",4,"flashswf/backgrounds/gk15_5_BG.swf",9,1,100,7,false),
                new MapCue("riot","堕落城的骚动",0,"flashswf/backgrounds/gk15_5_BG.swf",9,1,100,7,false),
                new MapCue("overpass","深入禁区",3,"flashswf/backgrounds/deep-zone/gk24_dz_4_BG.swf",9,1,100,7,false)
            };
            foreach(var cue in cues) {
                Check(catalog.Resolve(cue.Profile,cue.Stage,cue.Room,cue.Url,1)!=null);
                var pose=new MapPerformance(pieces,catalog);
                Check(pose.Draw(cue,99,0,0,1,0)==0);
                foreach(float zoom in new[]{.5f,1f,1.5f,2f})for(int i=0;i<40;i++) {
                    int count=pose.Draw(cue,110+i,-i*24,-130,zoom,.85f);
                    Check(count>0 && count<MapPerformance.Limit);
                    Check(pose.Quads.Take(count*16).All(float.IsFinite));
                }
                pose=new MapPerformance(pieces,catalog);
                var frozen=Draw(pose,cue,190,.73f);
                Check(frozen.Length>0 && frozen.SequenceEqual(Draw(pose,cue,190,0)));
                Draw(pose,cue with { Ended=true },200,0);
                Check(Draw(pose,cue with { Ended=true },240,0).Length==0);
            }
            // The camera can touch each boundary independently. Replay the native
            // pose calculation at top, bottom and intermediate positions.
            var overhead=JsonNode.Parse(File.ReadAllText(Path.Combine(dir,"migration.json")))["mounts"].AsArray();
            foreach(var room in JsonNode.Parse(source)["rooms"].AsArray()) {
                var cue=new MapCue((string)room["profile"],(string)room["stage"],(int)room["room"],
                    (string)room["url"],9,1,0,7,false);
                var profile=catalog.Resolve(cue.Profile,cue.Stage,cue.Room,cue.Url,1);
                var pose=new MapPerformance(pieces,catalog);
                var mounts=overhead.Where(m=>(string)m["profile"]==cue.Profile).ToArray();
                foreach(float z in new[]{.2f,.5f,.8f,1f,1.25f,1.5f,2f,3f,5f})
                foreach(float pan in new[]{0,.25f,.5f,.75f,1})
                foreach(float tilt in new[]{0,.5f,1}) {
                    float x=Math.Min(0,1024-1800*z)*pan, y=Math.Min(0,576-800*z)*tilt;
                    foreach(var mount in mounts) {
                        var item=profile.Items.Single(item=>item.Layer==(int)mount["layer"]);
                        var projected=item.Project(x,y,z);
                        Check(projected.Y-projected.Height*.5f<=-(float)mount["margin"]+.01f);
                    }
                    int count=pose.Draw(cue,142,x,y,z,.75f);
                    Check(count<=MapPerformance.Limit && pose.Quads.Take(16*count).All(float.IsFinite));
                    if(profile.Template!="static")Check(count>0 && count<MapPerformance.Limit);
                    if(profile.Template is "concert" or "riot") {
                        var rail=pieces["truss"][0];
                        float edge=0;
                        for(int i=0;i<count*16;i+=16) {
                            if(pose.Quads[i+8]!=rail.U || pose.Quads[i+9]!=rail.V)continue;
                            Check(pose.Quads[i]-pose.Quads[i+2]/2<=edge+.01f);
                            edge=Math.Max(edge,pose.Quads[i]+pose.Quads[i+2]/2);
                        }
                        Check(edge>=1024);
                    }
                }
                Console.WriteLine($"PASS {profile.Template} camera sweep (135 poses, {mounts.Length} top mounts)");
            }
            float[] Signals(MapCue first,MapCue next,float music=.4f) {
                var pose=new MapPerformance(pieces,catalog);
                Draw(pose,first,150,0);
                return Draw(pose,next,160,music);
            }
            Check(!Signals(cues[0],cues[0]).SequenceEqual(Signals(cues[0],cues[0] with { Members=4 })));
            Check(!Signals(cues[0],cues[0],0).SequenceEqual(Signals(cues[0],cues[0],1)));
            Check(Signals(cues[1],cues[1]).SequenceEqual(Signals(cues[1],cues[1] with { Members=4 })));
            Check(!Signals(cues[1],cues[1]).SequenceEqual(Signals(cues[1],cues[1] with { Wave=2,Started=159 })));
            // A new authored id can reuse a specialized template without adding code.
            var alias=JsonNode.Parse(source).AsObject();
            var original=alias["profiles"].AsArray().First(p=>(string)p["id"]=="concert").DeepClone();
            original["id"]="concert-reused";alias["profiles"].AsArray().Add(original);
            alias["rooms"].AsArray().Add(new JsonObject {
                ["stage"]="another-concert",["room"]=0,["url"]=cues[0].Url,["profile"]="concert-reused"
            });
            var expanded=MapForegroundCatalog.Parse(alias.ToJsonString(),digest,cuts);
            var existing=Draw(new MapPerformance(pieces,expanded),cues[0],190,.73f);
            var reused=Draw(new MapPerformance(pieces,expanded),cues[0] with { Profile="concert-reused",Stage="another-concert",Room=0 },190,.73f);
            Check(existing.SequenceEqual(reused));
            Check(catalog.Resolve("concert","堕落城的骚动",0,cues[0].Url,1)==null);
        });
    }
}
