using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Windows.Forms;
using CF7Launcher.Guardian.Hud;
using CF7Launcher.Guardian.Hud.Tooltip;
using Newtonsoft.Json.Linq;
using LayoutOptions = CF7Launcher.Guardian.Hud.Tooltip.NativeTooltipLayout.LayoutOptions;
using Xunit;

namespace CF7Launcher.Tests.Guardian.Tooltip
{
    /// <summary>
    /// NativeTooltip 岗位定向回归：document 纯文本契约 / 受限旧入口 / 评分与布局 /
    /// 定位边缘约束 / widget 生命周期与身份匹配。
    ///
    /// 关键不变量：
    /// 1. 桥 v1 document 的 title / run.text 是纯文本——C# 绝不再做标记展开或实体解码
    ///    （"&lt;b&gt;literal&lt;/b&gt;" 已展开为字面量后不得二次解析）。
    /// 2. 旧 htmlText 仅在 FromLegacyHtmlDocument 旧入口展开（font color/b/br/p）。
    /// 3. Hide(requestId) 只清匹配实例；同 requestId 低 revision 迟到 show 拒绝。
    /// 4. 静止不逐帧：只有淡入/淡出期间 WantsAnimationTick 为 true，动画走完立刻停表。
    /// </summary>
    public class NativeTooltipTests
    {
        // ════════════ 样本 ════════════

        /// <summary>最复杂注释样本：title+icon+中文混排+多色+粗体+显式换行+长正文+pinned。</summary>
        private static JObject ComplexPayload(string requestId = "tt-1", long revision = 7)
        {
            return JObject.Parse(@"{
  'version': 1,
  'kind': 'tooltip',
  'op': 'show',
  'requestId': '" + requestId + @"',
  'sceneId': 'scene-shop-42',
  'owner': 'shopItem',
  'revision': " + revision + @",
  'x': 640.5,
  'y': 300.25,
  'document': {
    'version': 1,
    'title': '龙胆亮银枪·改',
    'icon': { 'kind': 'item', 'name': 'weapon_lance_mk2' },
    'profile': 'pinned',
    'sections': [
      { 'role': 'intro', 'runs': [
          { 'text': '史诗品质 · 双手长枪', 'color': '#FFD700', 'bold': true },
          { 'text': '攻击 288~352\n暴击率 +12%' }
      ]},
      { 'role': 'description', 'runs': [
          { 'text': '赵云佩枪重铸版。枪身镌刻""银龙出海""铭文，', 'color': '#9FB6C0' },
          { 'text': '暴击时触发', 'bold': true },
          { 'text': '【龙吟】', 'color': '#66CCFF', 'bold': true },
          { 'text': '：3 秒内攻速 +25%。' }
      ]},
      { 'role': 'body', 'runs': [
          { 'text': '套装 2/4：龙胆\n需求等级 45\n耐久 120/120\n售价 88,000 金币' }
      ]}
    ]
  }
}");
        }

        private static Control Anchor()
        {
            // 1024x576 → viewport 全幅、scale=1；无需 handle（CalcViewport 只读尺寸）
            return new Control { Size = new Size(1024, 576) };
        }

        // ════════════ document 解析：纯文本契约 ════════════

        [Fact]
        public void Payload_ComplexSample_ParsesAllFields()
        {
            NativeTooltipDocument doc = NativeTooltipDocument.FromPayload(ComplexPayload());
            Assert.NotNull(doc);
            Assert.Equal(1, doc.Version);
            Assert.Equal("tt-1", doc.RequestId);
            Assert.Equal("scene-shop-42", doc.SceneId);
            Assert.Equal("shopItem", doc.Owner);
            Assert.Equal(7, doc.Revision);
            Assert.True(doc.HasAnchor);
            Assert.Equal(640.5f, doc.AnchorX);
            Assert.Equal(300.25f, doc.AnchorY);
            Assert.Equal(NativeTooltipProfile.Pinned, doc.Profile);
            Assert.Equal("龙胆亮银枪·改", doc.Title);
            Assert.NotNull(doc.Icon);
            Assert.True(doc.Icon.IsItem);
            Assert.Equal("weapon_lance_mk2", doc.Icon.Name);
            Assert.Equal(3, doc.Sections.Count);
            Assert.Equal(NativeTooltipSectionRole.Intro, doc.Sections[0].Role);
            Assert.Equal(NativeTooltipSectionRole.Description, doc.Sections[1].Role);
            Assert.Equal(NativeTooltipSectionRole.Body, doc.Sections[2].Role);
            Assert.True(doc.HasContent);
        }

        [Fact]
        public void Payload_RunText_IsVerbatimPlainText_NoDoubleParse()
        {
            // AS2 htmlToRuns 展开一次后的字面量标记——C# 侧绝不再解析。
            JObject p = JObject.Parse(@"{
              'version':1,'requestId':'r1','document':{ 'version':1,
                'sections':[{'role':'body','runs':[
                  {'text':'<b>literal</b> &amp; <font color=""#FF0000"">x</font>'}]}]}}");
            NativeTooltipDocument doc = NativeTooltipDocument.FromPayload(p);
            Assert.NotNull(doc);
            Assert.Single(doc.Sections[0].Runs);
            Assert.Equal("<b>literal</b> &amp; <font color=\"#FF0000\">x</font>",
                doc.Sections[0].Runs[0].Text);
            Assert.False(doc.Sections[0].Runs[0].Bold);
            Assert.Null(doc.Sections[0].Runs[0].Color);
        }

        [Fact]
        public void LegacyEntry_StillExpandsConstrainedMarkup()
        {
            // 旧入口明确存在且与纯文本入口分开：htmlText 仅在这里展开一次。
            JObject d = JObject.Parse(@"{'version':1,
                'sections':[{'role':'body','runs':[
                  {'text':'a<b>粗</b><br><font color=""#FF0000"">红</font>&amp;nbsp;尾<p>二段</p>'}]}]}");
            NativeTooltipDocument doc = NativeTooltipDocument.FromLegacyHtmlDocument(d);
            Assert.NotNull(doc);
            string plain = doc.Sections[0].PlainText;
            Assert.Contains("粗", plain);
            Assert.Contains("红", plain);
            Assert.Contains("\n", plain);
            bool sawBold = false, sawRed = false;
            foreach (NativeTooltipRun r in doc.Sections[0].Runs)
            {
                if (r.Text == "粗" && r.Bold) sawBold = true;
                if (r.Text == "红" && r.Color.HasValue && r.Color.Value.R == 255) sawRed = true;
            }
            Assert.True(sawBold, "legacy <b> 应展开为 bold run");
            Assert.True(sawRed, "legacy <font color> 应展开为 color run");
        }

        [Fact]
        public void Payload_ExplicitNewlines_PreservedInRuns()
        {
            NativeTooltipDocument doc = NativeTooltipDocument.FromPayload(ComplexPayload());
            string intro = doc.Sections[0].PlainText;
            Assert.Contains("\n", intro);
            string body = doc.Sections[2].PlainText;
            Assert.Equal(3, body.Split('\n').Length - 1); // 3 个显式换行
        }

        [Fact]
        public void Payload_ColorBold_TransitionsPreservedPerRun()
        {
            NativeTooltipDocument doc = NativeTooltipDocument.FromPayload(ComplexPayload());
            var desc = doc.Sections[1].Runs;
            Assert.Equal(4, desc.Count);
            Assert.Equal(Color.FromArgb(255, 159, 182, 192), desc[0].Color.Value);
            Assert.False(desc[0].Bold);
            Assert.True(desc[1].Bold);
            Assert.Null(desc[1].Color);
            Assert.Equal(Color.FromArgb(255, 102, 204, 255), desc[2].Color.Value);
            Assert.True(desc[2].Bold);
        }

        [Theory]
        [InlineData("simple", NativeTooltipProfile.Simple)]
        [InlineData("dense", NativeTooltipProfile.Dense)]
        [InlineData("pinned", NativeTooltipProfile.Pinned)]
        [InlineData("weird", NativeTooltipProfile.Simple)]
        [InlineData(null, NativeTooltipProfile.Simple)]
        public void Profile_Normalizes(string profile, NativeTooltipProfile expected)
        {
            string json = @"{'version':1,'requestId':'r','document':{'version':1,"
                + (profile == null ? "" : "'profile':'" + profile + "',")
                + "'sections':[{'role':'body','runs':[{'text':'x'}]}]}}";
            Assert.Equal(expected, NativeTooltipDocument.FromPayload(JObject.Parse(json)).Profile);
        }

        [Fact]
        public void Payload_MissingOptionalFields_Tolerated()
        {
            JObject p = JObject.Parse(@"{'version':1,'requestId':'r2',
                'document':{'version':1,'title':'只有标题'}}");
            NativeTooltipDocument doc = NativeTooltipDocument.FromPayload(p);
            Assert.NotNull(doc);
            Assert.Null(doc.Icon);
            Assert.Empty(doc.Sections);
            Assert.False(doc.HasAnchor);
            Assert.True(doc.HasContent); // title 也算内容
        }

        [Fact]
        public void Payload_UnsupportedVersion_Rejected()
        {
            JObject p = ComplexPayload();
            p["version"] = 2;
            Assert.Null(NativeTooltipDocument.FromPayload(p));
        }

        [Fact]
        public void Payload_DocumentVersion2_Rejected()
        {
            JObject p = ComplexPayload();
            ((JObject)p["document"])["version"] = 2;
            Assert.Null(NativeTooltipDocument.FromPayload(p));
        }

        [Fact]
        public void Payload_EmptyDocument_Rejected()
        {
            JObject p = JObject.Parse(@"{'version':1,'requestId':'r','document':{'version':1}}");
            NativeTooltipDocument doc; string err;
            Assert.False(NativeTooltipDocument.TryFromPayload(p, out doc, out err));
            Assert.NotNull(err);
        }

        [Fact]
        public void Payload_NoMutableJsonLeak()
        {
            JObject p = ComplexPayload();
            NativeTooltipDocument doc = NativeTooltipDocument.FromPayload(p);
            // 改源 JSON 不影响已解析文档
            ((JObject)p["document"])["title"] = "被改写";
            Assert.Equal("龙胆亮银枪·改", doc.Title);
        }

        // ════════════ 评分 ════════════

        [Fact]
        public void Score_MixedWidth_ChineseDoubleAsciiSingle()
        {
            var s = NativeTooltipLayout.ScoreText("ab中文c");
            Assert.Equal(7, s.Total);        // 3*1 + 2*2
            Assert.Equal(1, s.LineCount);
        }

        [Fact]
        public void Score_WhitespaceCollapsed_NewlinesCount()
        {
            var s = NativeTooltipLayout.ScoreText("a   b\n\ncd\r\ne");
            Assert.Equal(4, s.LineCount);    // "a   b" / "" / "cd" / "e"
            Assert.True(s.MaxLine > 0);
        }

        [Fact]
        public void Score_LiteralMarkupText_CountsVerbatim()
        {
            // 纯文本契约：字面标记按字符计宽（不跳过）
            var s = NativeTooltipLayout.ScoreText("<b>x</b>");
            Assert.Equal(8, s.Total);
        }

        [Fact]
        public void Width_Estimate_ClampedToBounds()
        {
            var tiny = new NativeTooltipLayout.TextScore { Total = 2, MaxLine = 2, LineCount = 1 };
            Assert.Equal(150, NativeTooltipLayout.EstimateMainWidth(tiny, 150, 650));
            var huge = new NativeTooltipLayout.TextScore { Total = 100000, MaxLine = 500, LineCount = 200 };
            Assert.Equal(650, NativeTooltipLayout.EstimateMainWidth(huge, 150, 650));
        }

        [Fact]
        public void Width_Estimate_ExpandsOnlyAfterScoreOrLineThreshold()
        {
            var atScoreThreshold = new NativeTooltipLayout.TextScore
                { Total = 900, MaxLine = 900, LineCount = 1 };
            Assert.Equal(NativeTooltipLayout.DescDefaultWBase,
                NativeTooltipLayout.EstimateMainWidth(atScoreThreshold, 150, 420));

            var overScoreThreshold = new NativeTooltipLayout.TextScore
                { Total = 900.5, MaxLine = 900.5, LineCount = 1 };
            Assert.Equal(420,
                NativeTooltipLayout.EstimateMainWidth(overScoreThreshold, 150, 420));

            var atLineThreshold = new NativeTooltipLayout.TextScore
                { Total = 100, MaxLine = 10, LineCount = 18 };
            Assert.True(NativeTooltipLayout.EstimateMainWidth(atLineThreshold, 150, 420)
                <= NativeTooltipLayout.DescDefaultWBase);

            var overLineThreshold = new NativeTooltipLayout.TextScore
                { Total = 100, MaxLine = 10, LineCount = 19 };
            Assert.Equal(420,
                NativeTooltipLayout.EstimateMainWidth(overLineThreshold, 150, 420));

            var overRenderedLineThreshold = new NativeTooltipLayout.TextScore
                { Total = 100, MaxLine = 10, LineCount = 1 };
            Assert.Equal(420,
                NativeTooltipLayout.EstimateMainWidth(overRenderedLineThreshold, 150, 420, 19));
        }

        [Fact]
        public void Split_Threshold_SmallStaysMerged_LargeSplits()
        {
            var small = new NativeTooltipLayout.TextScore { Total = 40, MaxLine = 40, LineCount = 2 };
            var tinyIntro = new NativeTooltipLayout.TextScore { Total = 10, MaxLine = 10, LineCount = 1 };
            Assert.False(NativeTooltipLayout.ShouldSplit(small, tinyIntro));

            var big = new NativeTooltipLayout.TextScore { Total = 200, MaxLine = 60, LineCount = 8 };
            Assert.True(NativeTooltipLayout.ShouldSplit(big, tinyIntro)); // 210>192 且 200>48
        }

        // ════════════ 换行布局 ════════════

        private static int FixedMeasure(string text, bool bold)
        {
            // 确定性测量：宽字符 12px，窄字符 6px，空白 3px
            int w = 0;
            foreach (char c in text)
                w += (c == ' ' || c == '\t') ? 3 : (NativeTooltipLayout.IsWideChar(c) ? 12 : 6);
            return w;
        }

        /// <summary>拼接一行全部 slice 的文本（CJK 逐字断行会产生多 slice）。</summary>
        private static string LineText(NativeTooltipLayout.VisualLine line)
        {
            var sb = new System.Text.StringBuilder();
            foreach (var s in line.Slices) sb.Append(s.Text);
            return sb.ToString();
        }

        [Fact]
        public void Wrap_ExplicitNewlines_ProduceLogicalLines()
        {
            var runs = new List<NativeTooltipRun>
            {
                new NativeTooltipRun("第一行\n\n第三行", null, false)
            };
            var lines = NativeTooltipLayout.WrapRuns(runs, 400, FixedMeasure);
            Assert.Equal(3, lines.Count);
            Assert.True(lines[1].IsBlank);
            Assert.Equal("第三行", LineText(lines[2]));
        }

        [Fact]
        public void Wrap_CjkBreaksPerChar_AsciiWordStays()
        {
            var runs = new List<NativeTooltipRun> { new NativeTooltipRun("你好世界abc", null, false) };
            // 4 个中文字 = 48px，abc=18px，maxW=50 → "你好世界"(48) + "abc"(18) 第二行
            var lines = NativeTooltipLayout.WrapRuns(runs, 50, FixedMeasure);
            Assert.Equal(2, lines.Count);
            Assert.Equal("你好世界", LineText(lines[0]));
            Assert.Equal("abc", LineText(lines[1]));
        }

        [Fact]
        public void Wrap_LongAsciiToken_ForceSplitPerChar()
        {
            var runs = new List<NativeTooltipRun> { new NativeTooltipRun("abcdefghij", null, false) };
            var lines = NativeTooltipLayout.WrapRuns(runs, 30, FixedMeasure); // 30/6 = 5 chars/line
            Assert.Equal(2, lines.Count);
            Assert.Equal("abcde", LineText(lines[0]));
            Assert.Equal("fghij", LineText(lines[1]));
        }

        [Fact]
        public void Wrap_PreservesRunColorAcrossLines()
        {
            var runs = new List<NativeTooltipRun>
            {
                new NativeTooltipRun("红字第一行\n红字第二行", Color.Red, true)
            };
            var lines = NativeTooltipLayout.WrapRuns(runs, 400, FixedMeasure);
            Assert.Equal(2, lines.Count);
            foreach (var l in lines)
            {
                Assert.True(l.Slices[0].Bold);
                Assert.Equal(Color.Red, l.Slices[0].Color.Value);
            }
        }

        // ════════════ 定位 ════════════

        [Fact]
        public void Placement_PointAnchorTie_UsesWebLeftFirstOrder()
        {
            // 无元素的 Web 点锚没有宽度；左右均与 16px 排斥框重叠 6px。
            // 同分按 Web left→right→top→bottom 优先序。旧断言把 1px 元素
            // 锚点的右侧优势误当成零面积鼠标点规则。活体 Web 对照另有独立用例。
            var vp = new Rectangle(0, 0, 1024, 576);
            string side;
            Rectangle r = NativeTooltipLayout.SolvePlacement(
                new Point(600, 300), new Size(200, 100), vp, null, 1f, out side);
            Assert.Equal("left", side);
            Assert.Equal(600 - 10, r.Right);
        }

        [Fact]
        public void Placement_FlipsRight_WhenLeftOverflows()
        {
            var vp = new Rectangle(0, 0, 1024, 576);
            string side;
            Rectangle r = NativeTooltipLayout.SolvePlacement(
                new Point(50, 300), new Size(400, 100), vp, null, 1f, out side);
            // 左侧放不下 → right（或 top/bottom，但绝不越界）
            Assert.True(r.Left >= vp.Left + 4 && r.Right <= vp.Right - 4);
            Assert.True(r.Top >= vp.Top + 4 && r.Bottom <= vp.Bottom - 4);
        }

        [Fact]
        public void Placement_LockedSide_Sticks_WhileFeasible()
        {
            var vp = new Rectangle(0, 0, 1024, 576);
            string side;
            Rectangle r = NativeTooltipLayout.SolvePlacement(
                new Point(700, 100), new Size(200, 80), vp, "bottom", 1f, out side);
            Assert.Equal("bottom", side);
            Assert.True(r.Top > 100);
        }

        [Fact]
        public void Placement_ClampedInsideViewport()
        {
            var vp = new Rectangle(100, 50, 800, 400);
            string side;
            Rectangle r = NativeTooltipLayout.SolvePlacement(
                new Point(110, 60), new Size(500, 300), vp, null, 1f, out side);
            Assert.True(r.Left >= vp.Left);
            Assert.True(r.Top >= vp.Top);
            Assert.True(r.Right <= vp.Right);
            Assert.True(r.Bottom <= vp.Bottom);
        }

        // ════════════ widget 生命周期 ════════════

        [Fact]
        public void Widget_ShowThenHide_MatchingRequestId()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                Assert.False(w.Visible);
                Assert.True(w.Show(ComplexPayload()));
                Assert.True(w.Visible);
                Assert.Equal("tt-1", w.CurrentRequestId);
                Assert.Equal("shopItem", w.CurrentOwner);
                Assert.Equal(7, w.CurrentRevision);
                Assert.True(w.ScreenBounds.Width > 0);

                Assert.False(w.Hide("other-id")); // 不匹配：不动显示
                Assert.True(w.Visible);
                Assert.True(w.Hide("tt-1"));
                // hide 只启动共享淡出窗口，会话要等动画走完才真正结束
                Assert.True(w.Visible, "淡出期间仍需保持可见供合成");
                Assert.True(w.WantsAnimationTick, "hide 应索取动画 tick");
                w.Tick(600);
                Assert.False(w.Visible);
            }
        }

        [Fact]
        public void Widget_StaleRevision_Rejected()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                Assert.True(w.Show(ComplexPayload("tt-1", 7)));
                // 同 requestId 但 revision 更低 = 迟到
                Assert.False(w.Show(ComplexPayload("tt-1", 3)));
                Assert.Equal(7, w.CurrentRevision);
                // 更高 revision 接受
                Assert.True(w.Show(ComplexPayload("tt-1", 9)));
                Assert.Equal(9, w.CurrentRevision);
            }
        }

        [Fact]
        public void Widget_Reset_ClearsAll()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                w.Show(ComplexPayload());
                w.Reset();
                Assert.False(w.Visible);
                Assert.Null(w.CurrentRequestId);
                Assert.Equal(Rectangle.Empty, w.ScreenBounds);
            }
        }

        [Fact]
        public void Widget_WantsAnimationTickOnlyWhileFading()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                Assert.False(w.WantsAnimationTick);
                w.Show(ComplexPayload());
                Assert.True(w.WantsAnimationTick, "淡入期间需要 16ms tick");
                w.Tick(2000);                       // 走完全部元素的淡入
                Assert.False(w.WantsAnimationTick, "到位后立刻停表，不空转");
                Assert.True(w.Visible);

                Assert.True(w.Hide("tt-1"));
                Assert.True(w.WantsAnimationTick, "淡出同样索取 tick");
                w.Tick(600);
                Assert.False(w.Visible);
                Assert.False(w.WantsAnimationTick);
            }
        }

        [Fact]
        public void Widget_FadeOutEndsSessionButKeepsDrawing()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                w.Show(ComplexPayload());
                w.Tick(2000);

                Assert.True(w.Hide("tt-1"));
                // 淡出窗口里只剩视觉残影：会话身份必须当场失效。否则 HUD 资源注释状态机、
                // 取消探针与 pinned 关闭的"本地同步终结"会在整个淡出窗口把已关的框当作还在。
                Assert.Null(w.ActiveDocument);
                Assert.Null(w.CurrentRequestId);
                Assert.Null(w.CurrentSceneId);
                Assert.Equal(0L, w.CurrentRevision);
                Assert.True(w.Visible, "仍在淡出，这一帧还得继续画");
                Assert.True(w.WantsAnimationTick);

                w.Tick(600);
                Assert.False(w.Visible);
                Assert.False(w.WantsAnimationTick);
            }
        }

        [Fact]
        public void Widget_HitTest_OnlyPinned_InsideBounds()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                w.Show(ComplexPayload()); // pinned
                Rectangle b = w.ScreenBounds;
                Point inside = new Point(b.X + b.Width / 2, b.Y + b.Height / 2);
                Assert.True(w.TryHitTest(inside));
                Assert.False(w.TryHitTest(new Point(b.X - 50, b.Y - 50)));

                // dense / simple 不命中
                JObject dense = ComplexPayload("tt-2", 1);
                ((JObject)dense["document"])["profile"] = "dense";
                w.Show(dense);
                inside = new Point(w.ScreenBounds.X + w.ScreenBounds.Width / 2,
                    w.ScreenBounds.Y + w.ScreenBounds.Height / 2);
                Assert.False(w.TryHitTest(inside));
            }
        }

        [Fact]
        public void Widget_PinnedClose_FiresDismissWithRequestId()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                w.Show(ComplexPayload());
                string dismissed = null;
                w.DismissRequested += id => dismissed = id;

                Rectangle close = w.ActivePlan.CloseRect;
                Assert.False(close.IsEmpty);
                Point center = new Point(
                    w.PlacedRect.X + close.X + close.Width / 2,
                    w.PlacedRect.Y + close.Y + close.Height / 2);
                var args = new MouseEventArgs(MouseButtons.Left, 1, center.X, center.Y, 0);
                w.OnMouseEvent(args, MouseEventKind.Down);
                w.OnMouseEvent(args, MouseEventKind.Click);
                Assert.Equal("tt-1", dismissed);
            }
        }

        [Fact]
        public void Widget_LongDense_ScrollsWithinBounds()
        {
            // 长正文 dense：分栏 + 滚动视口
            string longText = "";
            for (int i = 0; i < 80; i++) longText += "第" + i + "行装备属性明细描述说明文字，\n";
            JObject p = JObject.Parse(@"{
              'version':1,'requestId':'tt-long','x':500,'y':200,
              'document':{'version':1,'title':'密集检视','profile':'dense',
                'sections':[
                  {'role':'intro','runs':[{'text':'测试物品·长文'}]},
                  {'role':'description','runs':[{'text':'" + longText + @"'}]}
                ]}}");
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                Assert.True(w.Show(p));
                var plan = w.ActivePlan;
                Assert.True(plan.Split, "长 desc 应分栏");
                Assert.True(plan.DescScrollable, "80+ 行应产生滚动");
                Assert.True(plan.TipSize.Height <= 576 - 2 * 8 + 1, "tip 高度受视口约束");

                int maxScroll = w.MaxScrollLine;
                Assert.True(maxScroll > 0);
                int step = Math.Max(1, maxScroll / 2);
                Assert.True(w.ScrollByLines(step));
                Assert.Equal(step, w.ScrollLineOffset);
                Assert.True(w.ScrollByLines(maxScroll + 100)); // 钳制到 max，仍算实际滚动
                Assert.Equal(maxScroll, w.ScrollLineOffset);
                Assert.False(w.ScrollByLines(1)); // 已在底部：无变化
                Assert.True(w.ScrollByLines(-maxScroll));
                Assert.Equal(0, w.ScrollLineOffset);
            }
        }

        [Fact]
        public void Widget_TryScrollAt_RespectsPinnedHitAndDelta()
        {
            JObject p = ComplexPayload();
            string longText = "";
            for (int i = 0; i < 100; i++) longText += "滚动内容行" + i + "描述，";
            ((JArray)((JObject)p["document"])["sections"]).Add(
                JObject.Parse(@"{'role':'body','runs':[{'text':'" + longText + @"'}]}"));
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                Assert.True(w.Show(p));
                if (!w.Scrollable) return; // 内容不够长则本测试无可滚对象——样本保证应可滚
                Rectangle b = w.ScreenBounds;
                Point outside = new Point(b.X - 100, b.Y - 100);
                Assert.False(w.TryScrollAt(outside, -120)); // pinned：框外不滚
                Point inside = new Point(b.X + b.Width / 2, b.Y + b.Height / 2);
                bool scrolled = w.TryScrollAt(inside, -120);
                Assert.True(scrolled);
                Assert.True(w.ScrollLineOffset > 0);
            }
        }

        [Fact]
        public void Widget_OnMouseWheel_PinnedConsumesInside_ReleasesOutside()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                w.Show(ComplexPayload());
                Rectangle b = w.ScreenBounds;
                Point inside = new Point(b.X + b.Width / 2, b.Y + b.Height / 2);
                Assert.True(w.OnMouseWheel(inside, -120), "pinned 框内恒消费（含未滚动）");
                Point outside = new Point(b.X - 100, b.Y - 100);
                Assert.False(w.OnMouseWheel(outside, -120));

                JObject dense = ComplexPayload("tt-d", 1);
                ((JObject)dense["document"])["profile"] = "dense";
                w.Show(dense);
                inside = new Point(w.ScreenBounds.X + w.ScreenBounds.Width / 2,
                    w.ScreenBounds.Y + w.ScreenBounds.Height / 2);
                Assert.False(w.OnMouseWheel(inside, -120), "dense 不消费滚轮");
            }
        }

        [Fact]
        public void Widget_OnHostSuppressed_EndsSession_PinnedReportsDismiss()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                w.Show(ComplexPayload());
                string dismissed = null;
                w.DismissRequested += id => dismissed = id;
                w.OnHostSuppressed("panel_suspend");
                Assert.Equal("tt-1", dismissed);
                Assert.False(w.Visible);

                // dense 压隐直接清、不报 dismiss
                JObject dense = ComplexPayload("tt-d", 1);
                ((JObject)dense["document"])["profile"] = "dense";
                w.Show(dense);
                dismissed = null;
                w.OnHostSuppressed("owner_hidden");
                Assert.Null(dismissed);
                Assert.False(w.Visible);
            }
        }

        [Fact]
        public void Widget_Paint_DoesNotThrow_AndHonorsHudOrigin()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            using (var bmp = new Bitmap(1024, 576))
            using (Graphics g = Graphics.FromImage(bmp))
            {
                w.Show(ComplexPayload());
                // hudOrigin 平移后 paint 不应越界或抛异常
                w.Paint(g, 1.0f, Point.Empty);
                w.Paint(g, 1.0f, new Point(w.PlacedRect.X, w.PlacedRect.Y));
            }
        }

        // ════════════ document 自身 version 边界 ════════════

        [Fact]
        public void Document_Version_Mismatch_RejectedThroughAllEntries()
        {
            JObject p = ComplexPayload();
            ((JObject)p["document"])["version"] = 2;
            // payload.v1 不得掩盖 document.v2
            NativeTooltipDocument doc; string err;
            Assert.False(NativeTooltipDocument.TryFromPayload(p, out doc, out err));
            Assert.Null(doc);
            Assert.Contains("version", err);
            // FromDocument 入口同样拒绝
            Assert.Null(NativeTooltipDocument.FromDocument((JObject)p["document"]));
            // 字符串形态 "2" 同样拒绝（非缺省回退）
            ((JObject)p["document"])["version"] = "2";
            Assert.Null(NativeTooltipDocument.FromPayload(p));
            // version 缺省按 1 处理（向后兼容旧聚合）
            ((JObject)p["document"]).Remove("version");
            Assert.NotNull(NativeTooltipDocument.FromPayload(p));
        }

        // ════════════ 段落 / 视口真实行为 ════════════

        private static JObject LongDensePayload()
        {
            string longText = "";
            for (int i = 0; i < 80; i++) longText += "第" + i + "行装备属性明细描述说明文字，\n";
            return JObject.Parse(@"{
              'version':1,'requestId':'tt-long','x':500,'y':200,
              'document':{'version':1,'title':'密集检视','profile':'dense',
                'sections':[
                  {'role':'intro','runs':[{'text':'测试物品·长文'}]},
                  {'role':'description','runs':[{'text':'" + longText + @"'}]}
                ]}}");
        }

        [Fact]
        public void Plan_SectionBoundary_ForcesLineBreak()
        {
            NativeTooltipDocument doc = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'双段',
                'sections':[
                  {'role':'description','runs':[{'text':'甲段尾部'}]},
                  {'role':'body','runs':[{'text':'乙段头部'}]}
                ]}"));
            var plan = NativeTooltipLayout.ComputePlan(doc, FixedMeasure, 15, 1f, 1024, 576);
            Assert.NotNull(plan);
            var lines = plan.Split ? plan.DescLines : plan.IntroLines;
            int idx = -1;
            for (int i = 0; i < lines.Count; i++)
                if (LineText(lines[i]).Contains("乙段头部")) { idx = i; break; }
            Assert.True(idx > 0, "第二段应落在独立视觉行");
            Assert.True(LineText(lines[idx]).StartsWith("乙段头部"),
                "section 边界必须是硬换行，实际行=" + LineText(lines[idx]));
            Assert.DoesNotContain("乙段", LineText(lines[idx - 1]));
        }

        [Fact]
        public void Plan_MediumDescriptionStaysNarrow()
        {
            string mediumText = new string('字', 200);
            NativeTooltipDocument doc = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'中等长度','profile':'dense',
                'sections':[
                  {'role':'intro','runs':[{'text':'测试物品'}]},
                  {'role':'description','runs':[{'text':'" + mediumText + @"'}]},
                  {'role':'description','kind':'upgrades','title':'升阶路线','rows':[
                    {'name':'G111','depth':1,'runs':[{'text':'可升：G111'}]}
                  ]}
                ]}"));
            var plan = NativeTooltipLayout.ComputePlan(doc, FixedMeasure, 15, 1f, 1024, 576);
            Assert.NotNull(plan);
            Assert.True(plan.Split);
            Assert.True(plan.DescPanel.Width <= NativeTooltipLayout.Px(
                    NativeTooltipLayout.DescDefaultWBase, plan.Scale),
                "medium description must stay narrow, actual=" + plan.DescPanel.Width);
            Assert.True(plan.DescLines.Count > 1, "narrow width must reflow text");
        }

        [Fact]
        public void Plan_DescriptionExpandsAfterNarrowRenderExceedsLineThreshold()
        {
            string textAtScoreThreshold = new string('字', 450);
            NativeTooltipDocument doc = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'折行拓宽','profile':'dense',
                'sections':[
                  {'role':'intro','runs':[{'text':'测试物品'}]},
                  {'role':'description','runs':[{'text':'" + textAtScoreThreshold + @"'}]}
                ]}"));
            var plan = NativeTooltipLayout.ComputePlan(doc, FixedMeasure, 15, 1f, 1024, 576);
            Assert.NotNull(plan);
            Assert.True(plan.Split);
            Assert.Equal(NativeTooltipLayout.Px(NativeTooltipLayout.DescMaxWBase, plan.Scale),
                plan.DescPanel.Width);
            Assert.True(plan.DescLines.Count > 1);
        }

        [Fact]
        public void Plan_DescriptionWidthStaysWithinReadableCap()
        {
            NativeTooltipDocument doc = NativeTooltipDocument.FromPayload(LongDensePayload());
            var plan = NativeTooltipLayout.ComputePlan(doc, FixedMeasure, 15, 1f, 1024, 576);
            Assert.NotNull(plan);
            Assert.Equal(420, NativeTooltipLayout.DescMaxWBase);
            Assert.True(plan.Split);
            Assert.InRange(plan.DescPanel.Width, NativeTooltipLayout.DescMinWBase,
                NativeTooltipLayout.DescBalanceMaxWBase);
            Assert.True(plan.DescLines.Count > 1, "capped width must reflow text instead of hiding it");
        }

        [Fact]
        public void Plan_GiantIntro_StillBoundedByViewport()
        {
            var intro = new System.Text.StringBuilder();
            for (int i = 0; i < 120; i++) intro.Append("第").Append(i).Append("行简介说明文字，");
            var desc = new System.Text.StringBuilder();
            for (int i = 0; i < 200; i++) desc.Append("第").Append(i).Append("行描述说明文字，");
            NativeTooltipDocument doc = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'超长','profile':'dense',
                'sections':[
                  {'role':'intro','runs':[{'text':'" + intro + @"'}]},
                  {'role':'description','runs':[{'text':'" + desc + @"'}]}
                ]}"));
            var plan = NativeTooltipLayout.ComputePlan(doc, FixedMeasure, 15, 1f, 1024, 576);
            Assert.NotNull(plan);
            Assert.True(plan.Split, "双长文应分栏");
            int maxTipH = 576 - 2 * NativeTooltipLayout.Px(NativeTooltipLayout.ViewportInsetBase, 1f);
            Assert.True(plan.TipSize.Height <= maxTipH,
                "tip 高度必须受视口约束（intro 也要夹取），实际="
                    + plan.TipSize.Height + " > " + maxTipH);
            Assert.True(plan.TipSize.Width <= 1024 - 2 * NativeTooltipLayout.Px(
                NativeTooltipLayout.ViewportInsetBase, 1f));
        }

        // ════════════ 滚轮分派（host 实际入口 = OnMouseWheel）════════════

        [Fact]
        public void Wheel_DenseScrollable_ConsumesWhileShown()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                Assert.True(w.Show(LongDensePayload()));
                Assert.True(w.Scrollable);
                // dense+Scrollable 显示期间滚轮归本注释滚动——不要求先移入浮层
                Assert.True(w.OnMouseWheel(new Point(20, 20), -120));
                Assert.True(w.ScrollLineOffset > 0);
                Assert.True(w.OnMouseWheel(new Point(900, 500), 120));
            }
        }

        [Fact]
        public void Wheel_DenseScrollable_OwnerBounds_GatesConsumption()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                Assert.True(w.Show(LongDensePayload()));
                w.OwnerScreenBounds = new Rectangle(100, 100, 60, 40);
                Assert.False(w.OnMouseWheel(new Point(20, 20), -120), "owner bounds 外放行");
                Assert.True(w.OnMouseWheel(new Point(120, 120), -120), "owner bounds 内消费");
                Assert.True(w.ScrollLineOffset > 0);
                Assert.False(w.TryScrollAt(new Point(20, 20), -120), "TryScrollAt 同受 owner 约束");
                w.Hide("tt-long");
                Assert.False(w.OwnerScreenBounds.HasValue, "会话清除时 owner bounds 一并清");
            }
        }

        [Fact]
        public void Wheel_DenseNotScrollable_And_Simple_PassThrough()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                JObject dense = ComplexPayload("tt-d", 1);
                ((JObject)dense["document"])["profile"] = "dense";
                w.Show(dense);
                Assert.False(w.Scrollable, "短 dense 无溢出");
                Assert.False(w.OnMouseWheel(new Point(20, 20), -120));

                JObject simple = ComplexPayload("tt-s", 1);
                ((JObject)simple["document"])["profile"] = "simple";
                w.Show(simple);
                Assert.False(w.OnMouseWheel(new Point(20, 20), -120));
            }
        }

        // ════════════ paint 真实像素 / icon 真实目录 ════════════

        [Fact]
        public void Paint_Split_DescPanel_GrayFillWhiteBorder()
        {
            // 权威 = 2026-10 改版 Web token：面板 = rgba(32,32,32,.76) 平底 + 1px 白描边。
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                Assert.True(w.Show(LongDensePayload()));
                w.Tick(2000);
                var plan = w.ActivePlan;
                Assert.True(plan.Split);
                Assert.False(plan.DescPanel.IsEmpty);
                Rectangle placed = w.PlacedRect;
                using (var bmp = new Bitmap(1024, 576))
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.Clear(Color.FromArgb(255, 24, 26, 28));
                    w.Paint(g, 1.0f, Point.Empty);
                    Rectangle dp = new Rectangle(placed.X + plan.DescPanel.X,
                        placed.Y + plan.DescPanel.Y, plan.DescPanel.Width, plan.DescPanel.Height);
                    int fr = (194 * 32 + 51 * 24 + 127) / 255;
                    int fg = (194 * 32 + 51 * 26 + 127) / 255;
                    int fb = (194 * 32 + 51 * 28 + 127) / 255;
                    int borderHit = 0, fillHit = 0, bleedHit = 0, total = 0;
                    // 描边画在面板 1px 边缘；内缘 2px 起是填充（文本 pad=3，不踩字形）
                    for (int x = dp.X + 8; x < dp.Right - 8; x += 7)
                    {
                        total++;
                        Color edge = bmp.GetPixel(x, dp.Y);
                        if (edge.R >= 200 && edge.G >= 200 && edge.B >= 200) borderHit++;
                        Color fill = bmp.GetPixel(x, dp.Y + 2);
                        if (Math.Abs(fill.R - fr) <= 4 && Math.Abs(fill.G - fg) <= 4
                            && Math.Abs(fill.B - fb) <= 4) fillHit++;
                        // 描边不得有 2px 宽（Web border-box 也是 1px 线）
                        Color second = bmp.GetPixel(x, dp.Y + 1);
                        if (second.R >= 200 && second.G >= 200 && second.B >= 200) bleedHit++;
                    }
                    // The bottom border belongs to the full panel and appears when the reader reaches it.
                    w.ScrollToOffset(w.MaxScrollOffsetPx);
                    w.Paint(g, 1.0f, Point.Empty);
                    for (int x = dp.X + 8; x < dp.Right - 8; x += 7)
                    {
                        Color bottom = bmp.GetPixel(x, dp.Bottom - w.ScrollOffsetPx - 1);
                        Assert.True(bottom.R >= 200 && bottom.G >= 200 && bottom.B >= 200,
                            "desc 面板底边应为白描边，实际=" + bottom);
                    }
                    Assert.True(borderHit * 2 >= total,
                        "desc 面板顶边应为 1px 白描边，命中=" + borderHit + "/" + total);
                    Assert.True(fillHit * 2 >= total,
                        "desc 面板内缘应为半透明深灰填充，命中=" + fillHit + "/" + total);
                    Assert.Equal(0, bleedHit);
                }
            }
        }

        [Fact]
        public void Paint_PlainSimple_WebPaddingAndGradient()
        {
            // plain 短提示：#panel-tooltip 原生框 pad 10/14、maxw 480、lh 1.5、无边框。
            JObject p = JObject.Parse(@"{
              'version':1,'requestId':'tt-plain','x':500,'y':200,
              'document':{'version':1,'profile':'simple',
                'sections':[{'role':'intro','runs':[{'text':'恢复 30% HP'}]}]}}");
            var doc = NativeTooltipDocument.FromPayload(p);
            var plan = NativeTooltipLayout.ComputePlan(doc, FixedMeasure, 15, 1f, 1024, 576);
            Assert.True(plan.Plain);
            Assert.Equal(NativeTooltipLayout.Px(
                NativeTooltipLayout.PlainPadXBase, 1f), plan.IntroContentLeftPx);
            Assert.Equal(NativeTooltipLayout.Px(
                NativeTooltipLayout.PlainPadYBase, 1f), plan.IntroContentTopPx);
            Assert.True(plan.TipSize.Width <= NativeTooltipLayout.Px(
                NativeTooltipLayout.PlainMaxWBase, 1f));
            Assert.False(plan.IntroPanel.IsEmpty);
        }

        // ════════════ 子注释框（role:"sub"，2026-10 视觉合同改版）════════════

        private static NativeTooltipDocument SubBoxDoc(string profile, bool hasIcon)
        {
            string icon = hasIcon ? @"'icon':{'kind':'item','name':'x'}," : "";
            return NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'夜视头盔'," + icon + @"'profile':'" + profile + @"',
                'sections':[
                    {'role':'intro','runs':[{'text':'照亮前方'}]},
                    {'role':'description','runs':[{'text':'基础描述'}]},
                    {'role':'sub','runs':[{'text':'已装插件：扩容弹匣'}]},
                    {'role':'sub','runs':[{'text':'夜视\n战技'}]}]}"));
        }

        /// <summary>拼接一组行的全部文本。</summary>
        private static string PlanText(List<NativeTooltipLayout.VisualLine> lines)
        {
            var sb = new System.Text.StringBuilder();
            foreach (var l in lines) sb.Append(LineText(l));
            return sb.ToString();
        }

        /// <summary>主 tip 全部可见文本（intro 列 + desc 列）。</summary>
        private static string MainTipText(NativeTooltipLayout.Plan plan)
        {
            var sb = new System.Text.StringBuilder();
            foreach (var l in NativeTooltipLayout.InReadingOrder(plan.IntroLines)) sb.Append(LineText(l));
            foreach (var l in NativeTooltipLayout.InReadingOrder(plan.DescLines)) sb.Append(LineText(l));
            return sb.ToString();
        }

        [Fact]
        public void SubBoxes_SitInSideColumnBesideMainTip_AndGrowTipSizeForPlacement()
        {
            var plan = NativeTooltipLayout.ComputePlan(
                SubBoxDoc("dense", true), FixedMeasure, 15, 1f, 1024, 576);
            Assert.Equal(2, plan.Subs.Count);
            int gap = NativeTooltipLayout.Px(4, 1f);
            // 该样本未过 split 阈值：没有独立 desc，子框自成侧栏，紧随主面板右缘、顶对齐
            Assert.False(plan.Split);
            Assert.Equal(plan.IntroPanel.Right, plan.Subs[0].Panel.X);
            Assert.Equal(plan.IntroPanel.Right, plan.Subs[1].Panel.X);
            // 侧栏列同宽（含 desc 最小宽下限）；框间同一间隙，不再向下堆在主面板之后
            Assert.Equal(plan.Subs[0].Panel.Width, plan.Subs[1].Panel.Width);
            Assert.True(plan.Subs[0].Panel.Width
                >= NativeTooltipLayout.Px(NativeTooltipLayout.DescMinWBase, 1f));
            Assert.Equal(0, plan.Subs[0].Panel.Top);
            Assert.Equal(plan.Subs[0].Panel.Bottom + gap, plan.Subs[1].Panel.Top);
            // 整组宽/高进 TipSize → SolvePlacement 的避让/夹取覆盖侧栏
            Assert.Equal(plan.Subs[0].Panel.Right, plan.TipSize.Width);
            Assert.True(plan.TipSize.Height >= plan.Subs[1].Panel.Bottom);
            Assert.True(plan.TipSize.Height >= plan.IntroPanel.Bottom);
            // sub 内容只进子框，不再出现在主面板文本里
            Assert.DoesNotContain("扩容弹匣", MainTipText(plan));
            Assert.Contains("扩容弹匣", PlanText(plan.Subs[0].Lines));
            Assert.Equal(2, plan.Subs[1].Lines.Count);
            // 内容原点 = 框缘 + pad（与 Intro/Desc 面板同一 padding）
            int pad = NativeTooltipLayout.Px(NativeTooltipLayout.PanelPadBase, 1f);
            Assert.Equal(plan.Subs[0].Panel.X + pad, plan.Subs[0].ContentLeftPx);
            Assert.Equal(plan.Subs[0].Panel.Y + pad, plan.Subs[0].ContentTopPx);
        }

        [Fact]
        public void DescAndSubBoxes_ShareOneSideColumn_DescOnTop()
        {
            var doc = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'夜视头盔',
                'icon':{'kind':'item','name':'x'},
                'profile':'dense',
                'sections':[
                    {'role':'intro','runs':[{'text':'照亮前方'}]},
                    {'role':'description','runs':[{'text':'" + new string('述', 260) + @"'}]},
                    {'role':'sub','runs':[{'text':'已装插件：扩容弹匣'}]},
                    {'role':'sub','runs':[{'text':'夜视\n战技'}]}]}"));
            var plan = NativeTooltipLayout.ComputePlan(
                doc, FixedMeasure, 15, 1f, 1024, 576);
            int gap = NativeTooltipLayout.Px(4, 1f);
            Assert.True(plan.Split, "长 desc 应分栏");
            Assert.Equal(2, plan.Subs.Count);
            // desc 是侧栏第 1 框：与主面板并排、子框同列接在其下、同宽
            Assert.Equal(plan.IntroPanel.Right, plan.DescPanel.X);
            Assert.Equal(plan.DescPanel.X, plan.Subs[0].Panel.X);
            Assert.Equal(plan.DescPanel.Width, plan.Subs[0].Panel.Width);
            Assert.Equal(plan.DescPanel.Width, plan.Subs[1].Panel.Width);
            Assert.Equal(plan.DescPanel.Bottom + gap, plan.Subs[0].Panel.Top);
            Assert.Equal(plan.Subs[0].Panel.Bottom + gap, plan.Subs[1].Panel.Top);
            Assert.Equal(plan.DescPanel.Right, plan.TipSize.Width);
            Assert.True(plan.TipSize.Height >= plan.Subs[1].Panel.Bottom);
        }

        [Fact]
        public void MirrorHorizontally_SwapsIntroAndSideColumn_AndIsSelfInverse()
        {
            var doc = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'夜视头盔',
                'icon':{'kind':'item','name':'x'},
                'profile':'dense','rail':['长枪','突击步枪'],
                'sections':[
                    {'role':'intro','runs':[{'text':'照亮前方'}]},
                    {'role':'description','runs':[{'text':'" + new string('述', 260) + @"'}]},
                    {'role':'sub','runs':[{'text':'已装插件：扩容弹匣'}]}]}"));
            var plan = NativeTooltipLayout.ComputePlan(
                doc, FixedMeasure, 15, 1f, 1024, 576);
            Assert.True(plan.Split);
            Rectangle intro0 = plan.IntroPanel, desc0 = plan.DescPanel;
            Rectangle icon0 = plan.IconRect, rail0 = plan.RailBlocks[0].Rect;
            Rectangle sub0 = plan.Subs[0].Panel;
            int introText0 = plan.IntroContentLeftPx, descText0 = plan.DescContentLeftPx;

            plan.MirrorHorizontally();
            int w = plan.TipSize.Width;
            // 主框换到右缘、侧栏（desc + sub）落到左侧，插条去图片右外沿
            Assert.Equal(w - intro0.Right, plan.IntroPanel.X);
            Assert.True(plan.IntroPanel.X >= plan.DescPanel.Right);
            Assert.Equal(w - rail0.Right, plan.RailBlocks[0].Rect.X);
            Assert.Equal(w - sub0.Right, plan.Subs[0].Panel.X);
            // 不同宽度的书签都改为左缘对齐，并以 1px 重叠贴合图片右缘
            Assert.Equal(plan.RailBlocks[0].Rect.Left, plan.RailBlocks[1].Rect.Left);
            foreach (NativeTooltipLayout.Plan.RailBlock block in plan.RailBlocks)
                Assert.Equal(plan.IconRect.Right - 1, block.Rect.Left);
            // 面板内文字/图标保持左对齐：相对面板左缘的偏移不变
            Assert.Equal(introText0 - intro0.X,
                plan.IntroContentLeftPx - plan.IntroPanel.X);
            Assert.Equal(descText0 - desc0.X,
                plan.DescContentLeftPx - plan.DescPanel.X);
            Assert.Equal(icon0.X - intro0.X, plan.IconRect.X - plan.IntroPanel.X);
            Assert.True(plan.Mirrored);

            // 对自身取逆：再镜像一次完全还原（widget 可按 Side 幂等调用）
            plan.MirrorHorizontally();
            Assert.Equal(intro0, plan.IntroPanel);
            Assert.Equal(desc0, plan.DescPanel);
            Assert.Equal(icon0, plan.IconRect);
            Assert.Equal(rail0, plan.RailBlocks[0].Rect);
            Assert.Equal(sub0, plan.Subs[0].Panel);
            Assert.Equal(introText0, plan.IntroContentLeftPx);
            Assert.Equal(descText0, plan.DescContentLeftPx);
            Assert.False(plan.Mirrored);
        }

        [Fact]
        public void SubBoxes_PlainAndPinnedDegradeToInline()
        {
            // plain（无 icon 的 simple）与 pinned 检视没有 desc 侧栏语义：
            // sub 段按主面板内联处理，不产生独立框——与旧消费端遇未知 role 的降级同构。
            var plain = NativeTooltipLayout.ComputePlan(
                SubBoxDoc("simple", false), FixedMeasure, 15, 1f, 1024, 576);
            Assert.True(plain.Plain);
            Assert.Empty(plain.Subs);
            Assert.Contains("扩容弹匣", MainTipText(plain));

            var pinned = NativeTooltipLayout.ComputePlan(
                SubBoxDoc("pinned", true), FixedMeasure, 15, 1f, 1024, 576);
            Assert.True(pinned.Pinned);
            Assert.Empty(pinned.Subs);
            Assert.Contains("扩容弹匣", MainTipText(pinned));
        }

        // ════════════ 插条 / 弹夹行 / 淡入淡出（2026-10 二轮改版）════════════

        /// <summary>枪械样本：图标 + 左侧插条两段 + 弹夹独立行 + 两个子注释框。</summary>
        private static JObject GunPayload(string requestId = "tt-gun")
        {
            return JObject.Parse(@"{
  'version':1,'kind':'tooltip','op':'show','requestId':'" + requestId + @"',
  'sceneId':'scene-bag','owner':'bagSlot','revision':1,'x':640.5,'y':300.25,
  'document':{'version':1,'title':'G11 突击步枪',
    'icon':{'kind':'item','name':'weapon_g11'},
    'profile':'dense','rail':['长枪','突击步枪'],
    'magazine':{'name':'11 号 4.7mm 弹夹','icon':'ammo_ghren_47','ammo':'4.7mm 无壳弹'},
    'sections':[
      {'role':'intro','runs':[{'text':'口径 4.7mm\n使用弹夹：11 号弹夹'}]},
      {'role':'description','runs':[{'text':'无壳弹武器，弹道平直。'}]},
      {'role':'sub','runs':[{'text':'暴击率 +12%\n斩杀：目标 10% 生命以下直接处决'}]},
      {'role':'sub','runs':[{'text':'已装插件：扩容弹匣\n夜视\n战技：突进射击'}]}]}}");
        }

        [Fact]
        public void RailAndMagazineKeys_ParsedWithBounds()
        {
            var doc = NativeTooltipDocument.FromPayload(GunPayload());
            Assert.NotNull(doc);
            Assert.NotNull(doc.Rail);
            Assert.Equal("长枪|突击步枪", string.Join("|", doc.Rail.Texts));
            Assert.NotNull(doc.Magazine);
            Assert.Equal("11 号 4.7mm 弹夹", doc.Magazine.Name);
            Assert.Equal("ammo_ghren_47", doc.Magazine.IconName);
            int subs = 0;
            foreach (var s in doc.Sections)
                if (s.Role == NativeTooltipSectionRole.Sub) subs++;
            Assert.Equal(2, subs);
        }

        [Fact]
        public void RailAndMagazine_MalformedValuesDroppedWithoutHurtingBody()
        {
            var doc = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'x','profile':'dense',
                'icon':{'name':'i'},
                'rail':['',  '  ', '长枪', '突击步枪', '直插弹匣', '第四段丢弃'],
                'magazine':{'icon':'no_name'},
                'sections':[{'role':'intro','runs':[{'text':'正文'}]}]}"));
            Assert.NotNull(doc);
            // Empty strings are ignored. Preserve the third gun-motion tag.
            Assert.Equal("长枪|突击步枪|直插弹匣", string.Join("|", doc.Rail.Texts));
            var plan = NativeTooltipLayout.ComputePlan(doc, FixedMeasure, 15, 1f, 1024, 576);
            Assert.Equal(3, plan.RailBlocks.Count);
            Assert.True(plan.RailBlocks[2].Rect.Top >= plan.RailBlocks[1].Rect.Bottom);
            // magazine 无 name = 整键丢弃（弹夹名是行的存在条件）
            Assert.Null(doc.Magazine);
            Assert.Equal("正文", doc.Sections[0].PlainText);
        }

        [Fact]
        public void Rail_BookmarksLeftOfIcon_ShiftsPanelsAndWidensTipSize()
        {
            var doc = NativeTooltipDocument.FromPayload(GunPayload());
            var plan = NativeTooltipLayout.ComputePlan(
                doc, FixedMeasure, 15, 1f, 1024, 576);

            int blockH = NativeTooltipLayout.Px(
                NativeTooltipLayout.RailBlockHBase, 1f);
            int gap = NativeTooltipLayout.Px(
                NativeTooltipLayout.RailBlockGapBase, 1f);
            int padX = NativeTooltipLayout.Px(
                NativeTooltipLayout.RailTextPadXBase, 1f);

            Assert.Equal(2, plan.RailBlocks.Count);
            var first = plan.RailBlocks[0];
            var last = plan.RailBlocks[1];
            Assert.Equal("长枪", first.Text);
            Assert.Equal("突击步枪", last.Text);
            // 最宽块贴 tip 左缘；较窄块右移，所有块右缘对齐
            Assert.Equal(last.Rect.Width - first.Rect.Width, first.Rect.X);
            Assert.Equal(0, last.Rect.X);
            Assert.Equal(last.Rect.Right, first.Rect.Right);
            Assert.Equal(24 + padX * 2, first.Rect.Width);       // 2 CJK × 12
            Assert.Equal(48 + padX * 2, last.Rect.Width);       // 4 CJK × 12
            // 块高固定，自上而下等距排列，起点与图标顶端齐平
            Assert.Equal(blockH, first.Rect.Height);
            Assert.Equal(blockH, last.Rect.Height);
            Assert.Equal(plan.IconRect.Y, first.Rect.Y);
            Assert.Equal(first.Rect.Bottom + gap, last.Rect.Y);
            // 列宽扣除与图标的重叠后并入 tip，书签右缘以 1px 重叠贴合图标左缘
            Assert.Equal(last.Rect.Width - (plan.IconRect.Left - plan.IntroPanel.X + 1), plan.RailShift);
            Assert.Equal(plan.RailShift, plan.IntroPanel.X);
            Assert.Equal(plan.IconRect.Left + 1, first.Rect.Right);
            Assert.Equal(plan.IconRect.Left + 1, last.Rect.Right);
            Assert.Equal(plan.IntroPanel.Right + plan.Subs[0].Panel.Width,
                plan.TipSize.Width);
            Assert.Equal(plan.IntroPanel.Right, plan.Subs[0].Panel.X);
        }

        [Fact]
        public void Rail_SingleText_IsOneBookmark()
        {
            JObject p = GunPayload();
            p["document"]["rail"] = new JArray("长枪");
            var plan = NativeTooltipLayout.ComputePlan(
                NativeTooltipDocument.FromPayload(p), FixedMeasure, 15, 1f, 1024, 576);
            Assert.Single(plan.RailBlocks);
            Assert.Equal("长枪", plan.RailBlocks[0].Text);
        }

        [Fact]
        public void MagazineRow_WhiteDividerIconAndNameLine_ThenAmmoLine()
        {
            var doc = NativeTooltipDocument.FromPayload(GunPayload());
            var withMag = NativeTooltipLayout.ComputePlan(
                doc, FixedMeasure, 15, 1f, 1024, 576);

            JObject noMagPayload = GunPayload();
            noMagPayload["document"]["magazine"] = JValue.CreateNull();
            var noMag = NativeTooltipLayout.ComputePlan(
                NativeTooltipDocument.FromPayload(noMagPayload),
                FixedMeasure, 15, 1f, 1024, 576);

            Assert.True(withMag.MagazineRow.IsEmpty == false);
            Assert.True(noMag.MagazineRow.IsEmpty, "无 magazine 键不占位");
            // 第一行高 = max(字号行高, 图标边长)，图标垂直居中
            int iconPx = NativeTooltipLayout.Px(
                NativeTooltipLayout.MagIconBase, 1f);
            int fontLine = NativeTooltipLayout.Px(
                NativeTooltipLayout.FontPxBase * 1.25f, 1f);
            int lineGap = NativeTooltipLayout.Px(
                NativeTooltipLayout.MagLineGapBase, 1f);
            int nameLineH = Math.Max(fontLine, iconPx);
            Assert.Equal(iconPx, withMag.MagazineIconRect.Width);
            Assert.Equal(iconPx, withMag.MagazineIconRect.Height);
            Assert.Equal(withMag.MagazineRow.X, withMag.MagazineIconRect.X);
            Assert.Equal(withMag.MagazineRow.Y + (nameLineH - iconPx) / 2,
                withMag.MagazineIconRect.Y);
            int gap = NativeTooltipLayout.Px(
                NativeTooltipLayout.MagIconTextGapBase, 1f);
            Assert.Equal(withMag.MagazineIconRect.Right + gap,
                withMag.MagazineTextLeftPx);
            Assert.Equal(withMag.MagazineRow.Y + (nameLineH - fontLine) / 2,
                withMag.MagazineNameTopPx);
            // 第二行 = 子弹类型，与弹夹名同左缘
            Assert.Equal("4.7mm 无壳弹", withMag.MagazineAmmo);
            // 第二行接在完整图标行之后，而非垂直居中的名称字盒之后。
            Assert.Equal(withMag.MagazineRow.Top + nameLineH + lineGap,
                withMag.MagazineAmmoTopPx);
            Assert.Equal(nameLineH + lineGap + fontLine,
                withMag.MagazineRow.Height);
            // 白线在正文与弹夹框之间
            Assert.True(withMag.MagazineDividerY > 0);
            Assert.True(withMag.MagazineDividerY < withMag.MagazineRow.Top);
            // 整 tip 因此变高（同内容无弹夹框对照）
            Assert.True(withMag.TipSize.Height > noMag.TipSize.Height);
            Assert.True(withMag.IntroPanel.Height > noMag.IntroPanel.Height);
            Assert.Equal("11 号 4.7mm 弹夹", withMag.MagazineName);
            Assert.Equal("ammo_ghren_47", withMag.MagazineIconName);
        }

        [Fact]
        public void AttachmentsSubBox_NameThenIndentedEffect_AndMirrorRestoresOffsets()
        {
            var doc = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'G11','icon':{'kind':'item','name':'x'},
                'profile':'dense',
                'sections':[
                    {'role':'intro','runs':[{'text':'照亮前方'}]},
                    {'role':'sub','kind':'attachments','title':'配件',
                     'rows':[
                        {'name':'夜视','icon':'mod_expand',
                         'runs':[{'text':' +10%'}]},
                        {'name':'扩容','runs':[{'text':' +5'}]}],
                     'runs':[{'text':'回退文本'}]}]}"));
            var plan = NativeTooltipLayout.ComputePlan(
                doc, FixedMeasure, 15, 1f, 1024, 576, options: LayoutOptions.Legacy339);

            Assert.Single(plan.Subs);
            NativeTooltipLayout.Plan.SubBox box = plan.Subs[0];
            Assert.True(box.Attachments);
            Assert.Empty(box.Lines);
            Assert.NotEmpty(box.TitleLines);
            Assert.Equal(2, box.Rows.Count);

            int pad = NativeTooltipLayout.Px(
                NativeTooltipLayout.PanelPadBase, 1f);
            int iconPx = NativeTooltipLayout.Px(
                NativeTooltipLayout.AttachIconBase, 1f);
            int iconGap = NativeTooltipLayout.Px(
                NativeTooltipLayout.AttachIconGapBase, 1f);
            int rowGap = NativeTooltipLayout.Px(
                NativeTooltipLayout.AttachRowGapBase, 1f);
            int titleGap = NativeTooltipLayout.Px(
                NativeTooltipLayout.AttachTitleGapBase, 1f);
            const int effectGap = 1;
            const int rowTextH = 15 + effectGap + 15;

            Assert.Equal(pad, box.ContentLeftPx - box.Panel.X);
            Assert.Equal(box.Panel.Y + pad, box.ContentTopPx);
            Assert.Equal(box.ContentTopPx, box.TitleTopPx);

            var first = box.Rows[0];
            var second = box.Rows[1];
            Assert.Equal("mod_expand", first.IconName);
            Assert.False(first.IconIsNpc);
            Assert.Null(second.IconName);
            Assert.Equal("夜视", LineText(first.Lines[0]));
            Assert.Equal("+10%", LineText(first.EffectLines[0]));
            Assert.Equal(first.TextLeftPx + 12, first.EffectLeftPx);
            Assert.Equal(first.TextTopPx + 15 + effectGap, first.EffectTopPx);
            Assert.Equal(box.Panel.X + pad, first.IconRect.X);
            Assert.Equal(iconPx, first.IconRect.Width);
            Assert.Equal(iconPx, first.IconRect.Height);
            Assert.Equal(first.IconRect.Right + iconGap, first.TextLeftPx);
            Assert.Equal(second.IconRect.Right + iconGap, second.TextLeftPx);
            Assert.Equal(first.IconRect.X, second.IconRect.X);
            Assert.Equal(first.TextTopPx + rowTextH + rowGap, second.TextTopPx);
            Assert.True(first.TextTopPx >= box.TitleTopPx + titleGap);
            Assert.Equal(second.TextTopPx + rowTextH + pad, box.Panel.Bottom);

            Rectangle panel0 = box.Panel;
            Rectangle icon0 = first.IconRect;
            int textLeft0 = first.TextLeftPx;
            int effectLeft0 = first.EffectLeftPx;
            plan.MirrorHorizontally();
            plan.MirrorHorizontally();
            Assert.Equal(panel0, box.Panel);
            Assert.Equal(icon0, first.IconRect);
            Assert.Equal(textLeft0, first.TextLeftPx);
            Assert.Equal(effectLeft0, first.EffectLeftPx);
        }

        [Fact]
        public void AcquisitionSubBox_CategoryThenNpcChild_UsesDepthAndNpcIcon()
        {
            var doc = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'夜视仪','icon':{'kind':'item','name':'x'},
                'profile':'dense',
                'sections':[
                    {'role':'intro','runs':[{'text':'照亮前方'}]},
                    {'role':'sub','kind':'acquisition','title':'获取方式',
                     'rows':[
                        {'name':'NPC商店'},
                        {'name':'Andy Law','icon':'Andy Law','depth':1,
                         'runs':[{'text':' ($100)'}]}]}]}"));
            var plan = NativeTooltipLayout.ComputePlan(
                doc, FixedMeasure, 15, 1f, 1024, 576);
            Assert.Single(plan.Subs);
            var rows = plan.Subs[0].Rows;
            Assert.Equal(2, rows.Count);
            Assert.False(rows[0].IconIsNpc);
            Assert.True(rows[1].IconIsNpc);
            Assert.Equal(1, doc.Sections[1].Rows[1].Depth);
            Assert.True(rows[0].IconRect.IsEmpty, "大类不占图标列");
            Assert.Equal(plan.Subs[0].ContentLeftPx, rows[0].TextLeftPx);
            Assert.Equal(rows[0].TextLeftPx + 8, rows[1].IconRect.X);
            Assert.True(rows[1].TextLeftPx > rows[1].IconRect.X);
            Assert.Equal("Andy Law ($100)", LineText(rows[1].Lines[0]));
            Assert.Empty(rows[1].EffectLines);
        }

        [Fact]
        public void ModInfoSubBox_ParentGroupsAndEffectOnlyChildren_UseDepthWithoutIcons()
        {
            var doc = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'龙迹截拳卡','icon':{'kind':'item','name':'x'},
                'profile':'dense',
                'sections':[
                    {'role':'intro','runs':[{'text':'用于改装的中等材料'}]},
                    {'role':'sub','kind':'modinfo','title':'配件信息',
                     'rows':[
                        {'name':'装配要求'},
                        {'depth':1,'runs':[{'text':'插件位置：','color':'#66CC66'},{'text':'手环'}]},
                        {'name':'属性与效果'},
                        {'depth':1,'runs':[{'text':'动作类型 → 截拳'}]}]}]}"));
            Assert.Equal(4, doc.Sections[1].Rows.Count);
            Assert.Equal("", doc.Sections[1].Rows[1].Name);
            var plan = NativeTooltipLayout.ComputePlan(
                doc, FixedMeasure, 15, 1f, 1024, 576);
            var rows = plan.Subs[0].Rows;
            Assert.Equal("装配要求", LineText(rows[0].Lines[0]));
            Assert.Empty(rows[1].Lines);
            Assert.Equal("插件位置：手环", LineText(rows[1].EffectLines[0]));
            Assert.Equal("动作类型 → 截拳", LineText(rows[3].EffectLines[0]));
            Assert.True(rows[0].IconRect.IsEmpty && rows[1].IconRect.IsEmpty,
                "插件信息大类和子级都不占图标列");
            Assert.Equal(rows[0].TextLeftPx + 8, rows[1].TextLeftPx);
            Assert.Equal(rows[1].TextLeftPx, rows[1].EffectLeftPx);
            Assert.Equal(rows[1].TextTopPx, rows[1].EffectTopPx);
        }

        [Fact]
        public void UpgradeLines_ItemIconsStayInDescriptionAndMirrorWithPanel()
        {
            JObject payload = GunPayload("tt-upgrade-icons");
            payload["document"]["rail"] = JValue.CreateNull();
            payload["document"]["magazine"] = JValue.CreateNull();
            payload["document"]["sections"] = new JArray
            {
                new JObject { ["role"] = "intro", ["runs"] = new JArray
                    { new JObject { ["text"] = "简介" } } },
                new JObject { ["role"] = "description", ["runs"] = new JArray
                    { new JObject { ["text"] = "普通描述" } } },
                new JObject
                {
                    ["role"] = "description", ["kind"] = "upgrades", ["title"] = "升阶路线",
                    ["rows"] = new JArray
                    {
                        new JObject { ["name"] = "升自", ["runs"] = new JArray
                            { new JObject { ["text"] = "升自", ["color"] = "#99CCFF" } } },
                        new JObject { ["name"] = "G11", ["icon"] = "weapon_g11", ["depth"] = 1,
                            ["runs"] = new JArray { new JObject { ["text"] = " x1" } } },
                        new JObject { ["name"] = "二阶", ["icon"] = "tier2", ["depth"] = 1,
                            ["runs"] = new JArray { new JObject { ["text"] = " [组件]", ["color"] = "#FFCC00" } } }
                    }
                }
            };
            var plan = NativeTooltipLayout.ComputePlan(
                NativeTooltipDocument.FromPayload(payload), FixedMeasure, 15, 1f, 1024, 576);
            Assert.True(plan.Split, "升阶结构应使用带图标的描述面板");
            NativeTooltipLayout.VisualLine iconLine = null;
            foreach (var line in plan.DescLines)
                if (line.IconName == "weapon_g11") { iconLine = line; break; }
            Assert.NotNull(iconLine);
            Assert.Equal(22, iconLine.IconRect.Width);
            Assert.Equal(22, iconLine.IconRect.Height);
            Assert.Equal(8 + 22 + NativeTooltipLayout.AttachIconGapBase, iconLine.TextOffsetPx);
            Assert.Equal("G11 x1", LineText(iconLine));
            Assert.True(iconLine.LineHeightPx >= 22);
            int inset = plan.DescContentLeftPx + iconLine.IconRect.X - plan.DescPanel.Left;
            Rectangle before = iconLine.IconRect;
            plan.MirrorHorizontally();
            Assert.Equal(plan.DescPanel.Left + inset, plan.DescContentLeftPx + iconLine.IconRect.X);
            plan.MirrorHorizontally();
            Assert.Equal(before, iconLine.IconRect);
        }

        [Fact]
        public void Paint_BlackText_UsesWhiteBackdropOnlyForBlackSlices()
        {
            JObject payload = GunPayload("tt-black-text");
            payload["document"]["rail"] = JValue.CreateNull();
            payload["document"]["magazine"] = JValue.CreateNull();
            payload["document"]["sections"] = new JArray
            {
                new JObject
                {
                    ["role"] = "intro",
                    ["runs"] = new JArray
                    {
                        new JObject { ["text"] = "黑字", ["color"] = "#000000" },
                        new JObject { ["text"] = "普通" }
                    }
                }
            };
            using (Control a = Anchor())
            using (var catalog = new CF7Launcher.Guardian.Hud.Loot.LootIconCatalog(FindIconsDir()))
            using (var w = new NativeTooltipWidget(a, catalog))
            {
                Assert.True(w.Show(payload));
                w.Tick(2000);
                var plan = w.ActivePlan;
                var line = plan.IntroBodyLines[0];
                int blackWidth = (int)Math.Ceiling(line.Slices[0].WidthF);
                Rectangle placed = w.PlacedRect;
                int x = placed.X + plan.IntroContentLeftPx;
                int y = placed.Y + plan.IntroContentTopPx + line.LineHeightPx - 1;
                using (var bmp = new Bitmap(1024, 576))
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.Clear(Color.FromArgb(255, 24, 26, 28));
                    w.Paint(g, 1f, Point.Empty);
                    Color blackBackdrop = bmp.GetPixel(x + blackWidth, y);
                    Color normalBackdrop = bmp.GetPixel(x + blackWidth + 2, y);
                    Assert.Equal(255, blackBackdrop.R);
                    Assert.Equal(255, blackBackdrop.G);
                    Assert.Equal(255, blackBackdrop.B);
                    Assert.True(normalBackdrop.R < 250 || normalBackdrop.G < 250 || normalBackdrop.B < 250,
                        "普通文字片段不应增加白底");
                }
            }
        }

        [Fact]
        public void SideColumn_UsesEstimatedUniformWidthInsteadOfLongestLine()
        {
            string longSkill = new string('长', 400);
            var doc = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'G11','profile':'dense',
                'sections':[
                    {'role':'intro','runs':[{'text':'简介'}]},
                    {'role':'sub','runs':[{'text':'" + longSkill + @"'}]},
                    {'role':'sub','kind':'acquisition','title':'获取方式',
                     'rows':[{'name':'基础防具','depth':1,
                              'runs':[{'text':'（$12500 + 800K）'}]}]}]}"));
            var plan = NativeTooltipLayout.ComputePlan(
                doc, FixedMeasure, 15, 1f, 1024, 576);
            Assert.Equal(2, plan.Subs.Count);
            Assert.InRange(plan.Subs[0].Panel.Width,
                NativeTooltipLayout.DescMinWBase, NativeTooltipLayout.DescMaxWBase);
            Assert.Equal(plan.Subs[0].Panel.Width, plan.Subs[1].Panel.Width);
        }

        [Fact]
        public void FloatingTitle_UsesSeparateLargerRunsBeforeBody()
        {
            var plan = NativeTooltipLayout.ComputePlan(
                NativeTooltipDocument.FromPayload(GunPayload()),
                FixedMeasure, 15, 1f, 1024, 576);
            Assert.NotEmpty(plan.IntroTitleLines);
            Assert.NotEmpty(plan.IntroBodyLines);
            Assert.Equal(NativeTooltipLayout.FloatingTitleFontBase,
                plan.IntroTitleLines[0].Slices[0].FontSize);
            Assert.Equal("G11 突击步枪", LineText(plan.IntroTitleLines[0]));
            Assert.DoesNotContain("G11 突击步枪", LineText(plan.IntroBodyLines[0]));
            Assert.True(plan.IntroTitleTopPx < plan.IntroContentTopPx);
            Assert.Equal(plan.IntroTitleLines.Count + plan.IntroBodyLines.Count,
                plan.IntroLines.Count);
        }

        [Fact]
        public void WrappedFactionKeyword_KeepsStyleButShowsMarkOnlyAtStart()
        {
            JObject payload = GunPayload("tt-wrapped-faction-keyword");
            payload["document"]["title"] = "普通物品";
            payload["document"]["rail"] = JValue.CreateNull();
            payload["document"]["magazine"] = JValue.CreateNull();
            payload["document"]["sections"] = new JArray
            {
                new JObject
                {
                    ["role"] = "intro",
                    ["runs"] = new JArray
                    {
                        new JObject { ["text"] = new string('字', 13) + "军阀" }
                    }
                }
            };
            var plan = NativeTooltipLayout.ComputePlan(
                NativeTooltipDocument.FromPayload(payload), FixedMeasure, 15, 1f, 1024, 576);
            var lines = plan.IntroBodyLines.Where(line => line.Slices.Any(slice =>
                NativeTooltipLayout.IsWarlordSlice(slice))).ToArray();
            Assert.Equal(2, lines.Length);
            int pad = NativeTooltipLayout.Px(NativeTooltipLayout.PanelPadBase, 1f);
            int introTextW = plan.IntroPanel.Width - pad * 2;
            float line0Width = lines[0].Slices.Sum(s => s.WidthF)
                + lines[0].Slices.Count(NativeTooltipLayout.HasVisibleFactionMark)
                    * NativeTooltipLayout.FactionMarkAdvancePx(lines[0].Height(15f));
            Assert.True(line0Width <= introTextW, $"First line overflowed: {line0Width} > {introTextW}");
            Assert.Equal("军", string.Concat(lines[0].Slices
                .Where(slice => NativeTooltipLayout.IsWarlordSlice(slice)).Select(slice => slice.Text)));
            Assert.Equal("阀", string.Concat(lines[1].Slices
                .Where(slice => NativeTooltipLayout.IsWarlordSlice(slice)).Select(slice => slice.Text)));
            var fragments = lines.SelectMany(line => line.Slices)
                .Where(slice => NativeTooltipLayout.IsWarlordSlice(slice)).ToArray();
            Assert.Single(fragments, slice => slice.ShowFactionMark);
            Assert.True(fragments[0].ShowFactionMark);
            Assert.False(fragments[1].ShowFactionMark);
            Assert.All(fragments, slice =>
            {
                Assert.True(slice.Underline);
                Assert.Equal(Color.FromArgb(255, 255, 224), slice.Color.Value);
            });
        }

        [Fact]
        public void EnglishFactionKeywordsAdjacentToChinese_ReceiveFactionFormatting_WithoutFalsePositives()
        {
            JObject payload = GunPayload("tt-english-faction-cjk-adjacent");
            payload["document"]["title"] = "番茄炒蛋";
            payload["document"]["rail"] = JValue.CreateNull();
            payload["document"]["magazine"] = JValue.CreateNull();
            payload["document"]["sections"] = new JArray
            {
                new JObject
                {
                    ["role"] = "intro",
                    ["runs"] = new JArray
                    {
                        new JObject
                        {
                            ["text"] = "King爱吃。\nKING的专用改造版冲锋枪\n与Blue切磋\n"
                                + "使用后获得完整的the girl装扮套装。\nPIG本命年项链\n"
                                + "General的指令\ntracking cowboy bluetooth pigment"
                        }
                    }
                }
            };
            var plan = NativeTooltipLayout.ComputePlan(
                NativeTooltipDocument.FromPayload(payload), FixedMeasure, 15, 1f, 1024, 576);
            var merged = NativeTooltipLayout.MergeLogicalLines(plan.IntroBodyLines);
            var slices = merged.SelectMany(line => line.Slices).ToArray();
            var aSlices = slices.Where(NativeTooltipLayout.IsALegionSlice).ToArray();
            Assert.Equal(new[] { "King", "KING", "Blue", "the girl", "PIG" },
                aSlices.Select(slice => slice.Text).ToArray());
            Assert.All(aSlices, slice =>
            {
                Assert.True(slice.ShowFactionMark);
                Assert.True(slice.Underline);
                Assert.Equal(Color.FromArgb(255, 0, 0), slice.Color.Value);
            });
            var warlordSlice = Assert.Single(slices, NativeTooltipLayout.IsWarlordSlice);
            Assert.Equal("General", warlordSlice.Text);
            Assert.True(warlordSlice.ShowFactionMark);
            Assert.True(warlordSlice.Underline);
            Assert.Equal(Color.FromArgb(255, 255, 224), warlordSlice.Color.Value);
            string plainText = string.Concat(slices.Where(slice =>
                !NativeTooltipLayout.IsALegionSlice(slice) && !NativeTooltipLayout.IsWarlordSlice(slice))
                .Select(slice => slice.Text));
            Assert.Contains("tracking cowboy bluetooth pigment", plainText);
        }

        [Fact]
        public void WrappedExplicitFactionTitle_AccountsForMarkWidth_AndNeverRepeatsMark()
        {
            var titleRun = new NativeTooltipRun("Andy套装碎片", Color.FromArgb(255, 0, 0),
                true, false, true, NativeTooltipLayout.FloatingTitleFontBase, null)
            {
                Faction = NativeTooltipFaction.ALegion,
                FactionOccurrence = 1,
                ShowFactionMark = true
            };
            const int maxWidthPx = 80;
            var wrapped = NativeTooltipLayout.WrapRuns(
                new List<NativeTooltipRun> { titleRun }, maxWidthPx, FixedMeasure, 15f);
            Assert.Equal(2, wrapped.Count);
            Assert.Equal("Andy套装", LineText(wrapped[0]));
            Assert.Equal("碎片", LineText(wrapped[1]));
            Assert.True(wrapped[0].Slices.Single().ShowFactionMark);
            var line2Slice = Assert.Single(wrapped[1].Slices);
            Assert.False(line2Slice.ShowFactionMark);
            Assert.Equal("碎片", line2Slice.Text);
            foreach (var line in wrapped)
            {
                float w = line.Slices.Sum(s => s.WidthF)
                    + line.Slices.Count(NativeTooltipLayout.HasVisibleFactionMark)
                        * NativeTooltipLayout.FactionMarkAdvancePx(line.Height(15f));
                Assert.True(w <= maxWidthPx, $"Wrapped title line exceeded maxWidthPx: {w} > {maxWidthPx}");
                Assert.All(line.Slices, slice =>
                {
                    Assert.True(NativeTooltipLayout.IsALegionSlice(slice));
                    Assert.True(slice.Underline);
                    Assert.Equal(Color.FromArgb(255, 0, 0), slice.Color.Value);
                });
            }

            JObject payload = GunPayload("tt-andy-title-real-widget");
            payload["document"]["title"] = "Andy套装碎片";
            payload["document"]["rail"] = JValue.CreateNull();
            payload["document"]["magazine"] = JValue.CreateNull();
            payload["document"]["sections"] = new JArray
            {
                new JObject { ["role"] = "intro", ["runs"] = new JArray { new JObject { ["text"] = "收集品 材料" } } }
            };
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a, null, () => 1f, () => 1f))
            {
                Assert.True(w.Show(payload));
                w.Tick(2000);
                var plan = w.ActivePlan;
                int pad = NativeTooltipLayout.Px(NativeTooltipLayout.PanelPadBase, 1f);
                int introTextW = plan.IntroPanel.Width - pad * 2;
                Assert.Equal(1, plan.IntroTitleLines.SelectMany(l => l.Slices)
                    .Count(NativeTooltipLayout.HasVisibleFactionMark));
                foreach (var line in plan.IntroTitleLines)
                {
                    float lineW = line.Slices.Sum(s => s.WidthF)
                        + line.Slices.Count(NativeTooltipLayout.HasVisibleFactionMark)
                            * NativeTooltipLayout.FactionMarkAdvancePx(line.Height(plan.LineHeightIntroPx));
                    Assert.True(lineW <= introTextW,
                        $"Widget title line '{LineText(line)}' overflowed: {lineW} > {introTextW}");
                }
                using (var bmp = PaintLayout(w, a.Size))
                {
                    Rectangle rightPadStrip = new Rectangle(
                        w.PlacedRect.X + plan.IntroPanel.Right - pad,
                        w.PlacedRect.Y + plan.IntroTitleTopPx,
                        pad,
                        Math.Max(1, plan.IntroContentTopPx - plan.IntroTitleTopPx));
                    Assert.False(HasColor(bmp, rightPadStrip, c => c.R > 180 && c.G < 60 && c.B < 60),
                        "Title text must not bleed into right padding");
                }
            }
        }

        [Fact]
        public void ExplicitFactionTitles_UseWholeStyle_AndBeastKeywordsStayBounded()
        {
            JObject andyPayload = GunPayload("tt-title-explicit-a-legion");
            andyPayload["document"]["title"] = "Andy套装碎片";
            andyPayload["document"]["sections"] = new JArray
            {
                new JObject
                {
                    ["role"] = "intro",
                    ["runs"] = new JArray { new JObject { ["text"] = "普通简介" } }
                }
            };
            var andyPlan = NativeTooltipLayout.ComputePlan(
                NativeTooltipDocument.FromPayload(andyPayload), FixedMeasure, 15, 1f, 1024, 576);
            var andyTitle = andyPlan.IntroTitleLines[0].Slices.Single();
            Assert.Equal("Andy套装碎片", andyTitle.Text);
            Assert.True(NativeTooltipLayout.IsALegionSlice(andyTitle));
            Assert.True(andyTitle.Underline);
            Assert.Equal(Color.FromArgb(255, 0, 0), andyTitle.Color.Value);
            Assert.DoesNotContain(andyPlan.IntroBodyLines.SelectMany(line => line.Slices),
                slice => NativeTooltipLayout.IsALegionSlice(slice));

            JObject beastPayload = GunPayload("tt-title-explicit-noah");
            beastPayload["document"]["title"] = "兽王碎片";
            beastPayload["document"]["sections"] = new JArray
            {
                new JObject
                {
                    ["role"] = "intro",
                    ["runs"] = new JArray
                    {
                        new JObject { ["text"] = "合成兽王套装必备材料，来自兽王。" }
                    }
                }
            };
            var beastPlan = NativeTooltipLayout.ComputePlan(
                NativeTooltipDocument.FromPayload(beastPayload), FixedMeasure, 15, 1f, 1024, 576);
            var beastTitle = beastPlan.IntroTitleLines[0].Slices.Single();
            Assert.Equal("兽王碎片", beastTitle.Text);
            Assert.True(NativeTooltipLayout.IsNoahSlice(beastTitle));
            Assert.True(beastTitle.Underline);
            Assert.Equal(Color.FromArgb(126, 182, 255), beastTitle.Color.Value);
            var beastSlices = beastPlan.IntroBodyLines.SelectMany(line => line.Slices).ToArray();
            Assert.Equal(2, beastSlices.Count(slice => NativeTooltipLayout.IsNoahSlice(slice)));
            Assert.Contains(beastSlices, slice => slice.Text == "兽王套装"
                && NativeTooltipLayout.IsNoahSlice(slice));
            Assert.Contains(beastSlices, slice => slice.Text == "兽王"
                && NativeTooltipLayout.IsNoahSlice(slice));
            foreach (var plain in beastSlices.Where(slice => !NativeTooltipLayout.IsNoahSlice(slice)))
            {
                Assert.False(plain.Underline);
                Assert.Null(plain.Color);
            }
        }

        [Fact]
        public void FactionKeywords_SplitMixedRuns_WithoutRedColorHeuristic()
        {
            JObject payload = GunPayload("tt-faction-keyword-boundaries");
            payload["document"]["sections"] = new JArray
            {
                new JObject
                {
                    ["role"] = "intro",
                    ["runs"] = new JArray
                    {
                        new JObject { ["text"] = "前丽丽丝后\n" },
                        new JObject { ["text"] = "纯红说明", ["color"] = "#FF0000" }
                    }
                }
            };
            var plan = NativeTooltipLayout.ComputePlan(
                NativeTooltipDocument.FromPayload(payload), FixedMeasure, 15, 1f, 1024, 576);
            var slices = plan.IntroBodyLines.SelectMany(line => line.Slices).ToArray();
            Assert.Equal(new[] { "前", "丽丽丝", "后", "纯红说明" },
                slices.Select(slice => slice.Text).ToArray());
            var keyword = slices.Single(slice => slice.Text == "丽丽丝");
            Assert.True(NativeTooltipLayout.IsALegionSlice(keyword));
            Assert.True(keyword.Underline);
            Assert.Equal(Color.FromArgb(255, 0, 0), keyword.Color.Value);
            foreach (var plain in slices.Where(slice => slice.Text == "前" || slice.Text == "后"))
            {
                Assert.False(NativeTooltipLayout.IsALegionSlice(plain));
                Assert.False(plain.Underline);
                Assert.Null(plain.Color);
            }
            var red = slices.Single(slice => slice.Text == "纯红说明");
            Assert.False(NativeTooltipLayout.IsALegionSlice(red));
            Assert.False(red.Underline);
            Assert.Equal(Color.FromArgb(255, 0, 0), red.Color.Value);
        }

        [Fact]
        public void AndyLaw_FullNameAndVariants_KeepFullALegionCoverage()
        {
            JObject payload = GunPayload("tt-andy-law-full-coverage");
            payload["document"]["rail"] = JValue.CreateNull();
            payload["document"]["magazine"] = JValue.CreateNull();
            payload["document"]["sections"] = new JArray
            {
                new JObject
                {
                    ["role"] = "intro",
                    ["runs"] = new JArray
                    {
                        new JObject { ["text"] = "Andy Law\n" },
                        new JObject { ["text"] = "AndyLaw套装\n" },
                        new JObject { ["text"] = "Andy套装\n" },
                        new JObject { ["text"] = "Andy Lawyer" }
                    }
                },
                new JObject
                {
                    ["role"] = "sub",
                    ["kind"] = "acquisition",
                    ["title"] = "获取方式",
                    ["rows"] = new JArray
                    {
                        new JObject
                        {
                            ["name"] = "Andy Law",
                            ["icon"] = "Andy Law",
                            ["depth"] = 1,
                            ["runs"] = new JArray { new JObject { ["text"] = " ($100)" } }
                        }
                    }
                }
            };
            var plan = NativeTooltipLayout.ComputePlan(
                NativeTooltipDocument.FromPayload(payload), FixedMeasure, 15, 1f, 1024, 576);
            var slices = plan.IntroBodyLines.SelectMany(line => line.Slices).ToArray();
            var aSlices = slices.Where(NativeTooltipLayout.IsALegionSlice).ToArray();
            Assert.Equal(new[] { "Andy Law", "AndyLaw", "Andy", "Andy" },
                aSlices.Select(slice => slice.Text).ToArray());
            var plainSuit = slices.First(slice => slice.Text == "套装" && !NativeTooltipLayout.IsALegionSlice(slice));
            Assert.False(plainSuit.Underline);
            Assert.Contains(slices, slice => slice.Text == " Lawyer" && !NativeTooltipLayout.IsALegionSlice(slice));

            var acqSlices = plan.Subs[0].Rows[0].Lines.SelectMany(line => line.Slices).ToArray();
            var acqAndy = Assert.Single(acqSlices, NativeTooltipLayout.IsALegionSlice);
            Assert.Equal("Andy Law", acqAndy.Text);
            Assert.True(acqAndy.ShowFactionMark);
            Assert.True(acqAndy.Underline);
            Assert.Equal(Color.FromArgb(255, 0, 0), acqAndy.Color.Value);
        }

        [Fact]
        public void Paint_FactionText_InsertsMarksAndUnderlines()
        {
            JObject payload = GunPayload("tt-factions");
            payload["document"]["rail"] = JValue.CreateNull();
            payload["document"]["magazine"] = JValue.CreateNull();
            payload["document"]["sections"] = new JArray
            {
                new JObject
                {
                    ["role"] = "intro",
                    ["runs"] = new JArray
                    {
                        new JObject { ["text"] = "A兵团士兵\n", ["color"] = "#FF0000" },
                        new JObject { ["text"] = "Andy套装与安迪烙\n" },
                        new JObject { ["text"] = "军阀士兵", ["color"] = "#66CC66" }
                    }
                }
            };
            using (Control a = Anchor())
            using (var catalog = new CF7Launcher.Guardian.Hud.Loot.LootIconCatalog(FindIconsDir()))
            using (var w = new NativeTooltipWidget(a, catalog))
            {
                Assert.True(w.Show(payload));
                w.Tick(2000);
                var plan = w.ActivePlan;
                Rectangle placed = w.PlacedRect;
                int lineH = plan.LineHeightIntroPx;
                var mark = new Rectangle(placed.X + plan.IntroContentLeftPx,
                    placed.Y + plan.IntroContentTopPx, lineH, lineH);
                var namedMark = new Rectangle(mark.X, mark.Y + lineH, lineH, lineH);
                var warlordMark = new Rectangle(mark.X, mark.Y + lineH * 2, lineH, lineH);
                using (var bmp = new Bitmap(1024, 576))
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.Clear(Color.FromArgb(255, 24, 26, 28));
                    w.Paint(g, 1f, Point.Empty);
                    int markRed = 0, namedMarkRed = 0, warlordGold = 0, warlordBlack = 0;
                    for (int y = mark.Top; y < warlordMark.Bottom; y++)
                        for (int x = mark.Left; x < warlordMark.Right; x++)
                        {
                            Color pixel = bmp.GetPixel(x, y);
                            if (mark.Contains(x, y) && pixel.R > 240 && pixel.G < 20 && pixel.B < 20)
                                markRed++;
                            if (namedMark.Contains(x, y) && pixel.R > 240
                                && pixel.G < 20 && pixel.B < 20) namedMarkRed++;
                            if (!warlordMark.Contains(x, y)) continue;
                            if (pixel.R > 200 && pixel.G > 200 && pixel.B > 200) warlordGold++;
                            if (pixel.R < 20 && pixel.G < 20 && pixel.B < 20) warlordBlack++;
                        }
                    var underline = new Rectangle(mark.Right + 2, mark.Bottom - 3, 96, 3);
                    var namedUnderline = new Rectangle(namedMark.Right + 2, namedMark.Bottom - 3, 96, 3);
                    var warlordUnderline = new Rectangle(warlordMark.Right + 2, warlordMark.Bottom - 3, 96, 3);
                    int underlineRed = 0, namedUnderlineRed = 0, underlineGold = 0;
                    for (int y = underline.Top; y < warlordUnderline.Bottom; y++)
                        for (int x = underline.Left; x < warlordUnderline.Right; x++)
                        {
                            Color c = bmp.GetPixel(x, y);
                            if (underline.Contains(x, y) && c.R > 240 && c.G < 20 && c.B < 20)
                                underlineRed++;
                            if (namedUnderline.Contains(x, y) && c.R > 240 && c.G < 20 && c.B < 20)
                                namedUnderlineRed++;
                            if (warlordUnderline.Contains(x, y) && c.R > 200 && c.G > 200 && c.B > 200)
                                underlineGold++;
                        }
                    Assert.True(markRed > 0, "红字前应有红色 A兵团行高徽标");
                    Assert.True(namedMarkRed > 0, "Andy 与安迪烙前也应有红色徽标");
                    Assert.True(warlordGold > 0 && warlordBlack > 0, "军阀应有黑黄行高徽标");
                    Assert.True(underlineRed > 0, "A兵团红字应带下划线");
                    Assert.True(namedUnderlineRed > 0, "未着色 A兵团相关文字也应改为红色下划线");
                    Assert.True(underlineGold > 0, "军阀文字应带淡黄色下划线");
                }
            }
        }

        [Fact]
        public void Paint_NoahText_InsertsBlueYellowMarkAndUnderline()
        {
            JObject payload = GunPayload("tt-noah");
            payload["document"]["rail"] = JValue.CreateNull();
            payload["document"]["magazine"] = JValue.CreateNull();
            payload["document"]["sections"] = new JArray
            {
                new JObject
                {
                    ["role"] = "intro",
                    ["runs"] = new JArray
                    {
                        new JObject { ["text"] = "诺亚士兵" }
                    }
                }
            };
            using (Control a = Anchor())
            using (var catalog = new CF7Launcher.Guardian.Hud.Loot.LootIconCatalog(FindIconsDir()))
            using (var w = new NativeTooltipWidget(a, catalog))
            {
                Assert.True(w.Show(payload));
                w.Tick(2000);
                var plan = w.ActivePlan;
                Rectangle placed = w.PlacedRect;
                int lineH = plan.LineHeightIntroPx;
                var mark = new Rectangle(placed.X + plan.IntroContentLeftPx,
                    placed.Y + plan.IntroContentTopPx, lineH, lineH);
                var underline = new Rectangle(mark.Right + 2, mark.Bottom - 3, 96, 3);
                using (var bmp = new Bitmap(1024, 576))
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.Clear(Color.FromArgb(255, 24, 26, 28));
                    w.Paint(g, 1f, Point.Empty);
                    int blue = 0, yellow = 0, underlineBlue = 0;
                    for (int y = mark.Top; y < mark.Bottom; y++)
                        for (int x = mark.Left; x < mark.Right; x++)
                        {
                            Color pixel = bmp.GetPixel(x, y);
                            if (pixel.B > 180 && pixel.B > pixel.R * 1.2) blue++;
                            if (pixel.R > 200 && pixel.G > 200 && pixel.B < 180) yellow++;
                        }
                    for (int y = underline.Top; y < underline.Bottom; y++)
                        for (int x = underline.Left; x < underline.Right; x++)
                        {
                            Color pixel = bmp.GetPixel(x, y);
                            if (pixel.B > 180 && pixel.B > pixel.R * 1.2) underlineBlue++;
                        }
                    Assert.True(blue > 0, "诺亚应有蓝色行高徽标");
                    Assert.True(yellow > 0, "诺亚徽标应保留淡黄色闪电");
                    Assert.True(underlineBlue > 0, "诺亚文字应带浅蓝下划线");
                }
            }
        }

        [Fact]
        public void Paint_ItemTitle_StaysPlain_WhileFactionNameKeepsMark()
        {
            JObject payload = GunPayload("tt-title-faction-whitelist");
            payload["document"]["title"] = "普通物品";
            payload["document"]["rail"] = JValue.CreateNull();
            payload["document"]["magazine"] = JValue.CreateNull();
            payload["document"]["sections"] = new JArray
            {
                new JObject
                {
                    ["role"] = "intro",
                    ["runs"] = new JArray
                    {
                        new JObject { ["text"] = "丽丽丝" }
                    }
                }
            };
            using (Control a = Anchor())
            using (var catalog = new CF7Launcher.Guardian.Hud.Loot.LootIconCatalog(FindIconsDir()))
            using (var w = new NativeTooltipWidget(a, catalog))
            {
                Assert.True(w.Show(payload));
                w.Tick(2000);
                var plan = w.ActivePlan;
                Rectangle placed = w.PlacedRect;
                int lineH = plan.LineHeightIntroPx;
                var title = new Rectangle(placed.X + plan.IntroContentLeftPx,
                    placed.Y + plan.IntroTitleTopPx, 240, lineH);
                var mark = new Rectangle(placed.X + plan.IntroContentLeftPx,
                    placed.Y + plan.IntroContentTopPx, lineH, lineH);
                using (var bmp = new Bitmap(1024, 576))
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.Clear(Color.FromArgb(255, 24, 26, 28));
                    w.Paint(g, 1f, Point.Empty);
                    int titleRed = 0, markRed = 0;
                    for (int y = title.Top; y < title.Bottom; y++)
                        for (int x = title.Left; x < title.Right; x++)
                            if (bmp.GetPixel(x, y).R > 240 && bmp.GetPixel(x, y).G < 20
                                && bmp.GetPixel(x, y).B < 20) titleRed++;
                    for (int y = mark.Top; y < mark.Bottom; y++)
                        for (int x = mark.Left; x < mark.Right; x++)
                            if (bmp.GetPixel(x, y).R > 240 && bmp.GetPixel(x, y).G < 20
                                && bmp.GetPixel(x, y).B < 20) markRed++;
                    Assert.Equal(0, titleRed);
                    Assert.True(markRed > 0, "简介中的丽丽丝保留 A兵团徽标");
                }
            }
        }

        [Fact]
        public void Paint_FactionAliases_InAcquisitionAndIntro_UseFactionColorsAndClearLegacyDarkRed()
        {
            string[] aNames = { "Andy Law", "Boy", "kInG", "pIg", "bLuE", "The Girl",
                "ShopGirl", "Shop Girl", "格格巫", "丽丽丝", "小F" };
            string[] warlordNames = { "军队", "将军", "General", "Gazer" };
            var sourceRows = new JArray();
            for (int i = 0; i < aNames.Length; i++)
                sourceRows.Add(new JObject { ["name"] = aNames[i], ["depth"] = 1 });
            JObject payload = GunPayload("tt-faction-aliases");
            payload["document"]["rail"] = JValue.CreateNull();
            payload["document"]["magazine"] = JValue.CreateNull();
            payload["document"]["sections"] = new JArray
            {
                new JObject
                {
                    ["role"] = "intro",
                    ["runs"] = new JArray
                    {
                        new JObject { ["text"] = "军队\n" },
                        new JObject { ["text"] = "将军\n" },
                        new JObject { ["text"] = "General\n" },
                        new JObject { ["text"] = "Gazer\n" },
                        new JObject { ["text"] = "丧尸\n", ["color"] = "#B22222" },
                        new JObject { ["text"] = "僵尸\n", ["color"] = "#B22222" },
                        new JObject { ["text"] = "驯化\n", ["color"] = "#B22222" },
                        new JObject { ["text"] = "降兵", ["color"] = "#B22222" }
                    }
                },
                new JObject
                {
                    ["role"] = "sub", ["kind"] = "acquisition", ["title"] = "获取方式",
                    ["rows"] = sourceRows
                }
            };
            using (Control a = Anchor())
            using (var catalog = new CF7Launcher.Guardian.Hud.Loot.LootIconCatalog(FindIconsDir()))
            using (var w = new NativeTooltipWidget(a, catalog))
            {
                Assert.True(w.Show(payload));
                w.Tick(2000);
                var plan = w.ActivePlan;
                var source = plan.Subs[0].Rows;
                Rectangle placed = w.PlacedRect;
                int lineH = plan.LineHeightPx;
                int militaryY = placed.Y + plan.IntroContentTopPx;
                using (var bmp = new Bitmap(1024, 576))
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.Clear(Color.FromArgb(255, 24, 26, 28));
                    w.Paint(g, 1f, Point.Empty);
                    Func<Rectangle, bool, int> tintCount = (area, gold) =>
                    {
                        int count = 0;
                        for (int y = area.Top; y < area.Bottom; y++)
                            for (int x = area.Left; x < area.Right; x++)
                            {
                                Color pixel = bmp.GetPixel(x, y);
                                bool match = gold
                                    ? pixel.R > 200 && pixel.G > 200 && pixel.B > 200
                                    : pixel.R > 240 && pixel.G < 20 && pixel.B < 20;
                                if (pixel.A > 200 && match) count++;
                            }
                        return count;
                    };
                    for (int i = 0; i < aNames.Length; i++)
                    {
                        var row = source[i];
                        var mark = new Rectangle(placed.X + row.TextLeftPx,
                            placed.Y + row.TextTopPx, lineH, lineH);
                        var underline = new Rectangle(mark.Right + 2, mark.Bottom - 3, 96, 3);
                        Assert.True(tintCount(mark, false) > 0, aNames[i] + " 来源行应有红色徽标");
                        Assert.True(tintCount(underline, false) > 0,
                            aNames[i] + " 来源行应有红色文字和下划线");
                    }
                    for (int i = 0; i < warlordNames.Length; i++)
                    {
                        int lineHeight = plan.IntroBodyLines[i].LineHeightPx;
                        var mark = new Rectangle(placed.X + plan.IntroContentLeftPx,
                            militaryY, lineHeight, lineHeight);
                        var underline = new Rectangle(mark.Right + 2, mark.Bottom - 3, 96, 6);
                        Assert.True(tintCount(mark, true) > 0, warlordNames[i] + " 应有军阀徽标");
                        Assert.True(tintCount(underline, true) > 0,
                            warlordNames[i] + " 应有淡金色文字和下划线");
                        militaryY += lineHeight;
                    }
                    var legacyDarkRed = new Rectangle(placed.X + plan.IntroContentLeftPx,
                        militaryY, 240, plan.IntroBodyLines.Skip(warlordNames.Length)
                            .Sum(line => line.LineHeightPx));
                    int legacyDarkRedPixels = 0;
                    for (int y = legacyDarkRed.Top; y < legacyDarkRed.Bottom; y++)
                        for (int x = legacyDarkRed.Left; x < legacyDarkRed.Right; x++)
                        {
                            Color pixel = bmp.GetPixel(x, y);
                            if (pixel.R == 178 && pixel.G == 34 && pixel.B == 34) legacyDarkRedPixels++;
                        }
                    Assert.Equal(0, legacyDarkRedPixels);
                }
            }
        }

        [Fact]
        public void Paint_RailBookmarksAndMagazine_DarkTextOnWhiteAndDivider()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                Assert.True(w.Show(GunPayload()));
                w.Tick(2000);   // 淡入走完，取实心像素
                var plan = w.ActivePlan;
                Rectangle placed = w.PlacedRect;
                using (var bmp = new Bitmap(1024, 576))
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.Clear(Color.FromArgb(255, 24, 26, 28));
                    w.Paint(g, 1.0f, Point.Empty);

                    // 每块书签：白底 + 黑字（横向），两者都必须出现
                    foreach (NativeTooltipLayout.Plan.RailBlock railBlock in plan.RailBlocks)
                    {
                        Rectangle block = RectIn(placed, railBlock.Rect);
                        int white = 0, dark = 0;
                        for (int x = block.Left + 1; x < block.Right - 1; x++)
                            for (int y = block.Top + 1; y < block.Bottom - 1; y++)
                            {
                                Color c = bmp.GetPixel(x, y);
                                if (c.R >= 240 && c.G >= 240 && c.B >= 240) white++;
                                else if (c.R <= 120 && c.G <= 120 && c.B <= 120) dark++;
                            }
                        Assert.True(white > 0, "书签块体应为白色");
                        Assert.True(dark > 0, "书签块内应有黑字（85%）");
                    }

                    // 弹夹分隔线：整条白
                    Rectangle panel = RectIn(placed, plan.IntroPanel);
                    int lineWhite = 0, lineTotal = 0;
                    int divY = placed.Y + plan.MagazineDividerY;
                    for (int x = panel.Left + 6; x < panel.Right - 6; x += 3)
                    {
                        lineTotal++;
                        Color c = bmp.GetPixel(x, divY);
                        if (c.R >= 200 && c.G >= 200 && c.B >= 200) lineWhite++;
                    }
                    Assert.True(lineWhite * 2 >= lineTotal,
                        "弹夹框应有白线分隔，命中=" + lineWhite + "/" + lineTotal);

                    // 弹夹名第一行 / 子弹类型第二行都应绘制出文字
                    Rectangle name = new Rectangle(
                        placed.X + plan.MagazineTextLeftPx,
                        placed.Y + plan.MagazineNameTopPx,
                        Math.Max(1, placed.X + plan.MagazineRow.Right
                            - (placed.X + plan.MagazineTextLeftPx)),
                        Math.Max(1, plan.MagazineNameH));
                    Assert.True(BrightPixels(bmp, name) > 3, "弹夹名应被绘制");
                    Rectangle ammo = new Rectangle(
                        placed.X + plan.MagazineTextLeftPx,
                        placed.Y + plan.MagazineAmmoTopPx,
                        Math.Max(1, placed.X + plan.MagazineRow.Right
                            - (placed.X + plan.MagazineTextLeftPx)),
                        Math.Max(1, plan.MagazineAmmoH));
                    // 子弹类型沿用 Web 的 80% 白色；抗锯齿后的像素未必达到
                    // 不透明白字的 200 阈值。保持相同布局，以仅去掉该文字的
                    // 绘制结果作负对照，直接确认第二行存在可见字形。
                    using (var withoutAmmo = new Bitmap(1024, 576))
                    using (Graphics controlGraphics = Graphics.FromImage(withoutAmmo))
                    {
                        controlGraphics.Clear(Color.FromArgb(255, 24, 26, 28));
                        string savedAmmo = plan.MagazineAmmo;
                        try
                        {
                            plan.MagazineAmmo = null;
                            w.Paint(controlGraphics, 1.0f, Point.Empty);
                        }
                        finally { plan.MagazineAmmo = savedAmmo; }
                        int glyphPixels = 0;
                        for (int x = ammo.Left; x < ammo.Right; x++)
                            for (int y = ammo.Top; y < ammo.Bottom; y++)
                                if (bmp.GetPixel(x, y).ToArgb()
                                    != withoutAmmo.GetPixel(x, y).ToArgb()) glyphPixels++;
                        Assert.True(glyphPixels > 3,
                            "子弹类型应被绘制，与无文字对照的差异像素=" + glyphPixels);
                    }
                }
            }
        }

        [Fact]
        public void Fade_MainReachesOpaqueFirst_AndEveryElementExitsTogether()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                Assert.True(w.Show(GunPayload()));
                var plan = w.ActivePlan;
                Rectangle placed = w.PlacedRect;
                Assert.True(plan.Subs.Count >= 2, "样本需至少两个子框");
                Point mainEdge = new Point(placed.X + plan.IntroPanel.X + 12,
                    placed.Y + plan.IntroPanel.Y);
                Point subEdge = new Point(placed.X + plan.Subs[0].Panel.X + 12,
                    placed.Y + plan.Subs[0].Panel.Y);

                using (var bmp = new Bitmap(1024, 576))
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    Color Background = Color.FromArgb(255, 24, 26, 28);

                    // t=520ms：主框（500ms）已实心，子框（675ms/750ms，ease-out 下约 92%）仍清晰半透明
                    w.Tick(520);
                    g.Clear(Background);
                    w.Paint(g, 1.0f, Point.Empty);
                    Color main = bmp.GetPixel(mainEdge.X, mainEdge.Y);
                    Color sub = bmp.GetPixel(subEdge.X, subEdge.Y);
                    Assert.True(main.R >= 250 && main.G >= 250 && main.B >= 250,
                        "主框淡入应先到位，实际=" + main);
                    Assert.True(sub.R < 250 && sub.R > 100,
                        "子框此时应仍半透明，实际=" + sub);

                    // 走完淡入：子框同样实心
                    w.Tick(2000);
                    g.Clear(Background);
                    w.Paint(g, 1f, Point.Empty);
                    Color subDone = bmp.GetPixel(subEdge.X, subEdge.Y);
                    Assert.True(subDone.R >= 250, "淡入结束后子框应实心，实际=" + subDone);

                    // 淡出：共用同一窗口线性归零 → 中途同时变暗，窗口结束同时消失
                    Assert.True(w.Hide("tt-gun"));
                    w.Tick(250);
                    g.Clear(Background);
                    w.Paint(g, 1f, Point.Empty);
                    Color mainMid = bmp.GetPixel(mainEdge.X, mainEdge.Y);
                    Color subMid = bmp.GetPixel(subEdge.X, subEdge.Y);
                    Assert.True(mainMid.R < main.R && mainMid.R > 60,
                        "淡出中途主框应半透明，实际=" + mainMid);
                    Assert.True(subMid.R < subDone.R && subMid.R > 60,
                        "淡出中途子框应半透明，实际=" + subMid);

                    w.Tick(300);   // 累计 550ms > 500ms 窗口
                    Assert.False(w.Visible);
                    g.Clear(Background);
                    w.Paint(g, 1f, Point.Empty);
                    Assert.Equal(Background, bmp.GetPixel(mainEdge.X, mainEdge.Y));
                    Assert.Equal(Background, bmp.GetPixel(subEdge.X, subEdge.Y));
                }
            }
        }

        [Fact]
        public void FadeOutSession_IsInert()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                Assert.True(w.Show(GunPayload()));
                w.OwnerScreenBounds = new Rectangle(100, 100, 60, 40);
                Assert.True(w.Hide("tt-gun"));

                // 淡出中的框不再吃滚轮/命中，也不再向 controller 提供 owner 命中区
                Assert.False(w.OnMouseWheel(new Point(120, 120), -120));
                Assert.False(w.TryScrollAt(new Point(120, 120), -120));
                Assert.False(w.OwnerScreenBounds.HasValue);
                Rectangle b = w.ScreenBounds;
                Assert.False(w.TryHitTest(new Point(b.X + b.Width / 2, b.Y + b.Height / 2)));
                Assert.True(w.Visible, "淡出期间仍需保持可见供合成");

                w.Tick(600);
                Assert.False(w.Visible);
                Assert.False(w.WantsAnimationTick, "淡出结束即停表");
            }
        }

        [Fact]
        public void Fade_EaseOutMatchesCssCubicBezier()
        {
            Assert.Equal(0f, NativeTooltipWidget.EaseOut(0f));
            Assert.Equal(1f, NativeTooltipWidget.EaseOut(1f));
            float mid = NativeTooltipWidget.EaseOut(0.5f);
            Assert.InRange(mid, 0.67f, 0.70f);
            float prev = 0f;
            for (int i = 1; i <= 10; i++)
            {
                float cur = NativeTooltipWidget.EaseOut(i / 10f);
                Assert.True(cur > prev, $"EaseOut must be strictly increasing at i={i}: {cur} <= {prev}");
                prev = cur;
            }
        }

        [Fact]
        public void SameInstanceRefresh_PreservesRevealProgress_AndEndsFadeOut()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                JObject basic = GunPayload("tt-async");
                JArray sections = (JArray)((JObject)basic["document"])["sections"];
                sections.Clear();
                sections.Add(JObject.Parse("{'role':'intro','runs':[{'text':'读取中'}]}"));

                Assert.True(w.Show(basic));
                Assert.True(w.WantsAnimationTick);
                w.Tick(150);
                Assert.True(w.WantsAnimationTick);

                JObject full = GunPayload("tt-async");
                full["revision"] = 2;
                Assert.True(w.Show(full));
                Assert.True(w.WantsAnimationTick, "淡入中同实例异步刷新应保留淡入进度，不瞬跳实心");
                Assert.True(w.ActivePlan.Subs.Count >= 2);

                w.Tick(350); // 累计 500ms：主框完成，子框仍在 675/750ms 淡入内
                Assert.True(w.WantsAnimationTick, "累计 500ms 时主框到位但子框仍继续淡入");

                w.Tick(300); // 累计 800ms > 750ms：全部淡入完成
                Assert.False(w.WantsAnimationTick);

                Assert.True(w.Hide("tt-async"));
                w.Tick(100);
                Assert.True(w.WantsAnimationTick);

                JObject reopen = GunPayload("tt-async");
                reopen["revision"] = 3;
                Assert.True(w.Show(reopen));
                Assert.False(w.WantsAnimationTick, "淡出中被同实例再次触发应立即恢复不透明");
                Assert.Equal("tt-async", w.CurrentRequestId);
            }
        }

        /// <summary>tip 内矩形 → 画布像素矩形（Paint 用 placed - hudOrigin 平移）。</summary>
        private static Rectangle RectIn(Rectangle placed, Rectangle tipRect)
        {
            return new Rectangle(placed.X + tipRect.X, placed.Y + tipRect.Y,
                tipRect.Width, tipRect.Height);
        }

        private static string FindIconsDir()
        {
            DirectoryInfo dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null)
            {
                string candidate = Path.Combine(dir.FullName, "launcher", "web", "icons");
                if (File.Exists(Path.Combine(candidate, "manifest.json"))) return candidate;
                dir = dir.Parent;
            }
            throw new DirectoryNotFoundException("launcher/web/icons not found");
        }

        private static int BrightPixels(Bitmap bmp, Rectangle r)
        {
            int n = 0;
            for (int x = r.Left; x < r.Right; x++)
                for (int y = r.Top; y < r.Bottom; y++)
                {
                    Color c = bmp.GetPixel(x, y);
                    if (c.R >= 200 && c.G >= 200 && c.B >= 200) n++;
                }
            return n;
        }

        // ════════════ layoutType（root 契约：doc.LayoutType，不由 icon 推断）════════════

        private static NativeTooltipDocument IconDoc(string layoutType)
        {
            string lt = layoutType == null ? ""
                : ",'layoutType':'" + layoutType + "'";
            return NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'布局','profile':'dense'" + lt + @",
                'icon':{'kind':'item','name':'x'},
                'sections':[{'role':'intro','runs':[{'text':'简介'}]}]}"));
        }

        [Fact]
        public void Plan_LayoutType_Narrow_UsesNarrowDims_EvenWithIcon()
        {
            var plan = NativeTooltipLayout.ComputePlan(
                IconDoc("narrow"), FixedMeasure, 15, 1f, 1024, 576);
            Assert.False(plan.LayoutWide);
            // narrow: intro 宽 120、icon 111、icon-text 间距 11、min-h 140
            Assert.Equal(120, plan.IntroPanel.Width);
            Assert.Equal(111, plan.IconRect.Width);
            Assert.True(plan.IntroPanel.Height >= 140);
        }

        [Fact]
        public void Plan_LayoutType_DefaultsWide_And_WideDims()
        {
            // 缺省 / 显式 wide / 非法值 → wide（文档侧已归一，plan 层再兜底）
            foreach (string lt in new string[] { null, "wide", "bogus" })
            {
                var plan = NativeTooltipLayout.ComputePlan(
                    IconDoc(lt), FixedMeasure, 15, 1f, 1024, 576);
                Assert.True(plan.LayoutWide, "layoutType=" + (lt ?? "null"));
                Assert.Equal(200, plan.IntroPanel.Width);
                Assert.Equal(144, plan.IconRect.Width);
                var tall = NativeTooltipLayout.ComputePlan(IconDoc(lt), FixedMeasure, 15, 1f, 1024, 660);
                Assert.Equal(192, tall.IconRect.Width);
            }
        }

        // ════════════ dense 检视状态条（input 侧投影 → widget）════════════

        [Fact]
        public void Inspection_Pending_AddsStrip_AbovePanels_GrowsTip()
        {
            var doc = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'检视','profile':'dense',
                'sections':[{'role':'intro','runs':[{'text':'简介'}]}]}"));
            var idle = NativeTooltipLayout.ComputePlan(
                doc, FixedMeasure, 15, 1f, 1024, 576);
            Assert.True(idle.InspStrip.IsEmpty, "无投影 → 无状态条");

            var pend = NativeTooltipLayout.ComputePlan(
                doc, FixedMeasure, 15, 1f, 1024, 576, "pending");
            Assert.False(pend.InspStrip.IsEmpty);
            Assert.Equal(NativeTooltipLayout.Px(
                NativeTooltipLayout.InspMinHBase, 1f), pend.InspStrip.Height);
            Assert.Equal(0, pend.InspStrip.Y);
            Assert.True(pend.InspStrip.Width <= pend.TipSize.Width);
            Assert.True(pend.InspMeterW > 0, "pending 须有进度槽");
            int off = pend.InspStrip.Height
                + NativeTooltipLayout.Px(NativeTooltipLayout.InspMarginBase, 1f);
            Assert.Equal(idle.IntroPanel.Y + off, pend.IntroPanel.Y);
            Assert.Equal(idle.TipSize.Height + off, pend.TipSize.Height);
        }

        [Fact]
        public void Inspection_Inspect_CollapsesToThinBar_ScanIdle_None()
        {
            var doc = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'检视','profile':'dense',
                'sections':[{'role':'intro','runs':[{'text':'简介'}]}]}"));
            var ins = NativeTooltipLayout.ComputePlan(
                doc, FixedMeasure, 15, 1f, 1024, 576, "inspect");
            Assert.False(ins.InspStrip.IsEmpty);
            Assert.Equal(NativeTooltipLayout.Px(
                NativeTooltipLayout.InspCollapsedHBase, 1f), ins.InspStrip.Height);
            Assert.True(ins.InspMeterW == 0, "inspect 无进度槽（meter display:none）");

            foreach (string st in new string[] { "scan", "idle", null, "bogus" })
            {
                var p = NativeTooltipLayout.ComputePlan(
                    doc, FixedMeasure, 15, 1f, 1024, 576, st);
                Assert.True(p.InspStrip.IsEmpty, "state=" + (st ?? "null"));
            }
        }

        [Fact]
        public void Inspection_NonDense_NoStrip()
        {
            // 状态条是 dense 专属（web ensureInspectionStatus 仅 dense 创建）
            var simple = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'简','profile':'simple',
                'icon':{'kind':'item','name':'x'},
                'sections':[{'role':'intro','runs':[{'text':'x'}]}]}"));
            var p1 = NativeTooltipLayout.ComputePlan(
                simple, FixedMeasure, 15, 1f, 1024, 576, "pending");
            Assert.True(p1.InspStrip.IsEmpty);

            var pinned = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'钉','profile':'pinned',
                'sections':[{'role':'intro','runs':[{'text':'x'}]}]}"));
            var p2 = NativeTooltipLayout.ComputePlan(
                pinned, FixedMeasure, 15, 1f, 1024, 576, "inspect");
            Assert.True(p2.InspStrip.IsEmpty);
        }

        [Fact]
        public void Widget_SetInspectionState_ProjectsIntoPlan_AndClearsOnHide()
        {
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                Assert.True(w.Show(LongDensePayload()));
                Assert.True(w.ActivePlan.InspStrip.IsEmpty);

                w.SetInspectionState("pending", 800);
                Assert.Equal("pending", w.CurrentInspectionState);
                Assert.False(w.ActivePlan.InspStrip.IsEmpty,
                    "pending 投影应出现在排版计划");
                Assert.True(w.ActivePlan.InspStrip.Height >= 10, "pending 为全高条");

                w.SetInspectionState("inspect", 0);
                Assert.True(w.ActivePlan.InspStrip.Height <= 4,
                    "inspect 稳态折叠为细条");

                w.SetInspectionState("idle", 0);
                Assert.True(w.ActivePlan.InspStrip.IsEmpty);

                w.SetInspectionState("pending", 500);
                Assert.True(w.Hide("tt-long"));
                Assert.True("idle" == w.CurrentInspectionState, "hide 应清投影态");
            }
        }

        [Fact]
        public void Wheel_DenseScrollable_NoOwner_LimitedToClientRect()
        {
            // root 约定：ownerRect 缺失时至少限定 Flash 客户区，不全屏吞轮。
            using (Control a = Anchor())   // 无 handle → client 域 = (0,0,1024,576)
            using (var w = new NativeTooltipWidget(a))
            {
                Assert.True(w.Show(LongDensePayload()));
                Assert.True(w.Scrollable);
                Assert.False(w.OnMouseWheel(new Point(-50, 20), -120),
                    "客户区外不消费");
                Assert.False(w.OnMouseWheel(new Point(2000, 20), -120),
                    "客户区外不消费");
                Assert.True(w.OnMouseWheel(new Point(20, 20), -120),
                    "客户区内消费");
            }
        }

        [Fact]
        public void Icon_SkillKind_ResolvesViaSharedManifest()
        {
            // 技能图标与物品共用 icons/manifest.json（烘焙剥「图标-」前缀，裸技能名为键）：
            // 无需第二目录——catalog.TryGet(技能名) 直接命中 manifest 条目。
            string dir = Path.Combine(Path.GetTempPath(),
                "tt-icons-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(dir);
            try
            {
                using (var b = new Bitmap(4, 4))
                    b.Save(Path.Combine(dir, "s.png"), System.Drawing.Imaging.ImageFormat.Png);
                File.WriteAllText(Path.Combine(dir, "manifest.json"),
                    "{ \"斩铁\": { \"f1\": \"s.png\" } }");
                using (var cat = new CF7Launcher.Guardian.Hud.Loot.LootIconCatalog(
                    dir, null, 4L * 1024 * 1024, null))
                {
                    CF7Launcher.Guardian.Hud.Loot.LootIconCatalog.LootIconFrames frames;
                    Assert.True(cat.TryGet("斩铁", out frames),
                        "技能名应命中共享 manifest（kind:skill 无独立目录）");
                    Assert.NotNull(frames.First);
                }
                // kind:"skill" 文档照常保留 icon 槽，由 name 直接解析
                NativeTooltipDocument doc = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                    'version':1,'title':'技能注释','profile':'dense',
                    'icon':{'kind':'skill','name':'斩铁'},
                    'sections':[{'role':'intro','runs':[{'text':'技能说明'}]}]}"));
                Assert.NotNull(doc.Icon);
                Assert.False(doc.Icon.IsItem);
                var plan = NativeTooltipLayout.ComputePlan(doc, FixedMeasure, 15, 1f, 1024, 576);
                Assert.Equal("斩铁", plan.IconName);
                Assert.False(plan.IconRect.IsEmpty);
            }
            finally { try { Directory.Delete(dir, true); } catch { } }
        }

        // ════════════ 行高 = 行内最大 run 字号 × em（root-font-probe Edge DOM 实证）════════════

        [Fact]
        public void Wrap_RunFontSize_RaisesThatLineHeight_LineBox()
        {
            // Edge DOM 实证（root-font-probe ryu-ichimonji web.json fontProbe）：
            // 12px 正文 → computed line-height 15px（1.25）；20px run → 25px。
            var runs = new List<NativeTooltipRun>
            {
                new NativeTooltipRun("普通行\n", null, false),
                new NativeTooltipRun("大字行", null, false, false, false, 20, null)
            };
            var lines = NativeTooltipLayout.WrapRuns(runs, 400, FixedMeasure, 15f);
            Assert.Equal(2, lines.Count);
            Assert.Equal(15f, lines[0].LineHeightF);
            Assert.Equal(25f, lines[1].LineHeightF);
            Assert.Equal(25, lines[1].LineHeightPx);
        }

        [Fact]
        public void Wrap_BigFontSoftWrap_RecalcsHeadAndCarryHeights()
        {
            // 软折进位：大字 run 断行后，头行/余行各按行内最大字号重算——
            // 高度不能由构造期常量或上一行残留带出。
            var runs = new List<NativeTooltipRun>
            {
                new NativeTooltipRun("小字\n", null, false),
                new NativeTooltipRun("大字大字大字", null, false, false, false, 20, null)
            };
            // maxW=50：宽字 12px/字，一行至多 4 字 → 大字段折成 2 行
            var lines = NativeTooltipLayout.WrapRuns(runs, 50, FixedMeasure, 15f);
            Assert.Equal(3, lines.Count);
            Assert.Equal(15f, lines[0].LineHeightF);
            Assert.Equal(25f, lines[1].LineHeightF);
            Assert.Equal(25f, lines[2].LineHeightF);
        }

        [Fact]
        public void Wrap_LateBigFontRun_RaisesWholeLine_NotNext()
        {
            // 行内后段才出现大字号 run → 本行整体抬高（line box = max(inline)），
            // 不回填前行、不遗留到下一行。
            var runs = new List<NativeTooltipRun>
            {
                new NativeTooltipRun("前段小字", null, false),
                new NativeTooltipRun("后段大", null, false, false, false, 20, null),
                new NativeTooltipRun("\n收尾", null, false)
            };
            var lines = NativeTooltipLayout.WrapRuns(runs, 400, FixedMeasure, 15f);
            Assert.Equal(2, lines.Count);
            Assert.Equal(25f, lines[0].LineHeightF);
            Assert.Equal(15f, lines[1].LineHeightF);
        }

        [Fact]
        public void Wrap_FontFace_PreservesSemanticField_OnSlices()
        {
            // fontFace 语义字段随 run→slice 保留（parity 核对用）；渲染端有效
            // 基线 = 正文体（legacy FONT FACE 畸形 style 实证），此处不断言字体名。
            var runs = new List<NativeTooltipRun>
            {
                new NativeTooltipRun("明朝体\n", null, false, false, false, null, "MS Mincho"),
                new NativeTooltipRun("宋体尾", null, false)
            };
            var lines = NativeTooltipLayout.WrapRuns(runs, 400, FixedMeasure, 15f);
            Assert.Equal(2, lines.Count);
            Assert.Equal("MS Mincho", lines[0].Slices[0].FontFace);
            Assert.Null(lines[1].Slices[0].FontFace);
            Assert.Equal(15f, lines[0].LineHeightF);
        }

        [Fact]
        public void Plan_PlainBigFont_PanelGrowsByActualHeights()
        {
            // plain 路径（lh 1.5）：20px run → 行高 30；面板高按逐行真实高
            // 浮点累加，不再按常量压算。
            var doc = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'profile':'simple',
                'sections':[{'role':'intro','runs':[
                    {'text':'小行'}, {'text':'\n'},
                    {'text':'大行','fontSize':20}]}]}"));
            var plan = NativeTooltipLayout.ComputePlan(doc, FixedMeasure, 18f, 1f, 1024, 576);
            Assert.True(plan.Plain);
            Assert.Equal(2, plan.IntroLines.Count);
            Assert.Equal(18f, plan.IntroLines[0].LineHeightF);
            Assert.Equal(30f, plan.IntroLines[1].LineHeightF);
            // padY=10×2 + 18+30 = 68
            Assert.Equal(68, plan.IntroPanel.Height);
        }

        [Theory]
        [InlineData(1024, 576, 2, false)]
        [InlineData(1024, 576, 70, true)]
        [InlineData(220, 400, 2, true)]
        public void GroupedRichReading_ContainsAllSectionsAtFinalWidth(int width, int height, int introCount, bool whole)
        {
            string Text(string prefix, int count) => string.Join("\n",
                System.Linq.Enumerable.Select(System.Linq.Enumerable.Range(1, count), i => prefix + i));
            JObject Section(string role, string prefix, int count) => new JObject {
                ["role"] = role, ["runs"] = new JArray(new JObject { ["text"] = Text(prefix, count) })
            };
            var document = new JObject { ["version"] = 1, ["profile"] = "dense", ["title"] = "物品",
                ["rail"] = new JArray("长枪", "步枪"), ["magazine"] = new JObject { ["name"] = "弹夹" },
                ["sections"] = new JArray(Section("intro", "I", introCount), Section("description", "长正文行D", 41),
                    Section("sub", "A", 41), Section("sub", "B", 41), Section("sub", "C", 41)) };
            var plan = NativeTooltipLayout.ComputePlan(NativeTooltipDocument.FromDocument(document),
                FixedMeasure, 15f, 1f, width, height, "pending");
            Assert.Equal(whole ? NativeTooltipLayout.ReadingTarget.WholeRich : NativeTooltipLayout.ReadingTarget.Side, plan.Target);
            Assert.InRange(plan.TipSize.Width, 1, width - 16);
            Assert.InRange(plan.TipSize.Height, 1, height - 16);
            Assert.True(new Rectangle(Point.Empty, plan.TipSize).Contains(plan.ScrollViewportRect));
            Assert.Equal(2, plan.RailBlocks.Count);
            Assert.False(plan.MagazineRow.IsEmpty);
            Assert.Equal("I" + introCount, LineText(plan.IntroBodyLines[plan.IntroBodyLines.Count - 1]));
            Assert.Equal("长正文行D41", LineText(plan.DescLines[plan.DescLines.Count - 1]));
            Assert.Equal(3, plan.Subs.Count);
            var bottom = plan.Subs[2];
            Assert.Equal("C41", LineText(bottom.Lines[bottom.Lines.Count - 1]));
            Assert.Equal(bottom.Panel.Bottom, plan.ScrollViewportRect.Bottom + plan.MaxOffsetPx);
        }

        [Fact]
        public void Plan_SideScroll_VariableHeights_IncludeEntireLastLine()
        {
            // 128px 侧栏减上下各 4px 留下 120px，最后一个大字额外占 10px。
            const string lineText = "第N行描述说明文字啊"; // 9 字 ≈102px < descTextW 146
            var parts = new List<string>();
            for (int i = 0; i < 11; i++)
            {
                if (i > 0) parts.Add("{'text':'\\n'}");
                parts.Add("{'text':'" + lineText + "'"
                    + (i == 10 ? ",'fontSize':20" : "") + "}");
            }
            string runsJson = string.Join(",", parts.ToArray());
            var docBig = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'profile':'dense',
                'sections':[{'role':'description','runs':[" + runsJson + "]}]}"));
            var planBig = NativeTooltipLayout.ComputePlan(
                docBig, FixedMeasure, 15f, 1f, 1024, 183, options: LayoutOptions.Legacy339);
            Assert.True(planBig.Split);
            Assert.Equal(11, planBig.DescTotalLines);
            Assert.Equal(NativeTooltipLayout.ReadingTarget.Side, planBig.Target);
            Assert.Equal(55, planBig.MaxOffsetPx);
            Assert.Equal(8, planBig.DescVisibleLines);
            Assert.Equal(4, planBig.MaxScrollLine);
            Assert.True(planBig.DescScrollable);

            string runsPlain = runsJson.Replace(",'fontSize':20", "");
            var docNorm = NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'profile':'dense',
                'sections':[{'role':'description','runs':[" + runsPlain + "]}]}"));
            var planNorm = NativeTooltipLayout.ComputePlan(
                docNorm, FixedMeasure, 15f, 1f, 1024, 183, options: LayoutOptions.Legacy339);
            Assert.Equal(45, planNorm.MaxOffsetPx);
            Assert.Equal(3, planNorm.MaxScrollLine);
        }

        [Fact]
        public void Plan_FractionalContentHeight_DoesNotInventScrolling()
        {
            // 1600×900 的20行正文总高312.5px。容器向下取整会伪造溢出，
            // 导致无需滚动的P90注释也进入等待检视状态。
            var runs = new JArray();
            for (int i = 0; i < 20; i++)
                runs.Add(new JObject { ["text"] = "描述说明文字一行" + (i < 19 ? "\n" : "") });
            var doc = NativeTooltipDocument.FromDocument(new JObject {
                ["version"] = 1, ["title"] = "完整正文", ["profile"] = "dense",
                ["sections"] = new JArray(new JObject {
                    ["role"] = "description", ["runs"] = runs }) });
            var plan = NativeTooltipLayout.ComputePlan(
                doc, FixedMeasure, 15.625f, 900f / 864f, 1600, 900);
            Assert.True(plan.Split);
            Assert.Equal(20, plan.DescTotalLines);
            Assert.False(plan.DescScrollable);
            Assert.Equal(0, plan.MaxScrollLine);
            Assert.True(plan.ScrollViewportRect.Height >= 312.5f);
        }

        [Fact]
        public void Widget_BigFontRun_LineHeightScales_NotConstant()
        {
            // 复刻 ryu-ichimonji 重叠事故：anchor 576 → scale=2/3，
            // 20px run 行物理高 = 25×2/3 ≈ 16.67（旧实现被常量 10 压叠）。
            JObject p = JObject.Parse(@"{
              'version':1,'requestId':'tt-big','x':500,'y':200,
              'document':{'version':1,'profile':'dense',
                'icon':{'kind':'item','name':'x'},
                'sections':[{'role':'intro','runs':[
                  {'text':'普通行'}, {'text':'\n'},
                  {'text':'大字行','fontSize':20}]}]}}");
            using (Control a = Anchor())
            using (var w = new NativeTooltipWidget(a))
            {
                Assert.True(w.Show(p));
                var lines = w.ActivePlan.IntroLines;
                Assert.Equal(2, lines.Count);
                Assert.Equal(10f, lines[0].LineHeightF, 2);
                Assert.Equal(16.667f, lines[1].LineHeightF, 2);
            }
        }

        // ════════════ DPI：vh/vw 与定位常量在 CSS px 视口域求值 ════════════

        /// <summary>
        /// dominator 回归样本：30 行短句 desc + 短 intro。
        /// 物理行高 15.625（scale=900/864≈1.04167，物理/本地CSS 因子与 dpi 无关），
        /// 内容高 = ceil(30×15.625)+8 ≈ 477 物理 px —— 落在两档 70vh cap 之间：
        ///   dpi=1.5 → cssH=600 → maxH=min(420,520)=420css ≈ 438 物理 → 滚动
        ///   dpi=1.25 → cssH=720 → maxH=min(504,520)=504css ≈ 525 物理 → 不滚
        ///   dpi=1.0 → cssH=900 → maxH=min(630,520)=520css ≈ 542 物理 → 不滚
        /// （root dpi-web 实证：dominator/MACSIII/bloodsword 在 150% DPI 全部
        /// scrollMismatch；旧实现把物理 900 当 CSS 用 → cap≈542 恒不滚。）
        /// </summary>
        private static NativeTooltipDocument DpiParityDoc()
        {
            var parts = new List<string>();
            for (int i = 0; i < 30; i++)
            {
                if (i > 0) parts.Add("{'text':'\\n'}");
                parts.Add("{'text':'第" + i + "行描述说明文字啊'}");
            }
            string runsJson = string.Join(",", parts.ToArray());
            return NativeTooltipDocument.FromDocument(JObject.Parse(@"{
                'version':1,'title':'DPI 视口','profile':'dense',
                'sections':[
                  {'role':'intro','runs':[{'text':'简介'}]},
                  {'role':'description','runs':[" + runsJson + @"]}
                ]}"));
        }

        [Theory]
        [InlineData(1.5f, true)]
        [InlineData(1.25f, false)]
        [InlineData(1.0f, false)]
        public void Plan_DescMaxHeight_70vh_UsesCssViewport_NotPhysical(
            float dpiScale, bool expectScrollable)
        {
            // 同一物理视口 1500×900、同一 scale：仅 CSS 视口随 dpi 变化。
            var plan = NativeTooltipLayout.ComputePlan(
                DpiParityDoc(), FixedMeasure, 15.625f, 900f / 864f, 1500, 900,
                null, dpiScale, LayoutOptions.Legacy339);
            Assert.True(plan.Split, "desc 足够长应分栏");
            Assert.Equal(expectScrollable, plan.DescScrollable);
        }

        [Fact]
        public void Widget_Legacy339_DpiProvider_SamePhysicalViewport_FlipsScrollAt150()
        {
            // 注入式 provider：同一物理 client 1500×900，dpi 1.5/1.0 决定滚与不滚。
            var parts = new List<string>();
            for (int i = 0; i < 30; i++)
            {
                if (i > 0) parts.Add("{'text':'\\n'}");
                parts.Add("{'text':'第" + i + "行描述说明文字啊'}");
            }
            string runsJson = string.Join(",", parts.ToArray());
            JObject p = JObject.Parse(@"{
              'version':1,'requestId':'tt-dpi','x':500,'y':200,
              'document':{'version':1,'title':'DPI 视口','profile':'dense',
                'sections':[
                  {'role':'intro','runs':[{'text':'简介'}]},
                  {'role':'description','runs':[" + runsJson + @"]}
                ]}}");
            using (Control a = new Control { Size = new Size(1500, 900) })
            {
                using (var w150 = new NativeTooltipWidget(a, null, () => 1.5f))
                {
                    w150.LayoutOptions = LayoutOptions.Legacy339;
                    Assert.True(w150.Show(p));
                    Assert.True(w150.ActivePlan.DescScrollable,
                        "150% DPI：cssH=600 → 70vh=420 < 正文物理高 → 应滚动");
                    Assert.True(w150.Scrollable);
                }
                using (var w100 = new NativeTooltipWidget(a, null, () => 1.0f))
                {
                    w100.LayoutOptions = LayoutOptions.Legacy339;
                    Assert.True(w100.Show(p));
                    Assert.False(w100.ActivePlan.DescScrollable,
                        "100% DPI：cssH=900 → 70vh=630 顶 520px cap → 不滚动");
                }
            }
        }
        private static JObject LayoutDocument(params JObject[] sections) => new JObject
        {
            ["version"] = 1, ["profile"] = "dense", ["title"] = "排版",
            ["sections"] = new JArray(sections)
        };

        private static JObject TextSection(string role, string text) => new JObject
        {
            ["role"] = role, ["runs"] = new JArray(new JObject { ["text"] = text })
        };

        private static string RepeatLines(string text, int count) =>
            string.Join("\n", Enumerable.Repeat(text, count));

        private static JObject LayoutPayload(JObject document) => new JObject
        {
            ["version"] = 1, ["requestId"] = "layout-tiers", ["sceneId"] = "test",
            ["x"] = 500, ["y"] = 200, ["document"] = document
        };

        [Fact]
        public void LayoutPresets_FreezeSevenOptions_AndUseTier14ByDefault()
        {
            Assert.Same(LayoutOptions.Tier14, LayoutOptions.Default);
            foreach (var (preset, width, compact, twoColumns) in new[]
            {
                (LayoutOptions.Legacy339, false, false, false),
                (LayoutOptions.Tier12, true, false, false),
                (LayoutOptions.Tier13, true, true, false),
                (LayoutOptions.Tier14, true, true, true)
            })
            {
                Assert.Equal(width, preset.WholeSideWidth);
                Assert.Equal(width, preset.NoSubOneWidthShrink);
                Assert.Equal(width, preset.UnclampSingleSideHeight);
                Assert.Equal(width, preset.BalanceWidth);
                Assert.Equal(compact, preset.CompactRows);
                Assert.Equal(compact, preset.CompactIntro);
                Assert.Equal(twoColumns, preset.TwoColumnSide);
            }
        }

        [Fact]
        public void WholeSideWidth_UsesLongStructuredSubBesideShortDescription()
        {
            var sub = JObject.Parse(@"{
                'role':'sub','kind':'modinfo','title':'配件效果',
                'rows':[],'runs':[{'text':'旧版回退'}]}");
            for (int i = 0; i < 10; i++)
                ((JArray)sub["rows"]).Add(new JObject { ["depth"] = 1,
                    ["runs"] = new JArray(new string('效', 50)) });
            var doc = NativeTooltipDocument.FromDocument(LayoutDocument(
                TextSection("intro", new string('介', 78)), TextSection("description", new string('述', 25)), sub));
            var legacy = NativeTooltipLayout.ComputePlan(doc, FixedMeasure, 15, 1f, 1200, 700,
                options: LayoutOptions.Legacy339);
            var modern = NativeTooltipLayout.ComputePlan(doc, FixedMeasure, 15, 1f, 1200, 700,
                options: LayoutOptions.Tier12);
            Assert.True(modern.Split);
            Assert.Equal(160, legacy.DescPanel.Width);
            Assert.Equal(420, modern.DescPanel.Width);
            Assert.Equal(modern.DescPanel.Width, Assert.Single(modern.Subs).Panel.Width);
            Assert.Equal(10, modern.Subs[0].Rows.Count);
            Assert.All(legacy.Subs[0].Rows, row => Assert.Equal(5, row.EffectLines.Count));
            Assert.All(modern.Subs[0].Rows, row => Assert.Equal(2, row.EffectLines.Count));
            Assert.Empty(modern.Subs[0].Lines);
        }

        [Fact]
        public void WholeSideWidth_UsesActualWrappingOfPureSub_AndRemovesSingleSideCap()
        {
            var pure = NativeTooltipDocument.FromDocument(LayoutDocument(TextSection("sub", new string('A', 72))));
            var legacy = NativeTooltipLayout.ComputePlan(pure, (string t, bool b) => t.Length * 55,
                15, 1f, 1200, 700, options: LayoutOptions.Legacy339);
            var modern = NativeTooltipLayout.ComputePlan(pure, (string t, bool b) => t.Length * 55,
                15, 1f, 1200, 700, options: new LayoutOptions { WholeSideWidth = true, UnclampSingleSideHeight = true });
            Assert.False(modern.Split);
            Assert.Equal(160, legacy.Subs[0].Panel.Width);
            Assert.Equal(420, modern.Subs[0].Panel.Width);
            Assert.Equal(11, modern.Subs[0].Lines.Count);

            var tiny = NativeTooltipDocument.FromDocument(LayoutDocument(TextSection("sub", "短")));
            var readable = NativeTooltipLayout.ComputePlan(tiny, FixedMeasure, 15, 1f, 1200, 700,
                options: new LayoutOptions { WholeSideWidth = true });
            Assert.Equal(200, readable.Subs[0].Panel.Width);

            var tall = NativeTooltipDocument.FromDocument(LayoutDocument(TextSection("sub", RepeatLines("条目", 70))));
            var tallLegacy = NativeTooltipLayout.ComputePlan(tall, FixedMeasure, 15, 1f, 1200, 700,
                options: LayoutOptions.Legacy339);
            var tallDefault = NativeTooltipLayout.ComputePlan(tall, FixedMeasure, 15, 1f, 1200, 700);
            Assert.Equal(490, tallLegacy.ScrollViewportRect.Height);
            Assert.Equal(700 - 2 * 8 - 23 - 7, tallDefault.ScrollViewportRect.Height);
            Assert.Equal(70 * 15 + 8, tallDefault.ContentHeightPx);
        }

        [Fact]
        public void BalanceWidth_ModeA_BisectsToWithinSixteenPixelsOfFit()
        {
            var doc = NativeTooltipDocument.FromDocument(LayoutDocument(
                TextSection("description", RepeatLines(new string('A', 78), 16))));
            var initial = NativeTooltipLayout.ComputePlan(doc, FixedMeasure, 15, 1f, 1200, 400,
                options: new LayoutOptions { WholeSideWidth = true, UnclampSingleSideHeight = true });
            var balanced = NativeTooltipLayout.ComputePlan(doc, FixedMeasure, 15, 1f, 1200, 400,
                options: LayoutOptions.Tier12);
            Assert.Equal(420, initial.DescPanel.Width);
            Assert.Equal(32, initial.DescTotalLines);
            Assert.True(initial.DescScrollable);
            const int exactFit = 78 * 6 + 2 * 4 + 6;
            Assert.InRange(balanced.DescPanel.Width, exactFit, exactFit + 16);
            Assert.Equal(16, balanced.DescTotalLines);
            Assert.False(balanced.DescScrollable);
        }

        [Fact]
        public void BalanceWidth_ModeB_ShrinksShortLists_AndRespectsAcquisitionWidth()
        {
            var doc = NativeTooltipDocument.FromDocument(LayoutDocument(TextSection("sub", RepeatLines("条目", 25))));
            var modern = NativeTooltipLayout.ComputePlan(doc, FixedMeasure, 15, 1f, 1200, 700);
            Assert.Equal(160, modern.Subs[0].Panel.Width);
            Assert.Equal(25, modern.Subs[0].Lines.Count);
            Assert.False(modern.DescScrollable);

            var acquisition = JObject.Parse(
                "{'role':'sub','kind':'acquisition','rows':[{'name':'Vendor','depth':1,'runs':[]}]}");
            acquisition["rows"][0]["runs"] = new JArray(new string('X', 30));
            var acqDoc = NativeTooltipDocument.FromDocument(LayoutDocument(
                TextSection("sub", RepeatLines("条目", 25)), acquisition));
            var plan = NativeTooltipLayout.ComputePlan(acqDoc, FixedMeasure, 15, 1f, 1200, 700);
            Assert.Equal(2 * 4 + 6 + 8 + 20 + 5 + 36 * 6, plan.Subs[1].Panel.Width);
            Assert.Single(Assert.Single(plan.Subs[1].Rows).Lines);
        }

        [Fact]
        public void CompactAttachments_ShortEffectsFlowAndMultilineEffectsKeepTheirIndent()
        {
            var section = JObject.Parse(@"{
                'role':'sub','kind':'attachments','title':'已安装',
                'rows':[{'name':'夜视','runs':[{'text':'效果','color':'#FF00FF'}]},
                        {'name':'弹夹','runs':[{'text':'容量\n重量','color':'#00FFFF'}]}]}");
            var document = LayoutDocument(section);
            using var anchor = new Control { Size = new Size(1024, 576) };
            using var widget = new NativeTooltipWidget(anchor, null, () => 1f, () => 1f);
            Assert.True(widget.Show(LayoutPayload(document)));
            widget.Tick(2000);
            var plan = widget.ActivePlan;
            var box = Assert.Single(plan.Subs);
            var left = box.Rows[0];
            var multi = box.Rows[1];
            var inline = Assert.Single(left.Lines);
            Assert.Equal("夜视：效果", LineText(inline));
            Assert.True(inline.Slices[0].Bold);
            Assert.Empty(left.EffectLines);
            Assert.Equal(new[] { "容量", "重量" }, multi.EffectLines.Select(LineText));
            Assert.Equal(multi.TextLeftPx + 12, multi.EffectLeftPx);
            Assert.Equal(left.RowBottomPx + 2, multi.RowTopPx);
            Assert.Equal(box.TitleTopPx + 15 + 1, left.RowTopPx);

            using var bitmap = PaintLayout(widget, anchor.Size);
            AssertColorPainted(bitmap, widget, new Rectangle(left.TextLeftPx, left.TextTopPx, left.RowWidthPx - 25, 15), IsMagenta);
            AssertColorPainted(bitmap, widget, new Rectangle(multi.EffectLeftPx, multi.EffectTopPx, multi.RowWidthPx - 37, 30), IsCyan);
        }

        [Fact]
        public void CompactIntro_ShortPairsRetainLogicalTextAtHighDpiWithCenteredSmallIcon()
        {
            var intro = TextSection("intro", "");
            intro["runs"] = new JArray(new JObject { ["text"] = "重量:8kg", ["color"] = "#FF00FF" },
                "\n", new JObject { ["text"] = "射速:3", ["color"] = "#00FFFF" },
                "\n$460000\n固有结构:槽\n禁止挂点:枪托\n等级:40");
            var document = LayoutDocument(intro, TextSection("description", new string('述', 170)));
            document["icon"] = new JObject { ["kind"] = "item", ["name"] = "test-icon" };
            using var anchor = new Control { Size = new Size(1500, 900) };
            using var widget = new NativeTooltipWidget(anchor, null, () => 1.5f, () => 1f);
            Assert.Same(LayoutOptions.Tier14, widget.LayoutOptions);
            Assert.True(widget.Show(LayoutPayload(document)));
            widget.Tick(2000);
            var plan = widget.ActivePlan;
            Assert.True(plan.Split);
            Assert.Equal(144, plan.IconRect.Width);
            Assert.Equal((plan.IntroPanel.Width - 144) / 2, plan.IconRect.X - plan.IntroPanel.X);
            Assert.Equal(10, plan.IntroTitleTopPx - plan.IconRect.Bottom);
            var line = plan.IntroBodyLines[0];
            Assert.Equal(99, line.RightHalfOffsetPx);
            Assert.Equal("射速:3", LineText(line.RightHalf));
            Assert.Equal(new[] { "排版", "重量:8kg", "射速:3", "$460000", "固有结构:槽", "禁止挂点:枪托", "等级:40" },
                plan.IntroLogicalLines.Select(LineText));
            Assert.All(plan.IntroBodyLines.Skip(1), row => Assert.Null(row.RightHalf));

            using var bitmap = PaintLayout(widget, anchor.Size);
            AssertColorPainted(bitmap, widget,
                new Rectangle(plan.IntroContentLeftPx, plan.IntroContentTopPx, 93, 15), IsMagenta, false);
            AssertColorPainted(bitmap, widget,
                new Rectangle(plan.IntroContentLeftPx + 99, plan.IntroContentTopPx, 93, 15), IsCyan, false);

            widget.LayoutOptions = LayoutOptions.Tier12;
            Assert.NotSame(plan, widget.ActivePlan);
            Assert.Equal(192, widget.ActivePlan.IconRect.Width);
            Assert.All(widget.ActivePlan.IntroBodyLines, row => Assert.Null(row.RightHalf));
        }

        [Theory]
        [InlineData("modinfo")]
        [InlineData("acquisition")]
        [InlineData("upgrades")]
        public void CompactStructuredRows_PaintBothHalvesWhenScrolledPartlyPastTop(string kind)
        {
            var structured = new JObject
            {
                ["role"] = kind == "upgrades" ? "description" : "sub",
                ["kind"] = kind, ["title"] = "Structured",
                ["runs"] = new JArray("FALLBACK"),
                ["rows"] = new JArray()
            };
            var rows = (JArray)structured["rows"];
            rows.Add(new JObject { ["name"] = "Header" });
            JObject Child(string name, string text, string color, string icon)
            {
                var row = new JObject { ["depth"] = 1,
                    ["runs"] = new JArray(new JObject { ["text"] = text, ["color"] = color }) };
                if (kind != "modinfo") row["name"] = name;
                if (icon != null && kind != "modinfo") row["icon"] = icon;
                return row;
            }
            rows.Add(Child("L", "MMMM", "#FF00FF", "green"));
            rows.Add(Child("R", "WWWW", "#00FFFF", "orange"));
            rows.Add(Child("Orphan", "orphan", "#FFFFFF", null));
            rows.Add(Child("Long", new string('宽', 28), "#FFFFFF", null));
            for (int i = 0; i < 45; i++) rows.Add(new JObject { ["name"] = "Full-width header" });

            var document = LayoutDocument(TextSection("description",
                RepeatLines("A long description line makes the side panel wide enough for the compact rows below.", 50)),
                structured);
            using var anchor = new Control { Size = new Size(1500, 600) };
            var dir = Directory.CreateTempSubdirectory("tt-pairs-");
            string manifest = Path.Combine(dir.FullName, "manifest.json");
            string green = Path.Combine(dir.FullName, "green.png");
            string orange = Path.Combine(dir.FullName, "orange.png");
            string greenNpc = Path.Combine(dir.FullName, "green.webp");
            string orangeNpc = Path.Combine(dir.FullName, "orange.webp");
            try
            {
                SolidIcon(green, Color.Lime);
                SolidIcon(orange, Color.Orange);
                File.WriteAllText(manifest, "{\"green\":{\"f1\":\"green.png\"},\"orange\":{\"f1\":\"orange.png\"}}");
                // NPC catalog resolves by suffix; the decoder identifies the test PNG by its bytes.
                File.Copy(green, greenNpc);
                File.Copy(orange, orangeNpc);
                using var icons = new CF7Launcher.Guardian.Hud.Loot.LootIconCatalog(dir.FullName,
                    npcPortraitIconsDir: dir.FullName);
                using var widget = new NativeTooltipWidget(anchor, icons, () => 1f, () => 1f)
                    { LayoutOptions = LayoutOptions.Tier13 };
                Assert.True(widget.Show(LayoutPayload(document)));
                widget.Tick(2000);
                var plan = widget.ActivePlan;
                Assert.Equal(NativeTooltipLayout.ReadingTarget.Side, plan.Target);
                Rectangle left, right, leftIcon = Rectangle.Empty, rightIcon = Rectangle.Empty;
                int rowBottom;
                if (kind == "upgrades")
                {
                    var pair = Assert.Single(plan.DescLines, row => row.RightHalf != null);
                    Assert.Equal("LMMMM", LineText(pair));
                    Assert.Equal("RWWWW", LineText(pair.RightHalf));
                    Assert.DoesNotContain("FALLBACK", MainTipText(plan));
                    Assert.Contains(plan.DescLogicalLines, row => LineText(row) == "RWWWW");
                    int top = plan.DescContentTopPx + (int)plan.DescLines.TakeWhile(row => row != pair)
                        .Sum(row => row.RowHeight(15));
                    left = new Rectangle(plan.DescContentLeftPx + pair.TextOffsetPx, top, 100, 15);
                    right = new Rectangle(left.X + pair.RightHalfOffsetPx, top, 100, 15);
                    leftIcon = new Rectangle(plan.DescContentLeftPx + pair.IconRect.X, top, 22, 22);
                    rightIcon = new Rectangle(leftIcon.X + pair.RightHalfOffsetPx, top, 22, 22);
                    rowBottom = top + 22;
                }
                else
                {
                    var box = Assert.Single(plan.Subs);
                    Assert.Empty(box.Lines);
                    var a = box.Rows[1];
                    var b = box.Rows[2];
                    var orphan = box.Rows[3];
                    Assert.Equal(a.RowTopPx, b.RowTopPx);
                    Assert.Equal(a.RowLeftPx + a.RowWidthPx + 8, b.RowLeftPx);
                    Assert.Equal(a.RowWidthPx, b.RowWidthPx);
                    Assert.Equal(a.RowLeftPx, orphan.RowLeftPx);
                    Assert.InRange(orphan.RowWidthPx - (2 * a.RowWidthPx + 8), 0, 1);
                    Assert.Equal(Math.Max(a.RowBottomPx, b.RowBottomPx) + (kind == "modinfo" ? 1 : 2),
                        orphan.RowTopPx);
                    left = kind == "modinfo" ? new Rectangle(a.EffectLeftPx, a.EffectTopPx, 100, 15)
                        : new Rectangle(a.TextLeftPx, a.TextTopPx, 100, 15);
                    right = kind == "modinfo" ? new Rectangle(b.EffectLeftPx, b.EffectTopPx, 100, 15)
                        : new Rectangle(b.TextLeftPx, b.TextTopPx, 100, 15);
                    rowBottom = Math.Max(a.RowBottomPx, b.RowBottomPx);
                    if (kind == "acquisition")
                    {
                        Assert.Equal(20, a.IconRect.Width);
                        Assert.Equal(20, b.IconRect.Width);
                        Assert.True(a.IconIsNpc);
                        Assert.True(b.IconIsNpc);
                        leftIcon = a.IconRect;
                        rightIcon = b.IconRect;
                    }
                }

                int offset = left.Top + 4 - plan.ScrollViewportRect.Top;
                Assert.InRange(offset, 1, widget.MaxScrollOffsetPx - 20);
                Assert.True(widget.ScrollToOffset(offset));
                using var clipped = PaintLayout(widget, anchor.Size);
                AssertColorPainted(clipped, widget, left, IsMagenta);
                AssertColorPainted(clipped, widget, right, IsCyan);
                var view = ScreenRect(widget, plan.ScrollViewportRect, false);
                Assert.Equal(view.Top - 4, ScreenRect(widget, left, true).Top);
                var above = Rectangle.FromLTRB(view.Left, view.Top - 4, view.Right, view.Top);
                Assert.False(HasColor(clipped, above, IsMagenta));
                Assert.False(HasColor(clipped, above, IsCyan));
                if (kind != "modinfo")
                {
                    AssertColorPainted(clipped, widget, leftIcon, c => c.G > 200 && c.R < 40 && c.B < 40);
                    AssertColorPainted(clipped, widget, rightIcon, c => c.R > 200 && c.G > 100 && c.B < 40);
                }

                Assert.True(widget.ScrollToOffset(rowBottom - plan.ScrollViewportRect.Top));
                using var passed = PaintLayout(widget, anchor.Size);
                Assert.False(HasColor(passed, view, IsMagenta));
                Assert.False(HasColor(passed, view, IsCyan));
            }
            finally
            {
                File.Delete(manifest);
                File.Delete(green);
                File.Delete(orange);
                File.Delete(greenNpc);
                File.Delete(orangeNpc);
                dir.Delete();
            }
        }

        [Theory]
        [InlineData("right")]
        [InlineData("left")]
        public void TwoColumnSide_BalancesContinuousCut_MirrorsRigidly_AndPaintsBothTails(string placement)
        {
            JObject Tail(string color)
            {
                JObject section = TextSection("sub", "");
                section["runs"] = new JArray(RepeatLines("Normal line", 59) + "\n",
                    new JObject { ["text"] = "TAIL", ["color"] = color });
                return section;
            }

            var structured = new JObject
            {
                ["role"] = "sub", ["kind"] = "attachments",
                ["rows"] = new JArray(Enumerable.Range(1, 41).Select(i =>
                    new JObject { ["name"] = "Item " + i, ["runs"] = new JArray(" +1") }))
            };
            var doc = LayoutDocument(TextSection("description", RepeatLines("Description detail", 60)),
                structured, Tail("#FF00FF"), TextSection("sub", RepeatLines("Right column", 60)), Tail("#00FFFF"));
            doc["rail"] = new JArray("Example");
            doc["icon"] = new JObject { ["name"] = "layout-icon", ["kind"] = "item" };
            var fixedDoc = NativeTooltipDocument.FromDocument(doc);
            var single = NativeTooltipLayout.ComputePlan(fixedDoc, FixedMeasure, 15, 1f, 1800, 700,
                options: LayoutOptions.Tier13);
            var two = NativeTooltipLayout.ComputePlan(fixedDoc, FixedMeasure, 15, 1f, 1800, 700);
            Assert.Equal(1, single.SideColumns);
            Assert.Equal(2, two.SideColumns);
            const int panelH = 60 * 15 + 8;
            Assert.Equal(3 * panelH + 2 * 4, two.ContentHeightPx);
            Assert.Equal(2 * 380 + 4, two.ScrollViewportRect.Width);
            Assert.Equal(700 - 16 - 30, two.ScrollViewportRect.Height);
            Assert.Equal(two.DescPanel.X, two.Subs[0].Panel.X);
            Assert.Equal(two.DescPanel.X, two.Subs[1].Panel.X);
            Assert.Equal(two.DescPanel.Right + 4, two.Subs[2].Panel.X);
            Assert.Equal(two.Subs[2].Panel.X, two.Subs[3].Panel.X);
            Assert.Equal(two.DescPanel.Top, two.Subs[2].Panel.Top);
            Assert.True(single.ContentHeightPx - two.ContentHeightPx > 48);

            Rectangle before = two.SideBounds();
            Rectangle left = two.DescPanel, right = two.Subs[2].Panel;
            var row = two.Subs[0].Rows[0];
            var rowIcon = row.IconRect;
            int textX = row.TextLeftPx, effectX = row.EffectLeftPx, rowX = row.RowLeftPx;
            int delta = two.TipSize.Width - before.Right - before.X;
            two.MirrorHorizontally();
            Assert.Equal(left.X + delta, two.DescPanel.X);
            Assert.Equal(right.X + delta, two.Subs[2].Panel.X);
            Assert.Equal(rowIcon.X + delta, row.IconRect.X);
            Assert.Equal(textX + delta, row.TextLeftPx);
            Assert.Equal(effectX + delta, row.EffectLeftPx);
            Assert.Equal(rowX + delta, row.RowLeftPx);
            Assert.True(two.DescPanel.Left < two.Subs[2].Panel.Left);
            Assert.Equal(two.Subs[2].Panel.Right, two.IntroPanel.Left);
            Assert.Equal(two.DescPanel.Left, two.ScrollViewportRect.Left);
            two.MirrorHorizontally();
            Assert.Equal(before, two.SideBounds());
            Assert.Equal(rowIcon, row.IconRect);

            using var anchor = new Control { Size = new Size(2200, 700) };
            using var widget = new NativeTooltipWidget(anchor, null, () => 1f, () => 1f);
            var payload = LayoutPayload(doc);
            payload["x"] = placement == "left" ? 1700 : 300;
            payload["placement"] = placement;
            Assert.True(widget.Show(payload));
            widget.Tick(2000);
            var plan = widget.ActivePlan;
            Assert.Equal(2, plan.SideColumns);
            Assert.Equal(placement == "left", plan.Mirrored);
            Assert.Equal(NativeTooltipLayout.ReadingTarget.Side, plan.Target);
            Assert.True(new Rectangle(8, 8, anchor.Width - 16, anchor.Height - 16).Contains(widget.PlacedRect));
            Assert.True(plan.DescPanel.X < plan.Subs[2].Panel.X);
            var view = ScreenRect(widget, plan.ScrollViewportRect, false);
            using var start = PaintLayout(widget, anchor.Size);
            Assert.False(HasColor(start, view, IsMagenta));
            Assert.False(HasColor(start, view, IsCyan));
            Rectangle TailRect(NativeTooltipLayout.Plan.SubBox box) =>
                new Rectangle(box.ContentLeftPx, box.Panel.Bottom - 4 - 15, 100, 15);

            int showRightTail = plan.Subs[3].Panel.Bottom - plan.ScrollViewportRect.Bottom;
            Assert.InRange(showRightTail, 1, widget.MaxScrollOffsetPx - 1);
            Assert.True(widget.ScrollToOffset(showRightTail));
            using var rightTail = PaintLayout(widget, anchor.Size);
            AssertColorPainted(rightTail, widget, TailRect(plan.Subs[3]), IsCyan);
            Assert.False(HasColor(rightTail, view, IsMagenta));

            Assert.True(widget.ScrollToOffset(widget.MaxScrollOffsetPx));
            Assert.Equal(plan.Subs[1].Panel.Bottom, plan.ScrollViewportRect.Bottom + widget.ScrollOffsetPx);
            using var bottom = PaintLayout(widget, anchor.Size);
            AssertColorPainted(bottom, widget, TailRect(plan.Subs[1]), IsMagenta);
            Assert.False(HasColor(bottom, view, IsCyan));
        }

        [Fact]
        public void TwoColumnSide_RequiresOverflowHorizontalBudgetAndNetHeightSavings()
        {
            NativeTooltipLayout.Plan PlanFor(JObject doc, int width) =>
                NativeTooltipLayout.ComputePlan(NativeTooltipDocument.FromDocument(doc),
                    FixedMeasure, 15, 1f, width, 700);

            var shortDoc = LayoutDocument(TextSection("sub", "短甲"), TextSection("sub", "短乙"));
            var taut = PlanFor(shortDoc, 1800);
            Assert.Equal(1, taut.SideColumns);
            Assert.False(taut.DescScrollable);

            var tallDoc = LayoutDocument(TextSection("sub", RepeatLines("Tall A", 50)),
                TextSection("sub", RepeatLines("Tall B", 50)));
            var narrow = PlanFor(tallDoc, 740);
            Assert.False(narrow.Stacked);
            Assert.Equal(1, narrow.SideColumns);
            Assert.True(narrow.DescScrollable);
            Assert.Equal(2, PlanFor(tallDoc, 1800).SideColumns);

            var lopsided = LayoutDocument(TextSection("sub", new string('长', 2400)), TextSection("sub", "短"));
            var noGain = PlanFor(lopsided, 1800);
            Assert.Equal(1, noGain.SideColumns);
            Assert.Equal(560, noGain.Subs[0].Panel.Width);
            Assert.True(noGain.DescScrollable);
        }

        [Fact]
        public void CompactModInfoRows_KeepHeadingsBranchesAndParentsFullWidth_WhilePairingSameIndentSiblings()
        {
            JObject ModRow(string text) => new JObject
            {
                ["depth"] = 1,
                ["runs"] = new JArray(new JObject { ["text"] = text })
            };

            var modinfo = new JObject
            {
                ["role"] = "sub",
                ["kind"] = "modinfo",
                ["title"] = "配件信息",
                ["rows"] = new JArray
                {
                    new JObject { ["name"] = "【基础效果】" },
                    ModRow("威力 +5"),
                    ModRow("重量 -2"),
                    ModRow("【按装备类型追加效果】"),
                    ModRow("对 装备类型：长枪："),
                    ModRow("  切手技重量系数 → 5"),
                    ModRow("  切手技冲击力 ×5"),
                    ModRow("  【技能效果】"),
                    ModRow("  灰蛊蚀刻"),
                    ModRow("    18格，每格易伤+1%"),
                    ModRow("    持续5秒")
                }
            };
            var document = LayoutDocument(
                TextSection("description", RepeatLines("A long description line makes the side panel wide enough for the compact rows below.", 6)),
                modinfo);
            var plan = NativeTooltipLayout.ComputePlan(
                NativeTooltipDocument.FromDocument(document),
                FixedMeasure, 15, 1f, 1500, 700, options: LayoutOptions.Tier13);

            var box = Assert.Single(plan.Subs);
            Assert.Equal(11, box.Rows.Count);
            // 同缩进短子行正常配对
            Assert.Equal(box.Rows[1].RowTopPx, box.Rows[2].RowTopPx);
            Assert.True(box.Rows[1].RowLeftPx < box.Rows[2].RowLeftPx);
            Assert.Equal(box.Rows[5].RowTopPx, box.Rows[6].RowTopPx);
            Assert.True(box.Rows[5].RowLeftPx < box.Rows[6].RowLeftPx);
            Assert.Equal(box.Rows[9].RowTopPx, box.Rows[10].RowTopPx);
            Assert.True(box.Rows[9].RowLeftPx < box.Rows[10].RowLeftPx);

            // 【小节标题】、冒号分支头、带更深缩进子行的父项均保持独占整行
            int fullW = box.Rows[0].RowWidthPx - (box.Rows[3].RowLeftPx - box.Rows[0].RowLeftPx);
            Assert.Equal(fullW, box.Rows[3].RowWidthPx);
            Assert.Equal(fullW, box.Rows[4].RowWidthPx);
            Assert.Equal(fullW, box.Rows[7].RowWidthPx);
            Assert.Equal(fullW, box.Rows[8].RowWidthPx);
            Assert.True(box.Rows[3].RowTopPx < box.Rows[4].RowTopPx);
            Assert.True(box.Rows[4].RowTopPx < box.Rows[5].RowTopPx);
            Assert.True(box.Rows[6].RowTopPx < box.Rows[7].RowTopPx);
            Assert.True(box.Rows[7].RowTopPx < box.Rows[8].RowTopPx);
            Assert.True(box.Rows[8].RowTopPx < box.Rows[9].RowTopPx);
        }

        [Fact]
        public void AnchorAwareClearWidth_PreventsMidScreenPointerOverlap_WhilePreservingWideTwoColumn()
        {
            var heavyDoc = LayoutDocument(
                TextSection("description", RepeatLines("用于测试中段悬停避让约束与宽走廊双侧列的说明正文内容。", 28)),
                TextSection("sub", RepeatLines("副属性与战技详情说明条目内容。", 20)),
                TextSection("sub", RepeatLines("来源途径与合成路线补充信息。", 12)));
            heavyDoc["rail"] = new JArray("长枪", "霰弹枪");
            heavyDoc["icon"] = new JObject { ["name"] = "layout-icon", ["kind"] = "item" };

            var parsed = NativeTooltipDocument.FromDocument(heavyDoc);
            // 1. 直接排版：受限走廊（491px）把总宽严格压在走廊内，避免被视口 clamp 拽回鼠标上方；宽走廊保留双侧列
            var constrained = NativeTooltipLayout.ComputePlan(
                parsed, FixedMeasure, 15, 1f, 1024, 576, clearWidthPx: 491);
            Assert.Equal(1, constrained.SideColumns);
            Assert.False(constrained.Stacked);
            Assert.True(constrained.TipSize.Width <= 491, $"Expected <= 491, got {constrained.TipSize.Width}");
            Assert.True(constrained.DescPanel.Width >= 200);

            var unconstrained = NativeTooltipLayout.ComputePlan(
                parsed, FixedMeasure, 15, 1f, 1600, 600, clearWidthPx: 0);
            Assert.Equal(2, unconstrained.SideColumns);

            // 2. 完整 Widget 集成：1024×576 模拟角色构筑中段槽位与带书签背包格，验证放置后完全不与锚点或光标相交
            using var anchor = new Control { Size = new Size(1024, 576) };
            using var widget = new NativeTooltipWidget(anchor, null, () => 1f, () => 1f);

            var armorPayload = LayoutPayload(heavyDoc);
            armorPayload["x"] = 488;
            armorPayload["y"] = 227;
            armorPayload["placement"] = "left";
            armorPayload["anchorRect"] = new JObject { ["x"] = 460, ["y"] = 200, ["width"] = 55, ["height"] = 54 };
            Assert.True(widget.Show(armorPayload));
            widget.Tick(2000);
            var armorSlot = new Rectangle(460, 200, 55, 54);
            Assert.True(new Rectangle(8, 8, 1024 - 16, 576 - 16).Contains(widget.PlacedRect));
            Assert.False(widget.PlacedRect.IntersectsWith(armorSlot));
            Assert.False(widget.PlacedRect.Contains(new Point(488, 227)));
            Assert.Equal("right", widget.ActivePlan.Side);
            Assert.Equal(1, widget.ActivePlan.SideColumns);

            var bagPayload = LayoutPayload(heavyDoc);
            bagPayload["requestId"] = "req-bag-mid";
            bagPayload["x"] = 620;
            bagPayload["y"] = 235;
            bagPayload["placement"] = "left";
            bagPayload["anchorRect"] = new JObject { ["x"] = 595, ["y"] = 210, ["width"] = 50, ["height"] = 50 };
            Assert.True(widget.Show(bagPayload));
            widget.Tick(2000);
            var bagSlot = new Rectangle(595, 210, 50, 50);
            Assert.True(new Rectangle(8, 8, 1024 - 16, 576 - 16).Contains(widget.PlacedRect));
            Assert.False(widget.PlacedRect.IntersectsWith(bagSlot));
            Assert.False(widget.PlacedRect.Contains(new Point(620, 235)));
            Assert.Equal("left", widget.ActivePlan.Side);
        }

        private static void SolidIcon(string path, Color color)
        {
            using var bitmap = new Bitmap(12, 12);
            using var g = Graphics.FromImage(bitmap);
            g.Clear(color);
            bitmap.Save(path, System.Drawing.Imaging.ImageFormat.Png);
        }

        private static Bitmap PaintLayout(NativeTooltipWidget widget, Size size)
        {
            var bitmap = new Bitmap(size.Width, size.Height);
            using var g = Graphics.FromImage(bitmap);
            widget.Paint(g, 1f, Point.Empty);
            return bitmap;
        }

        private static Rectangle ScreenRect(NativeTooltipWidget widget, Rectangle rect, bool scroll)
        {
            rect.Offset(widget.PlacedRect.X, widget.PlacedRect.Y - (scroll ? widget.ScrollOffsetPx : 0));
            return rect;
        }

        private static void AssertColorPainted(Bitmap bitmap, NativeTooltipWidget widget, Rectangle rect,
            Func<Color, bool> matches, bool scroll = true) =>
            Assert.True(HasColor(bitmap, ScreenRect(widget, rect, scroll), matches), $"Missing text or icon in {rect}");

        private static bool HasColor(Bitmap bitmap, Rectangle rect, Func<Color, bool> matches)
        {
            rect.Intersect(new Rectangle(Point.Empty, bitmap.Size));
            for (int y = rect.Top; y < rect.Bottom; y++)
                for (int x = rect.Left; x < rect.Right; x++)
                    if (matches(bitmap.GetPixel(x, y))) return true;
            return false;
        }

        private static bool IsMagenta(Color c) => c.R > 140 && c.B > 140 && c.G < 90;
        private static bool IsCyan(Color c) => c.G > 140 && c.B > 140 && c.R < 90;

    }
}
