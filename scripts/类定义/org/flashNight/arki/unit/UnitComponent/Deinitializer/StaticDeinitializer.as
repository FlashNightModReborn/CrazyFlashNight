

import org.flashNight.arki.unit.UnitComponent.Targetcache.*;
import org.flashNight.arki.component.Shield.*;

class org.flashNight.arki.unit.UnitComponent.Deinitializer.StaticDeinitializer
{

    public function deInitialize(target:MovieClip):Void
    {
        throw new Error("工具类待实现");
    }

    public static function deInitializeUnit(target:MovieClip):Void 
    {
        if(!target._deInitialized)
        {
            // 在任何回调前认领退役，死亡/贴尸/卸载重入不得重复销毁组件。
            target._deInitialized = true;
            var artSlots:Object = target.__gunArtSlots;
            var depthOwner:Object = target.__dmOwner;
            var spawnTicket:Object = target.__waveSpawnTicket;
            var eventWorld:MovieClip = target._parent;
            var eventIdentity:Object = eventWorld.__stageReturnWorldIdentity;
            var deathFunction:Function = target.死亡检测;
            var sharedDeath:Boolean = deathFunction === _root.敌人函数.死亡检测
                || deathFunction === _root.主角函数.死亡检测;
            // 退役兜底只结算尚未完成的死亡业务，不再次贴尸或发起 remove。
            // 旧世界拆除不向新世界发布死亡/掉落/剧情事件。
            if (target.hp <= 0 && target.__deathFinalized !== true
                    && (sharedDeath || target.已加经验值 !== true) && eventWorld === _root.gameworld
                    && (eventWorld.__waveSpawnLedger === undefined || eventWorld.__waveSpawnLedger.open === true)
                    && (spawnTicket === undefined || (spawnTicket.committed === true
                        && spawnTicket.ledger.identity === eventIdentity))) {
                if (sharedDeath) target.死亡检测({noCorpse:true, remainMovie:true});
                else target.死亡检测(); // 未知旧模板保留原调用合同，不要求它理解新选项
            }
            org.flashNight.arki.scene.WaveSpawnLedger.release(spawnTicket, false);
            // 同路径新 MC 可能让旧引用重新绑定；只继续清理本次捕获的单位。
            if (depthOwner !== undefined && target.__dmOwner !== depthOwner) return;
            if (spawnTicket !== undefined && target.__waveSpawnTicket !== spawnTicket) return;
            if (artSlots != null && target.__gunArtSlots === artSlots && typeof artSlots.retire == "function") {
                artSlots.retire(artSlots);
                if (target.__gunArtSlots === artSlots) delete target.__gunArtSlots;
            }
            // 在销毁AI、dispatcher和碰撞体前退休动作身份，旧帧回调不再拥有单位。
            org.flashNight.arki.unit.Action.Input.EnemyActionRuntime.releaseUnit(target, "unload");
            org.flashNight.arki.unit.Action.Shoot.EnemyDualGunService.stopForUnit(target);
            if(target.aabbCollider)
            {
                target.aabbCollider.getFactory().releaseCollider(target.aabbCollider);
            }
            
            TargetCacheManager.removeUnit(target);
            // 业务退场可以保留可见 MC。显示终结入口或 onUnload 才回收地址。
            // 卸载ai组件
            target.unitAI.destroy();

            // 清空护盾（释放内部护盾引用）
            if(target.shield) {
                // 优先回收自适应护盾容器到对象池，减少频繁 new/free 带来的 GC 压力
                if (target.shield instanceof AdaptiveShield) {
                    var container:AdaptiveShield = AdaptiveShield(target.shield);
                    if (AdaptiveShield.POOL_ENABLED) {
                        AdaptiveShield.recycleToPool(container);
                    } else {
                        // 兼容：对象池关闭时保持原行为
                        container.clear();
                    }
                } else if (target.shield.clear != undefined) {
                    // 兜底：非 AdaptiveShield 实现（如历史遗留 IShield/ShieldStack）
                    target.shield.clear();
                }
                target.shield = null;
            }


            // 发布特殊单位移除事件
            if(target.publishStageEvent === true && eventWorld === _root.gameworld
                    && (eventWorld.__waveSpawnLedger === undefined || eventWorld.__waveSpawnLedger.open === true)
                    && eventWorld.__stageReturnWorldIdentity === eventIdentity){
                eventWorld.dispatcher.publish("UnitRemoved", target._name);
            }
            // UnitRemoved 可同步重建同名 MC；旧退役栈不能销毁新单位组件。
            if (depthOwner !== undefined && target.__dmOwner !== depthOwner) return;
            if (spawnTicket !== undefined && target.__waveSpawnTicket !== spawnTicket) return;

            // 先销毁 buffManager：clearAllBuffs 的 onDeactivate 回调可能通过 dispatcher 发事件，
            // 需在 dispatcher 销毁前完成，以免回调打到已失效的 dispatcher。
            if(target.buffManager)
            {
                org.flashNight.arki.unit.Action.Skill.ComboExecution.finishCurrent(target);
                target.buffManager.destroy();
                if (depthOwner !== undefined && target.__dmOwner !== depthOwner) return;
                if (spawnTicket !== undefined && target.__waveSpawnTicket !== spawnTicket) return;
                target.buffManager = null;
            }

            // 检查并销毁dispatcher以解除所有事件订阅
            if(target.dispatcher)
            {
                target.dispatcher.destroy();
            }

        } 
    }
}
