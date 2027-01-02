using System;
using System.IO;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using CF7Launcher.Save;
using CF7Launcher.Tasks;

namespace CF7Launcher.Guardian.Handlers
{
    internal static class ImportCommandHandler
    {
        // ─────── import_start ───────
        // 同步流程：Idle 守卫 → OpenFileDialog → 读文件 → schema 早期校验 → PostToWeb import_target
        // Handle 在 UI 线程调用，ShowOpenFileDialog 直接同步弹出

        internal static void HandleImportStart(BootstrapPanel bootForm, ArchiveTask archiveTask, GameLaunchFlow launchFlow)
        {
            BootstrapCommandHelpers.RequireIdleOrTearDown("import_start", bootForm, launchFlow,
                delegate { HandleImportStartInternal(bootForm, archiveTask); });
        }

        private static void HandleImportStartInternal(BootstrapPanel bootForm, ArchiveTask archive)
        {
            string filePath = bootForm.ShowOpenFileDialog(
                "JSON 文件|*.json|所有文件|*.*",
                "导入存档");

            if (string.IsNullOrEmpty(filePath))
            {
                BootstrapCommandHelpers.PostResp(bootForm, "import_resp", false, null, "cancelled");
                return;
            }

            string fileContent;
            try
            {
                if (new FileInfo(filePath).Length > 16 * 1024 * 1024) throw new InvalidDataException("oversize");
                fileContent = File.ReadAllText(filePath, new UTF8Encoding(false, true));
                var response = new JObject
                {
                    ["type"] = "bootstrap", ["cmd"] = "import_target", ["ok"] = true,
                    ["suggestedSlot"] = Path.GetFileNameWithoutExtension(filePath),
                    ["importTicket"] = archive.PrepareJsonImport(fileContent)
                };
                bootForm.PostToWeb(response.ToString(Formatting.None));
            }
            catch (Exception ex)
            {
                var info = SaveFailureClassifier.Classify(ex);
                LogManager.Log("[ImportHandler] import rejected: code=" + info.Code
                    + " category=" + info.Category + " detail=" + info.SafeLogText);
                var resp = new JObject
                {
                    ["type"] = "bootstrap",
                    ["cmd"] = "import_resp",
                    ["ok"] = false,
                    ["error"] = "invalid_import"
                };
                info.WriteMetadataTo(resp);
                bootForm.PostToWeb(resp.ToString(Formatting.None));
            }
        }
    }
}
