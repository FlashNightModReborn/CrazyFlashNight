using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using CF7Launcher.Guardian;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Bus
{
    /// <summary>
    /// HTTP API 服务器，提供 Guardian Launcher 的 REST 接口。
    /// 使用 HttpListener (localhost 不需要 ACL)。
    ///
    /// 端点：
    ///   POST /testConnection  — 健康检查
    ///   GET  /getSocketPort   — 返回 XMLSocket 端口号
    ///   POST /logBatch        — 批量日志上报
    ///   POST /console         — 远程控制台命令（转发到 AS2）
    ///   GET  /status          — 连接状态 + task 清单（TaskRegistry 驱动）
    ///   POST /task            — 统一 task 提交（仅 TaskRegistry 标记的 httpCallable task）
    ///   POST /shutdown        — 优雅关闭 launcher（CLI 调用）
    ///   GET  /crossdomain.xml — Flash 跨域策略
    ///   POST /save-push       — 从 saves/{slot}.json 读取并推送给 AS2（调试/恢复辅助路径）
    ///   GET  /logs            — tail 读 launcher.log
    ///   POST /diagnostic      — 打包诊断 zip
    /// </summary>
    public class HttpApiServer : IDisposable
    {
        // /logBatch remains intentionally available to the legacy Flash
        // bootstrap in standard mode, so its unauthenticated body must stay
        // small even when the sender uses chunked transfer encoding.
        private const int LogBatchMaxBodyBytes = 64 * 1024;
        private const int MaximumCombatTelemetryWritesInFlight = 8;

        private HttpListener _listener;
        private Thread _thread;
        private volatile bool _running;
        private readonly int _socketPort;
        private readonly string _projectRoot;
        private readonly LegacyHttpAccessPolicy _accessPolicy;
        private int _combatTelemetryWritesInFlight;

        // Console 命令的 FIFO 队列
        private readonly Queue<ConsoleEntry> _pendingConsole;
        private readonly object _consoleLock = new object();
        private readonly XmlSocketServer _socketServer;
        private MessageRouter _router;
        private Action _shutdownAction;
        private Action<string> _bootstrapLogSink;
        private string _qualificationConsoleSlot;
        private long _qualificationConsoleDeadline;

        // Called only after the trusted candidate bootstrap has verified its
        // exact test slot; ordinary and formal startup never enable this path.
        internal void EnableQualificationConsole(string slot)
        {
            if (!CF7Launcher.AgentRuntime.TrustedRunner.TrustedRegressionSlots.IsQualification(slot))
                throw new ArgumentException("qualification_slot_required", nameof(slot));
            _qualificationConsoleDeadline = Stopwatch.GetTimestamp() + (long)(
                CF7Launcher.AgentRuntime.TrustedRunner.TrustedRegressionSlots.MaximumLifetime(slot).TotalSeconds * Stopwatch.Frequency);
            _qualificationConsoleSlot = slot;
        }
        private bool QualificationConsoleActive => _qualificationConsoleSlot != null
            && Stopwatch.GetTimestamp() < _qualificationConsoleDeadline;
        private Func<JObject, JObject> _arenaWorkerControl;
        private Action<JObject> _arenaWorkerResponseWritten;

        internal void SetArenaWorkerControl(Func<JObject, JObject> handler, Action<JObject> responseWritten = null)
        {
            _arenaWorkerControl = handler;
            _arenaWorkerResponseWritten = responseWritten;
        }

        internal bool StartWorkerPort()
        {
            for (int attempt = 0; attempt < 24; attempt++)
            {
                int port = System.Security.Cryptography.RandomNumberGenerator.GetInt32(20000, 60000);
                if (Start(port)) return true;
                try { _listener?.Close(); } catch { }
            }
            return false;
        }

        // 诊断包打包器依赖：在 launcher 完整初始化后注入
        private string _swfPathForDiagnostic;
        private CF7Launcher.Save.ISolFileLocator _solLocatorForDiagnostic;

        private class ConsoleEntry
        {
            public ManualResetEvent Done;
            public string Result;
            public Timer TimeoutTimer;
        }

        public int Port { get; private set; }

        public HttpApiServer(
            int socketPort,
            string projectRoot,
            XmlSocketServer socketServer,
            LegacyHttpAccessPolicy accessPolicy = null)
        {
            _socketPort = socketPort;
            _projectRoot = projectRoot;
            _socketServer = socketServer;
            _accessPolicy = accessPolicy ?? LegacyHttpAccessPolicy.DenyAll();
            _pendingConsole = new Queue<ConsoleEntry>();
        }

        /// <summary>
        /// 注入 MessageRouter（用于 /task 端点）。在 TaskRegistry.RegisterAll 之后调用。
        /// </summary>
        public void SetRouter(MessageRouter router)
        {
            _router = router;
        }

        /// <summary>
        /// 注入关闭回调（供 /shutdown 端点使用）。
        /// </summary>
        public void SetShutdownAction(Action action)
        {
            _shutdownAction = action;
        }

        /// <summary>
        /// 注入 [BootstrapAS] 日志转发 sink（bootstrap WebView 通道，列车 C-C1）。
        /// 可空：bus-only / 无面板模式保持 null 即为关。
        /// </summary>
        public void SetBootstrapLogSink(Action<string> sink)
        {
            _bootstrapLogSink = sink;
        }

        /// <summary>
        /// 注入诊断打包依赖（swfPath 用于 SOL 路径解析）。
        /// 在 AppConfig + SolFileLocator 都就绪后调用。两者缺失时 /diagnostic 仍可工作，
        /// 只是不会包含 SOL 文件。
        /// </summary>
        public void SetDiagnosticDeps(string swfPath, CF7Launcher.Save.ISolFileLocator solLocator)
        {
            _swfPathForDiagnostic = swfPath;
            _solLocatorForDiagnostic = solLocator;
        }

        public bool Start(int port)
        {
            try
            {
                _listener = new HttpListener();
                _listener.Prefixes.Add("http://localhost:" + port + "/");
                _listener.Start();
                Port = port;
                _running = true;

                _thread = new Thread(ListenLoop);
                _thread.IsBackground = true;
                _thread.Start();

                LogManager.Log("[HTTP] Listening on port " + port);
                return true;
            }
            catch (Exception ex)
            {
                LogManager.Log("[HTTP] Failed to start on port " + port + ": " + ex.Message);
                return false;
            }
        }

        private void ListenLoop()
        {
            while (_running)
            {
                try
                {
                    HttpListenerContext ctx = _listener.GetContext();
                    ThreadPool.QueueUserWorkItem(delegate { HandleRequest(ctx); });
                }
                catch (HttpListenerException)
                {
                    break;
                }
                catch (Exception ex)
                {
                    LogManager.Log("[HTTP] Listen error: " + ex.Message);
                }
            }
        }

        private void HandleRequest(HttpListenerContext ctx)
        {
            string path = ctx.Request.Url.AbsolutePath;
            string method = ctx.Request.HttpMethod;

            try
            {
                ctx.Response.Headers.Add("Cache-Control", "no-store");

                // Flash's compatibility probes do not use browser CORS. Reject
                // every browser-origin request before routing so a random web
                // page cannot drive ambient localhost authority.
                if (_accessPolicy.IsBrowserOriginRequest(ctx.Request))
                {
                    ctx.Response.StatusCode = (int)HttpStatusCode.Forbidden;
                    ctx.Response.ContentType = "application/json";
                    WriteResponse(
                        ctx,
                        "{\"ok\":false,\"error\":\"browser_origin_forbidden\"}");
                    return;
                }

                if (method == "OPTIONS")
                {
                    ctx.Response.StatusCode = (int)HttpStatusCode.Forbidden;
                    ctx.Response.ContentType = "application/json";
                    WriteResponse(
                        ctx,
                        "{\"ok\":false,\"error\":\"cors_not_supported\"}");
                    return;
                }

                if (LegacyHttpAccessPolicy.IsPrivilegedPath(path)
                    && !_accessPolicy.IsAuthorized(ctx.Request)
                    && !(path == "/console" && method == "POST" && QualificationConsoleActive))
                {
                    ctx.Response.StatusCode = (int)HttpStatusCode.Unauthorized;
                    ctx.Response.ContentType = "application/json";
                    WriteResponse(
                        ctx,
                        "{\"ok\":false,\"error\":\"legacy_http_credential_required\"}");
                    return;
                }

                if (_arenaWorkerControl != null && LegacyHttpAccessPolicy.IsPrivilegedPath(path))
                {
                    if (path != "/arena-worker" || method != "POST")
                    {
                        ctx.Response.StatusCode = 403;
                        WriteResponse(ctx, "{\"ok\":false,\"error\":\"worker_route_forbidden\"}");
                        return;
                    }
                    // The Worker has no console, generic task, save-push or diagnostic write surface.
                    if (ctx.Request.ContentLength64 < 0 || ctx.Request.ContentLength64 > 65536)
                    {
                        ctx.Response.StatusCode = 413;
                        WriteResponse(ctx, "{\"ok\":false,\"error\":\"worker_body_size\"}");
                        return;
                    }
                    using var reader = new StreamReader(ctx.Request.InputStream, Encoding.UTF8);
                    JObject request = JObject.Parse(reader.ReadToEnd());
                    ctx.Response.ContentType = "application/json";
                    JObject response = _arenaWorkerControl(request);
                    if (request.Value<string>("action") == "shutdown"
                        && response.Value<bool?>("success") == true && response.Value<bool?>("shutdownRequested") == true)
                        ctx.Response.KeepAlive = false;
                    WriteArenaWorkerResponse(response, body => WriteResponse(ctx, body), _arenaWorkerResponseWritten);
                    return;
                }
                if (path.StartsWith("/issue205/", StringComparison.Ordinal)) { HandleIssue205(ctx, path, method); return; }
                if (path.StartsWith("/combat-telemetry/", StringComparison.Ordinal)) { HandleCombatTelemetry(ctx, path, method); return; }
                if (path == "/testConnection" && method == "POST")
                    HandleTestConnection(ctx);
                else if (path == "/getSocketPort" && method == "GET")
                    HandleGetSocketPort(ctx);
                else if (path == "/logBatch" && method == "POST")
                    HandleLogBatch(ctx);
                else if (path == "/console" && method == "POST")
                    HandleConsole(ctx);
                else if (path == "/status" && method == "GET")
                    HandleStatus(ctx);
                else if (path == "/task" && method == "POST")
                    HandleTask(ctx);
                else if (path == "/shutdown" && method == "POST")
                    HandleShutdown(ctx);
                else if (path == "/crossdomain.xml" && method == "GET")
                    HandleCrossDomain(ctx);
                else if (path == "/save-push" && method == "POST")
                    HandleSavePush(ctx);
                else if (path == "/logs" && method == "GET")
                    HandleLogs(ctx);
                else if (path == "/diagnostic" && method == "POST")
                    HandleDiagnostic(ctx);
                else
                {
                    ctx.Response.StatusCode = 404;
                    WriteResponse(ctx, "Not Found");
                }
            }
            catch (Exception ex)
            {
                LogManager.Log("[HTTP] Request error: " + ex.Message);
                try
                {
                    ctx.Response.StatusCode = 500;
                    WriteResponse(ctx, "Internal Server Error");
                }
                catch { }
            }
        }

        private void HandleIssue205(HttpListenerContext ctx, string path, string method)
        {
            var probe = Issue205Probe.Current;
            if (path == "/issue205/config" && method == "GET") {
                ctx.Response.ContentType = "application/json";
                WriteResponse(ctx, probe?.Enabled == true ? "{\"enabled\":true}" : "{\"enabled\":false}"); return;
            }
            if (probe == null) { ctx.Response.StatusCode = 404; WriteResponse(ctx, "Not Found"); return; }
            ctx.Response.ContentType = "application/json";
            if (path == "/issue205/snapshot" && method == "GET") {
                WriteResponse(ctx, probe.Snapshot(ctx.Request.QueryString["evidence"] == "1").ToString(Newtonsoft.Json.Formatting.None)); return;
            }
            if (path == "/issue205/source" && method == "POST" && probe.Enabled) {
                if (!TryReadBoundedBody(ctx, 8192, out string body)) return;
                var fields = new Dictionary<string, string>(StringComparer.Ordinal);
                foreach (string name in Issue205Probe.SourceFields) fields[name] = ParseFormValue(body, name);
                bool accepted = probe.ReceiveSource(fields);
                ctx.Response.StatusCode = accepted ? 200 : 400;
                WriteResponse(ctx, accepted ? "{\"accepted\":true}" : "{\"accepted\":false}"); return;
            }
            ctx.Response.StatusCode = 404; WriteResponse(ctx, "Not Found");
        }

        private void HandleCombatTelemetry(HttpListenerContext ctx, string path, string method)
        {
            var store = CombatTelemetryStore.Current;
            ctx.Response.ContentType = "application/json";
            if (path == "/combat-telemetry/config" && method == "GET")
            {
                WriteResponse(ctx, store?.IsSlotActive() == true
                    ? $"{{\"enabled\":true,\"token\":\"{store.IngestToken}\"}}"
                    : "{\"enabled\":false}");
                return;
            }
            if (path != "/combat-telemetry/event" || method != "POST" || store?.Enabled != true)
            {
                ctx.Response.StatusCode = 404;
                WriteResponse(ctx, "{\"error\":\"not_found\"}");
                return;
            }

            if (Interlocked.Increment(ref _combatTelemetryWritesInFlight) > MaximumCombatTelemetryWritesInFlight)
            {
                Interlocked.Decrement(ref _combatTelemetryWritesInFlight);
                WriteCombatTelemetryResult(ctx, 429);
                return;
            }
            try
            {
                if (ctx.Request.ContentLength64 == 0 || !store.IsSlotActive())
                {
                    WriteCombatTelemetryResult(ctx, 403);
                    return;
                }

                var fields = ReadCombatTelemetryForm(ctx);
                if (fields == null)
                {
                    WriteCombatTelemetryResult(ctx, 400);
                    return;
                }
                if (!fields.Remove("token", out string token) || !store.HasValidIngestToken(token))
                {
                    WriteCombatTelemetryResult(ctx, 403);
                    return;
                }

                bool accepted = store.ReceiveEvent(fields);
                int status = accepted ? 200 : 400;
                if (!accepted && !store.IsSlotActive()) status = 403;
                WriteCombatTelemetryResult(ctx, status);
            }
            finally
            {
                Interlocked.Decrement(ref _combatTelemetryWritesInFlight);
            }
        }

        private static void WriteCombatTelemetryResult(HttpListenerContext ctx, int status)
        {
            ctx.Response.StatusCode = status;
            WriteResponse(ctx, status == 200 ? "{\"accepted\":true}" : "{\"accepted\":false}");
        }

        private static Dictionary<string, string> ReadCombatTelemetryForm(HttpListenerContext ctx)
        {
            string mediaType = ctx.Request.ContentType?.Split(';', 2)[0].Trim();
            if (!string.Equals(mediaType, "application/x-www-form-urlencoded", StringComparison.OrdinalIgnoreCase)
                || !TryReadBoundedBody(ctx, CombatTelemetryStore.MaximumBodyBytes, out string body))
                return null;

            var fields = new Dictionary<string, string>(StringComparer.Ordinal);
            if (body.Length == 0) return fields;
            foreach (string pair in body.Split('&'))
            {
                int separator = pair.IndexOf('=');
                if (separator <= 0 || !fields.TryAdd(WebUtility.UrlDecode(pair.Substring(0, separator)),
                    WebUtility.UrlDecode(pair.Substring(separator + 1))))
                    return null;
            }
            return fields;
        }

        private void HandleTestConnection(HttpListenerContext ctx)
        {
            // 判别器日志：SWF 走到 HTTP 探测 == 已具备网络访问(trust 生效)。
            // 若日志里有本条但 socket 仍超时, 矛头指向 IPv4/IPv6 loopback 不对称(#2)；
            // 若连本条都没有, 则是 SWF 未受信(#1, 多为中文路径 trust 编码)。
            // 附带地址族: HTTP 走 IPv6 而 socket 失败 == #2 现场签名。
            LogManager.Log("[HTTP] /testConnection from " + DescribeRemote(ctx));
            ctx.Response.ContentType = "application/x-www-form-urlencoded";
            WriteResponse(ctx, "status=success");
        }

        private static string DescribeRemote(HttpListenerContext ctx)
        {
            try
            {
                System.Net.IPEndPoint ep = ctx.Request.RemoteEndPoint;
                if (ep == null) return "(unknown)";
                string fam = (ep.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6) ? "IPv6" : "IPv4";
                return ep.ToString() + " [" + fam + "]";
            }
            catch { return "(unknown)"; }
        }

        private void HandleGetSocketPort(HttpListenerContext ctx)
        {
            LogManager.Log("[HTTP] /getSocketPort from " + DescribeRemote(ctx) + " -> port " + _socketPort);
            if (_socketPort <= 0)
            {
                ctx.Response.StatusCode = 503;
                ctx.Response.ContentType = "application/x-www-form-urlencoded";
                WriteResponse(ctx, "error=socket_server_unavailable");
                return;
            }
            ctx.Response.ContentType = "application/x-www-form-urlencoded";
            WriteResponse(ctx, "socketPort=" + _socketPort);
        }

        private void HandleLogBatch(HttpListenerContext ctx)
        {
            string body;
            if (!TryReadBoundedBody(
                    ctx,
                    LogBatchMaxBodyBytes,
                    out body))
            {
                ctx.Response.StatusCode = 413;
                ctx.Response.ContentType = "application/json";
                WriteResponse(
                    ctx,
                    "{\"ok\":false,\"error\":\"request_body_too_large\"}");
                return;
            }
            // LogManager 走 BeginInvoke 异步写 TextBox，不阻塞 HTTP 线程
            // Keep one physical record per request. Otherwise an ambient
            // localhost sender can forge launcher-looking continuation lines.
            string decoded = NormalizeLogBatchForLog(body);
            CF7Launcher.Diagnostic.FocusTrace.CaptureAs2LogBatch(decoded);
            LogManager.Log("[LogBatch] " + decoded);
            MaybeForwardBootstrapLog(body, decoded);
            WriteResponse(ctx, "OK");
        }

        /// <summary>
        /// C1：logBatch 中含 [BootstrapAS] 时整批透传给 bootstrap 面板。
        /// 这里不拆 '|' 行 —— 保住上方"每请求一条物理记录"边界，拆行归前端。
        /// </summary>
        private void MaybeForwardBootstrapLog(string body, string decoded)
        {
            Action<string> sink = _bootstrapLogSink;
            if (sink == null
                || decoded == null
                || decoded.IndexOf("[BootstrapAS]", StringComparison.Ordinal) < 0)
            {
                return;
            }
            try
            {
                int frame;
                Newtonsoft.Json.Linq.JObject payload =
                    new Newtonsoft.Json.Linq.JObject();
                payload["type"] = "bootstrap";
                payload["cmd"] = "boot";
                payload["frame"] =
                    int.TryParse(ParseFormValue(body, "frame"), out frame)
                        ? new Newtonsoft.Json.Linq.JValue(frame)
                        : Newtonsoft.Json.Linq.JValue.CreateNull();
                payload["messages"] = ParseFormValue(body, "messages");
                sink(payload.ToString(Newtonsoft.Json.Formatting.None));
            }
            catch (Exception ex)
            {
                LogManager.Log("[HTTP] bootstrap log forward failed: " + ex.Message);
            }
        }

        internal static string NormalizeLogBatchForLog(
            string body)
        {
            return Uri.UnescapeDataString(body ?? "")
                .Replace("\r", "\\r")
                .Replace("\n", "\\n");
        }

        private void HandleConsole(HttpListenerContext ctx)
        {
            bool authenticated = _accessPolicy.IsAuthorized(ctx.Request);
            string body;
            if (!authenticated) {
                if (!QualificationConsoleActive || !TryReadBoundedBody(ctx, 4096, out body)) {
                    ctx.Response.StatusCode = 413;
                    WriteResponse(ctx, "{\"ok\":false,\"error\":\"qualification_console_body_invalid\"}");
                    return;
                }
            } else body = ReadBody(ctx);
            string command = "";

            // 兼容 JSON 和 form-encoded 两种格式
            // JSON: {"command": "..."}
            // Form: command=...  或  command=...&other=...
            // Query string: /console?command=...
            string queryCommand = ctx.Request.QueryString["command"];
            if (queryCommand != null)
            {
                command = queryCommand;
            }
            else
            {
                string trimmed = body.Trim();
                if (trimmed.StartsWith("{"))
                {
                    // JSON 格式
                    try
                    {
                        Newtonsoft.Json.Linq.JObject obj = Newtonsoft.Json.Linq.JObject.Parse(trimmed);
                        command = obj.Value<string>("command") ?? "";
                    }
                    catch
                    {
                        command = trimmed;
                    }
                }
                else
                {
                    // form-encoded 格式: command=xxx&...
                    command = ParseFormValue(trimmed, "command") ?? trimmed;
                }
            }

            if (!authenticated) {
                if (!QualificationConsolePolicy.TryApprove(_qualificationConsoleSlot, command, out string approved)) {
                    ctx.Response.StatusCode = 403;
                    WriteResponse(ctx, "{\"ok\":false,\"error\":\"qualification_console_command_forbidden\"}");
                    return;
                }
                command = approved;
            }
            // 编码非 ASCII 为 %uXXXX；qualification 已转换为 UTF-8 percent ASCII。
            string safeCommand = EscapeForAS2(command);
            string msg = "{\"task\":\"console\",\"command\":\"" + EscapeJsonString(safeCommand) + "\""
                + (authenticated ? "" : ",\"qualificationSlot\":\"" + EscapeJsonString(_qualificationConsoleSlot) + "\"") + "}";

            // 先入队再发送——防止 AS2 极速回复时 ResolveConsoleResult 找不到 entry
            ConsoleEntry entry = new ConsoleEntry();
            entry.Done = new ManualResetEvent(false);
            entry.Result = null;

            entry.TimeoutTimer = new Timer(delegate
            {
                entry.Result = "{\"success\":false,\"error\":\"Console command timed out\"}";
                entry.Done.Set();
            }, null, 5000, Timeout.Infinite);

            lock (_consoleLock)
            {
                _pendingConsole.Enqueue(entry);
            }

            // 入队完成后再推送到 AS2
            _socketServer.PushToClient(msg);

            // 等待 AS2 返回或超时
            entry.Done.WaitOne(6000);
            entry.TimeoutTimer.Dispose();

            ctx.Response.ContentType = "application/json";
            WriteResponse(ctx, entry.Result ?? "{\"success\":false,\"error\":\"No response\"}");
        }

        /// <summary>
        /// 由 MessageRouter 的 OnConsoleResult 事件调用。
        /// 出队最老的 pending console 请求，透传完整 JSON。
        /// </summary>
        public void ResolveConsoleResult(string fullJson)
        {
            lock (_consoleLock)
            {
                if (_pendingConsole.Count > 0)
                {
                    ConsoleEntry entry = _pendingConsole.Dequeue();
                    entry.Result = fullJson;
                    entry.Done.Set();
                }
            }
        }

        private void HandleShutdown(HttpListenerContext ctx)
        {
            ctx.Response.ContentType = "application/json";
            // The persistence fence may veto the later UI-thread exit. This endpoint only
            // acknowledges queuing the request; it must never claim the process has exited.
            ctx.Response.StatusCode =
                (int)HttpStatusCode.Accepted;
            WriteResponse(
                ctx,
                "{\"ok\":true,\"status\":\"shutdown_requested\","
                    + "\"message\":\"shutdown requested\"}");
            LogManager.Log("[HTTP] Shutdown requested via /shutdown");
            if (_shutdownAction != null)
            {
                // 延迟让 HTTP 响应发出去，再执行关闭
                ThreadPool.QueueUserWorkItem(delegate
                {
                    Thread.Sleep(200);
                    _shutdownAction();
                });
            }
        }

        private void HandleSavePush(HttpListenerContext ctx)
        {
            ctx.Response.ContentType = "application/json";
            try
            {
                string body;
                using (var reader = new System.IO.StreamReader(ctx.Request.InputStream, ctx.Request.ContentEncoding))
                    body = reader.ReadToEnd();

                var req = Newtonsoft.Json.Linq.JObject.Parse(body);
                string slot = req.Value<string>("slot");
                if (string.IsNullOrEmpty(slot))
                {
                    ctx.Response.StatusCode = 400;
                    WriteResponse(ctx, "{\"ok\":false,\"error\":\"missing slot\"}");
                    return;
                }

                // 对齐 ArchiveTask.SanitizeSlotName：非法字符替换为 _ 而非删除
                string safeName = System.Text.RegularExpressions.Regex.Replace(slot, @"[^a-zA-Z0-9_\-]", "_");
                string filePath = Path.Combine(CF7Launcher.Config.DevSwfBackend.StateRoot(_projectRoot), "saves", safeName + ".json");
                if (!File.Exists(filePath))
                {
                    ctx.Response.StatusCode = 404;
                    WriteResponse(ctx, "{\"ok\":false,\"error\":\"file not found\"}");
                    return;
                }

                string data = File.ReadAllText(filePath, new System.Text.UTF8Encoding(false));
                var msg = new Newtonsoft.Json.Linq.JObject();
                msg["task"] = "save_push";
                msg["slot"] = safeName;
                msg["data"] = data;
                bool sent = _socketServer.TrySend(msg.ToString(Newtonsoft.Json.Formatting.None) + "\0");

                WriteResponse(ctx, "{\"ok\":" + (sent ? "true" : "false") + "}");
                LogManager.Log("[HTTP] /save-push slot=" + safeName + " sent=" + sent);
            }
            catch (Exception ex)
            {
                ctx.Response.StatusCode = 500;
                WriteResponse(ctx, "{\"ok\":false,\"error\":\"" + ex.Message.Replace("\"", "'") + "\"}");
            }
        }

        private void HandleStatus(HttpListenerContext ctx)
        {
            ctx.Response.ContentType = "application/json";
            string json = TaskRegistry.ToStatusJson(
                _socketServer.HasClient, Port, _socketPort);
            WriteResponse(ctx, json);
        }

        /// <summary>
        /// POST /task — 统一 task 提交端点（仅 TaskRegistry 标记的 httpCallable task）。
        /// Body: {"task":"gomoku_eval","payload":{...},"timeout":10000}
        /// toast: fire-and-forget，立即返回 {"ok":true}
        /// gomoku_eval: 异步等待，阻塞直到回调或超时
        ///
        /// 不复用 /console 的 FIFO 队列；每个请求独立持有 ManualResetEvent，
        /// 通过 MessageRouter 的 asyncRespond 回调接收响应。
        /// </summary>
        private void HandleTask(HttpListenerContext ctx)
        {
            ctx.Response.ContentType = "application/json";

            if (_router == null)
            {
                ctx.Response.StatusCode = 503;
                WriteResponse(ctx, "{\"ok\":false,\"error\":\"router not initialized\"}");
                return;
            }

            string body = ReadBody(ctx);
            if (string.IsNullOrEmpty(body))
            {
                ctx.Response.StatusCode = 400;
                WriteResponse(ctx, "{\"ok\":false,\"error\":\"empty body\"}");
                return;
            }

            // 提取 task 名称做 httpCallable 检查
            string taskName = null;
            try
            {
                var jobj = Newtonsoft.Json.Linq.JObject.Parse(body);
                taskName = jobj.Value<string>("task");
            }
            catch
            {
                ctx.Response.StatusCode = 400;
                WriteResponse(ctx, "{\"ok\":false,\"error\":\"invalid JSON\"}");
                return;
            }

            if (string.IsNullOrEmpty(taskName))
            {
                ctx.Response.StatusCode = 400;
                WriteResponse(ctx, "{\"ok\":false,\"error\":\"missing task field\"}");
                return;
            }

            // httpCallable 检查：TaskRegistry 是唯一真相源
            if (!TaskRegistry.IsHttpCallable(taskName))
            {
                ctx.Response.StatusCode = 400;
                WriteResponse(ctx,
                    "{\"ok\":false,\"error\":\"task '" + taskName + "' is not httpCallable\"}");
                return;
            }

            // 每个请求独立的异步等待机制
            // expired 标志防止 late callback 在 ManualResetEvent 释放后调 Set()
            ManualResetEvent done = new ManualResetEvent(false);
            string asyncResult = null;
            bool expired = false;

            string syncResult = _router.ProcessMessage(body, delegate(string asyncResp)
            {
                if (expired) return; // late callback：超时后到达，静默丢弃
                asyncResult = asyncResp;
                try { done.Set(); } catch { } // 防御性：event 可能已被 Close
            });

            // sync task（如 toast）：ProcessMessage 直接返回
            if (syncResult != null)
            {
                expired = true;
                done.Close();
                WriteResponse(ctx, syncResult);
                return;
            }

            // fire-and-forget task（返回 null，立即响应）
            if (taskName == "toast" || taskName == "audio")
            {
                expired = true;
                done.Close();
                WriteResponse(ctx, "{\"ok\":true}");
                return;
            }

            // async task（如 gomoku_eval）：等待回调或超时
            // TODO: 读取请求体中的 timeout 字段，当前固定 15s
            bool completed = done.WaitOne(15000);
            expired = true; // 标记过期，阻止 late callback
            done.Close();

            if (completed && asyncResult != null)
            {
                WriteResponse(ctx, asyncResult);
            }
            else
            {
                ctx.Response.StatusCode = 504;
                WriteResponse(ctx, "{\"ok\":false,\"error\":\"timeout\"}");
            }
        }

        // ==================== /logs (Phase 2a) ====================

        /// <summary>
        /// GET /logs?lines=200  — tail 读 launcher.log 尾部 N 行。
        /// 响应: { success:true, lines:[...], total:int }
        /// total = 文件实际总行数；lines.length = min(N, total)。
        /// </summary>
        private void HandleLogs(HttpListenerContext ctx)
        {
            string logPath = LogManager.LogFilePath;
            if (string.IsNullOrEmpty(logPath) || !File.Exists(logPath))
            {
                WriteResponse(ctx, "{\"success\":false,\"error\":\"log file not available\"}");
                return;
            }

            int requestedLines = 200;
            string linesParam = ctx.Request.QueryString["lines"];
            if (!string.IsNullOrEmpty(linesParam))
            {
                int parsed;
                if (int.TryParse(linesParam, out parsed) && parsed >= 1 && parsed <= 2000)
                    requestedLines = parsed;
            }

            try
            {
                // 只读打开（launcher 可能正在写入）
                string[] allLines;
                using (FileStream fs = new FileStream(logPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                using (StreamReader sr = new StreamReader(fs, Encoding.UTF8))
                {
                    allLines = sr.ReadToEnd().Split(new char[] { '\n' });
                }

                // 丢弃最后一段不完整行（正在写入时可能是半行）
                List<string> clean = new List<string>();
                for (int i = 0; i < allLines.Length; i++)
                {
                    string line = allLines[i].TrimEnd('\r');
                    if (line.Length > 0)
                        clean.Add(line);
                }

                int total = clean.Count;
                int skip = total > requestedLines ? total - requestedLines : 0;

                StringBuilder sb = new StringBuilder();
                sb.Append("{\"success\":true,\"total\":");
                sb.Append(total);
                sb.Append(",\"lines\":[");
                bool first = true;
                for (int i = skip; i < clean.Count; i++)
                {
                    if (!first) sb.Append(",");
                    first = false;
                    sb.Append("\"");
                    sb.Append(EscapeJsonString(clean[i]));
                    sb.Append("\"");
                }
                sb.Append("]}");
                WriteResponse(ctx, sb.ToString());
            }
            catch (Exception ex)
            {
                WriteResponse(ctx, "{\"success\":false,\"error\":\"" + EscapeJsonString(ex.Message) + "\"}");
            }
        }

        // ==================== /diagnostic ====================

        /// <summary>
        /// POST /diagnostic
        /// Body: {"slot":"crazyflasher7_saves"}  (slot 可选；不传则只打 logs/config/meta)
        /// 响应: { ok, zipPath, zipName, zipSize, warnings:[] }
        ///
        /// 打包 zip 到 &lt;projectRoot&gt;/logs/diagnostic-{slot}-{ts}.zip。
        /// SOL 二进制原件复制（迁移期需要原始字节做对比）。
        /// </summary>
        private void HandleDiagnostic(HttpListenerContext ctx)
        {
            ctx.Response.ContentType = "application/json";
            string slot = null;
            try
            {
                string body = ReadBody(ctx);
                if (!string.IsNullOrEmpty(body))
                {
                    string trimmed = body.Trim();
                    if (trimmed.StartsWith("{"))
                    {
                        Newtonsoft.Json.Linq.JObject obj = Newtonsoft.Json.Linq.JObject.Parse(trimmed);
                        slot = obj.Value<string>("slot");
                    }
                }
            }
            catch (Exception ex)
            {
                ctx.Response.StatusCode = 400;
                WriteResponse(ctx, "{\"ok\":false,\"error\":\"invalid body: " + EscapeJsonString(ex.Message) + "\"}");
                return;
            }

            CF7Launcher.Diagnostic.DiagnosticResult result =
                CF7Launcher.Diagnostic.DiagnosticPackager.Pack(
                    _projectRoot, slot, _swfPathForDiagnostic, _solLocatorForDiagnostic);

            StringBuilder sb = new StringBuilder();
            sb.Append("{\"ok\":").Append(result.Ok ? "true" : "false");
            if (result.Ok)
            {
                sb.Append(",\"zipPath\":\"").Append(EscapeJsonString(result.ZipPath)).Append("\"");
                sb.Append(",\"zipName\":\"").Append(EscapeJsonString(result.ZipName)).Append("\"");
                sb.Append(",\"zipSize\":").Append(result.ZipSize);
            }
            else
            {
                sb.Append(",\"error\":\"").Append(EscapeJsonString(result.Error ?? "unknown")).Append("\"");
            }
            sb.Append(",\"warnings\":[");
            if (result.Warnings != null)
            {
                for (int i = 0; i < result.Warnings.Count; i++)
                {
                    if (i > 0) sb.Append(",");
                    sb.Append("\"").Append(EscapeJsonString(result.Warnings[i])).Append("\"");
                }
            }
            sb.Append("]}");
            WriteResponse(ctx, sb.ToString());
        }

        private void HandleCrossDomain(HttpListenerContext ctx)
        {
            ctx.Response.ContentType = "text/xml";
            WriteResponse(ctx,
                "<cross-domain-policy><allow-access-from domain=\"*\" /></cross-domain-policy>");
        }

        /// <summary>
        /// 非 ASCII → %uXXXX (AS2 unescape 兼容)
        /// </summary>
        public static string EscapeForAS2(string str)
        {
            if (str == null) return "";
            StringBuilder sb = new StringBuilder();
            foreach (char c in str)
            {
                if (c > 0x7F)
                    sb.Append("%u" + ((int)c).ToString("X4"));
                else
                    sb.Append(c);
            }
            return sb.ToString();
        }

        /// <summary>
        /// 从 form-encoded body 中提取指定 key 的值（兼容旧 curl -d "command=xxx" 调用）。
        /// </summary>
        private static string ParseFormValue(string body, string key)
        {
            if (string.IsNullOrEmpty(body)) return null;
            string prefix = key + "=";
            string[] pairs = body.Split('&');
            foreach (string pair in pairs)
            {
                if (pair.StartsWith(prefix))
                {
                    // application/x-www-form-urlencoded: + 代表空格，%XX 代表其他字符
                    string raw = pair.Substring(prefix.Length).Replace('+', ' ');
                    return Uri.UnescapeDataString(raw);
                }
            }
            return null;
        }

        private static string EscapeJsonString(string s)
        {
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        private static string ReadBody(HttpListenerContext ctx)
        {
            using (StreamReader reader = new StreamReader(ctx.Request.InputStream, Encoding.UTF8))
            {
                return reader.ReadToEnd();
            }
        }

        private static bool TryReadBoundedBody(
            HttpListenerContext ctx,
            int maxBytes,
            out string body)
        {
            body = null;
            if (ctx == null
                || maxBytes < 0
                || ctx.Request.ContentLength64 > maxBytes)
            {
                return false;
            }

            using (Stream input = ctx.Request.InputStream)
            using (var buffer = new MemoryStream())
            {
                byte[] chunk = new byte[4096];
                while (true)
                {
                    int remainingWithSentinel =
                        maxBytes + 1 - checked((int)buffer.Length);
                    if (remainingWithSentinel <= 0)
                        return false;
                    int count = input.Read(
                        chunk,
                        0,
                        Math.Min(chunk.Length, remainingWithSentinel));
                    if (count == 0)
                        break;
                    buffer.Write(chunk, 0, count);
                    if (buffer.Length > maxBytes)
                        return false;
                }
                body = Encoding.UTF8.GetString(buffer.ToArray());
                return true;
            }
        }

        internal static void WriteArenaWorkerResponse(JObject response, Action<string> writeResponse,
            Action<JObject> responseWritten)
        {
            // writeResponse includes both OutputStream.Write and Response.Close. Exceptions
            // leave delivery unknown and must not commit the admitted Worker shutdown.
            writeResponse(response.ToString(Newtonsoft.Json.Formatting.None));
            responseWritten?.Invoke(response);
        }

        private static void WriteResponse(HttpListenerContext ctx, string body)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(body);
            ctx.Response.ContentLength64 = bytes.Length;
            ctx.Response.OutputStream.Write(bytes, 0, bytes.Length);
            ctx.Response.Close();
        }

        public void Dispose()
        {
            _running = false;
            if (_listener != null)
            {
                try { _listener.Stop(); } catch { }
                try { _listener.Close(); } catch { }
                _listener = null;
            }
            if (_accessPolicy != null) _accessPolicy.Dispose();
            LogManager.Log("[HTTP] Stopped");
        }
    }
}
