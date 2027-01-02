// 启动器存档导出。

using System;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using CF7Launcher.Tasks;

namespace CF7Launcher.Guardian.Handlers
{
    internal static class DataEditCommandHandler
    {
        // JS 侧按 slotMeta 决定 forceRaw: corrupt/inconsistent → true

        internal static void HandleExport(JObject msg, BootstrapPanel bootForm, ArchiveTask archiveTask)
        {
            if (!BootstrapCommandHelpers.TryReadSlotKey(msg, "slot", out string slot, out string error) || archiveTask == null)
            {
                BootstrapCommandHelpers.PostResp(bootForm, "export_resp", false, slot, error ?? "archive_closed");
                return;
            }

            bool forceRaw = msg["forceRaw"]?.Type == JTokenType.Boolean && (bool)msg["forceRaw"];
            string defaultName = msg["defaultName"]?.Type == JTokenType.String ? (string)msg["defaultName"] : null;
            archiveTask.DispatchJsonMaintenance(forceRaw ? "load_raw" : "export", msg, result =>
            {
                bool loadOk = result.Value<bool?>("success") ?? false;
                if (!loadOk)
                {
                    var failResp = new JObject
                    {
                        ["type"] = "bootstrap",
                        ["cmd"] = "export_resp",
                        ["ok"] = false,
                        ["slot"] = slot,
                        ["error"] = result.Value<string>("error") ?? "load_failed",
                        ["raw"] = forceRaw
                    };
                    foreach (string metaField in new[] { "detailCode", "errorCategory", "bookId", "runSlot" })
                        if (result[metaField] != null) failResp[metaField] = result[metaField];
                    bootForm.PostToWeb(failResp.ToString(Formatting.None));
                    return;
                }

                string data = result.Value<string>("data");
                if (string.IsNullOrEmpty(data))
                {
                    BootstrapCommandHelpers.PostResp(bootForm, "export_resp", false, slot, "empty_data");
                    return;
                }

                // 从存储队列切回 UI 线程打开 SaveFileDialog。
                try
                {
                    bootForm.BeginInvoke(new Action(delegate
                    {
                        string path = bootForm.ShowSaveFileDialog(
                            "JSON 文件|*.json|所有文件|*.*",
                            "导出存档",
                            defaultName ?? (slot + ".json"));

                        if (string.IsNullOrEmpty(path))
                        {
                            BootstrapCommandHelpers.PostResp(bootForm, "export_resp", false, slot, "cancelled");
                            return;
                        }

                        try
                        {
                            archiveTask.ExportJsonCopy(path, data);
                            JObject outMsg = new JObject();
                            outMsg["type"] = "bootstrap";
                            outMsg["cmd"] = "export_resp";
                            outMsg["slot"] = slot;
                            outMsg["ok"] = true;
                            outMsg["raw"] = forceRaw;
                            outMsg["path"] = path;
                            bootForm.PostToWeb(outMsg.ToString(Formatting.None));
                        }
                        catch (Exception ex)
                        {
                            BootstrapCommandHelpers.PostResp(bootForm, "export_resp", false, slot, "write_failed: " + ex.Message);
                        }
                    }));
                }
                catch (Exception ex)
                {
                    BootstrapCommandHelpers.PostResp(bootForm, "export_resp", false, slot, "invoke_failed: " + ex.Message);
                }
            });
        }
    }
}
