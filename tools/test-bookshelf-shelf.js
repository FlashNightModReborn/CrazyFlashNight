'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const R = require('../launcher/web/modules/bookshelf-runtime.js');
const catalog = require('../data/books/catalog.json');
const runtimeCatalog = require('../launcher/web/assets/bookshelf/catalog.json');

const root = path.resolve(__dirname, '..');
const textures = path.join(root, 'launcher/web/assets/bookshelf/shelf/textures');
const retainedTexture = 'shelf-body.png';
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');

function presentationAssets(books) {
    return books.flatMap(book => book.format === 'playable'
        ? [book.boxArt, ...book.chapters.map(chapter => chapter.cover)]
        : [book.spine]);
}

test('runtime catalog matches the source and includes the fallback presentation assets', () => {
    assert.deepEqual(runtimeCatalog, catalog);
    const fallback = presentationAssets(R.books);
    const runtime = new Set(presentationAssets(R.adoptCatalog(runtimeCatalog)));
    for (const asset of fallback) assert.ok(runtime.has(asset), asset);
});

test('catalog box covers, book spines and disc faces resolve to the retained PNG closure', () => {
    const referenced = presentationAssets(runtimeCatalog.books);
    const filenames = referenced.map(asset => {
        assert.ok(R.safeAsset(asset) && /^shelf\/textures\/[A-Za-z0-9_-]+\.png$/.test(asset), 'texture path: ' + asset);
        return path.posix.basename(asset);
    });
    assert.equal(new Set(filenames).size, filenames.length, 'one texture per catalog cover, spine or disc face');
    const files = fs.readdirSync(textures, {withFileTypes: true});
    // The 2D cabinet texture is preserved alongside the catalog-backed artwork.
    assert.deepEqual(files.map(file => file.name).sort(), [...new Set([...filenames, retainedTexture])].sort());
    for (const file of files) {
        assert.ok(file.isFile(), 'regular texture file: ' + file.name);
        const bytes = fs.readFileSync(path.join(textures, file.name));
        assert.ok(bytes.length >= 45 && bytes.subarray(0, 8).equals(pngSignature), 'PNG signature: ' + file.name);
        assert.equal(bytes.readUInt32BE(8), 13, 'PNG IHDR length: ' + file.name);
        assert.equal(bytes.toString('ascii', 12, 16), 'IHDR', 'PNG IHDR: ' + file.name);
        assert.ok(bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0, 'PNG dimensions: ' + file.name);
        assert.ok(bytes.subarray(-pngEnd.length).equals(pngEnd), 'PNG IEND: ' + file.name);
    }
});

test('retired 3D runtime scripts, models and metadata are absent', () => {
    const retired = [
        'launcher/web/modules/bookshelf-shelf-scene.js',
        'launcher/web/modules/bookshelf-shelf-config.js',
        'launcher/web/modules/bookshelf/shelf',
        ...['v3.glb', 'scene.glb', 'config.json', 'v4-manifest.json', 'report.json', 'manifest.json']
            .map(file => 'launcher/web/assets/bookshelf/shelf/' + file)
    ];
    for (const file of retired) assert.equal(fs.lstatSync(path.join(root, file), {throwIfNoEntry: false}), undefined, file);
});

test('offline bookshelf source directories remain in the worktree', () => {
    for (const dir of ['bookshelf-v4', 'bookshelf-graybox', 'bookshelf-shelf-extract']) {
        assert.ok(fs.lstatSync(path.join(root, 'tools', dir)).isDirectory(), dir);
    }
});
