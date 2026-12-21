import flash.geom.Matrix;
import org.flashNight.arki.unit.Action.Shoot.GunPoseMath;
import cfn532.ContactKernel;

/** Standalone test FLA only. Does not bind _root.gameworld or production events. */
class cfn532.ContactProbe {
    private static var passed:Number;
    private static var failed:Number;

    private static function check(value:Boolean, label:String):Void {
        if (value) passed++;
        else { failed++; trace("[TEST_FAIL] CFN532 "+label); }
    }
    private static function near(a:Number, b:Number, tolerance:Number):Boolean {
        return (a-a)==0 && (b-b)==0 && Math.abs(a-b)<tolerance;
    }
    private static function scalarTests():Void {
        check(ContactKernel.forward(0,0,1,0,0.000001001,0),"above epsilon");
        check(!ContactKernel.forward(0,0,1,0,0.000000999,0),"below epsilon");
        check(!ContactKernel.forward(0,0,1,0,0.000001,0),"exact epsilon");
        check(!ContactKernel.forward(0,0,1,0,0,0),"coincident origin");
        check(!ContactKernel.forward(0,0,1,0,0,10),"exact axial zero");
        check(!ContactKernel.forward(0,0,1,0,-0.000000001,10),"negative axial small epsilon");
        check(!ContactKernel.forward(0,0,1,0,0.000000001,10),"positive below-contract epsilon");
        check(!ContactKernel.forward(0,0,0,0,10,0),"degenerate axis");
        check(!ContactKernel.forward(0,0,NaN,0,10,0),"NaN axis");
        check(!ContactKernel.forward(0,0,1,0,Number.POSITIVE_INFINITY,0),"infinite target");
        check(!ContactKernel.forward(0,0,1e308,0,1e308,0),"arithmetic overflow");
        check(ContactKernel.forward(0,0,-0.01,-1,-1,-100),"near-vertical normal negative-X");
        check(!ContactKernel.forward(-47.53,-205.67,-0.3064,-0.9519,-28,-145),"prior scalar reverse witness");
        var sign:Number;
        var scale:Number;
        for (sign=-1; sign<2; sign+=2) {
            for (scale=1; scale<10000; scale*=16) {
                check(ContactKernel.forward(sign*10,-20,sign*scale,scale,sign*30,0),"mirror/axis scale forward");
                check(!ContactKernel.forward(sign*10,-20,sign*scale,scale,sign*(-10),-40),"mirror/axis scale reverse");
            }
        }
        var plan:Object={};
        var basis:Object={pivotX:0,pivotY:0,span:70,boreOffset:0,bindBoreAngle:0,lengthAlong:180};
        check(GunPoseMath.aimAngle(plan,0,0,40,0,0,0,-90,90),"real aimAngle accepts point before muzzle");
        check(GunPoseMath.planLongAim(plan,basis,40,0),"real planLongAim accepts synthetic short range");
        check(near(plan.tuck,36.4,0.000001),"real bounded tuck");
        check(!ContactKernel.forward(180-plan.tuck,0,plan.cos,plan.sin,40,0),"pose validity does not imply forward departure");
        check(!GunPoseMath.aimAngle(plan,0,0,0,0,0,0,-90,90),"real aimAngle zero input");
        check(!GunPoseMath.aimAngle(plan,0,0,NaN,0,0,0,-90,90),"real aimAngle invalid input");
    }
    private static function nativeTransforms(host:MovieClip):Void {
        var world:MovieClip=host.createEmptyMovieClip("cfn532_world",host.getNextHighestDepth());
        world._x=80; world._y=40; world._xscale=140; world._yscale=75; world._rotation=13;
        var actor:MovieClip=world.createEmptyMovieClip("actor",1);
        actor._x=17; actor._y=4; actor._xscale=-100;
        var holder:MovieClip=actor.createEmptyMovieClip("holder",1);
        holder._rotation=-45; holder._xscale=75; holder._yscale=75;
        var skin:MovieClip=holder.createEmptyMovieClip("skin",1);
        skin._xscale=-80; skin._yscale=80;
        var tip:MovieClip=skin.createEmptyMovieClip("tip",1);
        tip._x=320.5; tip._y=38.25;
        var mouth:Object={x:tip._x,y:tip._y};
        var axis:Object={x:tip._x+256,y:tip._y};
        var alternate:Object={x:0,y:0};
        skin.localToGlobal(mouth); world.globalToLocal(mouth);
        skin.localToGlobal(axis); world.globalToLocal(axis);
        tip.localToGlobal(alternate); world.globalToLocal(alternate);
        check(near(mouth.x,alternate.x,0.1) && near(mouth.y,alternate.y,0.1),"native two muzzle sampling routes agree within twip transform rounding");
        var ax:Number=axis.x-mouth.x;
        var ay:Number=axis.y-mouth.y;
        check(ContactKernel.forward(mouth.x,mouth.y,ax,ay,mouth.x+ax,mouth.y+ay),"native nested negative determinant forward");
        check(!ContactKernel.forward(mouth.x,mouth.y,ax,ay,mouth.x-ax,mouth.y-ay),"native nested negative determinant reverse");
        check(!ContactKernel.forward(mouth.x,mouth.y,ax,ay,mouth.x,mouth.y),"native muzzle coincidence");
        actor._xscale=100;
        mouth.x=tip._x; mouth.y=tip._y; axis.x=tip._x+256; axis.y=tip._y;
        skin.localToGlobal(mouth); world.globalToLocal(mouth);
        skin.localToGlobal(axis); world.globalToLocal(axis);
        check(ContactKernel.forward(mouth.x,mouth.y,axis.x-mouth.x,axis.y-mouth.y,axis.x,axis.y),"native actor flip resampled before departure");
        world.removeMovieClip();
    }
    private static function intentTests():Void {
        var w:Object={}; var actor:Object={}; var target:Object={}; var weapon:Object={};
        var a:Object={valid:true,worldToken:w,actorToken:actor,targetToken:target,weaponToken:weapon,frame:10,sequence:17,slot:"long"};
        var b:Object={valid:true,alive:true,paused:false,reloading:false,worldToken:w,actorToken:actor,targetToken:target,weaponToken:weapon,frame:10,sequence:17,slot:"long"};
        check(ContactKernel.sameIntent(a,b),"same transaction snapshot");
        b.targetToken={}; check(!ContactKernel.sameIntent(a,b),"target replaced"); b.targetToken=target;
        b.weaponToken={}; check(!ContactKernel.sameIntent(a,b),"weapon replaced"); b.weaponToken=weapon;
        b.worldToken={}; check(!ContactKernel.sameIntent(a,b),"world generation replaced"); b.worldToken=w;
        b.slot="pistol2"; check(!ContactKernel.sameIntent(a,b),"slot mismatch"); b.slot="long";
        b.frame=11; check(!ContactKernel.sameIntent(a,b),"prepared frame expired"); b.frame=10;
        b.sequence=18; check(!ContactKernel.sameIntent(a,b),"fire sequence changed"); b.sequence=17;
        b.alive=false; check(!ContactKernel.sameIntent(a,b),"target died"); b.alive=true;
        b.paused=true; check(!ContactKernel.sameIntent(a,b),"paused snapshot"); b.paused=false;
        b.reloading=true; check(!ContactKernel.sameIntent(a,b),"reload owns presentation"); b.reloading=false;
        b.valid=false; check(!ContactKernel.sameIntent(a,b),"scope expired");
        var budget:Object={frame:-1,sequence:-1,used:0};
        check(ContactKernel.takeBudget(budget,0,0),"first exception budget");
        check(!ContactKernel.takeBudget(budget,0,0),"same failed request cannot retry");
        check(ContactKernel.takeBudget(budget,0,1),"second exception budget");
        check(!ContactKernel.takeBudget(budget,0,2),"per-frame budget exhausted");
        check(!ContactKernel.takeBudget(budget,1,2),"exhausted request remains retired next frame");
        check(ContactKernel.takeBudget(budget,1,3),"new request next frame recovers");
        check(!ContactKernel.takeBudget(budget,0,4),"out-of-order frame rejected");
        check(!ContactKernel.takeBudget(budget,NaN,4),"invalid frame rejected");
        var remaining:Number=10;
        var shots:Number=0;
        var permit:Boolean=false;
        if (permit) { remaining--; shots++; }
        check(remaining==10 && shots==0,"fixture pre-commit reject conserves ammo");
        remaining--; // Deliberately wrong: irreversible action precedes rejection.
        if (permit) shots++;
        check(remaining!=10 && shots==0,"negative control detects ammo-without-shot");
    }
    private static function budgetStress():Void {
        var budget:Object={frame:-1,sequence:-1,used:0};
        var frame:Number; var attempt:Number; var admitted:Number;
        var sequence:Number=0; var total:Number=0; var duplicateAccepted:Number=0;
        var maxFrame:Number=0; var started:Number=getTimer();
        // 128 synthetic callers/frame covers repeated failure and contention.
        // No game skill, damage settlement, or callback scheduler is executed.
        for (frame=0;frame<300;frame++) {
            admitted=0;
            for (attempt=0;attempt<128;attempt++) {
                if (ContactKernel.takeBudget(budget,frame,sequence)) admitted++;
                if (ContactKernel.takeBudget(budget,frame,sequence)) duplicateAccepted++;
                sequence++;
            }
            if (admitted>maxFrame) maxFrame=admitted;
            total+=admitted;
        }
        check(total==600 && maxFrame==2,"continuous-failure shared per-frame ceiling");
        check(duplicateAccepted==0,"continuous-failure duplicate requests denied");
        trace("CFN532_BUDGET_STRESS frames=300 callersPerFrame=128 fullAnalyses="+total+" maxFrame="+maxFrame+" duplicateAccepted="+duplicateAccepted+" batchMs="+(getTimer()-started)+" production_calls=NOT_RUN");
    }
    public static function runAllTests(host:MovieClip):Void {
        passed=0; failed=0;
        trace("CFN532_NATIVE_BEGIN baseline=7dec25f1acabc77ae7a2dad04075d83f9700a5bf layers=kernel,real-GunPoseMath,native-transform,mock-transaction");
        scalarTests(); nativeTransforms(host); intentTests(); budgetStress();
        trace("CFN532_NATIVE_RESULT passed="+passed+" failed="+failed+" actual_settlement=NOT_RUN real_pose=NOT_RUN avm1_frame_budget=NOT_RUN");
    }

    // A: matched scalar load, no new gate; B: exactly one gate/shot;
    // C: deliberately wrong gate-per-pellet negative-cost control.
    private static function batch(variant:Number, count:Number, span:Number, behind:Boolean):Number {
        var accepted:Number=0; var i:Number; var j:Number;
        var x:Number=behind ? -40 : 400;
        for (i=0; i<count; i++) {
            if (variant==0) { if (x>0.000001) accepted++; }
            else if (variant==1) { if (ContactKernel.forward(0,0,256,0,x,-70)) accepted++; }
            else {
                for (j=0; j<span; j++) if (ContactKernel.forward(0,0,256,0,x,-70)) accepted++;
            }
        }
        return accepted;
    }
    public static function startBench(host:MovieClip, iterations:Number, warm:Boolean):Void {
        if ((iterations-iterations)!=0 || !(iterations>0) || iterations>8192 || iterations%1!=0) {
            trace("[TEST_FAIL] CFN532 invalid benchmark iterations"); return;
        }
        var tick:MovieClip=host.createEmptyMovieClip("cfn532_bench",host.getNextHighestDepth());
        var frames:Number=48;
        tick.state={iterations:iterations,warm:warm,index:0,previous:getTimer(),frames:frames,
            raw:new Array(frames),cost:new Array(frames),sink:0,started:getTimer()};
        if (warm) batch(1,1024,5,false);
        trace("CFN532_BENCH_BEGIN baseline=7dec25f1acabc77ae7a2dad04075d83f9700a5bf iterations="+iterations+" warm="+warm+" mode=kernel-ABBA groups=4,5,9 mock=true");
        tick.onEnterFrame=function():Void { cfn532.ContactProbe.benchFrame(this); };
    }
    public static function benchFrame(tick:MovieClip):Void {
        var state:Object=tick.state;
        var index:Number=state.index;
        var now:Number=getTimer();
        // Callback samples are not production FPS; record stalls rather than hiding them.
        state.raw[index]=now-state.previous; state.previous=now;
        var group:Number=(index/8)|0;
        var span:Number=group%3==0 ? 4 : (group%3==1 ? 5 : 9);
        var behind:Boolean=group>2;
        var offset:Number=index%8;
        var variant:Number=(offset==0 || offset==3 || offset==5 || offset==6) ? 0 : 1;
        var started:Number=getTimer();
        var sink:Number=batch(variant,state.iterations,span,behind);
        var elapsed:Number=getTimer()-started;
        state.cost[index]={variant:variant,span:span,behind:behind,ms:elapsed,sink:sink};
        state.sink+=sink; state.index=index+1;
        if (state.index<state.frames && getTimer()-state.started<30000) return;
        delete tick.onEnterFrame;
        var i:Number; var row:Object;
        for (i=0;i<state.index;i++) {
            row=state.cost[i];
            trace("CFN532_BENCH_ROW index="+i+" variant="+row.variant+" span="+row.span+" behind="+row.behind+" batchMs="+row.ms+" callbackDeltaMs="+state.raw[i]+" sink="+row.sink);
        }
        // Negative-cost control is out of timed ABBA blocks; not comparable frame data.
        started=getTimer();
        sink=batch(2,state.iterations,9,false);
        trace("CFN532_BENCH_NEGATIVE kind=per-pellet span=9 batchMs="+(getTimer()-started)+" gates="+(state.iterations*9)+" sink="+sink);
        trace("CFN532_BENCH_END frames="+state.index+" expectedFrames="+state.frames+" sink="+state.sink+" elapsedMs="+(getTimer()-state.started)+" production_fps=NOT_RUN");
        tick.removeMovieClip();
    }
}
