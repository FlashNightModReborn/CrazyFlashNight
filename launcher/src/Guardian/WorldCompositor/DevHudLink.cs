using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32.SafeHandles;

namespace CF7Launcher.Guardian.WorldCompositor
{
    // The optional visual developer route owns the full-access composition
    // surface. Only a read-only display reference goes to our own projector.
    // No frame bytes, web input, or game state are exchanged through this page.
    internal sealed class DevHudLink : IDisposable
    {
        const int Magic = 0x31445548; // HUD1
        const uint CompositionRead = 1;
        const uint CompositionAllAccess = 3;
        readonly MemoryMappedFile map;
        readonly MemoryMappedViewAccessor page;
        readonly int epoch;
        int request, extent;
        bool closed;
        internal SafeFileHandle Surface { get; }

        [DllImport("dcomp.dll", ExactSpelling = true)]
        static extern int DCompositionCreateSurfaceHandle(uint access, IntPtr attributes, out SafeFileHandle handle);
        [DllImport("kernel32.dll", ExactSpelling = true, SetLastError = true)]
        static extern bool DuplicateHandle(IntPtr local, SafeFileHandle source, SafeProcessHandle target,
            out IntPtr remote, uint access, bool inherit, uint options);
        [DllImport("kernel32.dll", ExactSpelling = true)]
        static extern IntPtr GetCurrentProcess();

        internal static bool Enabled => Config.DevSwfBackend.DirectVisual &&
            Environment.GetEnvironmentVariable("CF7_DEV_VISUAL_HUD") == "1";

        // A previous controller may still have an in-flight reference on the
        // same projector. Yield to the next UI tick instead of overwriting it.
        internal static bool HandoffPending()
        {
            if (!Enabled) return false;
            if (!Config.DevSwfBackend.InternalDrs)
                throw new InvalidOperationException("Shared HUD requires stable client geometry");
            string id = Config.DevSwfBackend.TextureId;
            if (!Guid.TryParseExact(id, "N", out _)) throw new InvalidOperationException("Missing visual session");
            using var file = MemoryMappedFile.OpenExisting(@"Local\CF7Hud_" + id, MemoryMappedFileRights.Read);
            using var p = file.CreateViewAccessor(0, 64, MemoryMappedFileAccess.Read);
            int last = p.ReadInt32(12);
            return last != p.ReadInt32(28) || last != p.ReadInt32(52);
        }

        internal static DevHudLink Open(uint pid)
        {
            if (!Enabled) return null;
            string id = Config.DevSwfBackend.TextureId;
            if (!Guid.TryParseExact(id, "N", out _)) throw new InvalidOperationException("Missing visual session");
            using var child = Process.GetProcessById(checked((int)pid));
            if (child.HasExited || !string.Equals(child.MainModule?.FileName, Config.DevSwfBackend.Projector,
                    StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("Invalid visual host");
            return new DevHudLink(child, id);
        }

        DevHudLink(Process child, string id)
        {
            map = MemoryMappedFile.OpenExisting(@"Local\CF7Hud_" + id, MemoryMappedFileRights.ReadWrite);
            try
            {
                page = map.CreateViewAccessor(0, 64);
                if (page.ReadInt32(0) != Magic || page.ReadInt32(4) != child.Id || page.ReadInt32(8) != Environment.ProcessId)
                    throw new InvalidDataException("Unbound visual host");
                int prior = page.ReadInt32(12);
                if (prior != page.ReadInt32(28) || prior != page.ReadInt32(52) || prior < 0 || prior == int.MaxValue)
                    throw new InvalidDataException("HUD handle handoff pending");
                epoch = prior + 1;
                Marshal.ThrowExceptionForHR(DCompositionCreateSurfaceHandle(CompositionAllAccess, IntPtr.Zero, out var created));
                Surface = created;
                // CreateSurfaceFromHandle needs read access. A zero-access
                // duplicate gave E_ACCESSDENIED in the production scene test.
                // No inheritance, no write rights and no DUPLICATE_SAME_ACCESS.
                if (!DuplicateHandle(GetCurrentProcess(), Surface, child.SafeHandle, out var remote, CompositionRead, false, 0))
                    throw new Win32Exception(Marshal.GetLastWin32Error());
                page.Write(24, 0);
                page.Write(16, remote.ToInt64());
                page.Write(32, 0);
                Thread.MemoryBarrier();
                page.Write(12, epoch);
                LogManager.Log("event=dev_hud_link state=offered epoch=" + epoch);
            }
            catch
            {
                Surface?.Dispose();
                page?.Dispose();
                map.Dispose();
                throw;
            }
        }

        internal bool Reveal(Size size)
        {
            if (closed || size.Width is < 1 or > 16384 || size.Height is < 1 or > 16384) return false;
            int next = size.Width | (size.Height << 16);
            if (extent != next) Publish(next);
            if (page.ReadInt32(28) != epoch || page.ReadInt32(40) != request) return false;
            Thread.MemoryBarrier();
            return page.ReadInt32(44) == next;
        }

        internal void Hide()
        {
            if (!closed && extent != 0) Publish(0);
        }

        // A repeated extent after a panel transition needs a fresh commit
        // receipt. Invalidate the serial before publishing the new extent.
        void Publish(int value)
        {
            request = checked(request + 1);
            page.Write(32, 0);
            Thread.MemoryBarrier();
            page.Write(24, value);
            extent = value;
            Thread.MemoryBarrier();
            page.Write(32, request);
            LogManager.Log("event=dev_hud_link state=" + (value == 0 ? "hide" : "show") +
                " epoch=" + epoch + " request=" + request + " size=" + (value & 65535) + "x" + (value >> 16));
        }

        public void Dispose()
        {
            if (closed) return;
            Hide();
            closed = true;
            Thread.MemoryBarrier();
            page.Write(48, epoch);
            Surface.Dispose();
            page.Dispose();
            map.Dispose();
        }
    }
}
