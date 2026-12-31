using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using CF7Launcher.Tooltips;

namespace CF7Launcher.Bus
{
    /// <summary>
    /// JSON 消息路由：按 task 字段分发到 Task 处理器。
    /// wrapResponse：注入 callId 到响应中。
    ///
    /// 注意：frame (前缀 'F') 和 hn_reset (前缀 'R') 消息走快车道，
    /// 由 XmlSocketServer.HandleMessage 前缀检测直接分发到 FrameTask，
    /// 不经过本路由器。本路由器仅处理 JSON 格式的 task 消息。
    /// </summary>
    public class MessageRouter
    {
        public delegate string TaskHandler(JObject message);
        public delegate string GenerationTaskHandler(JObject message, int connectionGeneration);
        public delegate void AsyncTaskHandler(JObject message, Action<string> respond);
        public delegate void GenerationAsyncTaskHandler(JObject message, int connectionGeneration, Action<string> respond);

        private static readonly JsonLoadSettings StrictJsonSettings =
            new JsonLoadSettings
            {
                DuplicatePropertyNameHandling =
                    DuplicatePropertyNameHandling.Error
            };

        private readonly Dictionary<string, TaskHandler> _syncHandlers;
        private readonly Dictionary<string, GenerationAsyncTaskHandler> _asyncHandlers;
        private readonly Dictionary<string, GenerationTaskHandler> _generationHandlers = new();

        public event Action<string> OnConsoleResult;

        // Optional production tooltip response boundary. Only its closed response-domain allowlist
        // is eligible; frame/GameInput fast paths and ordinary task routing remain synchronous.
        internal TooltipResponseEnricher TooltipResponses { get; set; }

        public MessageRouter()
        {
            _syncHandlers = new Dictionary<string, TaskHandler>();
            _asyncHandlers = new Dictionary<string, GenerationAsyncTaskHandler>();
        }

        public void RegisterSync(string taskType, TaskHandler handler)
        {
            _syncHandlers[taskType] = handler;
        }

        public void RegisterAsync(string taskType, AsyncTaskHandler handler)
        {
            RegisterAsyncForGeneration(taskType, (message, _, respond) => handler(message, respond));
        }

        public void RegisterAsyncForGeneration(string taskType, GenerationAsyncTaskHandler handler)
        {
            _asyncHandlers[taskType] = handler;
        }

        public void RegisterSyncForGeneration(string taskType, GenerationTaskHandler handler)
        {
            _generationHandlers[taskType] = handler;
        }

        /// <summary>
        /// 处理一条 JSON 消息，返回同步响应字符串。
        /// 异步任务通过 respond 回调返回。
        /// </summary>
        public string ProcessMessage(string json, Action<string> asyncRespond)
            => ProcessMessage(json, 0, asyncRespond);

        public string ProcessMessage(string json, int connectionGeneration, Action<string> asyncRespond)
        {
            JObject msg;
            try
            {
                msg = ParseObject(json);
            }
            catch
            {
                return JsonError("Expected JSON format", null);
            }

            string taskType = msg.Value<string>("task");
            if (string.IsNullOrEmpty(taskType))
                return JsonError("No task type provided", null);

            // console_result 特殊处理：通知 ConsoleTask 的 FIFO 队列
            if (taskType == "console_result")
            {
                Action<string> handler = OnConsoleResult;
                if (handler != null)
                    handler(json);
                return null; // 不回复
            }

            if (TooltipResponses != null && TooltipResponses.TryEnrich(msg, connectionGeneration, enriched =>
            {
                string result = DispatchMessage(enriched, connectionGeneration, asyncRespond);
                if (result != null) asyncRespond?.Invoke(result);
            })) return null;

            return DispatchMessage(msg, connectionGeneration, asyncRespond);
        }

        // Protocol identifiers and unknown fields are opaque strings, including
        // values that happen to look like a date with a time zone.
        private static JObject ParseObject(string json)
        {
            using var reader = new JsonTextReader(new StringReader(json)) { DateParseHandling = DateParseHandling.None };
            var obj = JObject.Load(reader, StrictJsonSettings);
            if (reader.Read()) throw new JsonReaderException("Unexpected trailing value");
            return obj;
        }

        private string DispatchMessage(JObject msg, int connectionGeneration, Action<string> asyncRespond)
        {
            string taskType = msg.Value<string>("task");
            JToken callIdToken = msg["callId"];

            if (_generationHandlers.TryGetValue(taskType, out var generationHandler))
                return WrapResponse(generationHandler(msg, connectionGeneration), callIdToken);

            // 同步任务
            TaskHandler syncHandler;
            if (_syncHandlers.TryGetValue(taskType, out syncHandler))
            {
                string result = syncHandler(msg);
                return WrapResponse(result, callIdToken);
            }

            // 异步任务
            if (_asyncHandlers.TryGetValue(taskType, out var asyncHandler))
            {
                asyncHandler(msg, connectionGeneration, delegate(string result)
                {
                    string wrapped = WrapResponse(result, callIdToken);
                    if (asyncRespond != null)
                        asyncRespond(wrapped);
                });
                return null; // 异步，不立即返回
            }

            return WrapResponse(JsonError("Unknown task type", null), callIdToken);
        }

        /// <summary>
        /// 复刻 socketServer.js wrapResponse：如果原始请求带 callId，注入到响应 JSON 中。
        /// </summary>
        private static string WrapResponse(string resultJson, JToken callId)
        {
            if (callId == null || resultJson == null)
                return resultJson;

            try
            {
                JObject obj = ParseObject(resultJson);
                obj["callId"] = callId;
                return obj.ToString(Formatting.None);
            }
            catch
            {
                return resultJson;
            }
        }

        public static string JsonError(string error, JToken callId)
        {
            JObject obj = new JObject();
            obj["success"] = false;
            obj["error"] = error;
            if (callId != null)
                obj["callId"] = callId;
            return obj.ToString(Formatting.None);
        }
    }
}
