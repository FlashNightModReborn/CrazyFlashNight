#!/usr/bin/env node
'use strict';
const fs=require('fs'),http=require('http'),path=require('path'),url=require('url');
const {readCssBundle}=require('./lib/read-css-bundle.js');
const BrowserChildResourceClosure=require('./workbench-live-e2e/lib/browser-child-resource-closure.js');
const ROOT=path.resolve(__dirname,'..'),WEB=path.join(ROOT,'launcher','web');
const PLAYWRIGHT=path.join(ROOT,'launcher','perf','node_modules','playwright');
const MATERIAL_NAVIGATION_ONLY=process.argv.includes('--material-navigation-only');
const MATERIAL_NAVIGATION_CHECKS=24;
const WORKBENCH_SOURCE=path.join(WEB,'modules','workbench.js');
const WORKBENCH_PRIMITIVES_SOURCE=path.join(WEB,'modules','workbench-primitives.js');
const INVENTORY_WORKBENCH_SOURCE=path.join(WEB,'modules','inventory-workbench.js');
const INVENTORY_UI_SOURCE=path.join(WEB,'modules','inventory-ui.js');
const KSHOP_SOURCE=path.join(WEB,'modules','kshop.js');
const ITEM_FILTER_SOURCE=path.join(WEB,'modules','item-filter.js');
const WORKBENCH_COMPONENTS_SOURCE=path.join(WEB,'modules','workbench-components.js');
const NPCSHOP_SECONDARY_SOURCE=path.join(WEB,'modules','npcshop-secondary-pages.js');
const NPCSHOP_RUNTIME_SOURCE=path.join(WEB,'modules','npcshop-runtime.js');
const NPCSHOP_MATERIAL_NAVIGATION_SOURCE=path.join(WEB,'modules','npcshop-material-navigation.js');
const PANEL_CONTRACT_SOURCE=path.join(ROOT,'launcher','contracts','panel-contracts.v2.json');
const KSHOP_MODULE_SOURCES=['kshop-cart-controller.js','kshop-catalog-presenter.js','kshop-owned-inventory-presenter.js','kshop-tooltip-presenter.js','kshop-procurement-navigation.js'];
const INVENTORY_WORKBENCH_MODULE_SOURCES=['inventory-workbench-config.js','inventory-workbench-preparation-menu.js','inventory-workbench-navigation.js','inventory-workbench-header.js','inventory-workbench-quick-transfer.js','inventory-workbench-owned-view.js','inventory-tuning-scope.js','inventory-storage-workbench.js'];

function audit(){
  const panel=fs.readFileSync(path.join(WEB,'modules','npcshop.js'),'utf8');
  const runtime=fs.readFileSync(NPCSHOP_RUNTIME_SOURCE,'utf8');
  const secondary=fs.readFileSync(NPCSHOP_SECONDARY_SOURCE,'utf8');
  const materialNavigation=fs.readFileSync(NPCSHOP_MATERIAL_NAVIGATION_SOURCE,'utf8');
  const harness=fs.readFileSync(path.join(WEB,'modules','npcshop','dev','harness.html'),'utf8');
  const panelUi=panel+'\n'+secondary+'\n'+materialNavigation;
  const css=readCssBundle(path.join(WEB,'css','panels.css'),{rootDir:WEB});
  if(!['bag','material','intelligence'].every(v=>panel.includes("viewId:'"+v+"'")))throw new Error('right-view sibling contract missing');
  if(!runtime.includes("muxOptions('inventory', 'npc-inv')")
      ||!runtime.includes("options.domain || 'npcshop'"))throw new Error('npcshop/inventory domain mux missing');
  if(!panel.includes('NpcShopRuntime.createOwnerChannels(')
      ||!panel.includes('NpcShopRuntime.createPhysicalInventoryAdapter(')
      ||!panel.includes('_owner.open(initData.panelInstanceId)')
      ||!panel.includes('_owner.closeMessage(reason)')
      ||!runtime.includes('function OwnerLifecycle(options)')
      ||!runtime.includes('OwnerLifecycle.prototype.captureSnapshot')
      ||!runtime.includes('OwnerLifecycle.prototype.enterNeedsReconcile')
      ||!runtime.includes('function PhysicalInventoryAdapter(options)')
      ||!runtime.includes("{containerId:'背包', offset:0, limit:50, filterKey:'all'}")
      ||!runtime.includes("{containerId:'战备箱', offset:0, limit:40, filterKey:'all'}")
      ||/PhysicalInventoryAdapter\.prototype\.refresh[\s\S]*?resetWindow\(/.test(runtime)
      ||!harness.includes('NPC Inventory mux ignores foreign owner and retired instance responses')
      ||!harness.includes('NPC same-name rebind retires old domain and Inventory callbacks')
      ||!harness.includes('NPC owner lifecycle centralizes exact dual-mux admission')
      ||!harness.includes("Object.keys(exactNpcClose).sort().join(',')==='cmd,panel,panelInstanceId,reason,type'")) {
    throw new Error('npcshop exact owner instance contract or stale-response journey missing');
  }
  if(!runtime.includes('session.ownerPanel === panel')
      ||!runtime.includes('panelInstanceId:context.session.panelInstanceId')
      ||!runtime.includes('data.panel === panel')
      ||!runtime.includes('data.panelInstanceId === entry.session.panelInstanceId')
      ||!runtime.includes("new OwnerLifecycle({panel:'npcshop'")
      ||!harness.includes('mixedNpcOwnerRejected')) {
    throw new Error('npcshop business mux exact owner tuple missing');
  }
  if(/unitPrice\s*\*|basePrice\s*\*/.test(panel))throw new Error('Web must not reproduce authoritative price formula');
  if(/type\s*=\s*['"]number['"]|type=['"]number['"]/.test(panel))throw new Error('NPC shop must not use native number inputs');
  if(!panel.includes("'tradePreview'")||!panel.includes("'tradeCommit'"))throw new Error('atomic trade flow missing');
  if(!panel.includes("kind + 'Protection'")||!panel.includes("kind:'npcshop-purchase-confirm'")
      ||!panel.includes('allowUnknownSalePrice:!_tradeProtection.sale')
      ||!secondary.includes('data-purchase-protection')||!secondary.includes('data-sale-protection')
      ||!harness.includes('purchase protection blocks right-click and double-click before any trade request')
      ||!harness.includes('sale preference survives reopen and multi-item completion settles in one step')) {
    throw new Error('NPC independent trade protection or quick-sale regression coverage missing');
  }
  if(panel.includes('SettlementPresenter')||panel.includes('openSettlement'))throw new Error('legacy settlement detail route must stay retired in npcshop.js');
  if(!panel.includes('focusIntent(')||!panel.includes('ensureValidFocus('))throw new Error('focused intent lifecycle missing');
  if(!secondary.includes('data-live-qty-slider')||!secondary.includes('npcshop-intent-qty'))throw new Error('live focus slider or icon quantity badge missing');
  if(secondary.includes('npcshop-live-draft')||secondary.includes('data-live-detail'))throw new Error('legacy adjust-draft or detail-review button must stay removed');
  if(!panelUi.includes('npcshop-help-page')||!secondary.includes('cf7.npcshop.guide.v1.'))throw new Error('intent-preserving help and one-time guide flow missing');
  const itemFilter=fs.readFileSync(ITEM_FILTER_SOURCE,'utf8');
  if(!panel.includes('ItemFilter.groupItemsByDivider(')||!panel.includes('new ItemFilter.SectionJumpBar(')
      ||!panel.includes('ItemFilter.createSectionHeaderElement')
      ||!itemFilter.includes('function SectionJumpBar(')||!itemFilter.includes('function groupItemsByDivider(')
      ||!itemFilter.includes('function FilterNavigator(')||!itemFilter.includes('item.weaponType || item.actionType'))throw new Error('shared divider grouping or jump bar contract missing');
  if(itemFilter.includes('npcshop-category-row'))throw new Error('shared navigator leaked an NPC-shop skin class');
  const keeperSource=fs.readFileSync(path.join(WEB,'modules','npcshop-keeper.js'),'utf8');
  if(!panel.includes('NpcShopKeeper.create({shopId:_shopId, shell:_shell})')
      ||!css.includes('.npcshop-backdrop')||!css.includes('.npcshop-frame')
      ||!keeperSource.includes('assets/dialogue-portraits/manifest.json')
      ||!keeperSource.includes('warmIcons')
      ||!panel.includes('warmIcons(function()')
      ||!panel.includes("renderCatalog({forceItemRender:true})")
      ||!fs.existsSync(path.join(WEB,'modules','npcshop-themes.js'))
      ||!harness.includes('npcshop-keeper.js'))throw new Error('npcshop independent keeper visual or faction theme contract missing');
  if(!panel.includes('installBagToolbar')
      ||!panelUi.includes('workbench-secondary-page npcshop-help-page')
      ||!css.includes('inset:0;'))throw new Error('shop bag toolbar or shared secondary-page coverage contract missing');
  if(!itemFilter.includes('FilterNavigator.prototype._renderDrilldown'))throw new Error('shared hierarchy navigation primitive missing');
  if(!panel.includes('NpcShopSecondaryPages.selectionPayload(')||!secondary.includes("scope:'same_name'")||!secondary.includes("policy:'plain_only'"))throw new Error('same-name protected bulk sale flow missing');
  const workbenchComponents=fs.readFileSync(WORKBENCH_COMPONENTS_SOURCE,'utf8');
  const workbenchComponentsCss=fs.readFileSync(path.join(WEB,'css','workbench','components.css'),'utf8');
  if(!workbenchComponents.includes("this.numberInput.type = 'number'")
      ||!workbenchComponents.includes("this.rangeInput.type = 'range'"))throw new Error('shared numeric and slider quantity control missing');
  if(!secondary.includes('data-live-qty-max') || !panel.includes('onPurchaseMaximum:usePurchaseMaximum')
      ||!secondary.includes("this._qtySlider.addEventListener('keydown'")
      ||!workbenchComponents.includes('Math.log(quantity - this._min + 1)')
      ||!workbenchComponents.includes('linearSliderThreshold || 200')
      ||!workbenchComponents.includes("this.rangeInput.setAttribute('aria-valuetext'")
      ||!workbenchComponents.includes("event.key === 'PageUp'")
      ||!workbenchComponents.includes("this.numberInput.setAttribute('aria-invalid'")
      ||!workbenchComponentsCss.includes('.workbench-quantity-range::-webkit-slider-runnable-track')
      ||!workbenchComponentsCss.includes('var(--quantity-accent) 0 var(--quantity-progress)')
      ||workbenchComponentsCss.includes('accent-color:')) {
    throw new Error('adaptive authority-bounded quantity slider, validation, or inherited skin contract missing');
  }
  if(!panel.includes('NpcShopRuntime.createPhysicalInventoryAdapter(')
      ||!runtime.includes('new runtime.InventoryCoordinator')
      ||!runtime.includes('readPhysicalSurface:function(isActive, callback)')
      ||!runtime.includes('runtime.readPhysicalInventorySurface(request,')
      ||!harness.includes('NPC production open consumes the complete dynamic bag+battle physical surface contract')
      ||!panelUi.includes('.OwnedInventoryPane')
      ||!panelUi.includes('_inventoryCoordinator.autoTransfer(source, target')
      ||!workbenchComponents.includes('OwnedInventoryPane.prototype.quickTransfer'))throw new Error('battlebox organization route must reuse inventory authority through owned-pane coordination');
  if(!css.includes('.npcshop-catalog-grid::-webkit-scrollbar')||!css.includes('scrollbar-width:thin'))throw new Error('scoped shop scrollbar skin missing');
  if(!css.includes('.npcshop-help-page')||!css.includes('.npcshop-help-card'))throw new Error('secondary help page styles missing');
  if(!/#panel-container\[data-panel="npcshop"\]\s+#panel-content[\s\S]*?inset:\s*0/.test(css))throw new Error('npcshop full anchor missing');
  const workbench=fs.readFileSync(WORKBENCH_SOURCE,'utf8');
  const primitives=fs.readFileSync(WORKBENCH_PRIMITIVES_SOURCE,'utf8');
  const inventoryWorkbench=[fs.readFileSync(INVENTORY_WORKBENCH_SOURCE,'utf8')].concat(INVENTORY_WORKBENCH_MODULE_SOURCES.map(name=>fs.readFileSync(path.join(WEB,'modules',name),'utf8'))).join('\n');
  const inventoryUi=fs.readFileSync(INVENTORY_UI_SOURCE,'utf8');
  const kshop=[fs.readFileSync(KSHOP_SOURCE,'utf8')].concat(KSHOP_MODULE_SOURCES.map(name=>fs.readFileSync(path.join(WEB,'modules',name),'utf8'))).join('\n');
  if(!primitives.includes('function EntityTile(')||!primitives.includes('function ItemCard(')||!workbench.includes('function ItemGrid(')||!workbench.includes('function GridDensityController('))throw new Error('Workbench item/density primitives missing');
  if(!inventoryUi.includes('function OwnedInventoryViewShell(')
      ||!panelUi.includes('new inventoryUI.OwnedInventoryViewShell(')
      ||!kshop.includes('new InventoryUI.OwnedInventoryViewShell(')
      ||!inventoryWorkbench.includes('.OwnedInventoryViewShell(')
      ||[panel,kshop,inventoryWorkbench].some(source=>source.includes('new Workbench.ItemGrid(')))throw new Error('owned inventory shell boundary missing');
  if(!panelUi.includes('workbench.ItemCard.renderCatalog'))throw new Error('NPC shop must render catalog cards via Workbench.ItemCard');
  const tooltip=fs.readFileSync(path.join(WEB,'modules','tooltip.js'),'utf8');
  if(!panel.includes('.bindAsyncHover(node,')||!panel.includes("PanelTooltip.createScope('npcshop', {profile:'dense-inspect'})")
      ||!tooltip.includes('function createScope(')||!tooltip.includes('function releaseTree(')
      ||!inventoryWorkbench.includes("PanelTooltip.createScope('inventory-storage', {profile:'dense-inspect'})")
      ||!inventoryWorkbench.includes('options.tooltip.bindAsyncHover(options.node,'))throw new Error('Panel async tooltip ownership scope is not shared');
  if(!css.includes('.item-grid-compact'))throw new Error('Compact item-grid modifier styles missing');
  if(!harness.includes("__npcshopHarnessScenario==='pg-material-navigation'")
      ||!runtime.includes('SHOP_CATALOG_INDEX_MAX = 10000')
      ||!runtime.includes('function parseInitData(value)')
      ||!runtime.includes('createReturnCraftingMaterialsMessage')
      ||!runtime.includes('validateReturnCraftingMaterialsFailure')
      ||!materialNavigation.includes('Controller.prototype._preferredCategory')
      ||!materialNavigation.includes("target.setAttribute('data-navigation-focus', 'true')")
      ||!materialNavigation.includes("this._banner.setAttribute('tabindex', '-1')")
      ||!materialNavigation.includes('this._runtime.NAVIGATION_WATCHDOG_MS')
      ||!panel.includes("requestClose('button')")
      ||!css.includes('.npcshop-navigation-focus')
      ||!css.includes('.npcshop-material-return-group')) {
    throw new Error('NPCShop A4b preferred navigation, explicit return, or close contract missing');
  }
}
function contractQuantityProbe(){
  const contract=JSON.parse(fs.readFileSync(PANEL_CONTRACT_SOURCE,'utf8'));
  const npcDomain=contract&&Array.isArray(contract.domains)&&contract.domains.find(domain=>domain&&domain.id==='npcshop');
  const quantityField=npcDomain&&Array.isArray(npcDomain.numericFields)&&npcDomain.numericFields.find(field=>field&&field.id==='purchaseQuantity');
  const policy=quantityField&&quantityField.interactionPolicy;
  const requiredPolicy={previewInputMaximumField:'purchaseLimit',directCommitMaximumField:'maxPurchasable',maximumAction:'set-direct-commit-maximum',infeasibleIntent:'allow-preview-block-commit',previewInFlight:'visible-lock'};
  const policyKeys=policy&&Object.keys(policy).sort(),requiredPolicyKeys=Object.keys(requiredPolicy).sort();
  if(!policy||JSON.stringify(policyKeys)!==JSON.stringify(requiredPolicyKeys)||requiredPolicyKeys.some(key=>policy[key]!==requiredPolicy[key]))throw new Error('NPC purchase quantity interaction policy drift');
  const values=contract&&contract.vectors&&contract.vectors.npcshop&&contract.vectors.npcshop.purchaseQuantity&&contract.vectors.npcshop.purchaseQuantity.valid;
  if(!Array.isArray(values))throw new Error('NPC purchase quantity contract vector missing');
  const probe=values.find(value=>Number(value)===4549)||values.find(value=>Number.isInteger(value)&&value>100&&value<999999);
  if(!probe)throw new Error('NPC purchase quantity contract needs a representative value above 100');
  return Number(probe);
}
function edge(){return[
  process.env.CF7_QA_BROWSER_EXE,
  path.join(process.env['ProgramFiles(x86)']||'C:\\Program Files (x86)','Microsoft','Edge','Application','msedge.exe'),
  path.join(process.env.ProgramFiles||'C:\\Program Files','Microsoft','Edge','Application','msedge.exe')
].find(p=>p&&fs.existsSync(p))}
function server(resourceLedger){return new Promise(resolve=>{const s=http.createServer((req,res)=>{const pathname=decodeURIComponent(url.parse(req.url).pathname);const file=path.normalize(path.join(WEB,pathname));const rel=path.relative(WEB,file);if(rel.startsWith('..')||path.isAbsolute(rel)){res.writeHead(403);res.end();return}const occurrence=resourceLedger.begin(req.url,file);fs.readFile(file,(err,data)=>{if(err){occurrence.failure('read_failed');res.writeHead(404);res.end();return}const ext=path.extname(file),mime=ext==='.html'?'text/html; charset=utf-8':ext==='.css'?'text/css; charset=utf-8':ext==='.js'?'text/javascript; charset=utf-8':'application/octet-stream';occurrence.success(data,mime);res.writeHead(200,{'Content-Type':mime});res.end(data)})});s.listen(0,'127.0.0.1',()=>resolve(s))})}
async function secondarySnapshot(page, selector) {
  return page.$eval(selector, node => {
    const style=getComputedStyle(node);
    return {
      display:style.display,zIndex:style.zIndex,visibility:style.visibility,
      opacity:Number(style.opacity),pointerEvents:style.pointerEvents,
      transform:style.transform,transitionDuration:style.transitionDuration,
      ariaHidden:node.getAttribute('aria-hidden'),
      animationCount:typeof node.getAnimations==='function'?node.getAnimations().length:0
    };
  });
}
function isReducedTerminal(state, active) {
  return state.display==='grid'&&state.zIndex==='55'
    &&state.transitionDuration==='0s'&&state.animationCount===0
    &&state.transform==='none'
    &&(active
      ? state.visibility==='visible'&&state.opacity===1&&state.pointerEvents==='auto'&&state.ariaHidden==='false'
      : state.visibility==='hidden'&&state.opacity===0&&state.pointerEvents==='none'&&state.ariaHidden==='true');
}
async function probeReducedSecondaryPages(page, origin, contractQuantity) {
  const scenarios=[
    {mode:'secondary-help',selector:'.npcshop-help-page',close:'[data-help-back]'}
  ];
  const results=[];
  await page.emulateMedia({reducedMotion:'reduce'});
  for(const scenario of scenarios){
    await page.goto(origin+'/modules/npcshop/dev/harness.html?visual='+scenario.mode
      +'&contractQuantity='+encodeURIComponent(contractQuantity),{waitUntil:'load'});
    await page.waitForFunction(()=>window.__visualReady===true,null,{timeout:5000});
    const active=await secondarySnapshot(page,scenario.selector);
    await page.$eval(scenario.close,node=>node.click());
    const inactive=await secondarySnapshot(page,scenario.selector);
    results.push({mode:scenario.mode,active,inactive,
      pass:isReducedTerminal(active,true)&&isReducedTerminal(inactive,false)});
  }
  await page.emulateMedia({reducedMotion:'no-preference'});
  return results;
}
// #594: exercise the mounted control, not the retired settlement template.
async function probeLiveMaximum(page,origin,contractQuantity){
  const viewport=page.viewportSize(),results=[];
  const check=(name,ok,detail)=>results.push({name,ok:!!ok,detail:ok?'':JSON.stringify(detail)});
  const product=i=>page.locator('.npcshop-catalog-card[data-catalog-index="'+i+'"]');
  const bag=i=>page.locator('.npcshop-bag-view .inventory-slot-card[data-physical-slot="'+i+'"]');
  const max=page.locator('[data-live-qty-max]'),input=page.locator('[data-live-qty-input]');
  const slider=page.locator('[data-live-qty-slider]'),commit=page.locator('[data-live-commit]');
  const plus=page.locator('[data-live-qty-plus]'),minus=page.locator('[data-live-qty-minus]');
  const modal=page.locator('[data-modal-kind="npcshop-purchase-confirm"]');
  const events=()=>page.evaluate(()=>__sent.filter(m=>m.type==='panel'&&m.domain==='npcshop'&&/^trade/.test(m.cmd)));
  const edit=async n=>{await input.fill(String(n));await input.press('Enter')};
  const ready=()=>page.waitForFunction(()=>!document.querySelector('[data-live-qty-input]').disabled);
  async function open(amount,rate=1000,longProduct=false){
    await page.evaluate(([money,rate,longProduct])=>{
      Panels.close();balance=money;buyRatePermille=rate;
      window.__sent.length=window.__toasts.length=0;
      window.__lastTrade=null;
      Object.assign(catalog[1],{itemName:'普通hp药剂',displayName:'普通hp药剂',basePrice:100,maxQuantity:999999});
      Object.assign(catalog[6],{itemName:'普通mp药剂',displayName:longProduct?'射手专用大容量通用补给弹药箱（测试长名称）':'普通mp药剂',
        basePrice:longProduct?12345:50,maxQuantity:999999});
      Panels.open('npcshop',{shopId:'前治安官'});
    },[amount,rate,longProduct]);
    await page.waitForFunction(()=>NpcShop.debugState().inventory.ready&&document.querySelector('.npcshop-catalog-card'));
  }
  async function inspectFooter(){
    return page.evaluate(()=>{
      const bar=document.querySelector('.npcshop-live-trade-bar');
      const parts=[...bar.children].filter(el=>el.offsetWidth);
      const fit=parts.every((el,i)=>el.scrollWidth<=el.clientWidth+1&&
        (!i||parts[i-1].getBoundingClientRect().right<=el.getBoundingClientRect().left+1));
      const hit=bar.querySelector('[data-live-qty-max]'),r=hit.getBoundingClientRect();
      return {fits:fit&&bar.scrollWidth<=bar.clientWidth+1&&hit.scrollWidth<=hit.clientWidth+1
          &&bar.querySelector('[data-live-focus-name]').clientWidth>=48
          &&document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===hit,
        parts:parts.map(el=>[el.clientWidth,el.scrollWidth]),text:bar.innerText};
    });
  }
  await page.setViewportSize({width:1024,height:576});
  try{
    await page.goto(origin+'/modules/npcshop/dev/harness.html?visual=keeper');
    await page.waitForFunction(()=>window.__visualReady);
    await open(193,970);
    await product(1).click();await product(6).click();await edit(2);
    let layout=await inspectFooter();
    check('compact budget is marginal and floor-rounded; over-budget draft permits maximum without automatic requests',
      layout.fits&&await max.isEnabled()&&await max.innerText()==='可用 ≈1'&&await commit.isDisabled()
      &&(await events()).length===0&&await slider.getAttribute('aria-valuemax')==='999999',layout);
    await page.evaluate(()=>{window.__holdNextQuote=true});
    await max.click();
    check('quantity-only preview visibly locks editing, clear, protection and checkout',
      await max.isDisabled()&&await input.isDisabled()&&await slider.isDisabled()&&await plus.isDisabled()
      &&await page.locator('[data-live-clear]').isDisabled()&&await commit.isDisabled()
      &&await page.locator('[data-purchase-protection]').isDisabled());
    await page.evaluate(()=>window.__releaseQuote());
    await ready();
    let sent=await events();
    check('non-committable quotation restores only MP quantity, unlocks checkout and never buys',
      sent.length===1&&sent[0].cmd==='tradePreview'&&sent[0].payload.purchases[1].quantity===2
      &&await input.inputValue()==='1'&&await max.innerText()==='可用 1'&&await commit.isEnabled()
      &&await product(1).locator('.npcshop-intent-qty').innerText()==='×1'&&await modal.count()===0
      &&await page.evaluate(()=>!__lastTrade.canCommit&&balance===193),sent);
    await product(1).click();await plus.click();await product(6).click();
    await max.press('Enter');await ready();
    check('zero feasible quantity reports the constraint without removing or zeroing the selected item',
      await max.innerText()==='可用 0'&&await max.isDisabled()&&await input.inputValue()==='1'
      &&await page.evaluate(()=>__toasts.some(t=>t.includes('可用 0')&&t.includes('金币不足'))&&NpcShop.debugState().purchaseCount===2));
    await open(194,970);
    await page.locator('.item-grid-mode-toggle [data-layout-mode="full"]').click();
    await product(1).click();await product(6).click();
    await page.evaluate(()=>{const original=window.tradePreview;window.tradePreview=function(payload){
      window.tradePreview=original;const q=original(payload);q.purchaseLines.reverse();return q;
    }});
    await max.press('Space');await ready();
    layout=await inspectFooter();
    check('full layout uses catalog identity despite reversed rows and the one-coin boundary',
      layout.fits&&await input.inputValue()==='2'&&await max.innerText()==='可用 2'
      &&(await events()).length===1&&await slider.getAttribute('aria-valuenow')==='2'
      &&await slider.evaluate(el=>el===document.activeElement),layout);
    await commit.click();
    check('filling a maximum gives no checkout authority and keeps purchase protection',
      await modal.isVisible()&&(await events()).length===1&&await modal.innerText().then(t=>t.includes('普通mp药剂」×2')));
    await modal.locator('[data-action="confirm"]').click();
    await page.waitForFunction(()=>!NpcShop.debugState().busy&&!NpcShop.debugState().purchaseCount);
    sent=await events();
    check('explicit checkout re-previews the filled cart and commits only the replacement token',
      sent.map(m=>m.cmd).join(',')==='tradePreview,tradePreview,tradeCommit'
      &&sent[1].payload.purchases[1].quantity===2&&await page.evaluate(()=>balance===0
        &&__sent.find(m=>m.cmd==='tradeCommit').payload.expectedTradeToken===__lastTrade.tradeToken
        &&__tradeSeq>=2),sent);
    await open(50*contractQuantity);
    await product(6).click();await slider.press('End');await slider.press('ArrowLeft');
    check('log slider End and ArrowLeft adjust by a real unit above budget',
      await input.inputValue()==='999998'&&await commit.isDisabled()&&await max.isEnabled());
    await max.click();await ready();
    const filled=await input.inputValue();
    await slider.press('ArrowLeft');await slider.press('Shift+ArrowRight');
    const over=await input.inputValue();
    await max.click();await ready();
    check('large contract quantity recovers twice after -1 and +5 without a write',
      +filled===contractQuantity&&+over===contractQuantity+4&&+await input.inputValue()===contractQuantity
      &&await slider.evaluate(el=>el.classList.contains('has-preset'))&&(await events()).length===2
      &&(await events()).every(m=>m.cmd==='tradePreview'));
    await slider.press('Home');await slider.press('PageUp');await plus.click({modifiers:['Shift']});
    check('keyboard magnitude and shift step preserve local-only editing',
      await input.inputValue()==='7'&&(await events()).length===2);
    await open(50000000000,1000,true);
    await bag(0).click();await page.locator('[data-live-sale-scope]').click();
    await bag(3).click();await product(6).click();await edit(999999);
    layout=await inspectFooter();
    check('six-digit maximum with a long product and mixed sale stays inside the minimum footer',
      layout.fits&&await input.inputValue()==='999999',layout);
    await open(10000);
    await product(0).click();await edit(3);await max.click();await ready();
    check('capacity beats local affordability, including a blocked cart',
      await input.inputValue()==='2'&&await max.innerText()==='可用 2'&&(await max.getAttribute('title')).includes('背包空间不足')
      &&await page.evaluate(()=>__lastTrade.purchaseLines[0].maxAffordable===10&&!__lastTrade.canCommit));
    await page.locator('.npcshop-organize-btn').click();
    await page.locator('[data-space-back]').click();
    await page.waitForFunction(()=>!NpcShop.debugState().organizingSpace);
    check('organizer round trip drops cached capacity without losing the purchase draft',
      await input.inputValue()==='2'&&await max.isEnabled()&&await max.innerText()==='可用 ≈10'&&(await events()).length===1);
    await open(100);
    await page.locator('[data-purchase-protection]').click();
    await bag(3).click();await minus.click();await max.click();
    check('all restores the original stack locally without a sale or quote',
      await input.inputValue()==='5'&&await max.innerText()==='全部 5'&&(await events()).length===0);
    await product(6).click();
    check('unknown sale price suppresses the estimate but keeps maximum usable',await max.innerText()==='可用');
    await commit.click();
    await page.waitForFunction(()=>document.querySelector('[data-live-commit]').textContent==='确认交易');
    const original=await page.evaluate(()=>__lastTrade.tradeToken);
    await max.click();await ready();
    check('unchanged cart reuses the authoritative bound, then discards the old confirmation after filling',
      await input.inputValue()==='7'&&(await events()).length===1&&await commit.innerText()==='完成交易');
    await commit.click();
    await page.waitForFunction(()=>document.querySelector('[data-live-commit]').textContent==='确认交易');
    const replacement=await page.evaluate(()=>__lastTrade.tradeToken);
    await commit.click();
    await page.waitForFunction(()=>!NpcShop.debugState().busy&&!NpcShop.debugState().purchaseCount);
    sent=await events();
    check('protected sale re-confirms after a maximum, consuming only the newly priced token',
      original!==replacement&&sent.map(m=>m.cmd).join(',')==='tradePreview,tradePreview,tradeCommit'
      &&sent[2].payload.expectedTradeToken===replacement,sent);
    await open(100);
    await page.locator('.item-grid-mode-toggle [data-layout-mode="compact"]').click();
    await bag(0).click();await page.locator('[data-live-sale-scope]').click();await product(6).click();
    const unknown=await max.innerText();
    await max.click();await ready();layout=await inspectFooter();
    sent=await events();
    check('bulk sale contributes actual proceeds without changing its scope, even with purchase protection off',
      unknown==='可用'&&await input.inputValue()==='12'&&sent.length===1&&sent[0].payload.sales[0].scope==='same_name'
      &&await page.locator('[data-purchase-protection]').getAttribute('aria-pressed')==='false'&&layout.fits,layout);
    await bag(0).click();await page.locator('[data-live-sale-scope]').click();await product(6).click();
    check('changing sale scope invalidates the earlier bound',await max.isEnabled()&&await max.innerText()==='可用');
    await max.click();await ready();
    check('replacing bulk with the original slot shrinks the maximum without a commit',
      await input.inputValue()==='7'&&(await events()).length===2&&(await events()).every(m=>m.cmd==='tradePreview'));
    await open(500);
    await product(6).click();await edit(4);
    await page.evaluate(()=>{window.__dropNextTradePreview=true});
    await max.click();await ready();
    check('read timeout leaves the same editable draft with no reconciliation or replay',
      await input.inputValue()==='4'&&await max.isEnabled()&&(await events()).length===1
      &&await page.evaluate(()=>!NpcShop.debugState().needsReconcile&&__toasts.some(s=>s.includes('超时'))
        &&__sent.some(m=>m.type==='debug'&&m.event==='client_timeout'&&m.cmd==='tradePreview')),await events());
    await page.evaluate(()=>{const original=window.tradePreview;window.tradePreview=function(payload){
      window.tradePreview=original;const q=original(payload);q.purchaseLines[0].maxPurchasable=999999;return q;
    }});
    await max.click();await ready();
    check('malformed bound cannot overwrite a quantity or poison the next read',
      await input.inputValue()==='4'&&await max.isEnabled()&&await page.evaluate(()=>__toasts.some(s=>s.includes('响应无效'))));
    await max.click();await ready();
    check('manual retry recovers and never posts a trade',
      await input.inputValue()==='10'&&(await events()).map(m=>m.cmd).join(',')==='tradePreview,tradePreview,tradePreview');
    await plus.click();
    await page.evaluate(()=>{window.__holdNextQuote=true});
    await max.click();
    await page.evaluate(()=>{Panels.close();Panels.open('npcshop',{shopId:'前治安官'})});
    await page.waitForFunction(()=>NpcShop.debugState().inventory.ready&&document.querySelector('.npcshop-catalog-card'));
    await product(6).click();await edit(3);
    await page.evaluate(()=>window.__releaseQuote());
    check('late bound after close and reopen cannot fill the same product in a new session',
      await input.inputValue()==='3'&&await max.isEnabled()&&(await events()).every(m=>m.cmd==='tradePreview'));
  }finally{await page.setViewportSize(viewport);}
  return results;
}
// Exercise the actual compact footer before any density preference has been set.
async function probeSaleScope(page,origin,quantity){
  const viewport=page.viewportSize(), results=[];
  const check=(name,ok,detail)=>results.push({name,ok:!!ok,detail:ok?'':JSON.stringify(detail)});
  const card=i=>page.locator('.npcshop-bag-view .inventory-slot-card[data-physical-slot="'+i+'"]');
  const scope=page.locator('[data-live-sale-scope]'), commit=page.locator('[data-live-commit]');
  const summary=()=>page.locator('[data-live-trade-summary]').innerText();
  async function geometry(){
    return page.evaluate(()=>{
      const bar=document.querySelector('.npcshop-live-trade-bar');
      const sections=Array.from(bar.children).filter(el=>el.offsetWidth).map(el=>el.getBoundingClientRect());
      const safe=sections.every((r,i)=>!i||sections[i-1].right<=r.left+1);
      return {fits:safe&&bar.scrollWidth<=bar.clientWidth+1&&Array.from(bar.children)
          .every(el=>el.scrollWidth<=el.clientWidth+1),width:bar.clientWidth,
        scroll:bar.scrollWidth,content:Array.from(bar.children).map(el=>[el.clientWidth,el.scrollWidth])};
    });
  }
  await page.setViewportSize({width:1024,height:576});
  try{
    await page.goto(origin+'/modules/npcshop/dev/harness.html?visual=keeper&contractQuantity='+quantity);
    await page.waitForFunction(()=>window.__visualReady);
    await card(1).click();
    const compact=await page.locator('.item-grid-mode-toggle [data-layout-mode="compact"]').getAttribute('aria-pressed');
    check('compact footer is clickable on the first equipment selection',compact==='true'&&await scope.isVisible()
      &&await scope.innerText()==='同名全售');
    await commit.click();
    await page.waitForFunction(()=>document.querySelector('[data-live-commit]').textContent==='确认出售');
    await scope.click();
    const group=await summary();
    check('scope invalidates an exact quote and distinguishes group count from item count',
      await commit.innerText()==='完成交易'&&group.includes('同名全售 1 组')&&!group.includes('件'),group);
    await card(3).click();
    const mixed=await summary(), layout=await geometry();
    check('compact mixed sale displays the exact quantity and pending group count separately',
      mixed.includes('售 5 件')&&mixed.includes('同名全售 1 组')&&await scope.isHidden(),mixed);
    check('minimum canvas fits group count, stack editor, and protection switches',layout.fits,layout);
    await card(1).click();
    await page.evaluate(()=>{window.__nextTradePreviewDelay=120;});
    await commit.click();
    check('sale scope is locked while the quote is in flight',await scope.isDisabled());
    await page.waitForFunction(()=>document.querySelector('[data-live-commit]').textContent==='确认出售');
    const quoted=await summary();
    check('authoritative mixed quote counts expanded items',quoted.includes('售 7 件')&&!quoted.includes('待核定'),quoted);
    await scope.press('Enter');
    check('keyboard return to one slot discards the mixed quote',
      await scope.innerText()==='同名全售'&&await commit.innerText()==='完成交易'&&(await summary()).includes('售 6 件'));
    await commit.click();
    await page.waitForFunction(()=>document.querySelector('[data-live-commit]').textContent==='确认出售');
    const requests=await page.evaluate(()=>__sent.filter(m=>/^trade/.test(m.cmd)).map(m=>m.payload.sales));
    const seed=requests.map(list=>list&&list.find(x=>x.source.slot===1));
    check('native second-slot toggle sends slot, same_name, slot with one lease and zero commits',
      requests.length===3&&seed.every(Boolean)&&seed[0].scope==='slot'&&seed[1].scope==='same_name'
      &&seed[1].policy==='plain_only'&&seed[2].scope==='slot'&&seed[2].quantity===1
      &&seed.every(s=>s.source.expectedLease===seed[0].source.expectedLease),requests);
    await page.locator('[data-live-clear]').click();
    await page.locator('.item-grid-mode-toggle [data-layout-mode="full"]').click();
    await card(1).hover();
    await card(1).locator('.npcshop-same-name-btn').click();
    await page.locator('.item-grid-mode-toggle [data-layout-mode="compact"]').click();
    await scope.press('Space');
    check('full hover shortcut can return to the original slot from compact mode',
      await card(1).getAttribute('aria-selected')==='true'&&await scope.innerText()==='同名全售');
  }finally{await page.setViewportSize(viewport);}
  return results;
}
// Exercise the browser's own click counts, targeting and event ordering.
async function probeTradeGestures(page,origin,quantity){
  await page.goto(origin+'/modules/npcshop/dev/harness.html?visual=keeper&contractQuantity='+quantity);
  await page.waitForFunction(()=>window.__visualReady);
  await page.locator('.item-grid-mode-toggle [data-layout-mode="full"]').click();
  const bag=i=>page.locator('.npcshop-bag-view [data-physical-slot="'+i+'"].inventory-slot-card');
  const buy=page.locator('.npcshop-catalog-card[data-catalog-index="1"]');
  const commit=page.locator('[data-live-commit]');
  const results=[];
  const check=(name,ok,detail)=>results.push({name,ok:!!ok,detail:ok?'':JSON.stringify(detail)});
  async function snapshot(){
    return page.evaluate(()=>{
      const s=NpcShop.debugState();
      return {buy:s.purchaseCount,sale:s.saleCount,focus:s.focusedIntent,
        label:document.querySelector('[data-live-commit]').textContent,
        qty:document.querySelector('[data-live-qty-input]').value,
        events:__sent.filter(m=>/^trade/.test(m.cmd)).map(m=>m.cmd),
        last:__sent.filter(m=>m.cmd==='tradePreview').map(m=>m.payload.sales).pop()};
    });
  }
  await buy.dblclick();
  let state=await snapshot();
  check('native protected purchase double-click leaves the draft empty',!state.buy&&!state.focus&&!state.events.length,state);
  if(state.buy)await page.locator('[data-live-clear]').click();
  await bag(0).hover();
  await bag(0).locator('.npcshop-same-name-btn').click();
  await bag(3).dblclick();
  state=await snapshot();
  check('native protected double-click cannot append the drug stack to same-name sale',
    state.sale===1&&state.focus.key==='bag:0'&&!state.events.length,state);
  await commit.click();
  await page.waitForFunction(()=>__sent.some(m=>m.cmd==='tradeCommit')||
    document.querySelector('[data-live-commit]').textContent==='确认出售');
  state=await snapshot();
  check('only the bulk seed reaches preview after the blocked gesture',
    state.last.length===1&&state.last[0].scope==='same_name'&&state.last[0].source.slot===0,state);
  await page.waitForFunction(()=>!NpcShop.debugState().busy&&NpcShop.debugState().inventory.ready);
  if(state.label==='确认出售')await page.locator('[data-live-clear]').click();
  await bag(0).hover();
  await bag(0).locator('.npcshop-same-name-btn').click();
  await bag(3).click();
  await page.locator('[data-live-qty-minus]').click();
  const before=await snapshot();
  await commit.click();
  await page.waitForFunction(n=>__sent.filter(m=>/^trade/.test(m.cmd)).length>n+1||
    document.querySelector('[data-live-commit]').textContent==='确认出售',before.events.length);
  state=await snapshot();
  check('intentional mixed sale must confirm the unknown-price exact line',
    state.label==='确认出售'&&state.events.length===before.events.length+1&&state.last.length===2
    &&state.last.some(x=>x.scope==='slot'&&x.quantity===4),state);
  if(state.label==='确认出售'){
    // The OS double-click preference is not a fixed JS timer.
    await bag(0).dblclick({delay:360});
    await bag(3).dblclick();
    await buy.dblclick();
    await buy.click({button:'right'});
    await bag(3).click({button:'right'});
    const after=await snapshot();
    check('native protected gestures preserve focus, quantity and confirmation',JSON.stringify(after)===JSON.stringify(state),after);
  }
  return results;
}

async function run(){
  audit();
  const contractQuantity=contractQuantityProbe();
  if(!fs.existsSync(PLAYWRIGHT))throw new Error('Missing Playwright; run npm --prefix launcher/perf ci --ignore-scripts');
  const executablePath=edge();
  if(!executablePath)throw new Error('Microsoft Edge not found');
  const resourceLedger=BrowserChildResourceClosure.createServedResourceLedger({root:WEB});
  const {chromium}=require(PLAYWRIGHT),s=await server(resourceLedger);
  const browser=await chromium.launch({executablePath,headless:true});
  var output;
  try{
    const page=await browser.newPage({viewport:{width:1366,height:768}}),errors=[],failed=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('requestfailed',r=>{const target=r.url();if(!/^https?:\/\/cfn-fonts\.local\//i.test(target))failed.push(target)});
    const origin='http://127.0.0.1:'+s.address().port;
    const initialQuery=MATERIAL_NAVIGATION_ONLY?'?scenario=pg-material-navigation&contractQuantity=':'?contractQuantity=';
    await page.goto(origin+'/modules/npcshop/dev/harness.html'+initialQuery
      +encodeURIComponent(contractQuantity),{waitUntil:'load'});
    try{await page.waitForFunction(()=>window.__qaDone===true,null,{timeout:20000})}
    catch(waitError){
      const timeoutState=await page.evaluate(()=>({error:window.__qaError||null,
        result:window.__qaResult||null,debug:window.NpcShop&&NpcShop.debugState?NpcShop.debugState():null,
        sent:(window.__sent||[]).slice(-12),toasts:(window.__toasts||[]).slice(-8),
        held:window.__heldInventoryMessage||null}));
      throw new Error((waitError.stack||String(waitError))+'\ntimeout='+JSON.stringify(timeoutState));
    }
    const result=await page.evaluate(()=>({result:window.__qaResult,error:window.__qaError,
      debug:window.NpcShop&&NpcShop.debugState?NpcShop.debugState():null,
      sent:(window.__sent||[]).slice(-12),toasts:(window.__toasts||[]).slice(-8)}));
    if(result.error)throw new Error(result.error+'\npartial='+JSON.stringify({result:result.result,
      debug:result.debug,sent:result.sent,toasts:result.toasts}));
    if(!MATERIAL_NAVIGATION_ONLY&&result.result){
      const gestures=(await probeSaleScope(page,origin,contractQuantity)).concat(
        await probeTradeGestures(page,origin,contractQuantity),
        await probeLiveMaximum(page,origin,contractQuantity));
      result.result.checks.push(...gestures);
      result.result.total+=gestures.length;
      result.result.passed+=gestures.filter(c=>c.ok).length;
    }
    if(!result.result||result.result.passed!==result.result.total){
      const bad=result.result?result.result.checks.filter(c=>!c.ok):[];
      throw new Error('harness failed: '+JSON.stringify(bad));
    }
    if(MATERIAL_NAVIGATION_ONLY){
      if(result.result.total!==MATERIAL_NAVIGATION_CHECKS)throw new Error('PG-MATERIAL-NAVIGATION expected '
        +MATERIAL_NAVIGATION_CHECKS+' checks, got '+result.result.total);
      if(errors.length)throw new Error('page errors: '+errors.join(' | '));
      if(failed.length)throw new Error('failed requests: '+failed.join(' | '));
      output={passed:result.result.passed,total:result.result.total,contractQuantity:contractQuantity,
        checks:result.result.checks,executablePath:executablePath,
        summary:'PG-MATERIAL-NAVIGATION '+result.result.passed+'/'+result.result.total+' passed'};
    }else{
    await page.goto(origin+'/modules/npcshop/dev/harness.html?scenario=pg-material-navigation&contractQuantity='
      +encodeURIComponent(contractQuantity),{waitUntil:'load'});
    await page.waitForFunction(()=>window.__qaDone===true,null,{timeout:20000});
    const materialNavigation=await page.evaluate(()=>({result:window.__qaResult,error:window.__qaError,
      debug:window.NpcShop&&NpcShop.debugState?NpcShop.debugState():null,
      sent:(window.__sent||[]).slice(-12),toasts:(window.__toasts||[]).slice(-8)}));
    if(materialNavigation.error)throw new Error(materialNavigation.error+'\npartial='
      +JSON.stringify(materialNavigation));
    if(!materialNavigation.result||materialNavigation.result.passed!==materialNavigation.result.total){
      const bad=materialNavigation.result?materialNavigation.result.checks.filter(c=>!c.ok):[];
      throw new Error('material navigation harness failed: '+JSON.stringify(bad));
    }
    if(materialNavigation.result.total!==MATERIAL_NAVIGATION_CHECKS)throw new Error('PG-MATERIAL-NAVIGATION expected '
      +MATERIAL_NAVIGATION_CHECKS+' checks, got '+materialNavigation.result.total);
    const reducedMotion=await probeReducedSecondaryPages(page,origin,contractQuantity);
    if(reducedMotion.some(result=>!result.pass)){
      throw new Error('reduced-motion secondary-page probe failed: '+JSON.stringify(reducedMotion));
    }
    if(errors.length)throw new Error('page errors: '+errors.join(' | '));
    if(failed.length)throw new Error('failed requests: '+failed.join(' | '));
    output={passed:result.result.passed,total:result.result.total,
      materialNavigationPassed:materialNavigation.result.passed,
      materialNavigationTotal:materialNavigation.result.total,
      reducedPassed:reducedMotion.length,reducedTotal:reducedMotion.length,
      contractQuantity:contractQuantity,checks:result.result.checks,
      reducedMotion:reducedMotion,executablePath:executablePath,
      summary:'NPC shop harness '+result.result.passed+'/'+result.result.total
        +' passed; PG-MATERIAL-NAVIGATION '+materialNavigation.result.passed+'/'+materialNavigation.result.total
        +' passed; reduced SecondaryPage '+reducedMotion.length+'/'+reducedMotion.length
        +' passed (contract quantity '+contractQuantity+')'};
    }
  }finally{
    await browser.close();
    await new Promise(r=>s.close(r));
  }
  output.servedResourceLedger=resourceLedger.snapshot();
  return output;
}
module.exports={run};
if(require.main===module)run().then(result=>console.log(result.summary))
  .catch(error=>{console.error(error.stack||error);process.exit(1)});
