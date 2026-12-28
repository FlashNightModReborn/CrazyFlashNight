using System;
using System.Diagnostics;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Threading;

// Visual hosting publishes no pixels. This seqlock is a draw submission receipt,
// not a scanout timestamp. Native still checks the viewport and input fence.
internal sealed class VisualFrameSignal : IDisposable
{
    readonly MemoryMappedFile file;
    readonly MemoryMappedViewAccessor page;
    uint serial, generation;
    int previousW, previousH;
    public VisualFrameSignal(string id)
    {
        if (!Guid.TryParseExact(id, "N", out _)) throw new ArgumentException(nameof(id));
        file = MemoryMappedFile.CreateNew(@"Local\CF7Tex_" + id, 4096);
        page = file.CreateViewAccessor();
    }
    public void Publish(int width, int height)
    {
        if (width is < 1 or > 8192 || height is < 1 or > 8192 || Math.Abs(width * 9 - height * 16) > 16)
            throw new InvalidDataException("Invalid visual canvas extent");
        if (width != previousW || height != previousH)
        {
            previousW = width;
            previousH = height;
            generation++;
        }
        // Offset 20 holds the publication sequence. Zero means unavailable.
        page.Write(20, 0u);
        Thread.MemoryBarrier();
        page.Write(0, 0x37465653u);
        page.Write(4, generation);
        page.Write(8, width);
        page.Write(12, height);
        page.Write(24, Stopwatch.GetTimestamp());
        if (++serial == 0) serial++;
        Thread.MemoryBarrier();
        page.Write(20, serial);
    }
    public void Dispose()
    {
        page.Write(20, 0u);
        page.Dispose();
        file.Dispose();
    }
}
