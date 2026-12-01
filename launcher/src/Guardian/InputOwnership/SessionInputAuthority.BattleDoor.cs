using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian.InputOwnership;

internal sealed record BattleDoorOffer(int SourceScene, int Epoch, int Generation, int Through, int Carried, int[] Keys,
    int? DoubleTapDirection = null)
{
    private static bool Integer(JToken token, int minimum, out int result)
    {
        result = 0;
        return token?.Type == JTokenType.Integer
            && SessionInputAuthority.Number(token.ToString(), out result, minimum);
    }

    internal static bool TryRead(JToken token, out BattleDoorOffer offer)
    {
        offer = null;
        if (token is not JObject value || !Integer(value["sourceScene"], 1, out int sourceScene)
            || !Integer(value["epoch"], 1, out int epoch)
            || !Integer(value["generation"], 1, out int generation)
            || !Integer(value["through"], 0, out int through)
            || !Integer(value["carried"], 0, out int carried) || (carried & ~143) != 0
            || value["keys"] is not JArray keys || keys.Count != 5)
            return false;
        int? doubleTapDirection = null;
        if (value.TryGetValue("doubleTapDirection", out var doubleTap))
        {
            doubleTapDirection = doubleTap.Type == JTokenType.Integer ? doubleTap.ToString() switch
            {
                "-1" => -1, "0" => 0, "1" => 1, _ => null
            } : null;
            if (value.Count != 7 || !doubleTapDirection.HasValue) return false;
        }
        // Previously shipped senders add battle run and stage metadata to this same envelope.
        else if (value.Count != 6 && (value.Count != 9
            || value["runId"]?.Type != JTokenType.String || !SessionInputAuthority.IsToken(value.Value<string>("runId"))
            || !Integer(value["sourceStage"], 0, out int sourceStage)
            || !Integer(value["targetStage"], 1, out int targetStage) || targetStage - 1 != sourceStage))
            return false;
        var binding = new int[keys.Count];
        for (int i = 0; i < binding.Length; i++)
            if (!Integer(keys[i], 1, out binding[i]) || binding[i] > 255)
                return false;
        offer = new(sourceScene, epoch, generation, through, carried, binding, doubleTapDirection);
        return true;
    }
}

internal sealed partial class SessionInputAuthority
{
    // These are movement roles, not virtual key bits or combo input.
    private static readonly int[] DoorRoles = [1, 2, 4, 8, 128];
    private readonly long[] _doorAdmittedAt = new long[256];
    private readonly long[] _doorMotionAt = new long[256];
    private sealed class DoorHold(int request, BattleDoorOffer offer)
    {
        internal readonly int Request = request;
        internal readonly BattleDoorOffer Offer = offer;
        internal readonly Dictionary<int, int> Contributors = new();
        internal int ResetScene, TargetScene, GrantMask, Mask, DoubleTapRole;
        internal long RunUp;
    }

    private readonly bool _battleDoorEnabled;
    private InputWireRecord? _doorCapability;
    private DoorHold _pendingDoor, _activeDoor;
    private int _lastDoorRequest;

    internal void ObserveBattleDoorCover(int request, BattleDoorOffer offer)
    {
        if (!_battleDoorEnabled) return;
        lock (_gate)
        {
            if (request <= _lastDoorRequest) return;
            _lastDoorRequest = request;
            AbandonPendingDoor("cover_replaced");
            if (offer == null || !_game || !_business || !_foreground || !_physical.SourcesHealthy
                || _text.HasValue || offer.Epoch != _epoch || offer.Generation != _physical.Prefix.Generation
                || offer.Through > _physical.Prefix.Sequence)
                return;

            var previous = _activeDoor;
            bool sameBinding = previous != null && previous.TargetScene == offer.SourceScene
                && previous.Offer.Keys.SequenceEqual(offer.Keys);
            var hold = new DoorHold(request, offer);
            int doubleTapRole = offer.DoubleTapDirection switch { -1 => 1, 1 => 2, _ => 0 };
            void Add(int key, int binding, int role)
            {
                if (_physical[key] != ObservedKeyState.Down) return;
                long admitted = _doorAdmittedAt[key];
                long bindingAdmitted = _doorAdmittedAt[binding];
                bool inherited = sameBinding && (offer.Carried & previous.Contributors.GetValueOrDefault(key) & role) != 0;
                if (!inherited && (admitted == 0 || bindingAdmitted == 0)) return;
                hold.Contributors[key] = hold.Contributors.GetValueOrDefault(key) | role;
                if (role == doubleTapRole && (inherited || admitted <= offer.Through && bindingAdmitted <= offer.Through))
                    hold.DoubleTapRole = role;
            }

            for (int i = 0; i < DoorRoles.Length; i++)
            {
                int binding = offer.Keys[i];
                if (binding is >= 16 and <= 18)
                {
                    int left = 0xA0 + (binding - 16) * 2;
                    Add(left, binding, DoorRoles[i]);
                    Add(left + 1, binding, DoorRoles[i]);
                    if (_physical[left] == ObservedKeyState.Down || _physical[left + 1] == ObservedKeyState.Down) continue;
                }
                Add(binding, binding, DoorRoles[i]);
            }
            hold.Mask = ResolveDoorIntent(hold);
            _pendingDoor = hold;
            LogManager.Log($"event=battle_door_capture id=tr:{request} source={offer.SourceScene}"
                + $" epoch={_epoch} generation={offer.Generation} through={offer.Through}"
                + $" physicalThrough={_physical.Prefix.Sequence} mask={hold.Mask} vks={string.Join(",", hold.Contributors.Keys)}");
        }
    }

    private bool ObserveBattleDoorKey(ObservedInputEdge? observation, bool allowBusiness)
    {
        if (!_battleDoorEnabled || observation is not { } edge) return false;
        if (!edge.Duplicate) _doorMotionAt[edge.Key] = edge.Prefix.Sequence;
        if (edge.Source == InputObservationSource.Injected) _doorAdmittedAt[edge.Key] = 0;
        return UpdateBattleDoor(edge, allowBusiness);
    }

    private static int DoorMask(DoorHold hold)
    {
        int mask = 0;
        foreach (int roles in hold.Contributors.Values) mask |= roles;
        return mask;
    }

    private int ResolveDoorIntent(DoorHold hold)
    {
        long left = 0, right = 0, up = 0, down = 0;
        int run = 0;
        foreach (var (key, roles) in hold.Contributors)
        {
            long order = _doorMotionAt[key];
            if ((roles & 1) != 0) left = Math.Max(left, order);
            if ((roles & 2) != 0) right = Math.Max(right, order);
            if ((roles & 4) != 0) up = Math.Max(up, order);
            if ((roles & 8) != 0) down = Math.Max(down, order);
            run |= roles & 128;
        }
        return run | (left > right ? 1 : right > left ? 2 : 0) | (up > down ? 4 : down > up ? 8 : 0);
    }

    private static void RetainDoorRoles(DoorHold hold, int roles)
    {
        foreach (int key in hold.Contributors.Keys.ToArray())
        {
            int remaining = hold.Contributors[key] & roles;
            if (remaining == 0) hold.Contributors.Remove(key);
            else hold.Contributors[key] = remaining;
        }
    }

    internal void ObserveBattleDoorReveal(int request, long targetScene)
    {
        if (!_battleDoorEnabled) return;
        lock (_gate)
        {
            if (_pendingDoor is not { } hold || hold.Request != request) return;
            if (_game || hold.ResetScene == 0 || targetScene != hold.ResetScene
                || hold.TargetScene != 0 && hold.TargetScene != targetScene)
            {
                AbandonPendingDoor("reveal_mismatch");
                return;
            }
            hold.TargetScene = (int)targetScene;
        }
    }

    internal InputCancel? CancelSceneReset(int connection, string wire)
    {
        lock (_gate)
        {
            bool preserve = false;
            if (_pendingDoor is { } hold && !_game && !_business && _foreground
                && _connected && _bound && connection == _connection && hold.ResetScene == 0
                && hold.Offer.Epoch == _epoch && hold.Offer.Generation == _physical.Prefix.Generation
                && WireText(wire))
            {
                var fields = wire.Split('|');
                if (fields.Length == 5 && fields[0] == "R" && fields[1] == "D1"
                    && Number(fields[2], out int request) && request == hold.Request
                    && Number(fields[3], out int source) && source == hold.Offer.SourceScene
                    && Number(fields[4], out int target) && target - 1 == source)
                {
                    hold.ResetScene = target;
                    preserve = true;
                    LogManager.Log($"event=battle_door_reset id=tr:{request} source={source} target={target} epoch={_epoch}");
                }
            }
            return Revoke("scene_reset", preserveDoor: preserve);
        }
    }

    internal void AbandonBattleDoor(int request, string reason)
    {
        if (!_battleDoorEnabled) return;
        lock (_gate)
        {
            if (_pendingDoor?.Request == request) AbandonPendingDoor(reason);
        }
    }

    private void AbandonPendingDoor(string reason)
    {
        if (_pendingDoor is not { } hold) return;
        _pendingDoor = null;
        LogManager.Log($"event=battle_door_discard id=tr:{hold.Request} epoch={_epoch} reason={reason}");
    }

    private void GrantBattleDoor()
    {
        if (_pendingDoor is not { } hold) return;
        if (hold.TargetScene == 0 || hold.Offer.Epoch != _epoch - 1
            || hold.Offer.Generation != _physical.Prefix.Generation)
        {
            AbandonPendingDoor("unmatched_grant");
            return;
        }
        _pendingDoor = null;
        hold.GrantMask = hold.Mask;
        hold.DoubleTapRole &= hold.Mask;
        // Restore only the resolved intent. The ordinary input epoch takes over from here.
        RetainDoorRoles(hold, hold.Mask);
        if (hold.Mask != 0) _activeDoor = hold;
        LogManager.Log($"event=battle_door_grant id=tr:{hold.Request} source={hold.Offer.SourceScene} target={hold.TargetScene}"
            + $" epoch={_epoch} generation={hold.Offer.Generation} through={_physical.Prefix.Sequence} mask={hold.Mask} raw={AdmittedHex}");
    }

    private static bool MatchesDoorKey(int observed, int binding)
    {
        return observed == binding || GenericModifier(observed) == binding;
    }

    private bool UpdateBattleDoor(in ObservedInputEdge observation, bool allowBusiness)
    {
        var hold = _pendingDoor ?? _activeDoor;
        if (hold == null) return false;
        int key = observation.Key;
        bool wasGranted = ReferenceEquals(_activeDoor, hold);
        int before = hold.Mask;
        if (!observation.Down || observation.Source == InputObservationSource.Injected)
        {
            if (!hold.Contributors.Remove(key)) return false;
        }
        else
        {
            if (wasGranted || observation.Duplicate || !allowBusiness) return false;
            int roles = 0;
            for (int i = 0; i < DoorRoles.Length; i++)
                if (MatchesDoorKey(key, hold.Offer.Keys[i])) roles |= DoorRoles[i];
            if (roles == 0) return false;
            hold.Contributors[key] = roles;
        }
        int held = DoorMask(hold);
        if (!wasGranted) hold.DoubleTapRole &= held;
        hold.Mask = wasGranted ? held : ResolveDoorIntent(hold);
        if (before == hold.Mask) return false;
        if (wasGranted && (before & 128) != 0 && (hold.Mask & 128) == 0)
            hold.RunUp = observation.Prefix.Sequence;
        string change = wasGranted ? "drop" : "intent";
        LogManager.Log($"event=battle_door_{change} id=tr:{hold.Request} epoch={_epoch}"
            + $" generation={observation.Prefix.Generation} seq={observation.Prefix.Sequence} vk={key}"
            + $" down={observation.Down} before={before} mask={hold.Mask} granted={wasGranted}");
        return wasGranted;
    }

    private void GiveDoorAxisToLiveInput(int vk)
    {
        if (_activeDoor is not { } hold) return;
        int opposite = 0;
        for (int i = 0; i < 4; i++)
            if (hold.Offer.Keys[i] == vk) opposite |= DoorRoles[i ^ 1];
        if ((hold.Mask & opposite) == 0) return;
        hold.Mask &= ~opposite;
        RetainDoorRoles(hold, hold.Mask);
    }

    private string BuildBattleDoorBatch(string rawBatch)
    {
        if (_activeDoor is not { } hold) return rawBatch;
        if (hold.Mask == 0) _activeDoor = null;
        string doubleTap = hold.Offer.DoubleTapDirection.HasValue ? $"|{hold.DoubleTapRole}" : "";
        return "I1|CarryBatch|" + rawBatch["I1|InputBatch|".Length..]
            + $"|{hold.Request}|{hold.Offer.SourceScene}|{hold.TargetScene}|{hold.GrantMask}|{hold.Mask}|{hold.RunUp}" + doubleTap;
    }
}
