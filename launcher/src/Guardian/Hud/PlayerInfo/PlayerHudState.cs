#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using CF7Launcher.Guardian.Hud.Loot;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian.Hud.PlayerInfo;

[Flags]
internal enum PlayerHudGroups
{
    None = 0, Vitals = 1, Combat = 2, Loadout = 4, Cooldowns = 8, Buffs = 16,
    Resources = 32, ColdSkills = 64, Focus = 128, Allies = 256,
    All = Vitals | Combat | Loadout | Cooldowns | Buffs | Resources | ColdSkills | Focus | Allies
}

internal sealed record PlayerHudVitals(double Hp, double HpMax, double Mp, double MpMax,
    double Shield, double ShieldMax, bool ShieldPresent, double Poise,
    double Experience, double ExperienceStart, double ExperienceEnd, int Level,
    string Name, double SkillPoints, bool Paused, bool Decorations, bool ShieldReady, PlayerHudPoise? PoiseDetail = null,
    PlayerHudPoiseVisual? PoiseVisual = null, PlayerHudShield? ShieldDetail = null);
internal sealed record PlayerHudPoise(double Threshold, bool HasStaggerBand, string Phase);
internal sealed record PlayerHudPoiseVisual(bool Airborne, bool Rigid, bool Down);
internal sealed record PlayerHudShield(string StrengthKind, double Strength, bool ResistsBypass, PlayerHudShieldRecovery Recovery);
internal sealed record PlayerHudShieldRecovery(string State, double Progress, double RemainingMs, double TotalMs);
internal sealed record PlayerHudSkill(int Slot, string Key, string Icon, string Hotkey,
    int Level, bool Equipped, bool WriteBlocked);
internal sealed record PlayerHudDrug(int Slot, string Name, string Icon, string Hotkey, double Count);
internal sealed record PlayerHudLoadout(long Revision, long DrugRevision, int Bank,
    string SwitchKey, PlayerHudSkill[] Skills, PlayerHudDrug[] Drugs);
internal sealed record PlayerHudCombat(string Mode, string[] Ammo, bool WeaponVisible,
    string WeaponName, string WeaponKey, double WeaponMp, double WeaponCooldown,
    string WeaponIconKey = "", string WeaponItemIconKey = "", string WeaponSourceItem = "",
    PlayerHudAmmoDetail?[]? AmmoDetails = null)
{
    internal PlayerHudDeckFacts? Deck { get; init; }
    internal PlayerHudWeaponForm? Form { get; init; }
}
internal sealed record PlayerHudWeaponForm(string Label, long Binding, long Serial);
internal sealed record PlayerHudDeckFacts(double Points, double Initial, string Equipment, double Power);
internal sealed record PlayerHudEffectSource(string Kind, string Key, int Slot = -1);
internal sealed record PlayerHudAmmoDetail(int Capacity, int Loaded, int Normal, int Chamber,
    int Ghost, int Reward, int Reserve, double Spread, int Overflow);
internal readonly record struct PlayerHudCooldown(bool Ready, double Step, double Total)
{
    internal double Fraction => Ready ? 1 : Total > 0 ? Math.Clamp(Step / Total, 0, 1) : 0;
}
internal sealed record PlayerHudBuffGroup(string Id, bool Primary);
internal sealed record PlayerHudBuffActivation(bool Active, double Remaining, double Total,
    string ActiveLabel = "", string InactiveLabel = "");
internal sealed record PlayerHudBuffMod(string Property, string Calc, double Value);
internal sealed record PlayerHudBuff(string Id, bool Timed, double Total, double Remaining,
    string Name = "", string Description = "", string Polarity = "neutral", int Stacks = 0,
    string Incarnation = "", PlayerHudBuffGroup? Group = null,
    PlayerHudBuffActivation? Activation = null, PlayerHudBuffMod[]? Mods = null)
{
    internal PlayerHudEffectSource? Source { get; init; }
    internal string Role { get; init; } = "";
    internal string Icon { get; init; } = "";
}
internal sealed record PlayerHudFocusTarget(long Id, string Role, string Name, double Hp, double HpMax,
    string Icon = "", IReadOnlyDictionary<string, string>? Doll = null, string PortraitKey = "", int Hits = 0, bool Compact = false,
    double Shield = 0, double ShieldMax = 0, int Poise = -1, int Flags = 0, long HitSeq = 0)
{
    internal bool HasPoise => Poise >= 0;
    internal float PoiseRatio => Poise >= 0 ? Math.Clamp(Poise / 255f, 0f, 1f) : 0f;
    internal float ShieldRatio => ShieldMax > 0 && Shield > 0 ? (float)Math.Clamp(Shield / ShieldMax, 0d, 1d) : 0f;
    internal bool Airborne => (Flags & 1) != 0;
    internal bool Down => (Flags & 2) != 0;
    internal bool Rigid => (Flags & 4) != 0;
    internal bool Darkened => (Flags & 8) != 0;
}
internal sealed record PlayerHudColdSkill(string Name, string Icon, string Key, int Level, PlayerHudCooldown Cooldown, bool Blocked);
internal sealed record PlayerHudSnapshot(long Epoch, long Sequence, PlayerHudVitals Vitals,
    PlayerHudCombat Combat, PlayerHudLoadout Loadout, PlayerHudCooldown[] Cooldowns, PlayerHudBuff[] Buffs, PlayerHudResourceHints? Resources = null,
    PlayerHudColdSkill[]? ColdSkills = null, PlayerHudFocusTarget? FocusTarget = null, PlayerHudFocusTarget[]? FocusTargets = null, PlayerHudAllyRoster? Allies = null)
{
    private PlayerHudBuffCard[]? _buffCards;
    internal PlayerHudBuffCard[] BuffCards
    {
        get => _buffCards ??= PlayerHudBuffCard.Project(Buffs);
        init => _buffCards = value;
    }
    internal PlayerHudFocusTarget[] TargetList { get; } = FocusTargets is { Length: > 0 } ? FocusTargets
        : FocusTarget != null ? new[] { FocusTarget } : System.Array.Empty<PlayerHudFocusTarget>();
}
internal sealed record PlayerHudActionResult(string ActionId, bool Success, string Error, bool Changed);

/// <summary>One atomic adoption point. Missing groups retain data only inside an established epoch.</summary>
internal sealed partial class PlayerHudState
{
    internal const int MaximumEncodedLength = 131072;
    private static readonly UTF8Encoding StrictUtf8 = new(false, true);
    private readonly Dictionary<string, JToken> _groups = new(StringComparer.Ordinal);
    private long _epoch;
    private long _sequence;
    // Both modes receive identical negotiated pi:~1 bytes. Capture the switch once per connection owner.
    private readonly bool _typedUnitAdoption = Environment.GetEnvironmentVariable("CF7_HUD_HOT_ADOPTION") != "legacy";
    internal PlayerHudSnapshot? Snapshot { get; private set; }
    internal event Action? Changed;
    internal PlayerHudGroups NotifyingGroups { get; private set; } = PlayerHudGroups.All;
    internal event Action<PlayerHudActionResult>? ActionResult;
    internal long LastReceivedMilliseconds { get; private set; }
    internal long AcceptedPackets { get; private set; }
    internal long RejectedPackets { get; private set; }
    internal long ReceivedBytes { get; private set; }

    internal void Disconnect()
    {
        NeedsUnitSync = false; _groups.Clear(); _focusJsonDirty = false; _alliesJsonDirty = false; _epoch = 0; _sequence = 0; Snapshot = null;
        NotifyChanged(PlayerHudGroups.All);
    }

    private void NotifyChanged(PlayerHudGroups groups)
    {
        // Preserve subscriber order and the outer event's mask for a reentrant adoption.
        var outer = NotifyingGroups;
        NotifyingGroups = groups;
        try { Changed?.Invoke(); }
        finally { NotifyingGroups = outer; }
    }

    private static PlayerHudGroups GroupFor(string key) => key switch
    {
        "vitals" => PlayerHudGroups.Vitals, "combat" => PlayerHudGroups.Combat,
        "loadout" => PlayerHudGroups.Loadout, "cooldowns" => PlayerHudGroups.Cooldowns,
        "buffs" => PlayerHudGroups.Buffs, "resources" => PlayerHudGroups.Resources,
        "allies" => PlayerHudGroups.Allies, "coldSkills" => PlayerHudGroups.ColdSkills, "focusTarget" => PlayerHudGroups.Focus,
        _ => throw new FormatException("unknown_hud_group")
    };

    // JToken.DeepEquals compares floating point numbers with a tolerance. Buff timers
    // distinguish zero from positive values and reject every negative value.
    private static bool SameBuffData(JToken? previous, JToken current)
    {
        if (previous == null || previous.Type != current.Type) return false;
        if (current is JObject obj && previous is JObject oldObject)
            return obj.Count == oldObject.Count && obj.Properties().All(p => SameBuffData(oldObject[p.Name], p.Value));
        if (current is JArray rows && previous is JArray oldRows)
        {
            if (rows.Count != oldRows.Count) return false;
            for (int i = 0; i < rows.Count; i++)
                if (!SameBuffData(oldRows[i], rows[i])) return false;
            return true;
        }
        return current.Type == JTokenType.Float ? previous.Value<double>() == current.Value<double>()
            : JToken.DeepEquals(previous, current);
    }

    internal bool Receive(string encoded, long now)
    {
        bool hasAllyGroup = false;
        try
        {
            if (encoded.Length == 0 || encoded.Length > MaximumEncodedLength) throw new FormatException("payload_size");
            if (encoded[0] == '~' && _typedUnitAdoption) return ReceiveTypedHotPacket(encoded, now);
            var packet = encoded[0] == '~' ? ExpandHotPacket(encoded) : DecodeJsonPacket(encoded);
            if (packet == null) return false;
            if (Integer(packet["v"], 1, 1) != 1) throw new FormatException("version");
            if (packet["result"] is JObject result)
            {
                Keys(packet, "v", "result");
                Keys(result, "actionId", "success", "error", "changed");
                var id = Text(result["actionId"], 96);
                if (!id.StartsWith("ph:", StringComparison.Ordinal)) throw new FormatException("action_id");
                var success = Boolean(result["success"]);
                var error = Text(result["error"], 64);
                if ((success && error.Length != 0) || (!success && error.Length == 0)) throw new FormatException("malformed_success");
                var changed = Boolean(result["changed"]);
                ActionResult?.Invoke(new(id, success, error, changed));
                return true;
            }
            Keys(packet, "v", "epoch", "seq", "full", "visible", "groups");
            var epoch = Integer(packet["epoch"], 1, 9007199254740991);
            var sequence = Integer(packet["seq"], 1, 9007199254740991);
            var full = Boolean(packet["full"]);
            var visible = Boolean(packet["visible"]);
            if (epoch < _epoch || (epoch == _epoch && sequence <= _sequence)) return false;
            if (!full && _groups.ContainsKey("allies") && (epoch != _epoch || sequence != _sequence + 1))
            {
                NeedsUnitSync = true;
                return false;
            }
            if ((epoch != _epoch || NeedsUnitSync) && !full) return false;
            if (!visible)
            {
                if (!full || packet["groups"] != null) throw new FormatException("invalid_clear");
                _epoch = epoch; _sequence = sequence; _groups.Clear(); _focusJsonDirty = false; _alliesJsonDirty = false; Snapshot = null; NeedsUnitSync = false;
                LastReceivedMilliseconds = now; AcceptedPackets++; ReceivedBytes += encoded.Length;
                NotifyChanged(PlayerHudGroups.All); return true;
            }
            var incoming = Object(packet["groups"]);
            hasAllyGroup = incoming.ContainsKey("allies");
            Keys(incoming, "vitals", "combat", "loadout", "cooldowns", "buffs", "resources", "coldSkills", "focusTarget", "allies");
            var candidate = full ? new Dictionary<string, JToken>(StringComparer.Ordinal)
                : new Dictionary<string, JToken>(_groups, StringComparer.Ordinal);
            foreach (var property in incoming.Properties()) candidate[property.Name] = property.Value;
            if (!candidate.ContainsKey("vitals") || !candidate.ContainsKey("combat") || !candidate.ContainsKey("loadout")
                || !candidate.ContainsKey("cooldowns") || !candidate.ContainsKey("buffs")) throw new FormatException("incomplete_full_state");
            var changes = PlayerHudGroups.None;
            if (Snapshot == null || epoch != _epoch) changes = PlayerHudGroups.All;
            else
            {
                if ((_focusJsonDirty && incoming.ContainsKey("focusTarget")) || (_alliesJsonDirty && incoming.ContainsKey("allies"))) SyncDirtyJsonShadow();
                foreach (var entry in incoming.Properties())
                    if (!_groups.TryGetValue(entry.Name,out var old) || !(entry.Name == "buffs"
                        ? SameBuffData(old, entry.Value) : JToken.DeepEquals(old, entry.Value)))
                        changes |= GroupFor(entry.Name);
                // A same-epoch full snapshot also removes omitted optional groups.
                if (full) foreach (var key in _groups.Keys)
                    if (!candidate.ContainsKey(key)) changes |= GroupFor(key);
            }
            // Missing groups retain their already validated typed projection. Parse all
            // incoming groups before committing any field, including on a full packet.
            var previous = full ? null : Snapshot;
            var focusTargets = previous != null && incoming["focusTarget"] == null
                ? previous.FocusTargets
                : candidate.TryGetValue("focusTarget", out var focusTarget) ? ReadFocusTargets(focusTarget) : null;
            var primaryFocusTarget = previous != null && incoming["focusTarget"] == null
                ? previous.FocusTarget
                : focusTargets is { Length: > 0 } ? focusTargets[0] : null;
            bool keepBuffs = (changes & PlayerHudGroups.Buffs) == 0;
            var buffs = previous != null && incoming["buffs"] == null ? previous.Buffs : ReadBuffs(candidate["buffs"]);
            var next = new PlayerHudSnapshot(epoch, sequence,
                previous != null && incoming["vitals"] == null ? previous.Vitals : ReadVitals(candidate["vitals"]),
                previous != null && incoming["combat"] == null ? previous.Combat : ReadCombat(candidate["combat"]),
                previous != null && incoming["loadout"] == null ? previous.Loadout : ReadLoadout(candidate["loadout"]),
                previous != null && incoming["cooldowns"] == null ? previous.Cooldowns : ReadCooldowns(candidate["cooldowns"]),
                keepBuffs ? Snapshot!.Buffs : buffs,
                previous != null && incoming["resources"] == null ? previous.Resources
                    : candidate.TryGetValue("resources", out var resources) ? ReadResources(resources) : null,
                previous != null && incoming["coldSkills"] == null ? previous.ColdSkills
                    : candidate.TryGetValue("coldSkills", out var coldSkills) ? ReadColdSkills(coldSkills) : null,
                primaryFocusTarget,
                focusTargets,
                previous != null && incoming["allies"] == null ? previous.Allies :
                    candidate.TryGetValue("allies", out var allyRows) ? ReadAllies(allyRows) : null)
            {
                BuffCards = keepBuffs ? Snapshot!.BuffCards : PlayerHudBuffCard.Project(buffs)
            };
            _groups.Clear(); foreach (var pair in candidate) _groups.Add(pair.Key, pair.Value);
            if (full || incoming.ContainsKey("focusTarget")) _focusJsonDirty = false;
            if (full || incoming.ContainsKey("allies")) _alliesJsonDirty = false;
            if (full) NeedsUnitSync = false;
            Snapshot = next; _epoch = epoch; _sequence = sequence;
            LastReceivedMilliseconds = now; AcceptedPackets++; ReceivedBytes += encoded.Length;
            if (changes != PlayerHudGroups.None) NotifyChanged(changes);
            return true;
        }
        catch (Exception ex) when (ex is JsonException or FormatException or InvalidCastException or OverflowException or DecoderFallbackException)
        {
            if (hasAllyGroup || encoded.Length > 0 && encoded[0] == '~') NeedsUnitSync = true;
            RejectedPackets++; return false;
        }
    }

    internal static PlayerHudVitals ReadVitals(JToken token)
    {
        var o = Object(token);
        Keys(o, "hp", "mp", "shield", "shieldPresent", "shieldReady", "poise", "poiseDetail", "poiseVisual", "shieldDetail", "experience", "level", "name", "sp", "paused", "decorations");
        var hp = Numbers(o["hp"], 2); var mp = Numbers(o["mp"], 2);
        var shield = Numbers(o["shield"], 2); var xp = Numbers(o["experience"], 3);
        return new(hp[0], hp[1], mp[0], mp[1], shield[0], shield[1], Boolean(o["shieldPresent"]),
            Number(o["poise"]), xp[0], xp[1], xp[2], (int)Integer(o["level"], 0, 99999),
            Text(o["name"], 192), Number(o["sp"]), Boolean(o["paused"]), Boolean(o["decorations"]), Boolean(o["shieldReady"]),
            o["poiseDetail"] == null ? null : ReadPoise(o["poiseDetail"]!),
            o["poiseVisual"] == null ? null : ReadPoiseVisual(o["poiseVisual"]!),
            o["shieldDetail"] == null ? null : ReadShield(o["shieldDetail"]!));
    }
    private static PlayerHudPoise ReadPoise(JToken token)
    {
        var o = Object(token); Keys(o, "threshold", "hasStaggerBand", "phase");
        var threshold = Number(o["threshold"]); var hasBand = Boolean(o["hasStaggerBand"]); var phase = Text(o["phase"], 16);
        if (threshold < 0 || threshold > 1 || (!hasBand && threshold != 0) ||
            phase is not ("buffer" or "stagger" or "break" or "rigid" or "air" or "down" or "unavailable"))
            throw new FormatException("poise_detail");
        return new(threshold, hasBand, phase);
    }

    private static PlayerHudPoiseVisual ReadPoiseVisual(JToken token)
    {
        var o = Object(token); Keys(o, "airborne", "rigid", "down");
        return new(Boolean(o["airborne"]), Boolean(o["rigid"]), Boolean(o["down"]));
    }

    private static PlayerHudShield ReadShield(JToken token)
    {
        var o = Object(token); Keys(o, "strengthKind", "strength", "resistsBypass", "recovery");
        var kind = Text(o["strengthKind"], 16); var strength = Number(o["strength"]);
        if (kind is not ("finite" or "unlimited" or "unavailable") || strength < 0 || (kind != "finite" && strength != 0))
            throw new FormatException("shield_strength");
        var r = Object(o["recovery"]); Keys(r, "state", "progress", "remainingMs", "totalMs");
        var state = Text(r["state"], 16); var progress = Number(r["progress"]);
        var remaining = Number(r["remainingMs"]); var total = Number(r["totalMs"]);
        if (state is not ("none" or "full" or "waiting" or "charging" or "health" or "mp" or "conditions" or "manual" or "unavailable") ||
            progress < 0 || progress > 1 || remaining < 0 || total < 0 || remaining > total ||
            (state == "waiting" ? total <= 0 : remaining != 0 || total != 0 || progress != (state == "charging" ? 1 : 0)))
            throw new FormatException("shield_recovery");
        return new(kind, strength, Boolean(o["resistsBypass"]), new(state, progress, remaining, total));
    }

    internal static PlayerHudResourceHints ReadResources(JToken token)
    {
        var o = Object(token); Keys(o, "skills", "drugs", "weapon", "switchBlocked", "feedback");
        PlayerHudResourceNotice? feedback = null;
        if (o["feedback"]?.Type != JTokenType.Null)
        {
            var f = Object(o["feedback"]); Keys(f, "serial", "kind", "slot", "reason");
            var kind = Text(f["kind"], 16); var reason = Text(f["reason"], 16);
            if (kind is not ("skill" or "weapon" or "drug" or "switch") ||
                reason is not ("mp" or "item" or "empty") ||
                (kind == "switch") != (reason == "empty") || (kind == "drug" && reason != "item"))
                throw new FormatException("resource_feedback");
            var slot = (int)Integer(f["slot"], kind == "skill" ? 1 : 0, kind == "skill" ? 12 : kind == "drug" ? 3 : 0);
            feedback = new(Integer(f["serial"], 1, 9007199254740991), kind, slot, reason);
        }
        return new(Array(o["skills"], 12).Select(ReadResourceHint).ToArray(),
            Array(o["drugs"], 4).Select(ReadResourceHint).ToArray(), ReadResourceHint(o["weapon"]!),
            Boolean(o["switchBlocked"]), feedback);
    }
    private static PlayerHudResourceHint ReadResourceHint(JToken token)
    {
        var o = Object(token); Keys(o, "state", "reason");
        var state = Text(o["state"], 16); var reason = Text(o["reason"], 16);
        if (state is not ("ready" or "last" or "blocked" or "unknown") ||
            (state is "ready" or "unknown" ? reason != "" : reason is not ("mp" or "item")))
            throw new FormatException("resource_hint");
        return new(state, reason);
    }

    private static PlayerHudCombat ReadCombat(JToken token)
    {
        var o = Object(token); Keys(o, "mode", "ammo", "weapon", "ammoDetails", "deck", "weaponForm");
        var mode = Text(o["mode"], 32);
        if (!new[] { "", "手枪", "手枪2", "长枪", "兵器", "手雷", "空手", "双枪", "长枪副武器" }.Contains(mode)) throw new FormatException("mode");
        var ammo = Array(o["ammo"], 4).Select(t => Text(t, 64)).ToArray();
        var weapon = Object(o["weapon"]); Keys(weapon, "visible", "name", "mp", "cooldownMs", "key", "iconKey", "itemIconKey", "sourceItem");
        return new(mode, ammo, Boolean(weapon["visible"]), Text(weapon["name"], 128), Text(weapon["key"], 32),
            Number(weapon["mp"]), Number(weapon["cooldownMs"]), OptionalText(weapon["iconKey"], 128),
            OptionalText(weapon["itemIconKey"], 128), OptionalText(weapon["sourceItem"], 128), ReadAmmoDetails(o["ammoDetails"]))
            { Deck = ReadDeck(o["deck"]), Form = ReadWeaponForm(mode, o["weaponForm"]) };
    }
    private static PlayerHudWeaponForm? ReadWeaponForm(string mode, JToken? token)
    {
        if (token == null) return null;
        var form = Object(token);
        Keys(form, "label", "id", "seq");
        string label = Text(form["label"], 2);
        if (mode is not ("长枪" or "长枪副武器") || label.Length == 0 || !label.All(char.IsLetterOrDigit))
            throw new FormatException("weapon form");
        return new(label, Integer(form["id"], 1, 9007199254740991), Integer(form["seq"], 0, 9007199254740991));
    }
    private static PlayerHudDeckFacts? ReadDeck(JToken? token)
    {
        if (token == null) return null;
        var deck = Object(token);
        Keys(deck, "points", "initial", "equipment", "power");
        double points = Number(deck["points"]), initial = Number(deck["initial"]), power = Number(deck["power"]);
        if (points < 0 || initial < 0 || initial > 0 && initial < points || power < 0 && power != -1)
            throw new FormatException("deck facts");
        return new(points, initial, Text(deck["equipment"], 128), power);
    }

    private static PlayerHudAmmoDetail?[]? ReadAmmoDetails(JToken? token)
    {
        if (token == null) return null;
        return Array(token, 2).Select(t =>
        {
            if (t.Type == JTokenType.Null) return null;
            var o = Object(t);
            Keys(o, "capacity", "loaded", "normal", "chamber", "ghost", "reward", "reserve", "spread", "overflow");
            int Count(string key)
            {
                var n = Number(o[key]);
                if (n < 0 || n > 1_000_000 || n != Math.Floor(n)) throw new FormatException("ammo " + key);
                return (int)n;
            }
            var detail = new PlayerHudAmmoDetail(Count("capacity"), Count("loaded"), Count("normal"),
                Count("chamber"), Count("ghost"), Count("reward"), Count("reserve"), Number(o["spread"]), Count("overflow"));
            if (detail.Capacity == 0 || detail.Normal > detail.Capacity || detail.Chamber > 2 || detail.Ghost > 2
                || detail.Reward > detail.Capacity || detail.Spread < 1 || detail.Spread > 3
                || detail.Loaded != detail.Normal + detail.Chamber + detail.Ghost + detail.Reward
                || detail.Overflow != Math.Max(0, detail.Loaded - detail.Capacity)) throw new FormatException("ammo totals");
            return detail;
        }).ToArray();
    }

    private static PlayerHudLoadout ReadLoadout(JToken token)
    {
        var o = Object(token); Keys(o, "revision", "skills", "drugRevision", "bank", "drugs", "switchKey");
        var revision = Integer(o["revision"], 0, 9007199254740991);
        var drugRevision = Integer(o["drugRevision"], 0, 9007199254740991);
        var bank = (int)Integer(o["bank"], 0, 1);
        var skills = Array(o["skills"], 12).Select((t, index) =>
        {
            var s = Object(t); Keys(s, "slot", "equipped", "skillKey", "keyLabel", "stateHealth", "writeBlocked", "level", "iconKey", "mp", "cooldownMs");
            if (Integer(s["slot"], 1, 12) != index + 1) throw new FormatException("skill_slot");
            var equipped = Boolean(s["equipped"]);
            var key = OptionalText(s["skillKey"], 128); var icon = OptionalText(s["iconKey"], 128);
            var level = s["level"] == null || s["level"]!.Type == JTokenType.Null ? 0 : (int)Integer(s["level"], 0, 9999);
            if (equipped && (key.Length == 0 || icon.Length == 0 || level == 0)) throw new FormatException("equipped_skill");
            return new PlayerHudSkill(index + 1, key, icon, Text(s["keyLabel"], 32), level, equipped, Boolean(s["writeBlocked"]));
        }).ToArray();
        var drugs = Array(o["drugs"], 4).Select((t, index) =>
        {
            var d = Object(t); Keys(d, "slot", "name", "icon", "count", "key");
            if (Integer(d["slot"], 0, 7) != bank * 4 + index) throw new FormatException("drug_slot");
            var count = Number(d["count"]); if (count < 0) throw new FormatException("drug_count");
            return new PlayerHudDrug(bank * 4 + index, Text(d["name"], 128), Text(d["icon"], 128), Text(d["key"], 32), count);
        }).ToArray();
        return new(revision, drugRevision, bank, Text(o["switchKey"], 32), skills, drugs);
    }

    private static PlayerHudCooldown[] ReadCooldowns(JToken token) => Array(token, 18).Select(t =>
    {
        var values = Numbers(t, 3);
        if ((values[0] != 0 && values[0] != 1) || values[1] < 0 || values[2] < 0 || (values[0] == 0 && values[2] <= 0)) throw new FormatException("cooldown");
        return new PlayerHudCooldown(values[0] == 1, values[1], values[2]);
    }).ToArray();

    private static PlayerHudFocusTarget[]? ReadFocusTargets(JToken token)
    {
        if (token.Type == JTokenType.Null) return null;
        if (token is JObject) return new[] { ReadFocusTargetItem(token) };
        if (token is not JArray rows || rows.Count > 8) throw new FormatException("focus_target_count");
        if (rows.Count == 0) return null;
        var ids = new HashSet<long>();
        return rows.Select(t =>
        {
            var item = ReadFocusTargetItem(t);
            if (!ids.Add(item.Id)) throw new FormatException("focus_target_id");
            return item;
        }).ToArray();
    }

    private static PlayerHudFocusTarget ReadFocusTargetItem(JToken token)
    {
        var target = Object(token);
        Keys(target, "id", "role", "name", "hp", "icon", "doll", "hits", "compact", "shield", "poise", "flags", "hitSeq");
        var id = Integer(target["id"], 1, 9007199254740991);
        var role = Text(target["role"], 16); var name = Text(target["name"], 192);
        var hp = Numbers(target["hp"], 2);
        if (role is not ("boss" or "protect" or "combat") || name.Length == 0 || hp[1] <= 0)
            throw new FormatException("focus_target");
        var icon = OptionalText(target["icon"], 128);
        var doll = target["doll"] == null || target["doll"]!.Type == JTokenType.Null ? null : ReadFocusDoll(target["doll"]!);
        var portraitKey = doll != null ? DollPortraitKey.Compute(doll) : icon;
        var hits = target["hits"] == null || target["hits"]!.Type == JTokenType.Null ? 0 : (int)Integer(target["hits"], 1, 999999);
        double shield = 0, shieldMax = 0;
        if (target["shield"] != null && target["shield"]!.Type != JTokenType.Null)
        {
            var sh = Numbers(target["shield"], 2);
            if (sh[0] < 0 || sh[1] < 0) throw new FormatException("focus_shield");
            shield = sh[0];
            shieldMax = sh[1];
        }
        int poise = target["poise"] == null || target["poise"]!.Type == JTokenType.Null ? -1 : (int)Integer(target["poise"], -1, 255);
        int flags = target["flags"] == null || target["flags"]!.Type == JTokenType.Null ? 0 : (int)Integer(target["flags"], 0, 15);
        long hitSeq = target["hitSeq"] == null || target["hitSeq"]!.Type == JTokenType.Null ? 0 : Integer(target["hitSeq"], 0, 9007199254740991);
        return new(id, role, name, hp[0], hp[1], icon, doll, portraitKey, hits, target["compact"] != null && Boolean(target["compact"]),
            shield, shieldMax, poise, flags, hitSeq);
    }

    private static IReadOnlyDictionary<string, string> ReadFocusDoll(JToken token)
    {
        var obj = Object(token);
        Keys(obj, DollPortraitKey.Fields);
        var tuple = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var field in DollPortraitKey.Fields)
            tuple[field] = OptionalText(obj[field], 64);
        return tuple;
    }

    private static PlayerHudBuff[] ReadBuffs(JToken token)
    {
        if (token is not JArray rows || rows.Count > 256) throw new FormatException("buff_count");
        var ids = new HashSet<string>(StringComparer.Ordinal);
        return rows.Select(t =>
        {
            var b = Object(t); Keys(b, "id", "timed", "total", "remaining", "info", "incarnation", "group", "activation", "mods", "source", "role", "icon");
            var id = Text(b["id"], 96); if (id.Length == 0 || !ids.Add(id)) throw new FormatException("buff_id");
            var total = Number(b["total"]); var remain = Number(b["remaining"]);
            if (total < 0 || remain < 0) throw new FormatException("buff_timer");
            var name = ""; var description = ""; var polarity = "neutral"; var stacks = 0;
            if (b["info"] != null)
            {
                var info = Object(b["info"]); Keys(info,"name","description","polarity","stacks");
                name = Text(info["name"],32); description = Text(info["description"],128);
                polarity = Text(info["polarity"],16); stacks = (int)Integer(info["stacks"],0,999);
                if (name.Length == 0 || polarity is not ("neutral" or "benefit" or "harm")) throw new FormatException("buff_info");
            }
            return new PlayerHudBuff(id, Boolean(b["timed"]), total, remain, name, description, polarity, stacks,
                OptionalText(b["incarnation"], 96), ReadBuffGroup(b["group"]), ReadBuffActivation(b["activation"]), ReadBuffMods(b["mods"]))
                { Source = ReadEffectSource(b["source"]), Role = OptionalText(b["role"], 32), Icon = OptionalText(b["icon"], 64) };
        }).ToArray();
    }

    private static PlayerHudEffectSource? ReadEffectSource(JToken? token)
    {
        if (token == null) return null;
        var o = Object(token);
        Keys(o, "kind", "key", "slot");
        var kind = Text(o["kind"], 16);
        var key = Text(o["key"], 128);
        if (key.Length == 0 || kind is not ("skill" or "drug" or "inventory") || kind != "drug" && o["slot"] != null)
            throw new FormatException("effect source");
        return new(kind, key, kind == "drug" ? (int)Integer(o["slot"], 0, 7) : -1);
    }

    private static PlayerHudBuffGroup? ReadBuffGroup(JToken? token)
    {
        if (token == null) return null;
        var group = Object(token); Keys(group, "id", "primary");
        var id = Text(group["id"], 96);
        if (id.Length == 0 || group["primary"] == null) throw new FormatException("buff_group");
        return new PlayerHudBuffGroup(id, Boolean(group["primary"]));
    }

    private static PlayerHudBuffActivation? ReadBuffActivation(JToken? token)
    {
        if (token == null) return null;
        var activation = Object(token); Keys(activation, "active", "remaining", "total", "activeLabel", "inactiveLabel");
        if (activation["active"] == null) throw new FormatException("buff_activation");
        var active = Boolean(activation["active"]); var remaining = Number(activation["remaining"]); var total = Number(activation["total"]);
        if (remaining < 0 || total < 0 || !active && remaining != 0 || active && total == 0 && remaining != 0)
            throw new FormatException("buff_activation");
        return new PlayerHudBuffActivation(active, remaining, total,
            OptionalText(activation["activeLabel"], 16), OptionalText(activation["inactiveLabel"], 16));
    }

    private static PlayerHudBuffMod[]? ReadBuffMods(JToken? token)
    {
        if (token == null) return null;
        if (token is not JArray rows || rows.Count > 8) throw new FormatException("buff_mod_count");
        return rows.Select(row =>
        {
            var mod = Object(row); Keys(mod, "property", "calc", "value");
            var property = Text(mod["property"], 32); var calc = Text(mod["calc"], 24);
            if (property.Length == 0 || calc.Length == 0) throw new FormatException("buff_mod");
            return new PlayerHudBuffMod(property, calc, Number(mod["value"]));
        }).ToArray();
    }

    private static PlayerHudColdSkill[] ReadColdSkills(JToken token)
    {
        if (token is not JArray rows || rows.Count > 12) throw new FormatException("cold_skill_count");
        var names = new HashSet<string>(StringComparer.Ordinal);
        return rows.Select(t =>
        {
            var c = Object(t); Keys(c, "name", "icon", "key", "level", "ready", "step", "total", "blocked");
            var name = Text(c["name"], 128);
            if (name.Length == 0 || !names.Add(name)) throw new FormatException("cold_skill_name");
            var icon = OptionalText(c["icon"], 128);
            if (icon.Length == 0) icon = name;
            var key = Text(c["key"], 32);
            var level = c["level"] == null || c["level"]!.Type == JTokenType.Null ? 1 : (int)Integer(c["level"], 1, 9999);
            var ready = Boolean(c["ready"]);
            var step = Number(c["step"]);
            var total = Number(c["total"]);
            if (step < 0 || total < 0 || (!ready && total <= 0)) throw new FormatException("cold_skill_cooldown");
            return new PlayerHudColdSkill(name, icon, key, level, new PlayerHudCooldown(ready, step, total), Boolean(c["blocked"]));
        }).ToArray();
    }

    private static JObject Object(JToken? token) => token as JObject ?? throw new FormatException("object");
    private static JArray Array(JToken? token, int count) => token is JArray a && a.Count == count ? a : throw new FormatException("array_count");
    private static double[] Numbers(JToken? token, int count) => Array(token, count).Select(Number).ToArray();
    private static double Number(JToken? token)
    {
        if (token == null || (token.Type != JTokenType.Integer && token.Type != JTokenType.Float)) throw new FormatException("number");
        var value = token.Value<double>();
        return double.IsFinite(value) && Math.Abs(value) <= 1e15 ? value : throw new FormatException("finite_number");
    }
    private static long Integer(JToken? token, long min, long max)
    {
        var n = Number(token); return n >= min && n <= max && n == Math.Floor(n) ? (long)n : throw new FormatException("integer");
    }
    private static bool Boolean(JToken? token) => token?.Type == JTokenType.Boolean ? token.Value<bool>() : throw new FormatException("boolean");
    private static string OptionalText(JToken? token, int max) => token == null || token.Type == JTokenType.Null ? "" : Text(token, max);
    private static string Text(JToken? token, int max)
    {
        if (token?.Type != JTokenType.String) throw new FormatException("string");
        var text = token.Value<string>()!; if (text.Length > max) throw new FormatException("string_length");
        for (var i = 0; i < text.Length; i++)
        {
            if (char.IsHighSurrogate(text[i])) { if (++i >= text.Length || !char.IsLowSurrogate(text[i])) throw new FormatException("surrogate"); }
            else if (char.IsLowSurrogate(text[i]) || text[i] == '\0') throw new FormatException("surrogate");
        }
        return text;
    }
    private static void Keys(JObject value, params string[] names)
    {
        foreach (var p in value.Properties()) if (!names.Contains(p.Name, StringComparer.Ordinal)) throw new FormatException("unknown_field");
    }
}
