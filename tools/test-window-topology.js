'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { checkGrowth, validateTopology } = require('./validate-window-topology');

const source = 'launcher/src/Guardian/FixtureAssembly.cs';
const productionNative = 'launcher/native/world-compositor/FixtureProducer.cpp';
const form = [
  'class CurrentHost : System.Windows.Forms.Form { }',
  'static class Assembly {',
  '  static void Open() {',
  '    var pane = new CurrentHost();',
  '  }',
  '}',
].join('\n');
const classified = {
  id: 'fixture-host',
  scope: 'game',
  role: 'already approved host',
  topology: 'fixture owner',
  lifetime: 'one construction',
  input: 'shared game input',
  disposal: 'disposed by fixture',
  retirement: 'retained fixture',
  sites: {
    [source]: ['class:CurrentHost Form', 'new:CurrentHost varpane='],
  },
};
const inventory = {
  schemaVersion: 1,
  sourceCommit: 'a'.repeat(40),
  entries: [classified],
};

function check(managed, extra = new Map(), selectedInventory = inventory) {
  return validateTopology(new Map([[source, managed], ...extra]), selectedInventory).errors;
}

test('allows the current host and adding a widget or workbench route', () => {
  const widget = [
    'sealed class InventoryWidget : INativeHudWidget { }',
    'class PanelExtension {',
    '  void Open() { hud.AddWidget(new InventoryWidget()); router.Add("new CurrentHost()"); }',
    '  // RestoreFlashInputFocus(); new Form();',
    '}',
  ].join('\n');
  assert.deepEqual(check(form + '\n' + widget), []);
});

test('rejects the same constructor repeated at a separate site in the same file', () => {
  const duplicate = '\nstatic class Duplicate { static void Open() { var pane = new CurrentHost(); } }';
  assert.match(check(form + duplicate).join('\n'), /unlisted site: new:CurrentHost varpane=/);
});

test('rejects inherited, aliased and target-typed window creation', () => {
  const extra = [
    'using Pane = CurrentHost;',
    'class SecondHost(int mode) : Pane { }',
    'static class More {',
    '  static SecondHost Popup = new(1);',
    '  static Form Allocate() => new();',
    '  static Form AllocateFromBlock() { return new(); }',
    '  static Pane Open() => Activator.CreateInstance<Pane>();',
    '}',
  ].join('\n');
  const failures = check(extra + '\n' + form).join('\n');
  assert.match(failures, /unlisted site: class:SecondHost CurrentHost/);
  assert.match(failures, /unlisted site: new:SecondHost .*Popup/);
  assert.match(failures, /unlisted site: new:Form .*Allocate/);
  assert.match(failures, /unlisted site: new:Form return/);
  assert.match(failures, /unlisted site: new:CurrentHost .*Activator/);
});

test('covers real native and independent WebView entry points while excluding fixture source', () => {
  const native = 'HWND Popup() { return CreateWindowExW(0, L"class", L"window", WS_POPUP, 0,0,1,1,0,0,0,0); }';
  const sourceOnly = new Map([
    ['launcher/tests/Guardian/SyntheticHost.cs', 'class TestHost : Form {}'],
    ['launcher/native/world-compositor/g1-fixture/Frame.cpp', native],
  ]);
  assert.deepEqual(check(form, sourceOnly), []);

  const web = '\nclass Browser { void Open() { env.CreateCoreWebView2CompositionControllerAsync(Handle); } }';
  sourceOnly.set(productionNative, native);
  const failures = check(form + web, sourceOnly).join('\n');
  assert.match(failures, /FixtureProducer.cpp:1: unlisted site: api:CreateWindowExW/);
  assert.match(failures, /unlisted site: api:CreateCoreWebView2CompositionControllerAsync/);
});

test('scans Launcher SDK sources outside src but excludes separate projects', () => {
  const extra = new Map([
    ['launcher/AssemblyExtra.cs', 'class AddedSurface : Form {}'],
    ['launcher/perf/SyntheticAssembly.cs', 'class BenchmarkSurface : Form {}'],
  ]);
  const failures = check(form, extra);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /AssemblyExtra.cs:1: unlisted site: class:AddedSurface/);
});

test('allows pinned editor cleanup and rejects a changed focus target or revived authority', () => {
  const editor = [
    'class Editor {',
    '  [DllImport("user32.dll")]',
    '  private static extern IntPtr SetFocus(IntPtr hwnd);',
    '  void Clear() { SetFocus(IntPtr.Zero); }',
    '}',
  ].join('\n');
  const extended = structuredClone(inventory);
  extended.entries[0].sites[source].push(
    'api:SetFocus privatestaticexternIntPtr(IntPtrhwnd)',
    'api:SetFocus (IntPtr.Zero)',
  );
  assert.deepEqual(check(form + '\n' + editor, new Map(), extended), []);
  const targeted = editor.replace('SetFocus(IntPtr.Zero);', 'SetFocus(IntPtr.Zero == saved ? flash : IntPtr.Zero);');
  const revived = '\nclass SpareInputAuthority { void Resume() { RestoreFlashInputFocus(); UnifiedCandidateInvocation.Run(); } }';
  const failures = check(form + '\n' + targeted + revived, new Map(), extended).join('\n');
  assert.match(failures, /unlisted site: api:SetFocus \(IntPtr\.Zero==saved\?flash:IntPtr\.Zero\)/);
  assert.match(failures, /retired entry: retired:RestoreFlashInputFocus/);
  assert.match(failures, /retired entry: retired:UnifiedCandidateInvocation/);
  assert.match(failures, /unlisted site: class:SpareInputAuthority/);
});

test('rejects a new native focus alias even when its binding uses a different name', () => {
  const alias = [
    'class Extra {',
    '  [LibraryImport("user32.dll", EntryPoint = "SetFocus")]',
    '  private static partial IntPtr AssignKeyboard(IntPtr hwnd);',
    '  void Steal() { AssignKeyboard(flash); }',
    '}',
  ].join('\n');
  assert.match(check(form + '\n' + alias).join('\n'), /unlisted site: api:SetFocus \(flash\)/);
});

test('makes missing sites reviewable and requires an ADR for increased allowance', () => {
  assert.match(check(form.replace('var pane = new CurrentHost();', '')).join('\n'), /stale inventory/);
  const grown = structuredClone(inventory);
  grown.entries[0].sites[source].push('new:CurrentHost varpane=');
  assert.match(checkGrowth(inventory, grown, () => false).join('\n'), /separate ADR for fixture-host/);
  const moved = structuredClone(inventory);
  moved.entries[0].sites['launcher/src/Rearranged.cs'] = moved.entries[0].sites[source];
  delete moved.entries[0].sites[source];
  assert.deepEqual(checkGrowth(inventory, moved, () => false), []);
  grown.entries[0].decision = 'docs/approved-fixture.md';
  assert.deepEqual(checkGrowth(inventory, grown, (file, id) =>
    file === 'docs/approved-fixture.md' && id === 'fixture-host'), []);
});
