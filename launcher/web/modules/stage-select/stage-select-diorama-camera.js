import {bindMotion} from './atlas/stream.js';
import {cameraFor} from './atlas/assembly.js';
import * as THREE from '../../assets/stage-diorama/base-gate/vendor/three.module.js';

export const StageSelectPresentation = Object.freeze({
    selectionColor: 0xc8ff4c,
    selectionMix: 0.28,
    focusContextBlend: 0.5
});

// 相机与高亮只在输入/过渡时出帧；总览、上下文聚焦、主动近景与开发取景共用同一 Canvas。
export function createCameraView(config, root, camera, renderer, render, onChange, hooks = {}) {
    const minSpan=Number.isFinite(config.camera.minSpan) && config.camera.minSpan>0 ? config.camera.minSpan : 5;
    let width=1024, height=576, span=config.camera.horizontalSpan;
    let target=new THREE.Vector3(...config.camera.gltfTarget), motion=0, controls=null, disposed=false;
    let highlighted='', materials=[], focusId='', editGeneration=0, controlsPromise=null, editWanted=false, moveGeneration=0;
    const heldKeys=new Set(), walkKeys={KeyW:[0,1],ArrowUp:[0,1],KeyS:[0,-1],ArrowDown:[0,-1],KeyA:[-1,0],ArrowLeft:[-1,0],KeyD:[1,0],ArrowRight:[1,0]};
    let walkFrame=0, walkTime=0, fastWalk=false;
    let home={position:config.camera.gltfPosition, target:config.camera.gltfTarget, span};
    const selectionColor=new THREE.Color(StageSelectPresentation.selectionColor);
    const selectionVector=`vec3(${selectionColor.r},${selectionColor.g},${selectionColor.b})`;
    function stopWalk() { heldKeys.clear(); fastWalk=false; if(walkFrame)cancelAnimationFrame(walkFrame);walkFrame=0; }
    function stop() { moveGeneration++;if (motion) cancelAnimationFrame(motion); motion=0; stopWalk(); }
    function isTextInput(el) { return el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)); }
    function isTourControl(el) {
        return el && el.closest && !!el.closest('.stage-camera-editor');
    }
    function constrainPan() {
        if(!controls)return;
        const maxRadius=(config.camera.maxSpan || 240)*1.15;
        const dx=controls.target.x-home.target[0],dz=controls.target.z-home.target[2],length=Math.hypot(dx,dz);
        if(length<=maxRadius)return;
        const scale=maxRadius/length,x=home.target[0]+dx*scale,z=home.target[2]+dz*scale;
        camera.position.x+=x-controls.target.x;camera.position.z+=z-controls.target.z;
        controls.target.x=x;controls.target.z=z;
    }
    function walk(now) {
        walkFrame=0;
        if(disposed || !controls || !controls.enabled || !heldKeys.size || document.hidden || renderer.getContext().isContextLost()) {stopWalk();return;}
        const dt=Math.min(.05,Math.max(0,(now-walkTime)/1000));walkTime=now;
        let x=0,y=0;
        heldKeys.forEach(key=>{x+=walkKeys[key][0];y+=walkKeys[key][1];});
        if(x || y) {
            const forward=controls.target.clone().sub(camera.position);forward.y=0;forward.normalize();
            const right=forward.clone().cross(new THREE.Vector3(0,1,0));
            const delta=right.multiplyScalar(x).addScaledVector(forward,y).normalize().multiplyScalar(span/camera.zoom*.4*dt*(fastWalk?2.5:1));
            // 键盘和 OrbitControls 右键共用同一 XZ 边界，修正时保留观察偏移。
            camera.position.add(delta);controls.target.add(delta);constrainPan();controls.update();
        }
        walkFrame=requestAnimationFrame(walk);
    }
    function keyDown(e) {
        if(!controls || !controls.enabled || e.ctrlKey || e.metaKey || e.altKey || isTextInput(e.target))return;
        if(e.code.indexOf('Arrow')===0 && isTourControl(e.target))return;
        fastWalk=e.shiftKey;
        if(!walkKeys[e.code])return;
        e.preventDefault();e.stopPropagation();heldKeys.add(e.code);
        if(!walkFrame){walkTime=performance.now();walkFrame=requestAnimationFrame(walk);}
    }
    function keyUp(e) {
        fastWalk=e.shiftKey;
        if(!heldKeys.delete(e.code))return;
        e.preventDefault();e.stopPropagation();
        if(!heldKeys.size)stopWalk();
    }
    function focusInput(e) { if(isTextInput(e.target)||isTourControl(e.target))stopWalk(); }
    document.addEventListener('keydown',keyDown,true);
    document.addEventListener('keyup',keyUp,true);
    document.addEventListener('focusin',focusInput);
    document.addEventListener('visibilitychange',stopWalk);
    window.addEventListener('blur',stopWalk);
    bindMotion(config,renderer,render,onChange,hooks,()=>[width,height]);
    function project() {
        camera.left=-span/2; camera.right=span/2; camera.top=span*height/width/2; camera.bottom=-camera.top;
        camera.lookAt(target); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true); config.artLayer?.(camera); config.artFrame?.(camera,span/camera.zoom);
    }
    function draw() { project(); render(); if (onChange) onChange(); }
    function resize(w,h) {
        width=Math.max(1,Math.round(w)); height=Math.max(1,Math.round(h));
        renderer.setSize(width,height,false); if(hooks.resize)hooks.resize(width,height); project();
    }
    // A quick click during the camera move must still return to the authored entrance.
    let focusDestination=null;
    config.artSnapshot=()=>motion&&focusId&&focusDestination?focusDestination:snapshot();
    config.artJump=(id,pose)=>{if(!disposed&&id===focusId)focus(id,pose,false);};
    function lowerBound(){
        return config.atlas?.way ? Math.min(minSpan, .78) : minSpan;
    }
    function snapshot() { return {position:camera.position.toArray(),target:target.toArray(),span:span/camera.zoom}; }
    function valid(value) {
        return value && ['position','target'].every(key=>Array.isArray(value[key]) && value[key].length===3 && value[key].every(n=>Number.isFinite(n) && Math.abs(n)<10000))
            && Number.isFinite(value.span) && value.span>=lowerBound() && value.span<=(config.camera.maxSpan || 240)
            && new THREE.Vector3(...value.position).distanceTo(new THREE.Vector3(...value.target))>1;
    }
    function move(value, animate) {
        if (!valid(value)) throw new Error('镜头预设无效');
        stop();const token=moveGeneration;
        if (controls) controls.enabled=false;
        const start=snapshot(), started=performance.now(); camera.zoom=1;
        const duration=animate && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 400 : 0;
        function tick(now) {
            motion=0; if (disposed || token!==moveGeneration) return;
            const t=duration ? Math.min(1,(now-started)/duration) : 1, blend=t*t*(3-2*t);
            camera.position.fromArray(start.position).lerp(new THREE.Vector3(...value.position),blend);
            target.fromArray(start.target).lerp(new THREE.Vector3(...value.target),blend);
            span=start.span+(value.span-start.span)*blend;
            if (renderer.getContext().isContextLost()) return;
            draw();
            if(disposed || token!==moveGeneration)return;
            if (t<1) motion=requestAnimationFrame(tick);
            else if(controls){
                controls.target.copy(target);controls.minZoom=span/(config.camera.maxSpan || 240);controls.maxZoom=span/lowerBound();
                controls.enabled=editWanted;if(editWanted)controls.update();
            }
        }
        tick(started);
    }
    function highlight(id) {
        if(!disposed)config.artFocus?.(id,focusId);
        if(hooks.highlight) { highlighted=id || ''; hooks.highlight(highlighted); return; }
        // A selected miniature keeps its original materials. Cloning them here
        // would also hide later texture upgrades on the selected building.
        if (focusId) id='';
        if (id===highlighted) return;
        materials.forEach(row=>{row.mesh.material=row.original; row.clones.forEach(m=>m.dispose());}); materials=[];
        highlighted=id || '';
        const pin=config.pins[id], building=pin && root.getObjectByName(pin.building);
        if (!building) return;
        building.traverse(mesh=>{
            if (!mesh.isMesh) return;
            const original=mesh.material;
            const clones=[].concat(original).map(base=>{
                const clone=base.clone();
                clone.onBeforeCompile=shader=>{
                    base.onBeforeCompile(shader);
                    shader.fragmentShader=shader.fragmentShader.replace('#include <dithering_fragment>',
                        `gl_FragColor.rgb=mix(gl_FragColor.rgb,${selectionVector},${focusId ? .025 : StageSelectPresentation.selectionMix});\n#include <dithering_fragment>`);
                };
                clone.customProgramCacheKey=()=>base.customProgramCacheKey()+(focusId?'-detail':'-selected');
                return clone;
            });
            materials.push({mesh,original,clones}); mesh.material=Array.isArray(original) ? clones : clones[0];
        });
    }
    function defaultFocus(id) {
        if(config.focusCameras && config.focusCameras[id])return config.focusCameras[id];
        const pin=config.pins[id], building=pin && root.getObjectByName(pin.building);
        if (!building) return home;
        const box=new THREE.Box3().setFromObject(building);
        const aim=box.getCenter(new THREE.Vector3());
        const direction=new THREE.Vector3(...home.position).sub(new THREE.Vector3(...home.target));
        direction.y*=0.78;
        direction.normalize();
        const position=aim.clone().addScaledVector(direction,90), probe=camera.clone();
        probe.position.copy(position);probe.lookAt(aim);probe.updateMatrixWorld(true);
        const projected=new THREE.Box3();
        for (const x of [box.min.x,box.max.x]) for (const y of [box.min.y,box.max.y]) for (const z of [box.min.z,box.max.z])
            projected.expandByPoint(new THREE.Vector3(x,y,z).applyMatrix4(probe.matrixWorldInverse));
        const size=projected.getSize(new THREE.Vector3()), center=projected.getCenter(new THREE.Vector3());
        const shift=new THREE.Vector3().setFromMatrixColumn(probe.matrixWorld,0).multiplyScalar(center.x)
            .addScaledVector(new THREE.Vector3().setFromMatrixColumn(probe.matrixWorld,1),center.y);
        aim.add(shift); position.add(shift);
        return {position:position.toArray(),target:aim.toArray(),
            span:Math.max(12,Math.min(120,Math.max(size.x,size.y*width/height)*1.16))};
    }
    function focusContext(id, base, animate=true) {
        focusId=id;highlight(id);
        const origin=valid(base)?base:snapshot();
        const destination=defaultFocus(id),blend=StageSelectPresentation.focusContextBlend;
        const close=cameraFor(id,config.artCameras,minSpan,config.camera.maxSpan||240);
        if(close&&valid(close)){focusDestination=close;move(close,animate);return;}
        focusDestination=null;
        const position=origin.position.map((value,index)=>value+(destination.position[index]-value)*blend);
        const target=origin.target.map((value,index)=>value+(destination.target[index]-value)*blend);
        const nextSpan=Math.max(minSpan,Math.min(config.camera.maxSpan||240,origin.span+(destination.span-origin.span)*blend));
        move({position:position,target:target,span:nextSpan},animate);
    }
    function focus(id,preset,animate=true) { focusId=id; highlight(id); move(preset || defaultFocus(id),animate); }
    function overview(preset,animate=true) { focusId=''; highlight(''); move(preset || home,animate); }
    // 以屏幕点 (px,py) 为支点缩放正交镜头：支点下的世界点在缩放前后保持同一屏幕位置。
    // 不改 focusId / 高亮，悬停高亮与三维拾取照常工作；返回 false 表示已到最小视野无需推近。
    function zoomAt(px, py, factor, animate=true) {
        const base=snapshot(), nextSpan=Math.max(minSpan, base.span/Math.max(1, factor)), k=base.span/nextSpan;
        if(!(k>1.001))return false;
        camera.updateMatrixWorld(true);
        const right=new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,0).normalize();
        const up=new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,1).normalize();
        const dx=(px/width-.5)*base.span, dy=(.5-py/height)*base.span*height/width, keep=1-1/k;
        const shift=right.multiplyScalar(dx*keep).addScaledVector(up,dy*keep);
        move({position:new THREE.Vector3(...base.position).add(shift).toArray(),target:new THREE.Vector3(...base.target).add(shift).toArray(),span:nextSpan},animate);
        return true;
    }
    async function edit(enabled) {
        const token=++editGeneration;editWanted=!!enabled;
        if (!enabled) { stop(); if (controls) controls.enabled=false; return; }
        stop();
        if (!controls) {
            if (!controlsPromise) controlsPromise=import('../../assets/stage-diorama/base-gate/vendor/OrbitControls.js');
            const {OrbitControls}=await controlsPromise;
            if (disposed || token!==editGeneration) return;
            controls=new OrbitControls(camera,renderer.domElement); controls.enableDamping=false;
            controls.minPolarAngle=.15; controls.maxPolarAngle=Math.PI/2-.08;
            controls.addEventListener('change',()=>{
                constrainPan();target.copy(controls.target); camera.updateMatrixWorld(true); config.artLayer?.(camera); config.artFrame?.(camera,span/camera.zoom); render(); if(onChange)onChange();
            });
        }
        controls.minZoom=span/(config.camera.maxSpan || 240); controls.maxZoom=span/lowerBound();
        controls.target.copy(target); controls.enabled=editWanted&&!motion; controls.update();
    }
    function pins() {
        const result={};
        Object.entries(config.pins).forEach(([id,pin])=>{
            const anchor=root.getObjectByName(pin.labelAnchor), p=anchor.getWorldPosition(new THREE.Vector3()).project(camera);
            result[id]=Object.assign({},pin,{x:(p.x*.5+.5)*width+(pin.screenOffset?.[0]||0),y:(-.5*p.y+.5)*height+(pin.screenOffset?.[1]||0),visible:p.z>=-1 && p.z<=1});
        });
        return result;
    }
    return {atlas:config.atlas,resize,focus,focusContext,defaultFocus,overview,zoomAt,edit,snapshot,valid,pins,stop,
        setOverview(value) { if(!valid(value))throw new Error('镜头预设无效');home=value; },
        hover(id) { if (!focusId && !motion && !(controls && controls.enabled)) {highlight(id);draw();} },
        dispose() {
            disposed=true;stop();config.artFinish?.();config.artStopVisits?.();if(controls)controls.dispose();highlight('');
            document.removeEventListener('keydown',keyDown,true);document.removeEventListener('keyup',keyUp,true);
            document.removeEventListener('focusin',focusInput);document.removeEventListener('visibilitychange',stopWalk);window.removeEventListener('blur',stopWalk);
        },
        stats() {return {moving:!!motion,editing:!!(controls&&controls.enabled),focusId,highlighted};}
    };
}
