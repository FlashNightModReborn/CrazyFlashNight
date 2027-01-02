using System;
using System.Buffers.Binary;
using System.IO.Pipes;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

// An isolated named pipe and synthetic JS responses; no player, browser,
// interactive window, storage, or physical input.
internal static class GpuRootChecks
{
    internal static void Run()
    {
        using var ui = new Control();
        _ = ui.Handle;
        PointerReceiver server = null;
        int pid = Environment.ProcessId;
        void Post(string raw)
        {
            using var doc = JsonDocument.Parse(raw);
            var id = doc.RootElement.GetProperty("id").GetString();
            server.TryHandleAck(JsonSerializer.Serialize(new { type="cf7-pointer-ack", id="old", ok=true,
                pts=long.MaxValue, width=800, height=450 }));
            if (id == "bad") server.TryHandleAck(JsonSerializer.Serialize(new { type="cf7-pointer-ack", id,
                ok=true, pts=200, width=800, height=800 }));
            else if (id == "missing") server.TryHandleAck(JsonSerializer.Serialize(new { type="cf7-pointer-ack", id, ok=true }));
            else if (id != "timeout") server.TryHandleAck(JsonSerializer.Serialize(new { type="cf7-pointer-ack", id,
                ok=true, pts=id=="next"?102L:101L, width=1600, height=900 }));
        }
        using var service = server = new PointerReceiver(ui, pid, Post, true);
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var token = limit.Token;
        async Task Check()
        {
            using var client = new NamedPipeClientStream(".", $"CF7.DevPointer.{pid}.{pid}",
                PipeDirection.InOut, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
            await client.ConnectAsync(5000,token);
            async Task Exchange(string op, string id, byte status, long pts=0)
            {
                byte[] payload = JsonSerializer.SerializeToUtf8Bytes(new { type="cf7-pointer", id, op,
                    width=1600, height=900, renderHeight=900 });
                byte[] packet = new byte[4+payload.Length];
                BinaryPrimitives.WriteInt32LittleEndian(packet,payload.Length);
                payload.CopyTo(packet,4);
                await client.WriteAsync(packet,token);
                byte[] response = new byte[op=="paint"?17:1];
                await client.ReadExactlyAsync(response,token);
                if (response[0]!=status || (op=="paint" &&
                    (BinaryPrimitives.ReadInt64LittleEndian(response.AsSpan(1))!=pts ||
                     BinaryPrimitives.ReadInt32LittleEndian(response.AsSpan(9))!=(pts>0?1600:0) ||
                     BinaryPrimitives.ReadInt32LittleEndian(response.AsSpan(13))!=(pts>0?900:0))))
                    throw new Exception("Unexpected GPU control response: "+id);
            }
            await Exchange("cancel","start",1);
            await Exchange("input","edge",1);
            await Exchange("paint","first",1,101);
            await Exchange("paint","duplicate",0);
            await Exchange("cancel","reset",1);
            await Exchange("paint","bad",0);
            await Exchange("cancel","reset2",1);
            await Exchange("paint","missing",0);
            await Exchange("cancel","reset3",1);
            await Exchange("paint","timeout",2);
            await Exchange("cancel","reset4",1);
            await Exchange("paint","next",1,102);
            await Exchange("input","exit",1);
        }
        var test = Task.Run(Check);
        while (!test.IsCompleted) { Application.DoEvents(); Thread.Sleep(2); }
        test.GetAwaiter().GetResult();
        Console.WriteLine("PASS GPU root pipe: 17-byte ordered paint, stale/malformed/late rejection, cancel and input");
    }
}
