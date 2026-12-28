import { test } from 'node:test';
import assert from 'node:assert/strict';
import { socketBridge, decode } from './bridge.mjs';
import { readFrame, createDirectBullets } from './direct-bullets.mjs';

const encoder = new TextEncoder();
const wire = (payload, tail = '\x06fx\x07ray\x08chain\x09light\x0bmask', camera = '20|-3.25|1.5') =>
  encoder.encode('F' + camera + '\x01hn\x02fps\x03测试\x04input\x05' + payload + tail + '\0\0');
const shot = (seq, style = 0, epoch = 4, frame = 100 + seq) =>
  wire('Q2|1|' + epoch + '|' + seq + '|' + frame + '|1|0|R;' + style + ',-11,72');
const none = seq => wire('Q2|1|4|' + seq + '|120|0|0|R');

test('F5 canonical Q2-R, all masks, camera, legacy rejection, truncation and caps', () => {
  for(let mask=0;mask<16;mask++) {
    const optional=[-90,-50,150,65];
    const defaults=[0,100,100,100];
    const fields=optional.filter((v,i)=>mask & (1<<i));
    const payload='Q2|1|4|1|77|2|0|R;' + [1 + mask*256, 5.25, 3, ...fields].join(',') + ';16,20,-44';
    const input=wire(payload);
    const before=input.slice();
    const next=readFrame(input);
    assert.deepEqual(next.camera,[20,-3.25,1.5]);
    assert.deepEqual(Array.from(next.items), [1,5.25,3,
      ...optional.map((v,i)=>mask & (1<<i) ? v : defaults[i]),0,16,20,-44,0,100,100,100,0]);
    assert.deepEqual(input,before);
    assert.equal(next.sprites,1);
  }
  assert.equal(readFrame(none(1)).count,0);
  assert.equal(readFrame(encoder.encode('F0|0|1\x01no bullet section\0')),null);
  assert.equal(readFrame(wire('Q2|1|4|1|99|1024|0|R' + ';1,1,1'.repeat(1024), '')).count,1024);
  for(const bad of ['4|1|1|0|0|1;0,0,1,0,100,100,100','Q2|2|4|1|77|0|0|R','Q2|1|4|1|77|0|1|R',
    'Q2|1|4|1|77|1|0|Q;0,0,1','Q2|1|4|1|77|1025|0|R','Q2|1|4|1|77|1|0|R',
    'Q2|1|4|1|77|1|0|R;0,-1,Infinity','Q2|1|4|1|77|1|0|R;2048,1,1,101',
    'Q2|1|4|1|77|1|0|R;17,1,1','Q2|1|4|1|77|0|0|R;1,1,1']) {
    assert.throws(() => readFrame(wire(bad)), bad);
  }
  assert.throws(() => readFrame(wire('Q2|1|4|1|77|0|0|R','', '0|0|0')));
});

async function setup() {
  const records=[], logs=[];
  let released=0;
  const fx=createDirectBullets(line=>logs.push(line),
    async()=>({image:{close(){released++;}}}),
    ()=>({draw(frame){records.push(frame.frame);},close(){released++;}}));
  await Promise.resolve();
  return {
    fx,records,logs,closed:()=>released,
    step(messages,advanced=1,id=1) {
      fx.beginAdvance();
      for(const bytes of messages)fx.observe(bytes,id);
      fx.endAdvance(advanced);
      const dirty=fx.dirty;
      if (dirty) fx.draw({});
      return dirty;
    }
  };
}

test('advance matches only fresh frames, multi-step gaps clear, no frozen or cross-socket tail', async () => {
  const {fx,step,records,logs,closed}=await setup();
  assert.equal(step([shot(1)]),true);
  assert.equal(step([],0),false);
  fx.draw({}); // paint-only replays the same pose without inflating frame counts
  assert.equal(step([shot(2),shot(3,2)],2),true);
  assert.equal(step([shot(4)],2),true);
  assert.equal(step([shot(4)]),false);
  assert.equal(step([shot(5)]),true);
  assert.equal(step([shot(6,0,4,20)]),true); // frame regression
  assert.equal(step([shot(7,0,3)]),false); // retired epoch
  assert.equal(step([shot(8)]),true);
  assert.equal(step([none(9)]),true);
  assert.equal(step([shot(1,0,5)]),true);
  assert.equal(step([]),true);
  step([shot(2,0,5)]);
  fx.observe(null,1);
  assert.equal(fx.dirty,true);
  fx.draw({});
  assert.equal(step([shot(3,0,5)]),false);
  assert.equal(step([shot(1)],1,2),true);
  fx.close(); fx.close();
  assert.equal(closed(),2);
  assert.deepEqual(records,[101,101,103,105,108,101,102,101]);
  assert.match(logs.at(-1),/drawnFrames=7 repeats=1 triangles=6 sprites=1/);
});

test('observer cannot intercept, mutate or duplicate outbound socket writes', async () => {
  const {fx,records}=await setup();
  const posted=[];
  const sockets=socketBridge(row=>posted.push(row),{connected:0,sent:0},(bytes,id)=>{
    assert.ok(posted.length);
    fx.observe(bytes,id);
    throw Error('observer failure');
  });
  sockets.allow(2222);
  const conn=sockets.connect('localhost',2222,{open(){}});
  sockets.receive({type:'socket-open',id:1});
  const packet=shot(1,1);
  fx.beginAdvance(); conn.send(packet); fx.endAdvance(1);
  fx.draw({});
  assert.deepEqual(records,[101]);
  assert.equal(posted.length,2);
  assert.deepEqual(decode(posted[1].data),packet);
  conn.close();
  assert.equal(fx.dirty,true);
  fx.draw({});
  assert.deepEqual(records,[101]);
  fx.close();
});
