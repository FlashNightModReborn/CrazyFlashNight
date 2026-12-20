'use strict';
// Executes the native suite's control flow with display ports. This catches stale
// expected counts and fixture pollution; it DOES NOT validate AVM1 event timing.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const {functionBody,eraseTypes}=require('../cf6-soldier-assets/offline/as2-source');
const {fixture}=require('./test-wave-capacity-lifecycle');
const f=fixture(),{c,r,rt}=f;
const base='scripts/类定义/org/flashNight/';
const unloadQueue=[];
let depth=0;
function clip(parent,name){
    const value=rt.plain({_name:name,_currentframe:1,_visible:true,_x:0,_y:0});
    Object.assign(value,{_parent:parent,用户ID:undefined,已删除:undefined,已加经验值:undefined,
        createEmptyMovieClip(childName){return clip(this,childName);},getNextHighestDepth:()=>++depth,
        stop(){},gotoAndPlay(){},gotoAndStop(){},removeMovieClip(){
            if(parent[name]===this)delete parent[name];
            if(!this.__removed){this.__removed=true;
                for(const fn of (this.__unloads||[]).slice().reverse())unloadQueue.push(()=>fn.call(this));
                for(const key in this)if(this[key]&&this[key]._parent===this)this[key].removeMovieClip();
            }
        }});
    parent[name]=value;return value;
}
r.createEmptyMovieClip=function(name){return clip(this,name);};r.getNextHighestDepth=()=>++depth;
rt.setPackage('org.flashNight.arki.weather.WeatherSystem',c.WeatherSystem);
rt.setPackage('org.flashNight.arki.scene.SceneManager',c.SceneManager);
rt.setPackage('org.flashNight.arki.spatial.animation.FragmentAnimator',c.FragmentAnimator);
// The native capacity suite explicitly requires a fresh standalone TestLoader.
c.PauseManager._initialized=false;
Object.defineProperty(r,'暂停',{configurable:true,enumerable:true,writable:true,value:false});
const generated=fs.readFileSync(path.join(rt.root,base+'arki/scene/WaveCapacityProductionFixture.as'),'utf8');
const installSource=generated.slice(generated.indexOf('public static function install')).replace(/^public static function install\s*\(/,'install=function(');
const installBody=eraseTypes(functionBody(installSource,'install').replace(/:\s*org\.flashNight\.[A-Za-z0-9_.]+/g,''));
c.WaveCapacityProductionFixture={install:vm.runInContext('('+installBody+')',c)};
rt.setPackage('org.flashNight.arki.scene.WaveCapacityProductionFixture',c.WaveCapacityProductionFixture);
rt.load(base+'arki/scene/WaveCapacityLifecycleTest.as');
c.WaveCapacityLifecycleTest.runAllTests();
for(let frame=0;frame<4;frame++){
    while(unloadQueue.length)unloadQueue.shift()();
    const clock=r.__waveCapacityClock;if(clock&&clock.onEnterFrame)clock.onEnterFrame();
}
const failures=rt.logs.filter(x=>x.startsWith('WaveCapacityLifecycleTest FAIL:'));
if(failures.length)console.error(failures.join('\n'));
assert.equal(failures.length,0);
assert.ok(rt.logs.includes('WaveCapacityLifecycleTest Tests Passed: 29'));
assert.ok(rt.logs.includes('WaveCapacityLifecycleTest Tests Failed: 0'));
console.log('native capacity test surface: 29 source-executed assertions; NOT native evidence');
