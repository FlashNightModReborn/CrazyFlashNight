import fs from 'node:fs';
import { inflateSync } from 'node:zlib';
import { strict as assert } from 'node:assert';

// runner.js owns the audited admission table. Build-time readers consume its
// literal only; neither eval nor a second manually maintained list is needed.
export function readCatalog() {
    const source = fs.readFileSync(new URL('runner.js',import.meta.url),'utf8');
    const literal = source.match(/const catalog = new Map\((\[[\s\S]*?\])\);/)?.[1];
    assert(literal,'stage admission literal');
    const rows = JSON.parse(literal.replace(/'/g,'"'));
    const seen = new Set();
    return rows.map(([key,[frames,sha256]]) => {
        assert(typeof key==='string' && /^[\p{L}0-9_]+$/u.test(key) && !seen.has(key),'catalog key');
        assert(Number.isSafeInteger(frames) && frames>1 && /^[a-f0-9]{64}$/.test(sha256),'catalog identity');
        seen.add(key);
        return {key,frames,sha256};
    });
}

// Read the actual timeline without loading a player or changing the manifest.
export function verifyTimeline(data, row) {
    assert(data.length>=8,'truncated SWF header: '+row.key);
    const signature=data.toString('latin1',0,3);
    assert(signature==='CWS' || signature==='FWS','unsupported SWF header: '+row.key);
    const length=data.readUInt32LE(4)-8;
    assert(length>=5,'invalid SWF length: '+row.key);
    const body=signature==='CWS' ? inflateSync(data.subarray(8),{maxOutputLength:length}) : data.subarray(8);
    assert.equal(body.length,length,'uncompressed SWF length: '+row.key);
    // RECT starts with a five-bit width, followed by four signed coordinates.
    // FrameRate (8.8 fixed point) and FrameCount start at the next byte.
    const offset=Math.ceil((5+4*(body[0]>>>3))/8);
    assert(offset+4<=body.length,'truncated SWF timeline: '+row.key);
    assert.equal(body.readUInt16LE(offset),30*256,'movie admission fps: '+row.key);
    assert.equal(body.readUInt16LE(offset+2),row.frames,'movie admission frames: '+row.key);
}
