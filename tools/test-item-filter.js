#!/usr/bin/env node
'use strict';

const assert = require('assert');
const path = require('path');
const ItemFilter = require(path.resolve(__dirname, '..', 'launcher', 'web', 'modules', 'item-filter.js'));

const items = [
    {majorType:'武器', use:'长枪', weaponType:'突击步枪', setId:'service_rifle', setName:'制式武器套装'},
    {majorType:'武器', use:'长枪', weaponType:'霰弹枪', setId:'service_rifle', setName:'制式武器套装'},
    {majorType:'武器', use:'刀', actionType:'刀剑'},
    {majorType:'消耗品', use:'材料'},
    {majorType:'收集品', use:'材料'}
];

const tree = ItemFilter.build(items, item => ItemFilter.catalogPath(item));
assert.deepStrictEqual(tree.children.map(node => node.id), ['weapon', 'consumable', 'collection']);
assert.strictEqual(ItemFilter.nodeAt(tree, ['weapon']).count, 3);
assert.strictEqual(ItemFilter.nodeAt(tree, ['weapon', '长枪']).count, 2);
assert.strictEqual(ItemFilter.nodeAt(tree, ['weapon', '长枪', '突击步枪']).count, 1);
assert.deepStrictEqual(ItemFilter.validPath(tree, ['weapon', '不存在']), ['weapon']);
assert.strictEqual(ItemFilter.matchesPath(items[0], ['weapon', '长枪'], item => ItemFilter.catalogPath(item)), true);
assert.strictEqual(ItemFilter.matchesPath(items[3], ['collection'], item => ItemFilter.catalogPath(item)), false);

const setTree = ItemFilter.buildSetTree(items);
assert.strictEqual(setTree.count, 2);
assert.strictEqual(ItemFilter.nodeAt(setTree, ['service_rifle']).count, 2);
assert.strictEqual(ItemFilter.matchesPath(items[0], ['service_rifle'], ItemFilter.setPath), true);
assert.strictEqual(ItemFilter.matchesPath(items[2], ['service_rifle'], ItemFilter.setPath), false);

const hydrated = ItemFilter.fromFacets(tree.children, tree.count);
assert.strictEqual(ItemFilter.nodeAt(hydrated, ['collection', '材料']).count, 1);
assert.strictEqual(hydrated.count, 5);

const exhaustedSelection = ItemFilter.fromFacets([], 0);
const selectedLeaf = ItemFilter.ensurePath(exhaustedSelection, ['consumable', '消耗品'],
    (id, index) => index === 0 ? '消耗品' : id);
assert.strictEqual(selectedLeaf.path.join('/'), 'consumable/消耗品');
assert.strictEqual(selectedLeaf.count, 0);
assert.deepStrictEqual(ItemFilter.validPath(exhaustedSelection, ['consumable', '消耗品']),
    ['consumable', '消耗品']);
assert.strictEqual(exhaustedSelection.count, 0);

const manual = ItemFilter.manualSections([
    {id:'featured', label:'精选', entries:[1, 2]},
    {id:'supplies', label:'补给', entries:[3]}
], 5);
assert.deepStrictEqual(manual.children.map(node => node.path.join('/')), ['featured', 'supplies']);
assert.deepStrictEqual(manual.children.map(node => node.count), [2, 1]);

const branches = ItemFilter.branchTree([
    {id:'category', label:'类别', tree:tree},
    {id:'curated', label:'专柜', tree:manual}
], items.length);
assert.deepStrictEqual(branches.children.map(node => node.path.join('/')), ['category', 'curated']);
assert.strictEqual(ItemFilter.nodeAt(branches, ['category', 'weapon', '刀']).count, 1);
assert.strictEqual(ItemFilter.nodeAt(branches, ['curated', 'featured']).count, 2);

const orderedSetTree = ItemFilter.buildSetTree([
    {setId:'late_set', setName:'后序套装', setOrder:20},
    {setId:'early_set', setName:'前序套装', setOrder:10}
]);
const orderedBranches = ItemFilter.branchTree([
    {id:'set', label:'套装', tree:orderedSetTree}
], 2);
assert.deepStrictEqual(orderedBranches.children[0].children.map(node => node.id), ['early_set', 'late_set']);
assert.deepStrictEqual(orderedBranches.children[0].children.map(node => node.order), [10, 20]);

const singleUseTree = ItemFilter.build([
    {majorType:'武器', use:'长枪', weaponType:'突击步枪'},
    {majorType:'武器', use:'长枪', weaponType:'霰弹枪'}
], item => ItemFilter.catalogPath(item));
assert.deepStrictEqual(ItemFilter.expandSingleChildren(singleUseTree, ['weapon']), ['weapon', '长枪']);

const multiItems = [
    {name:'多用途材料', paths:[
        [{id:'type',label:'类型',order:0},{id:'general',label:'通用材料',order:2}],
        [{id:'purpose',label:'用途',order:1},{id:'recipe',label:'合成配方',order:0},
            {id:'recipe:武器合成',label:'武器合成',order:4}],
        // An identical authored membership must not inflate any node count.
        [{id:'purpose',label:'用途',order:1},{id:'recipe',label:'合成配方',order:0},
            {id:'recipe:武器合成',label:'武器合成',order:4}]
    ]},
    {name:'改装材料', paths:[
        [{id:'type',label:'类型',order:0},{id:'equipment_mod',label:'改装材料',order:0},
            {id:'grade',label:'档级',order:0},{id:'high',label:'高等',order:2}],
        [{id:'type',label:'类型',order:0},{id:'equipment_mod',label:'改装材料',order:0},
            {id:'scope',label:'适用范围',order:1},{id:'firearm',label:'枪械',order:1}],
        [{id:'purpose',label:'用途',order:1},{id:'direct',label:'直接系统用途',order:1},
            {id:'system:equipment_tuning',label:'装备改装',order:0}]
    ]},
    // Repeated logical identity contributes paths but never a duplicate count.
    {name:'多用途材料', paths:[
        [{id:'purpose',label:'用途',order:1},{id:'direct',label:'直接系统用途',order:1},
            {id:'system:equipment_tuning',label:'装备改装',order:0}]
    ]}
];
const multiTree = ItemFilter.buildMany(multiItems, item => item.paths, item => item.name);
assert.strictEqual(multiTree.count, 2);
assert.deepStrictEqual(multiTree.children.map(node => node.id), ['type', 'purpose']);
assert.strictEqual(ItemFilter.nodeAt(multiTree, ['type']).count, 2);
assert.strictEqual(ItemFilter.nodeAt(multiTree, ['purpose']).count, 2);
assert.strictEqual(ItemFilter.nodeAt(multiTree, ['purpose', 'recipe', 'recipe:武器合成']).count, 1);
assert.strictEqual(ItemFilter.nodeAt(multiTree,
    ['purpose', 'direct', 'system:equipment_tuning']).count, 2);
assert.strictEqual(ItemFilter.nodeAt(multiTree, ['type', 'equipment_mod']).count, 1);
assert.strictEqual(ItemFilter.matchesAnyPath(multiItems[0],
    ['purpose', 'recipe'], item => item.paths), true);
assert.strictEqual(ItemFilter.matchesAnyPath(multiItems[0],
    ['type', 'equipment_mod'], item => item.paths), false);
assert.strictEqual(ItemFilter.matchesAnyPath(multiItems[1], [], item => item.paths), true);

assert.strictEqual(ItemFilter.emptyDividerCategory.id, 'empty');
assert.strictEqual(ItemFilter.dividerCategories[0].id, 'weapon');
assert.strictEqual(ItemFilter.dividerCategories[ItemFilter.dividerCategories.length - 1].id, 'other');

assert.strictEqual(ItemFilter.dividerCategory({majorType:'武器', use:'长枪'}).id, 'weapon');
assert.strictEqual(ItemFilter.dividerCategory({majorType:'防具', use:'上装'}).id, 'armor');
assert.strictEqual(ItemFilter.dividerCategory({majorType:'消耗品', use:'药剂'}).id, 'potion');
assert.strictEqual(ItemFilter.dividerCategory({majorType:'消耗品', use:'弹夹'}).id, 'ammo');
assert.strictEqual(ItemFilter.dividerCategory({majorType:'消耗品', use:'手雷'}).id, 'grenade');
assert.strictEqual(ItemFilter.dividerCategory({majorType:'消耗品', use:'礼包'}).id, 'consumable');
assert.strictEqual(ItemFilter.dividerCategory({majorType:'消耗品', use:'消耗品'}).id, 'consumable');
assert.strictEqual(ItemFilter.dividerCategory({majorType:'材料'}).id, 'material');
assert.strictEqual(ItemFilter.dividerCategory({majorType:'消耗品', use:'材料'}).id, 'material');
assert.strictEqual(ItemFilter.dividerCategory({majorType:'收集品', use:'材料'}).id, 'material');
assert.strictEqual(ItemFilter.dividerCategory({majorType:'收集品', use:'情报'}).id, 'collection');
assert.strictEqual(ItemFilter.dividerCategory({majorType:'情报'}).id, 'collection');
assert.strictEqual(ItemFilter.dividerCategory({majorType:'未知'}).id, 'other');
assert.strictEqual(ItemFilter.dividerCategory({occupied:false}).id, 'empty');
assert.strictEqual(ItemFilter.dividerCategory({presentation:{majorType:'武器', use:'长枪'}}).id, 'weapon');
assert.strictEqual(ItemFilter.dividerCategory({presentation:{majorType:'消耗品', use:'药剂'}}).id, 'potion');

assert.deepStrictEqual(ItemFilter.materialDividerCategories.map(c => c.id),
    ['food', 'drink', 'mod', 'general']);
assert.strictEqual(ItemFilter.materialDividerCategory({name:'军用帆布', typeId:'equipment_mod'}).id, 'mod');
assert.strictEqual(ItemFilter.materialDividerCategory({name:'艾德海德', typeId:'food', recipePurposeIds:['recipe:调酒']}).id, 'drink');
assert.strictEqual(ItemFilter.materialDividerCategory({name:'食用油', typeId:'food', recipePurposeIds:['recipe:烹饪']}).id, 'food');
assert.strictEqual(ItemFilter.materialDividerCategory({name:'高碳钢', typeId:'general', recipePurposeIds:['recipe:武器合成']}).id, 'general');

const groupedMats = ItemFilter.groupMaterialsByDivider([
    {name:'材料G1', typeId:'general'},
    {name:'插件M1', typeId:'equipment_mod'},
    {name:'调酒D1', typeId:'food', recipePurposeIds:['recipe:调酒']},
    {name:'食材F1', typeId:'food', recipePurposeIds:['recipe:烹饪']},
    {name:'材料G2', typeId:'general'},
    {name:'食材F2', typeId:'food', recipePurposeIds:[]}
]);
assert.deepStrictEqual(groupedMats.sections.map(s => s.id), ['food', 'drink', 'mod', 'general']);
assert.deepStrictEqual(groupedMats.sections.map(s => s.items.map(m => m.name)), [
    ['食材F1', '食材F2'],
    ['调酒D1'],
    ['插件M1'],
    ['材料G1', '材料G2']
]);
assert.deepStrictEqual(groupedMats.orderedItems.map(m => m.name),
    ['食材F1', '食材F2', '调酒D1', '插件M1', '材料G1', '材料G2']);

const groupedNoDrink = ItemFilter.groupMaterialsByDivider([
    {name:'材料A', typeId:'general'},
    {name:'食材A', typeId:'food'}
]);
assert.deepStrictEqual(groupedNoDrink.sections.map(s => s.id), ['food', 'general']);

assert.strictEqual(ItemFilter.sameDividerCategory(
    {majorType:'武器', use:'手枪'}, {majorType:'武器', use:'长枪'}), true);
assert.strictEqual(ItemFilter.sameDividerCategory(
    {majorType:'消耗品', use:'材料'}, {majorType:'收集品', use:'材料'}), true);
assert.strictEqual(ItemFilter.sameDividerCategory(
    {majorType:'消耗品', use:'药剂'}, {majorType:'消耗品', use:'弹夹'}), false);
assert.strictEqual(ItemFilter.sameDividerCategory(
    {majorType:'消耗品', use:'药剂'}, {majorType:'消耗品', use:'礼包'}), false);
assert.strictEqual(ItemFilter.sameDividerCategory(
    {majorType:'武器', use:'刀'}, {majorType:'防具', use:'头部装备'}), false);

const dividerSlots = [
    {physicalSlot:0, occupied:true, item:{name:'药A', majorType:'消耗品', use:'药剂'}},
    {physicalSlot:1, occupied:true, item:{name:'枪A', majorType:'武器', use:'长枪'}},
    {physicalSlot:2, occupied:false},
    {physicalSlot:3, occupied:true, item:{name:'弹A', majorType:'消耗品', use:'弹夹'}},
    {physicalSlot:4, occupied:true, item:{name:'刀B', majorType:'武器', use:'刀'}},
    {physicalSlot:5, occupied:true, item:{name:'材A', majorType:'消耗品', use:'材料'}},
    {physicalSlot:6, occupied:true, item:{name:'药B', majorType:'消耗品', use:'药剂'}},
    {physicalSlot:7, occupied:true, item:{name:'情A', majorType:'收集品', use:'情报'}}
];
const groupedWithEmpty = ItemFilter.groupItemsByDivider(dividerSlots, {includeEmpty:true});
assert.deepStrictEqual(groupedWithEmpty.sections.map(s => s.id),
    ['weapon', 'potion', 'ammo', 'material', 'collection', 'empty']);
assert.deepStrictEqual(groupedWithEmpty.sections[0].items.map(s => s.physicalSlot), [1, 4]);
assert.deepStrictEqual(groupedWithEmpty.sections[1].items.map(s => s.physicalSlot), [0, 6]);
assert.deepStrictEqual(groupedWithEmpty.sections[5].items.map(s => s.physicalSlot), [2]);
assert.strictEqual(groupedWithEmpty.orderedItems.length, 8);

const groupedNoEmpty = ItemFilter.groupItemsByDivider(dividerSlots, {includeEmpty:false});
assert.deepStrictEqual(groupedNoEmpty.sections.map(s => s.id),
    ['weapon', 'potion', 'ammo', 'material', 'collection']);
assert.strictEqual(groupedNoEmpty.orderedItems.length, 7);

function makeJumpDoc() {
    class El {
        constructor(tag) {
            this.tagName = tag.toUpperCase();
            this.children = [];
            this.attributes = {};
            this.listeners = {};
            this._className = '';
            this.disabled = false;
            this.parentNode = null;
            this.textContent = '';
            this.hidden = false;
            this.classList = {
                _owner:this,
                toggle:(cls, force) => {
                    const set = new Set(String(this._className || '').split(/\s+/).filter(Boolean));
                    const on = force == null ? !set.has(cls) : !!force;
                    if (on) set.add(cls); else set.delete(cls);
                    this._className = Array.from(set).join(' ');
                },
                contains:(cls) => String(this._className || '').split(/\s+/).includes(cls)
            };
        }
        set className(v) { this._className = String(v || ''); }
        get className() { return this._className; }
        appendChild(child) {
            if (child.parentNode) child.parentNode.children = child.parentNode.children.filter(c => c !== child);
            child.parentNode = this;
            this.children.push(child);
            return child;
        }
        removeChild(child) { this.children = this.children.filter(c => c !== child); child.parentNode = null; return child; }
        get firstChild() { return this.children[0] || null; }
        setAttribute(k, v) { this.attributes[k] = String(v); }
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; }
        removeAttribute(k) { delete this.attributes[k]; }
        addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
        removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(f => f !== fn); }
        dispatch(type, extra) {
            const ev = Object.assign({type, target:this, preventDefault() {}}, extra || {});
            (this.listeners[type] || []).slice().forEach(fn => fn(ev));
        }
        querySelectorAll(sel) {
            const out = [];
            const visit = (n) => n.children.forEach(c => {
                if ((sel === '[data-section-jump]' && c.getAttribute('data-section-jump') != null)
                        || (sel === 'button' && c.tagName === 'BUTTON')
                        || (sel === 'button:not(:disabled)' && c.tagName === 'BUTTON' && !c.disabled)) {
                    out.push(c);
                }
                visit(c);
            });
            visit(this);
            return out;
        }
        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
        contains(node) {
            for (let cur = node; cur; cur = cur.parentNode) if (cur === this) return true;
            return false;
        }
    }
    return {createElement:(tag) => new El(tag), activeElement:null};
}

const jumpDoc = makeJumpDoc();
const jumped = [];
const jumpBar = new ItemFilter.SectionJumpBar({
    document:jumpDoc,
    className:'test-jump',
    ariaLabel:'测试跳转',
    onJump:(id) => jumped.push(id)
});
jumpBar.setSections([
    {id:'weapon', label:'武器', count:2},
    {id:'potion', label:'药剂', count:2}
]);
const jumpButtons = jumpBar.root.querySelectorAll('[data-section-jump]');
assert.deepStrictEqual(jumpButtons.map(b => b.getAttribute('data-section-jump')), ['weapon', 'potion']);
jumpButtons[1].dispatch('click');
assert.deepStrictEqual(jumped, ['potion']);
assert.strictEqual(jumpButtons[1].classList.contains('active'), true);
assert.strictEqual(jumpButtons[1].getAttribute('aria-pressed'), 'true');
assert.strictEqual(jumpButtons[0].classList.contains('active'), false);
assert.strictEqual(jumpButtons[0].getAttribute('aria-pressed'), 'false');
jumpBar.setDisabled(true);
assert.strictEqual(jumpButtons.every(b => b.disabled), true);
jumpBar.setDisabled(false);
assert.strictEqual(jumpButtons.every(b => !b.disabled), true);
jumpBar.destroy();
assert.strictEqual(jumpBar.root.children.length, 0);

console.log('item-filter model + divider jump passed');
