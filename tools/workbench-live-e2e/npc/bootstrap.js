#!/usr/bin/env node
'use strict';

// Do not reinterpret legacy write flags, old evidence, or a new test as an A3 receipt.
console.error('NPC A3 RETIRED / NOT_ADMITTED (#557). Run node tools/cf7-agent/npcshop --check or --help. Historical bundles require their original revision.');
process.exitCode = 2;
