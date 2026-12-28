using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian;

namespace CF7Launcher.Guardian.Hud
{
    public sealed partial class StageHubWidget
    {
        private const string ReviveCoinIconName = "复活币";

        private enum HitKind
        {
            None,
            Body,
            StageAction,
            ReturnOption,
            ReturnPagePrev,
            ReturnRefresh,
            ReturnLegacySelection,
            ReturnPageNext
        }

        private struct HitInfo
        {
            public HitKind Kind;
            public int Index;
        }

        internal sealed class StageActionSpec
        {
            public string Id;
            public string Label;
            public string Intent;
            public bool Enabled;
            public bool IsPrimaryHotkey;
        }

        /// <summary>不可变快照，供 KeyboardHook 低级钩子线程无锁读取。</summary>
        private sealed class StageHubHotkeySnapshot
        {
            public static readonly StageHubHotkeySnapshot Inactive = new StageHubHotkeySnapshot();
            public bool Active { get; init; }
            public bool Armed { get; init; }
            public int ArmGeneration { get; init; }
            public string RunId { get; init; } = "";
            public int Revision { get; init; }
            public string ActionId { get; init; } = "";
            public string Intent { get; init; } = "";
            public string ReturnToken { get; init; } = "";
        }

        /// <summary>不可变指针目标快照，实现 INativeHudPointerSnapshot 防止跨版本/跨选项误点。</summary>
        private sealed record StageHubPointerTarget(
            HitKind Kind,
            int Index,
            string RunId,
            int Revision,
            string ActionId,
            string ReturnToken,
            string ChoiceId,
            int PageIndex);

        private readonly List<StageActionSpec> _stageActions = new List<StageActionSpec>();
        private readonly Dictionary<string, Bitmap> _returnPortraits = new Dictionary<string, Bitmap>(StringComparer.Ordinal);

        private HitInfo _hover;
        private HitInfo _down;
        private StageHubPointerTarget _downSnapshot;

        private string _returnSelectionToken = "";
        private string _returnChoiceRun = "";
        private int _returnPage;
        private int _armGeneration;

        private bool HasInlineReturnChoices =>
            CanOfferStageDelivery(_stageOutcomeState)
            && _stageOutcomeState.ReturnOptions != null
            && _stageOutcomeState.ReturnOptions.Choices.Count > 0;

        private bool InlineReturnReady =>
            HasInlineReturnChoices && _stageOutcomeState.ReturnOptions.Status == "ready";

        // 被动查询在副行反馈；无任务时不为刷新占用拾取视野。
        private bool HasReturnFooter => CanOfferStageDelivery(_stageOutcomeState)
            && (_stageOutcomeState.ReturnOptions == null
                || _stageOutcomeState.ReturnOptions.Status == "error"
                || HasInlineReturnChoices);

        private bool ReturnFooterEnabled => HasReturnFooter
            && !IsActionLockedByInflight(_stageOutcomeState)
            && (_stageOutcomeState.ReturnOptions == null
                || _stageOutcomeState.ReturnOptions.Status == "ready"
                || _stageOutcomeState.ReturnOptions.Status == "error");

        // ---- IStageOutcomePresenter & IStageOutcomeIntentFeedback ----

        public void SetReady()
        {
            if (MarshalToUi(SetReady)) return;
            if (_stageBridgeReady) return;
            _stageBridgeReady = true;
            RefreshHotkeySnapshot();
            FireBounds();
            FireAnimState();
        }

        public void ApplyState(StageOutcomeState state)
        {
            if (state == null) return;
            if (MarshalToUi(() => ApplyState(state))) return;

            StageOutcomeState prev = _stageOutcomeState;
            bool receipt = !string.IsNullOrEmpty(state.SyncId);
            if (receipt && (_pendingSyncId != state.SyncId || _inflightRunId != state.RunId)) return;
            if (prev != null && prev.RunId == state.RunId && state.Revision < prev.Revision) return;
            bool runChanged = prev != null && !string.Equals(prev.RunId, state.RunId, StringComparison.Ordinal);
            bool revisionChanged = prev == null || runChanged || prev.Revision != state.Revision;
            bool decisionIdentityChanged = prev == null || runChanged
                || prev.ShouldDisplay != state.ShouldDisplay
                || prev.Outcome != state.Outcome
                || prev.Life != state.Life
                || prev.Settlement != state.Settlement
                || prev.ReturnFailure != state.ReturnFailure
                || prev.ReviveAllowed != state.ReviveAllowed
                || prev.EnterHotkeyBlocked != state.EnterHotkeyBlocked
                || prev.ReturnOptions?.Token != state.ReturnOptions?.Token
                || (prev.ReturnOptions?.Status ?? "") != (state.ReturnOptions?.Status ?? "");

            if (runChanged || state.Outcome == "retreat" || state.Settlement != "none")
            {
                // 结算、撤退和新局都不能继承前一战斗现场。
                _objective.ClearAll();
            }
            // 同版广播可能在点击前已排队。只让新版本或匹配本次查询的权威响应解锁。
            bool reconciled = _inflightIntent != null && (revisionChanged || receipt);
            if (revisionChanged || receipt)
            {
                ClearInflightLock();
                _sendFailureBanner = null;
            }

            if (revisionChanged || decisionIdentityChanged || reconciled)
                InputBoundaryTick = unchecked((uint)Environment.TickCount);

            _stageOutcomeState = state;
            AdoptReturnChoices();
            _hover = NoHit();
            ClearPointerDown();
            BuildStageActions();

            if (state.ShouldDisplay && (decisionIdentityChanged || revisionChanged || reconciled))
                RestartArming();
            else if (!state.ShouldDisplay)
                StopArming();

            RefreshHotkeySnapshot();
            FireBounds();
            FireAnimState();
            FireRepaint();
        }

        public void ResetState()
        {
            if (MarshalToUi(ResetState)) return;
            InputBoundaryTick = unchecked((uint)Environment.TickCount);
            _stageOutcomeState = null;
            _objective.ClearAll();
            _stageActions.Clear();
            ClearInflightLock();
            _sendFailureBanner = null;
            StopArming();
            AdoptReturnChoices();
            _hover = NoHit();
            ClearPointerDown();
            RefreshHotkeySnapshot();
            FireBounds();
            FireAnimState();
        }

        public void OnIntentSendFailed(string intent, string runId, int expectedRevision)
        {
            if (MarshalToUi(() => OnIntentSendFailed(intent, runId, expectedRevision))) return;
            if (string.Equals(_inflightRunId, runId, StringComparison.Ordinal)
                && _inflightRevision == expectedRevision
                && string.Equals(_inflightIntent, intent, StringComparison.Ordinal))
            {
                ClearInflightLock();
                _sendFailureBanner = "指令未送达，请稍候重试";
                BuildStageActions();
                RestartArming();
                RefreshHotkeySnapshot();
                FireBounds();
                FireAnimState();
                FireRepaint();
            }
        }

        private void ClearInflightLock()
        {
            _inflightRunId = null;
            _inflightRevision = 0;
            _inflightIntent = null;
            _pendingSyncId = null;
            _syncRemainingMs = 0;
        }

        private bool IsActionLockedByInflight(StageOutcomeState state)
        {
            return state != null
                && !string.IsNullOrEmpty(_inflightIntent)
                && string.Equals(_inflightRunId, state.RunId, StringComparison.Ordinal)
                && _inflightRevision == state.Revision;
        }

        private void RestartArming()
        {
            // R8：无论 hudMotionMode 为 full / reduced / static，700ms 安全布防延迟均不得缩短！
            // 同一 run/revision 重新布防也必须淘汰关窗前、旧页和上次请求的延迟回调。
            _armGeneration++;
            _armingRemainingMs = ArmingDurationMs;
            _armingActive = true;
        }

        private void StopArming()
        {
            _armingRemainingMs = 0;
            _armingActive = false;
        }

        private void AdoptReturnChoices()
        {
            string token = _stageOutcomeState?.ReturnOptions?.Token ?? "";
            string run = _stageOutcomeState != null ? _stageOutcomeState.RunId : "";
            bool newRun = run != _returnChoiceRun;
            bool listChanged = newRun || token != _returnSelectionToken;
            _returnChoiceRun = run;
            _returnSelectionToken = token;
            if (listChanged || !HasInlineReturnChoices)
            {
                _returnPage = 0;
            }
            if (!HasInlineReturnChoices) return;
            var choices = _stageOutcomeState.ReturnOptions.Choices;
            _returnPage = Math.Min(_returnPage, (choices.Count - 1) / ReturnPageSize);
            LoadPagePortraits();
        }

        private void LoadPagePortraits()
        {
            var choices = _stageOutcomeState.ReturnOptions.Choices;
            int first = _returnPage * ReturnPageSize;
            for (int i = first; i < Math.Min(choices.Count, first + ReturnPageSize); ++i)
                GetReturnPortrait(choices[i].NpcName);
        }

        private void ChangePage(int delta)
        {
            int page = _returnPage + delta;
            if (!InlineReturnReady || page < 0 || page >= TotalInlineReturnPages()
                || IsActionLockedByInflight(_stageOutcomeState)) return;
            _returnPage = page;
            _hover = NoHit();
            LoadPagePortraits();
            ReturnPageChanged();
        }

        private void ReturnPageChanged()
        {
            _sendFailureBanner = null;
            InputBoundaryTick = unchecked((uint)Environment.TickCount);
            BuildStageActions();
            RestartArming();
            RefreshHotkeySnapshot();
            FireBounds();
            FireAnimState();
            FireRepaint();
        }

        private int CurrentInlineReturnPageRowCount()
        {
            if (!HasInlineReturnChoices) return 0;
            int count = _stageOutcomeState.ReturnOptions.Choices.Count;
            return Math.Max(0, Math.Min(ReturnPageSize, count - _returnPage * ReturnPageSize));
        }

        private int TotalInlineReturnPages()
        {
            if (!HasInlineReturnChoices) return 0;
            int count = _stageOutcomeState.ReturnOptions.Choices.Count;
            return Math.Max(1, (count + ReturnPageSize - 1) / ReturnPageSize);
        }

        private void BuildStageActions()
        {
            _stageActions.Clear();
            StageOutcomeState state = _stageOutcomeState;
            if (state == null || !state.ShouldDisplay || state.Life == "reviving") return;

            bool locked = IsActionLockedByInflight(state);
            bool bookStage = state.StageName == "书中历险-修理大学";

            // 正交决策轴优先级对齐 RightContextWidget.BuildStageActions
            if (state.HasReturnFailure)
            {
                AddAction("retry_return", "重试返回", "return_base", state.CanReturnBase && !locked);
            }
            else if (state.Settlement == "rewards_pending")
            {
                AddAction("resume", state.RemainingRewards == 0 ? "查看报告" : "继续领取", "resume_rewards", !locked);
            }
            else if (state.Life == "dead")
            {
                if (ShouldShowReviveBalance(state))
                    AddAction("revive", "复活", "revive", state.ReviveAllowed && !locked);
                else
                    AddAction("revive", "禁复活", "revive", false);

                if (state.CanReturnBase)
                    AddAction("return", bookStage ? "书架" : "医务室", "return_base", !locked);
            }
            else
            {
                if (state.CanReturnBase)
                    AddAction("return", bookStage ? "书架" : IsOrdinaryVictory(state) ? "结算并返回" : "返回原处",
                        "return_base", state.ReturnOptions?.Status != "confirming" && !locked);
            }

            AssignPrimaryHotkeyFlag(state);
        }

        private void AssignPrimaryHotkeyFlag(StageOutcomeState state)
        {
            if (state == null || state.EnterHotkeyBlocked) return;
            StageActionSpec primary = ResolvePrimaryHotkeySpec(state);
            if (primary != null) primary.IsPrimaryHotkey = true;
        }

        private StageActionSpec ResolvePrimaryHotkeySpec(StageOutcomeState state)
        {
            if (state == null || !state.ShouldDisplay || state.EnterHotkeyBlocked || IsActionLockedByInflight(state))
                return null;
            if (state.Life == "reviving") return null;
            // 与 BuildStageActions 的优先级一致。已失败的返回只允许明确的重试按钮。
            if (state.HasReturnFailure) return FindEnabledAction("retry_return");
            if (state.Settlement == "rewards_pending") return FindEnabledAction("resume");

            // 红线：阵亡态仅允许映射“复活”，绝不降级到“医务室/书架”
            if (state.Life == "dead")
            {
                if (!state.ReviveAllowed) return null;
                return FindEnabledAction("revive");
            }
            if (state.Outcome == "victory" && state.Life == "alive" && state.Settlement == "none")
            {
                // 被动候选查询不改变 Enter 的意图；确认交付中由禁用的普通返回保持互斥。
                return FindEnabledAction("return");
            }
            if (state.Outcome == "failure" && state.Life == "alive" && state.Settlement == "none")
                return FindEnabledAction("return");
            return null;
        }

        private StageActionSpec FindEnabledAction(string id)
        {
            for (int i = 0; i < _stageActions.Count; i++)
                if (_stageActions[i].Id == id && _stageActions[i].Enabled) return _stageActions[i];
            return null;
        }

        private void AddAction(string id, string label, string intent, bool enabled)
        {
            _stageActions.Add(new StageActionSpec
            {
                Id = id,
                Label = label,
                Intent = intent,
                Enabled = enabled,
                IsPrimaryHotkey = false
            });
        }

        private static bool CanOfferStageDelivery(StageOutcomeState state)
        {
            return IsOrdinaryVictory(state)
                && state.CanReturnBase && state.CanSelectReturn;
        }

        private static bool IsOrdinaryVictory(StageOutcomeState state) =>
            state != null && state.Outcome == "victory" && state.Life == "alive"
            && state.Settlement == "none" && !state.HasReturnFailure;

        internal static bool ShouldShowReviveBalance(StageOutcomeState state)
        {
            return state != null && state.Life == "dead"
                && (state.ReviveAllowed || state.ReviveBlockedReason == "no_revive_coin");
        }

        internal static string StageDecisionTitle(StageOutcomeState state)
        {
            if (state.Life == "reviving") return "正在复活…";
            if (state.HasReturnFailure)
                return state.ReturnFailure == "save_failed" ? "保存未完成"
                    : state.ReturnFailure == "settlement_prepare_failed" ? "结算准备失败"
                    : "返回未完成";
            if (state.Settlement == "rewards_pending")
                return state.RemainingRewards == 0
                    ? "行动报告待查看"
                    : "待领奖励 " + state.RemainingRewards + " 项";
            if (state.Life == "dead") return "你受了重伤";
            if (state.Outcome == "victory") return "关卡已突破";
            return "行动未能完成";
        }

        internal static string StageDecisionSubtitle(StageOutcomeState state)
        {
            if (state.Life == "reviving") return "等待关卡确认";
            if (state.HasReturnFailure)
                return state.ReturnFailure == "save_failed"
                    ? "存盘尚未确认，请点击重试返回"
                    : state.ReturnFailure == "settlement_prepare_failed"
                        ? "结算准备未完成，请重试返回"
                        : "转场未完成，请重试返回";
            if (state.Settlement == "rewards_pending")
                return state.RemainingRewards == 0 ? "行动报告尚未确认" : "奖励已暂存，可继续领取";
            if (state.Life == "dead")
                return ShouldShowReviveBalance(state)
                    ? "持有复活币 " + StageOutcomeState.FormatCompactCount(state.ReviveCoins)
                    : "本关禁止复活";
            if (state.ReturnOptions?.Status == "loading") return "查找任务中，前往交付也会结算";
            if (state.ReturnOptions?.Status == "error") return "交付读取失败，可刷新或结算返回";
            if (state.ReturnOptions?.Status == "confirming") return "正在确认交付，也会结算奖励";
            if (state.ReturnOptions != null && state.ReturnOptions.Choices.Count > 0)
            {
                return "前往交付也会结算 · " + state.ReturnOptions.Choices.Count + " 项";
            }
            if (state.Outcome == "victory")
                return state.CanSelectReturn && state.ReturnOptions == null ? "前往交付也会结算"
                    : state.StageName == "书中历险-修理大学" ? "可返回书架结算" : "返回时将结算本关奖励";
            return "可返回基地";
        }

        // ---- 统一回车免鼠标通道（钩子线程无锁捕获 + UI 线程二次校验） ----

        internal void RefreshHotkeySnapshot()
        {
            StageOutcomeState state = _stageOutcomeState;
            bool occluded = (_isNotchCoveringProbe != null && _isNotchCoveringProbe())
                || (_isBlockingInteractionProbe != null && _isBlockingInteractionProbe());
            if (!Visible || !RequestsStageDecision || occluded || state == null)
            {
                _hotkeySnapshot = StageHubHotkeySnapshot.Inactive;
                return;
            }
            StageActionSpec primary = ResolvePrimaryHotkeySpec(state);
            if (primary == null)
            {
                _hotkeySnapshot = StageHubHotkeySnapshot.Inactive;
                return;
            }
            _hotkeySnapshot = new StageHubHotkeySnapshot
            {
                Active = true,
                Armed = !(_armingActive && _armingRemainingMs > 0),
                ArmGeneration = _armGeneration,
                RunId = state.RunId ?? "",
                Revision = state.Revision,
                ActionId = primary.Id,
                Intent = primary.Intent,
                ReturnToken = state.ReturnOptions?.Token ?? ""
            };
        }

        /// <summary>
        /// 供 KeyboardHook 在低级钩子线程调用（零锁）。
        /// 仅响应 VK_RETURN (13)；仅当当前主动作可见、已布防完成且未被遮挡时返回回调。
        /// </summary>
        internal Action CaptureKeyboardAction(uint virtualKey)
        {
            if (virtualKey != 13) return null;
            StageHubHotkeySnapshot snap = _hotkeySnapshot;
            if (!snap.Active || !snap.Armed) return null;

            return () =>
            {
                if (_anchor == null || _anchor.IsDisposed) return;
                Action execute = () => ExecuteCapturedHotkey(snap);
                if (_anchor.IsHandleCreated && _anchor.InvokeRequired)
                {
                    try { _anchor.BeginInvoke(execute); }
                    catch (ObjectDisposedException) { }
                    catch (InvalidOperationException) { }
                }
                else
                {
                    execute();
                }
            };
        }

        private void ExecuteCapturedHotkey(StageHubHotkeySnapshot captured)
        {
            RefreshHotkeySnapshot();
            StageHubHotkeySnapshot live = _hotkeySnapshot;
            if (!live.Active || !live.Armed || live.ArmGeneration != captured.ArmGeneration) return;
            if (!string.Equals(live.RunId, captured.RunId, StringComparison.Ordinal)
                || live.Revision != captured.Revision
                || !string.Equals(live.ActionId, captured.ActionId, StringComparison.Ordinal)
                || !string.Equals(live.Intent, captured.Intent, StringComparison.Ordinal)
                || !string.Equals(live.ReturnToken, captured.ReturnToken, StringComparison.Ordinal))
                return;

            int idx = _stageActions.FindIndex(a => a.Id == live.ActionId && a.Enabled);
            if (idx < 0) return;
            DispatchStageAction(idx);
        }

        // ---- 自动化胜利返回入口（替代 RightContextWidget.TryClickVictoryReturnForAgent） ----

        internal bool TryClickVictoryReturnForAgent()
        {
            StageOutcomeState state = _stageOutcomeState;
            if (!RequestsStageDecision || state == null || state.Outcome != "victory" || !state.CanReturnBase)
                return false;
            int index = _stageActions.FindIndex(action => action.Intent == "return_base" && action.Enabled);
            if (index < 0) return false;
            DispatchStageAction(index);
            return true;
        }

        // ---- 命中区计算与分发 ----

        private HitInfo HitTest(Point screenPt)
        {
            if (_stageOutcomeState?.Life == "reviving") return NoHit();
            Rectangle bounds = ScreenBounds;
            if (bounds.IsEmpty || !bounds.Contains(screenPt)) return NoHit();
            float vpX, vpY, vpW, vpH;
            _mapper.CalcViewport(out vpX, out vpY, out vpW, out vpH);
            float scale = GetScale(vpH);

            for (int i = 0; i < _stageActions.Count; i++)
            {
                if (_stageActions[i].Enabled && StageActionScreenRect(bounds, scale, i).Contains(screenPt))
                    return Hit(HitKind.StageAction, i);
            }

            if (InlineReturnReady && !IsActionLockedByInflight(_stageOutcomeState))
            {
                int rowCount = CurrentInlineReturnPageRowCount();
                for (int i = 0; i < rowCount; i++)
                {
                    if (InlineReturnActionScreenRect(bounds, scale, i).Contains(screenPt))
                        return Hit(HitKind.ReturnOption, _returnPage * ReturnPageSize + i);
                }
            }
            if (ReturnFooterEnabled)
            {
                Rectangle footer = InlineReturnFooterScreenRect(bounds, scale);
                if (footer.Contains(screenPt))
                {
                    int third = Math.Max(1, footer.Width / 3);
                    int col = Math.Min(2, Math.Max(0, (screenPt.X - footer.Left) / third));
                    if (col == 0 && _returnPage > 0) return Hit(HitKind.ReturnPagePrev, -1);
                    if (col == 1) return Hit(_stageOutcomeState.ReturnOptions == null
                        ? HitKind.ReturnLegacySelection : HitKind.ReturnRefresh, 0);
                    if (col == 2 && _returnPage + 1 < TotalInlineReturnPages())
                        return Hit(HitKind.ReturnPageNext, 1);
                }
            }
            // 胜利说明与列表正文只吸收指针，不把点按变成离场或向游戏穿透。
            return IsOrdinaryVictory(_stageOutcomeState) ? Hit(HitKind.Body, -1) : NoHit();
        }

        private void DispatchHit(HitInfo hit)
        {
            switch (hit.Kind)
            {
                case HitKind.StageAction:
                    DispatchStageAction(hit.Index);
                    break;
                case HitKind.ReturnOption:
                    DispatchReturnChoice(hit.Index);
                    break;
                case HitKind.ReturnPagePrev:
                    ChangePage(-1);
                    break;
                case HitKind.ReturnPageNext:
                    ChangePage(1);
                    break;
                case HitKind.ReturnRefresh:
                    if (ReturnFooterEnabled && _stageOutcomeState.ReturnOptions != null)
                        SendDecisionIntent("refresh_return", _stageOutcomeState);
                    break;
                case HitKind.ReturnLegacySelection:
                    if (ReturnFooterEnabled && _stageOutcomeState.ReturnOptions == null)
                        SendDecisionIntent("select_return", _stageOutcomeState);
                    break;
            }
        }

        private void DispatchStageAction(int index)
        {
            StageOutcomeState state = _stageOutcomeState;
            if (!RequestsStageDecision || state == null || index < 0 || index >= _stageActions.Count)
                return;
            StageActionSpec action = _stageActions[index];
            if (!action.Enabled || IsActionLockedByInflight(state)) return;

            SendDecisionIntent(action.Intent, state);
        }

        private void DispatchReturnChoice(int index)
        {
            StageOutcomeState state = _stageOutcomeState;
            int first = _returnPage * ReturnPageSize;
            if (!RequestsStageDecision || !InlineReturnReady || IsActionLockedByInflight(state)
                || index < first || index >= first + CurrentInlineReturnPageRowCount()) return;
            string choiceId = state.ReturnOptions.Choices[index].Id;
            string token = state.ReturnOptions.Token;
            LockInflight(state, "confirm_return");
            ReturnRequested?.Invoke(state.RunId, state.Revision, token, choiceId);
        }

        private void SendDecisionIntent(string intent, StageOutcomeState state)
        {
            if (string.IsNullOrEmpty(intent) || state == null || IsActionLockedByInflight(state)) return;
            LockInflight(state, intent);
            IntentRequested?.Invoke(intent, state.RunId, state.Revision);
        }

        private void LockInflight(StageOutcomeState state, string intent)
        {
            _inflightRunId = state.RunId;
            _inflightRevision = state.Revision;
            _inflightIntent = intent;
            _syncRemainingMs = FirstSyncMs;
            _pendingSyncId = null;
            bool hadBanner = _sendFailureBanner != null;
            _sendFailureBanner = null;
            BuildStageActions();
            RefreshHotkeySnapshot();
            if (hadBanner) FireBounds();
            FireAnimState();
            FireRepaint();
        }

        private StageHubPointerTarget BuildPointerSnapshot(HitInfo hit)
        {
            StageOutcomeState state = _stageOutcomeState;
            string actionId = hit.Kind switch
            {
                HitKind.StageAction when hit.Index >= 0 && hit.Index < _stageActions.Count => _stageActions[hit.Index].Intent,
                HitKind.ReturnOption => "confirm_return",
                HitKind.ReturnRefresh => "refresh_return",
                HitKind.ReturnLegacySelection => "select_return",
                HitKind.ReturnPagePrev => "previous_page",
                HitKind.ReturnPageNext => "next_page",
                _ => ""
            };
            string choiceId = hit.Kind == HitKind.ReturnOption && HasInlineReturnChoices
                && hit.Index >= 0 && hit.Index < _stageOutcomeState.ReturnOptions.Choices.Count
                ? _stageOutcomeState.ReturnOptions.Choices[hit.Index].Id
                : "";
            return new StageHubPointerTarget(
                hit.Kind,
                hit.Index,
                state?.RunId ?? "",
                state?.Revision ?? 0,
                actionId,
                state?.ReturnOptions?.Token ?? "",
                choiceId,
                _returnPage);
        }

        private void SetPointerDown(HitInfo hit)
        {
            _down = hit;
            _downSnapshot = hit.Kind == HitKind.None ? null : BuildPointerSnapshot(hit);
        }

        private void ClearPointerDown()
        {
            _down = NoHit();
            _downSnapshot = null;
        }

        private bool PointerDownMatches(HitInfo hit)
        {
            if (hit.Kind == HitKind.None || _downSnapshot == null || !SameHit(_down, hit)) return false;
            return Equals(_downSnapshot, BuildPointerSnapshot(hit));
        }

        private static HitInfo Hit(HitKind kind, int index) => new HitInfo { Kind = kind, Index = index };
        private static HitInfo NoHit() => new HitInfo { Kind = HitKind.None, Index = -1 };
        private static bool SameHit(HitInfo a, HitInfo b) => a.Kind == b.Kind && a.Index == b.Index;

        // ---- 几何辅助 ----

        private int ActionButtonWidthPx(int index, float scale)
        {
            if (index < 0 || index >= _stageActions.Count) return Px(64, scale);
            StageActionSpec spec = _stageActions[index];
            int baseW;
            // 固定普通胜利按钮宽度，旧档占键/遮挡/700ms 键帽变化均不能移动点击目标。
            if (IsOrdinaryVictory(_stageOutcomeState) && spec.Intent == "return_base")
                baseW = 112;
            else if (spec.IsPrimaryHotkey)
                baseW = spec.Label.Length >= 4 ? 112 : 96;
            else
                baseW = spec.Label.Length >= 4 ? 76 : 62;
            return Px(baseW, scale);
        }

        private Rectangle StageActionScreenRect(Rectangle bounds, float scale, int index)
        {
            if (index < 0 || index >= _stageActions.Count) return Rectangle.Empty;
            int headerH = ShowsDecisionCombatHeader ? Px(DecisionHeaderHeightBase, scale) : 0;
            int bodyTop = bounds.Top + headerH;
            int bodyH = Px(DecisionBodyHeightBase, scale);
            int btnH = Px(26, scale);
            int btnY = bodyTop + Math.Max(2, (bodyH - btnH) / 2);
            int gap = Px(5, scale);
            int padRight = Px(8, scale);

            int totalW = gap * Math.Max(0, _stageActions.Count - 1);
            for (int i = 0; i < _stageActions.Count; i++) totalW += ActionButtonWidthPx(i, scale);

            int x = bounds.Right - padRight - totalW;
            for (int i = 0; i < index; i++) x += ActionButtonWidthPx(i, scale) + gap;
            return new Rectangle(x, btnY, ActionButtonWidthPx(index, scale), btnH);
        }

        private Rectangle InlineReturnRowScreenRect(Rectangle bounds, float scale, int pageRowIndex)
        {
            int headerH = ShowsDecisionCombatHeader ? Px(DecisionHeaderHeightBase, scale) : 0;
            int listTop = bounds.Top + headerH + Px(DecisionBodyHeightBase + 2, scale);
            int padX = Px(8, scale);
            int rowH = Px(ReturnRowHeightBase, scale);
            return new Rectangle(bounds.Left + padX, listTop + pageRowIndex * rowH,
                Math.Max(1, bounds.Width - padX * 2), rowH - Px(2, scale));
        }

        private Rectangle InlineReturnFooterScreenRect(Rectangle bounds, float scale)
        {
            int headerH = ShowsDecisionCombatHeader ? Px(DecisionHeaderHeightBase, scale) : 0;
            int rowCount = CurrentInlineReturnPageRowCount();
            int footerTop = bounds.Top + headerH + Px(DecisionBodyHeightBase + 2, scale)
                + rowCount * Px(ReturnRowHeightBase, scale) + Px(2, scale);
            int padX = Px(8, scale);
            return new Rectangle(bounds.Left + padX, footerTop,
                Math.Max(1, bounds.Width - padX * 2), Px(ReturnFooterHeightBase, scale));
        }

        private Rectangle InlineReturnActionScreenRect(Rectangle bounds, float scale, int pageRowIndex)
        {
            Rectangle row = InlineReturnRowScreenRect(bounds, scale, pageRowIndex);
            int width = Math.Min(Px(64, scale), row.Width);
            return new Rectangle(row.Right - width, row.Top, width, row.Height);
        }

        // ---- NPC 头像加载缓存（与 RightContextWidget.StageReturn 同源） ----

        private Bitmap GetReturnPortrait(string npcName)
        {
            if (string.IsNullOrEmpty(npcName) || string.IsNullOrEmpty(_npcPortraitDirectory)
                || npcName.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) return null;
            if (_returnPortraits.TryGetValue(npcName, out Bitmap cached)) return cached;
            if (_returnPortraits.Count >= 128) return null;
            Bitmap bitmap = null;
            try
            {
                string path = Path.Combine(_npcPortraitDirectory, npcName + ".png");
                if (File.Exists(path))
                {
                    using var stream = File.OpenRead(path);
                    using var source = Image.FromStream(stream);
                    if (source.Width > 0 && source.Height > 0 && source.Width <= 2048 && source.Height <= 2048)
                    {
                        bitmap = new Bitmap(64, 64);
                        using var graphics = Graphics.FromImage(bitmap);
                        graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        graphics.DrawImage(source, new Rectangle(0, 0, 64, 64));
                    }
                }
            }
            catch { bitmap?.Dispose(); bitmap = null; }
            _returnPortraits[npcName] = bitmap;
            return bitmap;
        }

        private void DisposeReturnPortraits()
        {
            foreach (Bitmap bitmap in _returnPortraits.Values) bitmap?.Dispose();
            _returnPortraits.Clear();
        }

        // ---- 供单元测试用的内部观察器 ----
        internal string[] StageActionLabelsForTest
        {
            get
            {
                var labels = new string[_stageActions.Count];
                for (int i = 0; i < _stageActions.Count; i++) labels[i] = _stageActions[i].Label;
                return labels;
            }
        }
        internal bool StageActionEnabledForTest(int index) =>
            index >= 0 && index < _stageActions.Count && _stageActions[index].Enabled;
        internal Rectangle StageActionBoundsForTest(int index)
        {
            Rectangle b = ScreenBounds;
            if (b.IsEmpty) return Rectangle.Empty;
            float vpX, vpY, vpW, vpH;
            _mapper.CalcViewport(out vpX, out vpY, out vpW, out vpH);
            return StageActionScreenRect(b, GetScale(vpH), index);
        }
        internal int ReturnPageForTest => _returnPage;
        internal int TotalReturnPagesForTest => TotalInlineReturnPages();
        internal void ClickStageActionForTest(int index) => DispatchStageAction(index);
        internal Rectangle InlineReturnRowBoundsForTest(int rowIndex)
        {
            Rectangle b = ScreenBounds;
            if (b.IsEmpty) return Rectangle.Empty;
            float vpX, vpY, vpW, vpH;
            _mapper.CalcViewport(out vpX, out vpY, out vpW, out vpH);
            return InlineReturnRowScreenRect(b, GetScale(vpH), rowIndex);
        }
        internal Rectangle InlineReturnFooterBoundsForTest()
        {
            Rectangle b = ScreenBounds;
            if (b.IsEmpty) return Rectangle.Empty;
            float vpX, vpY, vpW, vpH;
            _mapper.CalcViewport(out vpX, out vpY, out vpW, out vpH);
            return InlineReturnFooterScreenRect(b, GetScale(vpH));
        }
        internal Rectangle InlineReturnActionBoundsForTest(int rowIndex)
        {
            Rectangle b = ScreenBounds;
            if (b.IsEmpty) return Rectangle.Empty;
            float vpX, vpY, vpW, vpH;
            _mapper.CalcViewport(out vpX, out vpY, out vpW, out vpH);
            return InlineReturnActionScreenRect(b, GetScale(vpH), rowIndex);
        }
    }
}
