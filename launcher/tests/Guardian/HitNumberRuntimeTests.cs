using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using CF7Launcher.Guardian.HitNumbers;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public sealed class HitNumberRuntimeTests
    {
        [Fact]
        public void IdleAndDisabledFramesPublishNothingAfterInitialReset()
        {
            double now = 1.0;
            var runtime = new HitNumberRuntime(() => now);

            Assert.Null(runtime.ProcessFrame("0|0|1", null));
            HitNumberRuntimeSnapshot reset = runtime.Configure(
                new HitNumberRuntimeOptions(HitNumberDisplayMode.Off, 24));

            Assert.True(reset.IsReset);
            Assert.Equal(HitNumberDisplayMode.Off, reset.Mode);
            Assert.Null(runtime.ProcessFrame("10|20|1.2", Entry("disabled", 1)));
            Assert.Equal(0, runtime.StoredSegmentCountForTests);
        }

        [Fact]
        public void ExpiryPublishesExactlyOneDismissSnapshot()
        {
            double now = 1.0;
            var runtime = new HitNumberRuntime(() => now);

            HitNumberRuntimeSnapshot visible = runtime.ProcessFrame(
                "0|0|1",
                Entry("burst", 1));
            Assert.NotNull(visible);
            Assert.False(visible.IsReset);

            now += HitNumberLayoutEngine.DefaultLifetimeSeconds + 0.01;
            HitNumberRuntimeSnapshot dismiss = runtime.ProcessFrame("0|0|1", null);
            Assert.NotNull(dismiss);
            Assert.False(dismiss.IsReset);
            Assert.True(dismiss.IsDismiss);
            Assert.Null(runtime.ProcessFrame("0|0|1", null));
        }

        [Fact]
        public void BalancedWorldProjectionAndExactLedgerHaveIndependentLifetimes()
        {
            double now = 2.0;
            var runtime = new HitNumberRuntime(() => now);
            string payload = Entry("linked", 2, 100) + ";" + Entry("linked", 2, 120);

            HitNumberRuntimeSnapshot normal = runtime.ProcessFrame("0|0|1", payload);
            Assert.Single(normal.Frame.WorldRows);
            Assert.Equal(2, runtime.StoredSegmentCountForTests);
            Assert.Equal(2, runtime.LedgerSegmentCountForTests);

            now += HitNumberLayoutEngine.DefaultLifetimeSeconds + 0.01;
            Assert.True(runtime.ProcessFrame("0|0|1", null).IsDismiss);
            JObject ledger = runtime.BuildLedgerPage(0, 24);
            JObject burst = Assert.IsType<JObject>(Assert.Single((JArray)ledger["bursts"]));
            Assert.Equal(220L, burst.Value<long>("totalDamage"));
            Assert.Equal(2, burst.Value<int>("hitCount"));
            Assert.Equal(2, ((JArray)burst["segments"]).Count);
        }

        [Fact]
        public void DetailModeFiniteWorldProjectionDoesNotTruncateExactSettingsLedger()
        {
            double now = 2.0;
            var runtime = new HitNumberRuntime(() => now);
            runtime.Configure(new HitNumberRuntimeOptions(HitNumberDisplayMode.Detail, 1));
            string payload = Entry("old", 2, 100) + ";" + Entry("old", 2, 120) + ";" +
                Entry("new", 2, 140) + ";" + Entry("new", 2, 160);

            HitNumberRuntimeSnapshot normal = runtime.ProcessFrame("0|0|1", payload);
            Assert.Single(normal.Frame.WorldRows);
            Assert.Equal(2, normal.Frame.WorldSegmentOmittedCount);

            JObject ledger = runtime.BuildLedgerPage(0, 24);
            Assert.Equal(2, ledger.Value<int>("totalBursts"));
            Assert.Equal(4, ledger.Value<int>("retainedSegments"));
            Assert.Equal(4, ((JArray)ledger["bursts"])
                .Sum(token => ((JArray)token["segments"]).Count));
        }

        [Theory]
        [InlineData("balanced", 1)]
        [InlineData("detail", 2)]
        [InlineData("classic", 3)]
        [InlineData("total", 4)]
        [InlineData("off", 0)]
        [InlineData("unknown", 1)]
        public void PreferencesResolveAllSupportedModes(
            string value,
            int expectedValue)
        {
            Assert.Equal((HitNumberDisplayMode)expectedValue,
                HitNumberRuntimeOptions.FromPreferences(value, 24).Mode);
        }

        [Fact]
        public void TotalModeKeepsOneScalarEntryForContinuousHitsOnOneTarget()
        {
            double now = 0.0;
            var runtime = new HitNumberRuntime(() => now);
            runtime.Configure(new HitNumberRuntimeOptions(HitNumberDisplayMode.Total, 24));

            HitNumberRuntimeSnapshot latest = null;
            for (int frame = 0; frame < 240; frame++)
            {
                latest = runtime.ProcessFrame("0|0|1",
                    Entry("shot-" + frame, 2, 10) + ";" +
                    Entry("shot-" + frame, 2, 11));
                now += 1.0 / 60.0;
            }

            HitNumberBurstRow row = Assert.Single(latest.Frame.WorldRows);
            Assert.Equal(480, row.HitCount);
            Assert.Equal(5040L, row.TotalDamage);
            Assert.Equal(1, runtime.TotalTargetCountForTests);
            Assert.InRange(runtime.StoredSegmentCountForTests, 120, 132);
        }

        [Fact]
        public void TotalAccumulatorPrunesHistoricalTargetsWhileBalancedModeRuns()
        {
            double now = 0.0;
            var runtime = new HitNumberRuntime(() => now);

            for (int i = 0; i < 40; i++)
            {
                runtime.ProcessFrame(
                    "0|0|1",
                    Entry("burst-" + i, 1, 100, "target-" + i));
                now += HitNumberTotalAccumulator.LifetimeSeconds + 0.01;
            }

            Assert.Equal(HitNumberDisplayMode.Balanced, runtime.Options.Mode);
            Assert.Equal(1, runtime.TotalTargetCountForTests);
        }

        [Fact]
        public void BalancedAccumulatorPrunesHistoricalTargetsWhileTotalModeRuns()
        {
            double now = 0.0;
            var runtime = new HitNumberRuntime(() => now);
            runtime.Configure(new HitNumberRuntimeOptions(HitNumberDisplayMode.Total, 24));

            for (int i = 0; i < 40; i++)
            {
                runtime.ProcessFrame(
                    "0|0|1",
                    Entry("burst-" + i, 1, 100, "target-" + i));
                now += HitNumberBalancedAccumulator.LifetimeSeconds + 0.02;
            }

            Assert.Equal(HitNumberDisplayMode.Total, runtime.Options.Mode);
            Assert.Equal(1, runtime.BalancedTargetCountForTests);
        }

        [Fact]
        public void TotalModeEmptyTargetMissFlashAppearsWithoutPollutingTotalsAndSurvivesIndependentHit()
        {
            double now = 1.0;
            var runtime = new HitNumberRuntime(() => now);
            runtime.Configure(new HitNumberRuntimeOptions(HitNumberDisplayMode.Total, 24));

            // packed = isMiss(512) | fontSize(24<<10 = 24576) = 25088
            HitNumberRuntimeSnapshot missSnap = runtime.ProcessFrame(
                "0|0|1",
                "0|512|330|25088|||0|0|evader|m1|1");
            Assert.NotNull(missSnap);
            Assert.Equal(0, runtime.TotalTargetCountForTests);
            HitNumberPaintItem missItem = Assert.Single(missSnap.Frame.Items);
            Assert.True(HitNumberPacking.IsMiss(missItem.Packed));
            Assert.Equal("#miss", missItem.SourceBurstId);
            Assert.True(Assert.Single(missSnap.Frame.WorldRows).SuppressTargetAnchor);

            // 另一发的有效命中不撤销这次已结算的闪避。
            now += 0.10;
            HitNumberRuntimeSnapshot hitSnap = runtime.ProcessFrame(
                "0|0|1",
                Entry("h1", 1, 240, "evader"));
            Assert.Equal(1, runtime.TotalTargetCountForTests);
            Assert.Equal(2,hitSnap.Frame.Items.Count);
            HitNumberPaintItem hitItem = Assert.Single(hitSnap.Frame.Items, p => !HitNumberPacking.IsMiss(p.Packed));
            Assert.False(HitNumberPacking.IsMiss(hitItem.Packed));
            Assert.Equal(240, hitItem.Value);
        }

        private static string Miss(string burst, string target = "boss", int expected = 1, int x = 512, int y = 330) =>
            $"0|{x}|{y}|25088|||0|0|{target}|{burst}|{expected}";

        [Theory]
        [InlineData("total", 1.433)]
        [InlineData("balanced", 0.200)]
        public void IndependentMissDoesNotChangeDamageOrRefreshItsLifetime(string mode, double delay)
        {
            double now = 80;
            var options = HitNumberRuntimeOptions.FromPreferences(mode, 24);
            var runtime = new HitNumberRuntime(() => now);
            runtime.Configure(options);
            runtime.ProcessFrame("0|0|1", Entry("a",1,354));
            now += 0.076;
            runtime.ProcessFrame(null, Entry("b",1,349));
            double lastHit = now;
            now += delay;
            var before = runtime.ProcessFrame(null, null).Frame;
            var original = Assert.Single(before.WorldRows);
            var after = runtime.ProcessFrame(null, Miss("c")).Frame;
            Assert.Equal(2, after.WorldRows.Count);
            var hit = Assert.Single(after.WorldRows, r => r.HitCount > 0);
            Assert.Equal(703, hit.TotalDamage);
            Assert.Equal(2, hit.HitCount);
            Assert.Equal(original.Bounds, hit.Bounds);
            Assert.Equal(original.Alpha, hit.Alpha);
            Assert.Equal(lastHit, hit.LastArrivalSeconds);
            var cue = Assert.Single(after.WorldRows, r => r.SuppressTargetAnchor);
            Assert.False(hit.Bounds.IntersectsWith(cue.Bounds));
            var miss = Assert.Single(after.Items, p => HitNumberPacking.IsMiss(p.Packed));
            Assert.Equal(0, miss.HitCount);
            Assert.Equal(0, miss.Value);
            Assert.Equal(3, runtime.LedgerSegmentCountForTests);
            var evidence = Environment.GetEnvironmentVariable("CF7_EVIDENCE_ROOT");
            if (!string.IsNullOrWhiteSpace(evidence))
            {
                System.IO.Directory.CreateDirectory(evidence);
                using var canvas = new Bitmap(1024,576,PixelFormat.Format32bppPArgb);
                using var graphics = Graphics.FromImage(canvas);
                graphics.Clear(Color.FromArgb(37,44,51));
                using var painter = new HitNumberPainter();
                using var scene = new HitNumberScenePainter();
                scene.DrawWorldRows(graphics,new RectangleF(0,0,1024,576),after.WorldRows,options.Mode);
                painter.Paint(graphics,after.Items,new HitNumberPaintContext(new RectangleF(0,0,1024,576)));
                using var crop = canvas.Clone(new Rectangle(340,195,344,196),canvas.PixelFormat);
                crop.Save(System.IO.Path.Combine(evidence,mode+"-miss.png"),ImageFormat.Png);
            }
            if (mode == "total")
            {
                now = lastHit + HitNumberTotalAccumulator.LifetimeSeconds + 0.01;
                Assert.True(HitNumberPacking.IsMiss(Assert.Single(runtime.ProcessFrame(null,null).Frame.Items).Packed));
                Assert.Equal(0,runtime.TotalTargetCountForTests);
            }
            now = lastHit + delay + HitNumberMissProjection.LifetimeSeconds + 0.01;
            var final = runtime.ProcessFrame(null,null);
            Assert.True(final == null || final.IsDismiss || !final.Frame.Items.Any(p => HitNumberPacking.IsMiss(p.Packed)));
        }

        [Theory]
        [InlineData("total")]
        [InlineData("balanced")]
        public void MixedBurstIsNotAWholeMissAndCannotCancelAnotherAttack(string mode)
        {
            double now = 1;
            var runtime = new HitNumberRuntime(() => now);
            runtime.Configure(HitNumberRuntimeOptions.FromPreferences(mode,24));
            var first = runtime.ProcessFrame("0|0|1",
                Miss("A","boss",2)+";"+Entry("A",2,200)+";"+Entry("B",2,0)+";"+Miss("B","boss",2));
            Assert.DoesNotContain(first.Frame.Items, item => HitNumberPacking.IsMiss(item.Packed));
            now += 0.08;
            runtime.ProcessFrame(null,Miss("independent")+";"+Miss("late","boss",2));
            now += 0.04;
            var next = runtime.ProcessFrame(null,Entry("late",2,125)+";"+Miss("late","other",1,795));
            var kept = Assert.Single(next.Frame.WorldRows, row => row.TargetId=="boss" && row.SuppressTargetAnchor);
            Assert.Equal(1.08,kept.LastArrivalSeconds,5);
            Assert.Contains(next.Frame.WorldRows,row => row.TargetId=="other" && row.SuppressTargetAnchor);
            Assert.Equal(8,runtime.LedgerSegmentCountForTests);
            Assert.Equal(325,next.Frame.WorldRows.Sum(r=>r.TotalDamage));
        }

        [Fact]
        public void RapidMissesCoalesceAndRespectScreenLimitsModeChangesAndReset()
        {
            double now = 1;
            var runtime = new HitNumberRuntime(() => now);
            runtime.Configure(new HitNumberRuntimeOptions(HitNumberDisplayMode.Balanced,24));
            var burst = string.Join(";",Enumerable.Range(0,256).Select(i=>Miss("shot"+i)));
            var latest = runtime.ProcessFrame("0|0|1",burst);
            Assert.Single(latest.Frame.Items);
            Assert.Equal(256,runtime.LedgerSegmentCountForTests);
            Assert.Equal(0,runtime.BalancedTargetCountForTests);
            Assert.Equal(0,runtime.TotalTargetCountForTests);
            now += 0.41;
            runtime.ProcessFrame(null,Miss("again"));
            now += 0.41;
            Assert.Single(runtime.Configure(new HitNumberRuntimeOptions(HitNumberDisplayMode.Total,1)).Frame.Items);
            var hit = runtime.ProcessFrame(null,Entry("real",1));
            Assert.False(HitNumberPacking.IsMiss(Assert.Single(hit.Frame.Items).Packed));
            Assert.Equal(1,hit.Frame.WorldRowOmittedCount);
            var unlimited = runtime.Configure(new HitNumberRuntimeOptions(HitNumberDisplayMode.Total,0));
            Assert.Equal(2,unlimited.Frame.Items.Count);
            var edge = runtime.ProcessFrame(null,Miss("e","left",1,0,0)+";"+Miss("e","right",1,1023,575)+";"+Miss("x","hidden",1,-2000));
            Assert.DoesNotContain(edge.Frame.Items,p=>p.SourceTargetId=="hidden");
            Assert.Equal(4,edge.Frame.WorldRows.Count);
            foreach (var row in edge.Frame.WorldRows.Where(r=>r.SuppressTargetAnchor))
            {
                Assert.True(row.Bounds.Left>=4 && row.Bounds.Right<=1020);
                Assert.True(row.Bounds.Top>=4 && row.Bounds.Bottom<=572);
            }
            runtime.Reset();
            Assert.Null(runtime.ProcessFrame(null,null));
            var many = runtime.ProcessFrame(null,string.Join(";",Enumerable.Range(0,100).Select(i=>Miss("e","t"+i))));
            Assert.Equal(HitNumberMissProjection.MaximumTargets,many.Frame.Items.Count);
            runtime.Configure(new HitNumberRuntimeOptions(HitNumberDisplayMode.Off,0));
            Assert.Null(runtime.Configure(new HitNumberRuntimeOptions(HitNumberDisplayMode.Balanced,24)));
        }

        [Fact]
        public void ClassicModeUsesShortFlashLifetimeAndPublishesOneDismiss()
        {
            double now = 1.0;
            var runtime = new HitNumberRuntime(() => now);
            runtime.Configure(new HitNumberRuntimeOptions(HitNumberDisplayMode.Classic, 0));

            HitNumberRuntimeSnapshot visible = runtime.ProcessFrame(
                "0|0|1", Entry("classic", 1));
            Assert.Single(visible.Frame.Items);
            Assert.Equal(HitNumberLayoutCandidate.ClassicScatter, visible.Frame.Candidate);

            now += HitNumberLayoutEngine.ClassicLifetimeSeconds + 0.001;
            Assert.True(runtime.ProcessFrame("0|0|1", null).IsDismiss);
            Assert.Null(runtime.ProcessFrame("0|0|1", null));
        }

        [Fact]
        public void ParserClampsExpectedBurstGeometryWithoutDroppingRealSegments()
        {
            var parser = new HitNumberBatchParser();
            var destination = new List<HitNumberSegment>();
            int sequence = 0;

            int accepted = parser.ParseBatch(
                Entry("max", HitNumberRuntime.MaximumExpectedBurstHitCount) + ";" +
                Entry("too-large", HitNumberRuntime.MaximumExpectedBurstHitCount + 1),
                1.0,
                destination,
                ref sequence);

            Assert.Equal(2, accepted);
            Assert.Equal(0, parser.RejectedEntryCount);
            Assert.All(destination, segment => Assert.Equal(
                HitNumberRuntime.MaximumExpectedBurstHitCount,
                segment.ExpectedBurstHitCount));
        }

        [Fact]
        public void ExpiredPrefixCompactsWithoutHistoryProportionalBackingStorage()
        {
            double now = 0.0;
            var runtime = new HitNumberRuntime(() => now);
            var payload = new StringBuilder();
            int count = HitNumberRuntime.MaximumExpectedBurstHitCount;
            for (int i = 0; i < count; i++)
            {
                if (i > 0) payload.Append(';');
                payload.Append(Entry("old", count, 100 + i));
            }
            runtime.ProcessFrame("0|0|1", payload.ToString());

            now = 1.0;
            runtime.ProcessFrame("0|0|1", Entry("new", 1, 999));
            now = HitNumberLayoutEngine.DefaultLifetimeSeconds + 0.01;
            runtime.ProcessFrame("0|0|1", null);

            Assert.Equal(1, runtime.StoredSegmentCountForTests);
            Assert.Equal(1, runtime.BackingSegmentCountForTests);
        }

        [Fact]
        public void SustainedHighHitStreamRemainsBoundedByVisualLifetimeNotHistory()
        {
            const int frames = 2000;
            const int hitsPerFrame = 20;
            double now = 0.0;
            var runtime = new HitNumberRuntime(() => now);

            for (int frame = 0; frame < frames; frame++)
            {
                var payload = new StringBuilder();
                for (int hit = 0; hit < hitsPerFrame; hit++)
                {
                    if (hit > 0) payload.Append(';');
                    payload.Append(Entry(
                        "f" + frame + "h" + hit,
                        1,
                        100 + hit));
                }
                runtime.ProcessFrame("0|0|1", payload.ToString());
                now += 1.0 / 60.0;
            }

            // 1200 段/秒下只保留约 1.08 秒窗口；后备数组也会在过期前缀达到
            // 阈值后压实，不随累计 40,000 段线性增长。
            Assert.InRange(runtime.StoredSegmentCountForTests, 1200, 1320);
            Assert.InRange(runtime.BackingSegmentCountForTests, 1200, 5500);
        }

        [Fact]
        public void ConfigurationChangesAdvanceGenerationWithoutDiscardingLiveSegments()
        {
            double now = 2.0;
            var runtime = new HitNumberRuntime(() => now);
            HitNumberRuntimeSnapshot before = runtime.ProcessFrame(
                "0|0|1",
                Entry("burst", 1));

            HitNumberRuntimeSnapshot after = runtime.Configure(
                new HitNumberRuntimeOptions(HitNumberDisplayMode.Detail, 12));

            Assert.True(after.Generation > before.Generation);
            Assert.Equal(HitNumberDisplayMode.Detail, after.Mode);
            Assert.Single(after.Frame.WorldRows);
            Assert.Equal(1, runtime.StoredSegmentCountForTests);
        }

        private static string Entry(
            string burstId,
            int expectedHitCount,
            int damage = 100,
            string targetId = "boss")
        {
            return damage + "|512|330|28672|||0|0|" + targetId + "|" + burstId + "|" +
                expectedHitCount;
        }
    }

    public sealed class HitNumberTotalAccumulatorTests
    {
        [Fact]
        public void NewHitColorFlashesThenReturnsTowardDamageDominantColor()
        {
            var totals = new HitNumberTotalAccumulator();
            HitNumberSegment dominant = TotalSegment(1, 0.0, 100, 1);
            totals.AddRange(new[] { dominant }, 0, 1);
            totals.Snapshot(0.0);

            HitNumberSegment newest = TotalSegment(2, 0.01, 10, 6);
            totals.AddRange(new[] { newest }, 0, 1);
            HitNumberTotalEntry flash = Assert.Single(totals.Snapshot(0.01));

            Assert.Equal(1, flash.DominantColorId);
            Assert.Equal(0x00, flash.DisplayR);
            Assert.Equal(0x99, flash.DisplayG);
            Assert.Equal(0xFF, flash.DisplayB);
            Assert.Equal(100L, flash.DisplayDamage);
            Assert.Equal(1, flash.DisplayHitCount);

            HitNumberTotalEntry settled = Assert.Single(totals.Snapshot(0.51));
            Assert.True(settled.DisplayR > settled.DisplayB);
            Assert.True(settled.DisplayDamage > 100L);
            Assert.True(settled.DisplayHitCount > 1);
        }

        [Fact]
        public void LowContributionCriticalKeepsVisibleFloorInTotalAndBalancedModes()
        {
            HitNumberSegment critical = TotalSegment(1, 0.0, 10, 1);
            critical.Packed = HitNumberPacking.Create(64, false, 32, 1);
            HitNumberSegment regular = TotalSegment(2, 0.05, 1000, 1);
            HitNumberSegment latest = TotalSegment(3, 0.10, 1000, 1);
            var source = new[] { critical, regular, latest };
            var totals = new HitNumberTotalAccumulator();
            var balanced = new HitNumberBalancedAccumulator();
            totals.AddRange(source, 0, source.Length);
            balanced.AddRange(source, 0, source.Length);

            HitNumberTotalEntry total = Assert.Single(totals.Snapshot(1.0));
            HitNumberBalancedLane lane = Assert.Single(balanced.Snapshot(1.0));

            Assert.Equal(2010L, total.TotalDamage);
            Assert.Equal(64, HitNumberPacking.Flags(total.Packed) & 64);
            Assert.Equal('3', total.FlagScales[6]);
            Assert.Equal(64, lane.Flags & 64);
            Assert.Equal('3', lane.FlagScales[6]);
        }

        [Fact]
        public void MissDoesNotCreateOrRefreshTotalButLedgerCanRemainIndependent()
        {
            var totals = new HitNumberTotalAccumulator();
            HitNumberSegment miss = TotalSegment(1, 0.0, 0, 0);
            miss.Packed |= 1 << 9;
            totals.AddRange(new[] { miss }, 0, 1);
            Assert.Empty(totals.Snapshot(0.0));

            HitNumberSegment hit = TotalSegment(2, 0.1, 30, 2);
            totals.AddRange(new[] { hit }, 0, 1);
            miss.ArrivalSeconds = 0.2;
            totals.AddRange(new[] { miss }, 0, 1);
            HitNumberTotalEntry entry = Assert.Single(totals.Snapshot(0.2));

            Assert.Equal(30L, entry.TotalDamage);
            Assert.Equal(1, entry.HitCount);
            Assert.Equal(0.1, entry.LastArrivalSeconds, 6);
        }

        [Fact]
        public void HitDuringFadeWindowResumesExistingTotalInsteadOfResettingIt()
        {
            var totals = new HitNumberTotalAccumulator();
            totals.AddRange(new[] { TotalSegment(1, 0.0, 40, 1) }, 0, 1);
            totals.AddRange(new[] { TotalSegment(2, 1.30, 60, 2) }, 0, 1);

            HitNumberTotalEntry entry = Assert.Single(totals.Snapshot(1.30));
            Assert.Equal(100L, entry.TotalDamage);
            Assert.Equal(2, entry.HitCount);
        }

        private static HitNumberSegment TotalSegment(
            int sequence,
            double arrival,
            int damage,
            int colorId)
        {
            return new HitNumberSegment
            {
                Sequence = sequence,
                BurstId = "burst-" + sequence,
                ExpectedBurstHitCount = 1,
                TargetId = "boss",
                TargetX = 512,
                TargetY = 390,
                ArrivalSeconds = arrival,
                Damage = damage,
                Packed = HitNumberPacking.Create(0, false, 20, colorId)
            };
        }
    }

    public sealed class HitNumberLedgerStoreTests
    {
        [Fact]
        public void FixedRingDisclosesOverflowAndKeepsNewestExactSegments()
        {
            var store = new HitNumberLedgerStore();
            var source = new List<HitNumberSegment>(HitNumberLedgerStore.Capacity + 3);
            for (int i = 0; i < HitNumberLedgerStore.Capacity + 3; i++)
            {
                source.Add(new HitNumberSegment
                {
                    Sequence = i,
                    TargetId = "boss",
                    BurstId = "burst-" + i,
                    ExpectedBurstHitCount = 1,
                    ArrivalSeconds = i / 60.0,
                    Damage = i
                });
            }

            store.AddRange(source, 0, source.Count);
            JObject page = store.BuildPage(1000.0, 0, 2);

            Assert.Equal(HitNumberLedgerStore.Capacity, page.Value<int>("retainedSegments"));
            Assert.Equal(3L, page.Value<long>("droppedSegments"));
            Assert.True(page.Value<bool>("oldestBurstMayBePartial"));
            JArray bursts = (JArray)page["bursts"];
            Assert.Equal("burst-32770", bursts[0].Value<string>("burstId"));
            Assert.Equal("burst-32769", bursts[1].Value<string>("burstId"));
        }

        [Fact]
        public void ResetClearsRetainedAndDroppedCountsAndAdvancesGeneration()
        {
            var store = new HitNumberLedgerStore();
            store.AddRange(new[]
            {
                new HitNumberSegment
                {
                    Sequence = 1,
                    TargetId = "boss",
                    BurstId = "shot",
                    ExpectedBurstHitCount = 1,
                    Damage = 7
                }
            }, 0, 1);
            int before = store.BuildPage(1.0, 0, 1).Value<int>("generation");

            store.Reset();
            JObject after = store.BuildPage(1.0, 0, 1);

            Assert.Equal(before + 1, after.Value<int>("generation"));
            Assert.Equal(0, after.Value<int>("retainedSegments"));
            Assert.Equal(0L, after.Value<long>("droppedSegments"));
            Assert.Empty((JArray)after["bursts"]);
        }
    }

    public sealed class HitNumberFrameMailboxTests
    {
        [Fact]
        public void HundredThousandPublishesKeepOneDispatchAndLatestFrame()
        {
            using var mailbox = new HitNumberFrameMailbox();
            Assert.False(mailbox.SetReady());
            int scheduled = 0;
            for (int i = 0; i < 100000; i++)
            {
                var frame = new HitNumberLayoutFrame { InputActiveSegmentCount = i };
                if (mailbox.Publish(new HitNumberRuntimeSnapshot(
                    0,
                    HitNumberDisplayMode.Balanced,
                    frame)))
                {
                    scheduled++;
                }
            }

            Assert.Equal(1, scheduled);
            Assert.Equal(1, mailbox.PendingDispatchCount);
            HitNumberRuntimeSnapshot latest = mailbox.DrainLatest();
            Assert.Equal(99999, latest.Frame.InputActiveSegmentCount);
            Assert.Equal(0, mailbox.PendingDispatchCount);
        }

        [Fact]
        public void ResetGenerationRejectsOlderLateFrame()
        {
            using var mailbox = new HitNumberFrameMailbox();
            mailbox.SetReady();
            var old = new HitNumberRuntimeSnapshot(
                1,
                HitNumberDisplayMode.Balanced,
                new HitNumberLayoutFrame());
            var reset = new HitNumberRuntimeSnapshot(
                2,
                HitNumberDisplayMode.Balanced,
                null,
                true);

            Assert.True(mailbox.Publish(old));
            Assert.False(mailbox.Publish(reset));
            Assert.False(mailbox.Publish(old));
            Assert.True(mailbox.DrainLatest().IsReset);
            Assert.Equal(2, mailbox.AcceptedGeneration);
        }

        [Fact]
        public void NewerConfigurationGenerationRejectsOlderLateVisualFrame()
        {
            using var mailbox = new HitNumberFrameMailbox();
            mailbox.SetReady();
            var old = new HitNumberRuntimeSnapshot(
                4,
                HitNumberDisplayMode.Balanced,
                new HitNumberLayoutFrame());
            var configured = new HitNumberRuntimeSnapshot(
                5,
                HitNumberDisplayMode.Detail,
                new HitNumberLayoutFrame());

            Assert.True(mailbox.Publish(configured));
            Assert.False(mailbox.Publish(old));
            Assert.Same(configured, mailbox.DrainLatest());
            Assert.Equal(5, mailbox.AcceptedGeneration);
        }

        [Fact]
        public void FailedDispatchCanBeScheduledAgainWithoutLosingLatestFrame()
        {
            using var mailbox = new HitNumberFrameMailbox();
            mailbox.SetReady();
            var snapshot = new HitNumberRuntimeSnapshot(
                0,
                HitNumberDisplayMode.Detail,
                new HitNumberLayoutFrame());

            Assert.True(mailbox.Publish(snapshot));
            mailbox.DispatchFailed();
            Assert.True(mailbox.Publish(snapshot));
            Assert.Same(snapshot, mailbox.DrainLatest());
        }
    }

    public sealed class HitNumberRenderPlannerTests
    {
        [Fact]
        public void WorldOnlyFrameUsesTightRegionInsteadOfFullViewport()
        {
            HitNumberLayoutFrame frame = HitNumberLayoutEngine.BuildFrame(
                BuildSegment(),
                2.0,
                HitNumberLayoutCandidate.BalancedSummary);

            HitNumberRenderRegion region = HitNumberRenderPlanner.Plan(
                frame,
                1600,
                900);

            Assert.False(region.IsEmpty);
            Assert.True(region.PixelBounds.Width < 800);
            Assert.True(region.PixelBounds.Height < 450);
            Assert.Equal(-region.PixelBounds.Left, region.LocalViewport.X);
            Assert.Equal(-region.PixelBounds.Top, region.LocalViewport.Y);
        }

        [Fact]
        public void NoWorldItemsNeverAllocateAFullViewportSurface()
        {
            HitNumberRenderRegion region = HitNumberRenderPlanner.Plan(
                new HitNumberLayoutFrame(),
                1600,
                900);

            Assert.True(region.IsEmpty);
        }

        [Fact]
        public void PlannedRegionContainsOutlinedGlyphsWithoutTouchingSurfaceEdge()
        {
            var frame = new HitNumberLayoutFrame();
            frame.Items.Add(new HitNumberPaintItem
            {
                StageX = 512,
                StageY = 300,
                CombinedScale = 1.52f,
                CombinedBlur = 4f,
                Value = 33731639,
                Packed = HitNumberPacking.Create(1 | 2 | 4 | 8 | 16 | 32 | 256,
                    false, 32, 2),
                EffectText = "粉碎附加",
                EffectEmoji = "⚡",
                LifeSteal = 1234,
                ShieldAbsorb = 5678,
                HitCount = 44,
                FlagScales = "999999999"
            });
            HitNumberRenderRegion region = HitNumberRenderPlanner.Plan(frame, 1600, 900);

            using var bitmap = new Bitmap(region.PixelBounds.Width, region.PixelBounds.Height);
            using Graphics graphics = Graphics.FromImage(bitmap);
            graphics.Clear(Color.Transparent);
            using var painter = new HitNumberPainter();
            painter.Paint(graphics, frame.Items, new HitNumberPaintContext(region.LocalViewport));

            Assert.True(HasVisiblePixel(bitmap));
            Assert.False(HasVisiblePixelOnBorder(bitmap, 3));
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void NumberOnlyModesIgnoreUnusedWorldRows(bool classic)
        {
            var frame = new HitNumberLayoutFrame
            {
                Candidate = classic ? HitNumberLayoutCandidate.ClassicScatter : HitNumberLayoutCandidate.BalancedSummary
            };
            HitNumberPaintItem item = MixedGlyphItem();
            item.CombinedScale = 0.8f;
            frame.Items.Add(item);
            HitNumberRenderRegion numberOnly = HitNumberRenderPlanner.Plan(frame, 1600, 900);
            frame.WorldRows.Add(new HitNumberBurstRow
            {
                TargetX = 35,
                TargetY = 140,
                AttachmentX = 950,
                AttachmentY = 500,
                Bounds = new RectangleF(15, 30, 950, 500)
            });
            HitNumberRenderRegion withRows = HitNumberRenderPlanner.Plan(frame, 1600, 900);

            Assert.Equal(numberOnly.PixelBounds, withRows.PixelBounds);
            Assert.True(withRows.PixelBounds.Width < frame.WorldRows[0].Bounds.Width * 1600f / 1024f);
            Assert.True(withRows.PixelBounds.Height < 180);
            AssertPaddedRenderFits(frame, withRows, classic ? HitNumberDisplayMode.Classic : HitNumberDisplayMode.Balanced);
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void AnchorModesEncloseChevronAndClampedStem(bool total)
        {
            var frame = new HitNumberLayoutFrame
            {
                Candidate = total ? HitNumberLayoutCandidate.TargetTotal : HitNumberLayoutCandidate.FixedBurstStack
            };
            frame.WorldRows.Add(new HitNumberBurstRow
            {
                TargetId = "anchored",
                TargetX = 500,
                TargetY = 300,
                AttachmentX = 960,
                AttachmentY = 70,
                Bounds = new RectangleF(5, 20, 960, 520)
            });
            HitNumberRenderRegion anchorOnly = HitNumberRenderPlanner.Plan(frame, 1920, 900);
            frame.WorldRows.Add(new HitNumberBurstRow { TargetX = 80, TargetY = 80, Kind = CombatNumberKind.HealHp });
            frame.WorldRows.Add(new HitNumberBurstRow { TargetX = 900, TargetY = 480, SuppressTargetAnchor = true });
            Assert.Equal(anchorOnly.PixelBounds, HitNumberRenderPlanner.Plan(frame, 1920, 900).PixelBounds);
            Assert.InRange(anchorOnly.PixelBounds.Width, 55, 90);
            Assert.InRange(anchorOnly.PixelBounds.Height, 25, 65);
            AssertPaddedRenderFits(frame, anchorOnly, total ? HitNumberDisplayMode.Total : HitNumberDisplayMode.Detail);
        }

        [Theory]
        [InlineData(96f, 1f)]
        [InlineData(96f, 0.47f)]
        [InlineData(120f, 0.47f)]
        [InlineData(144f, 0.47f)]
        public void DirectPArgbMatchesGraphicsForMixedRuns(float dpi, float alpha)
        {
            string projectRoot = FindProjectRootForFonts();
            if (projectRoot != null) CF7Launcher.Fonts.RuntimeFontCatalog.Configure(projectRoot);
            var frame = new HitNumberLayoutFrame();
            frame.Items.Add(MixedGlyphItem(alpha));
            frame.Items.Add(new HitNumberPaintItem
            {
                Kind = CombatNumberKind.HealHp,
                StageX = 560.5f,
                StageY = 340.7f,
                Value = 851,
                HitCount = 1,
                Alpha = alpha,
                MainColorOverride = Color.MediumSeaGreen
            });
            HitNumberRenderRegion region = HitNumberRenderPlanner.Plan(frame, 1600, 900);
            int width = region.PixelBounds.Width;
            int height = region.PixelBounds.Height;
            using var direct = new Bitmap(width + 5, height, PixelFormat.Format32bppPArgb);
            using var blit = new Bitmap(width, height, PixelFormat.Format32bppPArgb);
            blit.SetResolution(dpi, dpi);
            var context = new HitNumberPaintContext(region.LocalViewport);
            using var painter = new HitNumberPainter();
            HitNumberPaintStats fromGraphics;
            using (Graphics graphics = Graphics.FromImage(blit))
                fromGraphics = painter.Paint(graphics, frame.Items, context);
            var bitmapBounds = new Rectangle(0, 0, direct.Width, height);
            BitmapData data = direct.LockBits(bitmapBounds, ImageLockMode.ReadWrite, PixelFormat.Format32bppPArgb);
            HitNumberPaintStats fromDirect;
            try
            {
                fromDirect = painter.PaintToPArgbSurface(data.Scan0, width, height, data.Stride, dpi, frame.Items, context);
            }
            finally
            {
                direct.UnlockBits(data);
            }

            Assert.Equal(fromGraphics.ItemCount, fromDirect.ItemCount);
            Assert.Equal(fromGraphics.RunCount, fromDirect.RunCount);
            Assert.True(HasVisiblePixel(direct));
            Assert.False(HasVisiblePixelOnBorder(blit, 3));
            byte[] directPixels = ReadPArgb(direct);
            byte[] blitPixels = ReadPArgb(blit);
            int maxDifference = 0;
            for (int y = 0; y < height; y++)
            {
                int row = y * direct.Width * 4;
                for (int x = 0; x < width * 4; x++)
                    maxDifference = Math.Max(maxDifference, Math.Abs(directPixels[row + x] - blitPixels[y * width * 4 + x]));
                for (int x = width * 4; x < direct.Width * 4; x++)
                    Assert.Equal(0, directPixels[row + x]);
            }
            // GDI+ rounds the final PArgb blit independently when two items overlap.
            Assert.InRange(maxDifference, 0, 2);
            AssertPaddedRenderFits(frame, region, HitNumberDisplayMode.Detail, dpi);
        }

        private static HitNumberPaintItem MixedGlyphItem(float alpha = 1f) => new()
        {
            StageX = 510.4f,
            StageY = 300.6f,
            CombinedScale = 1.52f,
            SemanticDensityScale = 0.55f,
            CombinedBlur = 4f,
            Value = -1350,
            Packed = HitNumberPacking.Create(1 | 2 | 4 | 8 | 16 | 32 | 256, false, 32, 2),
            EffectText = "粉碎附加",
            CrushText = "破甲",
            CrushEmoji = "⚡",
            LifeSteal = 1234,
            ShieldAbsorb = 5678,
            HitCount = 44,
            Alpha = alpha,
            OutlineColorOverride = Color.DarkSlateBlue
        };

        private static void AssertPaddedRenderFits(
            HitNumberLayoutFrame frame, HitNumberRenderRegion region, HitNumberDisplayMode mode, float dpi = 96f)
        {
            const int padding = 20;
            var viewport = region.LocalViewport;
            viewport.Offset(padding, padding);
            using var bitmap = new Bitmap(region.PixelBounds.Width + 2 * padding,
                region.PixelBounds.Height + 2 * padding, PixelFormat.Format32bppPArgb);
            bitmap.SetResolution(dpi, dpi);
            using (Graphics graphics = Graphics.FromImage(bitmap))
            using (var painter = new HitNumberPainter())
            using (var scenePainter = new HitNumberScenePainter())
            {
                graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                scenePainter.DrawWorldRows(graphics, viewport, frame.WorldRows, mode);
                painter.Paint(graphics, frame.Items, new HitNumberPaintContext(viewport));
            }
            Assert.True(HasVisiblePixel(bitmap));
            Assert.False(HasVisiblePixelOnBorder(bitmap, padding + 3));
        }

        private static byte[] ReadPArgb(Bitmap bitmap)
        {
            var bounds = new Rectangle(0, 0, bitmap.Width, bitmap.Height);
            BitmapData data = bitmap.LockBits(bounds, ImageLockMode.ReadOnly, PixelFormat.Format32bppPArgb);
            try
            {
                int rowBytes = bitmap.Width * 4;
                var pixels = new byte[rowBytes * bitmap.Height];
                for (int y = 0; y < bitmap.Height; y++)
                    Marshal.Copy(data.Scan0 + y * data.Stride, pixels, y * rowBytes, rowBytes);
                return pixels;
            }
            finally
            {
                bitmap.UnlockBits(data);
            }
        }

        [Theory]
        [InlineData(1, 64)]
        [InlineData(64, 64)]
        [InlineData(65, 128)]
        [InlineData(191, 192)]
        public void SurfaceCapacityUsesStableSixtyFourPixelBuckets(int input, int expected)
        {
            Assert.Equal(expected, HitNumberRenderPlanner.QuantizeSurfaceCapacity(input));
        }

        private static List<HitNumberSegment> BuildSegment()
        {
            return new List<HitNumberSegment>
            {
                new HitNumberSegment
                {
                    Sequence = 1,
                    BurstId = "burst",
                    ExpectedBurstHitCount = 1,
                    TargetId = "boss",
                    TargetX = 512,
                    TargetY = 330,
                    ArrivalSeconds = 1.5,
                    Damage = 100,
                    Packed = HitNumberPacking.Create(0, false, 28, 0)
                }
            };
        }

        private static string FindProjectRootForFonts()
        {
            var dir = new System.IO.DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null)
            {
                if (System.IO.File.Exists(System.IO.Path.Combine(dir.FullName, "fonts", "fonts.xml")))
                    return dir.FullName;
                dir = dir.Parent;
            }
            return null;
        }

        private static bool HasVisiblePixel(Bitmap bitmap)
        {
            for (int y = 0; y < bitmap.Height; y++)
                for (int x = 0; x < bitmap.Width; x++)
                    if (bitmap.GetPixel(x, y).A != 0) return true;
            return false;
        }

        private static bool HasVisiblePixelOnBorder(Bitmap bitmap, int thickness)
        {
            for (int y = 0; y < bitmap.Height; y++)
            {
                for (int x = 0; x < bitmap.Width; x++)
                {
                    if (x >= thickness && x < bitmap.Width - thickness &&
                        y >= thickness && y < bitmap.Height - thickness)
                        continue;
                    if (bitmap.GetPixel(x, y).A != 0) return true;
                }
            }
            return false;
        }

        [Theory]
        [InlineData(8, "跳弹")]
        [InlineData(10, "过穿")]
        public void SingleDeflectionSharesOnlyVisibleCriticalGold(int colorId, string text)
        {
            string root = FindProjectRootForFonts();
            if (root != null) CF7Launcher.Fonts.RuntimeFontCatalog.Configure(root);
            using var painter = new HitNumberPainter();
            var item = new HitNumberPaintItem
            {
                Value = 695, StageX = 180, StageY = 12
            };
            byte[] Paint()
            {
                using var bitmap = new Bitmap(360, 100, PixelFormat.Format32bppPArgb);
                using var graphics = Graphics.FromImage(bitmap);
                painter.Paint(graphics, new[] { item },
                    new HitNumberPaintContext(new RectangleF(0, 0, 1024, 576)));
                return ReadPArgb(bitmap);
            }

            // 同一机器、字号和位置，用现有属性文字绘制指定颜色的参照，比较整行像素。
            void Check(int flags, string levels, Color expected)
            {
                item.Packed = HitNumberPacking.Create(flags, false, 26, colorId);
                item.FlagScales = levels;
                item.Deflection = text;
                item.EffectText = string.Empty;
                item.EffectTextColorOverride = null;
                byte[] actual = Paint();
                item.Packed = HitNumberPacking.Create(flags | 8, false, 26, colorId);
                item.Deflection = string.Empty;
                item.EffectText = text;
                item.EffectTextColorOverride = expected;
                Assert.Equal(Paint(), actual);
            }

            Color normal = HitNumberPainter.ResolveColorId(colorId);
            Check(64, "999999999", Color.Gold);
            Check(64, "999999099", normal);
            Check(0, "999999999", normal);
        }

        [Fact]
        public void CritFlagSegment_PlansAndRendersWithoutBorderClip()
        {
            string projectRoot = FindProjectRootForFonts();
            if (projectRoot != null) CF7Launcher.Fonts.RuntimeFontCatalog.Configure(projectRoot);

            List<HitNumberSegment> segments = BuildSegment();
            segments[0].Damage = 150;
            segments[0].Packed = HitNumberPacking.Create(64, false, 32, 2);

            HitNumberLayoutFrame frame = HitNumberLayoutEngine.BuildFrame(
                segments,
                1.55,
                HitNumberLayoutCandidate.BalancedSummary);
            HitNumberPaintItem item = Assert.Single(frame.Items);
            Assert.Equal(64, HitNumberPacking.Flags(item.Packed) & 64);

            HitNumberRenderRegion region = HitNumberRenderPlanner.Plan(frame, 1600, 900);
            AssertPaddedRenderFits(frame, region, HitNumberDisplayMode.Balanced);
        }
    }
}
