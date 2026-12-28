'use strict';
// Read-only definitions. Call fixture only on a new, guarded test-slot clone.
const assert=require('node:assert/strict');
const library=require('./series.json').profiles;
const original=require('./pilot-sources.json');
const batch=require('./batch32.json').profiles;
const atlas=require('../../data/gun-atlas/atlas.v1.json').dressups;
const accepted={
  '枪-长枪-M4A1':['突击型光学瞄具','战术握把','KM型消声器'],
  '枪-长枪-M4A1狱火':['战术鱼骨零件','战术手电','战术握把'],
  '枪-长枪-AK47':['战术鱼骨零件','镭射瞄准具','M203榴弹发射器'],
  '枪-手枪-Glock 18':['加长弹匣','KM型消声器'],
  '枪-手枪-P90':['透镜','加长弹匣'],
  '枪-长枪-M249':['水冷机构','突击型光学瞄具'],
  '枪-手枪-Mossberg500':['霰弹枪口收束器','加长弹匣']
};
const all=[...Object.keys(original),...Object.keys(batch),...Object.keys(library)];
const guns=Object.fromEntries(all.map((id,i)=>{
  const g=atlas[id], r=library[id]||batch[id]||{}, a=g.identity, d=g.gameplayFlags;
  const mods=accepted[id]||r.sampleMods||[];
  return [id,{id,n:i+1,name:a.primaryItem,label:a.primaryDisplayName,slot:a.slotUse,mods,
    tier:r.tier||(id==='枪-长枪-M4A1狱火'?'狱火':''),
    library:r.library||g.provenance.swf,roundGate:d.reloadType==="tube",ammo:d.clipname,capacity:d.capacity,interval:+d.interval,mode:r.mechanism||g.classification.reloadFamilyId,
    auto:d.singleshoot!=='true',noDrop:!!r.noDrop||id.endsWith('Mossberg500'),native:!!r.nativeBore,flash:d.muzzle}];
}));
// Eight secondary item records share a base appearance but not necessarily
// the same ammunition, firing cadence or display name.
const variants=require('./trial-aliases.json');
for(const [id,row] of Object.entries(variants)){
  assert(atlas[row.id].identity.items.includes(row.name)&&row.slot===guns[row.id].slot);
  all.push(id);guns[id]={...guns[row.id],...row,n:all.length};
}
// #559 keeps the eight shared-art aliases in slots 399–406. The artwork
// manifest order (c03–c21) fixes the new numbers independently of atlas order.
const relics=[
  "枪-手枪-Codex-Glock 18圣骸",
  "枪-手枪-Codex-MP40圣骸",
  "枪-手枪-Codex-韦森686圣骸",
  "枪-手枪-Codex-MK23手枪圣骸",
  "枪-手枪-Codex-Beretta90TWO圣骸",
  "枪-手枪-Codex-TTI 2011 Combat Master圣骸",
  "枪-长枪-Codex-中国88式狙击步枪圣骸",
  "枪-长枪-Codex-m14圣骸",
  "枪-长枪-Codex-SVD圣骸",
  "枪-长枪-Codex-53式步骑枪圣骸",
  "枪-长枪-Codex-Sniper圣骸",
  "枪-长枪-Codex-M4A1圣骸",
  "枪-长枪-Codex-AUG圣骸",
  "枪-长枪-Codex-AK74圣骸",
  "枪-长枪-Codex-HK416圣骸",
  "枪-长枪-Codex-XM1014圣骸",
  "枪-长枪-Codex-白火铳圣骸",
  "枪-手枪-Codex-Mp5 pdw圣骸",
  "枪-长枪-Codex-UMP圣骸"
];
const coatings=require('./coating-variants.json');
assert.equal(all.length,406);
assert.equal(relics.length,19);
assert.deepEqual(new Set(Object.keys(coatings)),new Set(relics));
for(const id of relics){
  const g=atlas[id], source=guns[coatings[id].source];
  assert(!Object.hasOwn(guns,id) && source?.tier==='黑爪',id);
  assert.equal(g.identity.variantKey,'data_relic',id);
  assert.equal(g.identity.primaryItem,source.name,id);
  assert.equal(g.identity.slotUse,source.slot,id);
  all.push(id);
  guns[id]={...source,id,n:all.length,tier:'圣骸',library:g.provenance.swf,
    label:g.identity.primaryDisplayName,mods:source.mods.slice()};
}
const blades=['大剑','匕首'];
// Fixed combinations verified in equipment order. Each slot is independent,
// even for two copies of the same base item. No changes to game data.
const inspection={
  "M1": {
    "ids": [
      "枪-长枪-勃朗宁725双管霰弹枪",
      "枪-手枪-Webley"
    ],
    "mods": [
      [
        "霰弹枪口收束器",
        "加长弹匣"
      ],
      [
        "KM型消声器",
        "加长弹匣",
        "透镜"
      ]
    ]
  },
  "M2": {
    "ids": [
      "枪-长枪-雷明登870急速型",
      "枪-手枪-M1911"
    ],
    "mods": [
      [
        "战术鱼骨零件",
        "战术手电",
        "战术握把"
      ],
      [
        "手枪卡宾转换套件",
        "镭射瞄准具",
        "透镜"
      ]
    ]
  },
  "M3": {
    "ids": [
      "枪-长枪-M249",
      "枪-手枪-Kel-Tec-P50"
    ],
    "mods": [
      [
        "突击型光学瞄具",
        "加长弹匣"
      ],
      [
        "透镜"
      ]
    ]
  },
  "M4": {
    "ids": [
      "枪-长枪-MG42",
      "枪-手枪-OPDW17EXS"
    ],
    "mods": [
      [
        "透镜",
        "加长弹匣"
      ],
      [
        "透镜"
      ]
    ]
  },
  "M5": {
    "ids": [
      "枪-长枪-TYPE79",
      "枪-手枪-Glock 18"
    ],
    "mods": [
      [
        "战术导轨",
        "M203榴弹发射器",
        "加长弹匣"
      ],
      [
        "透镜",
        "加长弹匣",
        "KM型消声器"
      ]
    ]
  },
  "M6": {
    "ids": [
      "枪-长枪-UMP",
      "枪-手枪-WaltherP99C"
    ],
    "mods": [
      [
        "战术导轨",
        "M203榴弹发射器"
      ],
      [
        "透镜",
        "KM型消声器"
      ]
    ]
  },
  "M7": {
    "ids": [
      "枪-长枪-DBHshotgun",
      "枪-手枪-双管猎枪"
    ],
    "mods": [
      [
        "战术导轨",
        "战术手电",
        "霰弹枪口收束器"
      ],
      [
        "透镜",
        "霰弹枪口收束器",
        "加长弹匣"
      ]
    ]
  },
  "M8": {
    "ids": [
      "枪-长枪-PPSh41",
      "枪-手枪-Mossberg500"
    ],
    "mods": [
      [
        "加长弹匣",
        "骨芯颅印",
        "脉冲式惯性阻尼器"
      ],
      [
        "霰弹枪口收束器",
        "加长弹匣"
      ]
    ]
  },
  "M9": {
    "ids": [
      "枪-长枪-MP40BLACK",
      "枪-手枪-Glock 18"
    ],
    "mods": [
      [
        "战术导轨",
        "M203榴弹发射器"
      ],
      [
        "透镜",
        "加长弹匣"
      ],
      [
        "脉冲式惯性阻尼器",
        "骨誓铭牌"
      ]
    ],
    "off": "枪-手枪-Glock 18"
  },
  "M10": {
    "ids": [
      "枪-长枪-M4A1",
      "枪-手枪-M1911"
    ],
    "mods": [
      [
        "KM型消声器",
        "战术手电",
        "加长弹匣"
      ],
      [
        "手枪卡宾转换套件",
        "战术手电",
        "加长弹匣"
      ],
      [
        "透镜",
        "KM型消声器",
        "加长弹匣"
      ]
    ],
    "off": "枪-手枪-M1911"
  },
  "M11": {
    "ids": [
      "枪-长枪-M4A1",
      "枪-手枪-M1911"
    ],
    "mods": [
      [
        "下挂镇暴装置"
      ],
      [
        "手枪卡宾转换套件",
        "透镜"
      ]
    ]
  },
  "M12": {
    "ids": [
      "枪-长枪-AK47",
      "枪-手枪-m9"
    ],
    "mods": [
      [
        "下挂喷火器"
      ],
      [
        "矢量偏转枪盾"
      ]
    ]
  },
  "M13": {
    "ids": [
      "枪-长枪-HK416",
      "枪-手枪-M1911"
    ],
    "mods": [
      [
        "下挂微型导弹发射器"
      ],
      [
        "手枪卡宾转换套件",
        "透镜"
      ]
    ]
  },
  "M14": {
    "ids": [
      "枪-长枪-雷明登870",
      "枪-手枪-MK23手枪"
    ],
    "mods": [
      [
        "战术鱼骨零件",
        "下挂转轮霰弹枪"
      ],
      [
        "矢量偏转枪盾"
      ]
    ]
  },
  "M15": {
    "ids": [
      "枪-长枪-M16A1",
      "枪-手枪-M1911"
    ],
    "mods": [
      [
        "下挂金属风暴榴弹发射器"
      ],
      [
        "手枪卡宾转换套件",
        "透镜"
      ]
    ]
  },
  "M16": {
    "ids": [
      "枪-长枪-AK74",
      "枪-手枪-WaltherP99"
    ],
    "mods": [
      [
        "战术鱼骨零件",
        "下挂铁血肩炮"
      ],
      [
        "矢量偏转枪盾"
      ]
    ]
  },
  "M17": {
    "ids": [
      "枪-长枪-M4A1",
      "枪-手枪-M1911"
    ],
    "mods": [
      [
        "矢量偏转枪盾"
      ],
      [
        "手枪卡宾转换套件",
        "透镜"
      ]
    ]
  }
};
// Feed the exact installed or intrinsic secondary on the isolated test role.
const secondaryRules=require('./subweapon-cases.json');
function secondary(g){
  const key=g.mods.find(n=>Object.hasOwn(secondaryRules,n));
  return secondaryRules[key||g.name];
}
function plan(spec){
  if(spec.blade!==undefined){
    assert(blades.includes(spec.blade) && !spec.machine && !spec.bladeControl,'invalid independent blade');
  }
  const custom=Object.hasOwn(inspection,spec.inspection) ? inspection[spec.inspection] : null;
  if (spec.inspection!==undefined) {
    assert(custom,'unknown kit');
    assert.deepEqual(spec.ids,custom.ids);
    assert(!spec.dual && custom.off===spec.off);
  }
  const pick=(id,slot)=>{
    assert(Object.hasOwn(guns,id),'unknown '+id);
    return spec.bare ? {...guns[id],mods:[]} : custom ? {...guns[id],mods:custom.mods[slot]} : guns[id];
  };
  const rows=spec.ids.map(pick);
  assert(rows.length>0&&rows.length<=16);
  const long=rows.filter(r=>r.slot==='长枪'),side=rows.filter(r=>r.slot==='手枪');
  const queue=[...long.slice(1),...side.slice(1)];
  const off=spec.off ? pick(spec.off,rows.length) : spec.dual?side[0]:null;
  if(spec.off)assert(off&&off.slot==='手枪'&&side.length);
  if(off)assert(side.length===1);
  const required=new Set([...rows,off].filter(Boolean).map(g=>g.ammo).filter(s=>s&&!['无','K点','金币'].includes(s)));
  for(const gun of [...rows,off]){
    if(!gun)continue;
    const sub=secondary(gun);
    if(sub?.reserve)required.add(sub.reserve);
  }
  assert(queue.length+required.size<=48);
  return {long,side,off,queue,required};
}
function fixture(d,spec){
  assert.equal(d[0][3],99);
  const rack=plan(spec),t=Date.now();
  if(spec.lastRound)assert(spec.bare&&!rack.off,'empty test uses a single unmodified slot');
  const item=g=>({name:g.name,value:{level:1,shot:spec.lastRound&&spec.ids.some(id=>guns[id].n===g.n)?
    Math.max(0,g.capacity-1):0,reloadCount:0,mods:g.mods.slice(),...(g.tier?{tier:g.tier,certUnlocked:true,certKills:400}:{}),
    ...(secondary(g)?{subweaponShot:0,subweaponReloadCount:0}:{})},lastUpdate:t});
  const eq=d.inventory.装备栏;
  if(spec.blade)eq.刀={name:spec.blade,value:{level:1,mods:[],tier:'圣骸',certUnlocked:true,certKills:400},lastUpdate:t};
  for(const [slot,g] of [['长枪',rack.long[0]],['手枪',rack.side[0]],['手枪2',rack.off]]){
    if(g)eq[slot]=item(g);else delete eq[slot];
  }
  // One reserve weapon of the other class permits mode-switch regression.
  if(!eq.长枪)eq.长枪=item(guns['枪-长枪-M4A1']);
  if(!eq.手枪)eq.手枪=item(guns['枪-手枪-Glock 18']);
  const bag={};let i=0;
  for(const g of rack.queue)bag[i++]=item(g);
  for(const label of new Set([...rack.required,'突击步枪通用弹药','手枪通用弹药']))bag[i++]={name:label,value:500,lastUpdate:t};
  assert(i<=50);
  d.inventory.背包=bag;
  Object.assign(d.others.设置,{是否视觉元素:true,暂停昼夜系统:true,basicZoomScale:1});
  return d;
}
module.exports={all,guns,plan,fixture,inspection};
