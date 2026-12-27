#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const Help = require('../launcher/web/modules/equipment-tuning-confirmation.js');
const Model = require('../launcher/web/modules/equipment-tuning-model.js');
const installed = {installed:true,itemName:'基座',grade:'low',scope:'firearm',available:false,reason:'装备配件槽已满'};
const other = {...installed,itemName:'组件',reason:'已装备'};
const snapshot = {modCandidates:[installed,other]};
assert.equal(Model.removalNeedsReview(snapshot,['基座','组件']),false);
assert.equal(Model.removalNeedsReview(snapshot,[]),false);
assert.equal(Model.removalNeedsReview(snapshot,['遗留配件']),true);
for (const change of [{installed:false},{grade:'unknown'},{scope:'unknown'},{reason:'配件休眠，仍可拆卸'},{reason:'射线模式下物理改质停用'}]) {
    assert.equal(Model.removalNeedsReview({modCandidates:[installed,{...other,...change}]},['基座','组件']),true);
}
assert.match(Model.modSuccessMessage('detach_all_mods',['基座','组件']),/2 个配件/);
assert.match(Model.modSuccessMessage('replace_mod',['基座','组件']),/另有 1 个/);
assert.equal(Model.modSuccessMessage('install_tier',[]),'');
assert.equal(Help.shared,undefined);
assert.match(Help.helpSpec().detail,/卸下全部直接生效/);
assert.match(Help.helpSpec().detail,/强化、交换和进阶/);
assert.match(Help.REVIEW,/装回/);
console.log('Equipment tuning confirmation and review checks passed');
