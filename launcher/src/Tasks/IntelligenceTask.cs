using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Threading;
using System.Xml;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using CF7Launcher.Bus;
using CF7Launcher.Guardian;

namespace CF7Launcher.Tasks
{
    /// <summary>
    /// Web 情报详情面板的数据源。
    /// Dev 路径读取本地全量 bundle；runtime 路径用 Flash 状态小包 + C# 按需正文。
    /// </summary>
    public sealed class IntelligenceTask : IDisposable
    {
        private sealed class PendingRequest
        {
            public string WebCallId;
            public string WebCmd;
            public Action<string> ResponseSink;
        }

        private sealed class RuntimeState
        {
            public readonly Dictionary<string, int> Values = new Dictionary<string, int>();
            public int DecryptLevel;
            public string PcName = "";
            public readonly Dictionary<string, int> KillCounts = new Dictionary<string, int>(StringComparer.Ordinal);
        }

        private sealed class IntelligencePage
        {
            public int Value;
            public string PageKey;
            public int EncryptLevel;
        }

        private sealed class IntelligenceItem
        {
            public string Name;
            public string DisplayName;
            public string IconName;
            public int Index;
            public int MaxValue;
            public readonly List<IntelligencePage> Pages = new List<IntelligencePage>();
            public readonly Dictionary<string, string> EncryptReplace = new Dictionary<string, string>();
            public readonly Dictionary<string, string> EncryptCut = new Dictionary<string, string>();
        }

        private sealed class H5Document
        {
            public string Skin;
            public string WriterVoice;
            public readonly Dictionary<string, JArray> Pages = new Dictionary<string, JArray>();
        }

        private struct ItemMeta
        {
            public string IconName;
            public string DisplayName;
        }

        private readonly string _dictionaryPath;
        private readonly string _itemDictionaryPath;
        private readonly string _textDir;
        private readonly string _h5Dir;
        private readonly Func<bool> _isClientReady;
        private readonly Action<string> _send;
        private readonly object _lock = new object();
        private readonly Dictionary<int, PendingRequest> _pending = new Dictionary<int, PendingRequest>();
        private readonly Dictionary<int, Timer> _timers = new Dictionary<int, Timer>();
        private Action<string> _postToWeb;
        private Action<Action> _invokeOnUI;
        private Dictionary<string, IntelligenceItem> _items;
        private List<IntelligenceItem> _catalog;
        private RuntimeState _runtimeState;
        private int _seq;
        private volatile bool _disposed;
        private readonly Dictionary<string, Dictionary<string, string>> _textCache =
            new Dictionary<string, Dictionary<string, string>>();
        private readonly Dictionary<string, H5Document> _h5Cache =
            new Dictionary<string, H5Document>();
        private readonly string _projectRoot;

        private static readonly HashSet<string> H5BlockTypes = new HashSet<string>(StringComparer.Ordinal)
        {
            "paragraph", "heading", "list", "table", "quote", "divider", "stamp", "note",
            "handwritten", "annotation", "terminalLog", "redaction", "decryptBlock", "blueprint", "timeline",
            "hardwareExtract", "surfaceMark", "paperFragment", "paperStage",
            "figure"
        };

        private static readonly HashSet<string> H5InlineTypes = new HashSet<string>(StringComparer.Ordinal)
        {
            "text", "strong", "underline", "colorToken", "damageText", "redaction", "decryptText", "pcName", "outburst"
        };

        private static readonly HashSet<string> H5OutburstTones = new HashSet<string>(StringComparer.Ordinal)
        {
            "panic", "rage", "despair", "whisper", "lament"
        };

        private static readonly HashSet<string> H5HandwrittenVoices = new HashSet<string>(StringComparer.Ordinal)
        {
            "neat", "rough", "plain", "weary"
        };

        private static readonly HashSet<string> H5NoteTones = new HashSet<string>(StringComparer.Ordinal)
        {
            "archive", "stagecraft"
        };

        private static readonly HashSet<string> H5ColorTokens = new HashSet<string>(StringComparer.Ordinal)
        {
            "danger", "warning", "info", "success", "muted", "material-basic", "material-mid",
            "material-high", "material-rare", "biohazard", "faction-army", "faction-noah",
            "faction-blackiron", "faction-university"
        };

        private static readonly HashSet<string> H5Skins = new HashSet<string>(StringComparer.Ordinal)
        {
            "paper", "report", "dossier", "terminal", "newspaper", "blueprint", "diary", "edict", "field-notes"
        };

        private static readonly HashSet<string> H5FragmentTones = new HashSet<string>(StringComparer.Ordinal)
        {
            "aged", "burnt", "torn", "ink", "carbon"
        };

        private static readonly HashSet<string> H5FragmentPins = new HashSet<string>(StringComparer.Ordinal)
        {
            "none", "pushpin", "tape", "clip"
        };

        private static readonly HashSet<string> H5StageLayouts = new HashSet<string>(StringComparer.Ordinal)
        {
            "stack", "scatter"
        };

        private static readonly HashSet<string> H5SurfaceVariants = new HashSet<string>(StringComparer.Ordinal)
        {
            "dirt", "water", "blood-hand", "fold", "tear", "soot"
        };

        private static readonly HashSet<string> H5DamageKinds = new HashSet<string>(StringComparer.Ordinal)
        {
            "data-loss", "smear", "deleted", "missing", "blurred", "edited"
        };

        private static readonly HashSet<string> H5MaskStyles = new HashSet<string>(StringComparer.Ordinal)
        {
            "block", "bar", "garble", "mojibake", "symbol"
        };

        private static readonly System.Text.RegularExpressions.Regex H5FigureSrc =
            new System.Text.RegularExpressions.Regex(
                @"^assets/(?:[\w.-]+/)*[\w.-]+\.(?:svg|png|webp)$",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase
                | System.Text.RegularExpressions.RegexOptions.CultureInvariant);

        public IntelligenceTask(string projectRoot)
            : this(projectRoot, (Func<bool>)null, null)
        {
        }

        public IntelligenceTask(string projectRoot, XmlSocketServer socket)
            : this(
                projectRoot,
                delegate { return socket != null && socket.IsClientReady; },
                delegate(string payload) { if (socket != null) socket.Send(payload); })
        {
        }

        public IntelligenceTask(string projectRoot, Func<bool> isClientReady, Action<string> send)
        {
            string root = string.IsNullOrEmpty(projectRoot)
                ? AppDomain.CurrentDomain.BaseDirectory
                : projectRoot;
            _dictionaryPath = Path.Combine(root, "data", "dictionaries", "information_dictionary.xml");
            _itemDictionaryPath = Path.Combine(root, "data", "items", "收集品_情报.xml");
            _textDir = Path.Combine(root, "data", "intelligence");
            _h5Dir = Path.Combine(root, "data", "intelligence_h5");
            _isClientReady = isClientReady ?? delegate { return false; };
            _send = send ?? delegate { };
            _projectRoot = root;
        }

        private Func<Action<string>> _responseLeaseProvider;
        [ThreadStatic] private static IntelligenceTask _respondingOwner;
        [ThreadStatic] private static Action<string> _respondingSink;
        public void SetPostToWeb(Action<string> post) { _postToWeb = post; _responseLeaseProvider=null; }
        internal void SetResponseLeaseProvider(Func<Action<string>> provider) { _responseLeaseProvider=provider; }
        private Action<string> FreezeResponseSink() => _responseLeaseProvider?.Invoke() ?? _postToWeb;
        private void WithResponseSink(Action<string> sink, Action action)
        {
            var oldOwner=_respondingOwner; var oldSink=_respondingSink;
            _respondingOwner=this; _respondingSink=sink;
            try { action(); } finally { _respondingOwner=oldOwner; _respondingSink=oldSink; }
        }
        public void SetInvoker(Action<Action> invoker) { _invokeOnUI = invoker; }

        public void Dispose()
        {
            _disposed = true;
            ClearPending();
        }

        public void ClearPending()
        {
            lock (_lock)
            {
                foreach (var t in _timers.Values) t.Dispose();
                _timers.Clear();
                _pending.Clear();
                _runtimeState = null;
            }
        }

        public void HandleWebRequest(string cmd, JObject parsed)
            => WithResponseSink(FreezeResponseSink(),()=>HandleWebRequestCore(cmd,parsed));
        private void HandleWebRequestCore(string cmd, JObject parsed)
        {
            LogManager.Log("[IntelligenceTask] HandleWebRequest: cmd=" + cmd);
            string webCallId = parsed.Value<string>("callId");
            if (string.IsNullOrEmpty(webCallId))
            {
                LogManager.Log("[IntelligenceTask] webCallId is empty");
                return;
            }

            try
            {
                switch (cmd)
                {
                    case "bundle":
                        RespondBundle(webCallId, parsed);
                        break;
                    case "catalog":
                        RespondCatalog(webCallId);
                        break;
                    case "snapshot":
                        RespondSnapshot(webCallId, parsed);
                        break;
                    case "open_lee_story":
                        if (parsed.Value<string>("itemName") != "黑龙令" || parsed.Value<string>("pageKey") != "5")
                        { RespondError(webCallId, cmd, "invalid_payload"); break; }
                        RequestFlash(webCallId, cmd, "intelligenceLeeStory", new JObject {
                            ["itemName"]="黑龙令", ["pageKey"]="5"
                        });
                        break;
                    case "open_cowboy_test":
                        if (parsed.Value<string>("itemName") != "牛仔的笔记本" || parsed.Value<string>("pageKey") != "1")
                        { RespondError(webCallId, cmd, "invalid_payload"); break; }
                        RequestFlash(webCallId, cmd, "intelligenceCowboyTest", new JObject {
                            ["itemName"]="牛仔的笔记本", ["pageKey"]="1"
                        });
                        break;
                    case "state":
                        RequestFlash(webCallId, cmd, "intelligenceState", parsed);
                        break;
                    case "tooltip":
                        RequestTooltip(webCallId, parsed);
                        break;
                    case "glossary_catalog":
                        RespondGlossaryCatalog(webCallId, parsed);
                        break;
                    case "glossary_snapshot":
                        RespondGlossarySnapshot(webCallId, parsed);
                        break;
                    case "bestiary_catalog":
                        RespondBestiaryCatalog(webCallId);
                        break;
                    default:
                        RespondError(webCallId, cmd, "unsupported_cmd");
                        break;
                }
            }
            catch (Exception ex)
            {
                LogManager.Log("[IntelligenceTask] failed: " + ex.Message);
                RespondError(webCallId, cmd, "internal_error");
            }
        }

        internal CF7Launcher.Tooltips.TooltipResponseOwner ResolveTooltipOwner(int fid)
        {
            PendingRequest entry;
            lock (_lock)
                if (!_pending.TryGetValue(fid, out entry)) return CF7Launcher.Tooltips.TooltipResponseOwner.NoPending;
            if (entry.WebCmd != "tooltip") return null;
            return CF7Launcher.Tooltips.TooltipResponseOwner.Create("intelligence", "intelligence", null,
                entry.WebCallId, fid, null,
                () => { lock (_lock) return _pending.TryGetValue(fid, out var current) && ReferenceEquals(current, entry); },
                () =>
                {
                    lock (_lock)
                    {
                        if (!_pending.TryGetValue(fid, out var current) || !ReferenceEquals(current, entry)) return;
                        _pending.Remove(fid);
                        if (_timers.TryGetValue(fid, out var timer)) { timer.Dispose(); _timers.Remove(fid); }
                    }
                    WithResponseSink(entry.ResponseSink, () => RespondError(entry.WebCallId, entry.WebCmd, "stale_state"));
                });
        }

        public void HandleFlashResponse(JObject msg, Action<string> respond)
        {
            LogManager.Log("[IntelligenceTask] <- Flash response received");
            int fid = msg.Value<int>("callId");
            PendingRequest entry;
            lock (_lock)
            {
                if (!_pending.TryGetValue(fid, out entry))
                {
                    if (respond != null) respond(null);
                    return;
                }
                _pending.Remove(fid);
                Timer timer;
                if (_timers.TryGetValue(fid, out timer))
                {
                    timer.Dispose();
                    _timers.Remove(fid);
                }
            }

            WithResponseSink(entry.ResponseSink, () => {
            try
            {
                if (entry.WebCmd == "state")
                {
                    ForwardStateResponse(entry.WebCallId, msg);
                }
                else
                {
                    ForwardPassThroughResponse(entry.WebCallId, entry.WebCmd, msg);
                }
            }
            catch (Exception ex)
            {
                LogManager.Log("[IntelligenceTask] flash response failed: " + ex.Message);
                RespondError(entry.WebCallId, entry.WebCmd, "internal_error");
            }
            });

            if (respond != null) respond(null);
        }

        private void RequestTooltip(string webCallId, JObject parsed)
        {
            EnsureCatalogLoaded();
            string itemName = parsed.Value<string>("itemName") ?? "";
            if (!_items.ContainsKey(itemName))
            {
                RespondError(webCallId, "tooltip", "unknown_item");
                return;
            }
            RequestFlash(webCallId, "tooltip", "intelligenceTooltip", parsed);
        }
        
        private void RespondGlossaryCatalog(string webCallId, JObject parsed)
        {
            string indexPath = Path.Combine(_projectRoot, "data", "glossary", "glossary_index.json");
            if (!File.Exists(indexPath))
            {
                RespondError(webCallId, "glossary_catalog", "missing_index");
                return;
            }
            JObject values = GlossaryValues(parsed);
            int collectedItems = CountGlossaryCollected(values);
            int decryptLevel = ParseInt(parsed != null ? parsed["decryptLevel"] : null, 0);
            try
            {
                JArray source = JArray.Parse(File.ReadAllText(indexPath, Encoding.UTF8));
                var items = new JArray();
                int lockedCount = 0;
                foreach (JToken token in source)
                {
                    JObject entry = token as JObject;
                    if (entry == null) continue;
                    if (MeetsGlossaryRequires(entry["requires"], values, collectedItems, decryptLevel))
                        items.Add(entry);
                    else
                        lockedCount++;
                }
                var resp = BaseResponse("glossary_catalog", webCallId, true);
                resp["items"] = items;
                resp["lockedCount"] = lockedCount;
                PostToWeb(resp.ToString(Newtonsoft.Json.Formatting.None));
            }
            catch (Exception ex)
            {
                LogManager.Log("[IntelligenceTask] glossary index load failed: " + ex.Message);
                RespondError(webCallId, "glossary_catalog", "parse_error");
            }
        }

        private void RespondGlossarySnapshot(string webCallId, JObject parsed)
        {
            string termName = parsed.Value<string>("termName") ?? "";
            if (string.IsNullOrEmpty(termName))
            {
                RespondError(webCallId, "glossary_snapshot", "missing_term");
                return;
            }
            JObject values = GlossaryValues(parsed);
            int collectedItems = CountGlossaryCollected(values);
            int decryptLevel = ParseInt(parsed["decryptLevel"], 0);
            string termPath = Path.Combine(_projectRoot, "data", "glossary", termName + ".json");
            if (!File.Exists(termPath))
            {
                RespondError(webCallId, "glossary_snapshot", "term_missing");
                return;
            }
            try
            {
                JObject root = JObject.Parse(File.ReadAllText(termPath, Encoding.UTF8));
                // 词条内容由按序排列的 pages 组成；每页可带 requires 条件，
                // 满足即解锁——不同情报物品的进度可以组合出交叉解锁。
                JArray pages = root["pages"] as JArray;
                if (pages == null || pages.Count == 0)
                {
                    RespondError(webCallId, "glossary_snapshot", "no_pages");
                    return;
                }
                var unlocked = new JArray();
                int lockedPages = 0;
                foreach (JToken token in pages)
                {
                    JObject page = token as JObject;
                    if (page == null) continue;
                    bool meets = MeetsGlossaryRequires(page["requires"], values, collectedItems, decryptLevel);
                    var pageObj = new JObject
                    {
                        ["pageKey"] = page.Value<string>("pageKey"),
                        ["unlocked"] = meets
                    };
                    if (meets)
                    {
                        pageObj["blocks"] = page["blocks"] as JArray ?? new JArray();
                    }
                    else
                    {
                        lockedPages++;
                    }
                    // requires 始终回传：锁定页渲染"如何解锁"提示，解锁页标注解锁出处
                    pageObj["requires"] = page["requires"] as JArray ?? new JArray();
                    unlocked.Add(pageObj);
                }
                var resp = BaseResponse("glossary_snapshot", webCallId, true);
                resp["termName"] = termName;
                resp["displayName"] = root.Value<string>("displayName") ?? termName;
                resp["skin"] = root.Value<string>("skin") ?? "dossier";
                resp["writerVoice"] = root.Value<string>("writerVoice");
                resp["pages"] = unlocked;
                resp["lockedPageCount"] = lockedPages;
                PostToWeb(resp.ToString(Newtonsoft.Json.Formatting.None));
            }
            catch (Exception ex)
            {
                LogManager.Log("[IntelligenceTask] glossary snapshot failed: " + ex.Message);
                RespondError(webCallId, "glossary_snapshot", "parse_error");
            }
        }

        // values：{"<情报物品名>": <收集进度值>}，来自前端目录快照。
        // 运行态下值即 information_dictionary.xml 中的收集进度（value>0 = 已发现）。
        private static JObject GlossaryValues(JObject parsed)
        {
            return parsed != null ? parsed["values"] as JObject : null;
        }

        private static int CountGlossaryCollected(JObject values)
        {
            int count = 0;
            if (values == null) return count;
            foreach (var prop in values.Properties())
            {
                if (prop.Value != null && prop.Value.Type == JTokenType.Integer
                        && prop.Value.Value<int>() > 0)
                {
                    count++;
                }
            }
            return count;
        }

        // requires：条件数组，全部满足才算解锁（AND）。
        //   {"item": "<物品名>", "minValue": n}      — 该情报物品进度 ≥ n（缺省 1，即已发现）
        //   {"minCollectedItems": n}               — 已发现物品总数 ≥ n
        //   {"decryptLevel": n}                    — 解密等级 ≥ n
        // 形态不认识的条件一律视为未满足：宁藏不泄露。
        private static bool MeetsGlossaryRequires(JToken requires, JObject values,
                                                  int collectedItems, int decryptLevel)
        {
            var arr = requires as JArray;
            if (arr == null || arr.Count == 0) return true;
            foreach (JToken token in arr)
            {
                var cond = token as JObject;
                if (cond == null) return false;
                string item = cond.Value<string>("item");
                if (!string.IsNullOrEmpty(item))
                {
                    int have = values != null ? ParseInt(values[item], 0) : 0;
                    if (have < ParseInt(cond["minValue"], 1)) return false;
                    continue;
                }
                if (cond["minCollectedItems"] != null)
                {
                    if (collectedItems < ParseInt(cond["minCollectedItems"], 0)) return false;
                    continue;
                }
                if (cond["decryptLevel"] != null)
                {
                    if (decryptLevel < ParseInt(cond["decryptLevel"], 0)) return false;
                    continue;
                }
                return false;
            }
            return true;
        }

        private void RequestFlash(string webCallId, string webCmd, string action, JObject parsed)
        {
            if (!_isClientReady())
            {
                RespondError(webCallId, webCmd, "disconnected");
                return;
            }

            Action<string> responseSink=ReferenceEquals(_respondingOwner,this) ? _respondingSink : FreezeResponseSink();
            int fid;
            lock (_lock)
            {
                fid = ++_seq;
                _pending[fid] = new PendingRequest
                {
                    WebCallId = webCallId,
                    WebCmd = webCmd,
                    ResponseSink = responseSink
                };
            }

            var timer = new Timer(delegate
            {
                if (_disposed) return;

                PendingRequest entry;
                lock (_lock)
                {
                    if (!_pending.TryGetValue(fid, out entry)) return;
                    _pending.Remove(fid);
                    _timers.Remove(fid);
                }

                WithResponseSink(entry.ResponseSink,()=>RespondError(entry.WebCallId, entry.WebCmd, "timeout"));
            }, null, 10000, Timeout.Infinite);

            lock (_lock) { _timers[fid] = timer; }

            // 信封构造 + 安全参数透传统一走 PanelBridge（含 action/task 保留键守卫，杜绝各桥漏抄）。
            var flashMsg = PanelBridge.BuildFlashCommand(action, fid, parsed);

            string flashJson = flashMsg.ToString(Newtonsoft.Json.Formatting.None);
            LogManager.Log("[IntelligenceTask] -> Flash: " + flashJson);
            _send(flashJson + "\0");
        }

        private void ForwardStateResponse(string webCallId, JObject msg)
        {
            bool success = msg.Value<bool?>("success") ?? false;
            if (!success)
            {
                RespondError(webCallId, "state", msg.Value<string>("error") ?? "flash_error");
                return;
            }

            EnsureCatalogLoaded();

            JObject rawValues = msg["values"] as JObject;
            var state = new RuntimeState();
            state.DecryptLevel = ParseInt(msg["decryptLevel"], 0);
            state.PcName = msg.Value<string>("pcName") ?? "";
            JObject rawKills = msg["kills"] as JObject;
            if (rawKills != null)
            {
                foreach (JProperty property in rawKills.Properties())
                {
                    int count = ParseInt(property.Value, 0);
                    if (count > 0) state.KillCounts[property.Name] = count;
                }
            }

            var items = new JArray();
            var values = new JObject();
            foreach (IntelligenceItem item in _catalog)
            {
                int value = rawValues == null ? 0 : ParseInt(rawValues[item.Name], 0);
                value = ClampValue(value, item);
                state.Values[item.Name] = value;
                values[item.Name] = value;
                items.Add(BuildStateEntry(item, value));
            }

            lock (_lock) { _runtimeState = state; }

            var resp = BaseResponse("state", webCallId, true);
            resp["items"] = items;
            resp["values"] = values;
            resp["decryptLevel"] = state.DecryptLevel;
            resp["pcName"] = state.PcName;
            PostToWeb(resp.ToString(Newtonsoft.Json.Formatting.None));
        }

        private void RespondBestiaryCatalog(string webCallId)
        {
            RuntimeState state;
            lock (_lock) { state = _runtimeState; }
            if (state == null)
            {
                RespondError(webCallId, "bestiary_catalog", "state_required");
                return;
            }
            try
            {
                var entries = new Dictionary<string, JObject>(StringComparer.Ordinal);
                string directory = Path.Combine(_projectRoot, "data", "enemy_properties");
                string listPath = Path.Combine(directory, "list.xml");
                var list = new XmlDocument();
                list.Load(listPath);
                foreach (XmlNode item in list.SelectNodes("/root/items"))
                {
                    string fileName = item.InnerText.Trim();
                    if (fileName.Length == 0 || !string.Equals(Path.GetFileName(fileName), fileName, StringComparison.Ordinal)
                        || !fileName.EndsWith(".xml", StringComparison.OrdinalIgnoreCase)) continue;
                    string path = Path.Combine(directory, fileName);
                    if (!File.Exists(path)) continue;
                    var document = new XmlDocument();
                    document.Load(path);
                    foreach (XmlNode enemy in document.DocumentElement.ChildNodes)
                    {
                        if (enemy.NodeType != XmlNodeType.Element) continue;
                        int kills;
                        if (!state.KillCounts.TryGetValue(enemy.Name, out kills) || kills <= 0) continue;
                        entries[enemy.Name] = BuildBestiaryEntry(enemy, kills);
                    }
                }
                var ordered = new List<JObject>(entries.Values);
                ordered.Sort(delegate(JObject left, JObject right)
                {
                    return StringComparer.CurrentCulture.Compare(left.Value<string>("displayName"), right.Value<string>("displayName"));
                });
                var items = new JArray();
                foreach (JObject entry in ordered) items.Add(entry);
                var resp = BaseResponse("bestiary_catalog", webCallId, true);
                resp["items"] = items;
                resp["unlockedCount"] = items.Count;
                PostToWeb(resp.ToString(Newtonsoft.Json.Formatting.None));
            }
            catch (Exception ex)
            {
                LogManager.Log("[IntelligenceTask] bestiary catalog failed: " + ex.Message);
                RespondError(webCallId, "bestiary_catalog", "parse_error");
            }
        }

        private static JObject BuildBestiaryEntry(XmlNode enemy, int kills)
        {
            int minimum = ReadNonNegativeInt(enemy["基本防御力_min"]);
            int maximum = ReadNonNegativeInt(enemy["基本防御力_max"]);
            if (maximum < minimum)
            {
                int swap = minimum;
                minimum = maximum;
                maximum = swap;
            }
            var attributeResistances = new JObject();
            var impactResistances = new JObject();
            XmlNode resistanceNode = enemy["魔法抗性"];
            if (resistanceNode != null)
            {
                foreach (XmlNode resistance in resistanceNode.ChildNodes)
                {
                    if (resistance.NodeType != XmlNodeType.Element) continue;
                    var target = IsAttributeResistance(resistance.Name) ? attributeResistances : impactResistances;
                    target[resistance.Name] = ReadDouble(resistance);
                }
            }
            string displayName = enemy["displayname"] == null ? "" : enemy["displayname"].InnerText.Trim();
            if (displayName.Length == 0) displayName = enemy.Name;
            string category = "其他";
            string[] categoryNames = { "机械", "生化", "人类", "凡俗", "精英", "首领" };
            foreach (string name in categoryNames)
                if (impactResistances[name] != null) { category = name; break; }
            return new JObject
            {
                ["name"] = enemy.Name,
                ["displayName"] = displayName,
                ["portraitRef"] = enemy.Name,
                ["category"] = category,
                ["kills"] = kills,
                ["defense"] = new JObject { ["min"] = minimum, ["max"] = maximum },
                ["damageReduction"] = new JObject
                {
                    ["min"] = BaseDamageReduction(minimum),
                    ["max"] = BaseDamageReduction(maximum)
                },
                ["attributeResistances"] = attributeResistances,
                ["impactResistances"] = impactResistances
            };
        }

        private static int ReadNonNegativeInt(XmlNode node)
        {
            return Math.Max(0, ReadInt(node));
        }

        private static int ReadInt(XmlNode node)
        {
            if (node == null) return 0;
            int value;
            return int.TryParse(node.InnerText.Trim(), NumberStyles.Integer,
                CultureInfo.InvariantCulture, out value) ? value : 0;
        }

        private static bool IsAttributeResistance(string name)
        {
            return name == "电" || name == "热" || name == "冷" || name == "波"
                || name == "蚀" || name == "毒" || name == "冲" || name == "基础" || name == "能";
        }

        private static double ReadDouble(XmlNode node)
        {
            if (node == null) return 0;
            double value;
            return double.TryParse(node.InnerText.Trim(), NumberStyles.Float,
                CultureInfo.InvariantCulture, out value) && !double.IsNaN(value) && !double.IsInfinity(value) ? value : 0;
        }

        private static double BaseDamageReduction(int defense)
        {
            if (defense <= 0) return 0;
            return Math.Floor((double)defense * 1000 / (defense + 300)) / 10;
        }

        private void ForwardPassThroughResponse(string webCallId, string webCmd, JObject msg)
        {
            msg.Remove("task");
            msg["type"] = "panel_resp";
            msg["panel"] = "intelligence";
            msg["cmd"] = webCmd;
            msg["callId"] = webCallId;
            PostToWeb(msg.ToString(Newtonsoft.Json.Formatting.None));
        }

        private void RespondCatalog(string webCallId)
        {
            EnsureCatalogLoaded();
            var items = new JArray();
            foreach (IntelligenceItem item in _catalog)
                items.Add(BuildCatalogEntry(item));

            var resp = BaseResponse("catalog", webCallId, true);
            resp["items"] = items;
            PostToWeb(resp.ToString(Newtonsoft.Json.Formatting.None));
        }

        private void RespondBundle(string webCallId, JObject parsed)
        {
            EnsureCatalogLoaded();

            int value = ParseInt(parsed["value"], 0);
            int decryptLevel = ParseInt(parsed["decryptLevel"], 0);
            string pcName = parsed.Value<string>("pcName") ?? "";

            var items = new JArray();
            foreach (IntelligenceItem item in _catalog)
                items.Add(BuildItemSnapshot(item, ClampValue(value, item), decryptLevel, pcName, true));

            var resp = BaseResponse("bundle", webCallId, true);
            resp["value"] = value;
            resp["decryptLevel"] = decryptLevel;
            resp["pcName"] = pcName;
            resp["items"] = items;
            PostToWeb(resp.ToString(Newtonsoft.Json.Formatting.None));
        }

        private void RespondSnapshot(string webCallId, JObject parsed)
        {
            EnsureCatalogLoaded();

            string itemName = parsed.Value<string>("itemName") ?? "";
            IntelligenceItem item;
            if (!_items.TryGetValue(itemName, out item))
            {
                RespondError(webCallId, "snapshot", "unknown_item");
                return;
            }

            string sourceError;
            if (!HasReadableContentSource(item, out sourceError))
            {
                RespondError(webCallId, "snapshot", sourceError);
                return;
            }

            bool explicitState = parsed["value"] != null || parsed["decryptLevel"] != null || parsed["pcName"] != null;
            RuntimeState runtimeState = null;
            if (!explicitState)
            {
                lock (_lock) { runtimeState = _runtimeState; }
                if (runtimeState == null)
                {
                    RespondError(webCallId, "snapshot", "state_required");
                    return;
                }
            }

            int value = explicitState
                ? ParseInt(parsed["value"], item.MaxValue)
                : GetRuntimeValue(runtimeState, item.Name);
            int decryptLevel = explicitState
                ? ParseInt(parsed["decryptLevel"], 0)
                : runtimeState.DecryptLevel;
            string pcName = explicitState
                ? (parsed.Value<string>("pcName") ?? "")
                : (runtimeState.PcName ?? "");

            value = ClampValue(value, item);
            JObject payload = BuildItemSnapshot(item, value, decryptLevel, pcName, false);

            var resp = BaseResponse("snapshot", webCallId, true);
            resp["item"] = BuildCatalogEntry(item);
            resp["name"] = payload["name"];
            resp["maxValue"] = payload["maxValue"];
            resp["value"] = payload["value"];
            resp["decryptLevel"] = payload["decryptLevel"];
            resp["pcName"] = payload["pcName"];
            resp["contentMode"] = payload["contentMode"];
            if (payload["skin"] != null) resp["skin"] = payload["skin"];
            if (payload["writerVoice"] != null) resp["writerVoice"] = payload["writerVoice"];
            resp["pages"] = payload["pages"];
            resp["encryptRules"] = payload["encryptRules"];

            PostToWeb(resp.ToString(Newtonsoft.Json.Formatting.None));
        }

        private JObject BuildItemSnapshot(
            IntelligenceItem item,
            int value,
            int decryptLevel,
            string pcName,
            bool includeLockedText)
        {
            H5Document h5Doc;
            string h5Error;
            bool useH5 = TryLoadH5Document(item, out h5Doc, out h5Error);
            Dictionary<string, string> textMap;
            string textError;
            if (useH5)
            {
                textMap = null;
                textError = null;
            }
            else
            {
                TryLoadTextMap(item, out textMap, out textError);
            }

            JObject obj = BuildCatalogEntry(item);
            obj["value"] = value;
            obj["unlockedCount"] = CountUnlockedPages(item, value);
            obj["decryptLevel"] = decryptLevel;
            obj["pcName"] = pcName;
            obj["contentMode"] = useH5 ? "h5" : "legacy";
            if (useH5)
            {
                obj["skin"] = h5Doc.Skin;
                if (!string.IsNullOrEmpty(h5Doc.WriterVoice))
                    obj["writerVoice"] = h5Doc.WriterVoice;
            }
            if (!string.IsNullOrEmpty(h5Error) && IsH5Strict())
                obj["textError"] = h5Error;
            else if (!string.IsNullOrEmpty(textError))
                obj["textError"] = textError;

            var pages = new JArray();
            for (int i = 0; i < item.Pages.Count; i++)
            {
                IntelligencePage page = item.Pages[i];
                bool unlocked = page.Value <= value;
                string text = "";

                var pageObj = new JObject();
                pageObj["pageKey"] = page.PageKey;
                pageObj["value"] = page.Value;
                pageObj["encryptLevel"] = page.EncryptLevel;
                pageObj["unlocked"] = unlocked;
                if (useH5)
                {
                    if ((unlocked || includeLockedText) && h5Doc.Pages.ContainsKey(page.PageKey))
                    {
                        JToken cloned = h5Doc.Pages[page.PageKey].DeepClone();
                        if (!includeLockedText)
                            StripLockedDecryptText(cloned, decryptLevel);
                        pageObj["blocks"] = cloned;
                    }
                    else
                    {
                        pageObj["blocks"] = new JArray();
                    }
                }
                else
                {
                    if ((unlocked || includeLockedText) && textMap != null && textMap.ContainsKey(page.PageKey))
                        text = textMap[page.PageKey];
                    pageObj["text"] = text;
                }
                pages.Add(pageObj);
            }
            obj["pages"] = pages;

            var rules = new JObject();
            rules["replace"] = DictionaryToJObject(item.EncryptReplace);
            rules["cut"] = DictionaryToJObject(item.EncryptCut);
            obj["encryptRules"] = rules;

            return obj;
        }

        private static void StripLockedDecryptText(JToken token, int decryptLevel)
        {
            JArray arr = token as JArray;
            if (arr != null)
            {
                for (int i = 0; i < arr.Count; i++) StripLockedDecryptText(arr[i], decryptLevel);
                return;
            }
            JObject obj = token as JObject;
            if (obj == null) return;

            string type = obj.Value<string>("type");
            if (string.Equals(type, "decryptText", StringComparison.Ordinal))
            {
                int level = ParseInt(obj["level"], 0);
                if (level > decryptLevel)
                {
                    obj["content"] = new JArray();
                    obj.Remove("text");
                }
                return;
            }

            foreach (JProperty prop in obj.Properties())
                StripLockedDecryptText(prop.Value, decryptLevel);
        }

        private JObject BuildCatalogEntry(IntelligenceItem item)
        {
            var obj = new JObject();
            obj["name"] = item.Name;
            obj["displayName"] = string.IsNullOrEmpty(item.DisplayName) ? item.Name : item.DisplayName;
            obj["iconName"] = string.IsNullOrEmpty(item.IconName) ? item.Name : item.IconName;
            obj["index"] = item.Index;
            obj["maxValue"] = item.MaxValue;
            obj["pageCount"] = item.Pages.Count;
            return obj;
        }

        private JObject BuildStateEntry(IntelligenceItem item, int value)
        {
            JObject obj = BuildCatalogEntry(item);
            obj["value"] = value;
            obj["unlockedCount"] = CountUnlockedPages(item, value);
            return obj;
        }

        private void EnsureCatalogLoaded()
        {
            lock (_lock)
            {
                if (_items != null) return;

                var doc = new XmlDocument();
                doc.Load(_dictionaryPath);
                Dictionary<string, ItemMeta> metaByName = LoadItemMetaMap();
                var items = new Dictionary<string, IntelligenceItem>();
                var catalog = new List<IntelligenceItem>();
                XmlNodeList nodes = doc.SelectNodes("/root/Item");
                if (nodes != null)
                {
                    foreach (XmlNode node in nodes)
                    {
                        IntelligenceItem item = ParseItem(node);
                        if (item == null || string.IsNullOrEmpty(item.Name)) continue;
                        ItemMeta meta;
                        if (metaByName.TryGetValue(item.Name, out meta))
                        {
                            if (!string.IsNullOrEmpty(meta.IconName)) item.IconName = meta.IconName;
                            if (!string.IsNullOrEmpty(meta.DisplayName)) item.DisplayName = meta.DisplayName;
                        }
                        items[item.Name] = item;
                        catalog.Add(item);
                    }
                }
                catalog.Sort(delegate(IntelligenceItem a, IntelligenceItem b)
                {
                    int cmp = a.Index.CompareTo(b.Index);
                    return cmp != 0 ? cmp : string.Compare(a.Name, b.Name, StringComparison.Ordinal);
                });
                _items = items;
                _catalog = catalog;
            }
        }

        private IntelligenceItem ParseItem(XmlNode node)
        {
            var item = new IntelligenceItem();
            item.Name = ChildText(node, "Name");
            item.Index = ParseInt(ChildText(node, "Index"), 0);

            XmlNode replace = SelectChild(node, "EncryptReplace");
            if (replace != null) FillRuleMap(replace, item.EncryptReplace);
            XmlNode cut = SelectChild(node, "EncryptCut");
            if (cut != null) FillRuleMap(cut, item.EncryptCut);

            foreach (XmlNode child in node.ChildNodes)
            {
                if (child.NodeType != XmlNodeType.Element || child.Name != "Information") continue;
                var page = new IntelligencePage();
                page.Value = ParseInt(AttributeText(child, "Value"), 0);
                page.PageKey = AttributeText(child, "PageKey");
                page.EncryptLevel = ParseInt(AttributeText(child, "EncryptLevel"), 0);
                if (string.IsNullOrEmpty(page.PageKey)) continue;
                item.Pages.Add(page);
                if (page.Value > item.MaxValue) item.MaxValue = page.Value;
            }

            return item;
        }

        private Dictionary<string, ItemMeta> LoadItemMetaMap()
        {
            var result = new Dictionary<string, ItemMeta>();
            if (!File.Exists(_itemDictionaryPath)) return result;

            try
            {
                var doc = new XmlDocument();
                doc.Load(_itemDictionaryPath);
                XmlNodeList nodes = doc.SelectNodes("//item");
                if (nodes == null) return result;
                foreach (XmlNode node in nodes)
                {
                    string name = ChildText(node, "name");
                    if (string.IsNullOrEmpty(name)) continue;
                    var meta = new ItemMeta();
                    meta.IconName = ChildText(node, "icon");
                    meta.DisplayName = ChildText(node, "displayname");
                    result[name] = meta;
                }
            }
            catch (Exception ex)
            {
                LogManager.Log("[IntelligenceTask] item meta map load failed: " + ex.Message);
            }
            return result;
        }

        private void FillRuleMap(XmlNode parent, Dictionary<string, string> target)
        {
            foreach (XmlNode child in parent.ChildNodes)
            {
                if (child.NodeType != XmlNodeType.Element) continue;
                target[child.Name] = child.InnerText ?? "";
            }
        }

        private bool HasReadableContentSource(IntelligenceItem item, out string error)
        {
            H5Document h5Doc;
            if (TryLoadH5Document(item, out h5Doc, out error)) return true;
            if (IsH5Strict()) return false;

            Dictionary<string, string> textMap;
            return TryLoadTextMap(item, out textMap, out error);
        }

        private bool IsH5Strict()
        {
            return Directory.Exists(_h5Dir);
        }

        private bool TryLoadH5Document(IntelligenceItem item, out H5Document h5Doc, out string error)
        {
            lock (_lock)
            {
                if (_h5Cache.TryGetValue(item.Name, out h5Doc))
                {
                    error = null;
                    return true;
                }
            }

            string fullPath;
            if (!TryResolveH5Path(item.Name, out fullPath))
            {
                h5Doc = null;
                error = "h5_path_invalid";
                return false;
            }
            if (!File.Exists(fullPath))
            {
                h5Doc = null;
                error = "h5_missing";
                return false;
            }

            try
            {
                JObject root = JObject.Parse(File.ReadAllText(fullPath, Encoding.UTF8));
                string validationError;
                h5Doc = ParseH5Document(item, root, out validationError);
                if (h5Doc == null)
                {
                    error = validationError ?? "h5_invalid";
                    return false;
                }
                lock (_lock) { _h5Cache[item.Name] = h5Doc; }
                error = null;
                return true;
            }
            catch (Exception ex)
            {
                h5Doc = null;
                LogManager.Log("[IntelligenceTask] H5 parse failed for " + item.Name + ": " + ex.Message);
                error = "h5_invalid_json";
                return false;
            }
        }

        private H5Document ParseH5Document(IntelligenceItem item, JObject root, out string error)
        {
            error = null;
            if (ParseInt(root["schemaVersion"], 0) != 1)
            {
                error = "h5_schema_version";
                return null;
            }
            if (!string.Equals(root.Value<string>("itemName") ?? "", item.Name, StringComparison.Ordinal))
            {
                error = "h5_item_mismatch";
                return null;
            }

            string skin = root.Value<string>("skin") ?? "paper";
            if (!H5Skins.Contains(skin))
            {
                error = "h5_unknown_skin";
                return null;
            }

            string writerVoice = root.Value<string>("writerVoice");
            if (!string.IsNullOrEmpty(writerVoice) && !H5HandwrittenVoices.Contains(writerVoice))
            {
                error = "h5_unknown_writer_voice";
                return null;
            }

            JArray pages = root["pages"] as JArray;
            if (pages == null || pages.Count != item.Pages.Count)
            {
                error = "h5_pagekey_mismatch";
                return null;
            }

            var doc = new H5Document();
            doc.Skin = skin;
            doc.WriterVoice = writerVoice;
            for (int i = 0; i < pages.Count; i++)
            {
                JObject page = pages[i] as JObject;
                if (page == null)
                {
                    error = "h5_page_invalid";
                    return null;
                }
                string pageKey = page.Value<string>("pageKey") ?? "";
                if (!string.Equals(pageKey, item.Pages[i].PageKey, StringComparison.Ordinal))
                {
                    error = "h5_pagekey_mismatch";
                    return null;
                }
                JArray blocks = page["blocks"] as JArray;
                if (blocks == null)
                {
                    error = "h5_blocks_invalid";
                    return null;
                }
                string blockError;
                if (!ValidateH5Blocks(blocks, out blockError))
                {
                    error = blockError;
                    return null;
                }
                doc.Pages[pageKey] = blocks;
            }
            return doc;
        }

        private bool TryResolveH5Path(string itemName, out string fullPath)
        {
            string root = EnsureTrailingSeparator(Path.GetFullPath(_h5Dir));
            fullPath = Path.GetFullPath(Path.Combine(_h5Dir, itemName + ".json"));
            return fullPath.StartsWith(root, StringComparison.OrdinalIgnoreCase);
        }

        private bool TryLoadTextMap(IntelligenceItem item, out Dictionary<string, string> textMap, out string error)
        {
            lock (_lock)
            {
                if (_textCache.TryGetValue(item.Name, out textMap))
                {
                    error = null;
                    return true;
                }
            }

            string fullPath;
            if (!TryResolveTextPath(item.Name, out fullPath))
            {
                textMap = null;
                error = "text_path_invalid";
                return false;
            }
            if (!File.Exists(fullPath))
            {
                textMap = null;
                error = "text_missing";
                return false;
            }

            string content = File.ReadAllText(fullPath, Encoding.UTF8);
            textMap = ParseTextContent(content);
            lock (_lock) { _textCache[item.Name] = textMap; }
            error = null;
            return true;
        }

        private bool TryResolveTextPath(string itemName, out string fullPath)
        {
            string root = EnsureTrailingSeparator(Path.GetFullPath(_textDir));
            fullPath = Path.GetFullPath(Path.Combine(_textDir, itemName + ".txt"));
            return fullPath.StartsWith(root, StringComparison.OrdinalIgnoreCase);
        }

        private bool ValidateH5Blocks(JArray blocks, out string error)
        {
            for (int i = 0; i < blocks.Count; i++)
            {
                if (!ValidateH5Block(blocks[i], out error)) return false;
            }
            error = null;
            return true;
        }

        private bool ValidateH5Block(JToken token, out string error)
        {
            JObject obj = token as JObject;
            if (obj == null)
            {
                error = "h5_block_invalid";
                return false;
            }
            if (!ValidateSafeJson(obj, out error)) return false;

            string type = obj.Value<string>("type") ?? "";
            if (!H5BlockTypes.Contains(type))
            {
                error = "h5_unknown_block";
                return false;
            }
            if (type == "surfaceMark")
            {
                string variant = obj.Value<string>("variant") ?? "dirt";
                if (!H5SurfaceVariants.Contains(variant))
                {
                    error = "h5_unknown_surface_variant";
                    return false;
                }
            }
            if (type == "paperFragment")
            {
                string tone = obj.Value<string>("tone") ?? "aged";
                if (!H5FragmentTones.Contains(tone))
                {
                    error = "h5_unknown_fragment_tone";
                    return false;
                }
                string pin = obj.Value<string>("pin") ?? "none";
                if (!H5FragmentPins.Contains(pin))
                {
                    error = "h5_unknown_fragment_pin";
                    return false;
                }
            }
            if (type == "paperStage")
            {
                string layout = obj.Value<string>("layout") ?? "stack";
                if (!H5StageLayouts.Contains(layout))
                {
                    error = "h5_unknown_stage_layout";
                    return false;
                }
            }
            if (type == "handwritten")
            {
                JToken voiceToken = obj["voice"];
                if (voiceToken != null && voiceToken.Type == JTokenType.String)
                {
                    if (!H5HandwrittenVoices.Contains(voiceToken.ToString()))
                    {
                        error = "h5_unknown_handwritten_voice";
                        return false;
                    }
                }
            }
            if (type == "note")
            {
                JToken toneToken = obj["tone"];
                if (toneToken != null && toneToken.Type == JTokenType.String)
                {
                    if (!H5NoteTones.Contains(toneToken.ToString()))
                    {
                        error = "h5_unknown_note_tone";
                        return false;
                    }
                }
            }
            if (type == "figure")
            {
                // 插图 src 只放行 launcher/web/assets/ 下的相对路径：
                // 禁目录穿越（..）、绝对路径、协议与反斜杠。与 Web 端 FIGURE_SRC 一致。
                string src = obj.Value<string>("src") ?? string.Empty;
                if (!H5FigureSrc.IsMatch(src) || src.Contains(".."))
                {
                    error = "h5_invalid_figure_src";
                    return false;
                }
            }

            if (!ValidateH5InlineArray(obj["content"], out error)) return false;
            if (!ValidateH5InlineOrString(obj["title"], out error)) return false;
            if (!ValidateH5InlineOrString(obj["caption"], out error)) return false;
            if (!ValidateH5InlineOrString(obj["label"], out error)) return false;
            if (!ValidateH5InlineOrString(obj["note"], out error)) return false;
            if (!ValidateH5BlockArray(obj["blocks"], out error)) return false;
            if (!ValidateH5BlockArray(obj["reveal"], out error)) return false;
            if (!ValidateH5BlockArray(obj["plain"], out error)) return false;
            if (!ValidateH5BlockArray(obj["encrypted"], out error)) return false;
            if (!ValidateH5BlockArray(obj["fragments"], out error)) return false;
            if (!ValidateH5Items(obj["items"], out error)) return false;
            if (!ValidateH5Entries(obj["entries"], out error)) return false;
            if (!ValidateH5Rows(obj["rows"], out error)) return false;
            if (!ValidateH5Steps(obj["steps"], out error)) return false;

            error = null;
            return true;
        }

        private bool ValidateH5BlockArray(JToken token, out string error)
        {
            error = null;
            if (token == null) return true;
            JArray arr = token as JArray;
            if (arr == null)
            {
                error = "h5_block_array_invalid";
                return false;
            }
            return ValidateH5Blocks(arr, out error);
        }

        private bool ValidateH5InlineArray(JToken token, out string error)
        {
            error = null;
            if (token == null) return true;
            JArray arr = token as JArray;
            if (arr == null)
            {
                error = "h5_inline_invalid";
                return false;
            }
            for (int i = 0; i < arr.Count; i++)
            {
                if (!ValidateH5Inline(arr[i], out error)) return false;
            }
            return true;
        }

        private bool ValidateH5InlineOrString(JToken token, out string error)
        {
            error = null;
            if (token == null) return true;
            if (token.Type == JTokenType.String) return ValidateSafeString(token.ToString(), out error);
            return ValidateH5InlineArray(token, out error);
        }

        private bool ValidateH5Inline(JToken token, out string error)
        {
            error = null;
            if (token == null) return true;
            if (token.Type == JTokenType.String) return ValidateSafeString(token.ToString(), out error);
            JObject obj = token as JObject;
            if (obj == null)
            {
                error = "h5_inline_invalid";
                return false;
            }
            if (!ValidateSafeJson(obj, out error)) return false;

            string type = obj.Value<string>("type") ?? "";
            if (!H5InlineTypes.Contains(type))
            {
                error = "h5_unknown_inline";
                return false;
            }
            if (type == "colorToken")
            {
                string color = obj.Value<string>("token") ?? "";
                if (!H5ColorTokens.Contains(color))
                {
                    error = "h5_unknown_color_token";
                    return false;
                }
            }
            if (type == "damageText")
            {
                string kind = obj.Value<string>("kind") ?? "data-loss";
                if (!H5DamageKinds.Contains(kind))
                {
                    error = "h5_unknown_damage_kind";
                    return false;
                }
            }
            if (type == "decryptText" || type == "redaction")
            {
                JToken maskToken = obj["mask"];
                if (maskToken != null && maskToken.Type == JTokenType.String)
                {
                    if (!H5MaskStyles.Contains(maskToken.ToString()))
                    {
                        error = "h5_unknown_mask_style";
                        return false;
                    }
                }
            }
            if (type == "outburst")
            {
                JToken toneToken = obj["tone"];
                if (toneToken != null && toneToken.Type == JTokenType.String)
                {
                    if (!H5OutburstTones.Contains(toneToken.ToString()))
                    {
                        error = "h5_unknown_outburst_tone";
                        return false;
                    }
                }
            }
            if (!ValidateH5InlineArray(obj["content"], out error)) return false;
            if (!ValidateH5InlineArray(obj["reveal"], out error)) return false;
            return true;
        }

        private bool ValidateH5Items(JToken token, out string error)
        {
            error = null;
            if (token == null) return true;
            JArray arr = token as JArray;
            if (arr == null)
            {
                error = "h5_items_invalid";
                return false;
            }
            for (int i = 0; i < arr.Count; i++)
            {
                JToken child = arr[i];
                if (child is JArray)
                {
                    if (!ValidateH5InlineArray(child, out error)) return false;
                }
                else if (child is JObject && ((JObject)child)["type"] != null)
                {
                    if (!ValidateH5Block(child, out error)) return false;
                }
                else if (child is JObject && ((JObject)child)["content"] != null)
                {
                    if (!ValidateH5InlineArray(((JObject)child)["content"], out error)) return false;
                }
                else if (child.Type != JTokenType.String)
                {
                    error = "h5_items_invalid";
                    return false;
                }
            }
            return true;
        }

        private bool ValidateH5Entries(JToken token, out string error)
        {
            error = null;
            if (token == null) return true;
            JArray arr = token as JArray;
            if (arr == null)
            {
                error = "h5_entries_invalid";
                return false;
            }
            for (int i = 0; i < arr.Count; i++)
            {
                JObject entry = arr[i] as JObject;
                if (entry == null)
                {
                    error = "h5_entries_invalid";
                    return false;
                }
                if (!ValidateSafeJson(entry, out error)) return false;
                if (!ValidateH5InlineArray(entry["content"], out error)) return false;
                if (!ValidateH5BlockArray(entry["blocks"], out error)) return false;
            }
            return true;
        }

        private bool ValidateH5Rows(JToken token, out string error)
        {
            error = null;
            if (token == null) return true;
            JArray rows = token as JArray;
            if (rows == null)
            {
                error = "h5_rows_invalid";
                return false;
            }
            for (int i = 0; i < rows.Count; i++)
            {
                JArray row = rows[i] as JArray;
                if (row == null)
                {
                    error = "h5_rows_invalid";
                    return false;
                }
                for (int j = 0; j < row.Count; j++)
                {
                    JToken cell = row[j];
                    if (cell is JArray)
                    {
                        if (!ValidateH5InlineArray(cell, out error)) return false;
                    }
                    else if (cell.Type != JTokenType.String && cell.Type != JTokenType.Integer && cell.Type != JTokenType.Float)
                    {
                        error = "h5_rows_invalid";
                        return false;
                    }
                }
            }
            return true;
        }

        private bool ValidateH5Steps(JToken token, out string error)
        {
            error = null;
            if (token == null) return true;
            JArray steps = token as JArray;
            if (steps == null)
            {
                error = "h5_steps_invalid";
                return false;
            }
            for (int i = 0; i < steps.Count; i++)
            {
                if (steps[i].Type == JTokenType.String) continue;
                JObject obj = steps[i] as JObject;
                if (obj == null)
                {
                    error = "h5_steps_invalid";
                    return false;
                }
                if (!ValidateSafeJson(obj, out error)) return false;
                if (!ValidateH5InlineArray(obj["content"], out error)) return false;
            }
            return true;
        }

        private const int MaxValidationDepth = 50;

        private bool ValidateSafeJson(JToken token, out string error)
        {
            return ValidateSafeJson(token, 0, out error);
        }

        private bool ValidateSafeJson(JToken token, int depth, out string error)
        {
            error = null;
            if (depth > MaxValidationDepth)
            {
                error = "h5_depth_exceeded";
                return false;
            }
            JObject obj = token as JObject;
            if (obj != null)
            {
                foreach (JProperty prop in obj.Properties())
                {
                    if (prop.Name.StartsWith("on", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(prop.Name, "html", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(prop.Name, "innerHTML", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(prop.Name, "script", StringComparison.OrdinalIgnoreCase))
                    {
                        error = "h5_unsafe_key";
                        return false;
                    }
                    if (!ValidateSafeJson(prop.Value, depth + 1, out error)) return false;
                }
                return true;
            }
            JArray arr = token as JArray;
            if (arr != null)
            {
                for (int i = 0; i < arr.Count; i++)
                    if (!ValidateSafeJson(arr[i], depth + 1, out error)) return false;
                return true;
            }
            if (token != null && token.Type == JTokenType.String)
                return ValidateSafeString(token.ToString(), out error);
            return true;
        }

        private bool ValidateSafeString(string value, out string error)
        {
            error = null;
            if (value == null) return true;
            if (value.IndexOf("<script", StringComparison.OrdinalIgnoreCase) >= 0 ||
                value.IndexOf("javascript:", StringComparison.OrdinalIgnoreCase) >= 0 ||
                value.IndexOf("onerror=", StringComparison.OrdinalIgnoreCase) >= 0 ||
                value.IndexOf("onclick=", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                error = "h5_unsafe_string";
                return false;
            }
            return true;
        }

        internal static Dictionary<string, string> ParseTextContent(string content)
        {
            var result = new Dictionary<string, string>();
            if (content == null) return result;

            content = content.Replace("\r\n", "\n").Replace("\r", "\n");
            string[] lines = content.Split('\n');
            string currentKey = null;
            var currentLines = new List<string>();

            for (int i = 0; i < lines.Length; i++)
            {
                string line = lines[i];
                string delimiterKey;
                if (TryExtractDelimiter(line, out delimiterKey))
                {
                    if (currentKey != null)
                        result[currentKey] = TrimContent(currentLines);
                    currentKey = delimiterKey;
                    currentLines.Clear();
                }
                else if (currentKey != null)
                {
                    currentLines.Add(line);
                }
            }

            if (currentKey != null)
                result[currentKey] = TrimContent(currentLines);

            return result;
        }

        private static bool TryExtractDelimiter(string line, out string key)
        {
            key = null;
            if (line == null) return false;
            string trimmed = line.Trim();
            if (!trimmed.StartsWith("@@@", StringComparison.Ordinal)) return false;
            int last = trimmed.LastIndexOf("@@@", StringComparison.Ordinal);
            if (last <= 3) return false;
            key = trimmed.Substring(3, last - 3);
            return key.Length > 0;
        }

        private static string TrimContent(List<string> lines)
        {
            int start = 0;
            int end = lines.Count - 1;
            while (start <= end && string.IsNullOrWhiteSpace(lines[start])) start++;
            while (end >= start && string.IsNullOrWhiteSpace(lines[end])) end--;
            if (end < start) return "";

            var sb = new StringBuilder();
            for (int i = start; i <= end; i++)
            {
                if (i > start) sb.Append('\n');
                sb.Append(lines[i]);
            }
            return sb.ToString();
        }

        private JObject BaseResponse(string cmd, string callId, bool success)
        {
            var resp = new JObject();
            resp["type"] = "panel_resp";
            resp["panel"] = "intelligence";
            resp["cmd"] = cmd;
            resp["callId"] = callId;
            resp["success"] = success;
            return resp;
        }

        private void RespondError(string webCallId, string cmd, string error)
        {
            var resp = BaseResponse(cmd, webCallId, false);
            resp["error"] = error;
            PostToWeb(resp.ToString(Newtonsoft.Json.Formatting.None));
        }

        private void PostToWeb(string json)
        {
            if (_disposed) return;
            Action<string> sink=ReferenceEquals(_respondingOwner,this) ? _respondingSink : FreezeResponseSink();
            if (_invokeOnUI != null)
                _invokeOnUI(delegate { if (!_disposed) sink?.Invoke(json); });
            else sink?.Invoke(json);
        }

        private static int GetRuntimeValue(RuntimeState state, string itemName)
        {
            int value;
            return state != null && state.Values.TryGetValue(itemName, out value) ? value : 0;
        }

        private static int ClampValue(int value, IntelligenceItem item)
        {
            if (value < 0) return 0;
            if (item != null && value > item.MaxValue) return item.MaxValue;
            return value;
        }

        private static int CountUnlockedPages(IntelligenceItem item, int value)
        {
            int count = 0;
            for (int i = 0; i < item.Pages.Count; i++)
                if (item.Pages[i].Value <= value) count++;
            return count;
        }

        private static JObject DictionaryToJObject(Dictionary<string, string> dict)
        {
            var obj = new JObject();
            foreach (KeyValuePair<string, string> pair in dict)
                obj[pair.Key] = pair.Value;
            return obj;
        }

        private static XmlNode SelectChild(XmlNode node, string name)
        {
            foreach (XmlNode child in node.ChildNodes)
                if (child.NodeType == XmlNodeType.Element && child.Name == name) return child;
            return null;
        }

        private static string ChildText(XmlNode node, string name)
        {
            XmlNode child = SelectChild(node, name);
            return child == null ? "" : (child.InnerText ?? "");
        }

        private static string AttributeText(XmlNode node, string name)
        {
            XmlAttribute attr = node.Attributes == null ? null : node.Attributes[name];
            return attr == null ? "" : (attr.Value ?? "");
        }

        private static int ParseInt(JToken token, int fallback)
        {
            if (token == null) return fallback;
            int value;
            if (int.TryParse(token.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out value))
                return value;
            return fallback;
        }

        private static int ParseInt(string raw, int fallback)
        {
            int value;
            if (int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out value))
                return value;
            return fallback;
        }

        private static string EnsureTrailingSeparator(string path)
        {
            if (path.EndsWith(Path.DirectorySeparatorChar.ToString(), StringComparison.Ordinal) ||
                path.EndsWith(Path.AltDirectorySeparatorChar.ToString(), StringComparison.Ordinal))
                return path;
            return path + Path.DirectorySeparatorChar;
        }
    }
}
