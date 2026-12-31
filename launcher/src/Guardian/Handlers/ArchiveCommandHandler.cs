// 角色显示名。

using Newtonsoft.Json.Linq;
using Newtonsoft.Json;
using CF7Launcher.Tasks;

namespace CF7Launcher.Guardian.Handlers
{
    internal static class ArchiveCommandHandler
    {
        internal static void HandleRename(
            JObject msg,
            BootstrapPanel bootForm,
            ArchiveTask archiveTask)
        {
            JObject response = BuildRenameResponse(msg, archiveTask);
            bootForm.PostToWeb(response.ToString(Formatting.None));
        }

        internal static JObject BuildRenameResponse(
            JObject msg,
            ArchiveTask archiveTask)
        {
            string slotKey;
            string error;
            if (!BootstrapCommandHelpers.TryReadDiscoveredSlotKey(
                    msg, "slotKey", archiveTask, out slotKey, out error))
            {
                return new JObject
                {
                    ["type"] = "bootstrap",
                    ["cmd"] = "rename_slot_resp",
                    ["ok"] = false,
                    ["error"] = error
                };
            }

            JToken displayNameToken = msg != null ? msg["displayName"] : null;
            string displayName = displayNameToken != null
                && displayNameToken.Type == JTokenType.String
                    ? displayNameToken.Value<string>()
                    : null;
            string normalized = null;
            bool restoreFollow = displayName != null
                && displayName.Trim().Length == 0;
            bool updated = restoreFollow
                ? archiveTask.SlotCatalog.TryRemoveDisplayName(
                    slotKey,
                    out error)
                : archiveTask.SlotCatalog.TrySetDisplayName(
                    slotKey,
                    displayName,
                    out normalized,
                    out error);
            if (!updated)
            {
                return new JObject
                {
                    ["type"] = "bootstrap",
                    ["cmd"] = "rename_slot_resp",
                    ["ok"] = false,
                    ["slotKey"] = slotKey,
                    ["error"] = error
                };
            }

            return new JObject
            {
                ["type"] = "bootstrap",
                ["cmd"] = "rename_slot_resp",
                ["ok"] = true,
                ["slotKey"] = slotKey,
                ["displayName"] = restoreFollow
                    ? JValue.CreateNull()
                    : (JToken)normalized,
                ["followsCharacterName"] = restoreFollow
            };
        }
    }
}
