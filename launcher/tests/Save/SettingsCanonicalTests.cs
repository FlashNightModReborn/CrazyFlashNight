using System;
using System.Linq;
using System.Text;
using CF7Launcher.Save;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Save
{
    public class SettingsCanonicalTests
    {
        internal static (JObject settings,JArray keys) Vector()
        {
            long[] s={42,55,1,1,1,1,12,1,0,1,1,0,0,1};
            long[] k={87,83,65,68,74,75,82,49,50,51,52,53,54,55,56,57,48,32,85,73,79,80,76,72,71,67,66,78,77,47,69,70,18,81,16,17};
            var settings=new JObject(); var keys=new JArray();
            for(int i=0;i<14;i++)settings[SettingsCanonicalSchema.Settings[i]]=SettingsCanonicalSchema.BooleanIndexes.Contains(i)
                ? new JValue(s[i]==1) : i==6 ? new JValue(s[i]/10.0) : i==13 ? new JValue(SettingsCanonicalSchema.PlayModes[s[i]]) : new JValue(s[i]);
            for(int i=0;i<36;i++)keys.Add(new JObject { ["id"]=SettingsCanonicalSchema.KeyIds[i],["keyCode"]=k[i] });
            return (settings,keys);
        }
        internal static JObject LiveCapabilities()=>new() {
            ["settingsProtocolVersions"]=new JArray(SettingsCanonicalSchema.Protocol),
            ["settingsCanonicalSchema"]=SettingsCanonicalSchema.CanonicalSchema,
            ["settingsReceiptSchema"]=SettingsCanonicalSchema.ReceiptSchema,
            ["settingsDigestSchema"]=SettingsCanonicalSchema.DigestSchema,
            ["settingsKeySchema"]=SettingsCanonicalSchema.KeySchema,
            ["settingsContractFingerprint"]=SettingsCanonicalSchema.ContractFingerprint };
        [Fact] public void LiveHandshakeRequiresExactCapabilitiesIndependentlyOfColdReceiptSupport()
        {
            Assert.True(SettingsCanonical.SupportsLiveProtocol(LiveCapabilities()));
            Assert.False(SettingsCanonical.SupportsLiveProtocol(null));
            Assert.False(SettingsCanonical.SupportsLiveProtocol(new JObject()));
            foreach(var field in LiveCapabilities().Properties().Select(p=>p.Name)) {
                var missing=LiveCapabilities();missing.Remove(field);
                Assert.False(SettingsCanonical.SupportsLiveProtocol(missing));
            }
            var old=LiveCapabilities();old["settingsCanonicalSchema"]=1;
            Assert.False(SettingsCanonical.SupportsLiveProtocol(old));
            var drift=LiveCapabilities();drift["settingsContractFingerprint"]=new string('0',64);
            Assert.False(SettingsCanonical.SupportsLiveProtocol(drift));
            var legacy=Vector();Assert.True(SettingsCanonical.TryEncode(legacy.settings,legacy.keys,true,out _));
        }
        [Theory]
        [InlineData("settingsCanonicalSchema")][InlineData("settingsReceiptSchema")]
        [InlineData("settingsDigestSchema")][InlineData("settingsKeySchema")]
        public void LiveCapabilityRejectsFutureAndNonIntegerSchemas(string field)
        {
            var p=LiveCapabilities();p[field]=99;Assert.False(SettingsCanonical.SupportsLiveProtocol(p));
            p=LiveCapabilities();p[field]=new JValue((double)p[field]);Assert.False(SettingsCanonical.SupportsLiveProtocol(p));
            p=LiveCapabilities();p[field]=p[field].ToString();Assert.False(SettingsCanonical.SupportsLiveProtocol(p));
        }
        [Theory][InlineData("[]")][InlineData("[1]")][InlineData("[2,2]")]
        [InlineData("[2,3]")][InlineData("[2.0]")][InlineData("[\"2\"]")][InlineData("null")]
        public void LiveCapabilityRejectsMalformedAndUnsupportedVersionSets(string json)
        {
            var p=LiveCapabilities();p["settingsProtocolVersions"]=JToken.Parse(json);
            Assert.False(SettingsCanonical.SupportsLiveProtocol(p));
        }
        [Fact] public void FixedPayloadAndMutationMatchIndependentPublishedVectors()
        {
            var v=Vector(); Assert.True(SettingsCanonical.TryEncode(v.settings,v.keys,false,out var canonical));
            Assert.Equal(342,Encoding.UTF8.GetByteCount(canonical));
            string digest=SettingsCanonical.Digest(canonical);
            Assert.Equal("4fb6357741c1110d8f82c10b1e0c93e09359d1a84e5b81cea42e070d5fdaa13a",digest);
            Assert.Equal("af8bc4415f182363388034e249e8299b8da9534310912787fccb136b8953f31f",
                SettingsCanonical.MutationDigest("ctx.demo","owner.demo","vm.2","op.1","base.7",7,digest));
        }
        [Fact] public void GrowthPolicyUsesExplicitV2BytesAndPreservesLegacyReceiptBytes()
        {
            var v=Vector(); Assert.True(SettingsCanonical.TryEncode(v.settings,v.keys,false,out var legacy));
            v.settings["levelUpPolicy"]="immediate";
            Assert.True(SettingsCanonical.TryEncode(v.settings,v.keys,false,out var immediate));
            Assert.StartsWith("cf7.settings.payload.v2|",immediate); Assert.Contains("|s14=0|",immediate);
            Assert.Equal(348,Encoding.UTF8.GetByteCount(immediate));
            Assert.Equal("5a6af13a43cbe17bf657d05bca8627a3177dfada30718793d02f2af0474f2e01",SettingsCanonical.Digest(immediate));
            Assert.NotEqual(SettingsCanonical.Digest(legacy),SettingsCanonical.Digest(immediate));
            v.settings["levelUpPolicy"]="transition";
            Assert.True(SettingsCanonical.TryEncode(v.settings,v.keys,false,out var deferred));
            Assert.Contains("|s14=1|",deferred); Assert.NotEqual(immediate,deferred);
            Assert.Equal("e096d9854dacfed95af81446e5ba775471320d3267380bb80772f34315b865c2",SettingsCanonical.Digest(deferred));
            v.settings.Remove("levelUpPolicy");
            Assert.True(SettingsCanonical.TryEncode(v.settings,v.keys,false,out var readBack)); Assert.Equal(legacy,readBack);
        }
        [Theory][InlineData("\"deferred\"")][InlineData("1")][InlineData("null")][InlineData("true")]
        public void GrowthPolicyRejectsUnknownValuesWithoutCanonicalFallback(string json)
        {
            var v=Vector(); v.settings["levelUpPolicy"]=JToken.Parse(json);
            Assert.False(SettingsCanonical.TryEncode(v.settings,v.keys,false,out _));
            Assert.False(SettingsCanonical.TryEncode(v.settings,v.keys,true,out _));
        }
        [Theory][InlineData(1.24)][InlineData(1.25)][InlineData(0.49)][InlineData(3.01)]
        public void EncoderNeverRoundsOrClampsRawZoom(double value)
        {
            var v=Vector(); v.settings["basicZoomScale"]=value;
            Assert.False(SettingsCanonical.TryEncode(v.settings,v.keys,true,out _));
        }
        [Fact] public void AmfNumbersAcceptExactIntegerValuesButWireNumbersStayStrict()
        {
            var v=Vector(); v.settings["setGlobalVolume"]=42.0; v.keys[0]["keyCode"]=87.0;
            Assert.True(SettingsCanonical.TryEncode(v.settings,v.keys,true,out _));
            Assert.False(SettingsCanonical.TryEncode(v.settings,v.keys,false,out _));
            v.keys[0]["keyCode"]=87.5; Assert.False(SettingsCanonical.TryEncode(v.settings,v.keys,true,out _));
        }
        [Theory][InlineData("1")][InlineData("\"true\"")][InlineData("null")]
        public void CanonicalBooleanCannotBeNormalizedFromAnotherType(string text)
        {
            var v=Vector(); v.settings["是否阴影"]=JToken.Parse(text);
            Assert.False(SettingsCanonical.TryEncode(v.settings,v.keys,true,out _));
        }
        [Fact] public void KeysCannotBeReorderedOrDuplicatedToManufactureAMatch()
        {
            var v=Vector(); var first=v.keys[0]; v.keys[0]=v.keys[1]; v.keys[1]=first;
            Assert.False(SettingsCanonical.TryEncode(v.settings,v.keys,true,out _));
            v=Vector(); v.keys[1]["keyCode"]=v.keys[0]["keyCode"];
            Assert.False(SettingsCanonical.TryEncode(v.settings,v.keys,true,out _));
        }
        [Fact] public void OpaqueIdentityRejectsTrailingNewlineAndUnsafeRevision()
        {
            Assert.False(SettingsCanonical.IsOpaque("op.1\n"));
            Assert.False(SettingsCanonical.IsDigest(new string('a',64)+"\n"));
            Assert.Throws<ArgumentException>(()=>SettingsCanonical.MutationDigest("ctx","owner","vm","op","state",
                SettingsCanonical.MaxSafeInteger+1,new string('a',64)));
        }
    }
}
