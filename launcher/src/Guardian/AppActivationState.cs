using System;

namespace CF7Launcher.Guardian
{
    /// <summary>
    /// 保留 WM_ACTIVATEAPP 原始通知，并投影呈现与性能决策所需的会话前台及最小化状态。
    /// 当前会话归属可由既有前台观察对账；投影不广播激活事件，也不授予输入资格。
    /// UI 线程写入，呈现和帧处理线程读取。短暂失活期间沿用当前性能策略。
    /// </summary>
    public sealed class AppActivationState
    {
        /// <summary>
        /// WM_ACTIVATEAPP(false) 之后，仍视作激活的宽限窗口（毫秒）。
        /// 给呈现策略保留短暂通知窗口抢占前台时的稳定期。
        /// </summary>
        private const int DEACTIVATE_DEBOUNCE_MS = 200;

        // 最近一次 WM_ACTIVATEAPP 的原始值；真实前台采样不得改写它。
        private volatile bool _rawActive = true;
        private volatile bool _presentationActive = true;
        private volatile bool _minimized;
        // 当前连续失活区间的起点；重复 false 不得重启性能宽限窗口。
        private volatile int _deactivateTick;

        /// <summary>
        /// 呈现是否仍按前台处理（已去抖）。连续失活开始后 DEACTIVATE_DEBOUNCE_MS
        /// 毫秒内仍返回 true；此值绝不是业务输入资格。
        /// </summary>
        public bool IsAppActive
        {
            get
            {
                if (_presentationActive) return true;
                return IsAppActiveAt(Environment.TickCount);
            }
        }

        /// <summary>窗口是否处于最小化状态。</summary>
        public bool IsMinimized { get { return _minimized; } }

        /// <summary>最近一次原始进程激活通知，不由呈现对账伪造。</summary>
        public bool RawAppActive { get { return _rawActive; } }

        /// <summary>
        /// WM_ACTIVATEAPP 处理入口。active = (wParam != 0)：true 表示本进程被激活。
        /// 由 GuardianForm.WndProc 在 UI 线程调用。
        /// </summary>
        public void OnActivateApp(bool active)
        {
            OnActivateApp(active, Environment.TickCount);
        }

        internal void OnActivateApp(bool active, int nowTick)
        {
            _rawActive = active;
            SetPresentationActive(active, nowTick);
        }

        /// <summary>
        /// UI 线程上的既有前台观察入口，仅投影当前真实会话归属。
        /// false 包括外部及 NULL；不得传业务 grant、性能去抖值或推测的激活结果。
        /// </summary>
        public void ObserveSessionForeground(bool foreground)
        {
            ObserveSessionForeground(foreground, Environment.TickCount);
        }

        internal void ObserveSessionForeground(bool foreground, int nowTick)
        {
            SetPresentationActive(foreground, nowTick);
        }

        private void SetPresentationActive(bool active, int nowTick)
        {
            if (active) _presentationActive = true;
            else if (_presentationActive)
            {
                // 先记 tick 再发布 false，保证跨线程读者看到对应区间的起点。
                _deactivateTick = nowTick;
                _presentationActive = false;
            }
        }

        internal bool IsAppActiveAt(int nowTick)
        {
            if (_presentationActive) return true;
            // unchecked 减法处理 TickCount 49 天溢出。
            int elapsed = unchecked(nowTick - _deactivateTick);
            return elapsed >= 0 && elapsed < DEACTIVATE_DEBOUNCE_MS;
        }

        /// <summary>
        /// WM_SIZE 处理入口。minimized = (wParam == SIZE_MINIMIZED)。
        /// 由 GuardianForm.WndProc 在 UI 线程调用。
        /// </summary>
        public void OnMinimizeChanged(bool minimized)
        {
            _minimized = minimized;
        }
    }
}
