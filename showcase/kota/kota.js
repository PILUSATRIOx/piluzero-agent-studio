"use strict";

(() => {
  const canvas = document.getElementById("city");
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: true });
  if (!gl) throw new Error("WebGL2 tidak tersedia.");
  if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("EXT_color_buffer_float tidak tersedia.");

  const DPR_MAX = 1.5;
  const BUILDING_COUNT = 5200;
  const CAR_COUNT = 420;
  const RAIN_COUNT = 1100;
  let width = 1, height = 1, mouseX = 0, mouseY = 0;
  let sceneFbo, brightFbo, blurFbo;
  let sceneTex, brightTex, blurTex;
  let sceneDepth;
  let lastTime = performance.now();

  const VERT = `#version 300 es
  precision highp float;
  layout(location=0) in vec3 aPosition;
  layout(location=1) in vec3 aNormal;
  layout(location=2) in vec2 aUV;
  uniform mat4 uProjection, uView, uModel;
  uniform vec3 uCamera;
  out vec3 vWorld, vNormal;
  out vec2 vUV;
  void main() {
    vec4 world = uModel * vec4(aPosition, 1.0);
    vWorld = world.xyz;
    vNormal = mat3(uModel) * aNormal;
    vUV = aUV;
    gl_Position = uProjection * uView * world;
  }`;

  const BUILD_VERT = `#version 300 es
  precision highp float;
  layout(location=0) in vec3 aPosition;
  layout(location=1) in vec3 aNormal;
  layout(location=2) in vec2 aUV;
  layout(location=3) in vec4 aData;
  layout(location=4) in vec4 aData2;
  uniform mat4 uProjection, uView;
  out vec3 vLocal, vWorld, vNormal;
  out vec4 vData, vData2;
  void main() {
    vec3 p = aPosition * vec3(aData.z, aData.w, aData2.x) + vec3(aData.x, aData.w * .5, aData.y);
    vLocal = aPosition;
    vWorld = p;
    vNormal = aNormal;
    vData = aData; vData2 = aData2;
    gl_Position = uProjection * uView * vec4(p, 1.0);
  }`;

  const BUILD_FRAG = `#version 300 es
  precision highp float;
  in vec3 vLocal, vWorld, vNormal;
  in vec4 vData, vData2;
  uniform vec3 uCamera;
  uniform float uTime;
  out vec4 outColor;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
  void main() {
    vec3 n = normalize(vNormal);
    float side = 0.46 + 0.54 * max(0.0, dot(n, normalize(vec3(-.35,.72,.58))));
    vec3 base = mix(vec3(.016,.022,.065), vec3(.052,.036,.10), fract(vData2.y * 13.7));
    float facing = max(abs(n.x), abs(n.z));

    vec2 coords = n.x > .5 || n.x < -.5 ? vec2(vWorld.z, vWorld.y) : vec2(vWorld.x, vWorld.y);
    vec2 cell = floor(coords * vec2(1.15, 1.45) + vData2.y * 100.0);
    float r = hash(cell);

    float pulse = step(0.72, fract(uTime*0.032 + r*7.0));
    float lit = step(0.64, r + pulse*0.08);
    float windowMask = facing > 0.45 ? 1.0 : 0.16;

    vec2 inCell = fract(coords * vec2(1.15, 1.45) + vData2.y*100.0);
    float window = smoothstep(.07,.15,inCell.x)*smoothstep(.93,.82,inCell.x)
                 * smoothstep(.09,.18,inCell.y)*smoothstep(.91,.80,inCell.y);

    float warm = 1.0;
    float cyanTint = step(0.88, r);
    float magentaTint = step(0.955, r) - step(0.982, r);
    vec3 windowColor = vec3(1.0, .62, .20) * warm;
    if (cyanTint > .5) windowColor = vec3(.42,.82,.90) * 0.82;
    if (magentaTint > .5) windowColor = vec3(.78,.20,.66) * 0.86;

    vec3 color = base * side;
    color += windowColor * window * lit * 1.18 * windowMask;

    float neonBand = step(.972, fract(vData2.y*91.0)) * step(.66, vLocal.y) * step(vLocal.y,.72);
    neonBand *= step(.35, facing);
    vec3 neon = mix(vec3(.96,.12,.04), vec3(.06,.96,.80), step(.5, fract(vData2.y*17.0)));
    color += neon * neonBand * 2.8;

    if (n.y > .8) color += vec3(.035,.02,.095);

    float dist = length(vWorld.xz - uCamera.xz);
    float fog = smoothstep(180.0, 760.0, dist);
    vec3 fogColor = mix(vec3(.16,.05,.25), vec3(.70,.16,.08), clamp((vWorld.z+520.)/950.,0.,1.));
    color = mix(color, fogColor, fog*0.82);

    outColor = vec4(color,1.0);
  }`;

  const WORLD_FRAG = `#version 300 es
  precision highp float;
  in vec3 vWorld, vNormal; in vec2 vUV;
  uniform vec3 uCamera; uniform float uTime; uniform int uMode;
  out vec4 outColor;
  void main() {
    if (uMode == 1) {
      float roadMark = smoothstep(.45,.49, abs(fract(vWorld.z*.026)-.5));
      float lanes = (1.0-roadMark) * smoothstep(.45,.49,abs(fract(vWorld.x*.075)-.5));
      vec3 wet = vec3(.011,.007,.031) + vec3(.032,.012,.065)*pow(max(0., sin(vWorld.z*.012)),6.);
      wet += lanes * vec3(.28,.10,.045);
      float reflection = pow(max(0., 1.-length(vWorld.xz-uCamera.xz)/640.),2.);
      wet += vec3(.085,.013,.13)*reflection*(.42+.58*sin(vWorld.z*.042+uTime*.7));
      outColor=vec4(wet,1); return;
    }
    vec3 col = mix(vec3(.032,.012,.07),vec3(.22,.032,.11),smoothstep(-480.,480.,vWorld.z));
    outColor = vec4(col,1);
  }`;

  const SKY_VERT = `#version 300 es
  precision highp float;
  layout(location=0) in vec2 aPosition; out vec2 vUV;
  void main(){vUV=aPosition*.5+.5;gl_Position=vec4(aPosition,0,1);}`;
  const SKY_FRAG = `#version 300 es
  precision highp float;
  in vec2 vUV; uniform float uTime; uniform vec2 uResolution; out vec4 outColor;
  float noise(vec2 p){return fract(sin(dot(p,vec2(41.7,289.2)))*12983.13);}
  void main(){
    vec2 uv=vUV;
    vec3 col=mix(vec3(.010,.004,.038),vec3(.24,.052,.15),pow(1.-uv.y,1.25));
    col=mix(col,vec3(.86,.25,.08),pow(1.-uv.y,4.2)*.26);

    vec2 moonPos=vec2(.735,.685);
    float moon=length((uv-moonPos)*vec2(uResolution.x/uResolution.y,1.));
    col += vec3(1.0,.48,.30)*smoothstep(.26,.13,moon)*.62;
    col += vec3(1.0,.78,.50)*smoothstep(.086,.078,moon)*2.6;

    float clouds=sin(uv.x*18.+sin(uv.x*3.5)*3.2+uTime*.016+uv.y*13.)*.5+.5;
    clouds*=smoothstep(.30,.68,uv.y)*smoothstep(.96,.55,uv.y);
    col=mix(col,col*.44+vec3(.19,.03,.18),clouds*.19);
    col += vec3(.19,.08,.34)*pow(noise(floor(uv*uResolution/3.)),18.)*.18;
    outColor=vec4(col,1);
  }`;

  const LIGHT_VERT = `#version 300 es
  precision highp float;
  layout(location=0) in vec3 aPosition; layout(location=1) in vec4 aData;
  uniform mat4 uProjection,uView; uniform float uTime;
  out vec3 vColor; out float vAlpha;
  void main(){
    float phase=aData.w;
    float lane=aData.z;
    float z=mod(aData.y+uTime*(46.+lane*26.)+900.,1800.)-900.;
    float x=aData.x;
    vec3 p=vec3(x,.42,z);
    gl_Position=uProjection*uView*vec4(p,1);
    gl_PointSize=clamp(7.0+3400.0/gl_Position.w,7.,52.0);
    vColor=lane<.5?vec3(1.2,.12,.05):vec3(1.05,1.15,1.4);
    vAlpha=1.0;
  }`;
  const LIGHT_FRAG = `#version 300 es
  precision highp float; in vec3 vColor; in float vAlpha; out vec4 outColor;
  void main(){vec2 uv=gl_PointCoord-.5;uv.x*=6.;float d=length(uv);float a=smoothstep(.5,.08,d)*vAlpha;outColor=vec4(vColor*a*2.1,a);}`;

  const RAIN_VERT = `#version 300 es
  precision highp float;
  layout(location=0) in vec3 aPosition; layout(location=1) in float aSeed;
  uniform mat4 uProjection,uView; uniform float uTime;
  void main(){
    vec3 p=aPosition; p.y=mod(p.y-uTime*(18.+aSeed*11.),170.)-12.;
    p.x+=sin(uTime*.5+aSeed*33.)*.8;
    gl_Position=uProjection*uView*vec4(p,1); gl_PointSize=1.3;
  }`;
  const RAIN_FRAG = `#version 300 es
  precision highp float; out vec4 outColor;
  void main(){outColor=vec4(.50,.54,1.,.30);}`;

  const POST_FRAG = `#version 300 es
  precision highp float; in vec2 vUV; uniform sampler2D uScene,uBloom; uniform vec2 uTexel; uniform int uPass; out vec4 outColor;
  void main(){
    if(uPass==0){vec3 c=texture(uScene,vUV).rgb;float b=max(max(c.r,c.g),c.b);outColor=vec4(c*smoothstep(.46,1.05,b),1);return;}
    if(uPass==1){vec3 s=vec3(0);for(int i=-4;i<=4;i++){float w=1.-abs(float(i))/5.;s+=texture(uScene,vUV+vec2(float(i)*uTexel.x,0)).rgb*w;}outColor=vec4(s/5.,1);return;}
    if(uPass==2){vec3 s=vec3(0);for(int i=-4;i<=4;i++){float w=1.-abs(float(i))/5.;s+=texture(uScene,vUV+vec2(0,float(i)*uTexel.y)).rgb*w;}outColor=vec4(s/5.,1);return;}
    vec3 c=texture(uScene,vUV).rgb+texture(uBloom,vUV).rgb*1.25;
    c=1.-exp(-c*1.15); c=pow(c,vec3(.86)); outColor=vec4(c,1);
  }`;

  function program(vs, fs) {
    const compile = (type, src) => {
      const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      return sh;
    };
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }
  const pBuilding=program(BUILD_VERT,BUILD_FRAG), pWorld=program(VERT,WORLD_FRAG), pSky=program(SKY_VERT,SKY_FRAG);
  const pLight=program(LIGHT_VERT,LIGHT_FRAG), pRain=program(RAIN_VERT,RAIN_FRAG), pPost=program(SKY_VERT,POST_FRAG);

  function buffer(data, usage=gl.STATIC_DRAW) { const b=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,b); gl.bufferData(gl.ARRAY_BUFFER,data,usage); return b; }
  const cubeData = new Float32Array([
    -1,-1,-1,0,0,-1,0,0, 1,-1,-1,0,0,-1,1,0, 1,1,-1,0,0,-1,1,1, -1,1,-1,0,0,-1,0,1,
    1,-1,1,0,0,1,0,0,-1,-1,1,0,0,1,1,0,-1,1,1,0,0,1,1,1,1,1,1,0,0,1,0,1,
    -1,-1,1,-1,0,0,0,0,-1,-1,-1,-1,0,0,1,0,-1,1,-1,-1,0,0,1,1,-1,1,1,-1,0,0,0,1,
    1,-1,-1,1,0,0,0,0,1,-1,1,1,0,0,1,0,1,1,1,1,0,0,1,1,1,1,-1,1,0,0,0,1,
    -1,1,-1,0,1,0,0,0,1,1,-1,0,1,0,1,0,1,1,1,0,1,0,1,1,-1,1,1,0,1,0,0,1,
    -1,-1,1,0,-1,0,0,0,1,-1,1,0,-1,0,1,0,1,-1,-1,0,-1,0,1,1,-1,-1,-1,0,-1,0,0,1
  ]);
  const cubeBuf=buffer(cubeData);
  const quadBuf=buffer(new Float32Array([-1,-1,1,-1,-1,1,1,1]));
  function setupCube() {
    gl.bindBuffer(gl.ARRAY_BUFFER,cubeBuf);
    gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,32,0);
    gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,3,gl.FLOAT,false,32,12);
    gl.enableVertexAttribArray(2);gl.vertexAttribPointer(2,2,gl.FLOAT,false,32,24);
  }
  function mat4() { return new Float32Array(16); }
  function perspective(out,fovy,aspect,near,far){const f=1/Math.tan(fovy/2),nf=1/(near-far);out[0]=f/aspect;out[5]=f;out[10]=(far+near)*nf;out[11]=-1;out[14]=2*far*near*nf;return out;}
  function lookAt(out,e,c,u){
    let zx=e[0]-c[0],zy=e[1]-c[1],zz=e[2]-c[2],l=Math.hypot(zx,zy,zz);zx/=l;zy/=l;zz/=l;
    let xx=u[1]*zz-u[2]*zy,xy=u[2]*zx-u[0]*zz,xz=u[0]*zy-u[1]*zx;l=Math.hypot(xx,xy,xz);xx/=l;xy/=l;xz/=l;
    const yx=zy*xz-zz*xy,yy=zz*xx-zx*xz,yz=zx*xy-zy*xx;
    out.set([xx,yx,zx,0,xy,yy,zy,0,xz,yz,zz,0,-(xx*e[0]+xy*e[1]+xz*e[2]),-(yx*e[0]+yy*e[1]+yz*e[2]),-(zx*e[0]+zy*e[1]+zz*e[2]),1]);
    return out;
  }
  const projection=mat4(), view=mat4(), model=mat4(); model[0]=model[5]=model[10]=model[15]=1;

  const buildings=[];
  let seed=14321; const rand=()=>((seed=seed*16807%2147483647)/2147483647);
  for(let gx=-32;gx<32;gx++) for(let gz=-32;gz<32;gz++){
    const x=gx*11+(rand()-.5)*2, z=gz*11+(rand()-.5)*2;
    if(Math.abs(x)<13 || Math.abs(z)<13 || (Math.abs(x-82)<12 && Math.abs(z)<260)) continue;
    const d=Math.hypot(x,z), core=Math.max(0,1-d/420);
    let h=9+rand()*26+core*core*58;
    if(rand()>.988 && d<300) h=88+rand()*88;
    const w=2.2+rand()*3.1, dep=2.2+rand()*3.1;
    buildings.push(x,z,w,h,dep,rand(),h>82?1:0,rand());
  }
  const instanceBuf=buffer(new Float32Array(buildings));
  const buildingInstances=buildings.length/8;

  const carData=[];
  for(let i=0;i<CAR_COUNT;i++){
    const road = i % 6 < 3 ? [-10,-6,6,10][i%4] : (Math.floor(rand()*58)-29)*12;
    const along=rand()*1800-900;
    const lane=i%2;
    carData.push(road,along,lane,rand());
  }
  const carBuf=buffer(new Float32Array(carData));
  const rain=[];for(let i=0;i<RAIN_COUNT;i++)rain.push((rand()-.5)*1000,rand()*170,(rand()-.5)*1000,rand());
  const rainBuf=buffer(new Float32Array(rain));

  function tex(w,h){
    const t=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,t);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,w,h,0,gl.RGBA,gl.HALF_FLOAT,null);
    return t;
  }
  function makeFbo(w,h,depth=false){
    const f=gl.createFramebuffer(),t=tex(w,h);
    gl.bindFramebuffer(gl.FRAMEBUFFER,f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);
    let d=null;
    if(depth){
      d=gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER,d);
      gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,w,h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,d);
    }
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error("Framebuffer tidak lengkap.");
    }
    return {f,t,d};
  }
  function resize(){
    const d=Math.min(devicePixelRatio||1,DPR_MAX);
    width=Math.max(1,innerWidth*d|0);
    height=Math.max(1,innerHeight*d|0);
    canvas.width=width;
    canvas.height=height;
    if (sceneFbo) {
      gl.deleteRenderbuffer(sceneFbo.d);
      gl.deleteTexture(sceneFbo.t);
      gl.deleteFramebuffer(sceneFbo.f);
    }
    if (brightFbo) {
      gl.deleteTexture(brightFbo.t);
      gl.deleteFramebuffer(brightFbo.f);
    }
    if (blurFbo) {
      gl.deleteTexture(blurFbo.t);
      gl.deleteFramebuffer(blurFbo.f);
    }
    const sw=Math.max(1,width>>1),sh=Math.max(1,height>>1);
    sceneFbo=makeFbo(width,height,true);
    brightFbo=makeFbo(sw,sh);
    blurFbo=makeFbo(sw,sh);
    sceneTex=sceneFbo.t;brightTex=brightFbo.t;blurTex=blurFbo.t;
    perspective(projection,Math.PI/3.2,width/height,.3,1800);
  }
  addEventListener("resize",resize); resize();
  canvas.addEventListener("pointermove",e=>{mouseX=(e.clientX/innerWidth-.5);mouseY=(e.clientY/innerHeight-.5);});
  canvas.addEventListener("pointerleave",()=>{mouseX=mouseY=0;});

  function uni(p,n){return gl.getUniformLocation(p,n);}
  function setCamera(p, cam, target){
    gl.useProgram(p);
    gl.uniformMatrix4fv(uni(p,"uProjection"),false,projection);
    gl.uniformMatrix4fv(uni(p,"uView"),false,view);
    const q=uni(p,"uCamera");
    if(q) gl.uniform3fv(q,cam);
  }
  function drawQuad(){
    gl.bindBuffer(gl.ARRAY_BUFFER,quadBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
  }
  function render(time){
    const t=time*.001;
    const cycle=(t%46)/46, smooth=cycle*cycle*(3-2*cycle);
    const cam=[Math.sin(smooth*Math.PI*2)*14+mouseX*10, 150+smooth*40+mouseY*8, -520+smooth*560];
    const target=[mouseX*20, 78, cam[2]+420];
    lookAt(view,cam,target,[0,1,0]);

    gl.bindFramebuffer(gl.FRAMEBUFFER,sceneFbo.f);
    gl.viewport(0,0,width,height);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);
    gl.clearColor(.01,.003,.025,1);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);

    gl.disable(gl.DEPTH_TEST);
    gl.viewport(0,0,width,height);
    gl.useProgram(pSky);
    gl.uniform1f(uni(pSky,"uTime"),t);
    gl.uniform2f(uni(pSky,"uResolution"),width,height);
    drawQuad();
    gl.enable(gl.DEPTH_TEST);

    gl.viewport(0,0,width,height);
    gl.useProgram(pWorld);
    setCamera(pWorld,cam,target);
    gl.uniformMatrix4fv(uni(pWorld,"uModel"),false,model);
    setupCube();
    gl.uniform1i(uni(pWorld,"uMode"),0);
    gl.drawArrays(gl.TRIANGLES,0,36);

    model[0]=560; model[5]=.085; model[10]=1050; model[12]=0; model[13]=-.11; model[14]=0;
    gl.uniformMatrix4fv(uni(pWorld,"uModel"),false,model);
    gl.uniform1i(uni(pWorld,"uMode"),1);
    gl.drawArrays(gl.TRIANGLES,0,36);
    model[0]=model[5]=model[10]=model[15]=1;
    model[12]=model[13]=model[14]=0;

    gl.viewport(0,0,width,height);
    gl.useProgram(pBuilding);
    setCamera(pBuilding,cam,target);
    gl.uniform1f(uni(pBuilding,"uTime"),t);
    setupCube();
    gl.bindBuffer(gl.ARRAY_BUFFER,instanceBuf);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3,4,gl.FLOAT,false,32,0);
    gl.vertexAttribDivisor(3,1);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4,4,gl.FLOAT,false,32,16);
    gl.vertexAttribDivisor(4,1);
    gl.drawArraysInstanced(gl.TRIANGLES,0,36,buildingInstances);
    gl.vertexAttribDivisor(3,0);
    gl.vertexAttribDivisor(4,0);

    gl.viewport(0,0,width,height);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    gl.useProgram(pLight);
    setCamera(pLight,cam,target);
    gl.uniform1f(uni(pLight,"uTime"),t);
    gl.bindBuffer(gl.ARRAY_BUFFER,carBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0,3,gl.FLOAT,false,16,0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1,4,gl.FLOAT,false,16,0);
    gl.drawArrays(gl.POINTS,0,CAR_COUNT);

    gl.viewport(0,0,width,height);
    gl.useProgram(pRain);
    setCamera(pRain,cam,target);
    gl.uniform1f(uni(pRain,"uTime"),t);
    gl.bindBuffer(gl.ARRAY_BUFFER,rainBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0,3,gl.FLOAT,false,16,0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1,1,gl.FLOAT,false,16,12);
    gl.drawArrays(gl.POINTS,0,RAIN_COUNT);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    const post=(targetFbo,source,pass,texelX,texelY,bloom=null)=>{
      const tw=(pass!==3)?(width>>1):width;
      const th=(pass!==3)?(height>>1):height;
      gl.bindFramebuffer(gl.FRAMEBUFFER,targetFbo);
      gl.viewport(0,0,tw,th);
      gl.useProgram(pPost);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D,source);
      gl.uniform1i(uni(pPost,"uScene"),0);
      if(bloom){
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D,bloom);
        gl.uniform1i(uni(pPost,"uBloom"),1);
      }
      gl.uniform1i(uni(pPost,"uPass"),pass);
      gl.uniform2f(uni(pPost,"uTexel"),texelX,texelY);
      drawQuad();
    };
    const halfW=width>>1, halfH=height>>1;
    post(brightFbo.f,sceneTex,0,1/halfW,1/halfH);
    post(blurFbo.f,brightTex,1,2/halfW,0);
    post(brightFbo.f,blurTex,2,0,2/halfH);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.viewport(0,0,canvas.width,canvas.height);
    post(null,sceneTex,3,1/width,1/height,brightTex);
    requestAnimationFrame(render);
  }
  requestAnimationFrame(render);
})();