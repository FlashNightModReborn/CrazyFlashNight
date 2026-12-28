// Experimental same-canvas F5 basic visuals. Layout follows ShaderSources.h
// BulletShader in authored 1024 x 576 stage units. No grading, point lighting,
// sprite trails, actor occlusion, rays or F8 chain composition in this pass.
const vertex=`#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec4 placement;
layout(location=1) in vec4 transform;
uniform vec4 styles[102];
uniform vec3 camera;
out vec2 localPoint;
out vec2 uv;
flat out int styleBase;
flat out float opacity;
void main() {
  int n=gl_VertexID;
  styleBase=6*int(placement.x);
  opacity=clamp(transform.z*0.01,0.0,1.0);
  vec4 a=styles[styleBase],c=styles[styleBase+3];
  vec2 b=styles[styleBase+1].xy;
  vec2 lo=min(min(a.xy,a.zw),b),hi=max(max(a.xy,a.zw),b);
  vec2 pad=vec2(1.0);
  if(c.z>0.5) pad+=3.0*max(c.xy*0.5,vec2(0.25));
  vec2 q=vec2((n==1||n==2||n==4)?1.0:0.0,(n==2||n==4||n==5)?1.0:0.0);
  if(c.w>0.5) {
    vec4 rect=styles[styleBase+4];
    vec4 tex=styles[styleBase+5];
    localPoint=rect.xy+rect.zw*q;
    uv=mix(tex.xy,tex.zw,q);
  } else {
    localPoint=mix(lo-pad,hi+pad,q);
    uv=vec2(0.0);
  }
  vec2 pt=localPoint*transform.xy*0.01;
  float angle=radians(placement.w);
  float cs=cos(angle),sn=sin(angle);
  vec2 position=placement.yz+mat2(cs,sn,-sn,cs)*pt;
  vec2 screen=camera.xy+position*camera.z;
  gl_Position=vec4(screen.x/512.0-1.0,1.0-screen.y/288.0,0.0,1.0);
}`;
const fragment=`#version 300 es
precision highp float;
precision highp int;
uniform vec4 styles[102];
in vec2 localPoint;
in vec2 uv;
uniform sampler2D atlas;
flat in int styleBase;
flat in float opacity;
out vec4 rgba;
float segmentDistance(vec2 p,vec2 a,vec2 b) {
  vec2 ab=b-a;
  return length((p-a)-ab*clamp(dot(p-a,ab)/max(dot(ab,ab),0.000001),0.0,1.0));
}
float toEdge(vec2 p,vec2 a,vec2 b,vec2 c) {
  return min(segmentDistance(p,a,b),min(segmentDistance(p,b,c),segmentDistance(p,c,a)));
}
float side(vec2 u,vec2 v){return u.x*v.y-u.y*v.x;}
void main() {
  vec4 s0=styles[styleBase],s1=styles[styleBase+1],s2=styles[styleBase+2],s3=styles[styleBase+3];
  if (s3.w>0.5) {
    // Atlas uploaded as premultiplied RGBA. One mip level, linear filtering.
    rgba=textureLod(atlas,uv,0.0)*opacity;
    if(rgba.a<0.002) discard;
    return;
  }
  vec2 a=s0.xy,b=s0.zw,c=s1.xy,p=localPoint;
  vec3 d=vec3(side(b-a,p-a),side(c-b,p-b),side(a-c,p-c));
  bool inside=all(lessThanEqual(d,vec3(0.0)))||all(greaterThanEqual(d,vec3(0.0)));
  float dist=toEdge(p,a,b,c);
  float width=max(0.5,fwidth(dist));
  float core=1.0-smoothstep(-width,width,inside?-dist:dist);
  float halo=0.0;
  if(s3.z>0.5) {
    vec2 sigma=max(s3.xy*0.5,vec2(0.25));
    float falloff=toEdge(p/sigma,a/sigma,b/sigma,c/sigma);
    halo=0.35*exp(-0.5*falloff*falloff);
  }
  float alpha=opacity*clamp(core+(1.0-core)*halo,0.0,1.0);
  if(alpha<0.002) discard;
  vec3 color=mix(s2.yzw,vec3(s1.zw,s2.x),core);
  rgba=floor(vec4(color*alpha,alpha)*255.0+0.5)/255.0;
}`;

function need(v,k){if(!v)throw Error(k);}
function link(gl,vertex,fragment) {
  const program=gl.createProgram();
  need(program,'combat-program');
  const shaders=[];
  try {
    for(const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
      const shader=gl.createShader(type);
      need(shader,'combat-shader');
      shaders.push(shader);
      gl.shaderSource(shader,source);
      gl.compileShader(shader);
      need(gl.getShaderParameter(shader,gl.COMPILE_STATUS),type===gl.VERTEX_SHADER?'combat-vs':'combat-fs');
      gl.attachShader(program,shader);
    }
    gl.linkProgram(program);
    need(gl.getProgramParameter(program,gl.LINK_STATUS),'combat-link');
    return program;
  } catch(e) {
    gl.deleteProgram(program);
    throw e;
  } finally {
    for(const shader of shaders) gl.deleteShader(shader);
  }
}

const flags=['SCISSOR_TEST','CULL_FACE','DEPTH_TEST','STENCIL_TEST','RASTERIZER_DISCARD',
  'SAMPLE_ALPHA_TO_COVERAGE','SAMPLE_COVERAGE','DITHER','POLYGON_OFFSET_FILL','BLEND'];
const changes=['ARRAY_BUFFER_BINDING','CURRENT_PROGRAM','VERTEX_ARRAY_BINDING','DRAW_FRAMEBUFFER_BINDING','VIEWPORT',
  'COLOR_WRITEMASK','BLEND_EQUATION_RGB','BLEND_EQUATION_ALPHA','BLEND_SRC_RGB','BLEND_DST_RGB',
  'BLEND_SRC_ALPHA','BLEND_DST_ALPHA'];
const targetSlot=0;
function state(gl) {
  const result={};
  for(const flag of flags) result[flag]=gl.isEnabled(gl[flag]);
  for(const key of changes) result[key]=gl.getParameter(gl[key]);
  result.active=gl.getParameter(gl.ACTIVE_TEXTURE);
  try {
    gl.activeTexture(gl.TEXTURE0+targetSlot);
    result.texture=gl.getParameter(gl.TEXTURE_BINDING_2D);
    result.sampler=gl.getParameter(gl.SAMPLER_BINDING);
  } finally {
    gl.activeTexture(result.active);
  }
  return result;
}
function restore(gl,s) {
  gl.activeTexture(gl.TEXTURE0+targetSlot);
  gl.bindTexture(gl.TEXTURE_2D,s.texture);
  gl.bindSampler(targetSlot,s.sampler);
  gl.activeTexture(s.active);
  gl.useProgram(s.CURRENT_PROGRAM);
  gl.bindVertexArray(s.VERTEX_ARRAY_BINDING);
  gl.bindBuffer(gl.ARRAY_BUFFER,s.ARRAY_BUFFER_BINDING);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,s.DRAW_FRAMEBUFFER_BINDING);
  gl.viewport(...s.VIEWPORT);
  gl.colorMask(...s.COLOR_WRITEMASK);
  gl.blendEquationSeparate(s.BLEND_EQUATION_RGB,s.BLEND_EQUATION_ALPHA);
  gl.blendFuncSeparate(s.BLEND_SRC_RGB,s.BLEND_DST_RGB,s.BLEND_SRC_ALPHA,s.BLEND_DST_ALPHA);
  for(const flag of flags) {
    if(s[flag]) gl.enable(gl[flag]);
    else gl.disable(gl[flag]);
  }
}

// The RenderView and this pass share the same context and backbuffer. Never
// patch WebGL methods or leave our VAO, texture, viewport or blend state set.
export function createPass(gl, {image, table}) {
  need(!gl.isContextLost() && !gl.getParameter(gl.TRANSFORM_FEEDBACK_ACTIVE), 'context');
  const saved=state(gl);
  let vertexArray, buffer, sprite, program, mapping;
  function close() {
    if (vertexArray) gl.deleteVertexArray(vertexArray);
    if (buffer) gl.deleteBuffer(buffer);
    if (sprite) gl.deleteTexture(sprite);
    if (program) gl.deleteProgram(program);
    vertexArray=buffer=sprite=program=null;
  }
  try {
    program=link(gl,vertex,fragment);
    vertexArray=gl.createVertexArray();
    buffer=gl.createBuffer();
    sprite=gl.createTexture();
    need(vertexArray&&buffer&&sprite,'allocation');
    const profile=gl.getUniformLocation(program,'styles[0]');
    const atlas=gl.getUniformLocation(program,'atlas');
    mapping=gl.getUniformLocation(program,'camera');
    need(profile&&atlas&&mapping,'uniforms');
    gl.useProgram(program);
    gl.uniform4fv(profile,table);
    gl.uniform1i(atlas,targetSlot);
    gl.bindVertexArray(vertexArray);
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,1024*32,gl.DYNAMIC_DRAW);
    for(let attr=0;attr<2;attr++) {
      gl.enableVertexAttribArray(attr);
      gl.vertexAttribPointer(attr,4,gl.FLOAT,false,32,attr*16);
      gl.vertexAttribDivisor(attr,1);
    }
    gl.activeTexture(gl.TEXTURE0+targetSlot);
    gl.bindTexture(gl.TEXTURE_2D,sprite);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    const pbo=gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING);
    const keys=[gl.UNPACK_ROW_LENGTH,gl.UNPACK_SKIP_PIXELS,gl.UNPACK_SKIP_ROWS];
    const unpack=keys.map(k=>gl.getParameter(k));
    try {
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER,null);
      for (const k of keys) gl.pixelStorei(k,0);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
    } finally {
      for(let i=0;i<keys.length;i++) gl.pixelStorei(keys[i],unpack[i]);
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER,pbo);
    }
  } catch (error) {
    close();
    throw error;
  } finally {
    restore(gl,saved);
  }
  return {
    close,
    draw({camera,items,count}) {
      need(program && count>0 && count<=1024 && items.length===count*8 &&
        !gl.isContextLost() && !gl.getParameter(gl.TRANSFORM_FEEDBACK_ACTIVE),'invalid-draw');
      const before=state(gl);
      try {
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,null);
        need(gl.getParameter(gl.DRAW_BUFFER0)===gl.BACK,'backbuffer');
        gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight);
        gl.colorMask(true,true,true,true);
        for(const flag of flags) if(flag!=='BLEND') gl.disable(gl[flag]);
        gl.enable(gl.BLEND);
        gl.blendEquationSeparate(gl.FUNC_ADD,gl.FUNC_ADD);
        gl.blendFuncSeparate(gl.ONE,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
        gl.activeTexture(gl.TEXTURE0+targetSlot);
        gl.bindSampler(targetSlot,null);
        gl.bindTexture(gl.TEXTURE_2D,sprite);
        gl.useProgram(program);
        gl.bindVertexArray(vertexArray);
        gl.uniform3fv(mapping,camera);
        gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
        gl.bufferSubData(gl.ARRAY_BUFFER,0,items);
        gl.drawArraysInstanced(gl.TRIANGLES,0,6,count);
      } finally {
        restore(gl,before);
      }
    }
  };
}
