using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian.InputOwnership;

internal sealed record BattleDoorOffer(string RunId, int SourceScene, int SourceStage, int TargetStage,
    int Epoch, int Generation, int Through, int Carried, int[] Keys)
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
        if (token is not JObject value || value.Count != 9
            || value["runId"]?.Type != JTokenType.String
            || !SessionInputAuthority.IsToken(value.Value<string>("runId"))
            || !Integer(value["sourceScene"], 1, out int sourceScene)
            || !Integer(value["sourceStage"], 0, out int sourceStage)
            || !Integer(value["targetStage"], 1, out int targetStage) || targetStage - 1 != sourceStage
            || !Integer(value["epoch"], 1, out int epoch)
            || !Integer(value["generation"], 1, out int generation)
            || !Integer(value["through"], 0, out int through)
            || !Integer(value["carried"], 0, out int carried) || (carried & ~143) != 0
            || value["keys"] is not JArray keys || keys.Count != 5)
            return false;
        var binding = new int[keys.Count];
        for (int i = 0; i < binding.Length; i++)
            if (!Integer(keys[i], 1, out binding[i]) || binding[i] > 255)
                return false;
        offer = new(value.Value<string>("runId"), sourceScene, sourceStage, targetStage,
            epoch, generation, through, carried, binding);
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
        internal int ResetScene, TargetScene, GrantMask, Mask;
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
                && previous.Offer.RunId == offer.RunId && previous.Offer.TargetStage == offer.SourceStage
                && previous.Offer.Keys.SequenceEqual(offer.Keys);
            var hold = new DoorHold(request, offer);
            bool AdmittedAtDoor(int key) => _doorAdmittedAt[key] > 0 && _doorAdmittedAt[key] <= offer.Through;
            void Add(int key, int role, bool bindingAdmitted)
            {
                if (_physical[key] == ObservedKeyState.Down
                    && (bindingAdmitted && AdmittedAtDoor(key)
                        || sameBinding && (offer.Carried & previous.Contributors.GetValueOrDefault(key) & role) != 0))
                    hold.Contributors[key] = hold.Contributors.GetValueOrDefault(key) | role;
            }

            void AddBinding(int key, int role)
            {
                bool bindingAdmitted = AdmittedAtDoor(key);
                if (key is >= 16 and <= 18)
                {
                    int left = 0xA0 + (key - 16) * 2;
                    Add(left, role, bindingAdmitted);
                    Add(left + 1, role, bindingAdmitted);
                }
                else Add(key, role, bindingAdmitted);
            }

            for (int i = 0; i < 4; i++)
            {
                int opposite = offer.Keys[i ^ 1];
                if (_physical[opposite] != ObservedKeyState.Down && _doorMotionAt[opposite] <= offer.Through)
                    AddBinding(offer.Keys[i], DoorRoles[i]);
            }
            AddBinding(offer.Keys[4], DoorRoles[4]);
            hold.Mask = DoorMask(hold);
            _pendingDoor = hold;
            LogManager.Log($"event=battle_door_capture id=tr:{request} run={offer.RunId} source={offer.SourceScene}"
                + $" stage={offer.SourceStage} epoch={_epoch} generation={offer.Generation} through={offer.Through}"
                + $" physicalThrough={_physical.Prefix.Sequence} mask={hold.Mask} vks={string.Join(",", hold.Contributors.Keys)}");
        }
    }

    private bool ObserveBattleDoorKey(ObservedInputEdge? observation)
    {
        if (!_battleDoorEnabled || observation is not { } edge) return false;
        if (!edge.Duplicate) _doorMotionAt[edge.Key] = edge.Prefix.Sequence;
        if (edge.Source == InputObservationSource.Injected) _doorAdmittedAt[edge.Key] = 0;
        return UpdateBattleDoor(edge);
    }
    private static int DoorMask(DoorHold hold)
    {
        int mask = 0;
        foreach (int roles in hold.Contributors.Values) mask |= roles;
        return mask;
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
        if (hold.Mask != 0) _activeDoor = hold;
        LogManager.Log($"event=battle_door_grant id=tr:{hold.Request} source={hold.Offer.SourceScene} target={hold.TargetScene}"
            + $" epoch={_epoch} generation={hold.Offer.Generation} through={_physical.Prefix.Sequence} mask={hold.Mask} raw={AdmittedHex}");
    }

    private static bool MatchesDoorKey(int observed, int binding)
    {
        return observed == binding || GenericModifier(observed) == binding;
    }

    private bool UpdateBattleDoor(in ObservedInputEdge observation)
    {
        var hold = _pendingDoor ?? _activeDoor;
        if (hold == null) return false;
        int key = observation.Key;
        bool wasGranted = ReferenceEquals(_activeDoor, hold);
        int before = hold.Mask;
        if (!observation.Down || observation.Source == InputObservationSource.Injected)
            hold.Contributors.Remove(key);
        if (observation.Down && !observation.Duplicate && !wasGranted)
        {
            // An opposite direction during the cover cancels the old axis even
            // though the newly pressed key is suppressed in the next epoch.
            int axes = 0;
            for (int i = 0; i < 4; i++)
                if (MatchesDoorKey(key, hold.Offer.Keys[i])) axes |= DoorRoles[i ^ 1];
            if (axes != 0)
            {
                foreach (int held in hold.Contributors.Keys.ToArray())
                {
                    int remaining = hold.Contributors[held] & ~axes;
                    if (remaining == 0) hold.Contributors.Remove(held);
                    else hold.Contributors[held] = remaining;
                }
            }
        }
        hold.Mask = DoorMask(hold);
        if (before == hold.Mask) return false;
        if (wasGranted && (before & 128) != 0 && (hold.Mask & 128) == 0)
            hold.RunUp = observation.Prefix.Sequence;
        LogManager.Log($"event=battle_door_drop id=tr:{hold.Request} epoch={_epoch}"
            + $" generation={observation.Prefix.Generation} seq={observation.Prefix.Sequence} vk={key}"
            + $" down={observation.Down} before={before} mask={hold.Mask} granted={wasGranted}");
        return wasGranted;
    }

    private string BuildBattleDoorBatch(string rawBatch)
    {
        if (_activeDoor is not { } hold) return rawBatch;
        if (hold.Mask == 0) _activeDoor = null;
        return "I1|CarryBatch|" + rawBatch["I1|InputBatch|".Length..]
            + $"|{hold.Request}|{hold.Offer.SourceScene}|{hold.TargetScene}|{hold.GrantMask}|{hold.Mask}|{hold.RunUp}";
    }
}
