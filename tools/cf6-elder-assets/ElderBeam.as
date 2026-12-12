// 19940 的四拍与转阶段共享真实分件、光束和炮口。姿势表由同一 XFL 装配器生成。
elderBeamWrap=function(a:Number):Number {
    return ((a+180)%360+360)%360-180;
};
elderBeamClamp=function(x:Number,lo:Number,hi:Number):Number {
    return Math.max(lo,Math.min(hi,x));
};
elderBeamSmooth=function(x:Number):Number {
    x=Math.max(0,Math.min(1,x));return x*x*(3-2*x);
};
elderBeamPoint=function(from:MovieClip,to:MovieClip,x:Number,y:Number):Object {
    var p:Object={x:x,y:y};from.localToGlobal(p);to.globalToLocal(p);return p;
};
elderBeamSetMatrix=function(mc:MovieClip,a:Number,b:Number,c:Number,d:Number,x:Number,y:Number):Void {
    mc.transform.matrix=new flash.geom.Matrix(a,b,c,d,x,y);
};
// Map one pair of joints to another without thinning the limb perpendicular to its axis.
elderBeamFit=function(mc:MovieClip,x:Number,y:Number,bx:Number,by:Number,
                      destX:Number,destY:Number,endX:Number,endY:Number,normalScale:Number):Void {
    var dx:Number=bx-x,dy:Number=by-y,len:Number=Math.sqrt(dx*dx+dy*dy);
    var u:Number=endX-destX,v:Number=endY-destY,out:Number=Math.sqrt(u*u+v*v);
    if(len<0.05 || out<0.05)return;
    dx/=len;dy/=len;
    var nx:Number=-v/out*normalScale,ny:Number=u/out*normalScale;
    var a:Number=u/len*dx-nx*dy,b:Number=v/len*dx-ny*dy;
    var c:Number=u/len*dy+nx*dx,d:Number=v/len*dy+ny*dx;
    this.elderBeamSetMatrix(mc,a,b,c,d,destX-a*x-c*y,destY-b*x-d*y);
};
elderBeamSupport=function(rig:MovieClip,mat:Object,weight:Number):Void {
    var ref:MovieClip=rig.core;
    var ax:Number=ref.arm._x,ay:Number=ref.arm._y,bx:Number=ref.elbow._x,by:Number=ref.elbow._y;
    var hx:Number=ref.palm._x,hy:Number=ref.palm._y;
    var x:Number=hx+weight*(mat.a*hx+mat.c*hy+mat.tx-hx)-ax;
    var y:Number=hy+weight*(mat.b*hx+mat.d*hy+mat.ty-hy)-ay;
    var l1:Number=Math.sqrt((bx-ax)*(bx-ax)+(by-ay)*(by-ay));
    var l2:Number=Math.sqrt((hx-bx)*(hx-bx)+(hy-by)*(hy-by));
    var reach:Number=Math.max(0.01,Math.sqrt(x*x+y*y));
    var dist:Number=this.elderBeamClamp(reach,Math.abs(l1-l2)+0.01,l1+l2-0.01);
    var u:Number=x/reach,v:Number=y/reach;
    var foot:Number=(l1*l1-l2*l2+dist*dist)/(2*dist);
    var height:Number=Math.sqrt(Math.max(0,l1*l1-foot*foot));
    if((hx-ax)*(by-ay)-(hy-ay)*(bx-ax)<0)height=-height;
    var nx:Number=ax+u*foot-v*height,ny:Number=ay+v*foot+u*height;
    this.elderBeamFit(rig.upper,ax,ay,bx,by,ax,ay,nx,ny,1);
    this.elderBeamFit(rig.hand,bx,by,hx,hy,nx,ny,ax+u*dist,ay+v*dist,1);
};
elderBeamPose=function(body:MovieClip,key:Number,rootFace:Number,vx:Number,vy:Number,weight:Number,far:Boolean):MovieClip {
    var rig:MovieClip=body.elderBeamRig;
    if(rig==null)return null;
    var face:Number=this.方向=="左"?-1:1;
    rig._xscale=100*rootFace*face;
    var gun:MovieClip=far?rig.rearGun:rig.gun;
    rig.gun._visible=!far;rig.rearGun._visible=far;
    // R10：背转时让特效从背甲后经过，转回时恢复原层序。仅交换始终在场的两个同级实例。
    var glow:MovieClip=body.elderBeamArc;
    var behind:Boolean=far && key>=180 && key<=205;
    if(glow!=null && (rig.getDepth()>glow.getDepth())!=behind)rig.swapDepths(glow);
    if(rig.poseKey!=key){
        rig.core.gotoAndStop(key);rig.upper.gotoAndStop(key);rig.hand.gotoAndStop(key);
        rig.gun.gotoAndStop(key);rig.rearGun.gotoAndStop(key);rig.poseKey=key;
    }
    var core:MovieClip=rig.core;
    if(core.socket==null || gun.muzzle==null || gun.bore==null)return null;
    var sx:Number=core.socket._x,sy:Number=core.socket._y;
    var fx:Number=(core.axis._x-core.aperture._x)/32,fy:Number=(core.axis._y-core.aperture._y)/32;
    var len:Number=Math.max(0.025,Math.sqrt(fx*fx+fy*fy));
    var want:Number=Math.max(0.025,Math.sqrt(vx*vx+vy*vy));
    var orig:Number=Math.atan2(fy,fx),rad:Number=Math.PI/180;
    var turn:Number=this.elderBeamWrap((Math.atan2(vy,vx*rootFace)-orig)/rad)*rad;
    var angle:Number=orig+turn*weight;
    var gain:Number=1+weight*(this.elderBeamClamp(want/len,.48,1.65)-1);
    var ux:Number=Math.cos(orig),uy:Number=Math.sin(orig),rx:Number=Math.cos(angle),ry:Number=Math.sin(angle);
    var a:Number=rx*gain*ux+ry*uy,b:Number=ry*gain*ux-rx*uy;
    var c:Number=rx*gain*uy-ry*ux,d:Number=ry*gain*uy+rx*ux;
    if(weight<=0){a=d=1;b=c=0;}
    this.elderBeamSetMatrix(gun,a,b,c,d,sx-a*sx-c*sy,sy-b*sx-d*sy);
    if(weight>0.001){
        this.elderBeamSupport(rig,gun.transform.matrix,1-this.elderBeamClamp(core.freeHand._x/100,0,1));
    }else{
        this.elderBeamSetMatrix(rig.upper,1,0,0,1,0,0);
        this.elderBeamSetMatrix(rig.hand,1,0,0,1,0,0);
    }
    return gun;
};
elderBeamKeepPacket=function(body:MovieClip,o:Object):Void {
    var ray:MovieClip=body.elderHeavyBeamRay,world:MovieClip=_root.gameworld;
    o.packet=[this.elderBeamPoint(ray,world,0,0),this.elderBeamPoint(ray,world,780.83,0),this.elderBeamPoint(ray,world,0,48)];
};
elderBeamRestorePacket=function(body:MovieClip,o:Object):Void {
    var w:MovieClip=_root.gameworld,p:Array=o.packet;
    var a:Object=this.elderBeamPoint(w,body,p[0].x,p[0].y),b:Object=this.elderBeamPoint(w,body,p[1].x,p[1].y);
    var n:Object=this.elderBeamPoint(w,body,p[2].x,p[2].y);
    this.elderBeamSetMatrix(body.elderHeavyBeamRay,(b.x-a.x)/780.83,(b.y-a.y)/780.83,(n.x-a.x)/48,(n.y-a.y)/48,a.x,a.y);
};
elderBeamPaint=function(body:MovieClip,o:Object,gun:MovieClip,stage:String,tick:Number,level:Number,projection:Number,reach:Number):Void {
    var ray:MovieClip=body.elderHeavyBeamRay,arc:MovieClip=body.elderBeamArc,ring:MovieClip=body.elderBeamRing;
    var charge:MovieClip=body.elderBeamCharge,compression:MovieClip=body.elderBeamCompression;
    if(gun==null || ray==null){
        ray._visible=arc._visible=ring._visible=charge._visible=compression._visible=false;
        o.beamGeometryReady=false;return;
    }
    var m:Object=this.elderBeamPoint(gun.muzzle,body,0,0),b:Object=this.elderBeamPoint(gun.bore,body,0,0);
    var socket:Object=this.elderBeamPoint(body.elderBeamRig.core.socket,body,0,0);
    var dx:Number=b.x-m.x,dy:Number=b.y-m.y,len:Number=Math.max(.01,Math.sqrt(dx*dx+dy*dy));
    dx/=len;dy/=len;
    var frozen:Boolean=stage=="release" && o.packet!=null;
    if(frozen)this.elderBeamRestorePacket(body,o);
    else this.elderBeamSetMatrix(ray,dx*projection*reach/780.83,dy*projection*reach/780.83,-dy,dx,m.x,m.y);
    ray._visible=stage=="fire" || (stage=="release" && tick<10);
    ray.gotoAndStop(stage=="fire"?2+level:(stage=="release" && tick<10?6+tick:1));
    o.beamGeometryReady=ray._visible;
    charge._visible=stage=="charge";
    if(charge._visible){
        charge.gotoAndStop(1+tick);
        this.elderBeamSetMatrix(charge,dx*projection,dy*projection,-dy,dx,m.x,m.y);
    }
    var direct:Boolean=o.action=="heavyBeam";
    var sourceFrame:Number=this.elderBeamChargeSource[tick];
    arc._visible=(stage=="charge" && sourceFrame>=19) || stage=="fire" || (stage=="release" && tick==0);
    if(arc._visible){
        var phase:Number=stage=="charge"?sourceFrame-19:47+(stage=="fire"?tick:(direct?36:136));
        arc.gotoAndStop(1+phase%6);arc._alpha=stage=="fire"?89:67;
        // Original F66 shoulder (988) and metal exit (986, local 154,4), in the electric artwork's space.
        this.elderBeamFit(arc,-17.05,-56.75,122.082,-46.562,socket.x,socket.y,m.x,m.y,dx<0?-1:1);
    }
    var ringTick:Number=direct?tick%12:(tick-4)%20;
    var step:Number=ringTick/10;
    var travel:Number=8+780.83*Math.pow(Math.max(0,step),.84);
    ring._visible=stage=="fire" && ringTick>=0 && ringTick<10 && travel<reach;
    if(ring._visible){
        var along:Number=travel*projection;
        var radius:Number=direct?(25+level*8)*(1+step*.52):(25+level*6)*(1+step*.47);
        var sy:Number=radius/50.5,sx:Number=.34*sy*projection;
        ring.gotoAndStop(1);
        this.elderBeamSetMatrix(ring,dx*sx,dy*sx,-dy*sy,dx*sy,m.x+dx*along,m.y+dy*along);
        ring._alpha=direct?85*Math.pow(1-step,.55):74*(1-step);
    }
    compression._visible=!direct && stage=="fire" && tick>=125;
    if(compression._visible){
        var scale:Number=(5+39*(1-(tick-125)/11))/50.5;
        compression.gotoAndStop(2);compression._alpha=55;
        this.elderBeamSetMatrix(compression,dx*projection*scale,dy*projection*scale,-dy*scale,dx*scale,m.x,m.y);
    }
    body.elderCurrentGun=gun;
    o.sensor=this.elderBeamPoint(body.elderBeamRig.core.socket,_root.gameworld,0,0);
};
elderPresentDirect=function(body:MovieClip):Void {
    var o:Object=this.elderAttackOwner;
    if(o==null || o.action!="heavyBeam" || this.man!==body)return;
    var f:Number=body._currentframe,dir:Number=this.方向=="左"?-1:1;
    var gun:MovieClip=this.elderBeamPose(body,f,dir,dir,0,0,false);
    var stage:String=f<35?"charge":(f<71?"fire":"release");
    var t:Number=f<35?f-1:(f<71?f-35:f-71);
    this.elderBeamPaint(body,o,gun,stage,t,Math.min(3,Math.floor((f-35)/12)),1,780.83);
    if(f==71 && o.packet==null && o.beamGeometryReady)this.elderBeamKeepPacket(body,o);
};
elderSweepBegin=function(o:Object):Void {
    var dir:Number=this.方向=="左"?-1:1;
    o.settled=dir;o.requested=dir;o.yaw=dir>0?0:180;o.pitch=0;o.yawSpeed=0;o.pitchSpeed=0;
    o.history=[];o.sweepTick=0;o.returnTick=0;o.sweepDirChanges=0;o.rotation=0;o.beamGeometryReady=false;
};
elderSweepObserve=function(body:MovieClip,o:Object):Void {
    var w:MovieClip=_root.gameworld,target:MovieClip=w[o.target];
    if(!(target.hp>0) || target._parent!==this._parent || target.__elderActionIdentity!==o.targetIdentity)return;
    var box:Object=target.area==null?null:target.area.getBounds(w);
    var tx:Number=target._x,ty:Number=target._y-75;
    if(box!=null && box.yMax>box.yMin && box.xMax>=box.xMin){
        tx=(box.xMin+box.xMax)*.5;ty=box.yMin+(box.yMax-box.yMin)*.43;
    }
    var targetPt:Object=this.elderBeamPoint(w,body,tx,ty);
    var socket:Object=o.sensor!=null?this.elderBeamPoint(w,body,o.sensor.x,o.sensor.y):{x:-17,y:-57};
    var dir:Number=this.方向=="左"?-1:1;
    var center:Object=this.elderBeamPoint(w,body,this._x,this._y);
    var floorPt:Object=this.elderBeamPoint(w,body,target._x,target.Z轴坐标);
    var yScale:Number=Math.max(.01,Math.abs(this.elderBeamPoint(w,body,this._x,this._y+100).y-center.y)/100);
    // 地面 Z 以屏幕像素计；原画的纵深投影系数为 0.255。
    var dz:Number=isNaN(target.Z轴坐标)?0:(target.Z轴坐标-this.Z轴坐标)*yScale/.255;
    dz-=o.sensorDepth==undefined?0:o.sensorDepth;
    var footX:Number=(floorPt.x-center.x)*dir;
    if(isNaN(footX))footX=(targetPt.x-center.x)*dir;
    var dx:Number=(targetPt.x-socket.x)*dir,rise:Number=.255*dz-(targetPt.y-socket.y);
    var height:Number=isNaN(target.Z轴坐标)?0:(target.Z轴坐标-target._y)*yScale;
    var speed:Number=o.lastFoot==undefined?0:footX-o.lastFoot;
    if(height>12 && o.lastHeight!=undefined && height<o.lastHeight)rise+=Math.max(-18,2.5*(height-o.lastHeight));
    o.lastFoot=footX;o.lastHeight=height;o.depth=dz;
    var deg:Number=180/Math.PI;
    var rawYaw:Number=Math.atan2(dz,dx)*deg;
    var rawPitch:Number=Math.atan2(rise,Math.max(.001,Math.sqrt(dx*dx+dz*dz)))*deg;
    var request:Number=footX>7?1:(footX< -7?-1:o.requested);
    if(request!=o.requested){
        o.requested=request;o.pending=height>38 && rise>Math.max(25,.55*Math.abs(dz))?"sky":(dz< -6?"far":"front");
    }
    o.history.push([rawYaw,rawPitch]);
    if(o.history.length>6)o.history.shift();
    var cmd:Array=o.history[0];
    var goal:Number=cmd[0],pitchGoal:Number=this.elderBeamClamp(cmd[1],-35,60);
    var neutral:Number=o.settled>0?0:180;
    if(o.turn==undefined && o.settled==o.requested && cmd[1]>52){
        var ready:Number=this.elderBeamSmooth((73-o.settled*footX)/65)*this.elderBeamSmooth((-o.settled*speed-.55)/3.4)*this.elderBeamSmooth((78-Math.abs(dz))/50);
        goal=neutral+this.elderBeamClamp(this.elderBeamWrap(goal-neutral),-26,26);
        goal+=this.elderBeamWrap(neutral+o.settled*73-goal)*ready;
    }
    if(o.turn!=undefined || o.requested!=o.settled){
        var kind:String=o.turn==undefined?o.pending:o.turn;
        var destination:Number=o.requested>0?0:180;
        if(kind=="sky")goal=destination+(o.requested>0?1:-1)*Math.min(20,Math.abs(this.elderBeamWrap(goal-destination)));
        else goal=(kind=="far"?-1:1)*Math.abs(goal);
        if(Math.abs(this.elderBeamWrap(goal-o.yaw))>173)goal=o.yaw+o.settled*(kind=="far"?-1:1)*173;
    }
    var diff:Number=pitchGoal-o.pitch;
    var desired:Number=this.elderBeamClamp(diff*.36,-3.15,3.15);
    o.pitchSpeed+=this.elderBeamClamp(desired-o.pitchSpeed,-.53,.53);
    if(o.pitchSpeed*diff>=0 && Math.abs(o.pitchSpeed)>Math.abs(diff))o.pitchSpeed=diff;
    o.pitch=this.elderBeamClamp(o.pitch+o.pitchSpeed,-35,60);
    var limit:Number=Math.min(9.5,4.25/Math.max(.48,Math.cos(o.pitch/deg)));
    diff=this.elderBeamWrap(goal-o.yaw);desired=this.elderBeamClamp(diff*.33,-limit,limit);
    o.yawSpeed+=this.elderBeamClamp(desired-o.yawSpeed,-1.22,1.22);
    if(o.yawSpeed*diff>=0 && Math.abs(o.yawSpeed)>Math.abs(diff))o.yawSpeed=diff;
    o.rotation+=Math.abs(o.yawSpeed);o.yaw+=o.yawSpeed;
};
elderSweepPresent=function(body:MovieClip,o:Object,stage:String,t:Number):Void {
    var rad:Number=Math.PI/180;
    if(stage!="release")this.elderSweepObserve(body,o);
    var canStartTurn:Boolean=stage=="fire" || (stage=="charge" && t>=10);
    if(canStartTurn && o.turn==undefined && o.settled!=o.requested && o.settled*Math.cos(o.yaw*rad)<.985){
        o.turn=o.pending==undefined?"front":o.pending;o.entry=o.settled;o.age=0;
        o.duration=o.turn=="sky"?28:27;o.switched=false;
    }
    var poseDir:Number=o.settled,key:Number;
    if(o.turn!=undefined){
        if(stage!="release" || t>=2)o.age++;
        var bank:Array=this.elderBeamBanks[o.turn];poseDir=o.entry;
        key=Math.min(bank[1],bank[0]+Math.max(0,o.age-1));
        if(!o.switched && o.age>=Math.ceil(o.duration*.5)){
            o.switched=true;o.sweepDirChanges++;this.elderSetFacing(o.entry<0?"右":"左");
            this.elderPlaySfx("机械关节转动.wav");
        }
        if(o.age>=o.duration){
            o.settled=-o.entry;delete o.turn;
        }
    }else if(stage=="charge")key=Math.min(34,1+t);
    else if(stage=="release")key=Math.min(106,71+t);
    else key=this.elderBeamBanks.side[0]+Math.round((o.pitch+35)/5);
    var w:Number=stage=="charge"?this.elderBeamSmooth((t-9)/20):
                 (stage=="release"?1-this.elderBeamSmooth((t-2)/11):1);
    var cx:Number=Math.cos(o.yaw*rad)*Math.cos(o.pitch*rad);
    var lane:Number=Math.sin(o.yaw*rad)*Math.cos(o.pitch*rad);
    var cy:Number=.255*lane-Math.sin(o.pitch*rad);
    var projected:Number=Math.max(.025,Math.sqrt(cx*cx+cy*cy));
    var gun:MovieClip=this.elderBeamPose(body,key,poseDir,cx,cy,w,lane<-.45 && w>.4);
    var reach:Number=780.83;
    if(o.pitch<-.1 && gun!=null){
        var muzzle:Object=this.elderBeamPoint(gun.muzzle,body,0,0);
        var floorPt:Object=this.elderBeamPoint(_root.gameworld,body,this._x,this.Z轴坐标);
        var height:Number=Math.max(0,floorPt.y-muzzle.y);
        if(!isNaN(height))reach=Math.max(.1,Math.min(reach,height/-Math.sin(o.pitch*rad)));
    }
    var core:MovieClip=body.elderBeamRig.core;
    var originWorld:Object=this.elderBeamPoint(body,_root.gameworld,0,0);
    var aboveWorld:Object=this.elderBeamPoint(body,_root.gameworld,0,100);
    var depthScale:Number=.00255*Math.sqrt(Math.pow(aboveWorld.x-originWorld.x,2)+Math.pow(aboveWorld.y-originWorld.y,2));
    var cosYaw:Number=Math.cos(o.yaw*rad)*poseDir,sinYaw:Number=Math.sin(o.yaw*rad);
    o.sensorDepth=core.depthAxis._x;
    var apertureZ:Number=o.sensorDepth+core.depthAxis._y*lane+core.depthCross._x*cosYaw
                         -core.depthCross._y*Math.sin(o.pitch*rad)*sinYaw;
    o.beamNearZ=this.Z轴坐标+depthScale*apertureZ;
    o.beamFarZ=o.beamNearZ+depthScale*lane*reach;
    o.beamLaneRadius=48*depthScale;
    this.elderBeamPaint(body,o,gun,stage,t,t>114?2:(t>=8?1:0),1+w*(projected-1),reach);
    o.sweepAngle=Math.atan2(cy,Math.abs(cx))/rad;
    this.elderCombatStats.phase_sweepBeamRot=o.rotation;
    this.elderCombatStats.phase_sweepBeamTurns=o.sweepDirChanges;
};


// Only the portion inside the victim's lane can intersect its actual screen-space silhouette.
// The full polygon already checked the perpendicular axis. The remaining SAT axes are X, Y
// and the normal to the width vector, evaluated on the depth-clipped segment.
elderBeamLaneOverlap=function(snapshot:Object,box:Object,lane:Number):Boolean {
    var radius:Number=snapshot.radius+.255*Math.min(10,(box.right-box.left)*.25);
    var dz:Number=snapshot.farZ-snapshot.nearZ,low:Number=0,high:Number=1;
    if(Math.abs(dz)<.001){
        return Math.abs(lane-snapshot.nearZ)<=radius;
    }
    var a:Number=(lane-radius-snapshot.nearZ)/dz,b:Number=(lane+radius-snapshot.nearZ)/dz;
    low=Math.max(0,Math.min(a,b));high=Math.min(1,Math.max(a,b));
    if(low>high)return false;
    var x1:Number=snapshot.x+low*snapshot.dx,x2:Number=snapshot.x+high*snapshot.dx;
    var y1:Number=snapshot.y+low*snapshot.dy,y2:Number=snapshot.y+high*snapshot.dy;
    if(Math.max(x1,x2)+Math.abs(snapshot.nx)<box.left || Math.min(x1,x2)-Math.abs(snapshot.nx)>box.right ||
       Math.max(y1,y2)+Math.abs(snapshot.ny)<box.top || Math.min(y1,y2)-Math.abs(snapshot.ny)>box.bottom)return false;
    var den:Number=snapshot.dx*snapshot.ny-snapshot.dy*snapshot.nx;
    if(Math.abs(den)<.0001)return true;
    var t:Number=(((box.left+box.right)*.5-snapshot.x)*snapshot.ny-((box.top+box.bottom)*.5-snapshot.y)*snapshot.nx)/den;
    var extent:Number=((box.right-box.left)*Math.abs(snapshot.ny)+(box.bottom-box.top)*Math.abs(snapshot.nx))*.5/Math.abs(den);
    return t+extent>=low && t-extent<=high;
};
