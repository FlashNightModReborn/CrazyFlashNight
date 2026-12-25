import { shareMaps } from './pool.js';
import { stream } from './stream.js';
import { visits } from './visits.js';
import { rights } from './reader.js';
import * as T from '../../../assets/stage-diorama/base-gate/vendor/three.module.js';
import { GLTFLoader } from '../../../assets/stage-diorama/base-gate/vendor/GLTFLoader.js';
import { mergeGeometries } from '../../../assets/stage-diorama/base-gate/vendor/BufferGeometryUtils.js';

import { loadAtlas, loadModel, textureURL } from './transport.js';
import { release } from './stream.js';

export function cameraFor(id, cameras, spanMin, spanMax) {
    const camera = cameras?.[id];
    if (!camera) return null;
    return {
        position: camera.position.slice(),
        target: camera.target.slice(),
        span: Math.min(spanMax, Math.max(spanMin, camera.span))
    };
}

function clipMesh(o, cuts) {
    const g = o.geometry,
        v = g.attributes.position,
        old = g.index?.array;
    if (!v || !cuts.length) return;
    if (!g.boundingBox) g.computeBoundingBox();
    const { min: mn, max: mx } = g.boundingBox;
    cuts = cuts.filter(
        ([l, b, near, r, t, far]) => mx.x > l && mn.x < r && mx.y > b && mn.y < t && mx.z > near && mn.z < far
    );
    if (!cuts.length) return;
    let n = old ? old.length : v.count,
        keep = [],
        changed = false;
    for (let i = 0; i < n; i += 3) {
        const a = old ? old[i] : i,
            b = old ? old[i + 1] : i + 1,
            c = old ? old[i + 2] : i + 2;
        const X = (v.getX(a) + v.getX(b) + v.getX(c)) / 3,
            Y = (v.getY(a) + v.getY(b) + v.getY(c)) / 3,
            Z = (v.getZ(a) + v.getZ(b) + v.getZ(c)) / 3;
        const match = cuts.some(
            ([l, bottom, near, r, top, far]) =>
                X > l &&
                X < r &&
                Z > near &&
                Z < far &&
                Y > bottom &&
                Y < top &&
                Math.max(v.getX(a), v.getX(b), v.getX(c)) < r + 1.05 &&
                Math.min(v.getX(a), v.getX(b), v.getX(c)) > l - 1.05 &&
                Math.max(v.getZ(a), v.getZ(b), v.getZ(c)) < far + 1.05 &&
                Math.min(v.getZ(a), v.getZ(b), v.getZ(c)) > near - 1.05
        );
        if (!match) keep.push(a, b, c);
        else changed = true;
    }
    if (changed) {
        g.setIndex(new T.BufferAttribute(v.count > 65535 ? new Uint32Array(keep) : new Uint16Array(keep), 1));
    }
}
function groundShade(root, spec) {
    const nodes = spec.surface;
    if (!nodes) return;
    root.traverse((o) => {
        if (!o.isMesh || !nodes.includes(o.name)) return;
        o.visible = false;
        o.raycast = () => {};
    });
}
// Progressive indexing shares the vertex buffers. Remove only sub-pixel
// details from the wide shot. Keep profiles, lettering and pick surfaces.
function softenBeams(root) {
    const seen = new Set();
    root.traverse((o) => {
        if (!o.isMesh || o.userData.effect !== 'stageBeam') return;
        for (const m of [].concat(o.material)) {
            if (seen.has(m)) continue;
            seen.add(m);
            m.opacity *= 0.77;
            const old = m.onBeforeCompile;
            m.onBeforeCompile = function (sh, ...rest) {
                old.call(this, sh, ...rest);
                sh.vertexShader =
                    'varying vec3 beamPos;\nvarying vec3 beamNormal;\n' +
                    sh.vertexShader.replace(
                        '#include <project_vertex>',
                        '#include <project_vertex>\nbeamPos=(modelMatrix*vec4(transformed,1.)).xyz;beamNormal=normalize(normalMatrix*normal);'
                    );
                sh.fragmentShader =
                    'varying vec3 beamPos;\nvarying vec3 beamNormal;\n' +
                    sh.fragmentShader.replace(
                        '#include <opaque_fragment>',
                        [
                            'float rim=smoothstep(.025,.54,abs(beamNormal.z));',
                            'float spill=1.-smoothstep(52.,66.,beamPos.z);',
                            'diffuseColor.a*=mix(.43,1.,rim)*(.28+.72*spill);',
                            '#include <opaque_fragment>'
                        ].join('\n')
                    );
            };
            m.customProgramCacheKey = () => 'stage-beam-falloff';
            m.needsUpdate = true;
        }
    });
}
// Merge only the render copies belonging to a single landmark. Selection
// objects, removable roofs and shared instanced meshes keep their identities.
function packParts(obj) {
    const batches = new Map();
    for (const o of obj.children) {
        if (
            !o.isMesh ||
            o.isInstancedMesh ||
            o.children.length ||
            o.userData.section === 'overlay' ||
            Array.isArray(o.material)
        )
            continue;
        const key = o.material.uuid + ':' + (o.userData.cutaway || 'fixed');
        if (!batches.has(key)) batches.set(key, [[]]);
        const groups = batches.get(key),
            last = groups[groups.length - 1],
            count = o.geometry.attributes.position.count;
        if (last.length >= 128) groups.push([o]);
        else last.push(o);
    }
    for (const groups of batches.values())
        for (const group of groups) {
            if (group.length < 2) continue;
            const geometries = group.map((o) => {
                o.updateMatrix();
                return o.geometry.clone().applyMatrix4(o.matrix);
            });
            const g = mergeGeometries(geometries, false);
            for (const m of geometries) m.dispose();
            if (!g) continue;
            if (g.index?.array.BYTES_PER_ELEMENT === 4 && g.attributes.position.count < 65535)
                g.setIndex(new T.BufferAttribute(new Uint16Array(g.index.array), 1));
            const first = group[0],
                mesh = new T.Mesh(g, first.material);
            mesh.name = first.name + '_packed';
            mesh.userData = { ...first.userData };
            mesh.raycast = first.raycast;
            for (const old of group) {
                old.removeFromParent();
                old.geometry.dispose();
            }
            obj.add(mesh);
        }
}
function footmarks(root, sites) {
    const cues = [];
    for (const rec of sites) {
        if (!rec.cue) continue;
        const [x, h, z, w, d] = rec.cue;
        const points = [];
        for (const i of [-1, 1])
            for (const j of [-1, 1]) {
                const a = x + i * w * 0.5,
                    b = z + j * d * 0.5;
                points.push(a - i * w * 0.115, h, b, a, h, b, a, h, b, a, h, b - j * d * 0.125);
            }
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.Float32BufferAttribute(points, 3));
        const o = new T.LineSegments(
            g,
            new T.LineBasicMaterial({
                color: 0xffcf76,
                transparent: true,
                opacity: 0.88,
                depthTest: true,
                depthWrite: false
            })
        );
        o.visible = false;
        o.renderOrder = 10;
        o.raycast = () => {};
        root.add(o);
        cues.push([o, rec.ids]);
    }
    return (id) => {
        for (const [o, ids] of cues) o.visible = ids.includes(id);
    };
}
async function miniature(manifest, assembled, rec, background, signal) {
    const bytes = await loadModel(manifest, rec, background, signal);
    if (background && bytes.byteLength > 2000000)
        await (globalThis.scheduler?.yield?.() ?? new Promise((r) => setTimeout(r, 0)));
    signal?.throwIfAborted();
    const gltf = await new GLTFLoader().parseAsync(bytes, '');
    const render = gltf.scene;
    shareMaps(gltf, manifest.mapIds?.[rec.file], assembled);
    if (rec.instances) {
        if (background) await new Promise((r) => setTimeout(r, 0));
        render.updateMatrixWorld(true);
        const batches = new Map();
        render.traverse((o) => {
            const id = o.userData.prefab;
            if (!o.isMesh || !id) return;
            if (!batches.has(id)) batches.set(id, []);
            batches.get(id).push(o);
        });
        let since = performance.now();
        for (const [key, parts] of batches) {
            if (background && performance.now() - since > 6) {
                await new Promise((r) => setTimeout(r, 0));
                since = performance.now();
            }
            if (parts.length < 2) continue;
            const first = parts[0];
            const packed = new T.InstancedMesh(first.geometry, first.material, parts.length);
            packed.name = key;
            packed.userData = { ...first.userData };
            parts.forEach((o, i) => {
                packed.setMatrixAt(i, o.matrixWorld);
                o.removeFromParent();
            });
            packed.instanceMatrix.needsUpdate = true;
            packed.computeBoundingBox();
            packed.computeBoundingSphere();
            render.add(packed);
        }
    }

    return render;
}
function blendDesertBase(root, sand) {
    const copies = new Map();
    root.traverse((o) => {
        if (!o.isMesh || (!o.name.startsWith('base__runtime_') && !/^environment__runtime_00[56]$/.test(o.name)))
            return;
        const orig = o.material;
        const land = /_(020|021|037)$/.test(o.name) || o.name.startsWith('environment__');
        const key = orig.uuid + Number(land);
        if (!copies.has(key)) {
            const m = orig.clone();
            m.onBeforeCompile = (sh) => {
                sh.uniforms.desertPaint = { value: sand };
                sh.vertexShader =
                    'varying vec3 baseP;\n' +
                    sh.vertexShader.replace(
                        '#include <project_vertex>',
                        '#include <project_vertex>\nbaseP=(modelMatrix*vec4(transformed,1.)).xyz;'
                    );
                const mod = [
                    'vec3 n=normalize(cross(dFdx(baseP),dFdy(baseP)));',
                    'float sun=clamp(dot(n,normalize(vec3(-.667,1.,.5))),-.66,1.);',
                    'float l=clamp((baseP.y-.20)*4.,0.,1.);',
                    'float rock=(sin(baseP.x*15.+baseP.z*6.)+sin(baseP.x*6.-baseP.z*21.))*.03;',
                    'vec2 d=abs((baseP.xz-vec2(-.225,.675))/vec2(3.275,2.875));',
                    'float edge=smoothstep(.64,.976,max(d.x,d.y)+rock);',
                    'vec3 wash=texture2D(desertPaint,(baseP.xz+vec2(95.,110.))/vec2(185.,175.)).rgb;',
                    land
                        ? 'outgoingLight=mix(outgoingLight*(.76+sun*.46)*vec3(1.15,1.045,.91),wash,edge);'
                        : 'outgoingLight=pow(max(outgoingLight,vec3(0.)),vec3(1.07))*(.88+sun*.67+.14*l)*vec3(1.15,1.045,.98);',
                    '#include <opaque_fragment>'
                ].join('\n');
                sh.fragmentShader =
                    'varying vec3 baseP;\nuniform sampler2D desertPaint;\n' +
                    sh.fragmentShader.replace('#include <opaque_fragment>', mod);
            };
            m.customProgramCacheKey = () => 'base-grade-' + land;
            copies.set(key, m);
        }
        o.material = copies.get(key);
    });
}
function blendApron(o, sand, rec) {
    const mat = o.material.clone(),
        g = o.geometry;
    o.material = mat;
    const attr = g.attributes.position,
        arr = new Float32Array(attr.count);
    const zones = {
        D8: [[-18.25, 18.25, -15.95, 15.95]],
        D4: [[-64, 64, -77, 77]],
        'D5-fort': [[-63.7, 63.7, -83, 83]],
        'D5-depot': [
            [-86, -31, -37, -1],
            [-32, 19, -26, 22],
            [-86, -33, 22, 77]
        ]
    }[rec.id];
    const ruin = { 'D6-ruins': [30.3, 14.2], 'D6-road': [19, 9.24], D7: [25, 19.8] }[rec.id];
    if (!zones && !ruin) return;
    for (let i = 0; i < arr.length; i++) {
        const x = attr.getX(i),
            y = -attr.getZ(i);
        arr[i] = ruin
            ? (1 - Math.pow(Math.pow(x / ruin[0], 4) + Math.pow(y / ruin[1], 4), 0.25)) * 18
            : Math.max(...zones.map(([l, r, b, t]) => Math.min(x - l, r - x, y - b, t - y)));
    }
    g.setAttribute('distanceEdge', new T.BufferAttribute(arr, 1));
    mat.onBeforeCompile = (sh) => {
        sh.uniforms.desertPaint = { value: sand };
        sh.vertexShader =
            'attribute float distanceEdge; varying float dustEdge; varying vec3 yardP;\n' +
            sh.vertexShader.replace(
                '#include <project_vertex>',
                '#include <project_vertex>\ndustEdge=distanceEdge;yardP=(modelMatrix*vec4(transformed,1.)).xyz;'
            );
        sh.fragmentShader =
            'varying float dustEdge; varying vec3 yardP; uniform sampler2D desertPaint;\n' +
            sh.fragmentShader.replace(
                '#include <opaque_fragment>',
                [
                    'vec2 p=yardP.xz;',
                    'vec3 dry=texture2D(desertPaint,(p+vec2(95.,110.))/vec2(185.,175.)).rgb;',
                    'float n=sin(p.x*30.+p.y*11.)*.27+cos(p.y*19.-p.x*6.)*.37+sin(p.x*9.-p.y*5.)*.39;',
                    'float fade=smoothstep(' +
                        (ruin ? '1.41,6.57' : rec.id === 'D8' ? '.18,3.6' : '.18,6.22') +
                        ',dustEdge+n);',
                    'outgoingLight=mix(dry,outgoingLight*(1.+.043*n),fade);',
                    '#include <opaque_fragment>'
                ].join('\n')
            );
    };
    mat.customProgramCacheKey = () => 'apron-' + rec.id;
}
function sandRoad(o, sand) {
    const g = o.geometry,
        p = g.attributes.position,
        ind = g.index.array;
    const ids = new Map(),
        edges = new Map(),
        edgesOf = [];
    for (let i = 0; i < p.count; i++) {
        const key = p.getX(i).toFixed(4) + ',' + p.getZ(i).toFixed(4);
        if (!ids.has(key)) ids.set(key, ids.size);
        edgesOf.push(ids.get(key));
    }
    const l = ids.size,
        open = new Set();
    for (let i = 0; i < ind.length; i += 3)
        for (let j = 0; j < 3; j++) {
            const u = edgesOf[ind[i + j]],
                v = edgesOf[ind[i + ((j + 1) % 3)]],
                key = Math.min(u, v) * l + Math.max(u, v);
            edges.set(key, (edges.get(key) || 0) + 1);
        }
    for (const [key, n] of edges)
        if (n === 1) {
            open.add(Math.floor(key / l));
            open.add(key % l);
        }
    g.setAttribute(
        'roadD',
        new T.Float32BufferAttribute(
            edgesOf.map((u) => (open.has(u) ? 0 : 1)),
            1
        )
    );
    const m = o.material.clone();
    o.material = m;
    m.onBeforeCompile = (sh) => {
        sh.uniforms.desertPaint = { value: sand };
        sh.vertexShader =
            'attribute float roadD;varying float trackD;varying vec3 roadP;\n' +
            sh.vertexShader.replace(
                '#include <project_vertex>',
                '#include <project_vertex>\ntrackD=roadD;roadP=(modelMatrix*vec4(transformed,1.)).xyz;'
            );
        sh.fragmentShader =
            'uniform sampler2D desertPaint;varying float trackD;varying vec3 roadP;\n' +
            sh.fragmentShader.replace(
                '#include <opaque_fragment>',
                [
                    'vec3 dry=texture2D(desertPaint,(roadP.xz+vec2(95.,110.))/vec2(185.,175.)).rgb;',
                    'float d=trackD+.042*sin(44.*roadP.x+19.*roadP.z)+.049*cos(73.*roadP.z-11.*roadP.x);',
                    'float rut=1.-smoothstep(.04,.21,abs(d-.54));',
                    'outgoingLight=mix(dry,mix(dry*.89,outgoingLight,.53)*(1.-.205*rut),smoothstep(.035,.51,d));',
                    '#include <opaque_fragment>'
                ].join('\n')
            );
    };
    m.customProgramCacheKey = () => 'desert-road-feather';
}
function blendCampEdges(o, sand) {
    const m = o.material.clone();
    o.material = m;
    m.onBeforeCompile = (sh) => {
        sh.uniforms.dunes = { value: sand };
        sh.vertexShader =
            'varying vec3 campP;\n' +
            sh.vertexShader.replace(
                '#include <project_vertex>',
                '#include <project_vertex>\ncampP=(modelMatrix*vec4(transformed,1.)).xyz;'
            );
        sh.fragmentShader =
            'varying vec3 campP;\nuniform sampler2D dunes;\n' +
            sh.fragmentShader.replace(
                '#include <opaque_fragment>',
                [
                    'vec2 local=(campP.xz-vec2(28.08,-12.07))/vec2(.975,.892);',
                    'float edge=smoothstep(.79,.961,length(local)+.035*sin(local.y*14.)*cos(local.x*20.));',
                    'vec3 wash=texture2D(dunes,(campP.xz+vec2(95.,110.))/vec2(185.,175.)).rgb;',
                    'outgoingLight=mix(outgoingLight,wash,edge);',
                    '#include <opaque_fragment>'
                ].join('\n')
            );
    };
    m.customProgramCacheKey = () => 'dune-skirt';
}
async function gradeOldTown(code, root, extras, earlyMaps) {
    if (!earlyMaps) return;
    const [map, pat] = await earlyMaps;
    extras.add(map);
    map.flipY = false;
    map.colorSpace = T.NoColorSpace;

    extras.add(pat);
    pat.colorSpace = T.NoColorSpace;
    pat.wrapS = pat.wrapT = T.RepeatWrapping;
    pat.anisotropy = 4;
    const done = new Set(),
        night = code === 'F',
        extent = night ? 138 : 50;
    root.traverse((o) => {
        if (!o.isMesh || o.userData.workshop || !o.visible || /Emissive|Window|Beam|Sign_/i.test(o.name)) return;
        for (const m of [].concat(o.material)) {
            if (done.has(m) || m.transparent) continue;
            done.add(m);
            const initial = m.onBeforeCompile,
                oldKey = m.customProgramCacheKey();
            m.townField = map;
            m.gritMap = pat;
            m.onBeforeCompile = function (sh, ...rest) {
                initial.call(this, sh, ...rest);
                sh.uniforms.lightfield = { value: map };
                sh.uniforms.aggregate = { value: pat };
                sh.vertexShader =
                    'varying vec3 townPosition;\n' +
                    sh.vertexShader.replace(
                        '#include <project_vertex>',
                        '#include <project_vertex>\ntownPosition=(modelMatrix*vec4(transformed,1.)).xyz;'
                    );
                const prefix =
                    'varying vec3 townPosition;\nuniform sampler2D lightfield;uniform sampler2D aggregate;\n';
                const patch = [
                    'vec2 mapUV=townPosition.xz/' + (2 * extent).toFixed(1) + '+.5;',
                    'vec3 field=texture2D(lightfield,mapUV).rgb;',
                    'float heightErr=abs(field.b*76.-12.-townPosition.y);',
                    'float validField=1.-smoothstep(.45,.50,max(abs(mapUV.x-.5),abs(mapUV.y-.5)));',
                    'vec3 worldN=normalize(cross(dFdx(townPosition),dFdy(townPosition)));',
                    'float flatness=abs(worldN.y);',
                    night ? 'vec3 pMet=townPosition;' : 'vec3 pMet=townPosition*4.8;',
                    'vec2 plate=flatness>.71?pMet.xz:vec2(dot(pMet.xz,normalize(abs(worldN.zx)+.00001)),pMet.y);',
                    'vec3 grit=texture2D(aggregate,plate/11.5).rgb;',
                    'vec3 grit2=texture2D(aggregate,mat2(.84,-.54,.54,.84)*plate/41.3).rgb;',
                    'float grain=(grit.r-.5)*.26+(grit.g-.5)*.44+(grit2.r-.5)*.39;',
                    'float nearP=(1.-smoothstep(.20,.54,length(fwidth(plate))))*smoothstep(.996,.99996,flatness);',
                    'vec2 slab=plate/vec2(2.37,1.44);',
                    'slab.x+=mod(floor(slab.y),2.)*.51;',
                    'vec2 jointDistance=min(fract(slab),1.-fract(slab));',
                    'float seam=1.-smoothstep(.004,.016+.5*fwidth(slab.y),min(jointDistance.x,jointDistance.y));',
                    night
                        ? 'float road=1.-smoothstep(.006,.015,abs(mod(townPosition.y+.5,2.)-.54));'
                        : 'float road=1.-smoothstep(.005,.012,abs(mod(townPosition.y+.35,.9)-.439));',
                    'float groundFactor=flatness*(1.-smoothstep(.03,.24,abs(fract(pMet.y*.5+.015)-.035)));',
                    'float skyline=1.-flatness;',
                    'float dust=clamp(.41+grit2.r*1.1-grit.r*.87,0.,1.);',
                    'float weather=1.+grain*(.57+flatness*.60)-grit.b*(.28+.58*flatness)-nearP*seam*(1.-road)*(.12+.16*flatness);',
                    'outgoingLight*=clamp(weather,.46,1.37);',
                    night
                        ? 'outgoingLight+=vec3(.004,.009,.017)*road*flatness*dust;'
                        : 'outgoingLight+=vec3(.023,.014,.009)*dust*dust*flatness;',
                    'outgoingLight*=mix(1.,.77+.35*grit2.r,skyline);',
                    'float w=validField*mix(.15,1.,flatness)*(1.-smoothstep(.3,3.0,heightErr));',
                    'float sd=mix(1.,field.r,w);',
                    'float wash=field.g*validField*(1.-smoothstep(.7,6.5,heightErr));',
                    night ? 'vec3 tint=vec3(.83,.95,1.23);' : 'vec3 tint=vec3(1.12,1.16,1.19);',
                    'outgoingLight=outgoingLight*tint*pow(sd,1.49)+vec3(.17,.083,.023)*wash*(1.+outgoingLight);',
                    night ? 'outgoingLight+=vec3(.0012,.002,.0041);' : 'outgoingLight+=vec3(.003,.0026,.0038);',
                    '#include <opaque_fragment>'
                ].join('\n');
                sh.fragmentShader = prefix + sh.fragmentShader.replace('#include <opaque_fragment>', patch);
            };
            m.customProgramCacheKey = () => oldKey + '-town-field-' + code;
            m.needsUpdate = true;
        }
    });
}
async function sandAndStage(code, root, extras, manifest) {
    const dim = { value: 0 },
        maps = new Set(),
        sand = code === 'D';
    const court = code === 'I';
    if (!sand && code !== 'F' && !court) return () => {};
    const texture = sand || court ? await new T.TextureLoader().loadAsync(textureURL(manifest, 'paving.png')) : null;
    if (texture) {
        extras.add(texture);
        texture.colorSpace = T.NoColorSpace;
        texture.wrapS = texture.wrapT = T.RepeatWrapping;
    }
    root.traverse((o) => {
        if (!o.isMesh || !o.visible) return;
        const isGround =
            o.userData.workshop === 'D2' ||
            o.name === 'Tarmac' ||
            o.userData.section === 'Camp_Sand' ||
            /^environment__runtime_00[0234]$/.test(o.name);
        if (sand && !isGround) return;
        if (!sand && o.userData.workshop && !['FStage', 'F5', 'IEdge', 'ILinks'].includes(o.userData.workshop)) return;
        if (court && /Emissive|Sign_Image/.test(o.name)) return;
        const apron = !!o.userData.workshop;
        for (const m of [].concat(o.material)) {
            if (maps.has(m)) continue;
            maps.add(m);
            const old = m.onBeforeCompile,
                key = m.customProgramCacheKey();
            m.onBeforeCompile = function (sh, ...rest) {
                old.call(this, sh, ...rest);
                sh.vertexShader =
                    'varying vec3 regionPos;\n' +
                    sh.vertexShader.replace(
                        '#include <project_vertex>',
                        '#include <project_vertex>\nregionPos=(modelMatrix*vec4(transformed,1.)).xyz;'
                    );
                sh.uniforms.regionDim = dim;
                if (sand || court) sh.uniforms.surfaceGrit = { value: texture };
                const code = sand
                    ? [
                          'vec2 pxy=regionPos.xz;',
                          'float grainA=texture2D(surfaceGrit,pxy*1.73).r-.5;',
                          'float grainB=texture2D(surfaceGrit,(pxy+vec2(.021,-.028))*3.03).g-.5;',
                          'float phase=(pxy.x+pxy.y*.33)*144.+sin(pxy.y*18.+pxy.x*14.)*2.88+grainA*1.97;',
                          'float detail=1.-smoothstep(.004,.035,length(fwidth(pxy)));',
                          'outgoingLight*=1.+(.32*grainA+.49*grainB+.022*sin(phase))*detail;',
                          'vec2 yard=pxy-vec2(43.,-35.);',
                          'float track=(1.-smoothstep(.004,.018,abs(abs(yard.y+.616)-.066)))*(1.-smoothstep(.71,.87,abs(yard.x)));',
                          'outgoingLight*=1.-track*(.095+.045*sin(yard.x*340.));'
                      ]
                    : court
                      ? [
                            'vec3 surfN=normalize(cross(dFdx(regionPos),dFdy(regionPos)));',
                            'vec2 panel=abs(surfN.y)>.61?regionPos.xz:vec2(dot(regionPos.xz,abs(surfN.zx)),regionPos.y);',
                            'vec3 gritI=texture2D(surfaceGrit,panel/11.22).rgb;',
                            'float tintI=1.+.23*(gritI.r-.5)+.39*(gritI.g-.5)-.30*gritI.b;',
                            apron
                                ? 'outgoingLight*=vec3(.97,.714,.504)*tintI;'
                                : 'outgoingLight*=vec3(.97,1.05,1.16)*tintI;'
                        ]
                      : [
                            'vec2 stageDist=abs(regionPos.xz-vec2(-44.,46.6));',
                            'float stageFade=(1.-smoothstep(16.2,19.1,stageDist.x))*(1.-smoothstep(6.0,8.3,stageDist.y));',
                            'outgoingLight=mix(outgoingLight,outgoingLight*vec3(.082,.105,.135),regionDim*stageFade);'
                        ];
                sh.fragmentShader =
                    'varying vec3 regionPos;uniform float regionDim;uniform sampler2D surfaceGrit;\n' +
                    sh.fragmentShader.replace(
                        '#include <opaque_fragment>',
                        code.join('\n') + '\n#include <opaque_fragment>'
                    );
            };
            m.customProgramCacheKey = () => key + '-region-' + code + '-' + apron;
            m.needsUpdate = true;
        }
    });
    return (id) => {
        dim.value = ['stage_10_9', 'stage_10_10'].includes(id) ? 1 : 0;
    };
}
function roomsAt(root, active, replacements, assembled) {
    const rooms = active.map((s, i) => [s, replacements[i]]).filter(([s]) => s.room);

    const min = { value: new T.Vector3(0, 99, 0) },
        max = { value: new T.Vector3(0, -99, 0) },
        projectCut = { value: 0 };
    const materials = new Set(),
        tag = new Set(rooms.map(([s]) => s.id)),
        desert = active.some((r) => r.id === 'D7'),
        school = active.some((r) => r.id === 'F1'),
        pit = { value: 0 };
    for (const [, obj] of rooms) obj.visible = false;
    root.traverse((o) => {
        if (!o.isMesh || !o.visible || tag.has(o.userData.workshop)) return;
        if (desert && o.userData.workshop !== 'D7' && !o.name.startsWith('base__runtime_')) return;
        for (const m of [].concat(o.material)) {
            if (materials.has(m)) continue;
            materials.add(m);
            const old = m.onBeforeCompile,
                key = m.customProgramCacheKey();
            m.onBeforeCompile = function (sh, ...rest) {
                old.call(this, sh, ...rest);
                sh.uniforms.artMin = min;
                sh.uniforms.artMax = max;
                sh.uniforms.cutProject = projectCut;
                sh.vertexShader =
                    'varying vec3 artCoord;\n' +
                    sh.vertexShader.replace(
                        '#include <project_vertex>',
                        [
                            '#include <project_vertex>',
                            'vec4 artTmp=vec4(transformed,1.);',
                            '#ifdef USE_INSTANCING',
                            'artTmp=instanceMatrix*artTmp;',
                            '#endif',
                            'artCoord=(modelMatrix*artTmp).xyz;'
                        ].join('\n')
                    );
                if (school) sh.uniforms.pit = pit;
                sh.fragmentShader =
                    (school ? 'uniform float pit; ' : '') +
                    'varying vec3 artCoord; uniform vec3 artMin; uniform vec3 artMax; uniform float cutProject;\n' +
                    sh.fragmentShader.replace(
                        '#include <clipping_planes_fragment>',
                        [
                            '#include <clipping_planes_fragment>',
                            school
                                ? 'if(pit>.5 && artCoord.y>9.1 && artCoord.x>-72.10 && artCoord.x< -57.99 && artCoord.z>-3.26 && artCoord.z<14.86)discard;'
                                : '',
                            'if(all(greaterThan(artCoord,artMin))&&all(lessThan(artCoord,artMax)))discard;',
                            'if(cutProject>.5 && artCoord.y>artMin.y){',
                            'vec2 behind=artCoord.xz-vec2(viewMatrix[0][2],viewMatrix[2][2])*(artCoord.y-artMin.y)/max(.05,viewMatrix[1][2]);',
                            'if(all(greaterThan(behind,artMin.xz-vec2(.13,min(3.75,cutProject))))&&all(lessThan(behind,artMax.xz+vec2(.13,cutProject))))discard;',
                            '}'
                        ].join('\n')
                    );
            };
            m.customProgramCacheKey = () => key + '-interior-cut';
            m.needsUpdate = true;
        }
    });
    return (id, view) => {
        pit.value = view?.id === 'workshop' ? 1 : 0;
        assembled.room = '';
        assembled.waitRoom = '';
        min.value.set(0, 99, 0);
        max.value.set(0, -99, 0);
        for (const [s, obj] of rooms) {
            obj.visible = false;
            if (!obj.visible) continue;
            // Keep the exterior intact until the cutaway can be shown on the same frame.
            if (s.lazy && !obj.children.length) {
                assembled.waitRoom = s.id;
                continue;
            }
            min.value.fromArray(s.room);
            max.value.fromArray(s.room, 3);
            assembled.room = s.id;
        }
        projectCut.value =
            view?.project ??
            { BNetwork: 1.33, FNet: 8.55, BTim: view?.id === 'railinside' ? 3.72 : 0.93, DSup: 0, DWork: 0 }[
                view?.cluster
            ] ??
            (view?.cluster ? 0.63 : 0);
        if (view?.clip && !view.section && view.id !== 'tent') {
            min.value.fromArray(view.clip);
            max.value.fromArray(view.clip, 3);
            assembled.room = view.id;
        }
    };
}
// One assembly per live scene. A late load from another district cannot rebind its camera or observation bar.
export async function installArt(code, root, config, signal, selection = null) {
    const manifest = await loadAtlas(signal);
    const assembled = (config.atlas = { ready: false });
    config.artCameras = { ...manifest.cameras, ...manifest.entry };
    const load = (rec, background = false, abort = signal) => miniature(manifest, assembled, rec, background, abort);
    assembled.warn = (id, error, retry) => config.reportDetail?.(id, error, retry || assembled.retryDetails);
    const sites = manifest.scenes[code] || [];
    const extras = new Set();
    config.artExtras = () => {
        for (const m of extras) m.dispose();
        extras.clear();
    };
    // Uncover only the recessed sewer in its dedicated inspection view. As
    // soon as the camera leaves that pose the entire original street returns.
    if (code === 'F' && sites.some((s) => s.id === 'F6')) {
        const materials = new Set();
        const goal = manifest.cameras.stage_10_15.position;
        root.traverse((o) => {
            if (o.isMesh && /P4_Static_|P8_Static_/.test(o.name)) materials.add(o.material);
        });
        for (const mat of materials) {
            const base = mat.onBeforeCompile;
            mat.onBeforeCompile = function (sh, ...rest) {
                base.call(this, sh, ...rest);
                sh.vertexShader =
                    'varying vec3 mWorld;\n' +
                    sh.vertexShader.replace(
                        '#include <project_vertex>',
                        '#include <project_vertex>\nmWorld=(modelMatrix*vec4(transformed,1.)).xyz;'
                    );
                sh.fragmentShader =
                    'varying vec3 mWorld;\n' +
                    sh.fragmentShader.replace(
                        '#include <clipping_planes_fragment>',
                        [
                            '#include <clipping_planes_fragment>',
                            'if(distance(cameraPosition,vec3(' +
                                goal.map((v) => v.toFixed(5)).join(',') +
                                ')) < 1.8 && mWorld.x > -36.17 && mWorld.x < -16.50 && mWorld.z > -19.42 && mWorld.z < -8.8 && mWorld.y > 8.01)discard;'
                        ].join('\n')
                    );
            };
            mat.customProgramCacheKey = () => 'recess-v1';
        }
    }
    const active = sites;
    if (!active.length) throw Error('Missing region ' + code);
    root.updateMatrixWorld(true);
    // Wait for every outstanding parse before disposing a failed group. No partial town is attached.
    const images = manifest.illumination[code] ? [manifest.illumination[code], 'paving.png'] : [];
    const results = await Promise.allSettled([
        ...active.map((r) => (r.lazy ? new T.Group() : load(r.overview ? { ...r, ...r.overview } : r))),
        ...images.map((p) => new T.TextureLoader().loadAsync(textureURL(manifest, p)))
    ]);
    const failed = results.find((r) => r.status === 'rejected');
    const replacements = results.slice(0, active.length).map((r) => r.value),
        vignettes = [];
    const earlyMaps = images.length ? results.slice(active.length).map((r) => r.value) : null;
    if (failed || signal?.aborted) {
        replacements.forEach(release);
        earlyMaps?.forEach((t) => t?.dispose());
        signal?.throwIfAborted();
        throw failed.reason;
    }
    if (code === 'D' && active.some((r) => r.id === 'DLinks')) {
        for (const name of ['base__runtime_022', 'base__runtime_034']) {
            const part = root.getObjectByName(name);
            if (part?.isMesh) clipMesh(part, [[1.941, 0.034, -1.061, 2.063, 0.14, -0.94]]);
        }
    }
    const duneTex = replacements[active.findIndex((r) => r.landscape)]?.children.find((o) => o.isMesh)?.material?.map;
    if (code === 'F') {
        softenBeams(root);
        let cuts = active.flatMap((o) => o.cut || []);
        root.traverse((o) => {
            if (!o.isMesh) return;
            clipMesh(o, cuts);
            // Some pavement and former wall footings share y=14. Draw the road first
            // so its material's asynchronous creation order can't decide depth ties.
            if (o.name === 'P4_RENDER_P4_Static_asphalt') o.renderOrder = -1;
            // P8 leaves a 98 m bronze strip suspended at the high retaining-wall
            // elevation directly above the sunken street. Remove only this trim.
            if (o.name === 'P4_RENDER_P4_Static_plain') {
                const g = o.geometry,
                    indices = g.index.array,
                    p = g.attributes.position,
                    keep = [];
                for (let i = 0; i < indices.length; i += 3) {
                    const f = [indices[i], indices[i + 1], indices[i + 2]];
                    if (
                        f.every(
                            (j) =>
                                p.getY(j) > 27.77 &&
                                p.getY(j) < 27.98 &&
                                p.getZ(j) > -30.04 &&
                                p.getZ(j) < -29.9 &&
                                (Math.abs(p.getX(j) + 76.8) < 0.01 || Math.abs(p.getX(j) - 21.6) < 0.01)
                        )
                    )
                        continue;
                    keep.push(...f);
                }
                if (keep.length !== indices.length) g.setIndex(new T.BufferAttribute(new indices.constructor(keep), 1));
            }
        });
    }
    if (code === 'B' && active.some((r) => r.id === 'B1')) {
        // Open the ground at the two station pits. Retain the road deck and overhead ring.
        const groundNames = [
            'Desert_Sand_Sea',
            'City_Ground',
            'City_Continuation_Ground',
            'City_Streets',
            'Connected_Street_Courts',
            'City_Ruin_Field'
        ];
        root.traverse((o) => {
            if (!o.isMesh || !groundNames.includes(o.name)) return;
            const source = o.material,
                copy = source.clone();
            copy.onBeforeCompile = (shader) => {
                source.onBeforeCompile(shader);
                shader.fragmentShader = shader.fragmentShader.replace(
                    'vec2 gridXY=',
                    [
                        'vec2 q=(vCityWorld.xz-vec2(24.788578,-23.391590))*vec2(4.0,-4.0);',
                        'if(vCityWorld.y<2.0 && ((q.x>-33.75 && q.x<9.84 && q.y>-4.9 && q.y<3.8)||(q.x>-35.8&&q.x<-24.2&&q.y>-18.7&&q.y<-4.2)))discard;',
                        'vec2 gridXY='
                    ].join(' ')
                );
            };
            copy.customProgramCacheKey = () => 'station-cut-v1';
            o.material = copy;
        });
    }
    if (code === 'B' && active.some((r) => r.id === 'B5')) {
        // The old line wall spans the new inspection shed and its access lane.
        const partition = root.getObjectByName('Shared_Old_Street_Walls');
        if (partition?.isMesh)
            clipMesh(partition, [
                [-12.88, 0.88, 0.18, -5.32, 2.48, 1.15],
                [-20.12, 0.88, 1.32, -17.24, 2.64, 1.93]
            ]);
    }
    function prepare(rec, obj, mount = false) {
        if (rec.skyline)
            for (const part of obj.children) {
                const [ox, x, y, z, k] = rec.skyline[part.userData.section];
                part.scale.setScalar(k);
                part.rotation.y = 0.1;
                part.position.set(x - ox * k * Math.cos(0.1), y, z + ox * k * Math.sin(0.1));
            }
        if (rec.halls)
            for (const part of obj.children) {
                const [ox, x, y, z] = rec.halls[part.userData.section];
                part.position.set(x - ox, y, z);
            }
        if (rec.rock) {
            for (const part of [...obj.children]) {
                if (part.userData.section === 'band') part.position.y += 1.625;
                if (part.userData.section === 'rig') {
                    const copy = part.clone();
                    copy.position.x = -30.65;
                    part.position.x += 0.65;
                    obj.add(copy);
                }
            }
        }
        if (mount) {
            obj.position.fromArray(rec.origin);
            obj.scale.setScalar(rec.scale || 1);
        }
        if (mount && rec.yaw) obj.rotation.y = (rec.yaw * Math.PI) / 180;

        obj.traverse((o) => {
            if (!o.isMesh) return;
            o.userData.workshop = rec.id;
            if (code === 'D' && duneTex && o.name === 'Tarmac') blendApron(o, duneTex, rec);
            if (code === 'D' && duneTex && o.userData.section === 'Camp_Sand' && rec.id !== 'D1')
                blendApron(o, duneTex, rec);
            if (rec.id === 'D1' && duneTex && o.userData.section === 'Camp_Sand') blendCampEdges(o, duneTex);
            if (rec.cutaway?.includes(o.userData.section)) o.userData.cutaway = 'bar';
            if (rec.grade) {
                const v = o.geometry.attributes.position;
                for (let i = 0; i < v.count; i++)
                    v.setY(i, v.getY(i) + v.getX(i) * rec.grade[0] - v.getZ(i) * rec.grade[1]);
                v.needsUpdate = true;
                o.geometry.computeBoundingSphere();
                o.geometry.computeBoundingBox();
            }
            if (rec.keepOwner) o.userData.placeId = rec.keepOwner;
            if (rec.hideSub) o.userData.submapIndex = rec.hideSub;
            if (o.material?.map) o.material.map.anisotropy = 4;
            if (o.material?.transparent) o.material.depthWrite = false;
            if (code === 'I' || code === 'D' || rec.room || !rec.ids.length || o.userData.section === 'overlay')
                o.raycast = () => {};
        });
        if (!rec.story && rec.id !== 'B5' && !rec.instances && rec.id !== 'FStage') packParts(obj);
    }
    for (let k = 0; k < active.length; k++) {
        const rec = active[k],
            obj = replacements[k];
        const parent = rec.parent ? root.getObjectByName(rec.parent) : root;
        if (!parent) throw Error('Missing building ' + rec.parent);
        if (rec.landscape) {
            const desert = obj.children.find((o) => o.isMesh).material;
            blendDesertBase(root, desert.map);
            const roads = root.getObjectByName('environment__runtime_000');
            if (roads?.geometry.index) sandRoad(roads, desert.map);
            root.traverse((o) => {
                if (!o.isMesh || !/^environment__runtime_00[234]$/.test(o.name)) return;
                const v = o.geometry.attributes.position,
                    uv = new Float32Array(v.count * 2);
                for (let i = 0; i < v.count; i++) {
                    uv[2 * i] = (v.getX(i) + 95) / 185;
                    uv[2 * i + 1] = (v.getZ(i) + 110) / 175;
                }
                o.geometry.setAttribute('uv', new T.BufferAttribute(uv, 2));
                o.material = desert;
            });
        }
        if (rec.parent || rec.hideOwner) {
            parent.traverse((o) => {
                if (
                    !o.isMesh ||
                    o.userData.workshop ||
                    (rec.hideOwner &&
                        (o.userData.placeId !== rec.hideOwner ||
                            (rec.hideSub && o.userData.submapIndex !== rec.hideSub)))
                )
                    return;
                o.visible = false;
                if (code !== 'D') o.raycast = () => {};
            });
        }
        if (rec.removeNodes)
            for (const name of rec.removeNodes) {
                const old = root.getObjectByName(name);
                if (!old) throw Error('Missing donor ' + name);
                old.visible = false;
                old.raycast = () => {};
            }
        if (rec.hideUnits && selection)
            selection.traverse((o) => {
                if (o.isMesh && rec.hideUnits.includes(o.userData.buildingId)) o.userData.replaced = true;
            });
        groundShade(root, rec);
        obj.name = 'Miniature_' + rec.id;
        prepare(rec, obj, true);
        if (rec.story) {
            obj.visible = false;
            vignettes.push([obj, rec.story]);
        }
        parent.add(obj);
    }
    await gradeOldTown(code, root, extras, earlyMaps);
    const setRoom = roomsAt(root, active, replacements, assembled);
    const setEnvironment = await sandAndStage(code, root, extras, manifest);
    signal?.throwIfAborted();
    const change = visits(code, root, config, manifest, assembled, load);
    const centre = [];
    if (code === 'D')
        root.traverse((o) => {
            if (o.userData.workshop !== 'D8' || o.userData.section !== 'olivetent' || !o.isInstancedMesh) return;
            for (let i = 0; i < o.count; i++) {
                const a = new T.Matrix4();
                o.getMatrixAt(i, a);
                if (Math.abs(a.elements[12]) < 0.05 && Math.abs(a.elements[14] - 3.22) < 0.05) centre.push([o, i, a]);
            }
        });
    let inside = false;
    const episodes = active.map((r, i) => [r, replacements[i]]).filter(([s]) => s.episode);
    for (const [, o] of episodes) o.visible = false;
    const cues = footmarks(root, active);
    const moment = [];
    root.traverse((o) => {
        if (o.userData?.section === 'field_truck') {
            moment.push(o);
            o.visible = false;
        }
    });
    const program = [];
    if (code === 'F')
        root.traverse((o) => {
            if (
                o.isMesh &&
                ((o.userData.workshop === 'FStage' && o.userData.section === 'diplomacy') ||
                    o.userData.effect === 'stageBeam' ||
                    (o.userData.workshop === 'FLinks' && o.userData.section === 'coach'))
            )
                program.push(o);
        });
    const pub = [];
    if (code === 'F')
        root.traverse((o) => {
            if (o.isMesh && o.userData.workshop === 'F9' && o.userData.cutaway === 'bar') pub.push(o);
        });
    let lastAction = '',
        lastFocus = '';
    config.artApply = () => config.artFocus(lastAction, lastFocus);
    config.artFocus = (id, focused) => {
        lastAction = id;
        lastFocus = focused;

        const action = focused && id === focused ? id : '';
        const view = change(action);
        const allow = rights(action);
        cues(!view && allow ? id : '');
        for (const roof of pub) roof.visible = action !== 'stage_10_12' || view?.id !== 'taproom';
        const tent = view?.id === 'tent';
        if (tent !== inside) {
            for (const [o, i, a] of centre) {
                o.setMatrixAt(i, tent ? a.clone().scale(new T.Vector3(0, 0, 0)) : a);
                o.instanceMatrix.needsUpdate = true;
            }
            inside = tent;
        }
        setRoom(action, view);
        setEnvironment(action);
        config.artActivate?.(action, allow, view?.id);
        config.artHint?.(focused ? '' : id || '');
        for (const mesh of moment) mesh.visible = action === 'stage_0_10' && allow > 0;
        assembled.eventVisible = [];
        for (const [s, o] of episodes) {
            o.visible = s.ids.includes(action) && allow >= (s.level || 2) && (!s.when || s.when === view?.id);
            if (o.visible) assembled.eventVisible.push(s.id);
        }
        for (const o of program) {
            if (o.userData.section === 'diplomacy') o.visible = allow > 0 && action === 'stage_10_11';
            if (o.userData.section === 'coach') {
                o.visible = !['stage_10_9', 'stage_10_10'].includes(action);
                if (o.isInstancedMesh) o.count = action === 'stage_10_11' ? 2 : 1;
            }
            if (o.userData.effect === 'stageBeam')
                o.visible = view?.id !== 'practice' && !['stage_10_9', 'stage_10_10'].includes(action);
        }
        for (const [obj, states] of vignettes) {
            const state = focused && id === focused && allow === 2 && states[id];
            obj.visible = !!state;
            if (!state) continue;
            const [x, y, z, k, style] = state;
            obj.position.set(x, y, z);
            obj.scale.setScalar(k);
            obj.traverse((o) => {
                if (!o.isMesh) return;
                const tag = o.userData.section;
                o.visible =
                    tag === 'loose'
                        ? style === 'empty'
                        : ['relay', 'indicator', 'harness'].includes(tag)
                          ? style === 'live'
                          : true;
            });
            obj.updateMatrixWorld(true);
        }
    };
    stream(code, root, config, active, replacements, load, prepare, assembled, manifest);
    root.updateMatrixWorld(true);
    assembled.ready = true;
}
