#!/usr/bin/env node
'use strict';

// FP20 still needs a writable TEMP. Player saves have no dependency on the
// SharedObject quota. Keep the historical startup test entry point as a
// regression check against reintroducing quota writes through either UI.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../launcher');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const pages = ['web/bootstrap-main.js', 'web/bootstrap.html', 'web/modules/bootstrap-character-create.js', 'web/modules/display.js', 'web/css/welcome.css'];
for (const file of pages)
    assert.doesNotMatch(read(file), /flash_storage_|display-storage-|welcome-storage-|setFlashStorage|Flash 本地存储配额|设为无限制|SOL 独立/, file);
for (const file of ['src/Guardian/BootstrapMessageHandler.cs', 'src/Guardian/Handlers/BootstrapCommandHelpers.cs',
    'src/Config/FlashStorageEnvironment.cs'])
    assert.doesNotMatch(read(file), /FlashLocalStorageSettings|FlashStorageCommandHandler|flash_storage_|SetLocalLimitKb/, file);

assert.match(read('web/bootstrap.html'), /两种渲染模式共用本机存档/);
const source = read('web/bootstrap-main.js');
assert.match(source, /两种渲染模式共用本机存档/);
const start = source.indexOf('  function friendlyErrorSummary(');
const end = source.indexOf('  function applyState(', start);
assert(start >= 0 && end > start);
const friendlyError = vm.runInNewContext(source.slice(start, end) + '\nfriendlyErrorSummary', {});
const recovery = friendlyError('save_recovery_required');
assert.match(recovery, /保留原件/);
assert.match(recovery, /存档库/);
assert.doesNotMatch(recovery, /重试|配额|链路中断/);
assert.notEqual(friendlyError('handshake_timeout'), recovery);
console.log('PASS launcher does not request Flash quota changes and gives recovery guidance for a blocked save');
