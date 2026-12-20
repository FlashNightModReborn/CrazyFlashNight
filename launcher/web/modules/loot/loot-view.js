/** Shared-workbench presenter for the map-chest loot transfer pair. No authority state lives here. */
var LootView = (function() {
    'use strict';

    function normalizeInitData(value) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
        var settlement=value.sourceKind==='stage_settlement';
        var rewardInbox=value.sourceKind==='reward_inbox';
        var allowed = {v:true,panelInstanceId:true,chestSessionId:true,lootContainerId:true,
            containerEpoch:true,displayName:true,capacity:true,columns:true};
        if (settlement) { allowed.sourceKind=true;allowed.report=true; }
        else if (rewardInbox) {
            allowed.sourceKind=true;
            allowed.recoverableRootOperationId=true;
            allowed.recoverableRootStatus=true;
            allowed.recoveryRequired=true;
            allowed.recoveryOnly=true;
            allowed.rootAdmissionEnabled=true;
        }
        var keys = Object.keys(value);
        if (keys.length !== (settlement ? 10 : rewardInbox ? 14 : 8)) return null;
        for (var i = 0; i < keys.length; i++)
            if (!Object.prototype.hasOwnProperty.call(allowed,keys[i])) return null;

        function bounded(name, limit) {
            return typeof value[name] === 'string' && value[name].trim()
                && value[name].length <= limit ? value[name] : '';
        }
        function opaque(name) {
            var result = bounded(name, 128);
            return result && /^[A-Za-z0-9._~-]+$/.test(result) ? result : '';
        }

        var normalized = {
            v:value.v,
            panelInstanceId:opaque('panelInstanceId'),
            chestSessionId:opaque('chestSessionId'),
            lootContainerId:opaque('lootContainerId'),
            containerEpoch:value.containerEpoch,
            displayName:bounded('displayName',80),
            capacity:value.capacity,
            columns:value.columns,
            sourceKind:settlement ? 'stage_settlement'
                : rewardInbox ? 'reward_inbox' : 'map_chest',
            report:settlement ? normalizeSettlementReport(value.report) : null,
            recoverableRootOperationId:rewardInbox
                ? String(value.recoverableRootOperationId || '') : '',
            recoverableRootStatus:rewardInbox
                ? String(value.recoverableRootStatus || '') : 'not_started',
            recoveryRequired:rewardInbox && value.recoveryRequired === true,
            recoveryOnly:rewardInbox && value.recoveryOnly === true,
            rootAdmissionEnabled:rewardInbox
                ? value.rootAdmissionEnabled === true : true
        };
        if (normalized.v !== 1 || !normalized.panelInstanceId || !normalized.chestSessionId
                || !normalized.lootContainerId || !normalized.displayName
                || !positiveInteger(normalized.containerEpoch)
                || !positiveInteger(normalized.capacity) || normalized.capacity > 64
                || !positiveInteger(normalized.columns) || normalized.columns > 8
                || normalized.columns > normalized.capacity
                || settlement && !normalized.report) return null;
        if (rewardInbox) {
            var rootId=normalized.recoverableRootOperationId;
            if (rootId && (!/^[A-Za-z0-9._~-]+$/.test(rootId)||rootId.length>128)
                    || ['not_started','pending','committed','terminal_failure','quarantined']
                        .indexOf(normalized.recoverableRootStatus)<0
                    || (!!rootId)===(normalized.recoverableRootStatus==='not_started')
                    || normalized.recoveryRequired&&!rootId
                    || normalized.recoveryOnly&&!normalized.recoveryRequired
                    || typeof value.recoveryRequired!=='boolean'
                    || typeof value.recoveryOnly!=='boolean'
                    || typeof value.rootAdmissionEnabled!=='boolean') return null;
        }
        return normalized;
    }

    function normalizeSettlementReport(value) {
        var expected={v:true,runId:true,stageName:true,difficulty:true,outcome:true,
            activeFrames:true,totalKills:true,omittedKillTypes:true,
            totalItemGains:true,totalItemLosses:true,omittedItemFlowTypes:true,
            rewardRollOmissions:true,kills:true,itemFlows:true};
        if (value && Object.prototype.hasOwnProperty.call(value, 'rewardStashed')) {
            if (typeof value.rewardStashed !== 'boolean') return null;
            expected.rewardStashed = true;
        }
        if (value && Object.prototype.hasOwnProperty.call(value, 'rewardDelivery')) {
            var delivery=value.rewardDelivery;
            if (value.rewardStashed!==true || !exactKeys(delivery,{hasDirect:true,hasStash:true})
                    || typeof delivery.hasDirect!=='boolean' || typeof delivery.hasStash!=='boolean') return null;
            expected.rewardDelivery=true;
        }
        if (value && value.v===2) {
            ['omittedIndividualKills','totalAllyDowns','totalAllyLosses','heroDowns','omittedAllies','allies']
                .forEach(function(key){expected[key]=true;});
        }
        if (!exactKeys(value,expected)||(value.v!==1&&value.v!==2)
                ||!safeToken(value.runId,96)||!safeText(value.stageName,96,false)
                ||!safeText(value.difficulty,48,false)
                ||['victory','failure','retreat'].indexOf(value.outcome)<0
                ||!safeWhole(value.activeFrames)||!safeWhole(value.totalKills)
                ||!safeWhole(value.omittedKillTypes)||!safeWhole(value.rewardRollOmissions)
                ||!safeWhole(value.totalItemGains)||!safeWhole(value.totalItemLosses)
                ||!safeWhole(value.omittedItemFlowTypes)
                ||!Array.isArray(value.kills)||value.kills.length>(value.v===2?224:96)
                ||!Array.isArray(value.itemFlows)||value.itemFlows.length>96) return null;
        var kills=[],projected=0,individuals=0,unitIds=Object.create(null);
        for (var i=0;i<value.kills.length;i++) {
            var kill=normalizeKill(value.kills[i],value.v);
            if (!kill||projected>Number.MAX_SAFE_INTEGER-kill.count) return null;
            if (kill.individual) {
                if (unitIds[kill.unitId]||++individuals>128) return null;
                unitIds[kill.unitId]=true;
            }
            projected+=kill.count;kills.push(kill);
        }
        if (projected>value.totalKills||kills.length-individuals>96) return null;
        var itemFlows=[],projectedGains=0,projectedLosses=0;
        for (i=0;i<value.itemFlows.length;i++) {
            var flow=normalizeItemFlow(value.itemFlows[i]);
            if (!flow) return null;
            if (flow.direction==='gain') {
                if (projectedGains>Number.MAX_SAFE_INTEGER-flow.count) return null;
                projectedGains+=flow.count;
                if (projectedGains>value.totalItemGains) return null;
            } else {
                if (projectedLosses>Number.MAX_SAFE_INTEGER-flow.count) return null;
                projectedLosses+=flow.count;
                if (projectedLosses>value.totalItemLosses) return null;
            }
            itemFlows.push(flow);
        }
        var report={v:value.v,runId:value.runId,stageName:value.stageName,
            difficulty:value.difficulty,outcome:value.outcome,
            activeFrames:value.activeFrames,totalKills:value.totalKills,
            omittedKillTypes:value.omittedKillTypes,
            totalItemGains:value.totalItemGains,totalItemLosses:value.totalItemLosses,
            omittedItemFlowTypes:value.omittedItemFlowTypes,
            rewardRollOmissions:value.rewardRollOmissions,kills:kills,itemFlows:itemFlows,rewardStashed:value.rewardStashed === true};
        if (delivery) report.rewardDelivery={hasDirect:delivery.hasDirect,hasStash:delivery.hasStash};
        if (value.v===2) {
            if (!safeWhole(value.omittedIndividualKills)||!safeWhole(value.totalAllyDowns)
                    ||!safeWhole(value.totalAllyLosses)||!safeWhole(value.heroDowns)
                    ||!safeWhole(value.omittedAllies)||!Array.isArray(value.allies)||value.allies.length>64
                    ||value.omittedIndividualKills>value.totalKills-projected
                    ||value.totalAllyLosses>value.totalAllyDowns) return null;
            var allies=[],losses=0,downs=0,heroDowns=0;
            unitIds=Object.create(null);
            for (i=0;i<value.allies.length;i++) {
                var ally=normalizeAlly(value.allies[i]);
                if (!ally||unitIds[ally.unitId]) return null;
                unitIds[ally.unitId]=true;
                if (ally.isHero) {
                    if (heroDowns>value.heroDowns-ally.downs) return null;
                    heroDowns+=ally.downs;
                } else {
                    if (downs>value.totalAllyDowns-ally.downs) return null;
                    downs+=ally.downs;
                    if (ally.status!=='revived') losses++;
                }
                allies.push(ally);
            }
            if (losses>value.totalAllyLosses||value.totalAllyLosses-losses>value.omittedAllies) return null;
            report.omittedIndividualKills=value.omittedIndividualKills;
            report.totalAllyDowns=value.totalAllyDowns;
            report.totalAllyLosses=value.totalAllyLosses;
            report.heroDowns=value.heroDowns;
            report.omittedAllies=value.omittedAllies;
            report.allies=allies;
        }
        return report;
    }

    function normalizeItemFlow(value) {
        var expected={direction:true,kind:true,itemKey:true,displayName:true,
            iconName:true,tier:true,source:true,reason:true,count:true};
        var kinds={money:true,kpoint:true,intel:true,material:true,item:true,equip:true};
        if (!exactKeys(value,expected)||(value.direction!=='gain'&&value.direction!=='loss')
                ||!Object.prototype.hasOwnProperty.call(kinds,value.kind)
                ||!safeText(value.itemKey,128,false)
                ||!safeText(value.displayName,96,false)
                ||!safeText(value.iconName,128,true)||!safeText(value.tier,48,true)
                ||!safeText(value.source,48,false)||!safeText(value.reason,64,true)
                ||!safeWhole(value.count)||value.count<1) return null;
        return {direction:value.direction,kind:value.kind,itemKey:value.itemKey,
            displayName:value.displayName,iconName:value.iconName,tier:value.tier,
            source:value.source,reason:value.reason,count:value.count};
    }

    function normalizeKill(value,version) {
        var expected={key:true,displayName:true,iconName:true,doll:true,
            eliteLevel:true,count:true};
        if (version===2) ['individual','unitId','level','loadout'].forEach(function(key){expected[key]=true;});
        if (!exactKeys(value,expected)||!safeText(value.key,128,false)
                ||!safeText(value.displayName,96,false)
                ||!safeText(value.iconName,128,true)
                ||!Number.isInteger(value.eliteLevel)||value.eliteLevel<0||value.eliteLevel>16
                ||!safeWhole(value.count)||value.count<1) return null;
        var doll=normalizeDoll(value.doll);
        if (value.doll!==null&&!doll) return null;
        var result={key:value.key,displayName:value.displayName,iconName:value.iconName,
            doll:doll,eliteLevel:value.eliteLevel,count:value.count};
        if (version===2) {
            if (typeof value.individual!=='boolean'||!safeText(value.unitId,96,true)
                    ||!safeWhole(value.level)||value.level>9999) return null;
            var loadout=normalizeLoadout(value.loadout);
            if (value.individual) {
                if (!safeToken(value.unitId,96)||!doll||!loadout) return null;
            } else if (value.unitId!==''||value.level!==0||value.loadout!==null) return null;
            result.individual=value.individual;result.unitId=value.unitId;
            result.level=value.level;result.loadout=loadout;
        }
        return result;
    }

    function normalizeLoadout(value) {
        if (value===null) return null;
        var keys=['head','body','leg','hand','foot','neck','primary','secondary1','secondary2','melee','grenade'];
        var expected={},result={};
        keys.forEach(function(key){expected[key]=true;});
        if (!exactKeys(value,expected)) return null;
        for (var i=0;i<keys.length;i++) {
            if (!safeText(value[keys[i]],128,true)) return null;
            result[keys[i]]=value[keys[i]];
        }
        return result;
    }

    function normalizeAlly(value) {
        var expected={unitId:true,key:true,displayName:true,iconName:true,doll:true,
            eliteLevel:true,level:true,loadout:true,status:true,downs:true,isHero:true};
        if (!exactKeys(value,expected)||!safeToken(value.unitId,96)
                ||!safeText(value.key,128,false)||!safeText(value.displayName,96,false)
                ||!safeText(value.iconName,128,true)||!safeWhole(value.eliteLevel)||value.eliteLevel>16
                ||!safeWhole(value.level)||value.level>9999||!safeWhole(value.downs)||value.downs<1
                ||typeof value.isHero!=='boolean'||['dead','retreated','revived'].indexOf(value.status)<0) return null;
        var doll=normalizeDoll(value.doll),loadout=normalizeLoadout(value.loadout);
        if (value.doll!==null&&!doll||value.loadout!==null&&!loadout) return null;
        return {unitId:value.unitId,key:value.key,displayName:value.displayName,iconName:value.iconName,
            doll:doll,eliteLevel:value.eliteLevel,level:value.level,loadout:loadout,
            status:value.status,downs:value.downs,isHero:value.isHero};
    }

    function normalizeDoll(value) {
        if (value===null) return null;
        var names=['face','hair','mask','head','body','leg','hand','foot','neck','gender'];
        var expected={},result={};
        for (var i=0;i<names.length;i++) expected[names[i]]=true;
        if (!exactKeys(value,expected)) return null;
        for (i=0;i<names.length;i++) {
            if (!safeText(value[names[i]],128,true)) return null;
            result[names[i]]=value[names[i]];
        }
        return result;
    }

    /** Display grouping only; the frozen per-unit report remains the authority. */
    function projectAllyRecords(allies) {
        var records=[],groups=Object.create(null);
        for (var i=0;i<allies.length;i++) {
            var unit=allies[i];
            // v2 allies retain doll/loadout snapshots instead of the kill-side individual flag.
            var individual=unit.isHero||unit.doll!==null||unit.loadout!==null
                ||unit.key.indexOf('主角-')===0;
            var key=JSON.stringify([unit.key,unit.iconName,unit.eliteLevel,unit.status]);
            var record=individual?null:groups[key];
            if (record) {
                record.count++;
                record.downs+=unit.downs;
                record.members.push(unit);
            } else {
                record=Object.assign({},unit,{individual:individual,count:1,members:[unit]});
                records.push(record);
                if (!individual) groups[key]=record;
            }
        }
        return records;
    }

    /** Presentation-only totals from frozen, committed flows; omitted facts are never reconstructed. */
    function projectAssetSummary(report) {
        var result={money:{gain:0,loss:0},kpoint:{gain:0,loss:0},
            gainKinds:0,lossKinds:0,partial:report.omittedItemFlowTypes>0};
        var seen={gain:Object.create(null),loss:Object.create(null)};
        report.itemFlows.forEach(function(flow) {
            if (flow.kind==='money'||flow.kind==='kpoint') result[flow.kind][flow.direction]+=flow.count;
            else seen[flow.direction][JSON.stringify([flow.kind,flow.itemKey])]=true;
        });
        result.gainKinds=Object.keys(seen.gain).length;
        result.lossKinds=Object.keys(seen.loss).length;
        return result;
    }

    function exactKeys(value, expected) {
        if (!value||typeof value!=='object'||Array.isArray(value)) return false;
        var keys=Object.keys(value),expectedKeys=Object.keys(expected);
        if (keys.length!==expectedKeys.length) return false;
        for (var i=0;i<keys.length;i++)
            if (!Object.prototype.hasOwnProperty.call(expected,keys[i])) return false;
        return true;
    }

    function safeText(value,limit,allowEmpty) {
        if (typeof value!=='string'||value.length>limit||!allowEmpty&&!value.length) return false;
        return !/[\u0000-\u001f\u007f]/.test(value);
    }

    function safeToken(value,limit) {
        return safeText(value,limit,false)&&/^[A-Za-z0-9._~:-]+$/.test(value);
    }

    var DOLL_FIELDS=['face','hair','mask','head','body','leg','hand','foot','neck','gender'];
    var FIXED_DOLL_FULLBODY={'主角-尾上世莉架':true,'主角-文天':true};

    function safeWhole(value) {
        return Number.isSafeInteger(value)&&value>=0;
    }

    function positiveInteger(value) {
        return typeof value === 'number' && isFinite(value)
            && Math.floor(value) === value && value > 0;
    }

    function interactionForState(state, claimAll, organizerActive) {
        state = state || {};
        if (organizerActive) return {inspectable:true, actionable:false, reason:'正在整理背包并重新核对当前箱子。'};
        if (claimAll) return {inspectable:true, actionable:false, reason:'正在批量领取，请等待游戏确认。'};
        if (state.phase === 'reconcile_required') return {inspectable:true, actionable:false, reason:'上一次操作结果未知，请先重新核对。'};
        if (state.phase === 'opening') return {inspectable:true, actionable:false, reason:'正在读取箱子内容。'};
        if (state.phase === 'write_pending' || state.pending) return {inspectable:true, actionable:false, reason:'领取正在由游戏确认。'};
        if (state.phase !== 'active') return {inspectable:true, actionable:false, reason:'当前箱子不可领取。'};
        return {inspectable:true, actionable:true, reason:''};
    }

    function ensureReasonNode(node) {
        var reason = node.querySelector('.workbench-entity-lock-reason');
        if (!reason) {
            reason = document.createElement('span');
            reason.className = 'workbench-entity-lock-reason';
            reason.hidden = true;
            node.appendChild(reason);
        }
        return reason;
    }

    function projectNode(node, projection, reasonNode) {
        return Workbench.EntityTile.projectInteraction(node, {
            inspectable:projection.inspectable, actionable:projection.actionable,
            reason:projection.reason, reasonNode:reasonNode
        });
    }

    function View(options) {
        options = options || {};
        this.options = options;
        this.init = options.init;
        this.identity = options.identity;
        this.runtimeConfig = options.runtimeConfig || {};
        this.shell = null;
        this.leftGrid = null;
        this.rightGrid = null;
        this.backpackPane = null;
        this.lootPane = null;
        this.commitBar = null;
        this.helpAction = null;
        this.closeButton = null;
        this.abandonButton = null;
        this.reconcileButton = null;
        this.broker = null;
        this.drag = null;
        this.focusScope = null;
        this.scaleHandle = null;
        this.tooltipCache = {};
        this.tooltipScope = null;
        this.tooltipSuppressed = false;
        this.interaction = interactionForState({}, false, false);
        this.isSettlement = this.init && this.init.sourceKind === 'stage_settlement';
        this.isRewardInbox = this.init && this.init.sourceKind === 'reward_inbox';
        this.isStashedReport = this.isSettlement && this.init.report.rewardStashed === true;
        this.rewardDelivery = this.isStashedReport ? describeRewardDelivery(this.init.report) : null;
        this.reportPane = null;
        this.reportView = null;
        this.settlementSidePane = null;
        this.settlementSideView = null;
        this.rewardTabButton = null;
        this.materialTabButton = null;
        this.lossTabButton = null;
        this.lossSection = null;
        this.lossList = null;
        this.pendingRewardSection = null;
        this.assetSummary = null;
        this.rewardSection = null;
        this.reportSection = null;
        this.reportOutcome = null;
        this.reportStage = null;
        this.reportDifficulty = null;
        this.reportTime = null;
        this.reportKillTotal = null;
        this.killList = null;
        this.killStatus = null;
        this.flowSection = null;
        this.flowList = null;
        this.flowStatus = null;
        this.flowGainTotal = null;
        this.flowLossTotal = null;
        this.materialSection = null;
        this.materialList = null;
        this.materialSearch = null;
        this.materialStatus = null;
        this.materials = null;
        this.materialsBusy = false;
        this.materialsError = '';
        this.rightTab = 'rewards';
        this.inventoryButton = null;
        this.reportDensity = null;
        this.reportDensityToggle = null;
        this.dollPortraitCache = {};
        this.dollPortraitQueue = [];
        this.dollPortraitActive = 0;
        this.portraitSequence = 0;
        this.reportAssetOps = {};
        this.reportAssetSeq = 0;
        this.reportAssetPending = 0;
        this.reportAssetCounts = null;
        this.reportAssetByKind = null;
        this.reportAssetEmitted = true;
        this.reportAssetArmed = false;
        this.reportAssetTimer = null;
        this.reportAssetObserver = null;
        this._enterAction = '';
        this._lastEnterAction = '';
        this._enterArmUntil = 0;
        this._enterArmTimer = null;
        this._enterState = null;
        this._enterClaimAll = false;
        this._enterOrganizerActive = false;
        this._wasOrganizerActive = false;
        this._previewEnterState = null;
        this._surfaceVisible = true;
        this.destroyed = false;
    }

    View.prototype.mount = function(host, mountSession) {
        var self = this;
        this.shell = new Workbench.DualPaneShell({
            profile:'transfer-pair',
            eyebrow:'',
            title:this.init.displayName,
            subtitle:this.isSettlement ? '战报与基地奖励' : '从战利品箱领取物品到背包',
            leftLabel:this.isSettlement ? '行动报告' : '玩家背包',
            rightLabel:this.isSettlement ? '本关收支' : '战利品箱',
            flowLabel:this.isSettlement ? '结算' : '只出不进',
            status:'同步中'
        });
        this.shell.getRoot().classList.add('loot-workbench');
        if (this.isSettlement) {
            this.shell.getRoot().classList.add('loot-stage-settlement');
            this.shell.getRoot().setAttribute('data-workbench-skin','terminal');
            var settlementHeader=this.shell.getRoot().querySelector('.workbench-header');
            var settlementBrand=document.createElement('span');
            settlementBrand.className='term-brand-seal loot-settlement-brand';
            settlementBrand.textContent='CF7·ME';
            settlementBrand.setAttribute('aria-hidden','true');
            if (settlementHeader) settlementHeader.insertBefore(
                settlementBrand,settlementHeader.firstChild);
        }
        this.shell.getRoot().setAttribute('data-domain','loot');
        this.shell.getRoot().setAttribute('data-authority-exclusive','loot');
        this.shell.getRoot().style.setProperty('--loot-columns',String(this.init.columns));
        mountSession.defer(function() { if (self.shell) self.shell.destroy(); });
        this.helpAction = new WorkbenchComponents.HelpAction({shell:this.shell,spec:{
            kind:'loot-help',
            ariaLabel:this.isSettlement ? '查看关卡结算帮助' : '查看战利品整理帮助',
            title:this.isSettlement ? '关卡结算帮助' : '战利品整理帮助',
            message:this.isStashedReport
                ? this.rewardDelivery.message+'右栏展示本关所得与消耗。\n• 确认无误后按 Enter 或点击底部“完成结算”返回。'
                : this.isSettlement
                ? '领取奖励\n• 聚焦单格按 Enter 或单击可直接领取。\n• 未聚焦其他按钮时按 Enter、Ctrl+A 或底部“全部收取”会批量领取。\n• 左栏查看战斗战报；右栏切换所得、消耗和材料存量。'
                : '领取物品\n• 单击、Enter 或拖入左侧即可直接领取。\n• 空格先选择，再到背包侧确认。\n• Ctrl+A 或底部“全部收取”会批量领取。',
            detail:this.isStashedReport
                ? this.rewardDelivery.organize+'关闭结算会保留已入账奖励。材料存量展示当前持有量。'
                : this.isSettlement
                ? '左栏展示击杀和友军记录；右栏展示本关所得、消耗与当前材料存量。\n库存整理仍使用原有背包与战备箱界面。普通关闭会保留未领取内容；“放弃剩余”会永久丢弃剩余奖励。'
                : this.isRewardInbox
                    ? '普通关闭会保留未领取内容；待领取恢复批次不提供永久放弃。'
                : '可进入库存整理。普通关闭或“存入暂存区”均会将剩余物品存入暂存区并返回游戏。',
            actions:[{id:'close',label:'知道了',primary:true}],
            onClose:function() { self._onModalClosed(); }
        }});
        mountSession.defer(function() { if (self.helpAction) self.helpAction.destroy(); });

        if (this.isSettlement) {
            this.reportDensity=new Workbench.GridDensityController({
                panelId:'loot-stage-settlement',
                compactClass:'loot-settlement-compact',
                defaultMode:'compact'
            });
            this.reportDensityToggle=this.reportDensity.createToggle();
            this.reportDensityToggle.setAttribute('aria-label','关卡结算布局');
            var densityLabel=this.reportDensityToggle.querySelector('.item-grid-mode-label');
            if (densityLabel) densityLabel.textContent='结算';
            this.shell.addHeaderAction(this.reportDensityToggle);
            mountSession.defer(function() {
                if (self.reportDensity) self.reportDensity.destroy();
                self.reportDensity=null;self.reportDensityToggle=null;
            });
        } else {
            this.gridDensity=new Workbench.GridDensityController({panelId:'loot-chest',defaultMode:'full'});
            this.gridDensityToggle=this.gridDensity.createToggle();
            this.shell.addHeaderAction(this.gridDensityToggle);
            mountSession.defer(function() {
                if (self.gridDensity) self.gridDensity.destroy();
                self.gridDensity=null;self.gridDensityToggle=null;
            });
        }

        this.closeButton = document.createElement('button');
        this.closeButton.type = 'button';
        this.closeButton.className = 'workbench-close-btn loot-close-btn';
        this.closeButton.textContent = '×';
        this.closeButton.setAttribute('aria-label',this.isSettlement
            ? '关闭结算并保留未领取的奖励' : '返回游戏并保留未领取的战利品');
        this.closeButton.setAttribute('data-audio-cue','back');
        this.abandonButton = document.createElement('button');
        this.abandonButton.type = 'button';
        this.abandonButton.className = 'workbench-mode-btn loot-abandon-btn';
        this.abandonButton.textContent = this.isSettlement ? '放弃剩余' : '存入暂存区';
        this.abandonButton.setAttribute('aria-label',this.isSettlement
            ? '永久放弃剩余关卡奖励' : '将剩余战利品存入暂存区并关闭');
        this.abandonButton.setAttribute('data-audio-cue', this.isSettlement ? 'destructive' : 'back');
        this.abandonButton.hidden = true;
        this.abandonButton.disabled = !!this.isRewardInbox;
        this.reconcileButton = document.createElement('button');
        this.reconcileButton.type = 'button';
        this.reconcileButton.className = 'workbench-mode-btn loot-reconcile-btn';
        this.reconcileButton.textContent = '重新核对';
        this.reconcileButton.setAttribute('aria-label','重新查询上一次领取或关闭的实际结果');
        this.reconcileButton.hidden = true;
        this.reconcileButton.setAttribute('data-header-action','reconcile');
        this.inventoryButton=document.createElement('button');
        this.inventoryButton.type='button';
        this.inventoryButton.className='workbench-mode-btn loot-inventory-btn';
        this.inventoryButton.textContent=this.isSettlement ? '库存整理' : '整理背包';
        this.inventoryButton.setAttribute('aria-label','打开背包与战备箱整理页');
        this.inventoryButton.setAttribute('data-header-action','inventory');
        this.shell.addHeaderAction(this.inventoryButton);
        this.abandonButton.setAttribute('data-header-action','abandon');
        this.closeButton.setAttribute('data-header-action','close');
        this.shell.addHeaderAction(this.reconcileButton);
        this.shell.addHeaderAction(this.abandonButton);
        this.shell.addHeaderAction(this.closeButton);

        this.broker = new Workbench.InteractionBroker({
            onIntent:function(intent) {
                if (!intent || intent.operationId !== 'loot.claim'
                        || !intent.sourceRef
                        || intent.sourceRef.containerId !== self.identity.lootContainerId
                        || !intent.targetRef || intent.targetRef.containerId !== '背包') {
                    self.rejectDirection();
                    return;
                }
                if (typeof self.options.onClaim === 'function')
                    self.options.onClaim(self.findLootSlot(intent.sourceRef.slot));
            },
            onReject:function(result) {
                if (result && result.reason !== 'nothing_selected' && result.reason !== 'same_slot')
                    self.rejectDirection();
            },
            onSelectionChange:function(selection) {
                self.tooltipSuppressed = !!selection;
                if (self.tooltipSuppressed) hideTooltip();
            }
        });

        this.leftGrid = this.isSettlement ? null : this._createGrid('backpack');
        this.rightGrid = this._createGrid('loot');
        if (this.isSettlement) {
            this.reportPane=this._createReportPane();
            this.settlementSidePane=this._createSettlementSidePane();
            this.reportDensity.register(this.reportPane);
            this.reportDensity.register(this.rightGrid);
            this.reportDensity.register(this.settlementSidePane);
            var reportPane=this.reportPane;
            this.reportView={
                instanceKey:'loot:settlement-report',
                instancePolicy:'singletonByBinding',
                allowedSlots:['L'],
                viewKind:'stage-settlement-report',
                mount:function(container) { container.appendChild(reportPane); },
                unmount:function() {
                    if (reportPane.parentNode) reportPane.parentNode.removeChild(reportPane);
                },
                render:function() {
                    try { self._renderReport(); }
                    catch (error) {
                        self._diagnostic({event:'report_render', outcome:'failed',
                            error:'render_failed'});
                        throw error;
                    }
                }
            };
            var sidePane=this.settlementSidePane;
            var rewardSection=this.rewardSection;
            this.settlementSideView={
                instanceKey:'loot:settlement-side',
                instancePolicy:'singletonByBinding',
                allowedSlots:['R'],
                viewKind:'stage-settlement-side',
                mount:function(container) {
                    container.appendChild(sidePane);
                    if (!self.isStashedReport) self.rightGrid.view.mount(self.pendingRewardSection);
                },
                unmount:function() {
                    self.rightGrid.view.unmount();
                    if (sidePane.parentNode) sidePane.parentNode.removeChild(sidePane);
                },
                render:function() {
                    self.rightGrid.render();
                    self._renderMaterials();
                }
            };
            if (!this.shell.mountInitial(this.reportView, this.settlementSideView))
                throw new Error('stage settlement workbench views cannot mount');
        } else {
            if (this.gridDensity) {
                this.gridDensity.register(this.leftGrid.renderer);
                this.gridDensity.register(this.rightGrid.renderer);
            }
            if (!this.shell.mountInitial(this.leftGrid.view, this.rightGrid.view))
                throw new Error('map loot workbench views cannot mount');
            this.backpackPane = new WorkbenchComponents.OwnedInventoryPane({
                view:this.leftGrid.view,
                root:this.leftGrid.root,
                getSnapshot:function() { var p=self._projection(); return p && p.backpack; },
                syncSnapshot:function() { if (self.leftGrid) self.leftGrid.render(); },
                interaction:this.interaction,
                onInteractionChange:function() { self._projectGridInteractions(); }
            });
        }
        this.lootPane = new WorkbenchComponents.OwnedInventoryPane({
            view:this.rightGrid.view,
            root:this.rightGrid.root,
            getSnapshot:function() { var p=self._projection(); return p && p.loot; },
            syncSnapshot:function() { if (self.rightGrid) self.rightGrid.render(); },
            interaction:this.interaction,
            onInteractionChange:function() { self._projectGridInteractions(); }
        });
        mountSession.defer(function() { if (self.backpackPane) self.backpackPane.destroy(); });
        mountSession.defer(function() { if (self.lootPane) self.lootPane.destroy(); });

        this.commitBar = new WorkbenchComponents.CommitBar({
            className:'loot-commit-bar',
            label:'同步中',
            status:this.isSettlement ? '正在读取游戏中的奖励状态…'
                : '正在读取游戏中的箱子和背包状态…',
            disabled:true,
            onCommit:function() {
                if (typeof self.options.onPrimary === 'function') self.options.onPrimary();
            }
        });
        this.commitBar.root.setAttribute('data-workbench-shell-footer', '');
        this.commitBar.mount(this.shell.getRoot());
        mountSession.defer(function() { if (self.commitBar) self.commitBar.destroy(); });
        host.appendChild(this.shell.getRoot());
    };

    View.prototype._createGrid = function(kind) {
        var self = this, isLoot = kind === 'loot';
        return new Workbench.ItemGrid({
            instanceKey:'loot:' + kind,
            instancePolicy:'singletonByBinding',
            itemModel:'owned',
            title:isLoot ? (this.isSettlement ? '待领取关卡奖励' : this.init.displayName) : '背包',
            kicker:isLoot ? (this.isSettlement ? '基地奖励' : '战利品箱') : '我的背包',
            meta:isLoot ? (this.isSettlement ? '等待奖励内容' : '等待箱子内容')
                : '领取目标由游戏决定',
            className:isLoot ? 'loot-source-view inventory-owned-view'
                : 'loot-backpack-view inventory-owned-view',
            gridClassName:(isLoot ? 'loot-source-grid' : 'loot-backpack-grid')
                + ' inventory-owned-grid',
            emptyText:isLoot ? (this.options.transitionPreview ? '正在加载基地，奖励状态稍后同步。'
                : this.isSettlement ? '本次奖励已全部处理' : '箱内已无可领取内容')
                : '当前窗口没有物品',
            getItems:function() {
                var projection=self._projection();
                var snapshot=projection && (isLoot ? projection.loot : projection.backpack);
                return snapshot && snapshot.slots || [];
            },
            keyOf:function(slot) { return String(slot.physicalSlot); },
            renderItem:function(slot) {
                var node=InventoryUI.renderOwnedSlot(
                    isLoot ? self.identity.lootContainerId : '背包',slot,
                    {iconHtml:iconHtml,allowDiscard:false});
                node.classList.add(isLoot ? 'loot-source-slot' : 'loot-backpack-slot');
                if (slot.targetDomain) node.setAttribute('data-target-domain',slot.targetDomain);
                return node;
            },
            bindItem:function(node,slot) { self._bindSlot(kind,node,slot); },
            exportOffer:function(slot) {
                if (self.isSettlement || !isLoot || !slot || !slot.occupied
                        || !self._canWrite()) return null;
                return {subjectKind:'loot-entry',sourceRef:self._slotRef(slot)};
            },
            probeAccept:function(offer) {
                if (isLoot || !offer || offer.subjectKind !== 'loot-entry'
                        || !offer.sourceRef
                        || offer.sourceRef.containerId !== self.identity.lootContainerId
                        || !self._canWrite()) return {accepted:false,reason:'direction_forbidden'};
                return {accepted:true,operationId:'loot.claim',targetRef:{containerId:'背包'}};
            }
        });
    };

    View.prototype._createReportPane = function() {
        var root=document.createElement('section');
        root.className='workbench-view loot-settlement-report';
        root.setAttribute('aria-label','关卡行动报告');
        root.innerHTML=''
            +'<div class="loot-settlement-report-scroll">'
            +'  <section class="loot-settlement-report-section" data-settlement-section="report">'
            +'    <header class="loot-settlement-hero"><div>'
            +'      <h2 data-settlement-stage></h2><p data-settlement-difficulty></p></div>'
            +'      <strong data-settlement-outcome></strong></header>'
            +'    <div class="loot-settlement-metrics">'
            +'      <div><small>作战时间</small><b data-settlement-time></b><em>本次战斗耗时</em></div>'
            +'      <div><small>总击杀</small><b data-settlement-kill-total></b><em>本关累计击杀</em></div>'
            +'    </div>'
            +'    <div class="loot-settlement-kill-heading"><div>'
            +'      <h3>击杀记录</h3></div><span data-settlement-kill-status></span></div>'
            +'    <div class="loot-settlement-kills" data-settlement-kills></div>'
            +'  </section>'
            +'  <section class="loot-settlement-flow-section" data-settlement-section="allies">'
            +'    <header class="loot-settlement-kill-heading"><div>'
            +'      <h3>友军损失</h3></div><span data-settlement-ally-status></span></header>'
            +'    <div class="loot-settlement-metrics">'
            +'      <div><small>最终损失</small><b data-settlement-ally-loss></b><em>阵亡与撤退单位</em></div>'
            +'      <div><small>主角倒地</small><b data-settlement-hero-downs></b><em>单独统计</em></div>'
            +'    </div><div class="loot-settlement-kills" data-settlement-allies></div>'
            +'    <p class="loot-settlement-unit-legend" data-settlement-ally-legend>角标：亡 阵亡 · 撤 撤退 · 复 已复活 · 主 主角</p>'
            +'  </section>'
            +'</div>';
        this.reportSection=root.querySelector('[data-settlement-section="report"]');
        this.reportOutcome=root.querySelector('[data-settlement-outcome]');
        this.reportStage=root.querySelector('[data-settlement-stage]');
        this.reportDifficulty=root.querySelector('[data-settlement-difficulty]');
        this.reportTime=root.querySelector('[data-settlement-time]');
        this.reportKillTotal=root.querySelector('[data-settlement-kill-total]');
        this.killList=root.querySelector('[data-settlement-kills]');
        this.killStatus=root.querySelector('[data-settlement-kill-status]');
        this.allySection=root.querySelector('[data-settlement-section="allies"]');
        this.allyList=root.querySelector('[data-settlement-allies]');
        this.allyLegend=root.querySelector('[data-settlement-ally-legend]');
        this.allyStatus=root.querySelector('[data-settlement-ally-status]');
        this.allyLossTotal=root.querySelector('[data-settlement-ally-loss]');
        this.heroDownTotal=root.querySelector('[data-settlement-hero-downs]');
        return root;
    };

    View.prototype._createSettlementSidePane = function() {
        var root=document.createElement('section');
        root.className='workbench-view loot-settlement-side';
        root.setAttribute('aria-label','本关收支与材料存量');
        root.innerHTML=''
            +'<div class="loot-settlement-asset-summary" aria-label="本关收支摘要">'
            +'  <div class="loot-settlement-currency" data-currency="money"><b>金币</b><span data-currency-gain></span><span data-currency-loss></span></div>'
            +'  <div class="loot-settlement-currency" data-currency="kpoint"><b>K 点</b><span data-currency-gain></span><span data-currency-loss></span></div>'
            +'  <div class="loot-settlement-item-summary"><span>物资 <b data-settlement-flow-gain></b> / <b data-settlement-flow-loss></b></span><small data-settlement-summary-status></small></div>'
            +'</div>'
            +'<div class="loot-settlement-tabs loot-settlement-side-tabs" role="tablist" aria-label="所得、消耗与存量">'
            +'  <button type="button" role="tab" data-settlement-side-tab="rewards">所得</button>'
            +'  <button type="button" role="tab" data-settlement-side-tab="losses">消耗</button>'
            +'  <button type="button" role="tab" data-settlement-side-tab="materials">材料存量</button>'
            +'</div>'
            +'<div class="loot-settlement-side-body">'
            +'  <section class="loot-settlement-reward-section" role="tabpanel" data-settlement-side-section="rewards">'
            +'    <div class="loot-settlement-pending-rewards" data-settlement-pending-rewards></div>'
            +'    <section class="loot-settlement-flow-section" data-settlement-section="flows">'
            +'      <header class="loot-settlement-flow-toolbar"><h2>本关所得</h2><span data-settlement-flow-status></span></header>'
            +'      <p class="loot-settlement-flow-note" data-settlement-gain-note></p>'
            +'      <div class="loot-settlement-flows" data-settlement-flows></div>'
            +'    </section>'
            +'  </section>'
            +'  <section class="loot-settlement-loss-section" role="tabpanel" data-settlement-side-section="losses" hidden>'
            +'    <header class="loot-settlement-flow-toolbar"><h2>本关消耗</h2></header>'
            +'    <p class="loot-settlement-flow-note">仅记录实际扣除或失去的物资，具体原因见物品说明。</p>'
            +'    <div class="loot-settlement-flows" data-settlement-losses></div>'
            +'  </section>'
            +'  <section class="loot-settlement-material-section" role="tabpanel" data-settlement-side-section="materials" hidden>'
            +'    <header class="loot-settlement-material-toolbar"><div>'
            +'      <h2>材料存量</h2></div><input type="search" maxlength="64" placeholder="查找材料" aria-label="查找材料"></header>'
            +'    <p class="loot-settlement-material-status" data-settlement-material-status></p>'
            +'    <div class="loot-settlement-materials" data-settlement-materials></div>'
            +'  </section>'
            +'</div>';
        this.rewardTabButton=root.querySelector('[data-settlement-side-tab="rewards"]');
        this.lossTabButton=root.querySelector('[data-settlement-side-tab="losses"]');
        this.materialTabButton=root.querySelector('[data-settlement-side-tab="materials"]');
        this.rewardSection=root.querySelector('[data-settlement-side-section="rewards"]');
        this.lossSection=root.querySelector('[data-settlement-side-section="losses"]');
        this.pendingRewardSection=root.querySelector('[data-settlement-pending-rewards]');
        this.pendingRewardSection.hidden=this.isStashedReport;
        this.materialSection=root.querySelector('[data-settlement-side-section="materials"]');
        this.materialSearch=root.querySelector('input[type="search"]');
        this.materialStatus=root.querySelector('[data-settlement-material-status]');
        this.materialList=root.querySelector('[data-settlement-materials]');
        this.assetSummary=root.querySelector('.loot-settlement-asset-summary');
        this.flowSection=root.querySelector('[data-settlement-section="flows"]');
        this.flowList=root.querySelector('[data-settlement-flows]');
        this.lossList=root.querySelector('[data-settlement-losses]');
        this.flowStatus=root.querySelector('[data-settlement-flow-status]');
        this.flowGainTotal=root.querySelector('[data-settlement-flow-gain]');
        this.flowLossTotal=root.querySelector('[data-settlement-flow-loss]');
        this._selectRightTab('rewards');
        return root;
    };

    View.prototype._renderReport = function() {
        var report=this.init&&this.init.report;
        if (!report||!this.reportSection) return;
        this._resetReportAssetTracking();
        this.reportStage.textContent=report.stageName;
        this.reportDifficulty.textContent='难度 · '+report.difficulty;
        this.reportOutcome.textContent=outcomeLabel(report.outcome);
        this.reportOutcome.setAttribute('data-outcome',report.outcome);
        this.reportTime.textContent=formatStageFrames(report.activeFrames);
        this.reportKillTotal.textContent=String(report.totalKills);
        if (this.tooltipScope) {
            this.tooltipScope.releaseTree(this.killList);
            this.tooltipScope.releaseTree(this.allyList);
        }
        while (this.killList.firstChild) this.killList.removeChild(this.killList.firstChild);
        if (!report.kills.length) {
            var empty=document.createElement('p');
            empty.className='loot-settlement-empty';
            empty.textContent=report.totalKills ? '没有可展示的敌人类型。' : '本次行动没有记录到击杀。';
            this.killList.appendChild(empty);
        }
        var unitOrdinal=0;
        for (var i=0;i<report.kills.length;i++) {
            this.killList.appendChild(this._createBattleUnitCard(report.kills[i], false,
                report.kills[i].individual ? ++unitOrdinal : 0));
        }
        var notices=[];
        if (report.omittedKillTypes) notices.push('另有 '+report.omittedKillTypes+' 类敌人未展开');
        if (report.omittedIndividualKills) notices.push('另有 '+report.omittedIndividualKills+' 次人形击杀未展开');
        if (report.rewardRollOmissions) notices.push(report.rewardRollOmissions+' 项奖励配置未进入本轮结算');
        if (this.rewardDelivery && this.rewardDelivery.organize) {
            notices.push(this.rewardDelivery.message+this.rewardDelivery.organize);
        }
        this.killStatus.textContent=notices.join(' · ')||('展示 '+report.kills.length+' 条记录');

        while (this.allyList.firstChild) this.allyList.removeChild(this.allyList.firstChild);
        var allies=report.allies||[];
        this.allyLegend.hidden=report.v!==2||!allies.length;
        this.allyLossTotal.textContent=report.v===2?String(report.totalAllyLosses):'—';
        this.heroDownTotal.textContent=report.v===2?String(report.heroDowns):'—';
        this.allyStatus.textContent=report.v===2
            ? '友军倒地 '+report.totalAllyDowns+' 次'+(report.omittedAllies?' · 另有 '+report.omittedAllies+' 个单位未展开':'')
            : '此战报未记录友军损失';
        if (!allies.length) {
            var allyEmpty=document.createElement('p');allyEmpty.className='loot-settlement-empty';
            allyEmpty.textContent=report.v===2?'本次行动没有记录到我方单位倒地。':'旧战报没有友军记录。';
            this.allyList.appendChild(allyEmpty);
        }
        var allyRecords=projectAllyRecords(allies),allyOrdinal=0;
        for (i=0;i<allyRecords.length;i++) this.allyList.appendChild(this._createBattleUnitCard(
            allyRecords[i], true, allyRecords[i].individual ? ++allyOrdinal : 0));
        this._bindBattleRecordNotes();

        var summary=projectAssetSummary(report);
        var self=this;
        ['money','kpoint'].forEach(function(kind) {
            var row=self.assetSummary.querySelector('[data-currency="'+kind+'"]');
            row.querySelector('[data-currency-gain]').textContent='+'+summary[kind].gain.toLocaleString('zh-CN');
            row.querySelector('[data-currency-loss]').textContent='−'+summary[kind].loss.toLocaleString('zh-CN');
        });
        this.flowGainTotal.textContent='+'+summary.gainKinds+' 种';
        this.flowLossTotal.textContent='−'+summary.lossKinds+' 种';
        this.assetSummary.querySelector('[data-settlement-summary-status]').textContent=summary.partial?'仅统计已展开明细':'获得 / 消耗';
        this.flowStatus.textContent=summary.partial?'另有 '+report.omittedItemFlowTypes+' 类明细未展开':'';
        this.rewardSection.querySelector('[data-settlement-gain-note]').textContent=this.isStashedReport
            ? '战斗拾取与关卡奖励。'+this.rewardDelivery.message
            : '本关已获得的物资；上方待领取奖励领取后进入背包。';
        if (this.tooltipScope) { this.tooltipScope.releaseTree(this.flowList);this.tooltipScope.releaseTree(this.lossList); }
        this.flowList.textContent='';this.lossList.textContent='';
        for (i=0;i<report.itemFlows.length;i++) {
            var flow=report.itemFlows[i],list=flow.direction==='gain'?this.flowList:this.lossList;
            list.appendChild(this._createFlowCard(flow,i));
        }
        [this.flowList,this.lossList].forEach(function(list) {
            if (list.children.length) return;
            var empty=document.createElement('p');empty.className='loot-settlement-empty';
            empty.textContent=summary.partial?'未展开的记录可能包含此类明细。'
                :list===self.flowList?'本关没有记录到物资获得。':'本关没有记录到物资消耗。';
            list.appendChild(empty);
        });
        this._bindReportItemNotes();
        this._diagnostic({event:'report_render', outcome:'complete',
            kills:report.kills.length, flows:report.itemFlows.length,
            requested:this.reportAssetCounts ? this.reportAssetCounts.requested : 0});
        this._armReportAssetDeadline();
    };

    View.prototype._createFlowCard = function(flow,index) {
        var card=document.createElement('article');card.className='loot-settlement-flow-card';
        card.setAttribute('data-direction',flow.direction);card.setAttribute('tabindex','0');
        card.setAttribute('aria-label',flow.displayName+' '+(flow.direction==='gain'?'+':'−')+flow.count+' · '+flowSourceLabel(flow.source));
        card.__reportItem=flow;card.__reportReference={kind:'flow',index:index};
        var icon=document.createElement('div');icon.className='loot-settlement-flow-icon';
        icon.setAttribute('aria-hidden','true');icon.innerHTML=iconHtml(flow.iconName,'loot-settlement-flow-image');
        this._trackIconImages(icon,null);
        var copy=document.createElement('div');copy.className='loot-settlement-flow-copy';
        var name=document.createElement('b');name.textContent=flow.displayName;
        var detail=document.createElement('small');detail.textContent=flowSourceLabel(flow.source)
            +(flow.reason==='stage_reward_stashed'?' · 已存入暂存区':'');
        copy.appendChild(name);copy.appendChild(detail);
        var count=document.createElement('strong');count.textContent=(flow.direction==='gain'?'+':'−')+flow.count;
        card.appendChild(icon);card.appendChild(copy);card.appendChild(count);
        return card;
    };

    View.prototype._bindReportItemNotes = function() {
        if (!this.tooltipScope || !this.settlementSidePane) return;
        var totals=projectAssetSummary(this.init.report),scope=this.tooltipScope;
        var cashRows=this.assetSummary.querySelectorAll('[data-currency]');
        for (var cashIndex=0;cashIndex<cashRows.length;cashIndex++) {
            var cashRow=cashRows[cashIndex];
            if (cashRow.__reportNoteScope===scope) continue;
            cashRow.__reportNoteScope=scope;cashRow.tabIndex=0;
            var kind=cashRow.getAttribute('data-currency'),label=kind==='money'?'金币':'K 点';
            var facts=totals[kind],text=label+' · 获得 +'+facts.gain.toLocaleString('zh-CN')
                +' · 消耗 −'+facts.loss.toLocaleString('zh-CN');
            cashRow.setAttribute('aria-label',text);
            scope.bindAsyncHover(cashRow,{profile:'simple-tooltip',key:'cash:'+kind,
                item:{text:text,partial:totals.partial},renderBasic:function(value){
                    return '<div class="kshop-tt-header"><b>'+escapeHtml(value.text)+'</b></div>'
                        +'<div class="kshop-tt-divider"></div>'+(value.partial?'存在未展开明细，此处仅统计已展开记录。'
                            :'本关已入账的获得与实际支出，金币和 K 点分别统计。');
                }});
        }
        var self=this,nodes=this.settlementSidePane.querySelectorAll('.loot-settlement-flow-card,.loot-settlement-material-card');
        for (var i=0;i<nodes.length;i++) {
            var node=nodes[i],item=node.__reportItem,reference=node.__reportReference;
            if (!item || !reference || node.__reportNoteScope===this.tooltipScope) continue;
            node.__reportNoteScope=this.tooltipScope;
            this.tooltipScope.bindAsyncHover(node,{
                cache:this.tooltipCache,key:'report:'+this.init.report.runId+':'+JSON.stringify(reference),item:item,
                isSuppressed:function(){return self.tooltipSuppressed;},
                renderBasic:function(value){return reportItemTooltip(value);},
                renderRich:function(value,response){
                    var data=response&&response.tooltip;
                    if (!data) return reportItemTooltip(value);
                    return PanelTooltip.buildItemRichHtml({iconHtml:PanelTooltip.dynamicIconHtml(data.iconName),
                        iconUrl:PanelTooltip.staticIconUrl(data.iconName),introHTML:data.introHTML||'',
                        descHTML:data.descHTML||'',document:data.document,metaHTML:reportItemContext(value),
                        rootClass:'kshop-tt-rich-context loot-tooltip-context',layoutType:PanelTooltip.inferLayoutType(data.itemType)});
                },
                fetch:(function(item,reference){return function(_,callback){
                    if (item.kind==='money'||item.kind==='kpoint') {callback(null);return;}
                    var accepted=typeof self.options.requestReportTooltip==='function'
                        &&self.options.requestReportTooltip(reference,function(response){
                            if (self._isOpen()) callback(response&&response.success?response:null);
                        });
                    if (!accepted) callback(null);
                };})(item,reference)
            });
        }
    };

    function reportItemContext(item) {
        if (item.owned!==undefined) return '<div class="kshop-tt-dim">当前持有 '+item.owned+'</div>';
        return '<div class="kshop-tt-dim">'+escapeHtml(flowSourceLabel(item.source))+' · '
            +(item.direction==='gain'?'获得 +':'消耗 −')+item.count
            +(item.reason==='stage_reward_stashed'?' · 已存入暂存区':'')
            +(item.kind==='equip'?' · 基础属性，强化与配件以物品页为准':'')+'</div>';
    }

    function reportItemTooltip(item) {
        var description=item.kind==='money'?'本关实际获得或支出的金币，与 K 点分别统计。'
            :item.kind==='kpoint'?'本关实际获得或支出的 K 点，与金币分别统计。':'读取物品说明…';
        return '<div class="kshop-tt-header"><b>'+escapeHtml(item.displayName)+'</b></div>'
            +reportItemContext(item)+'<div class="kshop-tt-divider"></div>'+description;
    }

    View.prototype._createBattleUnitCard = function(unit, ally, ordinal) {
        var card=document.createElement('article');
        var individual=unit.individual===true;
        card.className='loot-settlement-kill-card'+(ally||individual?' loot-settlement-unit-card':'');
        var state=ally?({dead:'阵亡',retreated:'撤退',revived:'已复活'}[unit.status]):'击杀';
        var rank=unit.eliteLevel>=2?'首领':unit.eliteLevel>0?'精英':'普通';
        card.title=unit.displayName+' · '+(individual?'等级 '+unit.level+' · ':'')+state
            +(ally?(!individual?' ×'+unit.count:'')+' · 倒地 '+unit.downs+' 次':' ×'+unit.count);
        if (individual) card.title='记录 #'+ordinal+' · '+card.title+(ally&&unit.isHero?' · 主角':'');
        card.setAttribute('aria-label',card.title);
        card.__battleRecord=unit;
        card.setAttribute('data-battle-record-note','');
        card.__battleNoteHtml='<div class="kshop-tt-header"><b>'+escapeHtml(unit.displayName)+'</b></div>'
            +'<div class="kshop-tt-divider"></div>'+escapeHtml(rank+' · '+state+' ×'+unit.count);
        if (!ally&&!individual) card.tabIndex=0;
        if (individual) card.setAttribute('data-unit-id',unit.unitId);
        if (ally) {
            card.setAttribute('data-ally-state',unit.status);
            card.setAttribute('data-ally-count',String(unit.count));
        }
        if (unit.eliteLevel>0) card.setAttribute('data-elite',String(unit.eliteLevel));
        var avatar=document.createElement('div');avatar.className='loot-settlement-kill-avatar';
        avatar.setAttribute('aria-hidden','true');this._mountKillPortrait(avatar,unit);
        var copy=document.createElement('div');copy.className='loot-settlement-kill-copy';
        var name=document.createElement('b');name.textContent=unit.displayName;
        var detail=document.createElement('small');
        detail.textContent=individual?'Lv.'+unit.level+' · '+rank+(ally&&unit.isHero?' · 主角':'')
            :rank+(ally?'友军 · '+unit.count+' 个单位':'敌人');
        copy.appendChild(name);copy.appendChild(detail);
        var count=document.createElement('strong');
        if (ally) {
            var stateText=document.createElement('span');stateText.className='loot-settlement-unit-state';stateText.textContent=state;
            var badge=document.createElement('span');badge.className='loot-settlement-unit-badge';
            badge.textContent={dead:'亡',retreated:'撤',revived:'复'}[unit.status];badge.setAttribute('aria-hidden','true');
            count.setAttribute('aria-label',state+' · '+unit.count+' 个单位 · 倒地 '+unit.downs+' 次');
            count.appendChild(stateText);count.appendChild(badge);
            if (!individual) {
                var quantity=document.createElement('span');quantity.textContent=' ×'+unit.count;
                count.appendChild(quantity);
            }
        } else count.textContent='×'+unit.count;
        card.appendChild(avatar);card.appendChild(copy);card.appendChild(count);
        if (individual) {
            var index=document.createElement('span');index.className='loot-settlement-unit-index';
            index.textContent=String(ordinal);index.setAttribute('aria-hidden','true');card.appendChild(index);
            if (ally&&unit.isHero) {
                var heroMark=document.createElement('span');heroMark.className='loot-settlement-unit-hero';
                heroMark.textContent='主';heroMark.setAttribute('aria-hidden','true');card.appendChild(heroMark);
            }
        }
        if (ally||individual) {
            var details=document.createElement('details');details.className='loot-settlement-unit-details';
            var summary=document.createElement('summary');summary.textContent='查看记录';
            summary.setAttribute('aria-label','查看 '+unit.displayName+' 的记录'+(individual?'与配置':' · '+unit.count+' 个单位'));
            summary.setAttribute('tabindex','0');details.appendChild(summary);
            var info=document.createElement('p');
            info.textContent=unit.displayName+' · '+(ally?state+(!individual?' · '+unit.count+' 个单位':'')
                +' · 倒地 '+unit.downs+' 次':'击杀 '+unit.count+' 次');
            details.appendChild(info);
            if (ally&&!individual) {
                var memberNotes=Object.create(null);
                unit.members.forEach(function(member){
                    var key=JSON.stringify([member.displayName,member.level,member.downs]);
                    var text=member.displayName+' · Lv.'+member.level+' · 倒地 '+member.downs+' 次';
                    var note=memberNotes[key];
                    if (note) note.node.textContent=text+' ×'+(++note.count);
                    else {
                        var memberInfo=document.createElement('p');memberInfo.textContent=text;
                        memberNotes[key]={node:memberInfo,count:1};details.appendChild(memberInfo);
                    }
                });
            }
            if (unit.loadout) {
                var frozenNote=document.createElement('p');
                frozenNote.textContent=ally?'首次倒地时的装备与武器':'首次击杀时的装备与武器';
                details.appendChild(frozenNote);
                var slots={head:'头部',body:'上装',leg:'下装',hand:'手部',foot:'脚部',neck:'颈部',
                    primary:'长枪',secondary1:'手枪',secondary2:'副手枪',melee:'近战',grenade:'手雷'};
                var list=document.createElement('dl');
                Object.keys(slots).forEach(function(key){
                    var label=document.createElement('dt');label.textContent=slots[key];
                    var value=document.createElement('dd');value.textContent=unit.loadout[key]||'未装备';
                    list.appendChild(label);list.appendChild(value);
                });details.appendChild(list);
            }
            card.__battleNoteHtml='<div class="kshop-tt-rich flash-tt-rich flash-tt-rich--stacked"><div class="loot-settlement-unit-details kshop-tt-desc"><p><b>'+escapeHtml(card.title)+'</b></p>';
            for (var n=1;n<details.children.length;n++) card.__battleNoteHtml+=details.children[n].outerHTML;
            card.__battleNoteHtml+='</div></div>';
            card.appendChild(details);
        }
        return card;
    };

    View.prototype._bindBattleRecordNotes = function() {
        if (!this.reportPane||!this.tooltipScope) return;
        var self=this,scope=this.tooltipScope;
        var summaries=this.reportPane.querySelectorAll('[data-battle-record-note]');
        function bind(summary) {
            scope.bindAsyncHover(summary,{
                profile:summary.__battleRecord.individual||summary.__battleRecord.members?'dense-inspect':'simple-tooltip',
                key:'battle-record:'+JSON.stringify([summary.__battleRecord.unitId,summary.__battleRecord.key,summary.__battleRecord.eliteLevel]),
                item:summary.__battleRecord,
                anchor:summary,
                renderBasic:function(){return summary.__battleNoteHtml;},
                isSuppressed:function(){return self.tooltipSuppressed||!self.reportPane;}
            });
            // 使用共享注释，避免同时弹出浏览器继承自 card 的 title。
            summary.closest('.loot-settlement-kill-card').removeAttribute('title');
        }
        for (var i=0;i<summaries.length;i++) bind(summaries[i]);
    };

    function flowSourceLabel(source) {
        var labels={pickup:'拾取',level_reward:'关卡奖励',quest_reward:'任务奖励',
            achievement_reward:'成就奖励',quest_turn_in:'任务交付',
            inventory_discard:'丢弃',equipment_tuning:'装备调制',loot_box:'战利品',
            consumable_effect:'消耗品',reload:'装填',skill_cost:'技能消耗',
            weapon_cost:'武器消耗',item_use:'使用物品',arena_entry:'竞技场入场',
            arena_reward:'竞技场奖励',player_revive:'复活',stage_settlement:'关卡奖励',unknown:'其他'};
        return labels[source]||'其他收支';
    }

    View.prototype._mountFixedDollFullBody = function(container,image,kill) {
        if (!kill||!kill.doll||FIXED_DOLL_FULLBODY[kill.key]!==true
                ||typeof EnemyFullBody==='undefined'||!EnemyFullBody
                ||typeof EnemyFullBody.mount!=='function') return false;
        var self=this;
        var token='settlement_fullbody_'+(++this.portraitSequence);
        container.setAttribute('data-settlement-portrait-request',token);
        container.setAttribute('data-portrait-source','fullbody-pending');
        var settle=this._trackReportAsset('fullbody',container,kill.key);
        function isLive() {
            return !self.destroyed
                &&container.getAttribute('data-settlement-portrait-request')===token;
        }
        function fail() {
            if (!isLive()) { settle('superseded'); return; }
            settle('error');
            self._degradeKillAsset(container,image,kill);
        }
        try {
            var mountResult=EnemyFullBody.mount(container,image,{
                portraitRef:kill.key,
                consumer:'loot-settlement',
                onReady:function() {
                    if (!isLive()) { settle('superseded'); return; }
                    container.setAttribute('data-portrait-source','fullbody');
                    settle('ok');
                }
            });
            Promise.resolve(mountResult).then(function(result) {
                if (!result) fail();
            }).catch(fail);
        } catch (_) { fail(); }
        return true;
    };

    View.prototype._mountKillPortrait = function(container,kill) {
        var self=this;
        while (container.firstChild) container.removeChild(container.firstChild);
        container.setAttribute('data-portrait-source','loading');
        var fallback=document.createElement('span');
        fallback.className='loot-settlement-kill-fallback';
        fallback.setAttribute('aria-hidden','true');
        container.appendChild(fallback);
        var image=document.createElement('img');
        image.className='loot-settlement-kill-portrait';
        image.alt='';image.draggable=false;image.decoding='async';
        container.appendChild(image);

        if (this._mountFixedDollFullBody(container,image,kill)) return;

        if (kill&&kill.doll) {
            var token='settlement_doll_'+(++this.portraitSequence);
            container.setAttribute('data-settlement-portrait-request',token);
            container.setAttribute('data-portrait-source','doll-pending');
            var settleDoll=this._trackReportAsset('doll',container,kill.iconName);
            this._requestDollPortrait(kill.doll,function() {
                return !self.destroyed
                    && container.getAttribute('data-settlement-portrait-request')===token;
            }).then(function(dataUrl) {
                if (self.destroyed
                        ||container.getAttribute('data-settlement-portrait-request')!==token) {
                    settleDoll('superseded');
                    return;
                }
                if (!dataUrl) {
                    settleDoll('error');
                    self._degradeKillAsset(container,image,kill);
                    return;
                }
                image.onload=function() {
                    if (self.destroyed
                            ||container.getAttribute('data-settlement-portrait-request')!==token) {
                        settleDoll('superseded');
                        return;
                    }
                    settleDoll('ok');
                    container.setAttribute('data-portrait-source','doll');
                };
                image.onerror=function() {
                    if (container.getAttribute('data-settlement-portrait-request')!==token) {
                        settleDoll('superseded');
                        return;
                    }
                    settleDoll('error');
                    image.removeAttribute('src');
                    self._degradeKillAsset(container,image,kill);
                };
                image.src=dataUrl;
            });
            return;
        }

        if (kill&&kill.iconName&&typeof EnemyPortraits!=='undefined'
                &&EnemyPortraits&&typeof EnemyPortraits.mount==='function') {
            var settlePortrait=this._trackReportAsset('portrait',container,kill.iconName);
            var portraitObserver=this._ensureReportAssetObserver();
            if (portraitObserver) portraitObserver.observe(container,
                {attributes:true,attributeFilter:['data-portrait-source']});
            try {
                var mountResult=EnemyPortraits.mount(container,image,{
                    portraitRef:kill.iconName,
                    consumer:'loot-settlement'
                });
                // A synchronous mount marks the source before the observer's
                // microtask batch runs; settle it directly so the op cannot be
                // left pending in runtimes without MutationObserver.
                var portraitSource=container.getAttribute('data-portrait-source');
                if (portraitSource==='svg'||portraitSource==='png')
                    settlePortrait('ok');
                else if (portraitSource==='legacy'||portraitSource==='locked')
                    settlePortrait('fallback');
                Promise.resolve(mountResult).catch(function() {
                    // Manifest fetch/chain rejection: no terminal source will ever be
                    // marked; degrade to the icon path so the card stays useful.
                    if (container.getAttribute('data-portrait-source')
                            &&container.getAttribute('data-portrait-source')!=='loading') {
                        settlePortrait('superseded');
                        return;
                    }
                    settlePortrait('error');
                    self._degradeKillAsset(container,image,kill);
                });
                return;
            } catch (ignorePortrait) {
                settlePortrait('error');
            }
        }
        image.remove();
        if (kill&&kill.iconName) {
            this._applyKillIconFallback(container,image,kill);
            return;
        }
        container.setAttribute('data-portrait-source','fallback');
    };

    // Icon fallback for kill cards that have no doll/manifest portrait. The icon
    // itself is tracked: a missing icon flips the card to the diamond fallback so
    // a failed asset can never leave a blank avatar behind.
    View.prototype._applyKillIconFallback = function(container,image,kill) {
        if (image && image.parentNode===container) container.removeChild(image);
        var icon=document.createElement('span');
        icon.className='loot-settlement-kill-icon-fallback';
        icon.innerHTML=iconHtml(kill.iconName,'loot-settlement-kill-icon');
        container.appendChild(icon);
        container.setAttribute('data-portrait-source','icon');
        this._trackIconImages(icon,container);
    };

    // Preferred visual for a failed or expired kill asset: icon art when the card
    // carries an iconName, diamond fallback otherwise.
    View.prototype._degradeKillAsset = function(container,image,kill) {
        if (kill&&kill.iconName) this._applyKillIconFallback(container,image,kill);
        else container.setAttribute('data-portrait-source','fallback');
    };

    View.prototype._requestDollPortrait = function(tuple,isLive) {
        var normalized={};
        for (var i=0;i<DOLL_FIELDS.length;i++) {
            var field=DOLL_FIELDS[i],value=tuple&&tuple[field];
            normalized[field]=value==null?'':String(value);
        }
        var key=JSON.stringify(normalized);
        var cached=Object.prototype.hasOwnProperty.call(this.dollPortraitCache,key)
            ? this.dollPortraitCache[key] : null;
        if (cached) {
            // Identical tuples share one bake; keep every live consumer's liveness
            // gate so expiring one card cannot cancel another card's portrait.
            if (isLive) cached.entry.gates.push(isLive);
            return cached.promise;
        }
        var self=this;
        var entry={tuple:normalized,key:key,gates:isLive?[isLive]:[],
            resolve:null,promise:null};
        var promise=new Promise(function(resolve) {
            entry.resolve=resolve;
            self.dollPortraitQueue.push(entry);
            self._drainDollPortraitQueue();
        });
        entry.promise=promise;
        this.dollPortraitCache[key]={promise:promise,entry:entry};
        return promise;
    };

    View.prototype._drainDollPortraitQueue = function() {
        var self=this;
        while (!this.destroyed&&this.dollPortraitActive<2&&this.dollPortraitQueue.length) {
            (function(entry) {
                self.dollPortraitActive++;
                Promise.resolve().then(function() {
                    // A timed-out or re-rendered consumer keeps its queue slot but must
                    // not burn a bake; drop the cached promise too so a later render can retry.
                    var live=!entry.gates.length;
                    for (var i=0;i<entry.gates.length&&!live;i++)
                        live=entry.gates[i]();
                    if (!live) {
                        var cached=self.dollPortraitCache[entry.key];
                        if (cached&&cached.entry===entry)
                            delete self.dollPortraitCache[entry.key];
                        return null;
                    }
                    if (typeof DollBake==='undefined'||!DollBake
                            ||typeof DollBake.renderTupleDataUrl!=='function') return null;
                    return DollBake.renderTupleDataUrl(entry.tuple);
                }).catch(function() { return null; }).then(function(dataUrl) {
                    self.dollPortraitActive--;
                    entry.resolve(dataUrl);
                    self._drainDollPortraitQueue();
                });
            })(this.dollPortraitQueue.shift());
        }
        if (this.destroyed) {
            while (this.dollPortraitQueue.length)
                this.dollPortraitQueue.shift().resolve(null);
        }
    };

    View.prototype._diagnostic = function(record) {
        try {
            if (typeof this.options.diagnostic === 'function')
                this.options.diagnostic(record);
        } catch (_) {}
    };

    // ── settlement report asset accounting ─────────────────────────────────
    // Every mounted doll/fullbody/portrait/icon is one tracked op with a terminal
    // outcome (ok|error|timeout|fallback|superseded). A single deadline bounds
    // the whole render; outcomes are summarized into one report_assets record.

    View.prototype._resetReportAssetTracking = function() {
        for (var token in this.reportAssetOps) {
            var op=this.reportAssetOps[token];
            if (!op.outcome) {
                op.outcome='superseded';
                this.reportAssetPending--;
                this._countAsset(op);
            }
        }
        // A rebuilt report supersedes whatever the previous pass was still
        // waiting on; that pass is closed out as interrupted before resetting.
        this._flushReportAssets('interrupted');
        this.reportAssetOps={};
        this.reportAssetPending=0;
        this.reportAssetArmed=false;
        this.reportAssetEmitted=false;
        this.reportAssetCounts={requested:0,loaded:0,errors:0,timeouts:0,
            fallbacks:0,superseded:0};
        this.reportAssetByKind={};
        if (this.reportAssetTimer!=null) {
            clearTimeout(this.reportAssetTimer);
            this.reportAssetTimer=null;
        }
        if (this.reportAssetObserver) {
            this.reportAssetObserver.disconnect();
            this.reportAssetObserver=null;
        }
    };

    View.prototype._countAsset = function(op) {
        var counts=this.reportAssetCounts;
        if (!counts) return;
        var key=op.outcome==='ok'?'loaded'
            : op.outcome==='error'?'errors'
            : op.outcome==='timeout'?'timeouts'
            : op.outcome==='fallback'?'fallbacks'
            : op.outcome==='superseded'?'superseded':null;
        if (key) counts[key]++;
        var kind=this.reportAssetByKind[op.kind]
            ||(this.reportAssetByKind[op.kind]={requested:0,loaded:0,errors:0,
                timeouts:0,fallbacks:0,superseded:0});
        if (key) kind[key]++;
    };

    // Registers one asset op; returns the idempotent settle(outcome) callback.
    View.prototype._trackReportAsset = function(kind,container,iconName) {
        var self=this;
        if (this.destroyed||!this.reportAssetCounts) return function() {};
        var token='a'+(++this.reportAssetSeq);
        var op={token:token,kind:kind,container:container||null,
            iconName:iconName||'',outcome:''};
        if (container) container.setAttribute('data-loot-asset',token);
        this.reportAssetOps[token]=op;
        this.reportAssetPending++;
        this.reportAssetCounts.requested++;
        var kindCounts=this.reportAssetByKind[kind]
            ||(this.reportAssetByKind[kind]={requested:0,loaded:0,errors:0,
                timeouts:0,fallbacks:0,superseded:0});
        kindCounts.requested++;
        return function(outcome) { self._settleReportAsset(token,outcome); };
    };

    View.prototype._settleReportAsset = function(token,outcome) {
        var op=this.reportAssetOps[token];
        if (!op||op.outcome) return;
        op.outcome=outcome;
        this.reportAssetPending--;
        this._countAsset(op);
        // Only the armed (post-render) pass may auto-complete; an asset that
        // resolves while its siblings are still being requested must not end
        // the pass early.
        if (this.reportAssetPending<=0&&this.reportAssetArmed)
            this._flushReportAssets(
                this.reportAssetCounts&&this.reportAssetCounts.timeouts>0
                    ? 'timeout':'complete');
    };

    // Icon images settle through capture-phase load/error on the wrapper: a
    // layered icon counts as ok only once every layer has loaded, and any layer
    // error fails the op. An empty Icons.html result fails immediately.
    View.prototype._trackIconImages = function(element,fallbackContainer) {
        var images=element
            ? (element.tagName==='IMG' ? [element]
                : element.querySelectorAll('img')) : [];
        var settle=this._trackReportAsset('icon',fallbackContainer||element,null);
        if (!images||!images.length) { settle('error'); return; }
        var self=this,loaded=0,done=false;
        function resolveImages(outcome,img) {
            if (done) return;
            if (outcome==='error') {
                done=true;
                if (img) img.style.visibility='hidden';
                if (fallbackContainer)
                    fallbackContainer.setAttribute('data-portrait-source','fallback');
                settle('error');
                return;
            }
            if (++loaded>=images.length) { done=true; settle('ok'); }
        }
        for (var i=0;i<images.length;i++) {
            (function(img) {
                if (img.complete) {
                    resolveImages(img.naturalWidth>0?'ok':'error',img);
                    return;
                }
                img.addEventListener('load',function() {
                    resolveImages('ok',img);
                },true);
                img.addEventListener('error',function() {
                    resolveImages('error',img);
                },true);
            })(images[i]);
        }
        if (self.destroyed) settle('superseded');
    };

    // The kill card is still detached when mount() runs, so the observer must
    // watch each tracked container directly rather than the report subtree.
    View.prototype._ensureReportAssetObserver = function() {
        if (this.reportAssetObserver||typeof MutationObserver!=='function')
            return this.reportAssetObserver;
        var self=this;
        this.reportAssetObserver=new MutationObserver(function(records) {
            for (var i=0;i<records.length;i++) {
                var container=records[i].target;
                var op=self.reportAssetOps[container.getAttribute('data-loot-asset')];
                if (!op||op.outcome||op.kind!=='portrait') continue;
                var source=container.getAttribute('data-portrait-source');
                if (source==='svg'||source==='png') self._settleReportAsset(op.token,'ok');
                else if (source==='legacy'||source==='locked')
                    self._settleReportAsset(op.token,'fallback');
            }
        });
        return this.reportAssetObserver;
    };

    View.prototype._armReportAssetDeadline = function() {
        if (this.destroyed||this.reportAssetEmitted) return;
        this.reportAssetArmed=true;
        if (this.reportAssetPending<=0) {
            this._flushReportAssets('complete');
            return;
        }
        var self=this;
        var timeoutMs=Math.max(1000,
            Number(this.runtimeConfig.reportAssetTimeoutMs)||15000);
        this.reportAssetTimer=setTimeout(function() {
            self.reportAssetTimer=null;
            self._timeoutPendingReportAssets();
        },timeoutMs);
    };

    View.prototype._timeoutPendingReportAssets = function() {
        var ops=this.reportAssetOps,tokens=[];
        for (var token in ops) if (!ops[token].outcome) tokens.push(token);
        for (var i=0;i<tokens.length;i++) {
            var op=ops[tokens[i]];
            // Tombstone the request tokens so a late portrait/doll resolution
            // cannot overwrite the degraded card, then show the icon fallback.
            if (op.container) {
                if (op.kind==='doll')
                    op.container.setAttribute('data-settlement-portrait-request',
                        op.token+'.expired');
                else if (op.kind==='portrait')
                    op.container.setAttribute('data-portrait-request',
                        op.token+'.expired');
                if ((op.kind==='doll'||op.kind==='portrait')&&op.iconName)
                    this._degradeKillAsset(op.container,
                        op.container.querySelector('img'),
                        {iconName:op.iconName});
                else if (op.kind==='icon'&&op.container)
                    op.container.setAttribute('data-portrait-source','fallback');
            }
            this._settleReportAsset(op.token,'timeout');
        }
        this._flushReportAssets('timeout');
    };

    View.prototype._flushReportAssets = function(outcome) {
        if (this.reportAssetEmitted||!this.reportAssetCounts) return;
        if (outcome==='complete'&&this.reportAssetPending>0) return;
        this.reportAssetEmitted=true;
        this.reportAssetArmed=false;
        if (this.reportAssetTimer!=null) {
            clearTimeout(this.reportAssetTimer);
            this.reportAssetTimer=null;
        }
        if (this.reportAssetObserver) {
            this.reportAssetObserver.disconnect();
            this.reportAssetObserver=null;
        }
        var counts=this.reportAssetCounts;
        this._diagnostic({event:'report_assets', outcome:outcome,
            requested:counts.requested, loaded:counts.loaded,
            errors:counts.errors, timeouts:counts.timeouts,
            fallbacks:counts.fallbacks,
            detail:this._reportAssetDetail()});
    };

    View.prototype._reportAssetDetail = function() {
        var kinds=this.reportAssetByKind||{},parts=[];
        for (var kind in kinds) {
            var c=kinds[kind];
            var part=kind+'='+c.loaded+'/'+c.requested;
            var suffix='';
            if (c.errors) suffix+=c.errors+'e';
            if (c.timeouts) suffix+=(suffix?'+':'')+c.timeouts+'t';
            if (c.fallbacks) suffix+=(suffix?'+':'')+c.fallbacks+'f';
            if (c.superseded) suffix+=(suffix?'+':'')+c.superseded+'s';
            if (suffix) part+=':'+suffix;
            parts.push(part);
        }
        return parts.join(',');
    };

    View.prototype._selectRightTab = function(tab) {
        if (!this.isSettlement) return false;
        this.rightTab=tab==='materials'||tab==='losses'?tab:'rewards';
        hideTooltip();
        if (this.broker) this.broker.clearSelection();
        var pairs=[['rewards',this.rewardTabButton,this.rewardSection],['losses',this.lossTabButton,this.lossSection],
            ['materials',this.materialTabButton,this.materialSection]];
        for (var i=0;i<pairs.length;i++) {
            var selected=pairs[i][0]===this.rightTab;
            if (pairs[i][2]) pairs[i][2].hidden=!selected;
            if (pairs[i][1]) {pairs[i][1].setAttribute('aria-selected',selected?'true':'false');pairs[i][1].tabIndex=selected?0:-1;}
        }
        if (this.rightTab==='materials') this._renderMaterials();
        else if (this.rightTab==='rewards'&&this.rightGrid) this.rightGrid.render();
        return true;
    };

    View.prototype.setMaterials = function(materials,busy,error) {
        this.materials=Array.isArray(materials)?materials.slice():null;
        this.materialsBusy=!!busy;
        this.materialsError=String(error||'');
        this._renderMaterials();
    };

    View.prototype._renderMaterials = function() {
        if (!this.materialList||!this.materialStatus) return;
        if (this.tooltipScope) this.tooltipScope.releaseTree(this.materialList);
        while (this.materialList.firstChild) this.materialList.removeChild(this.materialList.firstChild);
        if (this.materialsBusy) {
            this.materialStatus.textContent='正在从游戏读取当前材料存量…';
            this.materialStatus.setAttribute('data-state','busy');
            return;
        }
        if (this.materialsError) {
            this.materialStatus.textContent=this.materialsError;
            this.materialStatus.setAttribute('data-state','error');
            return;
        }
        if (!this.materials) {
            this.materialStatus.textContent='等待材料存量。';
            this.materialStatus.setAttribute('data-state','idle');
            return;
        }
        var query=String(this.materialSearch&&this.materialSearch.value||'').trim().toLowerCase();
        var visible=[];
        for (var i=0;i<this.materials.length;i++) {
            var material=this.materials[i];
            var searchable=(material.displayName+' '+material.name).toLowerCase();
            if (query ? searchable.indexOf(query)>=0 : material.owned>0) visible.push(material);
        }
        this.materialStatus.textContent=query
            ? '匹配 '+visible.length+' / '+this.materials.length+' 种材料'
            : '持有 '+visible.length+' / '+this.materials.length+' 种材料 · 输入名称可查看零库存';
        this.materialStatus.setAttribute('data-state','ready');
        if (!visible.length) {
            var empty=document.createElement('p');
            empty.className='loot-settlement-empty';
            empty.textContent=query?'没有匹配的材料。':'当前没有材料库存。';
            this.materialList.appendChild(empty);
            return;
        }
        for (i=0;i<visible.length;i++) {
            material=visible[i];
            var card=document.createElement('article');
            card.className='loot-settlement-material-card';
            card.tabIndex=0;card.setAttribute('aria-label',material.displayName+' · 持有 '+material.owned);
            card.__reportItem=material;card.__reportReference={kind:'material',name:material.name};
            if (!material.owned) card.classList.add('is-empty');
            var icon=document.createElement('div');
            icon.className='loot-settlement-material-icon';
            icon.innerHTML=iconHtml(material.icon,'loot-settlement-material-image');
            icon.setAttribute('aria-hidden','true');
            var name=document.createElement('b');
            name.textContent=material.displayName;
            name.setAttribute('aria-label',material.displayName);
            var owned=document.createElement('strong');
            owned.textContent=String(material.owned);
            owned.setAttribute('aria-label','持有 '+material.owned);
            card.appendChild(icon);card.appendChild(name);card.appendChild(owned);
            this.materialList.appendChild(card);
        }
        this._bindReportItemNotes();
    };

    View.prototype.activate = function(session) {
        var self = this;
        if (this.tooltipScope) this.tooltipScope.dispose();
        this.tooltipScope = typeof PanelTooltip !== 'undefined' && PanelTooltip.createScope
            ? PanelTooltip.createScope('loot-workbench', {profile:'dense-inspect'}) : null;
        this._bindBattleRecordNotes();
        this._bindReportItemNotes();
        var activeTooltipScope = this.tooltipScope;
        session.defer(function() {
            if (activeTooltipScope) activeTooltipScope.dispose();
            if (self.tooltipScope === activeTooltipScope) self.tooltipScope = null;
        });
        this.scaleHandle = !this.options.externalScale && typeof PanelScale !== 'undefined'
            ? PanelScale.attach(this.options.hostElement,1024,576) : null;
        session.defer(function() {
            if (self.scaleHandle) self.scaleHandle.detach();
            self.scaleHandle = null;
        });
        session.listen(this.closeButton,'click',function() {
            if (typeof self.options.onRequestClose === 'function') self.options.onRequestClose('header');
        });
        session.listen(this.abandonButton,'click',function() {
            if (!self.isSettlement && typeof self.options.onRequestClose === 'function') self.options.onRequestClose('stash');
            else if (typeof self.options.onRequestAbandon === 'function') self.options.onRequestAbandon();
        });
        session.listen(this.reconcileButton,'click',function() {
            if (typeof self.options.onReconcile === 'function') self.options.onReconcile();
        });
        if (this.inventoryButton) session.listen(this.inventoryButton,'click',function() {
            if (typeof self.options.onOpenOrganizer === 'function') self.options.onOpenOrganizer();
        });
        if (this.rewardTabButton) session.listen(this.rewardTabButton,'click',function() {
            self._selectRightTab('rewards');
        });
        if (this.lossTabButton) session.listen(this.lossTabButton,'click',function() { self._selectRightTab('losses'); });
        if (this.settlementSidePane) session.listen(this.settlementSidePane.querySelector('[role="tablist"]'),'keydown',function(event) {
            if (['ArrowLeft','ArrowRight','Home','End'].indexOf(event.key)<0) return;
            event.preventDefault();
            var tabs=['rewards','losses','materials'],index=tabs.indexOf(self.rightTab);
            index=event.key==='Home'?0:event.key==='End'?2:(index+(event.key==='ArrowRight'?1:2))%3;
            self._selectRightTab(tabs[index]);
            self.settlementSidePane.querySelector('[data-settlement-side-tab="'+tabs[index]+'"]').focus();
        });
        if (this.materialTabButton) session.listen(this.materialTabButton,'click',function() {
            self._selectRightTab('materials');
        });
        if (this.materialSearch) session.listen(this.materialSearch,'input',function() {
            self._renderMaterials();
        });
        session.listen(document,'keydown',function(event) { self._onKeyDown(event); },true);
        if (this.isSettlement && this.shell && this.shell.getRoot()) {
            session.listen(this.shell.getRoot(),'focusin',function(event) {
                self._refreshSettlementEnterHint(event && event.target);
            });
            session.listen(this.shell.getRoot(),'focusout',function(event) {
                self._refreshSettlementEnterHint(event && event.relatedTarget);
            });
        }
        this.focusScope = new WorkbenchFocus.FocusScope({
            root:this.shell.getRoot(),
            document:document,
            restoreFocus:false,
            onEscape:function() {
                if (typeof self.options.onRequestClose === 'function') self.options.onRequestClose('escape');
                return false;
            }
        });
        this.focusScope.activate({initialFocus:this.initialFocusTarget()});
        session.defer(function() {
            if (self.focusScope) self.focusScope.destroy();
            self.focusScope = null;
        });

        if (!this.isSettlement) {
            this.drag = new Workbench.PointerDragController({
                sourceElement:this.rightGrid.renderer.root,
                broker:this.broker,
                timeoutMs:this.runtimeConfig.dragTimeoutMs || 1400,
                getSource:function(target) {
                    if (!self._canWrite()) return null;
                    var hit=self.rightGrid.renderer.itemFromTarget(target);
                    return hit && hit.item && hit.item.occupied
                        ? {view:self.rightGrid.view,item:hit.item,node:hit.node} : null;
                },
                resolveTarget:function(clientX,clientY) {
                    var target=document.elementFromPoint(clientX,clientY);
                    if (!self.leftGrid.root.contains(target)) return null;
                    var hit=self.leftGrid.renderer.itemFromTarget(target);
                    return {view:self.leftGrid.view,hit:hit || {},
                        node:hit ? hit.node : self.leftGrid.renderer.root};
                },
                renderGhost:function(source) {
                    var item=source.item.item || {},node=document.createElement('div');
                    node.className='workbench-drag-ghost inventory-drag-ghost loot-drag-ghost';
                    node.innerHTML=iconHtml(item.icon || '','inventory-owned-icon')
                        + '<span>' + escapeHtml(item.displayName || '战利品') + '</span>';
                    return node;
                },
                onDragStart:function() { self.tooltipSuppressed=true;hideTooltip(); },
                onDragEnd:function() { self.tooltipSuppressed=false; }
            });
            session.defer(function() {
                if (self.drag) self.drag.destroy();
                self.drag = null;
            });
        }
        this.tooltipCache = {};
        this.tooltipSuppressed = false;
    };

    View.prototype.deactivate = function() {
        this._clearEnterArmTimer();
        this._enterAction = '';
        this._refreshSettlementEnterHint();
        if (this.broker) this.broker.clearSelection();
        this.tooltipSuppressed = false;
        hideTooltip();
    };

    View.prototype.destroy = function() {
        if (this.destroyed) return;
        this._clearEnterArmTimer();
        // A panel close mid-load still reports what the interrupted pass managed
        // to resolve; the pending ops stay uncounted but visible via detail.
        this._flushReportAssets('interrupted');
        if (this.reportAssetTimer!=null) {
            clearTimeout(this.reportAssetTimer);
            this.reportAssetTimer=null;
        }
        if (this.reportAssetObserver) {
            this.reportAssetObserver.disconnect();
            this.reportAssetObserver=null;
        }
        this.reportAssetOps={};
        this.reportAssetPending=0;
        this.destroyed = true;
        this.deactivate();
        if (this.tooltipScope) { this.tooltipScope.dispose(); this.tooltipScope = null; }
        this.shell = null;
        this.leftGrid = null;
        this.rightGrid = null;
        this.backpackPane = null;
        this.lootPane = null;
        this.commitBar = null;
        this.helpAction = null;
        this.closeButton = null;
        this.abandonButton = null;
        this.reconcileButton = null;
        this.inventoryButton = null;
        this.reportPane = null;
        this.reportView = null;
        this.settlementSidePane = null;
        this.settlementSideView = null;
        this.rewardTabButton = null;
        this.materialTabButton = null;
        this.rewardSection = null;
        this.reportSection = null;
        this.reportOutcome = null;
        this.reportStage = null;
        this.reportDifficulty = null;
        this.reportTime = null;
        this.reportKillTotal = null;
        this.killList = null;
        this.killStatus = null;
        this.flowSection = null;
        this.flowList = null;
        this.flowStatus = null;
        this.flowGainTotal = null;
        this.flowLossTotal = null;
        this.materialSection = null;
        this.materialList = null;
        this.materialSearch = null;
        this.materialStatus = null;
        this.materials = null;
        this.materialsError = '';
        while (this.dollPortraitQueue.length)
            this.dollPortraitQueue.shift().resolve(null);
        this.dollPortraitCache = {};
        this.broker = null;
        this.drag = null;
        this.focusScope = null;
        this.scaleHandle = null;
        this.tooltipCache = {};
    };

    View.prototype._bindSlot = function(kind,node,slot) {
        var self=this,isLoot=kind==='loot',item=slot.item || {};
        var itemName=slot.occupied ? String(item.displayName || '未知物品') : '空槽';
        var reasonNode=ensureReasonNode(node);
        Workbench.EntityTile.bindActivation(node,{
            itemName:itemName,
            label:isLoot && slot.occupied
                ? itemName + (this.isSettlement
                    ? '，按 Enter 或单击领取'
                    : '，单击、Enter 或拖入左侧领取；空格选择后可在左侧确认')
                : itemName + (isLoot ? '' : '，战利品只能领取到此侧，不能放回箱子'),
            selected:function(){return self.broker && self.broker.isSelectedNode(node);},
            inspectable:function(){return self._tileInteraction(kind,slot).inspectable;},
            actionable:function(){return self._tileInteraction(kind,slot).actionable;},
            reason:function(){return self._tileInteraction(kind,slot).reason;},
            reasonNode:reasonNode,
            onBlocked:function(){self._toast(self._tileInteraction(kind,slot).reason, 'warning');},
            onActivate:function(event,context){
                if (self.drag && self.drag.consumeClick()) return;
                if (isLoot) {
                    if (!self.isSettlement && context.origin === 'keyboard' && event.key === ' ') {
                        if (self.broker.isSelectedNode(node)) self.broker.clearSelection();
                        else self.broker.select(self.rightGrid.view,slot,node);
                        return;
                    }
                    if (typeof self.options.onClaim === 'function') self.options.onClaim(slot);
                    return;
                }
                if (self.broker.debugState().selectedInstanceKey)
                    self.broker.activateSelected(self.leftGrid.view,{item:slot,node:node},context.origin);
            }
        });
        node.__lootInteractionRefresh=function(){
            var projection=self._tileInteraction(kind,slot);
            projectNode(node,projection,reasonNode);
            node.classList.toggle('write-locked',!projection.actionable);
        };
        node.__lootInteractionRefresh();
        if (isLoot && slot.occupied) this._bindTooltip(node,slot);
    };

    View.prototype._tileInteraction = function(kind,slot) {
        if (kind === 'loot' && (!slot || !slot.occupied))
            return {inspectable:false,actionable:false,reason:''};
        if (!this.interaction.actionable) return this.interaction;
        return this.interaction;
    };
    View.prototype._projectGridInteractions = function() {
        var nodes=this.shell ? this.shell.getRoot().querySelectorAll(
            '.loot-source-slot,.loot-backpack-slot') : [];
        for (var i=0;i<nodes.length;i++)
            if (nodes[i].__lootInteractionRefresh) nodes[i].__lootInteractionRefresh();
    };

    View.prototype._bindTooltip = function(node,slot) {
        if (typeof PanelTooltip === 'undefined' || !PanelTooltip.bindAsyncHover) return;
        var self=this,item=slot.item || {},key='loot:' + slot.physicalSlot + ':' + slot.slotLease;
        var tooltipBinder=this.tooltipScope || PanelTooltip;
        tooltipBinder.bindAsyncHover(node,{
            profile:'dense-inspect',
            cache:this.tooltipCache,
            key:key,
            item:item,
            isSuppressed:function(){return self.tooltipSuppressed;},
            renderBasic:function(value){return basicTooltip(value,self.isSettlement);},
            renderRich:function(value,response){return richTooltip(value,response && response.tooltip);},
            fetch:function(_,callback){
                var accepted=typeof self.options.requestTooltip === 'function'
                    && self.options.requestTooltip(slot,function(response){
                        if (self._isOpen()) callback(response && response.success ? response : null);
                    });
                if (!accepted) callback(null);
            }
        });
    };

    View.prototype.render = function(state,projection,claimAll,organizerActive) {
        if (!this.shell || !state) return;
        this.interaction=interactionForState(state,claimAll,organizerActive);
        if (this.isRewardInbox
                && this.init.rootAdmissionEnabled === false
                && state.phase === 'active'
                && !claimAll
                && !organizerActive) {
            this.interaction={inspectable:true,actionable:false,
                reason:'当前为兼容只读模式，暂不支持新的领取操作。'};
        }
        if (this.backpackPane) this.backpackPane.setInteraction(this.interaction);
        if (this.lootPane) this.lootPane.setInteraction(this.interaction);
        if (this.broker) this.broker.clearSelection();
        if (this.tooltipScope && this.tooltipScope.releaseTree) {
            if (this.leftGrid) this.tooltipScope.releaseTree(this.leftGrid.root);
            if (this.rightGrid) this.tooltipScope.releaseTree(this.rightGrid.root);
        }
        if (this.rightGrid) this.rightGrid.renderer.options.emptyText = this.options.transitionPreview
            ? '正在加载基地，奖励状态稍后同步。'
            : this.isSettlement ? '本次奖励已全部处理' : '箱内已无可领取内容';
        if (this.backpackPane) this.backpackPane.update(projection && projection.backpack || null,{});
        if (this.lootPane) this.lootPane.update(projection && projection.loot || null,{});
        if (this.leftGrid) {
            var bp = projection && projection.backpack;
            if (bp) {
                var bpUsed = 0, bpSlots = Array.isArray(bp.slots) ? bp.slots : [];
                for (var bi = 0; bi < bpSlots.length; bi++) {
                    if (bpSlots[bi] && bpSlots[bi].occupied) bpUsed++;
                }
                var fullBp = bp.offset === 0 && bp.limit >= bp.capacity;
                this.leftGrid.chrome.setMeta(fullBp
                    ? ('已用 ' + bpUsed + ' / ' + bp.capacity + (bpUsed >= bp.capacity ? '（已满）' : ''))
                    : ('已用 ' + bpUsed + ' · 窗口 ' + (bp.offset + 1) + '–'
                        + (bp.offset + bp.limit) + ' / ' + bp.capacity));
            } else {
                this.leftGrid.chrome.setMeta('等待背包内容');
            }
        }
        if (this.rightGrid) this.rightGrid.chrome.setMeta(projection && projection.loot
            ? (this.isSettlement ? '待领取 '+state.remainingCount+' 项奖励'
                : '箱内 '+state.remainingCount+' 件物品')
            : (this.isSettlement ? '等待奖励内容' : '等待箱子内容'));
        this.shell.setMetric('remaining',this.isStashedReport?'奖励去向':this.isSettlement?'待领奖励':'剩余物品',
            this.isStashedReport ? this.rewardDelivery.label : state.remainingCount == null ? '—' : state.remainingCount);
        var busy=state.phase==='opening'||state.phase==='write_pending'||!!state.pending
            ||claimAll||organizerActive;
        if (state.phase==='reconcile_required') this.shell.setStatus('需要核对','warning');
        else if (state.phase==='terminal') this.shell.setStatus(
            terminalLabel(state.terminal,this.isSettlement),'ready');
        else if (state.phase==='suspended') this.shell.setStatus(
            this.isSettlement?'已保留未领取奖励':'已保留箱内物品','ready');
        else if (busy) this.shell.setStatus(organizerActive ? '整理背包中'
            : claimAll ? '批量领取中' : '游戏确认中','busy');
        else if (state.phase==='active') this.shell.setStatus(
            this.isSettlement?'结算状态已同步':'箱子状态已同步','ready');
        else this.shell.setStatus('等待连接','idle');
        this.shell.setFlowState(state.phase==='reconcile_required' ? 'reject'
            : busy ? 'pending' : state.phase==='active' ? 'accept' : 'idle');
        if (this.reconcileButton) {
            this.reconcileButton.hidden=state.phase!=='reconcile_required';
            this.reconcileButton.disabled=!!state.pending;
        }
        if (this.closeButton) {
            // Do not use the native disabled state here.  A close intent while a write or
            // claim-all is pending must still reach LootPanel.requestClose(), which explains
            // that the game is confirming the current operation without issuing another write.
            // Keeping a real button also preserves focus plus native Enter/Space activation.
            this.closeButton.disabled=false;
            this.closeButton.setAttribute('aria-disabled',busy?'true':'false');
            this.closeButton.setAttribute('aria-busy',busy?'true':'false');
        }
        if (this.abandonButton) {
            this.abandonButton.hidden=!!this.isRewardInbox
                ||state.phase!=='active'||state.remainingCount<=0;
            this.abandonButton.disabled=!!this.isRewardInbox||busy;
        }
        if (this.inventoryButton) {
            this.inventoryButton.disabled=busy||state.phase!=='active';
            this.inventoryButton.setAttribute('aria-busy',organizerActive?'true':'false');
        }
        if (this.commitBar) this.commitBar.update(
            this.isStashedReport && (this.options.transitionPreview || state.phase==='active' && !busy)
                ? {label:'完成结算',status:this.rewardDelivery.message+this.rewardDelivery.organize
                    +'关闭结算会保留已入账奖励。',state:'ready',canCommit:true}
                : commitPresentation(
                state,claimAll,organizerActive,this.isSettlement,this.isRewardInbox,
                !this.isRewardInbox || this.init.rootAdmissionEnabled === true));
        this._enterState = state;
        this._enterClaimAll = !!claimAll;
        var exitedOrganizer = this._wasOrganizerActive && !organizerActive;
        this._wasOrganizerActive = !!organizerActive;
        this._enterOrganizerActive = !!organizerActive;
        this._syncSettlementEnterState(exitedOrganizer);
    };

    View.prototype.initialFocusTarget = function() {
        if (this.isSettlement && this.shell && this.shell.getRoot())
            return this.shell.getRoot();
        return this.closeButton;
    };

    View.prototype.ensureInitialFocus = function() {
        if (!this.focusScope || this.hasModal()) return;
        var root = this.shell && this.shell.getRoot();
        var needsRefocus = !!(root && typeof document !== 'undefined'
            && !root.contains(document.activeElement));
        if (needsRefocus) this.focusScope.deactivate('refocus', {restoreFocus:false});
        this.focusScope.activate({initialFocus:this.initialFocusTarget()});
    };

    View.prototype._enterArmDurationMs = function() {
        var configured = this.runtimeConfig && this.runtimeConfig.enterArmingMs;
        if (typeof configured === 'number' && isFinite(configured) && configured >= 0)
            return Math.floor(configured);
        return SETTLEMENT_ENTER_ARM_MS;
    };

    View.prototype._clearEnterArmTimer = function() {
        if (this._enterArmTimer != null) {
            clearTimeout(this._enterArmTimer);
            this._enterArmTimer = null;
        }
    };

    View.prototype.restartEnterArming = function() {
        if (!this.isSettlement || this.destroyed) return;
        this._clearEnterArmTimer();
        var armMs = this._enterArmDurationMs();
        if (armMs <= 0) {
            this._enterArmUntil = 0;
            this._refreshSettlementEnterHint();
            return;
        }
        this._enterArmUntil = Date.now() + armMs;
        var self = this;
        this._enterArmTimer = setTimeout(function() {
            self._enterArmTimer = null;
            self._refreshSettlementEnterHint();
        }, armMs);
        this._refreshSettlementEnterHint();
    };

    View.prototype._isSettlementEnterArmed = function() {
        return !this._enterArmUntil || Date.now() >= this._enterArmUntil;
    };

    View.prototype._computeSettlementEnterAction = function() {
        if (!this._surfaceVisible) return '';
        return settlementEnterAction({
            isSettlement:this.isSettlement,
            isStashedReport:this.isStashedReport,
            transitionPreview:!!this.options.transitionPreview,
            previewState:this._previewEnterState,
            state:this._enterState,
            claimAll:this._enterClaimAll,
            organizerActive:this._enterOrganizerActive,
            hasModal:this.hasModal()
        });
    };

    View.prototype.setSurfaceVisible = function(visible) {
        if (!this.isSettlement) return;
        this._surfaceVisible = !!visible;
        if (this._surfaceVisible) this._syncSettlementEnterState(true);
        else {
            this._clearEnterArmTimer();
            this._enterAction = '';
            this._refreshSettlementEnterHint();
        }
    };

    View.prototype._syncSettlementEnterState = function(forceRearm) {
        if (!this.isSettlement) return;
        var action = this._computeSettlementEnterAction();
        var shouldArm = !!forceRearm;
        if (action) {
            if (!this._lastEnterAction || action !== this._lastEnterAction) shouldArm = true;
            this._lastEnterAction = action;
        }
        this._enterAction = action;
        if (shouldArm && action) this.restartEnterArming();
        else this._refreshSettlementEnterHint();
    };

    View.prototype.syncPreviewEnterState = function(previewState, becameVisible) {
        if (!this.isSettlement) return;
        this._previewEnterState = previewState ? {
            visible:previewState.visible !== false,
            pending:!!previewState.pending,
            connected:previewState.connected !== false,
            rejected:!!previewState.rejected
        } : null;
        this._syncSettlementEnterState(!!becameVisible);
    };

    View.prototype.clearPreviewEnterState = function() {
        this._previewEnterState = null;
    };

    View.prototype._onModalClosed = function() {
        if (!this.isSettlement || this.destroyed) return;
        this._syncSettlementEnterState(true);
    };

    View.prototype._refreshSettlementEnterHint = function(focusOverride) {
        var button = this.commitBar && this.commitBar.primaryButton;
        if (!button) return;
        var action = this.isSettlement ? this._computeSettlementEnterAction() : '';
        this._enterAction = action;
        var activeNode = focusOverride !== undefined ? focusOverride
            : (typeof document !== 'undefined' ? document.activeElement : null);
        var focusBlocks = isSecondaryEnterTarget(activeNode, button);
        var showHint = !!action && !button.disabled && !focusBlocks && this._isOpen();
        if (showHint) {
            var armed = this._isSettlementEnterArmed();
            button.setAttribute('data-hotkey-hint','Enter');
            button.setAttribute('data-hotkey-armed',armed ? 'true' : 'false');
            button.setAttribute('aria-keyshortcuts','Enter');
        } else {
            button.removeAttribute('data-hotkey-hint');
            button.removeAttribute('data-hotkey-armed');
            button.removeAttribute('aria-keyshortcuts');
        }
    };

    View.prototype.hasModal = function() { return !!(this.shell && this.shell.hasModal()); };
    View.prototype.closeModal = function(reason) {
        return this.shell ? this.shell.closeModal(reason || 'cancel') : false;
    };
    View.prototype.openHelp = function(opener) {
        var opened = this.helpAction ? this.helpAction.open(opener) : false;
        this._refreshSettlementEnterHint();
        return opened;
    };
    View.prototype.openAbandon = function(remainingCount,onAbandon) {
        if (!this.shell || this.isRewardInbox) return false;
        var self=this,noun=this.isSettlement?'项关卡奖励':'件物品';
        this.shell.openModal({
            kind:'loot-abandon',
            kicker:'尚有 ' + remainingCount + ' '+noun,
            title:this.isSettlement?'永久放弃剩余关卡奖励？':'永久放弃剩余战利品？',
            message:this.isSettlement
                ? '确认后，游戏会永久标记尚未领取的关卡奖励为放弃。'
                : '确认后，游戏会永久标记箱内尚未领取的内容为放弃。',
            detail:this.isSettlement
                ? '普通关闭会保留同一批奖励，稍后可继续领取；此操作无法撤销。'
                : '普通关闭只返回游戏并保留箱子；此操作无法撤销。',
            closeOnBackdrop:true,
            actions:[
                {id:'cancel',label:'继续领取',primary:true,audioCue:'back'},
                {id:'abandon',label:'永久放弃',danger:true,audioCue:'destructive',onSelect:onAbandon}
            ],
            onClose:function() { self._onModalClosed(); }
        });
        this._refreshSettlementEnterHint();
        return true;
    };
    View.prototype.openDiscard = function(slot,onDiscard) {
        if (!this.shell || !slot || !slot.occupied) return false;
        var self=this,projection=slot.confirmProjection||slot.item||{};
        this.shell.openModal({
            kind:'discard',
            title:'丢弃 '+String(projection.displayName||'该物品')+'？',
            message:'将丢弃整组，共 '+Number(projection.quantity||1)+' 件。',
            detail:'丢弃后无法找回。',
            actions:[
                {id:'cancel',label:'取消',audioCue:'back'},
                {id:'discard',label:'确认丢弃',danger:true,audioCue:'destructive',onSelect:onDiscard}
            ],
            onClose:function() { self._onModalClosed(); }
        });
        this._refreshSettlementEnterHint();
        return true;
    };
    View.prototype.clearSelection = function() { if (this.broker) this.broker.clearSelection(); };
    View.prototype.getOrganizerHost = function() {
        return this.shell ? this.shell.getRoot() : null;
    };
    View.prototype.findLootSlot = function(physicalSlot) {
        var projection=this._projection(),slots=projection&&projection.loot&&projection.loot.slots||[];
        for (var i=0;i<slots.length;i++)
            if (Number(slots[i].physicalSlot)===Number(physicalSlot)) return slots[i];
        return null;
    };
    View.prototype.rejectDirection = function() {
        if (this.shell) this.shell.setFlowState('reject');
        this._toast('战利品只允许从箱子领取到背包，不能放回或交换。', 'warning');
    };
    View.prototype.debugState = function() {
        var button = this.commitBar && this.commitBar.primaryButton;
        return {hasShell:!!this.shell,hasDrag:!!this.drag,
            hasFocusScope:!!this.focusScope,interaction:this.interaction,
            settlement:this.isSettlement,rightTab:this.rightTab,
            settlementEnter:this.isSettlement ? {
                action:this._computeSettlementEnterAction(),
                armed:this._isSettlementEnterArmed(),
                hintVisible:!!(button && button.hasAttribute('data-hotkey-hint'))
            } : null,
            materialCount:this.materials?this.materials.length:null,
            materialsBusy:this.materialsBusy,materialsError:this.materialsError,
            reportAssets:this.reportAssetCounts
                ? {requested:this.reportAssetCounts.requested,
                    loaded:this.reportAssetCounts.loaded,
                    errors:this.reportAssetCounts.errors,
                    timeouts:this.reportAssetCounts.timeouts,
                    fallbacks:this.reportAssetCounts.fallbacks,
                    superseded:this.reportAssetCounts.superseded,
                    pending:this.reportAssetPending,
                    emitted:this.reportAssetEmitted}
                : null};
    };

    View.prototype._projection = function() {
        return typeof this.options.getProjection === 'function' ? this.options.getProjection() : null;
    };
    View.prototype._canWrite = function() {
        return typeof this.options.canWrite === 'function' && this.options.canWrite();
    };
    View.prototype._isOpen = function() {
        return typeof this.options.isOpen === 'function' && this.options.isOpen();
    };
    View.prototype._toast = function(message, severity, opts) {
        if (typeof this.options.toast === 'function') this.options.toast(message, severity, opts);
    };
    View.prototype._slotRef = function(slot) {
        var projection=this._projection();
        return {
            containerId:this.identity.lootContainerId,
            slot:Number(slot.physicalSlot),
            expectedLease:String(slot.slotLease),
            expectedContainerVersion:projection&&projection.loot
                ? Number(projection.loot.containerVersion) : 0
        };
    };
    var SETTLEMENT_ENTER_ARM_MS = 700;
    var SECONDARY_ENTER_SELECTOR =
        'input,textarea,select,[contenteditable="true"],[data-browser-native],'
        + 'button,a[href],summary,[role="tab"],[role="button"],'
        + '.loot-source-slot,.loot-backpack-slot';

    function isSecondaryEnterTarget(node, primaryButton) {
        if (!node || node === primaryButton || typeof node.closest !== 'function') return false;
        var match = node.closest(SECONDARY_ENTER_SELECTOR);
        return !!(match && match !== primaryButton);
    }

    function settlementEnterAction(options) {
        if (!options || !options.isSettlement) return '';
        if (options.hasModal || options.organizerActive || options.claimAll) return '';
        if (options.transitionPreview) {
            if (!options.isStashedReport) return '';
            var preview = options.previewState;
            if (preview && (preview.visible === false || preview.pending || preview.connected === false))
                return '';
            return 'finish';
        }
        var state = options.state;
        if (!state || state.pending) return '';
        if (state.phase === 'reconcile_required') return 'reconcile';
        if (state.phase !== 'active') return '';
        if (options.isStashedReport) return 'finish';
        if (state.remainingCount === 0) return 'finish';
        if (state.remainingCount > 0) {
            // 满包/容量阻塞或领取报错时，玩家存在多条有意义的分支（整理背包 / ×保留 / 放弃剩余），
            // 仅在单一明确主流程下才允许 Enter 快捷键接管。
            if (state.blockReason || state.claimAllError) return '';
            return 'claim_all';
        }
        return '';
    }

    View.prototype._onKeyDown = function(event) {
        if (!this._isOpen() || this.hasModal()) return;
        var target=event.target;
        if (target&&target.closest&&target.closest(
                'input,textarea,select,[contenteditable="true"],[data-browser-native]')) return;
        if ((event.ctrlKey||event.metaKey)&&String(event.key).toLowerCase()==='a') {
            if (this.isSettlement&&this.rightTab!=='rewards') return;
            event.preventDefault();
            if (typeof this.options.onPrimary === 'function') this.options.onPrimary();
            return;
        }
        if (!this.isSettlement || event.key !== 'Enter') return;
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
                || event.isComposing || event.keyCode === 229) return;
        var primaryButton = this.commitBar && this.commitBar.primaryButton;
        if (isSecondaryEnterTarget(target, primaryButton)
                || isSecondaryEnterTarget(typeof document !== 'undefined' ? document.activeElement : null, primaryButton))
            return;
        var action = this._computeSettlementEnterAction();
        this._enterAction = action;
        if (!action || (primaryButton && primaryButton.disabled)) return;
        if (event.repeat || !this._isSettlementEnterArmed()) {
            event.preventDefault();
            if (event.stopPropagation) event.stopPropagation();
            return;
        }
        event.preventDefault();
        if (event.stopPropagation) event.stopPropagation();
        if (typeof this.options.onPrimary === 'function') this.options.onPrimary();
    };

    var INVENTORY_CAPACITY_BLOCKS = {target_full:true,inventory_full:true};

    function isInventoryCapacityBlock(error) {
        return Object.prototype.hasOwnProperty.call(
            INVENTORY_CAPACITY_BLOCKS,String(error||''));
    }

    function commitPresentation(
            state,claimAll,organizerActive,isSettlement,isRewardInbox,
            rootAdmissionEnabled) {
        var block=blockMessage(state.blockReason);
        if (state.phase==='reconcile_required') return {
            label:'重新核对',
            status:'上一次操作结果未知。这里只重新查询结果，不会再次领取或放弃。',
            state:'blocked',canCommit:!state.pending,busy:!!state.pending
        };
        if (state.phase==='terminal') return {
            label:'已结束',status:terminalLabel(state.terminal,isSettlement),state:'success',disabled:true
        };
        if (state.phase==='suspended') return {
            label:isSettlement?'关闭结算':isRewardInbox?'关闭待领取':'返回游戏',
            status:isSettlement||isRewardInbox?'游戏已确认保留同一批未领取奖励。'
                :'游戏已确认保留同一箱内的剩余战利品。',
            state:'success',disabled:true
        };
        if (state.phase==='write_pending' && state.pending
                && state.pending.kind==='reward_continue') return {
            label:claimAll?'批量领取中':'领取中',status:'正在领取奖励，请稍候。',
            state:'busy',disabled:true,busy:true
        };
        if (state.phase!=='active') return {
            label:'同步中',status:isSettlement?'正在读取游戏中的关卡奖励数据…'
                :isRewardInbox?'正在读取游戏中的待领取物品数据…'
                :'正在读取游戏中的背包与战利品数据…',
            state:'idle',disabled:true,busy:true
        };
        if (organizerActive) return {
            label:'整理背包中',status:isSettlement
                ? '库存稳定并重新同步当前奖励后才能继续领取。'
                : isRewardInbox
                    ? '库存稳定并重新同步待领取物品后才能继续领取。'
                : '库存稳定并重新同步当前箱子后才能继续领取。',
            state:'busy',disabled:true,busy:true
        };
        if (claimAll) return {
            label:'批量领取中',status:'正在由游戏一次确认一批奖励；不会并发提交。',
            state:'busy',disabled:true,busy:true
        };
        if (state.remainingCount===0) return {
            label:isSettlement?'完成结算':isRewardInbox?'完成领取':'关闭空箱',
            status:isSettlement?'游戏确认奖励已全部处理；完成后结束本次结算。'
                :isRewardInbox?'游戏确认待领取物品已全部处理；完成后关闭领取页。'
                :'游戏确认箱内已空；关闭会结束本次拾取。',
            state:'ready',canCommit:true
        };
        if (isInventoryCapacityBlock(state.blockReason)) return {
            label:'整理背包',
            status:'背包已满。可在当前页面转移背包与战备箱物品，再继续领取。',
            state:'blocked',canCommit:true
        };
        if (isRewardInbox && rootAdmissionEnabled === false) return {
            label:'兼容只读',
            status:'当前为兼容只读模式，暂不支持新的领取；已有记录仍可重新核对。',
            state:'blocked',disabled:true
        };
        if (state.claimAllError) return {
            label:'全部收取',
            status:state.claimAllError,
            state:'error',canCommit:true
        };
        return {
            label:'全部收取',
            status:block||(isSettlement
                ? '剩余 '+state.remainingCount+' 项奖励；关闭会保留，永久放弃请使用顶部“放弃剩余”。'
                : isRewardInbox
                    ? '剩余 '+state.remainingCount+' 项待领取物品；关闭会保留，不能永久放弃。'
                : '剩余 '+state.remainingCount
                    +' 件物品；关闭或点击顶部“存入暂存区”会将剩余物品存入暂存区并返回游戏。'),
            state:block?'blocked':'ready',canCommit:true
        };
    }

    function blockMessage(error) {
        var map={
            target_full:'背包已满，当前物品保持不变。',
            inventory_full:'背包已满，当前物品保持不变。',
            capacity_reached:'目标容量不足，当前物品保持不变。',
            cap_reached:'目标资产已达上限，整格未领取。',
            stale_lease:'箱内状态已变化，请重新核对。',
            stale_state:'箱内状态已变化，请重新核对。',
            reconcile_required:'还不确定上一次操作是否完成，不会重复领取；请先向游戏查询实际结果。'
        };
        var key=String(error||'');
        return Object.prototype.hasOwnProperty.call(map,key) ? map[key] : '';
    }
    function errorMessage(error) {
        var fallback={
            disconnected:'与游戏连接已断开，未猜测领取结果。',
            client_timeout:'等待游戏响应超时，没有再次提交操作。',
            malformed_response:'游戏响应不完整，已暂停操作并等待重新核对。',
            stale_reconcile:'查询结果仍未包含上一次操作，请重试。',
            busy:'游戏正在处理另一项操作。'
        },key=String(error||'');
        return blockMessage(error)
            || (Object.prototype.hasOwnProperty.call(fallback,key) ? fallback[key]
                : (typeof PlayerCopy!=='undefined'&&PlayerCopy&&PlayerCopy.isKnown(key)
                    ? PlayerCopy.text(key,{domain:'loot',fallback:'操作未被游戏确认，请重试或重新核对。'})
                    : '操作未被游戏确认，请重试或重新核对。'));
    }
    function terminalLabel(value,isSettlement) {
        if (!value) return '本次领取已结束';
        return value.kind==='CONSUMED'
            ? (isSettlement?'关卡奖励已全部处理':'箱内物品已全部领取')
            : value.kind==='ABANDONED'
                ? (isSettlement?'剩余关卡奖励已明确放弃':'剩余战利品已明确放弃')
                : (isSettlement?'本次关卡结算已失效':'箱子已随场景失效');
    }
    function outcomeLabel(value) {
        return value==='victory'?'任务完成':value==='failure'?'任务失败':'主动撤离';
    }
    function formatStageFrames(value) {
        var frames=Math.max(0,Math.floor(Number(value)||0));
        var hours=Math.floor(frames/108000);
        var minutes=Math.floor(frames/1800)%60;
        var seconds=Math.floor(frames/30)%60;
        var hundredths=Math.floor(frames%30*100/30);
        function pad(number) { return number<10?'0'+number:String(number); }
        return (hours?pad(hours)+':':'')+pad(minutes)+':'+pad(seconds)+'.'+pad(hundredths);
    }
    function basicTooltip(item,isSettlement) {
        return '<div class="kshop-tt-header"><b>'+escapeHtml(item.displayName||'未知物品')+'</b></div>'
            +'<div class="kshop-tt-divider"></div><span class="kshop-tt-dim">来源</span> '
            +(isSettlement?'关卡奖励':'地图资源箱')
            +'<div class="kshop-tt-loading">读取物品说明…</div>';
    }
    function richTooltip(item,data) {
        data=data||{};
        if (typeof PanelTooltip==='undefined'||!PanelTooltip.buildItemRichHtml)
            return basicTooltip(item);
        var iconKey=data.iconName||item.icon||'';
        return PanelTooltip.buildItemRichHtml({
            iconHtml:PanelTooltip.dynamicIconHtml(iconKey),
            iconUrl:PanelTooltip.staticIconUrl(iconKey),
            introHTML:data.introHTML||'',
            descHTML:data.descHTML||'',
            document:data.document,
            rootClass:'kshop-tt-rich-context loot-tooltip-context',
            layoutType:PanelTooltip.inferLayoutType(data.itemType||item.majorType||item.use)
        });
    }
    function iconHtml(name,cls) {
        var html=typeof Icons!=='undefined'&&Icons.html
            ? Icons.html(name,cls||'inventory-owned-icon',
                ' onerror="this.style.display=\'none\'"') : '';
        return html||'<span class="'+(cls||'inventory-owned-icon')
            +' kshop-icon-placeholder"></span>';
    }
    function hideTooltip() {
        if (typeof PanelTooltip!=='undefined'&&PanelTooltip.hide) PanelTooltip.hide();
    }
    function escapeHtml(value) {
        return String(value==null?'':value).replace(/&/g,'&amp;')
            .replace(/</g,'&lt;').replace(/>/g,'&gt;');
    }
    function describeRewardDelivery(report) {
        var organize='可从角色物品页整理暂存区。';
        var delivery=report.rewardDelivery;
        if (delivery) {
            if (delivery.hasStash && delivery.hasDirect)
                return {label:'正常入账和暂存',message:'部分奖励已正常入账，其余已存入暂存区。',organize:organize};
            if (delivery.hasStash)
                return {label:'暂存区',message:'物品奖励已存入暂存区。',organize:organize};
            if (delivery.hasDirect)
                return {label:'正常入账',message:'物品奖励已正常入账。',organize:''};
            return {label:'无物品投送',message:'本轮无物品投送。',organize:''};
        }
        var hasStash=report.itemFlows.some(function(flow) {
            return flow.direction==='gain' && flow.source==='stage_settlement'
                && flow.reason==='stage_reward_stashed' && flow.kind!=='money' && flow.kind!=='kpoint';
        });
        return hasStash
            ? {label:'含暂存物资',message:'有物资已存入暂存区。',organize:organize}
            : {label:'已入账',message:'奖励已确认入账。',organize:''};
    }

    function normalizeReportPresentation(value) {
        if (!exactKeys(value,{scrollTop:true,density:true,rightTab:true,materialSearch:true})
            || !Number.isSafeInteger(value.scrollTop)||value.scrollTop<0||value.scrollTop>1000000
            || (value.density!=='compact'&&value.density!=='full')
            || (value.rightTab!=='rewards'&&value.rightTab!=='materials'&&value.rightTab!=='losses')
            || !safeText(value.materialSearch,64,true)) return null;
        return {scrollTop:value.scrollTop,density:value.density,
            rightTab:value.rightTab,materialSearch:value.materialSearch};
    }

    View.prototype.reportPresentation = function() {
        if (!this.isSettlement||!this.reportPane||!this.reportDensity) return null;
        var scroll=this.reportPane.querySelector('.loot-settlement-report-scroll');
        return normalizeReportPresentation({scrollTop:Math.round(scroll.scrollTop),
            density:this.reportDensity.mode,rightTab:this.rightTab,
            materialSearch:this.materialSearch.value});
    };

    View.prototype.restoreReportPresentation = function(value) {
        var state=normalizeReportPresentation(value);
        if (!state||!this.isSettlement||!this.reportPane||!this.reportDensity) return false;
        var toggle=this.reportDensityToggle.querySelector('button[data-layout-mode="'+state.density+'"]');
        if (toggle) toggle.click();
        this.materialSearch.value=state.materialSearch;
        this._selectRightTab(state.rightTab);
        this.reportPane.querySelector('.loot-settlement-report-scroll').scrollTop=state.scrollTop;
        return true;
    };

    return {
        View:View,
        normalizeSettlementReport:normalizeSettlementReport,
        projectAllyRecords:projectAllyRecords,
        projectAssetSummary:projectAssetSummary,
        normalizeReportPresentation:normalizeReportPresentation,
        normalizeInitData:normalizeInitData,
        commitPresentation:commitPresentation,
        settlementEnterAction:settlementEnterAction,
        SETTLEMENT_ENTER_ARM_MS:SETTLEMENT_ENTER_ARM_MS,
        interactionForState:interactionForState,
        isInventoryCapacityBlock:isInventoryCapacityBlock,
        blockMessage:blockMessage,
        errorMessage:errorMessage,
        terminalLabel:terminalLabel
    };
})();
