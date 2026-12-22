using System;
using System.IO;
using System.Linq;
using System.Xml.Linq;
using CF7Launcher.Guardian.WorldCompositor;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Launcher.Tests.Guardian;

public class MapForegroundTests
{
    private static string Root() {
        var d=new DirectoryInfo(AppContext.BaseDirectory);
        while(d!=null && !File.Exists(Path.Combine(d.FullName,"data","environment","stage_environment.xml")))d=d.Parent;
        Assert.NotNull(d);
        return d.FullName;
    }
    private static JObject Cue(string profile,string stage,int room,string url) => new() {
        ["profile"]=profile,["stage"]=stage,["url"]=url,["room"]=room,["epoch"]=9,
        ["started"]=100,["wave"]=1,["members"]=7,["ended"]=false
    };

    [Theory]
    [InlineData("基地车库","摇滚公园",4,"concert")]
    [InlineData("副本任务","堕落城的骚动",0,"riot")]
    [InlineData("地下2层","深入禁区",3,"overpass")]
    public void OnlyAuthoredRoomsProduceBoundedPoses(string folder,string name,int room,string style)
    {
        var stage=XDocument.Load(Path.Combine(Root(),"data","stages",folder,name+".xml"));
        var basic=stage.Root.Elements("SubStage").ElementAt(room).Element("BasicInformation");
        Assert.Equal(style,basic.Element("Foreground").Value);
        Assert.Single(basic.Elements("Foreground"));
        var token=Cue(style,name,room,basic.Element("Background").Value);
        var cue=MapCue.Read(token);
        Assert.NotNull(cue);
        var art=new MapArtwork(Root());
        var p=new MapPerformance(art.Pieces,art.Catalog);
        Assert.Equal(0,p.Draw(cue,99,0,0,1,1));
        foreach(float z in new[]{.5f,1f,1.5f,2f})
        for(int i=0;i<40;i++){
            int n=p.Draw(cue,110+i,-i*24,-130,z,.85f);
            Assert.InRange(n,1,MapPerformance.Limit-1);
            Assert.All(p.Quads.Take(16*n),v=>Assert.True(float.IsFinite(v)));
        }
        p.Draw(cue with { Ended=true },200,-200,0,1,0);
        Assert.Equal(0,p.Draw(cue with { Ended=true },240,-200,0,1,0));
        token["stage"]="another";
        Assert.Equal(0,p.Draw(MapCue.Read(token),250,0,0,1,0));
    }

    [Fact] public void InvalidHintsDoNotBecomeAConcertOnASharedBackground()
    {
        var art=new MapArtwork(Root());
        bool Selected(JObject value) {
            var parsed=MapCue.Read(value);
            return parsed!=null && art.Catalog.Resolve(parsed.Profile,parsed.Stage,parsed.Room,parsed.Url,parsed.Wave)!=null;
        }
        var token=Cue("concert","堕落城的骚动",0,"flashswf/backgrounds/gk15_5_BG.swf");
        Assert.False(Selected(token));
        token["profile"]="riot";
        Assert.True(Selected(token));
        token["wave"]=0;Assert.False(Selected(token));
        token["wave"]=1;token["epoch"]=-1;Assert.Null(MapCue.Read(token));
        token["epoch"]=1;token["room"]=1025;Assert.Null(MapCue.Read(token));
        token["room"]=0;token["url"]="gk15_5_BG.swf";Assert.Null(MapCue.Read(token));
        Assert.Null(MapCue.Read(null));
    }

    [Fact] public void SameLogicalTickFreezesMotionAndAudioEnvelope()
    {
        var band=MapCue.Read(Cue("concert","摇滚公园",4,"flashswf/backgrounds/gk15_5_BG.swf"));
        var art=new MapArtwork(Root());
        var p=new MapPerformance(art.Pieces,art.Catalog);
        float[] At(int tick,float level) {
            var count=p.Draw(band,tick,-593,0,1,level);
            return p.Quads.Take(16*count).ToArray();
        }
        var first=At(190,.73f);
        Assert.NotEmpty(first);
        Assert.Equal(first,At(190,0));
        Assert.False(first.SequenceEqual(At(191,0)));
    }

    [Fact] public void SharedVenueRespondsToTheCorrectSignals()
    {
        var art=new MapArtwork(Root());
        const string venue="flashswf/backgrounds/gk15_5_BG.swf";
        var band=MapCue.Read(Cue("concert","摇滚公园",4,venue));
        var riot=MapCue.Read(Cue("riot","堕落城的骚动",0,venue));
        float[] Frame(MapCue initial,MapCue next,float level=.4f) {
            var p=new MapPerformance(art.Pieces,art.Catalog);
            p.Draw(initial,150,-593,0,1,0);
            int count=p.Draw(next,160,-593,0,1,level);
            return p.Quads.Take(16*count).ToArray();
        }
        Assert.False(Frame(band,band).SequenceEqual(Frame(band,band with { Members=4 })));
        Assert.False(Frame(band,band,0).SequenceEqual(Frame(band,band,1)));
        Assert.Equal(Frame(riot,riot),Frame(riot,riot with { Members=4 }));
        Assert.False(Frame(riot,riot).SequenceEqual(Frame(riot,riot with { Wave=2,Started=159 })));
    }

    [Fact] public void MissingCatalogAndCorruptAtlasAreRejectedBeforeNativeUpload()
    {
        string temporary=Path.Combine(Path.GetTempPath(),"cf7-foreground-"+Guid.NewGuid().ToString("N"));
        string assets=Path.Combine(temporary,"data","environment","foreground");
        Directory.CreateDirectory(assets);
        try {
            string source=Path.Combine(Root(),"data","environment","foreground");
            File.Copy(Path.Combine(source,"atlas.json"),Path.Combine(assets,"atlas.json"));
            File.Copy(Path.Combine(source,"atlas.png"),Path.Combine(assets,"atlas.png"));
            Assert.Throws<FileNotFoundException>(()=>new MapArtwork(temporary));
            File.Copy(Path.Combine(source,"catalog.json"),Path.Combine(assets,"catalog.json"));
            File.WriteAllBytes(Path.Combine(assets,"atlas.png"),new byte[]{1,2,3});
            Assert.Throws<InvalidDataException>(()=>new MapArtwork(temporary));
        } finally { Directory.Delete(temporary,true); }
    }
}
