const vm=require('node:vm');
const {compileStatic,compileAssignment,loadEventBody}=require('./source-adapter.cjs');
const {pointInsideRect}=require('./geometry.cjs');

function fixture(sources, options={}) {
  const bounds=options.bounds || [0,0,2000,1200], walls=options.walls || [];
  const events=[], counters={hitTest:0,mcReads:0,mcWrites:0,aabb:0,depth:0,direction:0,enemyObservations:0};
  let uid=1;
  function tracked(raw) {
    return new Proxy(raw,{
      get(target,key,receiver){if(typeof key==='string')counters.mcReads++;return Reflect.get(target,key,receiver);},
      set(target,key,value,receiver){if(typeof key==='string')counters.mcWrites++;return Reflect.set(target,key,value,receiver);},
      deleteProperty(target,key){counters.mcWrites++;return Reflect.deleteProperty(target,key);}
    });
  }
  const world=tracked({_name:'gameworld',__dictUID:uid++,__combatAdmitted:true});
  const collision={revision:1};
  const root={gameworld:world,Xmin:bounds[0],Ymin:bounds[1],Xmax:bounds[2],Ymax:bounds[3],
    暂停:false,server:{gameFrame:1,currentFrame:1},帧计时器:{当前帧数:1,currentFrame:1},
    collisionLayer:{hitTest(x,z) {
      counters.hitTest++;
      if(options.hitHook)options.hitHook({x,z,counters,root,collision});
      return walls.some(w=>pointInsideRect(x,z,w));
    }}};
  const depth={instance:{updateDepth(unit,y){counters.depth++;events.push(['depth',y]);return options.depthReject!==true;}}};
  const telemetry={enabled:!!options.telemetry,record(...args){events.push(['telemetry',...args]);},
    phaseStarted(){},rankCandidates(){},enemyObserverEnabled:!!options.enemyObserver,
    observeEnemyMotion(phase,action,owner,result){
      counters.enemyObservations++;events.push(['enemy-observer',phase,action._parent._x,action._parent.Z轴坐标,result]);
    }};
  const dictionary={getStaticUID(target) {
    if(target.__dictUID===undefined)target.__dictUID=uid++;
    return target.__dictUID;
  }};
  const globalObject={org:{flashNight:{
    naki:{DataStructures:{Dictionary:dictionary}},
    gesh:{depth:{DepthManager:depth}},
    arki:{
      collision:{CollisionLayerRenderer:collision},
      unit:{UnitAI:{core:{AIEnvironment:{isPaused(){return root.暂停;}}}}}
    }
  }}};
  const factions={areUnitsEnemies(a,b){return a.是否为敌人!==b.是否为敌人;}};
  const scope={_root:root,_global:globalObject,DepthManager:depth,CollisionLayerRenderer:collision,
    FactionManager:factions,CombatMotionTelemetry:telemetry,Math,isFinite,isNaN,NaN,Infinity,undefined,
    org:globalObject.org};
  const model=compileStatic(sources.motion,scope,'GroundTargetMotion');
  globalObject.org.flashNight.arki.spatial={move:{GroundTargetMotion:model.api}};
  const mover=compileStatic(sources.mover,scope,'Mover',['move2D','resolveCollision']);
  mover.api.directions2D={右:{x:1,y:0},左:{x:-1,y:0},上:{x:0,y:-1},下:{x:0,y:1}};
  model.context.Mover=mover.api;
  const attack=compileAssignment(sources.enemy,'_root.敌人二级函数.攻击时移动',model.context);
  const legacy=loadEventBody(sources.asset);
  const legacyFn=new vm.Script('(function(){with(this){'+legacy.body+'\n}})').runInContext(model.context);
  const formulaOnlyBody=legacy.body.replaceAll(
    'Math.abs(_parent._parent._x - _root.gameworld[_parent._parent.攻击目标]._x)',
    '(_parent._parent.方向 === "右" ? 1 : -1) * (_root.gameworld[_parent._parent.攻击目标]._x - _parent._parent._x)');
  if(formulaOnlyBody===legacy.body)throw new Error('Formula-only counterfactual no longer matches the source');
  const formulaOnlyFn=new vm.Script('(function(){with(this){'+formulaOnlyBody+'\n}})').runInContext(model.context);

  function addUnit(name,x,z,{enemy=true,height=0,...extra}={}) {
    const unit=tracked({_name:name,_parent:world,__dictUID:uid++,_x:x,_y:z-height,Z轴坐标:z,hp:100,
      方向:'右',是否为敌人:enemy,飞行浮空:false,浮空:height!==0,_currentframe:1,
      状态:'近战',攻击目标:'target',起始Y:z,
      area:{getRect(){return {xMin:-5,xMax:5,yMin:-50,yMax:0};}},
      aabbCollider:{updateFromUnitArea(u){counters.aabb++;events.push(['aabb',u._x,u.Z轴坐标]);}},
      方向改变(direction){counters.direction++;this.方向=direction;},
      swapDepths(y){counters.depth++;events.push(['legacy-depth',y]);},...extra});
    unit.移动=function(direction,speed){mover.api.move2D(unit,direction,speed);};
    world[name]=unit;
    return unit;
  }
  const actor=addUnit('actor',options.x ?? 600,options.z ?? 500,{height:options.height||0});
  const target=addUnit('target',options.targetX ?? 860,options.targetZ ?? 500,{enemy:false});
  actor.方向=options.facing===-1?'左':'右';
  const action=tracked({_name:'man',_parent:actor,__dictUID:uid++,_currentframe:1,攻击时移动:attack.fn});
  actor.man=action;
  const instance=tracked({_name:'motionEvent',_parent:action,__dictUID:uid++,移动距离:undefined});
  function clearCounters() {for(const key of Object.keys(counters))counters[key]=0;events.length=0;
    model.stats.calls=0;model.stats.depth=0;model.stats.maxCallDepth=0;model.stats.methods={};}
  function snapshot(){return {x:actor._x,z:actor.Z轴坐标,y:actor._y,startY:actor.起始Y,
    facing:actor.方向,flight:actor.飞行浮空,airborne:actor.浮空};}
  function runLegacy(){legacyFn.call(instance);}
  function runFormulaOnly(){formulaOnlyFn.call(instance);}
  function runExisting(){model.api.captureTarget(action);return model.api.followAxes(action,160);}
  function runZXPrototype(){model.api.captureTarget(action);const t=model.api.currentFollowTarget(action,action.motionAction);
    if(!t || actor.飞行浮空)return false;
    return model.api.tryCommitAxes(actor,t._x-actor._x-(actor.方向==='右'?160:-160),t.Z轴坐标-actor.Z轴坐标,false,undefined);}
  return {root,world,actor,target,action,instance,model,mover,legacy,attack,bounds,walls,events,counters,
    collision,telemetry,dictionary,addUnit,clearCounters,snapshot,runLegacy,runFormulaOnly,runExisting,runZXPrototype};
}
module.exports={fixture};
