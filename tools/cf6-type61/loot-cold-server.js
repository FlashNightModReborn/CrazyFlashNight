'use strict';
const fs=require('node:fs'),net=require('node:net'),path=require('node:path');
const root=path.resolve(process.argv[2]);
const valid=r=>/^[a-f0-9]{16}$/u.test(r.nonce) && r.slot==='cf7_env_cf6_loot_'+r.nonce
  && (r.kind==='legacy'
    ? ['seed_v2','read_v2','migrate_v2','read_v3'].includes(r.phase)
    : ['longgun','sidearm_pair','none','guarantee','unpicked'].includes(r.kind)
      && ['pick_save','read'].includes(r.phase));

// One file per successful write. Readers must use the preceding process's exact bytes.
const readers = {read:'pick_save', read_v2:'seed_v2', migrate_v2:'seed_v2', read_v3:'migrate_v2'};
const writers = new Set(['pick_save','seed_v2','migrate_v2']);
const imagePath=(r,phase)=>path.join(root,[r.slot,r.kind,phase].join('-')+'.json');
function validateImage(r,phase,wire) {
    const run=JSON.parse(wire)?.ext?.bookRun;
    if (run?.slot!==r.slot || run?.cf6SoldierLoot?.v!==(phase==='seed_v2'?2:3)) throw new Error('invalid isolated image');
}
function inputFor(r) {
    const from=readers[r.phase];
    if(!from)return '';
    const wire=fs.readFileSync(imagePath(r,from),'utf8');
    validateImage(r,from,wire);
    return wire;
}
function consume(packet,expected) {
    const [phase,nonce,slot,kind,outcome,rolls,...chunks]=packet.split('|');
    const r={phase,nonce,slot,kind,outcome,rolls:Number(rolls)};
    if(!valid(r) || !['phase','nonce','slot','kind'].every(k=>r[k]===expected[k]))return;
    const wire=chunks.join('|');
    if(outcome==='ok'){
        if(!/^[01]$/u.test(rolls)||!chunks.length)throw new Error('missing probe result fields');
        if(writers.has(phase)){
            validateImage(r,phase,wire);
            fs.writeFileSync(imagePath(r,phase),wire,{flag:'wx'});
        }else if(wire!=='')throw new Error('reader attempted to write a snapshot');
        r.image=path.basename(imagePath(r,writers.has(phase)?phase:readers[phase]));
    }
    fs.writeFileSync(path.join(root,'result.json'),JSON.stringify(r),{flag:'wx'});
}

const server=net.createServer(socket=>{
  fs.appendFileSync(path.join(root,'connections.log'),'connect '+new Date().toISOString()+'\n');
  let buffer='';socket.on('error',()=>{});
    socket.setEncoding('utf8');
  socket.on('data',bytes=>{
        buffer+=bytes;if(buffer.length>2*1024*1024){socket.destroy();return;}
    while(buffer.includes('\0')){
      const at=buffer.indexOf('\0'),packet=buffer.slice(0,at);buffer=buffer.slice(at+1);
      fs.appendFileSync(path.join(root,'connections.log'),packet.split('|',6).join('|').slice(0,1024)+'\n');
            try {
      if(packet.includes('policy-file-request')){
        // A local network-mode SWF has no web origin. This disposable server
        // exposes only its loopback port and the exact current synthetic slot.
        socket.write('<cross-domain-policy><allow-access-from domain="*" to-ports="47184" /></cross-domain-policy>\0');
      }else if(packet==='hello'){
        const r=JSON.parse(fs.readFileSync(path.join(root,'request.json'),'utf8').replace(/^\uFEFF/u,''));
        if(r.phase==='ready')socket.write('ready\0');
                else if(valid(r))socket.write([r.phase,r.nonce,r.slot,r.kind,inputFor(r)].join('|')+'\0');
      }else{
                consume(packet,JSON.parse(fs.readFileSync(path.join(root,'request.json'),'utf8').replace(/^\uFEFF/u,'')));
      }
            } catch(error) {
                fs.appendFileSync(path.join(root,'connections.log'),'probe rejected '+error.message+'\n');
                socket.destroy();return;
            }
    }
  });
});
server.listen(47184,'127.0.0.1',()=>fs.writeFileSync(path.join(root,'server-ready'),String(process.pid)));
process.on('SIGTERM',()=>server.close(()=>process.exit(0)));
