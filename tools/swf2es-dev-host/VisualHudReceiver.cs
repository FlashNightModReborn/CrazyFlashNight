#nullable enable
using System;
using System.Drawing;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Threading;
using Microsoft.Win32.SafeHandles;

// Test-only handoff to the projector's existing DirectComposition tree. The
// surface reference has no write access. The window, input and save owners
// remain unchanged. Never wait for another process on the projector UI thread.
internal sealed class VisualHudReceiver : IDisposable
{
    const int Magic = 0x31445548;
    readonly MemoryMappedFile map;
    readonly MemoryMappedViewAccessor page;
    readonly Action<string> log;
    SafeFileHandle? reference;
    int epoch, serial, extent;
    bool disposed;

    internal VisualHudReceiver(string id, int parentPid, Action<string> log)
    {
        if (!Guid.TryParseExact(id, "N", out _)) throw new ArgumentException(nameof(id));
        this.log = log;
        map = MemoryMappedFile.CreateNew(@"Local\CF7Hud_" + id, 64);
        try
        {
            page = map.CreateViewAccessor(0, 64);
            page.Write(4, Environment.ProcessId);
            page.Write(8, parentPid);
            Thread.MemoryBarrier();
            page.Write(0, Magic);
        }
        catch
        {
            map.Dispose();
            throw;
        }
    }

    internal void Sync(VisualScene scene, Size client)
    {
        if (disposed) return;
        int nextEpoch = page.ReadInt32(12);
        if (nextEpoch == 0) return;
        if (nextEpoch != epoch)
        {
            if (nextEpoch != checked(epoch + 1)) throw new InvalidDataException("Unexpected HUD generation");
            Thread.MemoryBarrier();
            long raw = page.ReadInt64(16);
            if (raw <= 0 || (raw & 3) != 0 || page.ReadInt32(12) != nextEpoch)
                throw new InvalidDataException("Invalid HUD surface");
            if (extent != 0) scene.BindHud(IntPtr.Zero);
            reference?.Dispose();
            reference = new SafeFileHandle(new IntPtr(raw), ownsHandle: true);
            epoch = nextEpoch;
            extent = serial = 0;
            page.Write(40, 0);
            page.Write(44, 0);
            Thread.MemoryBarrier();
            page.Write(28, epoch);
            log($"event=dev_hud_layer state=accepted epoch={epoch}");
        }
        if (page.ReadInt32(48) == epoch)
        {
            if (reference != null)
            {
                if (extent != 0) scene.BindHud(IntPtr.Zero);
                reference.Dispose();
                reference = null;
                extent = 0;
                page.Write(40, 0);
                page.Write(44, 0);
                Thread.MemoryBarrier();
                page.Write(52, epoch);
                log($"event=dev_hud_layer state=retired epoch={epoch}");
            }
            return;
        }
        int request = page.ReadInt32(32);
        if (request == 0) return;
        Thread.MemoryBarrier();
        int wanted = page.ReadInt32(24);
        Thread.MemoryBarrier();
        if (page.ReadInt32(32) != request || page.ReadInt32(12) != epoch) return;
        // The guardian's committed rectangle must match physical client pixels.
        // Resizes and hidden/minimized periods cannot display stale HUD content.
        int next = (wanted & 65535) == client.Width && (wanted >> 16) == client.Height ? wanted : 0;
        if (serial == request && next == extent) return;
        page.Write(40, 0);
        Thread.MemoryBarrier();
        var lease = reference ?? throw new InvalidDataException("Missing HUD surface");
        scene.BindHud(next == 0 ? IntPtr.Zero : lease.DangerousGetHandle());
        GC.KeepAlive(lease);
        extent = next;
        serial = request;
        page.Write(44, extent);
        Thread.MemoryBarrier();
        page.Write(40, serial);
        log($"event=dev_hud_layer state={(next == 0 ? "hidden" : "submitted")} epoch={epoch} request={serial} size={next & 65535}x{next >> 16} client={client.Width}x{client.Height}");
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        page.Write(40, 0);
        reference?.Dispose();
        page.Dispose();
        map.Dispose();
    }
}
