import org.flashNight.arki.unit.Action.Shoot.WeaponFireCore;
import cfn532.ContactKernel;

/** Optional second isolated FLA: links the real projection method and its imports.
 * This does not execute executeShot, the queue, a renderer or game settlement. */
class cfn532.ContactProjectionProbe {
    public static function runAllTests():Void {
        var p:Object={shootX:-47.53,shootY:-205.67,shootZ:0};
        p.子弹速度=50;
        var projected:Boolean=WeaponFireCore.projectAimPoint(p,-28,-145,-70);
        var backwards:Boolean=p.速度X*(-0.3064)+p.速度Y*(-0.9519)<0;
        var finite:Boolean=(p.速度X-p.速度X)==0 && (p.速度Y-p.速度Y)==0;
        var check1:Boolean=projected && finite && backwards;
        if (!check1) trace("[TEST_FAIL] CFN532 real projection reverse witness");
        var check2:Boolean=!ContactKernel.forward(-47.53,-205.67,-0.3064,-0.9519,-28,-145);
        if (!check2) trace("[TEST_FAIL] CFN532 kernel did not reject reverse witness");
        var check3:Boolean=!WeaponFireCore.projectAimPoint(p,-47.53,-205.67,-70);
        if (!check3) trace("[TEST_FAIL] CFN532 coincident real projection");
        trace("CFN532_PROJECTION_RESULT passed="+(Number(check1)+Number(check2)+Number(check3))+" total=3 vx="+p.速度X+" vy="+p.速度Y+" actual_settlement=NOT_RUN real_pose=NOT_RUN");
    }
}
