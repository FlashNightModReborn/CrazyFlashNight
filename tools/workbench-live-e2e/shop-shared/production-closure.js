// Material Shop still binds the resource list and passive capture to actual files.
// Build identity and the obsolete NPC settlement UI are outside this inventory.
"use strict";

const fs = require("fs");
const path = require("path");
const { canonicalJson, fail, isPlainObject, sha256Bytes } = require("./common");

const LOADED_SCHEMA = "workbench-live-e2e.npc.loaded-production.v6";
const FONT_MANIFEST = "launcher/web/assets/fonts/font-pack-manifest.json";
const FONT_CATALOG_XML = "fonts/fonts.xml";
const FONT_RUNTIME_PROJECTION = "launcher/web/generated/font-catalog.json";
const PERMANENT_FONT_FILES = Object.freeze([
  "fonts/permanent/runtime/jetbrains-mono.woff2",
  "fonts/permanent/runtime/source-han-serif-cn-regular.otf",
]);
const resourceFileCache = new Map();
const HOST_FILES = Object.freeze([
  "launcher/src/Tasks/NpcShopTask.cs",
  "launcher/src/Tasks/PermilleMath.cs",
  "launcher/src/Tasks/InventoryTask.cs",
  "launcher/src/Tasks/PanelBridge.cs",
  "launcher/src/Tasks/PanelPendingCallTracker.cs",
  "launcher/src/Guardian/AuthorityLogFormatter.cs",
  "launcher/src/Guardian/PanelHostController.cs",
  "launcher/src/Guardian/PanelRequestOwnerLifecycle.cs",
  "launcher/src/Guardian/WebOverlayForm.cs",
  "launcher/src/Guardian/LauncherCommandRouter.cs",
  "launcher/src/Guardian/LogManager.cs",
  "launcher/src/Bus/TaskRegistry.cs",
  "launcher/src/Bus/XmlSocketServer.cs",
  "launcher/src/Program.cs",
]);

const BUILD_FILES = Object.freeze([
  "launcher/CRAZYFLASHER7MercenaryEmpire.csproj",
  "config/build/runtime-inputs.v2.json",
  "tools/runtime-build-v2-common.ps1",
]);

const AS2_FILES = Object.freeze([
  "scripts/逻辑系统分区/商店系统_兼容.as",
  "scripts/类定义/org/flashNight/gesh/number/NumberUtil.as",
  "scripts/逻辑系统分区/物品系统_WebView.as",
  "scripts/类定义/org/flashNight/arki/item/InventoryPanelService.as",
  "scripts/asLoaderManifest/frame10.as",
  "scripts/asLoaderManifest/_collapsed_frame.as",
]);

function listedChildren(root, listRelative, tagNames, baseRelative, role) {
  const listPath = path.resolve(root, listRelative.replace(/\//g, path.sep));
  let source;
  try { source = fs.readFileSync(listPath, "utf8"); }
  catch (_error) {
    fail("production_data_list_missing", "production_closure",
      "canonical data list is missing", { listRelative });
  }
  const tags = tagNames.join("|");
  const expression = new RegExp("<(?:" + tags + ")>([^<]+)</(?:" + tags + ")>", "g");
  const children = [];
  let match;
  while ((match = expression.exec(source)) !== null) {
    const name = match[1].trim().replace(/\\/g, "/");
    if (!name || name.startsWith("/") || name.includes("..") || /[:*?\"<>|]/.test(name)) {
      fail("production_data_list_invalid", "production_closure",
        "canonical data list contains an unsafe child", { listRelative, name });
    }
    children.push({ role, relativePath: baseRelative + "/" + name });
  }
  if (!children.length
      || new Set(children.map((entry) => entry.relativePath.toLowerCase())).size !== children.length) {
    fail("production_data_list_invalid", "production_closure",
      "canonical data list is empty or duplicated", { listRelative });
  }
  return [{ role: role + "_list", relativePath: listRelative }].concat(children);
}

function readExactText(root, relativePath) {
  const file = exactFile(root, { role: "declaration", relativePath });
  return { file, text: fs.readFileSync(path.resolve(root, relativePath), "utf8") };
}

function declaredWebDependencies(root) {
  const overlay = readExactText(root, "launcher/web/overlay.html").text;
  const bootSources = Array.from(overlay.matchAll(
    /<script\b[^>]*\bsrc\s*=\s*['"]([^'"]+)['"][^>]*>/gi)).map((match) => match[1]);
  if (!bootSources.length || new Set(bootSources).size !== bootSources.length
      || bootSources.some((source) => !/^(?:modules|lib|generated)\/[A-Za-z0-9._/-]+\.js$/.test(source)
        || source.includes("..") || source.startsWith("/"))) {
    fail("production_overlay_boot_invalid", "production_closure",
      "Overlay startup script inventory is empty, duplicated, or outside the local JS contract", {
        bootSources,
      });
  }
  const bootWeb = bootSources.map((source) => "launcher/web/" + source);
  const registryRelative = "launcher/web/modules/panels-lazy-registry.js";
  if (bootWeb.filter((entry) => entry === registryRelative).length !== 1) {
    fail("production_overlay_boot_invalid", "production_closure",
      "Overlay startup closure must load the lazy registry exactly once");
  }

  const registry = readExactText(root, registryRelative).text;
  const registrations = Array.from(registry.matchAll(
    /Panels\.registerLazy\(\s*['"]npcshop['"]\s*,\s*\[([\s\S]*?)\]\s*,\s*noop\s*\)/g));
  if (registrations.length !== 1) {
    fail("production_npc_registry_invalid", "production_closure",
      "lazy registry must contain one exact NPC Shop declaration");
  }
  const declared = Array.from(registrations[0][1].matchAll(/['"]([^'"]+)['"]/g))
    .map((match) => match[1]);
  if (!declared.length || new Set(declared).size !== declared.length
      || declared.some((source) => !/^modules\/[A-Za-z0-9._/-]+\.js$/.test(source)
        || source.includes(".."))) {
    fail("production_npc_registry_invalid", "production_closure",
      "NPC Shop lazy dependency list is empty, duplicated, or unsafe", { declared });
  }
  const npcLazyWeb = declared.map((source) => "launcher/web/" + source);

  const styleSources = Array.from(overlay.matchAll(
    /<link\b(?=[^>]*\brel\s*=\s*['"]stylesheet['"])[^>]*\bhref\s*=\s*['"]([^'"]+)['"][^>]*>/gi))
    .map((match) => match[1]);
  if (!styleSources.length || new Set(styleSources).size !== styleSources.length
      || styleSources.some((source) => !/^[A-Za-z0-9._/-]+\.css$/.test(source)
        || source.includes("..") || source.startsWith("/"))) {
    fail("production_overlay_stylesheet_invalid", "production_closure",
      "Overlay stylesheet inventory is empty, duplicated, or outside the local CSS contract", {
        styleSources,
      });
  }
  const styleWeb = [];
  const styleRoles = Object.create(null);
  function visitStyle(relative, role, ancestry) {
    const normalized = path.posix.normalize(relative.replace(/\\/g, "/"));
    if (!/^launcher\/web\/[A-Za-z0-9._/-]+\.css$/.test(normalized)
        || normalized.includes("..") || ancestry.includes(normalized)) {
      fail("production_stylesheet_import_invalid", "production_closure",
        "Overlay stylesheet import graph is unsafe or cyclic", { relative, ancestry });
    }
    if (styleRoles[normalized]) {
      if (styleRoles[normalized] !== role && role === "overlay_boot_stylesheet") {
        styleRoles[normalized] = role;
      }
      return;
    }
    styleRoles[normalized] = role;
    styleWeb.push(normalized);
    const css = readExactText(root, normalized).text;
    const imports = Array.from(css.matchAll(
      /@import\s+(?:url\(\s*)?['"]?([^'"\s);]+\.css)['"]?\s*\)?[^;]*;/gi))
      .map((match) => match[1]);
    imports.forEach((source) => {
      if (/^(?:[a-z]+:|\/|\\)/i.test(source)) {
        fail("production_stylesheet_import_invalid", "production_closure",
          "Overlay stylesheet import must stay local", { source, normalized });
      }
      visitStyle(path.posix.join(path.posix.dirname(normalized), source),
        "overlay_import_stylesheet", ancestry.concat(normalized));
    });
  }
  styleSources.forEach((source) => visitStyle("launcher/web/" + source,
    "overlay_boot_stylesheet", []));
  return { bootWeb, npcLazyWeb, styleWeb,
    styleRoles: styleWeb.map((relativePath) => ({ relativePath, role: styleRoles[relativePath] })) };
}

function productionFiles(root) {
  const declarations = declaredWebDependencies(root);
  const bootSet = new Set(declarations.bootWeb);
  const web = declarations.bootWeb.map((relativePath) => ({
    role: relativePath === "launcher/web/modules/panels-lazy-registry.js"
      ? "lazy_registry" : "overlay_boot_web",
    relativePath,
  })).concat(declarations.npcLazyWeb.filter((entry) => !bootSet.has(entry))
    .map((relativePath) => ({ role: "npc_lazy_web", relativePath })));
  const styles = declarations.styleRoles.map((entry) => ({
    role: entry.role, relativePath: entry.relativePath,
  }));
  const all = [
    { role: "page", relativePath: "launcher/web/overlay.html" },
    ...web,
    ...styles,
    { role: "font_pack_manifest", relativePath: FONT_MANIFEST },
    { role: "font_catalog_xml", relativePath: FONT_CATALOG_XML },
    { role: "font_runtime_projection", relativePath: FONT_RUNTIME_PROJECTION },
    ...PERMANENT_FONT_FILES.map((relativePath) => ({ role: "permanent_font_asset", relativePath })),
    ...HOST_FILES.map((relativePath) => ({ role: "host_source", relativePath })),
    ...BUILD_FILES.map((relativePath) => ({ role: "build_source", relativePath })),
    ...AS2_FILES.map((relativePath) => ({ role: "as2_source", relativePath })),
    { role: "as2_swf", relativePath: "scripts/asLoader.swf" },
    { role: "as2_swf", relativePath: "scripts/asLoaderShared.swf" },
    { role: "as2_swf", relativePath: "scripts/asLoaderLogic.swf" },
    ...listedChildren(root, "data/shops/list.xml", ["shops"], "data/shops", "shop_data"),
    ...listedChildren(root, "data/items/list.xml", ["items", "itemSets"], "data/items", "item_data"),
  ];
  if (new Set(all.map((entry) => entry.relativePath.toLowerCase())).size !== all.length) {
    fail("production_closure_inventory_invalid", "production_closure",
      "NPC production closure contains duplicate paths");
  }
  return all;
}

function exactFile(root, descriptor) {
  const canonicalRoot = path.resolve(root);
  const filePath = path.resolve(canonicalRoot, descriptor.relativePath.replace(/\//g, path.sep));
  const relative = path.relative(canonicalRoot, filePath);
  let stat;
  let real;
  try { stat = fs.lstatSync(filePath); real = fs.realpathSync.native(filePath); }
  catch (_error) {
    fail("production_closure_file_missing", "production_closure",
      "required NPC production file is missing", descriptor);
  }
  if (!relative || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)
      || !stat.isFile() || stat.isSymbolicLink()
      || path.resolve(real).toLowerCase() !== filePath.toLowerCase()) {
    fail("production_closure_file_invalid", "production_closure",
      "required NPC production path is not one exact regular file", descriptor);
  }
  const bytes = fs.readFileSync(filePath);
  return { role: descriptor.role,
    locator: "root:" + descriptor.relativePath.replace(/\\/g, "/"),
    sha256: sha256Bytes(bytes), bytes: bytes.length };
}

function webFiles(closure) {
  return closure.files.filter((entry) => ["page", "overlay_boot_web", "lazy_registry",
    "npc_lazy_web", "overlay_boot_stylesheet", "overlay_import_stylesheet"]
    .includes(entry.role));
}

function resourceMimeTypes(url, resourceType) {
  if (resourceType === "Document") return ["text/html"];
  if (resourceType === "Stylesheet") return ["text/css"];
  if (resourceType === "Script") return ["text/javascript", "application/javascript"];
  const extension = path.posix.extname(new URL(url).pathname).toLowerCase();
  const image = { ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg", ".svg": "image/svg+xml" }[extension];
  if (resourceType === "Image" && image) return [image];
  const font = { ".ttf": "font/ttf", ".otf": "font/otf", ".woff": "font/woff",
    ".woff2": "font/woff2" }[extension];
  if (resourceType === "Font" && font) return [font, "application/octet-stream",
    extension === ".ttf" ? "application/x-font-ttf" : font];
  return [];
}

function cachedResourceFile(root, descriptor) {
  const key = path.resolve(root).toLowerCase() + "\n" + descriptor.relativePath.toLowerCase();
  if (!resourceFileCache.has(key)) resourceFileCache.set(key, exactFile(root, descriptor));
  return resourceFileCache.get(key);
}

function authorityIconNames(pairs) {
  const names = [];
  function add(item) {
    const icon = item && item.icon;
    if (typeof icon === "string" && icon && !names.includes(icon)) names.push(icon);
  }
  if (!Array.isArray(pairs)) {
    fail("authority_icon_pair_set_invalid", "production_closure",
      "authority icon projection requires the verified request/response pair set");
  }
  pairs.forEach((pair) => {
    const request = pair && pair.request;
    const response = pair && pair.response;
    const left = response && response.message;
    const right = request && request.message;
    if (!request || !response || !isPlainObject(left) || !isPlainObject(right)
        || response.event.sequence <= request.event.sequence
        || left.type !== "panel_resp" || right.type !== "panel"
        || left.panel !== "npcshop" || right.panel !== "npcshop"
        || left.panelInstanceId !== right.panelInstanceId || left.cmd !== right.cmd
        || left.callId !== right.callId
        || String(left.domain || "") !== String(right.domain || "")) {
      fail("authority_icon_pair_set_invalid", "production_closure",
        "authority icon projection received a response outside one strict NPC pair");
    }
    if (left.success !== true) return;
    const message = left;
    if (message.domain === "inventory" && message.cmd === "snapshot"
        && Array.isArray(message.snapshots)) {
      message.snapshots.forEach((snapshot) => {
        if (snapshot && Array.isArray(snapshot.slots)) snapshot.slots.forEach((slot) => {
          if (slot && slot.occupied === true) add(slot.item);
        });
      });
      return;
    }
    if (message.domain === "npcshop" && ["snapshot", "tradeCommit"].includes(message.cmd)
        && Array.isArray(message.catalog) && isPlainObject(message.views)) {
      message.catalog.forEach(add);
      Object.keys(message.views).sort().forEach((viewId) => {
        const view = message.views[viewId];
        if (view && Array.isArray(view.slots)) view.slots.forEach((slot) => add(slot && slot.item));
      });
    }
  });
  return names;
}

function iconResourceUris(iconEntry) {
  function uriOf(value) {
    return value && (value.uri || value.file || value.filename) || null;
  }
  function frames(value) {
    const source = value && Array.isArray(value.timelineFrames) && value.timelineFrames.length
      ? value.timelineFrames : value && Array.isArray(value.frames) ? value.frames : [];
    const values = source.map(uriOf).filter(Boolean);
    if (value && value.f1 && !values.includes(value.f1)) values.unshift(value.f1);
    if (value && value.f2 && !values.includes(value.f2)) values.push(value.f2);
    return values;
  }
  if (iconEntry.format === "webp-animated") {
    return [iconEntry.uri || frames(iconEntry)[0]].filter(Boolean);
  }
  const nested = isPlainObject(iconEntry.nestedAnimation) ? iconEntry.nestedAnimation : null;
  if (nested && Array.isArray(nested.layers) && nested.layers.length) {
    const output = [];
    const base = typeof nested.base === "string" ? nested.base : uriOf(nested.base) || iconEntry.f1;
    if (base) output.push(base);
    nested.layers.forEach((layer) => frames(layer && layer.export || layer)
      .forEach((uri) => { if (!output.includes(uri)) output.push(uri); }));
    return output;
  }
  const values = frames(iconEntry);
  const animated = iconEntry.animated === true
    || iconEntry.playback && !["static", "static-first-frame"].includes(iconEntry.playback);
  return animated ? values : values.slice(0, 1);
}

function loadedResourcePolicy(root, closure, iconNames) {
  const web = webFiles(closure);
  const overlayUrl = "https://overlay.local/overlay.html";
  function overlayUrlFor(entry) {
    return "https://overlay.local/"
      + entry.locator.slice("root:launcher/web/".length);
  }
  function row(resourceType, url, reason, source) {
    const mimeTypes = resourceMimeTypes(url, resourceType);
    if (!mimeTypes.length) {
      fail("production_resource_policy_invalid", "production_closure",
        "production resource policy contains an unsupported URL/type", { resourceType, url });
    }
    if (!source || !/^[a-f0-9]{64}$/.test(String(source.sha256 || ""))
        || !Number.isInteger(source.bytes) || source.bytes < 1) {
      fail("production_resource_policy_invalid", "production_closure",
        "production resource policy lacks its expected byte identity", { resourceType, url });
    }
    return { resourceType, url, origin: new URL(url).origin, mimeTypes, reason,
      sha256: source.sha256, bytes: source.bytes };
  }
  const page = web.find((entry) => entry.role === "page");
  const required = [row("Document", overlayUrl, "main_document", page)]
    .concat(web.filter((entry) => entry.role.endsWith("stylesheet"))
      .map((entry) => row("Stylesheet", overlayUrlFor(entry), "static_stylesheet", entry)))
    .concat(web.filter((entry) => ["overlay_boot_web", "lazy_registry", "npc_lazy_web"]
      .includes(entry.role)).map((entry) => row("Script", overlayUrlFor(entry),
        "production_script", entry)));

  const mapSource = readExactText(root, "launcher/web/modules/map-panel-data.js").text;
  const baseStart = mapSource.indexOf("id: 'base'");
  const nextStart = mapSource.indexOf("id: 'faction'", baseStart + 1);
  const baseBlock = baseStart >= 0 && nextStart > baseStart
    ? mapSource.slice(baseStart, nextStart) : "";
  const idlePaths = Array.from(baseBlock.matchAll(
    /(?:backgroundUrl|assetUrl)\s*:\s*['"]([^'"]+)['"]/g)).map((match) => match[1]);
  if (idlePaths.length !== 15 || new Set(idlePaths).size !== 15
      || idlePaths[0] !== "assets/map/page-base.webp"
      || idlePaths.some((entry) => !/^assets\/map\/[A-Za-z0-9._/-]+\.webp$/.test(entry))) {
    fail("production_idle_prewarm_policy_invalid", "production_closure",
      "Overlay base idle prewarm must remain one page image plus fourteen scene visuals", {
        count: idlePaths.length,
      });
  }
  idlePaths.forEach((relativePath) => required.push(row("Image",
    "https://overlay.local/" + relativePath, "idle_prewarm_base",
    cachedResourceFile(root, { role: "idle_prewarm_image",
      relativePath: "launcher/web/" + relativePath }))));

  const conditional = [];
  const fontCss = readExactText(root, "launcher/web/generated/font-catalog.css").text;
  const fontUrls = Array.from(fontCss.matchAll(/src\s*:\s*url\(\s*['"]([^'"]+)['"]\s*\)/gi))
    .map((match) => match[1]).filter((url) => url.startsWith("https://cfn-fonts.local/"));
  if (!fontUrls.length || new Set(fontUrls).size !== fontUrls.length) {
    fail("production_conditional_font_policy_invalid", "production_closure",
      "conditional font URL inventory is empty or duplicated");
  }
  let fontManifest;
  try {
    fontManifest = JSON.parse(readExactText(root, FONT_MANIFEST).text);
  } catch (_error) {
    fail("production_conditional_font_policy_invalid", "production_closure",
      "font-pack manifest cannot be parsed");
  }
  const fontCatalogSha256 = sha256Bytes(fs.readFileSync(path.resolve(root, FONT_CATALOG_XML)));
  if (!fontManifest || fontManifest.generatedBy !== "tools/fontctl" || fontManifest.gate !== "E"
      || fontManifest.sourceSha256 !== fontCatalogSha256) {
    fail("production_conditional_font_policy_invalid", "production_closure",
      "font-pack compatibility projection is detached from fonts.xml");
  }
  const manifestFonts = [];
  Object.keys(fontManifest && fontManifest.groups || {}).forEach((groupName) => {
    const files = fontManifest.groups[groupName] && fontManifest.groups[groupName].files;
    if (Array.isArray(files)) manifestFonts.push(...files);
  });
  const fontByName = new Map();
  manifestFonts.forEach((entry) => {
    if (!isPlainObject(entry) || typeof entry.name !== "string" || fontByName.has(entry.name)
        || !/^[a-f0-9]{64}$/.test(String(entry.sha256 || ""))
        || !Number.isInteger(entry.bytes) || entry.bytes < 1) {
      fail("production_conditional_font_policy_invalid", "production_closure",
        "font-pack manifest contains a malformed or duplicate file mapping");
    }
    fontByName.set(entry.name, entry);
  });
  const manifestUrls = Array.from(fontByName.keys())
    .map((name) => "https://cfn-fonts.local/" + name).sort();
  if (canonicalJson(manifestUrls) !== canonicalJson(fontUrls.slice().sort())) {
    fail("production_conditional_font_policy_invalid", "production_closure",
      "generated CSS font URLs and compatibility projection are not one exact set");
  }
  fontUrls.forEach((url) => {
    const name = decodeURIComponent(new URL(url).pathname.slice(1));
    const source = fontByName.get(name);
    if (!source) {
      fail("production_conditional_font_policy_invalid", "production_closure",
        "CSS font URL is absent from font-pack manifest", { url });
    }
    conditional.push(row("Font", url, "conditional_font_manifest", source));
  });

  const skinRelative = "launcher/web/css/workbench/skins.css";
  const skinCss = readExactText(root, skinRelative).text;
  const skinPaths = [];
  Array.from(skinCss.matchAll(/url\(\s*['"]?([^'"\s)]+)['"]?\s*\)/gi))
    .map((match) => match[1]).filter((value) => !/^(?:data:|[a-z]+:|\/)/i.test(value))
    .forEach((value) => {
      const normalized = path.posix.normalize(path.posix.join(path.posix.dirname(skinRelative), value));
      if (/^launcher\/web\/[A-Za-z0-9._/-]+\.(?:png|jpe?g|webp|svg)$/i.test(normalized)
          && !skinPaths.includes(normalized)) skinPaths.push(normalized);
    });
  if (!skinPaths.length) {
    fail("production_conditional_skin_policy_invalid", "production_closure",
      "visible workbench skin asset inventory is empty");
  }
  skinPaths.forEach((relativePath) => conditional.push(row("Image",
    "https://overlay.local/" + relativePath.slice("launcher/web/".length),
    "conditional_visible_workbench_skin",
    cachedResourceFile(root, { role: "conditional_visible_workbench_skin", relativePath }))));

  let iconManifest;
  try {
    iconManifest = JSON.parse(readExactText(root, "launcher/web/icons/manifest.json").text);
  } catch (_error) {
    fail("production_icon_manifest_invalid", "production_closure",
      "production icon manifest cannot be parsed");
  }
  const dynamicNames = Array.isArray(iconNames) ? iconNames : [];
  if (new Set(dynamicNames).size !== dynamicNames.length
      || dynamicNames.some((name) => typeof name !== "string" || !name)) {
    fail("production_icon_projection_invalid", "production_closure",
      "authority icon-name projection is malformed or duplicated");
  }
  dynamicNames.forEach((name) => {
    const entry = iconManifest && iconManifest[name];
    if (!isPlainObject(entry)) {
      fail("production_icon_projection_invalid", "production_closure",
        "authority icon name is absent from the production icon manifest", { name });
    }
    const uris = iconResourceUris(entry);
    if (!uris.length) {
      fail("production_icon_projection_invalid", "production_closure",
        "authority icon manifest entry has no renderable resource", { name });
    }
    uris.forEach((uri) => {
      if (!/^[A-Za-z0-9._-]+\.(?:png|webp)$/i.test(uri)) {
        fail("production_icon_projection_invalid", "production_closure",
          "authority icon resource URI is unsafe", { name, uri });
      }
      const url = "https://overlay.local/icons/" + uri;
      const file = cachedResourceFile(root, { role: "authority_projected_icon",
        relativePath: "launcher/web/icons/" + uri });
      if (!required.some((resource) => resource.resourceType === "Image" && resource.url === url)) {
        required.push(row("Image", url, "authority_projected_icon:" + name, file));
      }
    });
  });
  const all = required.concat(conditional);
  if (new Set(all.map((entry) => entry.resourceType + "\n" + entry.url)).size !== all.length) {
    fail("production_resource_policy_invalid", "production_closure",
      "required and conditional production resource policies overlap or duplicate");
  }
  return { required, conditional };
}

function validateLoadedResourceContract(root, closure, occurrences, frameId, iconNames) {
  const policy = loadedResourcePolicy(root, closure, iconNames);
  if (!Array.isArray(occurrences) || typeof frameId !== "string" || !frameId) {
    fail("loaded_production_resource_set_invalid", "production_closure",
      "raw production resource contract lacks its main frame or occurrence stream");
  }
  const key = (entry) => String(entry.resourceType || "") + "\n" + String(entry.url || "");
  const requiredKeys = policy.required.map(key);
  const conditionalKeys = policy.conditional.map(key);
  const requiredSet = new Set(requiredKeys);
  const conditionalSet = new Set(conditionalKeys);
  const allByKey = new Map(policy.required.concat(policy.conditional)
    .map((entry) => [key(entry), entry]));
  const actualKeys = occurrences.map(key);
  const actualRequired = actualKeys.filter((entry) => requiredSet.has(entry));
  const actualConditional = actualKeys.filter((entry) => conditionalSet.has(entry));
  const expectedConditional = conditionalKeys.filter((entry) => actualConditional.includes(entry));
  if (canonicalJson(actualRequired) !== canonicalJson(requiredKeys)
      || canonicalJson(actualConditional) !== canonicalJson(expectedConditional)
      || new Set(actualKeys).size !== actualKeys.length
      || occurrences.some((entry, index) => {
        const expected = allByKey.get(actualKeys[index]);
        return !isPlainObject(entry) || !expected || entry.occurrence !== index + 1
          || entry.frameId !== frameId
          || entry.frameUrl !== "https://overlay.local/overlay.html"
          || entry.frameOrigin !== "https://overlay.local"
          || entry.origin !== expected.origin
          || !expected.mimeTypes.includes(entry.mimeType)
          || entry.sourceMethod !== "Page.getResourceContent"
          || entry.sourceSha256 !== expected.sha256 || entry.sourceBytes !== expected.bytes;
      })) {
    fail("loaded_production_resource_set_invalid", "production_closure",
      "raw production resources contain an extra, omission, duplicate, reorder, child frame, foreign origin, or MIME drift", {
        actual: actualKeys, required: requiredKeys, conditional: conditionalKeys,
      });
  }
  return policy;
}

module.exports = {
  LOADED_SCHEMA, productionFiles, webFiles, authorityIconNames, validateLoadedResourceContract
};
