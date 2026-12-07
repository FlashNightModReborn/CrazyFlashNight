'use strict';

// WinForms cannot load on Linux. Compile the unchanged pure owner-routing methods
// from the current WebOverlayForm at build time; never maintain a second validator.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function codeOnly(source) {
    // Retain offsets while masking comments, ordinary/verbatim strings and chars.
    // Deliberately fail on raw strings until this small extractor supports them.
    const out = source.split('');
    let i = 0;
    const mask = (start, end) => { for (let j = start; j < end; j++) if (out[j] !== '\n') out[j] = ' '; };
    while (i < source.length) {
        const start = i;
        if (source.startsWith('//', i)) {
            i = source.indexOf('\n', i); if (i < 0) i = source.length;
        } else if (source.startsWith('/*', i)) {
            const end = source.indexOf('*/', i + 2);
            if (end < 0) throw new Error('Unclosed comment');
            i = end + 2;
        } else if (source.startsWith('@"', i)) {
            i += 2;
            while (i < source.length) {
                if (source[i++] !== '"') continue;
                if (source[i] === '"') { i++; continue; }
                break;
            }
        } else if (source[i] === '"' || source[i] === "'") {
            if (source.startsWith('"""', i)) throw new Error('Raw strings require extractor review');
            const quote = source[i++];
            while (i < source.length) {
                if (source[i] === '\\') { i += 2; continue; }
                if (source[i++] === quote) break;
            }
        } else { i++; continue; }
        mask(start, i);
    }
    return out.join('');
}

function extract(source, masked, name, kind = 'method') {
    const pattern = kind === 'enum'
        ? new RegExp('^ {8}internal enum ' + name + '\\b', 'gm')
        : new RegExp('^ {8}(?:internal|private) static [^\\n{;=]+\\b' + name + '\\s*\\(', 'gm');
    const hits = Array.from(masked.matchAll(pattern));
    if (hits.length !== 1) throw new Error(name + ': expected one production declaration, found ' + hits.length);
    const start = hits[0].index;
    const open = masked.indexOf('{', start);
    if (open < 0 || masked.slice(start, open).includes('=>')) throw new Error(name + ': expected block body');
    let depth = 1, end = open + 1;
    for (; end < masked.length && depth; end++) {
        if (masked[end] === '{') depth++;
        else if (masked[end] === '}') depth--;
    }
    if (depth !== 0) throw new Error(name + ': unclosed body');
    return source.slice(start, end);
}

function generate(sourceRoot, target) {
    const sourcePath = path.resolve(sourceRoot, 'Guardian/WebOverlayForm.cs');
    const source = fs.readFileSync(sourcePath, 'utf8');
    const masked = codeOnly(source);
    const methods = ['ResolvePanelDomainRoute', 'ResolvePanelDomainRouteFromEnvelope',
        'IsStrictDomainlessPanelEnvelope', 'HasInventoryPayloadContext',
        'IsValidLootInventoryEnvelope', 'IsAllowedLootOrganizerInventoryPayload',
        'IsExactLootOrganizerWindowSet', 'TryReadLootOrganizerSource',
        'HasOnlyObjectKeys', 'IsNonEmptyString', 'HasExactStringValue', 'IsBoundedInteger',
        'IsActivePetPanelOwner', 'IsActiveMercPanelOwner', 'IsActiveTeamPanelOwner',
        'TryValidateCharacterBuildCandidateTooltipEnvelope', 'TryValidateCharacterBuildCandidateSourceEnvelope'];
    const blocks = [extract(source, masked, 'PanelDomainRoute', 'enum'),
        ...methods.map(name => extract(source, masked, name))];
    const sha256 = crypto.createHash('sha256').update(source).digest('hex');
    const result = '// GENERATED from production WebOverlayForm.cs; SHA256 ' + sha256 + '\n'
        + 'using System;\nusing Newtonsoft.Json.Linq;\nnamespace CF7Launcher.Guardian\n{\n'
        + '    internal static class WebOverlayForm\n    {\n' + blocks.join('\n\n') + '\n    }\n}\n';
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.writeFileSync(target, result);
    return {sourcePath, sha256, methods: methods.length, enums: 1};
}

if (require.main === module) {
    if (process.argv.length !== 4) throw new Error('Usage: node extract-production.js SOURCE_ROOT OUTPUT_CS');
    console.log(JSON.stringify(generate(process.argv[2], process.argv[3])));
}
module.exports = {codeOnly, extract, generate};
