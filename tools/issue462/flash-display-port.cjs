'use strict';
// Source-execution port for native display primitives only. This does not model
// AVM1 same-path reference rebinding, unload phase order, rasterisation or audio.
function createDisplayPort() {
  const stats={created:0,removed:0,drawCalls:0};
  function MovieClip(parent,name,depth) {
    if(!new.target)return parent;
    Object.assign(this,{_parent:parent,_name:name,_depth:depth,_x:0,_y:0,_xscale:100,
      _yscale:100,_rotation:0,_currentframe:1,_totalframes:100,_visible:true,_alpha:100,
      children:new Map(),playing:false});
    stats.created++;
    if(parent){parent[name]=this;parent.children.set(depth,this);}
  }
  MovieClip.prototype.createEmptyMovieClip=function(name,depth){
    if(this.rejectCreate)return undefined;
    const old=this.children.get(depth);if(old)old.removeMovieClip();
    return new MovieClip(this,name,depth);
  };
  MovieClip.prototype.attachMovie=function(linkage,name,depth){
    if(linkage!=='TestTimelineHolder')throw Error('Unknown test linkage: '+linkage);
    const mc=this.createEmptyMovieClip(name,depth);
    mc._totalframes=2;
    return mc;
  };
  MovieClip.prototype.getDepth=function(){return this._depth;};
  MovieClip.prototype.getInstanceAtDepth=function(depth){return this.children.get(depth);};
  MovieClip.prototype.getNextHighestDepth=function(){return Math.max(-1,...this.children.keys())+1;};
  MovieClip.prototype.removeMovieClip=function(){
    const p=this._parent;if(!p)return;
    if(p.children.get(this._depth)===this)p.children.delete(this._depth);
    if(p[this._name]===this)delete p[this._name];
    this._parent=undefined;stats.removed++;
  };
  MovieClip.prototype.swapDepths=function(depth){
    const p=this._parent;if(!p)return;
    if(typeof depth==='object')depth=depth._depth;
    const other=p.children.get(depth),prior=this._depth;
    p.children.delete(prior);p.children.set(depth,this);this._depth=depth;
    if(other){other._depth=prior;p.children.set(prior,other);}
  };
  MovieClip.prototype.localToGlobal=function(point){
    for(let clip=this;clip;clip=clip._parent){
      const x=point.x*clip._xscale/100,y=point.y*clip._yscale/100,a=clip._rotation*Math.PI/180;
      point.x=x*Math.cos(a)-y*Math.sin(a)+clip._x;point.y=x*Math.sin(a)+y*Math.cos(a)+clip._y;
    }
  };
  MovieClip.prototype.globalToLocal=function(point){
    const chain=[];for(let clip=this;clip;clip=clip._parent)chain.push(clip);
    for(const clip of chain.reverse()){
      const x=point.x-clip._x,y=point.y-clip._y,a=-clip._rotation*Math.PI/180;
      point.x=(x*Math.cos(a)-y*Math.sin(a))*100/clip._xscale;
      point.y=(x*Math.sin(a)+y*Math.cos(a))*100/clip._yscale;
    }
  };
  MovieClip.prototype.gotoAndStop=function(frame){this._currentframe=frame;this.playing=false;};
  MovieClip.prototype.gotoAndPlay=function(frame){if(typeof frame==='number')this._currentframe=frame;this.lastLabel=frame;this.playing=true;};
  MovieClip.prototype.play=function(){this.playing=true;};
  MovieClip.prototype.stop=function(){this.playing=false;};
  for(const method of ['beginFill','moveTo','lineTo','endFill','clear','lineStyle','curveTo'])
    MovieClip.prototype[method]=function(){stats.drawCalls++;};
  return {MovieClip,stats,type:value=>value instanceof MovieClip?'movieclip':typeof value};
}
// Only Flash's `typeof MovieClip` operator differs here. All conditional branches
// and production method bodies remain in the loaded source.
function adaptMovieClipType(source) {
  return source.replace(/typeof\s+([\w$\u0080-\uffff]+(?:\.[\w$\u0080-\uffff]+)*)\s*(===|==|!==|!=)\s*(["'])movieclip\3/g,
    (_,value,operator)=>'__flashType('+value+') '+operator+' "movieclip"');
}
module.exports={createDisplayPort,adaptMovieClipType};
