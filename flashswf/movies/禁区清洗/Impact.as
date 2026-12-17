// 坐标全部是世界脚点。画面内的纵深由 SceneManager 放置的后景元件提供。
// 弹坑只画一次。尘土和弧光沿固定轨迹分帧展开，不消耗战斗随机序列。
function hkDust(g:MovieClip,x:Number,y:Number,w:Number,h:Number,tint:Number,alpha:Number,phase:Number):Void {
    if(alpha<1 || w<=0 || h<=0)return;
    g.lineStyle();g.beginFill(tint,alpha);
    for(var j:Number=0;j<=12;j++){
        var a:Number=j*Math.PI/6;
        var r:Number=1+0.13*Math.sin(5*a+phase)+0.08*Math.cos(3*a-phase);
        var dx:Number=x+w*r*Math.cos(a),dy:Number=y+h*r*Math.sin(a);
        if(j==0)g.moveTo(dx,dy);else g.lineTo(dx,dy);
    }
    g.endFill();
}
function hkArc(g:MovieClip,x:Number,y:Number,tx:Number,ty:Number,seed:Number,amp:Number):Void {
    for(var pass:Number=0;pass<2;pass++){
        g.lineStyle(pass==0?4:1,pass==0?0x318CD6:0xE1FEFF,pass==0?45:98);
        g.moveTo(x,y);
        for(var j:Number=1;j<=10;j++){
            var a:Number=j*0.1;
            var f:Number=j==10?0:amp;
            g.lineTo(x+(tx-x)*a+Math.cos(seed-j*17)*f,y+(ty-y)*a+Math.sin(seed+j*29)*f);
        }
    }
}
function hkScar(x:Number,z:Number,size:Number):Void {
    if(typeof _root.add2map!="function")return;
    var c:MovieClip=this.createEmptyMovieClip("burn",8);
    c._x=x;c._y=z;
    var key:Number=0.05*x+z;
    hkDust(c,0,0,size,size*.31,0x47382F,64,key);
    hkDust(c,0,0,size*.83,size*.24,0x171E24,79,key+.3);
    for(var i:Number=0;i<9;i++){
        var a:Number=key+i*0.71;
        var u:Number=Math.cos(a)*size,v:Number=Math.sin(a)*size*.32;
        c.lineStyle(1.7,0x151C21,77);c.moveTo(u*.6,v*.63);
        c.lineTo(u*1.02-3,v*1.08+1);c.lineTo(u*(1.36+.35*Math.sin(a*3)),v*1.4);
        c.lineStyle(1,0xE39855,48);c.moveTo(u*.74,v*.72);c.lineTo(u*.83-3,v*.78);
    }
    _root.add2map(c,2);c.removeMovieClip();
}
function hkBlast(g:MovieClip,p:Object,age:Number):Void {
    var x:Number=p.x,z:Number=p.z;
    var s:Number=p.kind==1?.64:p.kind==3?1.08:1.25;
    var fade:Number=1-age/26;
    if(age<8){
        hkDust(g,x,z,76*s,22*s,0x4093CF,47*(1-age/8),p.x);
        hkDust(g,x,z-9,38*s,21*s,0xC7F6FF,91*(1-age/8),p.z);
        hkArc(g,x,z,x+Math.cos(age*7)*88*s,z-8,age*15,5);
    }
    for(var i:Number=0;i<13;i++){
        var v:Number=(i%2==0?-1:1)*(1.5+3.5*Math.abs(Math.sin(p.x+i*21)))*s;
        var lift:Number=(1.6+6*Math.abs(Math.cos(i*12+p.z)))*s;
        var t:Number=age-(i%4);
        if(t<0)continue;
        var dx:Number=x+v*t,dy:Number=z-lift*t+.28*t*t;
        if(i<8){
            var q:Number=(4+Math.sqrt(t)*4.5)*s;
            hkDust(g,x+v*t*.45,z-1.38*t-i*.7,q*1.6,q,i%2==0?0x57565A:0xC6B59B,55*fade,p.z+i);
        }
        if(dy<z+2){
            g.lineStyle(i%3==0?3:1.6,i%3==0?0x252326:0xFFBF65,90*fade);
            g.moveTo(dx,dy);g.lineTo(dx-v,dy+lift-.56*t);
        }
    }
}
function hkMachine(u:MovieClip):Boolean {
    return u.魔法抗性.机械!=undefined || u.label.机械===true || typeof u.vehicleStasis=="function";
}
// 仅本地图敌方机械用固定的基础威力修正，保留波抗、护盾和击杀回调。
// 天网步行机的原电抗为 -100，摩托为 -40，蜘蛛 -25 且波抗 10。
// 以原倍率与基准波倍率之比校准，不从运行时抗性反算，不抵消抗性增益。
function hkWavePower(u:MovieClip,power:Number):Number {
    if(u.是否为敌人!==true || u===this._parent[_root.控制目标] || u.宠物属性!=null || !hkMachine(u))return power;
    if(typeof u.vehicleStasis=="function")return power*(u.vBoss?1.25/.9:1.4);
    return power*2;
}
function hkHit(u:MovieClip,power:Number,x:Number,z:Number,playerBeam:Boolean):Void {
    // 原生击倒率为零会强制破韧。持续束擦过主角时按正常冲击公式结算，保留走出机会。
    var impact:Number=playerBeam?100:0;
    var packet:Object={声音:"",霰弹值:1,子弹散射度:0,发射效果:"",子弹种类:"普通爆炸",
        子弹威力:this.hkWavePower(u,power),子弹速度:0,Z轴攻击范围:50,击倒率:impact,不硬直:true,
        水平击退速度:0,垂直击退速度:0,命中率:100000,击中地图效果:"",击中后子弹的效果:"",
        伤害类型:"魔法",魔法伤害属性:"波",友军伤害:true,子弹敌我属性:true,
        发射者:this._name,产生源:this._name,shootX:x,shootY:z,shootZ:z};
    var b:Object=this.hkFactory.createSettlementBullet(packet,this);
    this.hkQueue.injectHit(b,this,u,u._x,u._y,1,true);
}
// 战机仍按固定弹着点结算。收集后再提交，避免死亡回调改变遍历顺序。
function hkResolve(p:Object):Void {
    var w:MovieClip=this._parent;
    var list:Array=[];
    var sweep:Boolean=p.kind==1;
    for(var key:String in w){
        var u:MovieClip=w[key];
        if(!this.hkLive(u,w) || !this.hkInside(u,p,p.rx,p.rz))continue;
        var slot:Object=this.hkContacts["$"+key];
        if(slot==undefined || slot.id!==u.dispatcher){
            slot={id:u.dispatcher,count:0};this.hkContacts["$"+key]=slot;
        }
        if(slot.count>=(u!==w[_root.控制目标] && hkMachine(u)?2:1))continue;
        slot.count++;
        list.push(u);
    }
    for(var i:Number=0;i<list.length;i++)this.hkApply(list[i],sweep?780:1320,p.x,p.z,false);
}
function hkLive(u:MovieClip,w:MovieClip):Boolean {
    return typeof u=="movieclip" && u._parent===w && u!==this && u.hp>0 && !u.element &&
        u.dispatcher!=null && !isNaN(u._x) && !isNaN(u.Z轴坐标);
}
function hkApply(u:MovieClip,power:Number,x:Number,z:Number,playerBeam:Boolean):Void {
    if(!this.hkLive(u,this._parent))return;
    this.hkHit(u,power,x,z,playerBeam);
    this.hkHits++;
}
// 大型车体以两轮或履带的接地范围计算，步行者、友军与战宠用脚点。
function hkInside(u:MovieClip,p:Object,rx:Number,rz:Number):Boolean {
    var body:Boolean=typeof u.vehicleStasis=="function";
    var dx:Number=(u._x-p.x)/(rx+(body?(u.vBoss?87:56):0));
    var dz:Number=(u.Z轴坐标-p.z)/(rz+(body?(u.vBoss?23:10):0));
    return dx*dx+dz*dz<=1;
}
function hkRecord(b:Object,u:MovieClip):Object {
    var key:String="$"+u._name;
    var c:Object=b.contacts[key];
    if(c==undefined || c.id!==u.dispatcher){
        c={id:u.dispatcher,next:0,relay:-1,phase:-1};
        b.contacts[key]=c;
    }
    return c;
}
// 每发只打一次扩散带，已扫空的内侧不补判。两发交叠处给主角一次保护。
// 光束只在脚下结算，每 3 帧采样，主角每 45 帧至多一次，其他对象间隔至少 15 帧。灼痕不补伤害。
function hkArea(p:Object,r:Number,cut:Boolean):Void {
    var w:MovieClip=this._parent;
    var hero:MovieClip=w[_root.控制目标];
    var list:Array=[];
    var k:Number=this.hkFrame;
    for(var key:String in w){
        var u:MovieClip=w[key];
        if(!this.hkLive(u,w) || !this.hkInside(u,p,r*p.rx,r*p.rz))continue;
        if(cut){
            var c:Object=this.hkRecord(p,u);
            if(k<c.next || c.relay==k)continue;
            c.next=k+(u===hero?45:15);
        }else{
            if(r>.35 && this.hkInside(u,p,(r-.17)*p.rx,(r-.17)*p.rz))continue;
            if(p.touched[key]===u.dispatcher || u===hero && this.hkPairGuard===u.dispatcher)continue;
            p.touched[key]=u.dispatcher;
            if(u===hero)this.hkPairGuard=u.dispatcher;
        }
        list.push(u);
    }
    for(var i:Number=0;i<list.length;i++){
        var target:MovieClip=list[i];
        var power:Number=target===hero?(cut?660:1540):(cut?1480:3140);
        this.hkApply(target,power,p.x,p.z,cut && target===hero);
    }
}
// 过载每 9 帧点亮一组敌人，落弹在第 6 帧结算。每人最多 6 次，间隔 27 帧。
// 同一拍接地和落弹重合时只提交较强一段。玩家、盟友、战宠一律只用接地判定。
function hkConduct(b:Object,t:Number):Void {
    var w:MovieClip=this._parent;
    if(this.hkWaveStart>0 && this.hkClock-this.hkWaveStart<1080){
        b.links.length=0;b.flashes.length=0;b.lift=-99;return;
    }
    var hero:MovieClip=w[_root.控制目标];
    if(t<b.span && t%9==0){
        b.links.length=0;
        for(var key:String in w){
            var u:MovieClip=w[key];
            if(!this.hkLive(u,w) || u===hero || u.是否为敌人!==true || u.宠物属性!=null)continue;
            var c:Object=this.hkRecord(b,u);
            if(c.phase<0)c.phase=b.serial++%3;
            // 已在下一组的敌人共用一次仰射提示。只记录演出帧，不预订该单位。
            if(t+9<b.span && c.phase==(t/9+1)%3)b.lift=t;
            if(c.phase!=t/9%3)continue;
            c.relay=this.hkFrame+6;
            b.links.push({unit:u,id:u.dispatcher,at:t});
        }
    }
    // 同批追击弹无论有几名目标，最多一声离膛、一次着地。
    if(t<b.span && t%9==0 && b.links.length>0)_root.播放音效("dz_rocket.wav");
    if(t%9==6)b.flashes.length=0;
    for(var i:Number=b.links.length-1;i>=0;i--){
        var a:Object=b.links[i];
        var target:MovieClip=a.unit;
        if(!this.hkLive(target,w) || target.dispatcher!==a.id || target===hero ||
           target.是否为敌人!==true || target.宠物属性!=null){
            b.links.splice(i,1);continue;
        }
        var age:Number=t-a.at;
        if(age>8){b.links.splice(i,1);continue;}
        // 落弹的闪光贴近外壳上沿。只读取现有世界包围盒，未就绪时退回脚点。
        var z:Number=target.Z轴坐标;
        var y:Number=z;
        var box:Object=target.aabbCollider;
        if(box!=undefined && box.top<z-20 && box.top>z-420)y=box.top+Math.min(16,(z-box.top)*.15);
        if(age<6)this.hkBranch(this.hkFx,a,target._x,z,y,age,i);
        if(age==6){
            if(b.flashes.length==0)_root.播放音效("dz_arc.wav");
            b.flashes.push({x:target._x,z:z,y:y,t:t});
            var hpMax:Number=target.hp满血值>0?target.hp满血值:target.hp;
            var floor:Number=this.hkInside(target,b,b.rx,b.rz)?1480:1220;
            this.hkApply(target,Math.max(floor,hpMax*.095),target._x,target.Z轴坐标,false);
        }
    }
}
