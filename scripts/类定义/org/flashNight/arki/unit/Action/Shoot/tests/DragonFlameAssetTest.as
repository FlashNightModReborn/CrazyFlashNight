import flash.display.BitmapData;
import flash.geom.Matrix;
import org.flashNight.arki.bullet.BulletComponent.Utils.ShootingAngleCalculator;
import org.flashNight.arki.bullet.Factory.BulletFactory;
import org.flashNight.arki.component.Collider.ColliderFactoryRegistry;
import org.flashNight.arki.unit.Action.Shoot.WeaponFireCore;
import org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager;
import org.flashNight.arki.unit.UnitUtil;
import org.flashNight.gesh.xml.XMLParser;
import org.flashNight.neur.Event.EventDispatcher;

/**
 * #454: production actor, equipment, projectile and child timelines. Fixed poses
 * and zero spread isolate the art. No AI, inventory, map hits or damage queue.
 */
class org.flashNight.arki.unit.Action.Shoot.tests.DragonFlameAssetTest {
    private static var world:MovieClip, actor:MovieClip, driver:MovieClip, shot:MovieClip;
    private static var weapon:Object, row:Object, cases:Array;
    private static var passed:Number, failed:Number, contacts:Number, index:Number, age:Number, last:Number;
    private static var done:Boolean, clocks:Object, repeats:Number;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else { failed++; trace("[TEST_FAIL] DragonFlame "+index+" "+label); }
    }

    public static function runAllTests():Void {
        passed=failed=contacts=age=0;
        done=false; index=-1; cases=[]; clocks={}; repeats=0;
        for (var side:Number=1; side>=-1; side-=2) {
            cases.push({merc:true, side:side, angle:0});
            for (var a:Number=-30; a<=30; a+=30) cases.push({merc:false, side:side, angle:a});
        }
        for (var i:Number=0; i<5; i++) check(_root["__dragonImport"+i]!=undefined,"RSL "+i);
        _root.装备引用配置={配置装扮:DressupReferenceManager.attach,刷新所有装扮:DressupReferenceManager.refreshAll};
        _root.主角函数={}; _root.暂停=false; _root.是否阴影=false;
        _root.播放音效=function():Void {};
        _root.初始化玩家模板=function():Void { DragonFlameAssetTest.dress(this); };
        _root.初始化主角模板=_root.初始化玩家模板;
        ColliderFactoryRegistry.init();
        world=_root.createEmptyMovieClip("__dragonWorld",30080);
        world._x=32; world._y=45; _root.gameworld=world;
        world.子弹区域=world.createEmptyMovieClip("projectiles",1);
        driver=_root.createEmptyMovieClip("__dragonDriver",30081);
        driver.onEnterFrame=function():Void {
            try { DragonFlameAssetTest.tick(); }
            catch (err) { DragonFlameAssetTest.check(false,"tick: "+err); DragonFlameAssetTest.finish(); }
        };
        var doc:XML=new XML(); doc.ignoreWhite=true;
        doc.onLoad=function(ok:Boolean):Void { DragonFlameAssetTest.loaded(ok,this); };
        doc.load("data/items/武器_长枪_特殊.xml");
    }

    private static function loaded(ok:Boolean, doc:XML):Void {
        if (done) return;
        if (ok) {
            var items:Array=XMLParser.configureDataAsArray(XMLParser.parseXMLNode(doc.firstChild).item);
            for (var i:Number=0;i<items.length;i++) if (items[i].name=="龙炎") weapon=items[i].data;
        }
        check(weapon.dressup=="枪-长枪-龙炎" && weapon.bullet=="火焰集束爆炸" && weapon.muzzle=="高爆枪火","real item links");
        if (failed) finish();
        else nextActor();
    }

    private static function dress(u:MovieClip):Void {
        u.stop(); u.hp=u.hp满血值=100; u.性别="男"; u.身高=row.merc?166:175;
        u.操控编号=-1; u.是否为敌人=row.merc; u.hasDressup=true; u.syncRefs={};
        u.dispatcher=new EventDispatcher(); u.version=index+1; u.被动技能={}; u.生命周期函数列表=[];
        u.状态="长枪站立"; u.攻击模式="长枪"; u.方向=row.side>0?"右":"左";
        u.myxscale=UnitUtil.getHeightPercentage(u.身高);
        u._xscale=u.myxscale*row.side; u._yscale=u.myxscale;
        u.长枪_装扮=weapon.dressup; u.长枪属性=weapon; u.长枪={name:"龙炎",value:{level:1,shot:0}};
        var upper:String=row.merc?"男变装-重甲":"男变装-Andy上装";
        var lower:String=row.merc?"男变装-重甲":"男变装-Andy下装";
        u.身体=upper+"身体"; u.上臂=upper+"上臂"; u.左下臂=upper+"左下臂"; u.右下臂=upper+"右下臂";
        u.屁股=lower+"屁股"; u.左大腿=lower+"左大腿"; u.右大腿=lower+"右大腿"; u.小腿=lower+"小腿";
        u.面具=row.merc?"男变装-重甲头部":"男变装-Andy装头"; u.头部装备数据={};
        u.脚=row.merc?"男变装-重甲鞋子":"男变装-Andy装鞋";
        u.左手=row.merc?"男变装-重甲手套左手":"男变装-Andy装手套左手";
        u.右手=row.merc?"男变装-重甲手套右手":"男变装-Andy装手套右手";
        if (row.merc) {
            u.刀_装扮="刀-热能武士刀";
            u.手枪_装扮=u.手枪2_装扮="枪-手枪-爆炎蒸汽";
        }
    }

    private static function nextActor():Void {
        if (actor) actor.removeMovieClip();
        if (++index==cases.length) { finish(); return; }
        row=cases[index]; age=last=0; shot=null;
        _root.控制目标="player"+index;
        actor=world.attachMovie("主角-男",row.merc?"热电阻":_root.控制目标,900001,{_x:360,_y:280,Z轴坐标:280});
        check(actor!=undefined,"native actor");
        if (!actor) { finish(); return; }
        dress(actor);
    }

    private static function tick():Void {
        if (done) return;
        if (++age>300) { check(false,"timeout"); finish(); return; }
        if (index<0) return;
        if (age==1) actor.gotoAndStop("长枪站立");
        if (age==4) DressupReferenceManager.refreshAll(actor);
        if (age<7) return;
        if (age==7) {
            actor.man.gotoAndPlay(row.angle==0?"射击":(row.angle<0?"上射击":"下射击"));
            var marker:MovieClip=actor.man.枪.枪.装扮.枪口位置;
            check(marker._parent===actor.长枪_引用 && isFinite(marker._x) && actor.man._totalframes==78,"real skin on shooting pose");
            if (!marker) { finish(); return; }
            var p:Object={发射者:actor._name,子弹种类:weapon.bullet,霰弹值:weapon.split,子弹速度:weapon.velocity,
                子弹散射度:0,角度偏移:row.angle,子弹威力:weapon.power,Z轴攻击范围:weapon.bulletsize};
            WeaponFireCore.updateMuzzlePosition(actor,marker,p);
            var angle:Number=ShootingAngleCalculator.calculate(p,actor);
            BulletFactory.prepareBulletData(p,actor);
            shot=BulletFactory.createBullet(p,actor,angle);
            check(shot._totalframes==15 && shot.aabbCollider!=null,"actual projectile with collision area");
            if (!shot) { finish(); return; }
            // Sample each real timeline frame once, advancing only free-flight movement.
            delete shot.onEnterFrame;
            var origin:Object={x:0,y:0};
            marker.localToGlobal(origin); shot.globalToLocal(origin);
            check(Math.abs(origin.x)<0.2 && Math.abs(origin.y)<0.2 && shot.xmov*row.side>0,"origin aligned before motion");
            trace("DF_BIRTH "+[index,actor.身高,row.side,row.angle,shot._x-actor._x,shot._y-actor._y,shot._rotation,origin.x,origin.y].join(" "));
        }
        if (shot._parent==undefined) {
            check(last>=14 && age<=24,"terminal frame removes projectile");
            nextActor(); return;
        }
        var f:Number=shot._currentframe;
        if (f==last) return;
        check(f==last+1,"continuous timeline "+f);
        if (f>1) shot.updateMovement(shot);
        last=f;
        if (f<15) sample(f);
    }

    private static function jetClip():MovieClip {
        for (var key:String in shot) {
            var c=shot[key];
            if (typeof c=="movieclip" && c._parent===shot && c._totalframes==14) return c;
        }
        return null;
    }

    private static function visibleSpan():Object {
        var image:BitmapData=new BitmapData(820,360,true,0);
        image.draw(shot,new Matrix(1,0,0,1,460,180));
        // Both authoring markers are filled with 1/255 alpha.
        var r:Object=image.getColorBoundsRect(0xf0000000,0,false);
        image.dispose();
        return {start:r.x-460,end:r.x+r.width-460,width:r.width,height:r.height};
    }

    // Leave four frozen Flash samples in the test window. No live actors,
    // bitmap serialization, input hooks or frame handlers after Complete.
    private static function showPose(f:Number, cell:Number):Void {
        var panel:MovieClip=_root.createEmptyMovieClip("__dragonSample"+cell,30100+cell);
        panel._x=(cell%2)*400;
        panel._y=Math.floor(cell/2)*250;
        var image:BitmapData=new BitmapData(400,250,false,0xff28323e);
        image.draw(world,new Matrix(0.8,0,0,0.8,158-0.8*shot.shootX,132-0.8*shot.shootY));
        panel.attachBitmap(image,1);
        panel.createTextField("label",2,12,6,375,24);
        panel.label.selectable=false;
        panel.label.textColor=0xffcc88;
        panel.label.text=(_root.dragonBaseline?"原版":"校准")+"   /   热电阻  ·  龙炎    F"+f;
    }

    private static function sample(f:Number):Void {
        var jet:MovieClip=jetClip();
        check((shot.area!=undefined)==(f<=5),"root area lifetime "+f);
        check((jet!=null)==(f<=9),"jet lifetime "+f);
        if (f<=5 && shot.area) {
            var box:Object=shot.area.getRect(shot);
            var expected:Array=f==1?[-15.25,101.37,-45.15,23.88]:(f<4?[-76.6,170.04,-78.05,56.76]:[-76.6,190.08,-90.85,69.57]);
            check(Math.abs(box.xMin-expected[0])<0.2 && Math.abs(box.xMax-expected[1])<0.2
                && Math.abs(box.yMin-expected[2])<0.2 && Math.abs(box.yMax-expected[3])<0.2,"original contact box "+f);
            contacts++;
        }
        if (jet && f<=5) {
            var full:Object=visibleSpan();
            var originalVisibility:Boolean=jet._visible;
            jet._visible=false;
            var without:Object=visibleSpan();
            jet._visible=originalVisibility;
            trace("DF_SPAN "+[index,f,jet._currentframe,jet._x,jet._y,jet._xscale,jet._yscale,jet._rotation,full.start,full.end,without.start,without.end].join(" "));
            check(without.start<0 && without.start>=-82 && without.end>45,"remaining explosion is visible "+f);
            if (_root.dragonBaseline) check(full.start<without.start-70,"reproduce rear plume "+f);
            else {
                check(full.start>=without.start-2 && jet._xscale>0,"no added rear plume "+f);
                // A hidden plume, a detached forward blob and a second flip all fail.
                var r:Object=jet.getRect(shot);
                check(originalVisibility && jet._alpha>=95 && r.xMin<=5 && r.xMax>80 && r.xMax<205 && Math.abs(jet._rotation-10.7)<0.1,
                    "jet stays connected, follows authored tilt and fits the burst "+f);
                if (f==1) check(full.end>without.end+25 && full.end<=105,"visible opening flame inside front edge");
            }
        }
        if (index==0) {
            var children:Array=[];
            for (var name:String in shot) {
                var child=shot[name];
                if (typeof child!="movieclip" || child._parent!==shot || child._totalframes<=1) continue;
                var depth:Number=child.getDepth();
                if (clocks[depth]!=undefined && clocks[depth]>child._currentframe) repeats++;
                clocks[depth]=child._currentframe;
                children.push(depth+":"+child._totalframes+":"+child._currentframe);
            }
            var span:Object=f<=5?full:visibleSpan();
            trace("DF_FRAME "+f+" "+(shot._x-shot.shootX)+" "+span.width+" "+span.height+" "+children.join(","));
            if (f==1 || f==4 || f==7 || f==12) showPose(f,f==12?3:(f-1)/3);
            if (f==14) {
                if (_root.dragonBaseline) check(repeats>0 && span.width>100,"reproduce end flash");
                else check(repeats==0 && span.width==0,"no child rewind or final flash");
            } else check(span.width>0,"visible burst or embers "+f);
        }
    }

    private static function finish():Void {
        if (done) return;
        done=true; delete driver.onEnterFrame;
        world.removeMovieClip();
        trace("DragonFlameAssetTest: "+passed+" passed, "+failed+" failed; "+index+" shots, "+contacts+" contact frames");
        _root.dragonDone();
    }
}
