using Newtonsoft.Json.Linq;

namespace CF7Launcher.Tests.Save
{
    internal static class TestSaveData
    {
        internal static JObject BuildSnapshot(string characterName, int level)
        {
            JObject snapshot = new JObject();
            snapshot["version"] = "3.0";
            snapshot["lastSaved"] = "2026-08-29 12:00:00";
            snapshot["0"] = new JArray(
                characterName, "男", 1000, level, 500, 170, 5, "勇者",
                10000, 0, new JArray(), 0, new JArray(), "");

            JArray equipment = new JArray();
            for (int i = 0; i < 28; i++) equipment.Add(0);
            snapshot["1"] = equipment;
            snapshot["2"] = JValue.CreateNull();
            snapshot["3"] = 0;
            snapshot["4"] = new JArray(new JArray(), 0);
            snapshot["5"] = new JArray();
            snapshot["6"] = JValue.CreateNull();
            snapshot["7"] = new JArray(0, 0, 0, 0, 0);
            snapshot["inventory"] = new JObject
            {
                ["背包"] = new JArray(),
                ["装备栏"] = new JObject(),
                ["药剂栏"] = new JArray(),
                ["仓库"] = new JArray(),
                ["战备箱"] = new JArray()
            };
            snapshot["collection"] = new JObject
            {
                ["材料"] = new JObject(),
                ["情报"] = new JObject()
            };
            snapshot["infrastructure"] = new JObject();
            snapshot["tasks"] = new JObject
            {
                ["tasks_to_do"] = new JArray(),
                ["tasks_finished"] = new JObject(),
                ["task_chains_progress"] = new JObject()
            };
            snapshot["pets"] = new JObject
            {
                ["宠物信息"] = new JArray(
                    new JArray(), new JArray(), new JArray(), new JArray(), new JArray()),
                ["宠物领养限制"] = 5
            };
            snapshot["shop"] = new JObject
            {
                ["商城已购买物品"] = new JArray(),
                ["商城购物车"] = new JArray()
            };
            return snapshot;
        }
    }
}
