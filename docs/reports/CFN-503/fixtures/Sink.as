// Root remains alive for the whole isolated test. No network calls during measured transitions.
_root.cfn503Rows=[];
_root.cfn503Record=function(value:Object):Void {_root.cfn503Rows.push(value);};
_root.cfn503Quote=function(value:String):String {
    var s:String='"';
    for(var i:Number=0;i<length(value);i++) {
        var c:String=value.charAt(i);var n:Number=value.charCodeAt(i);
        if(c=='"' || c=='\\')s+='\\'+c;
        else if(c=='\n')s+='\\n';else if(c=='\r')s+='\\r';else if(c=='\t')s+='\\t';
        else if(n<32) {var h:String=n.toString(16);s+='\\u00'+(length(h)==1?'0':'')+h;}
        else s+=c;
    }
    return s+'"';
};
_root.cfn503JSON=function(value):String {
    if(value==undefined || value==null)return 'null';
    var t:String=typeof value;
    if(t=='string')return _root.cfn503Quote(value);
    if(t=='number')return isFinite(value)?String(value):'null';
    if(t=='boolean')return value?'true':'false';
    if(value instanceof Array) {var a:Array=[];for(var i:Number=0;i<value.length;i++)a.push(_root.cfn503JSON(value[i]));return '['+a.join(',')+']';}
    var items:Array=[];for(var key:String in value)items.push(_root.cfn503Quote(key)+':'+_root.cfn503JSON(value[key]));
    return '{'+items.join(',')+'}';
};
_root.cfn503Flush=function():Void {
    if(_root.cfn503Flushed===true)return;
    _root.cfn503Flushed=true;
    var port:Number=_root.cfn503Identity.collector_port;
    if(!(port>1024)) {trace('CFN503 collector not configured; preserve trace only');return;}
    System.security.loadPolicyFile('xmlsocket://127.0.0.1:'+port);
    var socket:XMLSocket=new XMLSocket();_root.cfn503Socket=socket;
    socket.onConnect=function(ok:Boolean):Void {
        if(!ok){trace('CFN503 collector connection failed; environment INCONCLUSIVE');return;}
        this.send(_root.cfn503JSON({run_id:_root.cfn503Identity.run_id,nonce:_root.cfn503Identity.collector_nonce,
            events:_root.cfn503Rows,version:System.capabilities.version,player_type:System.capabilities.playerType}));
    };
    socket.onData=function(message:String):Void {if(message=='CFN503_ACCEPTED:'+_root.cfn503Identity.run_id){_root.cfn503Delivered=true;this.close();fscommand("quit");}};
    socket.connect('127.0.0.1',port);
};
