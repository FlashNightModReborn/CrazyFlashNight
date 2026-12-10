using System;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian.WorldCompositor;

// One geometry operation owns one PauseManager claim. Transport failure leaves
// the intent pending; only an exact frame-bound ACK confirms AS2 applied it.
internal sealed class CaptureRecoveryPause(Func<int> connection,Func<string,int,bool> send)
{
    private readonly string _run=Guid.NewGuid().ToString("N");
    private long _operation;
    private Request _request;
    private bool _acknowledged;
    private double _retryAt;
    private int _loggedConnection;

    internal object Diagnostics() => new { run=_run, request=_request, acknowledged=_acknowledged };
    internal bool AwaitsHoldAck => _request?.Hold==true && !_acknowledged;
    internal int CurrentConnection => connection();

    private sealed record Request(int Connection,long Scene,string Source,long Embed,long Operation,int Revision,bool Hold);

    internal void Hold(long scene,IntPtr flash,long embed,double now)
    {
        int epoch=connection();
        if(epoch<=0 || scene<=0 || flash==IntPtr.Zero) return;
        string source=flash.ToString("X");
        if(_request==null || _request.Connection!=epoch || _request.Scene!=scene || _request.Source!=source
            || _request.Embed!=embed || !_request.Hold) {
            Set(new Request(epoch,scene,source,embed,++_operation,1,true));
        }
        Pump(now);
    }

    internal void ReleaseOwned(double now)
    {
        if(_request==null || !_request.Hold) return;
        int epoch=connection();
        // Only this object's exact run/operation/source/scene claim is retired.
        // A scene transition does not authorize releasing another owner's pause,
        // and must not strand our historical claim by substituting the new scene.
        Set(_request with { Connection=Math.Max(epoch,_request.Connection), Revision=2, Hold=false });
        Pump(now);
    }

    private void Set(Request request)
    {
        _request=request;
        _acknowledged=false;
        _retryAt=0;
        _loggedConnection=0;
    }

    internal void Pump(double now)
    {
        var request=_request;
        if(request==null || _acknowledged || now<_retryAt) return;
        int epoch=connection();
        if(!request.Hold && epoch>request.Connection) {
            request=request with { Connection=epoch };
            _request=request;
        }
        if(epoch!=request.Connection) return;
        _retryAt=now+180;
        var command=new JObject {
            ["task"]="cmd", ["action"]="captureRecoveryPause", ["run"]=_run,
            ["connection"]=request.Connection, ["scene"]=request.Scene, ["source"]=request.Source,
            ["embed"]=request.Embed, ["operation"]=request.Operation, ["revision"]=request.Revision, ["hold"]=request.Hold
        };
        if(send(command.ToString(Formatting.None)+"\0",request.Connection) && _loggedConnection!=request.Connection) {
            _loggedConnection=request.Connection;
            LogManager.Log($"event=world_capture_pause_requested run={_run} conn={request.Connection} scene={request.Scene}"
                +$" source={request.Source} embed={request.Embed} op={request.Operation} rev={request.Revision} hold={request.Hold}");
        }
    }

    internal bool Accept(JObject value)
    {
        var request=_request;
        if(request==null || _acknowledged || value==null || connection()!=request.Connection
            || !String(value,"run",_run) || !String(value,"source",request.Source)
            || !Integer(value,"connection",request.Connection) || !Integer(value,"scene",request.Scene)
            || !Integer(value,"embed",request.Embed) || !Integer(value,"operation",request.Operation)
            || !Integer(value,"revision",request.Revision) || value["hold"]?.Type!=JTokenType.Boolean
            || (bool)value["hold"]!=request.Hold || value["paused"]?.Type!=JTokenType.Boolean
            || value["effectiveGameFrame"]?.Type!=JTokenType.Integer || (long)value["effectiveGameFrame"]<0
            || value["claim"]?.Type!=JTokenType.String) return false;
        string claim=(string)value["claim"];
        if(request.Hold ? (claim.Length==0 || !(bool)value["paused"]) : claim.Length!=0) return false;
        _acknowledged=true;
        LogManager.Log($"event=world_capture_pause_ack run={_run} conn={request.Connection} scene={request.Scene} source={request.Source} embed={request.Embed} op={request.Operation}"
            +$" rev={request.Revision} hold={request.Hold} claim={claim} gameFrame={(long)value["effectiveGameFrame"]} paused={(bool)value["paused"]}");
        return true;
    }

    private static bool Integer(JObject value,string key,long expected)
        => value[key]?.Type==JTokenType.Integer && (long)value[key]==expected;

    private static bool String(JObject value,string key,string expected)
        => value[key]?.Type==JTokenType.String && string.Equals((string)value[key],expected,StringComparison.Ordinal);
}
