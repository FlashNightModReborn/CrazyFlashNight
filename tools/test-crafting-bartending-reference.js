'use strict';

// Run the real generic workbench callbacks against a captured transport. The manual
// shaker, its actual timing and the ensuing preview/commit are covered by test-bartending-mix.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const runtime = require('../launcher/web/modules/crafting-runtime.js');
const recipes = require('../data/crafting/调酒.json');
const sugar = recipes.find(recipe => recipe.recipeId === 'craft.bartending.001');
const clone = value => JSON.parse(JSON.stringify(value));
const cases = [];
const target = {CraftingRuntime:runtime, Bridge:{on(){}}, Panels:{register(){}}, BartendingPanel:{},
    wire(cmd,payload,respond){ const callId='owner.bar.'+(cases.length+1);
        cases.push({cmd,payload:clone(payload),respond,callId}); return callId; }};
const api = fs.readFileSync(path.join(__dirname,'../launcher/web/modules/crafting.js'),'utf8');
const bridgePoint = "    Panels.register('crafting', {";
assert.strictEqual(api.split(bridgePoint).length,2);
const ports = `    globalThis.exercise = {
        seed:function(recipe) {
            _mode='recipes'; _category='调酒'; _selectedIndex=0; _craftCount=1; _panelInstanceId='owner.bartending';
            _snapshot={recipes:[recipe],revision:7}; _materialRecipeReturn={materialName:'艾德海德'};
            request=globalThis.wire;
            renderDetail=refreshControls=applyBalance=restorePlanButtonFocus=cue=toast=function(){};
            cleanup=function(){_preview=null;_stalePreview=null;_queuedCommitIntent=null;};
            onOpen=function(el,init,route){globalThis.handoff={init:init,route:route};return true;};
            openRemoteBuyModal=function(quote,payload,id){globalThis.remoteModal={quote:quote,payload:payload,id:id};};
        },
        preview:requestPreview, quantity:function(n){_craftCount=n;return requestPreview();},
        ready:previewMatchesCurrent, manual:commitCraft, quote:requestRemoteBuyPreview,
        pay:commitRemoteBuy, pending:function(){return !!_queuedCommitIntent;},
        resetRemote:function(){_remoteBuyBusy=false;}
    };\n`;
vm.runInNewContext(api.replace(bridgePoint,ports+bridgePoint),target,{filename:'crafting.js'});
const screen=target.exercise;
screen.seed({recipeId:sugar.recipeId,recipeIndex:0,technique:sugar.technique,batchEligible:true});
const standard={shake:'light',ice:false,aged:false,karmotrine:false};
assert.deepStrictEqual(runtime.standardRecipeTechnique(sugar),standard);
assert.strictEqual(runtime.standardRecipeTechnique({}),null);
for(const alcohol of ['required','optional','none']){
    const declared=Object.assign({},sugar.technique,{karmotrine:alcohol});
    assert.deepStrictEqual(runtime.standardRecipeTechnique({technique:declared}),standard);
}
screen.preview();
assert.deepStrictEqual(cases[0].payload.technique,standard);
screen.quantity(2); screen.quantity(3);
screen.manual({detail:1});
assert.strictEqual(screen.pending(),false);
assert.strictEqual(cases.length,1);
function respond(request,changes) {
    request.respond(Object.assign({success:true,category:'调酒',recipeIndex:0,recipeId:sugar.recipeId,
        revision:7,craftCount:request.payload.craftCount,technique:standard,balance:{money:4000,kpoints:20},
        canCommit:false,blockingError:'material_missing'},changes));
}
respond(cases[0],{});
assert.strictEqual(cases.length,2);
assert.strictEqual(cases[1].payload.craftCount,3);
assert.notStrictEqual(cases[0].callId,cases[1].callId);
assert.deepStrictEqual(cases[1].payload.technique,standard);
respond(cases[1],{technique:Object.assign({},standard,{ice:true})});
assert.strictEqual(screen.ready(),false);
screen.preview();
respond(cases[2],{});
assert.strictEqual(screen.ready(),true);
assert.strictEqual(screen.quote(),true);
assert.strictEqual(cases[3].cmd,'remoteBuyPreview');
assert.deepStrictEqual(cases[3].payload.technique,standard);
assert.strictEqual(cases[3].payload.craftCount,3);
cases[3].respond({success:true,quoteToken:'quote.1',canCommit:true,items:[{}]});
assert.ok(target.remoteModal);
screen.pay(target.remoteModal.quote,target.remoteModal.payload,target.remoteModal.id);
assert.strictEqual(cases[4].cmd,'remoteBuyCommit');
assert.strictEqual(cases[4].payload.expectedQuoteToken,'quote.1');
assert.deepStrictEqual(cases[4].payload.technique,standard);
assert.strictEqual(cases[4].payload.craftCount,3);
screen.resetRemote();
screen.preview();
respond(cases[5],{canCommit:true,blockingError:'',craftToken:'reference.read-only',acceptedPlan:{}});
screen.manual({detail:1});
assert.ok(target.handoff);
assert.strictEqual(target.handoff.init.panelInstanceId,'owner.bartending');
assert.strictEqual(target.handoff.init.preferredCraftCount,3);
const ref=clone(target.handoff.route.barReference);
assert.strictEqual(ref.recipeId,sugar.recipeId);
assert.deepStrictEqual(ref.mixState,{inspectedIndex:0});
assert.strictEqual(target.handoff.route.materialReturn.materialName,'艾德海德');
assert.strictEqual(cases.filter(message=>message.cmd==='commit').length,0);
console.log('Generic recipe selection, latest quantity, technique drift, both procurement calls and read-only bar handoff passed.');
