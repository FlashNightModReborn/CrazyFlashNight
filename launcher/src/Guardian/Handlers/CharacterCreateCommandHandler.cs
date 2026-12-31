using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian.Handlers
{
    internal static class CharacterCreateCommandHandler
    {
        internal static async void HandleOpen(
            JObject message,
            BootstrapPanel bootForm,
            GameLaunchFlow launchFlow)
        {
            string mode = ReadExactString(message, "mode");
            string requestedSlot = ReadExactString(message, "slotKey");
            string openRequestId = ReadExactString(message, "openRequestId");
            if (launchFlow == null)
            {
                PostState(bootForm, "rejected", openRequestId, null, requestedSlot,
                    "flash_start_failed", true);
                return;
            }

            try {
                var result=await launchFlow.OpenCharacterCreateWithRecoveryAsync(mode,requestedSlot,openRequestId,ReadExactString(message,"saveToken"));
                if (!result.ok)PostState(bootForm, "rejected", openRequestId, null, requestedSlot, result.error, true);
            } catch { PostState(bootForm,"rejected",openRequestId,null,requestedSlot,"settings_metadata_unavailable",true); }
        }

        internal static void HandleSubmit(
            JObject message,
            BootstrapPanel bootForm,
            GameLaunchFlow launchFlow)
        {
            string openRequestId = ReadExactString(message, "openRequestId");
            string attemptId = ReadExactString(message, "attemptId");
            string slotKey = ReadExactString(message, "slotKey");
            string displayName = ReadExactString(message, "displayName");
            bool? displayNameCustomized = ReadExactBoolean(
                message,
                "displayNameCustomized");
            JObject draft = message != null ? message["draft"] as JObject : null;
            if (launchFlow == null)
            {
                PostState(bootForm, "rejected", openRequestId, attemptId, slotKey,
                    "flash_start_failed", true);
                return;
            }
            if (string.IsNullOrEmpty(attemptId))
            {
                PostState(bootForm, "rejected", openRequestId, null, slotKey,
                    "attempt_missing", false);
                return;
            }
            if (!displayNameCustomized.HasValue)
            {
                PostState(bootForm, "rejected", openRequestId, attemptId, slotKey,
                    "display_name_customization_missing", false);
                return;
            }

            string error;
            if (!launchFlow.SubmitCharacterCreate(
                    openRequestId,
                    attemptId,
                    slotKey,
                    displayNameCustomized.Value,
                    displayName,
                    draft,
                    out error) && error != "submit_already_pending")
            {
                // A duplicate submit cannot reject the call already being settled.
                PostState(bootForm, "rejected", openRequestId, attemptId, slotKey,
                    error, error != "stale_attempt");
            }
        }

        private static string ReadExactString(JObject message, string key)
        {
            JToken token = message != null ? message[key] : null;
            return token != null && token.Type == JTokenType.String
                ? token.Value<string>()
                : null;
        }

        private static bool? ReadExactBoolean(JObject message, string key)
        {
            JToken token = message != null ? message[key] : null;
            return token != null && token.Type == JTokenType.Boolean
                ? token.Value<bool?>()
                : null;
        }

        private static void PostState(
            BootstrapPanel bootForm,
            string phase,
            string openRequestId,
            string attemptId,
            string slotKey,
            string error,
            bool retryable)
        {
            JObject response = new JObject
            {
                ["type"] = "bootstrap",
                ["cmd"] = "character_create_state",
                ["phase"] = phase,
                ["retryable"] = retryable
            };
            if (openRequestId != null) response["openRequestId"] = openRequestId;
            if (attemptId != null) response["attemptId"] = attemptId;
            if (slotKey != null) response["slotKey"] = slotKey;
            if (error != null) response["error"] = error;
            bootForm.PostToWeb(response.ToString(Formatting.None));
        }
    }
}
