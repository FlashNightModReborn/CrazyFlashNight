using System;
using System.Globalization;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Save;

// The timestamped 2.6 SOL writer (553de0c121..2bf33c0d0d^). This is only the
// difference from 2.7. The caller validates the resulting role and its mirrors
// in the normal 2.7 path. Neither the original bytes nor the input graph change.
internal static class Legacy26
{
    private static InvalidDataException Invalid() => new("unsupported_legacy_26");

    private static long Count(JToken value) =>
        SettingsCanonical.Integer(value, 1, SettingsCanonical.MaxSafeInteger, true, out long n) ? n : throw Invalid();

    internal static JObject Upgrade(JObject source)
    {
        if (source?["version"] is not JValue { Value: "2.6" }
            || source["lastSaved"] is not JValue { Value: string saved }
            || !DateTime.TryParseExact(saved, "yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture, DateTimeStyles.None, out _)
            || source["0"] is not JArray { Count: 15 } || source["1"] is not JArray { Count: 29 }
            || source["4"] is not JArray { Count: 2 } || source["7"] is not JArray { Count: 5 }
            || !SaveMigrator.IsAbsent(source["2"]) || !SaveMigrator.IsAbsent(source["6"])
            || SaveMigrator.IsAbsent(source["3"]) || source.Property("_store") != null)
            throw Invalid();

        var data = (JObject)source.DeepClone();
        if (data["inventory"] is not JObject inventory || data["collection"] is not JObject collection
            || collection["材料"] is not JObject materials || collection["情报"] is not JObject info)
            throw Invalid();

        foreach (var (name, size) in new[] { ("背包", 50), ("装备栏", 0), ("药剂栏", 4), ("仓库", 1200), ("战备箱", 400) })
        {
            if (inventory[name] is JArray array && size > 0 && array.Count <= size)
            {
                foreach (var cell in array) Item(cell, name == "药剂栏");
                continue;
            }
            if (inventory[name] is not JObject map) throw Invalid();
            foreach (var cell in map.Properties())
            {
                if (size > 0 && (!int.TryParse(cell.Name, NumberStyles.None, CultureInfo.InvariantCulture, out int key)
                    || key >= size || key.ToString(CultureInfo.InvariantCulture) != cell.Name)) throw Invalid();
                Item(cell.Value, name == "药剂栏");
            }
        }
        Blueprints(materials, info);
        data["version"] = "2.7";
        return data;
    }

    private static string Color(string name) => name.Contains("墨冰") ? "墨冰" : name.Contains("狱火") ? "狱火" : null;

    // One set of 19 stems for both colors and both the equipment and blueprint names.
    // '*' is the old position of the color. The boolean distinguishes 改装图纸 from 图纸.
    private static string Weapon(string name, string color, bool? modified = null)
    {
        if (name.Contains('*')) throw Invalid();
        var (target, suffix) = name.Replace(color, "*") switch
        {
            "Glock18*" => ("Glock 18", true),
            "MP40*" or "AK74*" or "AUG*" or "Sniper*" or "SVD*" or "M4A1*" or "53式步骑枪*" => (name[..^2], true),
            "*匕首" or "*大剑" => (name[2..], true),
            "Beretta90TWO*" or "韦森686*" or "HK416*" or "XM1014*" => (name[..^2], false),
            "TTI2011*" => ("TTI 2011 Combat Master", false),
            "MK23*" => ("MK23手枪", false),
            "M14*" => ("m14", false),
            "*88式狙击枪" => ("中国88式狙击步枪", false),
            "*白火铳" => ("白火铳", false),
            _ => throw Invalid()
        };
        if (modified.HasValue && modified.Value != suffix) throw Invalid();
        return target;
    }

    private static void Item(JToken cell, bool drug)
    {
        if (SaveMigrator.IsAbsent(cell)) return;
        if (cell is not JObject item || item["name"] is not JValue { Value: string name }
            || string.IsNullOrWhiteSpace(name)) throw Invalid();
        var color = Color(name);
        var tier = color ?? (name.Length >= 2 && name[..2] is "二阶" or "三阶" or "四阶" ? name[..2] : null);
        if (item["value"] is not JObject value)
        {
            if (tier != null) throw Invalid();
            Count(item["value"]);
            return;
        }
        if (drug || value.Property("tier") != null) throw Invalid();
        Count(value["level"]);
        if (tier == null) return;
        string target = color != null ? Weapon(name, color) : name[2..];
        if (string.IsNullOrWhiteSpace(target) || target.StartsWith("二阶", StringComparison.Ordinal)
            || target.StartsWith("三阶", StringComparison.Ordinal) || target.StartsWith("四阶", StringComparison.Ordinal))
            throw Invalid();
        item["name"] = target == "外置能量战纹" ? "盗贼纹身装" : target;
        value["tier"] = tier;
    }

    private static void Blueprints(JObject materials, JObject info)
    {
        long ice = 0, fire = 0;
        foreach (var field in info.Properties()) Count(field.Value);
        foreach (var field in materials.Properties().ToArray())
        {
            long quantity = Count(field.Value);
            var key = field.Name;
            if (!key.Contains("图纸")) continue;
            if (Color(key) is string color)
            {
                if (!key.EndsWith("图纸", StringComparison.Ordinal)) throw Invalid();
                bool modified = key.EndsWith("改装图纸", StringComparison.Ordinal);
                Weapon(key[..^(modified ? 4 : 2)], color, modified);
                var paint = color + "战术涂料";
                // The old code assigned a sum. Never overwrite an existing balance.
                if (materials.Property(paint) != null) throw Invalid();
                long previous = color == "墨冰" ? ice : fire;
                if (previous > SettingsCanonical.MaxSafeInteger - quantity) throw Invalid();
                if (color == "墨冰") ice += quantity; else fire += quantity;
            }
            else
            {
                string target = key switch
                {
                    "精致战术猪鼻式防毒面具制作图纸" or "A兵团精致战术背心制作图纸" or "A兵团精致战术手套制作图纸"
                        or "A兵团精致战术裤制作图纸" or "A兵团精致战术皮鞋制作图纸" or "A兵团精致项链制作图纸"
                            => "A兵团制式套装改造图纸",
                    "镜之虎彻制作图纸" or "加强版MP7制作图纸" or "双管白火铳制作图纸" => key,
                    _ => throw Invalid()
                };
                // InformationCollection.add(target, 1) is a one-time unlock, not a stack.
                if (info.Property(target) == null) info[target] = 1;
                else if (Count(info[target]) != 1) throw Invalid();
            }
            field.Remove();
        }
        if (ice != 0) materials["墨冰战术涂料"] = ice;
        if (fire != 0) materials["狱火战术涂料"] = fire;
    }
}
