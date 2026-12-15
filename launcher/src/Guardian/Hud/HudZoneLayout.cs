using System;

namespace CF7Launcher.Guardian.Hud
{
    /// <summary>
    /// 上层 Native HUD 分区仲裁（ADR-2026-11-05 D4/D5，经 ADR-2026-12-10 R2/R3 修订）。
    ///
    /// 全部数值为 1024×576 设计坐标，UI 线程读写。分区：
    /// - TL 状态列：聚焦目标 → 友军名单；静态预算保证最坏情况不越过 BL 事件卡保留区。
    /// - BL 事件流：结构化事件卡（Loot，底边 460 向上）→ fallback 消息（其上方，动态让位）。
    /// - TC 刘海区：刘海折叠顶条 → 关卡中枢（按需）→ 刘海信息行 → 玩家操作回执 → Combo；
    ///   刘海展开工具栏／子菜单／图表作为浮层覆盖，不参与纵向推挤。
    ///
    /// widget 只上报自身占用并订阅 <see cref="Changed"/>；位置由本类的纯函数给出。
    /// </summary>
    public static class HudZoneLayout
    {
        public const float LeftColumnX = 5f;
        /// <summary>左列右界 = 最宽刘海左侧安全线（与 PlayerHudBuffLayout.SafeRight 同源）。</summary>
        public const float LeftColumnRight = (1024 - RightHudLayout.PreferredNotchMaxWidthBase) / 2f
            - RightHudLayout.NotchRightGapBase;
        public const float ZoneGap = 6f;

        public const float EventBottomY = 460f;
        public const float EventCardHeight = 26f;
        public const float EventCardGap = 3f;
        public const float EventPendingRowHeight = 15f;
        public const int EventMaxCards = 5;
        /// <summary>BL 结构化事件卡最坏占用（5 卡 + 待显示行）。</summary>
        public const float EventCardsReserveHeight = EventMaxCards * (EventCardHeight + EventCardGap) + EventPendingRowHeight;
        /// <summary>TL 状态列最坏底边上限：不得进入 BL 事件卡保留区。</summary>
        public const float TopLeftMaxBottom = EventBottomY - EventCardsReserveHeight - ZoneGap;

        public const float ComboGap = 2f;
        public const float TopCenterRowGap = 2f;
        /// <summary>Combo 最大宽度不超过刘海安全上限，避免侵入 TL 列与 TR 动作行。</summary>
        public const float ComboMaxWidth = RightHudLayout.PreferredNotchMaxWidthBase;

        private static float _topLeftBottom, _focusBottom, _allyBottom;
        private static float _eventCardsTop = EventBottomY;
        private static float _notchStableBottom = NativeHudTheme.TopBarHeightBase;
        private static float _stageHubBottom;
        private static float _notchInfoRowsBottom;
        private static bool _receiptVisible;

        /// <summary>任一分区上报值变化时触发（UI 线程）。</summary>
        public static event EventHandler Changed;

        public static float TopLeftBottom { get { return _topLeftBottom; } }
        public static float EventCardsTop { get { return _eventCardsTop; } }
        public static float NotchStableBottom { get { return _notchStableBottom; } }
        public static float StageHubBottom { get { return _stageHubBottom; } }
        public static float NotchInfoRowsBottom { get { return _notchInfoRowsBottom; } }

        public static void ReportTopLeftBottom(float bottom)
        {
            _focusBottom = Math.Max(0f, bottom);
            Set(ref _topLeftBottom, Math.Max(_focusBottom, _allyBottom));
        }

        internal static void ReportAllyBottom(float bottom)
        {
            _allyBottom = Math.Max(0f, bottom);
            Set(ref _topLeftBottom, Math.Max(_focusBottom, _allyBottom));
        }

        public static void ReportEventCardsTop(float top)
        {
            Set(ref _eventCardsTop, Math.Max(0f, Math.Min(EventBottomY, top)));
        }

        public static void ReportNotchStableBottom(float bottom)
        {
            Set(ref _notchStableBottom, Math.Max(NativeHudTheme.TopBarHeightBase, bottom));
        }

        public static void ReportStageHubBottom(float bottom)
        {
            Set(ref _stageHubBottom, Math.Max(0f, bottom));
        }

        public static void ReportNotchInfoRowsBottom(float bottom)
        {
            Set(ref _notchInfoRowsBottom, Math.Max(0f, bottom));
        }

        /// <summary>
        /// fallback 消息区域：下沿紧贴事件卡上方（无卡时贴 460），上沿让位 TL 状态列。
        /// 返回的 bottom 可能小于 top，表示当前没有可用空间（消息整体隐藏，不覆盖状态列）。
        /// </summary>
        public static void FallbackRegion(float topLeftBottom, float eventCardsTop, out float top, out float bottom)
        {
            bool hasCards = eventCardsTop < EventBottomY - 0.5f;
            bottom = hasCards ? eventCardsTop - ZoneGap : EventBottomY;
            top = topLeftBottom > 0.5f ? topLeftBottom + ZoneGap : ZoneGap;
        }

        public static void CurrentFallbackRegion(out float top, out float bottom)
        {
            FallbackRegion(_topLeftBottom, _eventCardsTop, out top, out bottom);
        }

        /// <summary>关卡中枢顶边：紧贴折叠刘海下沿。</summary>
        public static float StageHubTop()
        {
            return Math.Max(NativeHudTheme.TopBarHeightBase, _notchStableBottom) + TopCenterRowGap;
        }

        /// <summary>独立刘海信息行顶边：紧随关卡中枢（中枢隐藏时紧随刘海）。</summary>
        public static float NotchInfoRowsTop()
        {
            float above = Math.Max(Math.Max(NativeHudTheme.TopBarHeightBase, _notchStableBottom), _stageHubBottom);
            return above + TopCenterRowGap;
        }

        /// <summary>玩家操作回执（PlayerHudReceiptWidget）顶边：排在中枢与信息行下方。</summary>
        public static float ReceiptTop()
        {
            float above = Math.Max(NativeHudTheme.TopBarHeightBase, _notchStableBottom);
            above = Math.Max(above, _stageHubBottom);
            above = Math.Max(above, _notchInfoRowsBottom);
            return above + ComboGap;
        }

        public static float ComboTop(float notchStableBottom)
        {
            return Math.Max(NativeHudTheme.TopBarHeightBase, notchStableBottom) + ComboGap;
        }

        public static float CurrentComboTop()
        {
            return ReceiptTop() + (_receiptVisible ? 22f : 0f);
        }

        internal static void ReportReceiptVisible(bool visible)
        {
            if (_receiptVisible == visible) return;
            _receiptVisible = visible;
            Changed?.Invoke(null, EventArgs.Empty);
        }

        /// <summary>BL 事件卡顶边（设计坐标）。</summary>
        public static float EventCardsTopFor(int activeCards, bool hasPendingRow)
        {
            if (activeCards <= 0) return EventBottomY;
            float h = activeCards * (EventCardHeight + EventCardGap) + (hasPendingRow ? EventPendingRowHeight : 0f);
            return EventBottomY - h;
        }

        internal static void ResetForTests()
        {
            _topLeftBottom = _focusBottom = _allyBottom = 0f;
            _eventCardsTop = EventBottomY;
            _notchStableBottom = NativeHudTheme.TopBarHeightBase;
            _stageHubBottom = 0f;
            _notchInfoRowsBottom = 0f;
            _receiptVisible = false;
            Changed = null;
        }

        private static void Set(ref float field, float value)
        {
            if (Math.Abs(field - value) < 0.25f) return;
            field = value;
            EventHandler h = Changed;
            if (h != null) h(null, EventArgs.Empty);
        }
    }
}
