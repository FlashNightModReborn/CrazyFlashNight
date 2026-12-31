'use strict';
// No candidate runtime or filesystem access. These are observed message and save shapes.
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {confirmedReload}=require('./checkpoint-journey');
const {commitsSince,retainedReturn,settleRun}=require('./run-candidate');
const hash=text=>createHash('sha256').update(text).digest('hex');
const ref=text=>'sha256:'+hash(text);
const parent='cf7_agent_cf6_fixture',slot='bookrun_'+'2'.repeat(24),bookId='cf6-sting';
const copy=structuredClone;
function header(name,rev,operationId='auto.'+rev){
    return {slot:name,saveId:(name===slot?'a':'b').repeat(32),baseRev:rev-1,rev,commitId:'operation.'+rev,
        kind:'transition',operationId,attempt:1,digest:hash(name+rev).toUpperCase(),baseDigest:hash(name+(rev-1)).toUpperCase()};
}
function scenario(routeId='historical',outcome='retreat'){
    const active={seed:37,startedAt:1741210550000,slot,originSlot:parent,bookId,routeId,outcome:'active'};
    const terminal={panelInstanceId:'bookshelf.3',token:ref('return'),runOutcome:outcome};
    const pending={success:true,activeSlot:parent,inRun:false,pendingRun:slot,pendingBookId:bookId,pendingRouteId:routeId};
    const snapshot={...pending,cmd:'snapshot',phase:'editing',token:ref('settle')};
    const panel={panelInstanceId:terminal.panelInstanceId,panel:'bookshelf',domain:'bookshelf'};
    const events=[],clicks=[];
    function send(kind,m){
        const event={sequence:events.length+1,kind,message:{...panel,type:kind==='bridge_send'?'panel':'panel_resp',...m}};
        events.push(event);return event.message;
    }
    const request=(callId,token,kind,target)=>send('bridge_send',{cmd:'commit',callId,payload:{token,kind,target}});
    const first=request('r',terminal.token,'return',parent);
    send('bridge_send',{cmd:'query',callId:'q',payload:{token:terminal.token}});
    const result={bookId,runId:slot,outcome,sp:0};
    const returned=send('webview_message',{...pending,cmd:'query',callId:'q',token:terminal.token,
        nextToken:snapshot.token,phase:'applied',kind:'return',target:parent,returningRouteId:routeId,returningResult:result});
    const fresh=send('webview_message',snapshot);
    const origin={_store:header(parent,3),ext:{bookshelf:{active:copy(active)}}};
    const child={_store:header(slot,5),ext:{bookRun:{...active,outcome}}};
    const row={...result,routeId,outcome:outcome==='active'?'abandoned':outcome};
    const settled={_store:header(parent,4),ext:{bookshelf:{lastRun:slot,active:null,
        routes:{['cf6-sting.'+routeId]:{history:[row]}}}}};
    const state={origin,child,settled,active,terminal,first,returned,fresh,events,clicks,request,row};
    const read=name=>{
        if(name===slot)return child;
        assert.equal(name,parent);
        return state.saved?settled:origin;
    };
    let selected=false;
    const input={
        async readState(){return {adventures:selected,routeId:selected?routeId:'',canSettle:selected,confirming:clicks[0]==='settle'};},
        async selectRoute(r){assert.equal(r,routeId);selected=true;},
        async click(name,r){
            assert.equal(r,routeId);clicks.push(name);
            const afterSequence=events.length;
            if(name==='confirm'){
                request('s',fresh.token,'settle',slot);
                if(state.duplicate)request('s2',fresh.token,'settle',slot);
                if(!state.lost)send('webview_message',{cmd:'commit',callId:'s',token:fresh.token,kind:'settle',
                    target:slot,phase:'applied',success:true,activeSlot:parent,inRun:false,pendingRun:'',...state.reply});
                state.saved=!state.pending;
            }
            return {afterSequence,inputSequence:afterSequence+1};
        }};
    const session={async agentControl(cmd){
        assert.equal(cmd,'status');return {activePanel:{name:'bookshelf',instanceId:state.instance||panel.panelInstanceId}};
    }};
    const wait=async(label,ms,fn)=>{const value=await fn();assert.ok(value,label);return value;};
    state.run=()=>settleRun({session,input,events,snapshot:fresh,active,read,wait,outcome,
        parent:header(parent,3),child:header(slot,5)});
    return state;
}
for(const route of ['historical','type61']){
    test(route+' observes retained return before one explicit settlement',async()=>{
        const f=scenario(route);
        assert.equal(retainedReturn(f.events.slice(0,3),f.terminal,f.active),null);
        assert.equal(retainedReturn(f.events,f.terminal,f.active).snapshot,f.fresh);
        assert.equal(f.origin.ext.bookshelf.active.slot,slot);
        const result=await f.run();
        assert.equal(result.final.ext.bookshelf.lastRun,slot);
        assert.equal(result.receipt.kind,'settle');
        assert.deepEqual(f.clicks,['settle','confirm']);
        assert.equal(f.events.filter(e=>e.message.payload?.kind==='return').length,1);
    });
    test(route+' both rewind clicks require new matching child commits',()=>{
        const f=scenario(route,'active');
        const image=(rev,token)=>({_store:header(slot,rev,'start.'+token),ext:{bookRun:{...f.active,reloaded:true}}});
        const first=image(6,'first'),second=image(7,'second');
        const prior=confirmedReload(f.child._store,first,f.active,ref('first'));
        assert.equal(prior.rev,6);
        assert.equal(confirmedReload(prior,first,f.active,ref('second')),null);
        assert.equal(confirmedReload(prior,second,f.active,ref('other')),null);
        assert.equal(confirmedReload(prior,second,f.active,ref('second')).rev,7);
        const next=image(8,'auto');next._store.kind='manual';
        assert.equal(confirmedReload(prior,next,f.active,ref('second'),()=>second).rev,8);
        for(const change of [v=>v._store.saveId='f'.repeat(32),v=>v._store.baseDigest='0'.repeat(64),
            v=>v.ext.bookRun.slot=parent,v=>v.ext.bookRun.originSlot='other',v=>v.ext.bookRun.routeId='other',
            v=>v.ext.bookRun.seed++,v=>v.ext.bookRun.startedAt++,v=>v.ext.bookRun.reloaded=false]){
            const wrong=copy(second);change(wrong);
            assert.throws(()=>confirmedReload(prior,wrong,f.active,ref('second')));
        }
    });
}
test('checkpoint settlement records abandonment once in the reload lane',async()=>{
    const f=scenario('type61','active');
    f.child.ext.bookRun.reloaded=true;
    f.settled.ext.bookshelf.routes['cf6-sting.type61']={reloaded:{history:[f.row]}};
    const result=await f.run();
    assert.equal(result.final.ext.bookshelf.routes['cf6-sting.type61'].reloaded.history[0].outcome,'abandoned');
    assert.deepEqual(f.clicks,['settle','confirm']);
});
test('retained run requires pending enrollment, matching command, route and result',()=>{
    for(const change of [f=>f.returned.pendingRun='',f=>f.returned.pendingRouteId='type61',
        f=>f.returned.returningResult.outcome='victory',f=>f.returned.callId='unknown',
        f=>f.fresh.pendingRun='obsolete',f=>f.first.payload.target='other',
        f=>f.request('again',f.terminal.token,'return',parent)]){
        const f=scenario();change(f);
        assert.throws(()=>retainedReturn(f.events,f.terminal,f.active));
    }
});
test('refuse unrelated or already submitted settlement before confirmation',async()=>{
    for(const change of [f=>f.instance='other',f=>f.child._store.saveId='d'.repeat(32),
        f=>f.child.ext.bookRun.outcome='victory',f=>f.fresh.pendingRouteId='type61',
        f=>f.origin.ext.bookshelf.active.slot='other',f=>f.request('old',f.fresh.token,'settle',slot)]){
        const f=scenario();change(f);await assert.rejects(f.run);
        assert(!f.clicks.includes('confirm'));
    }
});
test('lost/mismatched settlement evidence blocks success without a second write',async()=>{
    for(const change of [f=>f.lost=true,f=>f.duplicate=true,f=>f.pending=true,f=>f.row.outcome='defeat',
        f=>f.reply={target:parent},f=>f.reply={token:ref('other')},f=>f.reply={callId:'other'},
        f=>f.reply={pendingRun:slot},f=>f.settled._store.saveId='a'.repeat(32)]){
        const f=scenario();change(f);await assert.rejects(f.run);
        assert.deepEqual(f.clicks,['settle','confirm']);
    }
});
test('verify short parent chains at each rewind without rereading pruned history',()=>{
    let anchor=header(parent,2);
    for(const next of [5,8,11]){
        const bound=anchor.rev;
        const chain=commitsSince({_store:header(parent,next)},anchor,name=>{
            const rev=Number(name.split('.')[1]);assert(rev>bound);return {_store:header(parent,rev)};
        });
        anchor=chain[0]._store;
    }
    assert.equal(anchor.rev,11);
    assert.throws(()=>commitsSince({_store:header(parent,13)},anchor,()=>({_store:header(slot,12)})));
});
