using System;
using CF7Launcher.Config;

namespace CF7Launcher.Guardian
{
    public partial class GameLaunchFlow
    {
        // Idle admission and the complete quota write share the existing launch
        // transition lock. No process can enter Spawning between them. UI replies
        // remain in the caller after this lock is released.
        internal bool TrySetFlashStorageLimit(double limitKb, out FlashLocalStorageStatus status,
            string roamingAppData = null, Action<string, byte[]> writeForTests = null)
        {
            lock (_stateLock)
            {
                status = null;
                if (_state != State.Idle) return false;
                status = FlashLocalStorageSettings.SetLocalLimitKb(limitKb, roamingAppData, writeForTests);
                return true;
            }
        }
    }
}
