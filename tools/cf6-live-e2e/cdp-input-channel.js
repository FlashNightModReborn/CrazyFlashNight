'use strict';
const fs=require('fs'),path=require('path');
const {resolveRoute}=require('./route-config');
const {connectExactTarget,evaluateByValue}=require('../workbench-live-e2e/kshop/cdp-client');
const {sha256Bytes,sleep}=require('../workbench-live-e2e/kshop/common');
const TARGETS=Object.freeze({
    retreat:'#map-return-base',adventures:'[data-tab="adventures"]',
    historical:'[data-adventure="remake:cf6-historical"]', type61:'[data-adventure="remake:cf6-type61"]',
    play:'[data-action-cmd="play"]',return:'[data-action-cmd="return"]',
    checkpoint:'[data-action-cmd="checkpoint"]',settle:'[data-action-cmd="confirm-settle"]',
    confirm:'#bookshelf-modal:not([hidden]) #bookshelf-modal-confirm',close:'#bookshelf-close'
});
async function openInput({cdpBinding,runtimeIdentity,writer,runDir}) {
    if (cdpBinding.runtimePid!==runtimeIdentity.pid || cdpBinding.exclusiveBeforeLaunch!==true)
        throw Error('CF6 input requires the exact runtime-owned CDP binding');
    const {client}=await connectExactTarget(cdpBinding.port,'https://overlay.local/overlay.html',30000,200);
    await client.call('Runtime.enable',{},10000);await client.call('Page.enable',{},10000);
    async function readState() {
        return evaluateByValue(client,`(function(){
            const p=document.getElementById('panel-container'),find=s=>p?.querySelector(s);
            const selected=find('[data-adventure][aria-pressed=true]')?.dataset.adventure;
            const routeId=selected==='remake:cf6-type61'?'type61':selected==='remake:cf6-historical'?'historical':'';
            const primary=find('.bs-inspector-footer .primary[data-action-cmd]');
            const live=s=>!!find(s)&&!find(s).disabled;
            return {url:location.href,panel:p?.dataset.panel,hidden:!p||p.hidden||p.style.display==='none',
                canRetreat:live('#map-return-base')&&find('#map-return-base').textContent.trim()==='撤退并返回',
                adventures:!!find('[data-tab=adventures][aria-selected=true]'),routeId,
                action:primary?.dataset.actionCmd,canPlay:live('[data-action-cmd=play]'),
                maps:Array.from(p?.querySelectorAll('[data-checkpoint]')||[],b=>b.dataset.checkpoint),
                selected:find('[data-checkpoint][aria-pressed=true]')?.dataset.checkpoint,
                canLoad:live('[data-action-cmd=checkpoint]'),canSettle:live('[data-action-cmd=confirm-settle]'),
                confirming:live('#bookshelf-modal:not([hidden]) #bookshelf-modal-confirm')};
        })()`,'CF6 visible bookshelf');
    }
    async function click(name,routeId) {
        if (!Object.hasOwn(TARGETS,name)) throw Error('input target outside fixed allowlist');
        const selector=TARGETS[name], state=await readState();
        if(state.url!=='https://overlay.local/overlay.html'||state.panel!==(name==='retreat'?'map':'bookshelf')||state.hidden)
            throw Error('expected CF6 panel is not visible');
        if(name==='retreat'&&!state.canRetreat)throw Error('no map retreat available');
        if(['play','checkpoint','settle','confirm'].includes(name) &&
            (!state.adventures||state.routeId!==resolveRoute(routeId).id))
            throw Error('wrong adventure selected before '+name);
        if(name==='play'&&(!state.canPlay||state.action!=='play'))throw Error('no new CF6 run available');
        if(name==='checkpoint'&&(!state.canLoad||state.selected!=='A07'))throw Error('A07 not selected');
        if(name==='settle'&&!state.canSettle||name==='confirm'&&!state.confirming)throw Error('settlement not offered');
        const measure=()=>evaluateByValue(client,`(function(s){
            const nodes=document.querySelectorAll('#panel-container '+s);if(nodes.length!==1)return null;
            const e=nodes[0];e.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
            const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,h=document.elementFromPoint(x,y),c=getComputedStyle(e);
            return {x,y,enabled:!e.disabled,visible:r.width>0&&r.height>0&&c.display!=='none'&&c.visibility!=='hidden',
                hit:!!h&&(h===e||e.contains(h)),text:e.textContent.trim().slice(0,160),
                button:e.dataset.adventure||e.dataset.tab||e.dataset.actionCmd||e.id};
        })(${JSON.stringify(selector)})`,'CF6 hit tested button');
        // Snapshot projection and the tab transition can replace or move a card.
        // Wait for a stable hit before sending a single trusted input.
        let geometry,previous;
        for (let i=0;i<24;i++) {
            const next=await measure();
            if(next?.visible&&next.hit&&next.enabled&&next.button===previous?.button&&next.text===previous.text
                    &&Math.abs(next.x-previous.x)<0.25&&Math.abs(next.y-previous.y)<0.25) {geometry=next;break;}
            previous=next;
            await sleep(100);
        }
        if (!geometry||!geometry.enabled||!geometry.visible||!geometry.hit) throw Error('button is not visibly actionable: '+name);
        if(name==='retreat'&&geometry.text!=='撤退并返回')throw Error('map action changed');
        const sequence=writer.events.length;
        for (const type of ['mouseMoved','mousePressed','mouseReleased']) await client.call('Input.dispatchMouseEvent',{
            type,x:geometry.x,y:geometry.y,button:type==='mouseMoved'?'none':'left',buttons:type==='mousePressed'?1:0,clickCount:1
        },10000);
        await sleep(200);
        const match=()=>writer.events.find(event=>event.sequence>sequence&&event.kind==='dom_input'&&event.eventType==='click'
            &&event.isTrusted===true&&event.target?.visible===true&&event.target.enabled===true
            &&event.target.hitTargetMatches===true&&event.target.button===geometry.button&&event.target.text===geometry.text);
        for(let i=0;i<16&&!match();i++)await sleep(50);
        const proof=match();
        if (!proof) throw Error('trusted visible page input proof missing for '+name);
        writer.append({kind:'cf6_candidate_page_input',target:name,selector,geometry,inputSequence:proof.sequence,
            runtimePid:runtimeIdentity.pid,physicalInputAttestation:false});
        return {afterSequence:sequence,inputSequence:proof.sequence,name};
    }
    async function selectRoute(routeId) {
        const route=resolveRoute(routeId);
        if(!(await readState()).adventures)await click('adventures');
        const before=await readState();
        if(!before.adventures)throw Error('adventure tab did not open');
        const selected=await click(route.id);
        const after=await readState();
        if(!after.adventures||after.routeId!==route.id)throw Error('adventure card did not select the intended route');
        writer.append({kind:'cf6_candidate_route_input',routeId:route.id,inputSequence:selected.inputSequence,
            runtimePid:runtimeIdentity.pid,physicalInputAttestation:false});
        return {routeId:route.id,changed:before.routeId!==route.id,inputSequence:selected.inputSequence};
    }
    async function screenshot(name) {
        if (!/^[a-z0-9-]+\.png$/.test(name)) throw Error('invalid screenshot name');
        const result=await client.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false},15000);
        const bytes=Buffer.from(result.data,'base64'),file=path.join(runDir,name);
        fs.writeFileSync(file,bytes,{flag:'wx'});return {file,sha256:sha256Bytes(bytes),bytes:bytes.length};
    }
    return {readState,click,selectRoute,screenshot,close:()=>client.close()};
}
module.exports={openInput,TARGETS};
