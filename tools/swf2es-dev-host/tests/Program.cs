// dotnet run --project tools/swf2es-dev-host/tests/HostChecks.csproj
// Console-only checks. The movie paths below are synthetic and need not exist.
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;

if (!OperatingSystem.IsWindows()) throw new PlatformNotSupportedException("Windows path checks require Windows.");
int checks = 0;
void Check(bool passed, string name)
{
    if (!passed) throw new InvalidOperationException(name);
    checks++;
}
void Reject<T>(Action attempt, string name) where T : Exception
{
    try { attempt(); }
    catch (T) { checks++; return; }
    throw new InvalidOperationException(name);
}

Check(ProjectorSession.MatchesPlayer(JsonSerializer.SerializeToElement(
    new { playerVersion = ProjectorSession.PlayerVersion })), "matching player");
string foreign = ProjectorSession.PlayerVersion == "0.1.75" ? "0.1.78" : "0.1.75";
Check(!ProjectorSession.MatchesPlayer(JsonSerializer.SerializeToElement(new { playerVersion = foreign })), "mixed player");
Check(!ProjectorSession.MatchesPlayer(JsonSerializer.SerializeToElement(new { playerVersion = 75 })), "numeric version");
Check(!ProjectorSession.MatchesPlayer(JsonSerializer.SerializeToElement(new { })), "missing version");

var earlyStop = new MovieAdmission();
Check(!earlyStop.TryCancel(false, true, true), "no stop event");
Check(!earlyStop.TryCancel(true, false, true), "orphan is not a clean cancellation");
Check(!earlyStop.TryCancel(true, true, false), "storage activity requires an acknowledgement");
Check(earlyStop.TryCancel(true, true, true) && earlyStop.Cancelled, "stop before admission");
Check(!earlyStop.TryGrant(), "late ready cannot start a cancelled movie");
var grantedMovie = new MovieAdmission();
Check(grantedMovie.TryGrant() && !grantedMovie.TryGrant(), "one grant per document");
Check(!grantedMovie.TryCancel(true, true, true), "grant requires final ack even before first draw");
var failedMovie = new MovieAdmission();
failedMovie.Fail();
Check(!failedMovie.TryGrant() && !failedMovie.TryCancel(true, true, true), "error cannot become clean stop");
earlyStop.Fail();
Check(!earlyStop.Cancelled, "later error dominates early cancellation");

void Storage(string root)
{
    const string prefix = "/C:/resources/" + ProjectorSession.Movie + "/";
    const string slot = prefix + "offline-test";
    string movie = Path.Combine(root, "synthetic", ProjectorSession.Movie);
    string state = Path.Combine(root, "profile");
    var store = new DevStorage(state, movie);
    string sol = Path.Combine(state, "SharedObjects", "SWF2ES71", "localhost",
        movie[Path.GetPathRoot(movie)!.Length..], "offline-test.sol");
    Check(store.Resolve(slot) == sol && store.Read(slot) == "", "main slot layout and initial absence");
    byte[] bytes = [0, 0xff, 0, 1, 2, 3, 0x80];
    string encoded = Convert.ToBase64String(bytes);
    Check(store.Write(slot, encoded) && File.ReadAllBytes(sol).SequenceEqual(bytes), "exact binary write");
    var reopened = new DevStorage(state, movie);
    Check(reopened.Read(slot) == encoded, "read after reopening");
    Reject<FormatException>(() => reopened.Write(slot, "#"), "bad base64 accepted");
    Check(store.Read(slot) == encoded, "bad write changed the slot");
    Check(new DevStorage(Path.Combine(root, "profile2"), movie).Read(slot) == "", "profile isolation");
    Check(new DevStorage(state, Path.Combine(root, "alt", ProjectorSession.Movie)).Read(slot) == "", "movie isolation");
    Reject<ArgumentException>(() => store.Read(""), "empty key accepted");
    Reject<ArgumentException>(() => store.Remove(new string('x', 1025)), "oversized key accepted");
    Reject<IOException>(() => Disk.EnsureDirectory(state, Path.Combine(state, "..", "profile2", "bad")),
        "sibling-prefix escape accepted");
    var hidden = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    foreach (string key in new[] { "other/offline-test", prefix + "../outside", prefix + @"..\outside",
        prefix + "NUL", prefix + "con", prefix + "a:b", prefix + "offline-test.sol" })
    {
        string path = store.Resolve(key);
        Check(Path.GetDirectoryName(path) == Path.Combine(state, "other-objects")
            && Path.GetExtension(path) == ".bin" && hidden.Add(path), "ambiguous auxiliary path");
        Check(store.Write(key, "") && reopened.Read(key) == "-" && reopened.Remove(key)
            && store.Read(key) == "", "empty marker differs from absence");
    }
    Check(store.Read(slot) == encoded, "auxiliary object touched main slot");
    Check(store.Write(slot, "AQ==") && reopened.Read(slot) == "AQ==", "replace main slot");
    Check(!Directory.EnumerateFiles(state, "*.pending", SearchOption.AllDirectories).Any(), "leftover pending file");
    Check(reopened.Remove(slot) && store.Read(slot) == "", "remove main slot");
}

void StorageReceipts(string root)
{
    const string slot = "/C:/resources/" + ProjectorSession.Movie + "/probe";
    string movie = Path.Combine(root, "synthetic", ProjectorSession.Movie);
    var events = new List<string>();
    DevStorage Open() => new(Path.Combine(root, "synthetic-receipts"), movie, row =>
    {
        events.Add(row);
        Console.WriteLine(row);
    });

    Console.WriteLine("case=slow_install");
    var slow = Open();
    slow.Probe = (_, path) =>
    {
        Check(File.Exists(path + ".intent") && events.Count == 0, "ack before readback");
        Reject<IOException>(() => Open().Write(slot, "CQ=="), "competing writer admitted");
        Thread.Sleep(2100); // Longer than the old parent's kill deadline.
    };
    long started = Environment.TickCount64;
    Check(slow.Write(slot, "AQ==") && Environment.TickCount64 - started >= 2000
        && slow.Errors == 0 && Open().Read(slot) == "AQ==" && events[^1].Contains("result=verified"),
        "slow disk receipt");
    string sol = slow.Resolve(slot);
    Check(!File.Exists(sol + ".intent"), "verified install left fenced");
    slow.Probe = (_, _) => throw new InvalidOperationException("no-op reinstalled");
    Check(slow.Write(slot, "AQ==") && events[^1].Contains("result=unchanged"), "identical write replayed");

    Console.WriteLine("case=stale_same_timestamp");
    var stale = Open();
    Check(stale.Read(slot) == "AQ==", "fixture not read");
    var stamp = File.GetLastWriteTimeUtc(sol);
    Check(Open().Write(slot, "Ag=="), "newer write failed");
    File.SetLastWriteTimeUtc(sol, stamp);
    Reject<IOException>(() => stale.Write(slot, "Aw=="), "stale writer replaced newer bytes");
    Check(events[^1].Contains("result=conflict"), "conflict receipt missing");
    Reject<IOException>(() => stale.Remove(slot), "stale delete after conflict");
    Check(Open().Read(slot) == "Ag==" && !File.Exists(sol + ".intent"), "newer bytes lost");

    Console.WriteLine("case=locked_before_install");
    using (var held = new FileStream(sol, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        Reject<IOException>(() => Open().Write(slot, "CQ=="), "locked slot overwritten");
    Check(Open().Read(slot) == "Ag==" && !File.Exists(sol + ".intent"), "locked slot changed");

    Console.WriteLine("case=unknown_after_install");
    var unknown = Open();
    unknown.Probe = (_, _) => throw new IOException("lost before verification");
    Reject<IOException>(() => unknown.Write(slot, "Aw=="), "lost outcome acknowledged");
    Check(events[^1].Contains("result=unknown") && unknown.Errors == 1 && File.Exists(sol + ".intent"),
        "unknown not fenced");
    Reject<IOException>(() => unknown.Write(slot, "BA=="), "same instance replayed");
    Reject<IOException>(() => Open().Remove(slot), "reopened remove allowed");
    Reject<IOException>(() => Open().Read(slot), "unresolved state treated as absent");
    Reject<IOException>(() => Open().Write(slot, "BA=="), "reopened write replayed");
    Check(File.ReadAllBytes(sol).SequenceEqual(new byte[] {3}), "unverified bytes changed");

    Console.WriteLine("case=readback_mismatch");
    var mismatch = Open();
    mismatch.Probe = (_, path) => File.WriteAllBytes(path, [7]);
    Reject<IOException>(() => mismatch.Write(slot + "2", "BQ=="), "mismatch acknowledged");
    Check(events[^1].Contains("result=unknown") && Open().Write(slot + "3", "Bw=="),
        "independent slot blocked");
    Console.WriteLine("case=unconfirmed_remove");
    unknown = Open();
    unknown.Probe = (_, _) => throw new IOException("lost after delete");
    Reject<IOException>(() => unknown.Remove(slot + "3"), "lost delete acknowledged");
    Reject<IOException>(() => Open().Write(slot + "3", "Bg=="), "unresolved delete overwritten");
    Check(!File.Exists(unknown.Resolve(slot + "3")) && File.Exists(unknown.Resolve(slot + "3") + ".intent"),
        "unknown delete evidence lost");
}

void Assets()
{
    foreach (string path in new[] { ProjectorSession.Movie, "config/WeatherSystemConfig.xml",
        "flashswf/demo.swf", "data/test.json", "xml/示例.xml", "sounds/sample.mp3", "scripts/sample.txt" })
        Check(ProjectorSession.IsAsset(path), "blocked " + path);
    foreach (string path in new[] { "", "other.swf", "config/unrelated.xml", "data/rag/test.json",
        "DATA/RAG/private.xml", "data/.hidden.json", "../data/test.json", "data/../private.txt",
        "data//empty.xml", "data/bad./file.txt", @"data\test.json", "data/a:b.txt", "data/script.js",
        "data/slot.sol", "scripts/test.json", "tmp/swf2es-dev/profile/data.xml", "https://example.invalid/demo.swf" })
        Check(!ProjectorSession.IsAsset(path), "admitted " + path);
}

async Task Loopback()
{
    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
    var token = timeout.Token;
    using var server = new TcpListener(IPAddress.Loopback, 0);
    server.Start(1);
    using var link = new SocketLink(37);
    var opened = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
    var events = new List<string>();
    using var received = new MemoryStream();
    var run = link.Run(((IPEndPoint)server.LocalEndpoint).Port, message =>
    {
        var row = JsonSerializer.SerializeToElement(message);
        if (row.GetProperty("id").GetInt32() != 37) throw new InvalidOperationException("wrong socket id");
        string type = row.GetProperty("type").GetString()!;
        events.Add(type);
        if (type == "socket-open") opened.TrySetResult();
        if (type == "socket-data") received.Write(row.GetProperty("data").GetBytesFromBase64());
    }, _ => { });
    using var peer = await server.AcceptTcpClientAsync(token);
    await opened.Task.WaitAsync(token);
    var stream = peer.GetStream();
    // TCP has no message boundaries. Split a UTF-8 character and keep adjacent NULs intact.
    byte[] request = Encoding.UTF8.GetBytes("<a>测</a>\0\0<b/>\0");
    link.Send(request[..4]);
    link.Send(request[4..]);
    byte[] actual = new byte[request.Length];
    await stream.ReadExactlyAsync(actual, token);
    Check(actual.SequenceEqual(request), "outgoing bytes or order changed");
    byte[] reply = Encoding.UTF8.GetBytes("<b>回" + new string('x', 70000) + "</b>\0<c/>\0");
    await stream.WriteAsync(reply.AsMemory(0, 4), token);
    await stream.WriteAsync(reply.AsMemory(4), token);
    peer.Client.Shutdown(SocketShutdown.Send);
    await run.WaitAsync(token);
    Check(received.ToArray().SequenceEqual(reply), "incoming stream changed across reads");
    Check(events.Count >= 4 && events[0] == "socket-open" && events[^1] == "socket-close"
        && events.Skip(1).SkipLast(1).All(x => x == "socket-data"), "invalid socket event order");
    Reject<IOException>(() => link.Send(request), "send after close accepted");
}

string home = Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory);
string scratch = Path.Combine(home, "synthetic-" + Guid.NewGuid().ToString("N"));
Disk.EnsureDirectory(home, scratch);
try
{
    Storage(scratch);
    StorageReceipts(scratch);
    Assets();
    await Loopback();
    Console.WriteLine($"PASS {checks} checks (isolated storage, asset admission, loopback TCP)");
}
finally
{
    Disk.CheckPath(scratch);
    Directory.Delete(scratch, recursive: true);
}
