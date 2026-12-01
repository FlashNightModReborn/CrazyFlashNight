'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const inventoryPath = 'launcher/contracts/window-topology.v1.json';
const launcherRoot = 'launcher/';
const nativeRoot = 'launcher/native/';
// The Launcher SDK project uses default Compile globs, including .cs files outside src/.
const excludedManaged = ['bin', 'obj', 'tests', 'perf', 'packages', 'scripts']
  .map(name => launcherRoot + name + '/');
const excludedNative = [
  'launcher/native/tests/',
  'launcher/native/third_party/',
  'launcher/native/world-compositor/flash-hover-fixture/',
  'launcher/native/world-compositor/g1-fixture/',
  'launcher/native/world-compositor/input-ownership-fixture/',
  'launcher/native/world-compositor/physical-input-fixture/',
  'launcher/native/world-compositor/InputBridgeSelfTest.cpp',
];

const hostBases = new Set([
  'Form', 'NativeWindow', 'WebView2', 'WebView2CompositionControl', 'HwndSource', 'System.Windows.Window',
  'OpenFileDialog', 'SaveFileDialog', 'FolderBrowserDialog', 'TaskDialog',
]);
const hostFactories = new Set([
  'BootstrapPanel', 'ModifierOverlay', 'PlayerHudRuntime', 'SceneTransitionController',
  'LauncherAgentDeveloperEnrollmentPresenter', 'LauncherWingsHairChooserPresenter',
  'LauncherWingsObservationIndicator', 'LauncherWingsStructuredActionIndicator',
  'WingsShellHost', 'WingsConsentPresentationPort',
]);
const qualified = String.raw`(?:@?\w+\s*(?:::|\.)\s*)*@?\w+`;
const authority = /(?:InputAuthority|KeyboardAuthority|FocusAuthority|FocusRestoreGate|FocusRestoreGuard)$/;
const retired = /\b(?:RestoreFlashInputFocus\w*|RestoreFlashInnerFocusOnce|HandoffFlashFocus\w*|SuspendFlashKeyboard\w*|ResumeFlashKeyboard|ObserveStrictKeyboard|DeferFlashFocus|DeliverFlashInnerFocus|PanelFocusRestoreGate|HotkeyGuard|TryDeferCloseForInputRelease|PollPhysicalClose\w*|DeferredPhysicalClose|AttachThreadInput)\b/g;
const windowApi = new Set([
  'CreateHandle', 'RecreateHandle', 'AssignHandle', 'SetParent', 'SetParentLogged',
  'CreateCoreWebView2ControllerAsync', 'CreateCoreWebView2CompositionControllerAsync',
  'CreateCoreWebView2Controller', 'CreateCoreWebView2CompositionController', 'EnsureCoreWebView2Async',
  'RegisterRawInputDevices', 'RegisterHotKey', 'SetForegroundWindow', 'SetActiveWindow',
]);
const win32Api = /^(?:CreateWindow(?:Ex)?|CreateDialog(?:Indirect)?(?:Param)?|DialogBox(?:Indirect)?(?:Param)?|MessageBox(?:Ex|Indirect)?|SetWindowsHookEx)[AW]?$/;
const focusApi = /^(?:SetFocus|SetForegroundWindow|SetActiveWindow)$/;
const pinvoke = /\[\s*(?:DllImport|LibraryImport)(?:Attribute)?\s*\(([^\]]*)\)\s*\][^(){};]*?\b(\w+)\s*\(/g;

function isProductionSource(file) {
  if (file.startsWith(nativeRoot)) {
    return /\.(?:[ch]|cpp|cxx|hpp|hxx|inl|rc|rs)$/.test(file)
      && !excludedNative.some(entry => entry.endsWith('/') ? file.startsWith(entry) : file === entry);
  }
  return file.startsWith(launcherRoot) && file.endsWith('.cs')
    && !excludedManaged.some(folder => file.startsWith(folder));
}

function readProductionSources(root) {
  const sources = new Map();
  function visit(folder) {
    for (const entry of fs.readdirSync(path.join(root, folder), { withFileTypes: true })) {
      const file = folder + '/' + entry.name;
      if (entry.isDirectory() && !excludedManaged.includes(file + '/') && !excludedNative.includes(file + '/')) {
        visit(file);
      }
      if (entry.isFile() && isProductionSource(file)) {
        sources.set(file, fs.readFileSync(path.join(root, file), 'utf8'));
      }
    }
  }
  visit('launcher');
  return sources;
}

// Keep offsets and newlines for source evidence. Contents of comments, quoted strings
// and character literals do not declare windows or dispatch focus.
function maskNonCode(source) {
  const trivia = /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|R"([^\s()\\]{0,16})\([\s\S]*?\)\1"|\$*("{3,})[\s\S]*?\2|(?:\$@|@\$|@)"(?:""|[^"])*"|\$?"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])+'/g;
  return source.replace(trivia, value => value.replace(/[^\r\n]/g, ' '));
}

function shortName(name) {
  return name.split(/\.|::/).at(-1).trim().replace(/^@/, '');
}

function managedSource(file, original) {
  const code = maskNonCode(original);
  const aliases = new Map(Array.from(code.matchAll(new RegExp(
    '\\busing\\s+(\\w+)\\s*=\\s*(' + qualified + ')\\s*;', 'g'
  )), match => [match[1], match[2]]));
  const wpf = /\busing\s+System\.Windows\s*;/.test(code);
  const resolve = name => {
    const resolved = (aliases.get(shortName(name)) ?? name).replace(/\s+/g, '');
    if (resolved.endsWith('System.Windows.Window') || (resolved === 'Window' && wpf)) return 'System.Windows.Window';
    return shortName(resolved);
  };
  const classes = Array.from(code.matchAll(new RegExp(
    '\\bclass\\s+(\\w+)(?:\\s*<[^>{;]+>)?(?:\\s*\\([^(){};]*\\))?(?:\\s*:\\s*(' + qualified + '))?', 'g'
  )), match => ({ index: match.index, name: match[1], base: match[2] && resolve(match[2]) }));
  return { file, original, code, classes, resolve };
}

function signatureAt(code, index) {
  const start = Math.max(code.lastIndexOf('\n', index), code.lastIndexOf(';', index),
    code.lastIndexOf('{', index), code.lastIndexOf('}', index)) + 1;
  return code.slice(start, index).trim().replace(/\s+/g, '');
}

function argumentsAt(code, open, exact) {
  if (!exact) return /^\s*(?:@?\w+(?:(?:::|\.)@?\w+)*)?/.exec(code.slice(open + 1))[0].trim();
  let depth = 1;
  for (let index = open + 1; index < code.length; index++) {
    if (code[index] === '(') depth++;
    if (code[index] === ')') {
      depth--;
      if (depth === 0) return code.slice(open + 1, index).replace(/\s+/g, '');
    }
  }
  throw new Error('Unclosed Win32 focus or parent invocation.');
}

function collectSites(sources) {
  const managed = [];
  const native = [];
  for (const [file, original] of sources) {
    if (!isProductionSource(file)) continue;
    if (file.endsWith('.cs')) managed.push(managedSource(file, original));
    else native.push({ file, original, code: maskNonCode(original) });
  }

  const hostTypes = new Set(hostBases);
  const classes = managed.flatMap(source => source.classes);
  for (let count = 0; count !== hostTypes.size;) {
    count = hostTypes.size;
    for (const type of classes) if (hostTypes.has(type.base)) hostTypes.add(type.name);
  }
  const restrictedType = name => hostTypes.has(name) || hostFactories.has(name) || authority.test(name);

  const sites = [];
  for (const source of [...managed, ...native]) {
    const { file, code } = source;
    const record = (kind, name, index, detail = '') => {
      const line = code.slice(0, index).split('\n').length;
      sites.push({ file, line, kind, name, key: kind + ':' + name + (detail ? ' ' + detail : '') });
    };
    for (const match of code.matchAll(retired)) record('retired', match[0], match.index);
    if (file.startsWith(launcherRoot) && !file.startsWith('launcher/src/Guardian/UnifiedHost/')) {
      for (const match of code.matchAll(/\bUnified(?:CandidateInvocation|InputHost)\b/g)) {
        record('retired', match[0], match.index);
      }
    }

    if (source.classes) {
      for (const type of source.classes) {
        if ((hostTypes.has(type.name) && type.base) || authority.test(type.name)) {
          record('class', type.name, type.index, type.base ?? 'partial');
        }
      }
      collectConstructors(source, restrictedType, record);
    }

    // Win32 focus names in a C# DllImport/LibraryImport can be aliased. Unrelated
    // SessionSurface.SetFocus is a business selection method and has no Win32 import.
    const imports = new Map();
    for (const match of source.original.matchAll(pinvoke)) {
      if (!/\b(?:DllImport|LibraryImport)/.test(code.slice(match.index, match.index + 40))) continue;
      const entryPoint = /\bEntryPoint\s*=\s*"(\w+)"/.exec(match[1])?.[1] ?? match[2];
      imports.set(match[2], entryPoint);
    }
    for (const match of code.matchAll(/\b(\w+)\s*\(/g)) {
      let name = imports.get(match[1]) ?? match[1];
      if (name !== match[1] && [...name.matchAll(retired)].length) {
        record('retired', name, match.index);
        continue;
      }
      const importedFocus = name === 'SetFocus' && (!source.classes || imports.has(match[1]));
      const receiver = code.slice(Math.max(0, match.index - 100), match.index);
      if (name === 'Show' && /\b(?:MessageBox|TaskDialog)\s*\.\s*$/.test(receiver)) name = 'SystemDialog.Show';
      const managedFactory = name === 'SystemDialog.Show' || /^ConfigureComposition(?:Help|Intelligence)$/.test(name)
        || (/^Create(?:Live|Fixture)$/.test(name) && (file.endsWith('/PlayerInfoSplitSurface.cs')
          || /\bPlayerInfoSplitSurface\s*\.\s*$/.test(receiver)));
      if (!windowApi.has(name) && !win32Api.test(name) && !importedFocus && !managedFactory) continue;
      const open = match.index + match[0].length - 1;
      const exactTarget = focusApi.test(name) || name === 'SetParent' || name === 'SetParentLogged';
      const args = argumentsAt(code, open, exactTarget);
      record('api', name, match.index, signatureAt(code, match.index) + '(' + args + ')');
    }
    // Resource-backed modeless/modal dialogs can also introduce new HWNDs.
    for (const match of code.matchAll(/^\s*(\w+)\s+(DIALOG(?:EX)?)\s+/gm)) {
      if (file.endsWith('.rc')) record('resource', match[2], match.index, match[1]);
    }
  }
  return sites;
}

function collectConstructors({ code, resolve }, restrictedType, record) {
  const variables = new Map();
  const typed = new RegExp('\\b(' + qualified + ')\\??\\s+(@?\\w+)\\s*(?=[=;,){])', 'g');
  for (const match of code.matchAll(typed)) {
    const name = resolve(match[1]);
    if (restrictedType(name)) variables.set(match[2], name);
  }
  const constructor = new RegExp('\\bnew\\s*(?:(' + qualified + ')\\s*)?(?=[({])', 'g');
  const blockHeader = new RegExp('\\b(' + qualified + ')\\??\\s+\\w+\\s*\\([^{};]*\\)\\s*\\{', 'g');
  const windowReturns = [];
  for (const match of code.matchAll(blockHeader)) {
    const name = resolve(match[1]);
    if (!restrictedType(name)) continue;
    const start = match.index + match[0].length;
    let depth = 1;
    let end = start;
    while (end < code.length && depth > 0) {
      if (code[end] === '{') depth++;
      if (code[end] === '}') depth--;
      end++;
    }
    windowReturns.push({ name, start, end });
  }
  const expressionBody = new RegExp('\\b(' + qualified + ')\\??\\s+\\w+\\s*\\([^{};]*\\)\\s*=>\\s*$');
  for (const match of code.matchAll(constructor)) {
    let name = match[1] && resolve(match[1]);
    if (!name) {
      const statement = code.slice(Math.max(0, match.index - 400), match.index);
      const binding = /(@?\w+)\s*=\s*$/.exec(statement)?.[1];
      const returnType = expressionBody.exec(statement)?.[1];
      name = variables.get(binding) ?? (returnType && resolve(returnType));
      if (!name && /\breturn\s*$/.test(statement)) {
        name = windowReturns.findLast(body => match.index >= body.start && match.index < body.end)?.name;
      }
    }
    if (name && restrictedType(name)) {
      record('new', name, match.index, signatureAt(code, match.index));
    }
  }
  const activation = new RegExp('\\bActivator\\s*\\.\\s*CreateInstance\\s*(?:<\\s*('
    + qualified + ')\\s*>|\\(\\s*typeof\\s*\\(\\s*(' + qualified + ')\\s*\\))', 'g');
  for (const match of code.matchAll(activation)) {
    const name = resolve(match[1] ?? match[2]);
    if (restrictedType(name)) record('new', name, match.index, signatureAt(code, match.index) + 'Activator');
  }
}

function expectSites(inventory) {
  if (inventory.schemaVersion !== 1 || !/^[a-f0-9]{40}$/.test(inventory.sourceCommit)
      || !Array.isArray(inventory.entries) || inventory.entries.length === 0) {
    throw new Error('Invalid window topology inventory.');
  }
  const expected = new Map();
  const ids = new Set();
  for (const row of inventory.entries) {
    if (!['game', 'framework', 'system', 'probe', 'development', 'authority'].includes(row.scope)
        || !/^[a-z][a-z0-9-]*$/.test(row.id) || ids.has(row.id)
        || ['role', 'topology', 'lifetime', 'input', 'disposal', 'retirement'].some(field =>
          typeof row[field] !== 'string' || !row[field].trim())
        || !row.sites || !Object.keys(row.sites).length) {
      throw new Error('Invalid window topology entry: ' + row.id);
    }
    ids.add(row.id);
    for (const [file, keys] of Object.entries(row.sites)) {
      if (!isProductionSource(file) || !Array.isArray(keys) || keys.length === 0) {
        throw new Error('Invalid window topology source: ' + file);
      }
      for (const key of keys) {
        if (typeof key !== 'string' || !/^(?:api|class|new|resource):/.test(key)) {
          throw new Error('Invalid window topology site: ' + key);
        }
        const id = file + '\n' + key;
        const entry = expected.get(id) ?? { row, remaining: 0 };
        if (entry.row !== row) throw new Error('Window topology site classified twice: ' + file + ' ' + key);
        entry.remaining++;
        expected.set(id, entry);
      }
    }
  }
  return expected;
}

function validateTopology(sources, inventory) {
  const expected = expectSites(inventory);
  const sites = collectSites(sources);
  const errors = [];
  for (const site of sites) {
    const expectedSite = expected.get(site.file + '\n' + site.key);
    if (site.kind !== 'retired' && expectedSite?.remaining > 0) {
      expectedSite.remaining--;
    } else {
      const reason = site.kind === 'retired' ? 'retired entry' : 'unlisted site';
      errors.push(site.file + ':' + site.line + ': ' + reason + ': ' + site.key);
    }
  }
  for (const [id, entry] of expected) {
    if (entry.remaining) errors.push('stale inventory (' + entry.row.id + '): ' + id.replace('\n', ' '));
  }
  return { errors, sites };
}

function checkGrowth(before, after, decisionText) {
  const counts = row => {
    const bySite = new Map();
    for (const key of Object.values(row?.sites ?? {}).flat()) {
      // A move keeps its count. A different Win32 focus target requires its own approval.
      const [family] = key.split(' ');
      const operation = family.startsWith('api:') && focusApi.test(family.slice(4)) && !key.includes('extern')
        ? key : family;
      bySite.set(operation, (bySite.get(operation) ?? 0) + 1);
    }
    return bySite;
  };
  const prior = new Map(before.entries.map(row => [row.id, row]));
  const errors = [];
  for (const row of after.entries) {
    const old = prior.get(row.id);
    if (![row.scope, old?.scope].some(scope => scope === 'game' || scope === 'authority')) continue;
    const oldCounts = counts(old);
    const grew = [...counts(row)].some(([key, count]) => count > (oldCounts.get(key) ?? 0));
    const enteredGame = old && row.scope !== old.scope;
    if ((grew || enteredGame) && (!row.decision || !decisionText(row.decision, row.id))) {
      errors.push('Window topology growth requires a separate ADR for ' + row.id);
    }
  }
  return errors;
}

function run(root, base) {
  const inventory = JSON.parse(fs.readFileSync(path.join(root, inventoryPath), 'utf8'));
  const { errors, sites } = validateTopology(readProductionSources(root), inventory);
  if (base) {
    const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    if (!/^[a-f0-9]{40}$/.test(base)) throw new Error('Expected full baseline commit SHA.');
    git(['cat-file', '-e', base + '^{commit}']);
    if (git(['ls-tree', '--name-only', base, '--', inventoryPath])) {
      const before = JSON.parse(git(['show', base + ':' + inventoryPath]));
      errors.push(...checkGrowth(before, inventory, (file, id) => {
        if (!/^docs\/[^\\:\r\n]+\.md$/u.test(file) || file.split('/').includes('..')) return false;
        const marker = '<!-- window-topology-approval: ' + id + ' -->';
        if (!fs.existsSync(path.join(root, file))) return false;
        const current = fs.readFileSync(path.join(root, file), 'utf8');
        const previous = git(['ls-tree', '--name-only', base, '--', file])
          ? git(['show', base + ':' + file]) : '';
        return current.includes(marker) && !previous.includes(marker);
      }));
    } else if (base !== inventory.sourceCommit) {
      errors.push('Inventory introduction must use the frozen source commit as its base.');
    }
  }
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
    return;
  }
  console.log('Window topology passed: ' + sites.length + ' source sites, '
    + inventory.entries.length + ' classified groups. This is static evidence.');
}

if (require.main === module) {
  try {
    const [flag, base, ...rest] = process.argv.slice(2);
    if ((flag && (flag !== '--base' || !base)) || rest.length) throw new Error('Usage: validate-window-topology.js [--base <commit>]');
    run(path.resolve(__dirname, '..'), base);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { checkGrowth, collectSites, isProductionSource, readProductionSources, validateTopology };
