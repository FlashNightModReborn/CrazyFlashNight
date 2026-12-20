// 本场景的两种攻击。相机只读取坐标，所有位移、音效和结算只在 hkPlay 推进。
function hkPrepareTank(kind:Number):Void {
    var pair:Boolean=kind==2;
    var beam:Object={at:pair?149:45,span:pair?108:162,rx:82,rz:37,vx:0,vz:0,
        l:{side:-1},r:{side:1},trail:[],links:[],flashes:[],lift:-99,contacts:{},serial:0,overload:!pair};
    this.hkCut=beam;
    this.hkEnd=beam.at+beam.span+24;
    if(pair){
        // 在预告前把两个中心约束到当时可见的路面，避免跟着靠边的重型信号打到画外。
        var inset:Number=Math.min(328,this.hkWidth*.36);
        this.hkAimX=Math.max(this.hkEntry+inset,Math.min(this.hkEntry+this.hkWidth-inset,this.hkAimX));
        var roadTop:Number=Math.max(_root.Ymin,this.hkTop);
        var roadEnd:Number=Math.min(_root.Ymax,this.hkTop+Stage.height*100/this._parent._yscale);
        var gap:Number=13;
        if(roadEnd>roadTop){
            var visible:Number=roadEnd-roadTop;
            gap=Math.min(13,visible*.22);
            var low:Number=roadTop+Math.min(49,visible*.4);
            var high:Number=roadEnd-Math.min(82,visible*.45);
            this.hkAimZ=Math.max(low,Math.min(high,this.hkAimZ));
        }
        // 先锁定两个着地点。第二发留出半秒，让第一圈的扩散可以读清。
        for(var j:Number=0;j<2;j++){
            var side:Number=(j==0?-1:1)*this.hkSign;
            var x:Number=Math.max(_root.Xmin+32,Math.min(_root.Xmax-32,this.hkAimX+side*120));
            var z:Number=this.hkAimZ+side*gap;
            this.hkShots.push({x:x,z:z,at:45+16*j,side:side,flight:12,rx:234,rz:83,kind:2,touched:{}});
        }
    }
    this.hkHold(pair?92:59);
    _root.播放音效("dz_charge.wav");
}
function hkHold(duration:Number):Void {
    var w:MovieClip=this._parent;
    this.hkHoldEnd=this.hkClock+duration;
    w.__hkHoldUntil=_root.帧计时器.当前帧数+duration;
    _global.ASSetPropFlags(w,["__hkHoldUntil"],1,false);
}
// 先把光斑投到主角侧面，预告期间不动。前 24 帧沿箭头进入原位，然后每 8 帧读取一次脚点，转向有惯性。
// 速度以横向 2.2、纵深 1.1 为椭圆上限，斜向不会叠加提速。绝不挪动车体。
function hkTrain(b:Object,t:Number):Void {
    var u:MovieClip=this._parent[_root.控制目标];
    if(t==-44){
        b.dir=u._x<(_root.Xmin+_root.Xmax)*.5?-1:1;
        b.x=u._x-b.dir*119;b.z=u.Z轴坐标;
        if(isNaN(b.z))b.z=this.hkAimZ;
        b.tx=u._x;b.tz=b.z;
        b.lastX=b.x;b.lastZ=b.z;
        if(!b.overload){this.hkHold(59);_root.播放音效("dz_charge.wav");}
    }
    if(t<0 || t>=b.span)return;
    if(t>=24 && t%8==0 && u.hp>0 && !isNaN(u.Z轴坐标)){
        b.tx=u._x;b.tz=u.Z轴坐标;
    }
    var dx:Number=b.tx-b.x,dz:Number=b.tz-b.z;
    if(isNaN(dx) || isNaN(dz))return;
    var scale:Number=Math.max(7,Math.sqrt(dx*dx+4*dz*dz)/2.2);
    b.vx+=(dx/scale-b.vx)*.24;
    b.vz+=(dz/scale-b.vz)*.24;
    b.x=Math.max(_root.Xmin,Math.min(_root.Xmax,b.x+b.vx));
    b.z=Math.max(_root.Ymin,Math.min(_root.Ymax,b.z+b.vz));
}
function hkTankAction(g:MovieClip,k:Number):Void {
    var b:Object=this.hkCut;
    var t:Number=k-b.at;
    if(t>=-44)this.hkTrain(b,t);
    // 用最后十个有效帧的短促升调确认即将开火。低帧率时长蓄能可能已经播完。
    if(t==-10 || (!b.overload && k==35))_root.播放音效("dz_prime.wav");
    this.hkRenderRays();
    for(var j:Number=0;j<this.hkShots.length;j++){
        var p:Object=this.hkShots[j];
        var a:Number=k-p.at-p.flight;
        if(a<0){
            this.hkWarn(g,p,k-9-j*12,-a,false);
            if(k==p.at)_root.播放音效("dz_cannon.wav");
        }else if(a<32){
            if(a==0){
                this.hkScar(p.x,p.z,68);
                _root.播放音效("dz_pulse.wav");
            }
            var r:Number=.34+.66*Math.min(1,a/18);
            if(a<=18 && a%3==0)this.hkArea(p,r,false);
            this.hkSpread(g,p,a,r);
        }
    }
    if(t< -44)return;
    if(t<0){
        this.hkWarn(g,b,t+44,-t,true);
        return;
    }
    if(t<b.span){
        // 两段 0.8 秒切割声交错衔接。暂停、清场或换图即停止续播。
        if(t==0)_root.播放音效("dz_lance.wav");
        else if(t%12==9)_root.播放音效(t%24==9?"dz_burn.wav":"dz_sear.wav");
        if(t%3==0){
            this.hkArea(b,1,true);
            b.trail.push({x:b.x,z:b.z,t:t});
            if(b.trail.length>26)b.trail.shift();
        }
        var dx:Number=b.x-b.lastX,dz:Number=b.z-b.lastZ;
        if(t==0 || dx*dx+4*dz*dz>=1024){
            this.hkScar(b.x,b.z,45);
            b.lastX=b.x;b.lastZ=b.z;
        }
    }
    if(b.overload)this.hkConduct(b,t);
    this.hkRift(g,b,t);
    if(t==b.span)_root.播放音效("dz_trip.wav");
}
