// The original images own sizing, transitions and loading. The event renderer
// is loaded separately the first time the story displays a local CG.
(() => {
  'use strict';
  const layer = document.getElementById('charLayer');
  const rigs = window.PandoraPortraitRigs;
  if (!layer || !rigs || window.PandoraPortraitMotion) return;

  const vertex = `#version 300 es
    in vec2 uv;
    in float relief;
    in vec3 before;
    uniform float progress;
    out vec2 oldTex;
    uniform float yaw;
    out vec2 tex;
    uniform vec2 stage, size, chin;
    uniform vec4 rect, shoulders;
    uniform vec4 motion; // breath, weight shift, roll, nod
    uniform vec3 follow; // delayed cloth, creature flag, clavicle lift
    void main() {
      tex = uv;
      oldTex = before.xy;
      vec2 mapped = mix(oldTex,uv,progress);
      vec2 p = mapped * size;
      vec2 center = (shoulders.xy + shoulders.zw)*.5;
      float halfSpan = max(.1*size.x,(shoulders.z-shoulders.x)*.5);
      float x = (p.x-center.x)/halfSpan;
      float clavicle = mix(shoulders.y,shoulders.w,clamp(.5+.5*x,0.,1.));
      float y = (p.y-clavicle)/size.y;
      float trunk = 1.-smoothstep(.01,.48,y);
      float rib = smoothstep(-.10,.06,y)*(1.-smoothstep(.06,.31,y));
      float shoulder = smoothstep(-.12,-.03,y)*(1.-smoothstep(.0,.24,y));
      // Stop head rotation at the neck. The previous full-width blend
      // made both shoulder tips move whenever the head tilted.
      float neckWidth = clamp((center.y-chin.y)*1.25,.13*size.y,.20*size.y);
      float head = (1.-smoothstep(chin.y, mix(clavicle,chin.y,.24),p.y))
                 * (1.-smoothstep(.52,1.16,abs(p.x-chin.x)/neckWidth)
                 * smoothstep(chin.y-.077*size.y,chin.y+.025*size.y,p.y));
      float edge = smoothstep(.50,1.16,abs(x));
      float breath = motion.x, sway = motion.y;
      // Shift weight around planted hips. Inhale lifts the clavicles and
      // expands the rib cage. Delay the outer fabric behind the torso.
      float lift=follow.z;
      vec2 delta = vec2(.0105*sway*trunk,-.0058*lift*trunk);
      delta.y -= .0025*shoulder*lift+.0051*rib*breath;
      delta.x += clamp(x,-1.,1.)*(.0024*shoulder*lift+.0063*rib*breath);
      delta.x += .008*(follow.x-sway)*edge*trunk*(1.-head);
      // Rotate above the neck as one rigid piece. Perspective gives the
      // front of the head a tiny amount of depth as the person inclines.
      vec2 neck = vec2(chin.x, mix(chin.y,center.y,.34));
      vec2 d = p-neck;
      float angle = motion.z;
      vec2 turned = mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*d;
      float nod = motion.w;
      float depth = .003*nod - turned.y/size.y*.014*nod;
      delta += head*((turned/(1.-depth)-d)/size.y+vec2(.0022*sway,.007*nod));
      // Project measured face depth around its vertical axis. Relief fades to
      // zero around the ears and chin. This never moves the collar or props.
      delta.x += head*mix(before.z,relief,progress)*sin(yaw)/size.y;
      if(follow.y>.5) delta = vec2(.0058*sway,-.008*breath)*(1.-smoothstep(.2,.88,mapped.y));
      // Leave the cut edge at the bottom exactly on the original baseline.
      vec2 screen = rect.xy + rect.zw*(mapped+delta*size.y/size);
      gl_Position = vec4(screen/stage*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
    }`;

  const fragment = scene => `#version 300 es
    precision highp float;
    ${scene?.declarations||`
      in vec2 oldTex;
      uniform float progress;
      uniform sampler2D previous;
      uniform vec4 oldCorners[2], oldLids[2], oldPupils;
      uniform vec2 oldEyes;
    `}
    in vec2 tex;
    out vec4 color;
    uniform sampler2D portrait;
    uniform vec2 size;
    uniform vec3 tint;
    uniform vec4 corners[2], lids[2], pupils;
    uniform float blink, gaze;

    // Keep the pupil still. Move the upper lash across it, sampling skin
    // above the lash line to cover the iris. Each eye has its own local axis.
    vec4 eyelid(sampler2D art, vec2 coord, vec4 base, vec4 ends, vec4 bounds, vec2 center, vec2 eyes) {
      vec2 v=ends.zw-ends.xy;
      float w=length(v);
      vec2 n=vec2(-v.y,v.x)/w;
      vec2 q=coord*size-ends.xy;
      float u=dot(q,v)/(w*w), y=dot(q,n)/w;
      if(u<-.12||u>1.12||abs(y)>.52) return base;
      float bulge=sqrt(max(0.,1.-pow(abs(u-.5)/.62,2.)));
      float top=min(-.09,dot(bounds.xy-ends.xy,n)/w)-.048;
      float low=max(.035,dot(bounds.zw-ends.xy,n)/w);
      // Keep both corners and the frame of any glasses fixed during a glance.
      float disk=length(coord*size-center)/w;
      float iris=(1.-smoothstep(.19,.36,disk))*smoothstep(.18,.83,bulge)*smoothstep(top*bulge,top*bulge+.08,y)
                *(1.-smoothstep(low*bulge-.055,low*bulge+.025,y));
      base=mix(base,textureLod(art,coord-vec2(eyes.y*w,0.)/size,0.),iris);
      if(eyes.x<=.001) return base;
      float seam=mix(top,low+.056,eyes.x)*bulge;
      float edge=smoothstep(0.,.56,bulge);
      float fade=smoothstep((top-.13)*bulge,top*bulge,y);
      float cover=(1.-smoothstep(seam-.025,seam+.025,y))*fade*edge;
      float skinY=(top-.06)*bulge+(y-seam)*.35;
      vec4 skin=textureLod(art,coord+(skinY-y)*n*w/size,1.);
      // Diffuse the original socket shadow over the newly covered skin.
      vec4 cheek=textureLod(art,coord+((low+.19)*bulge-y)*n*w/size,2.);
      skin.rgb=mix(skin.rgb,cheek.rgb,.42*bulge);
      vec4 lid=mix(base,skin,cover*smoothstep(.0,.28,eyes.x));
      float lash=1.-smoothstep(.012,.066,abs(y-seam));
      lid.rgb*=1.-.63*edge*lash*eyes.x;
      return lid;
    }
    void main() {
      vec4 c=texture(portrait,tex);
      if((blink>.001 || abs(gaze)>.0001) ${scene?'':'&& tex.y<.29'}) {
        c=eyelid(portrait,tex,c,corners[0],lids[0],pupils.xy,vec2(blink,gaze));
        c=eyelid(portrait,tex,c,corners[1],lids[1],pupils.zw,vec2(blink,gaze));
      }
      ${scene?.lighting||`
        // Composite premultiplied colors once on the moving facial mesh.
        if(progress<1.){
          vec4 old=texture(previous,oldTex);
          if((oldEyes.x>.001 || abs(oldEyes.y)>.0001) && oldTex.y<.29) {
            old=eyelid(previous,oldTex,old,oldCorners[0],oldLids[0],oldPupils.xy,oldEyes);
            old=eyelid(previous,oldTex,old,oldCorners[1],oldLids[1],oldPupils.zw,oldEyes);
          }
          c=mix(old,c,smoothstep(.09,.91,progress));
        }
      `}
      float luma=dot(c.rgb,vec3(.213,.715,.072));
      c.rgb=mix(vec3(luma),c.rgb,tint.y)*tint.x;
      color=c*tint.z;
    }`;

  // All expressions share the character's neutral coordinate system. The
  // measured offsets are in source pixels, with skipped runs for still areas.
  function expressionMap(key,grid,w,h) {
    const field=window.PandoraExpressionFlow;
    const encoded=field?.fields[key];
    if(!encoded)return grid;
    const {x,y}=field, stride=2*x.length;
    const packed=atob(encoded), offsets=new Int8Array(stride*y.length);
    let at=0;
    for(let j=0;j<packed.length;j+=2){
      const u=packed.charCodeAt(j), v=packed.charCodeAt(j+1);
      if(u===128)at+=2*v;
      else {offsets[at++]=u;offsets[at++]=v}
    }
    if(at!==offsets.length)throw Error('Invalid expression map');
    const result=new Float32Array(grid.length);
    let ix=0,iy=0;
    for(let i=0;i<grid.length;i+=2){
      const px=grid[i]*w,py=grid[i+1]*h;
      if(px===0)ix=0;
      while(ix<x.length-2 && px>x[ix+1])ix++;
      while(iy<y.length-2 && py>y[iy+1])iy++;
      const a=(px-x[ix])/(x[ix+1]-x[ix]),b=(py-y[iy])/(y[iy+1]-y[iy]);
      for(let k=0;k<2;k++){
        const j=iy*stride+ix*2+k;
        const delta=(1-b)*((1-a)*offsets[j]+a*offsets[j+2])+
          b*((1-a)*offsets[j+stride]+a*offsets[j+stride+2]);
        result[i+k]=grid[i+k]+delta/(k?h:w);
      }
    }
    return result;
  }

  function renderer(surface,scene=null) {
    const gl = surface.getContext('webgl2', {alpha:true, antialias:false, depth:false, premultipliedAlpha:true});
    if (!gl) return null;
    const program = gl.createProgram();
    for (const [type,source] of [[gl.VERTEX_SHADER,scene?.vertex||vertex],[gl.FRAGMENT_SHADER,fragment(scene)]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader,source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program,shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const loc = {};
    for (const key of ['motion','follow','rect','stage','size','chin','shoulders','tint','blink','gaze','corners','lids','yaw','pupils',
                       'progress','previous','oldCorners','oldLids','oldPupils','oldEyes'])
      loc[key] = gl.getUniformLocation(program,key);

    // Spend vertices around the face. All actors share the grid and indices.
    const grid=[], indices=[], cols=scene ? 96 : 112, rows=scene ? 108 : 110;
    for (let y=0;y<=rows;y++) for (let x=0;x<=cols;x++) {
      grid.push(x/cols, scene ? y/rows : y<64 ? .34*y/64 : .34+.66*(y-64)/(rows-64));
      if (x===cols || y===rows) continue;
      const a=y*(cols+1)+x, b=a+cols+1;
      indices.push(a,a+1,b, b,a+1,b+1);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(indices),gl.STATIC_DRAW);
    const uv = gl.getAttribLocation(program,'uv');
    gl.enableVertexAttribArray(uv);
    const before=gl.getAttribLocation(program,'before');
    if(!scene)gl.enableVertexAttribArray(before);
    const relief=gl.getAttribLocation(program,'relief');
    gl.enableVertexAttribArray(relief);
    const eventPass=scene?.bindScene(gl,program,grid);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
    return {
      prepare(data){ eventPass.prepare(data); },
      shape(r,face,key) {
        const coords=key?expressionMap(key,grid,r[0],r[1]):grid;
        const vertices=new Float32Array(grid.length/2*3);
        for(let i=0;i<coords.length;i+=2){
          const j=i/2*3;
          vertices[j]=coords[i];vertices[j+1]=coords[i+1];
        }
        if (face) {
          const [left,top,w,h,map]=face, bytes=atob(map);
          for (let i=0;i<coords.length/2;i++) {
            const u=(coords[2*i]*r[0]-left)*16/w, v=(coords[2*i+1]*r[1]-top)*18/h;
            if (u<=0 || u>=16 || v<=0 || v>=18) continue;
            const x=Math.floor(u), y=Math.floor(v), n=y*17+x;
            const row=j=>bytes.charCodeAt(j)*(1-u+x)+bytes.charCodeAt(j+1)*(u-x);
            vertices[3*i+2]=(row(n)*(1-v+y)+row(n+17)*(v-y))*w/(1.38*255);
          }
        }
        const shape=gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER,shape);
        gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);
        return shape;
      },
      upload(img) {
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D,texture);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);
        gl.generateMipmap(gl.TEXTURE_2D);
        if (gl.getError()!==gl.NO_ERROR) {
          gl.deleteTexture(texture);
          throw Error('Portrait texture unavailable');
        }
        return texture;
      },
      release(actor) {
        if(actor.texture) gl.deleteTexture(actor.texture);
        if(actor.shape) gl.deleteBuffer(actor.shape);
      },
      begin(w,h) {
        gl.viewport(0,0,surface.width,surface.height);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform2f(loc.stage,w,h);
      },
      draw(actor,rect,pose) {
        const r=actor.rig, human=r.length>=8;
        gl.bindTexture(gl.TEXTURE_2D,actor.texture);
        gl.bindBuffer(gl.ARRAY_BUFFER,actor.shape);
        gl.vertexAttribPointer(uv,2,gl.FLOAT,false,12,0);
        gl.vertexAttribPointer(relief,1,gl.FLOAT,false,12,8);
        const old=actor.from, t=old?actor.progress:1;
        if(!scene){
          gl.uniform1f(loc.progress,t);
          gl.uniform1i(loc.previous,old?1:0);
          if(old){
            gl.bindBuffer(gl.ARRAY_BUFFER,old.shape);
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D,old.texture);
            gl.activeTexture(gl.TEXTURE0);
            const open=old.rig.length===24;
            gl.uniform2f(loc.oldEyes,open?pose.blink:0,open?pose.gaze:0);
            if(open){
              gl.uniform4fv(loc.oldCorners,old.corners);
              gl.uniform4fv(loc.oldLids,old.lids);
              gl.uniform4fv(loc.oldPupils,old.pupils);
            }
          }
          gl.vertexAttribPointer(before,3,gl.FLOAT,false,12,0);
        }
        gl.uniform1f(loc.yaw,pose.yaw);
        gl.uniform2f(loc.size,r[0],r[1]);
        gl.uniform4fv(loc.rect,rect);
        gl.uniform3f(loc.tint,actor.light,actor.saturation,actor.alpha);
        if (human) {
          const point=i=>old?old.rig[i]*(1-t)+r[i]*t:r[i];
          gl.uniform2f(loc.chin,point(2),point(3));
          gl.uniform4f(loc.shoulders,point(4),point(5),point(6),point(7));
        }
        gl.uniform4f(loc.motion,pose.breath,pose.sway,pose.roll,pose.nod);
        gl.uniform3f(loc.follow,pose.cloth,human?0:1,pose.shoulder);
        gl.uniform1f(loc.blink,r.length===24?pose.blink:0);
        gl.uniform1f(loc.gaze,r.length===24?pose.gaze:0);
        if (r.length===24 && (pose.blink>0 || pose.gaze)) {
          gl.uniform4fv(loc.corners,actor.corners);
          gl.uniform4fv(loc.lids,actor.lids);
          gl.uniform4fv(loc.pupils,actor.pupils);
        }
        eventPass?.update(pose);
        gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0);
      }
    };
  }

  const tau = Math.PI*2;
  const clamp = x => Math.max(0,Math.min(1,x));
  const ease = t => .5-.5*Math.cos(Math.PI*clamp(t));
  function rhythm(id,now=time) {
    let seed = 1;
    for (const c of id) seed = (Math.imul(seed,31)+c.charCodeAt(0))>>>0;
    function next() {
      seed = (Math.imul(1664525,seed)+1013904223)>>>0;
      return seed/4294967296;
    }
    return {next,phase:next()*tau,period:3.95+next()*.96,blinkAt:now+1.05+next()*3.1,
      gaze:0, goal:0, yaw:0, turn:0, glanceAt:now+.65+next()*1.35, focus:null,
      release:0, closing:.079, opening:.137};
  }

  function attention(s,t,dt,focus) {
    // Brief fixations lead the slower head response. An interrupted glance
    // starts from the current direction, even while skipping through lines.
    if (s.focus!==focus) {
      if (s.focus!==null) s.glanceAt=t+.09+.14*s.next();
      s.focus=focus;
    }
    if (t>=s.glanceAt) {
      const direction=focus || (s.next()<.5?-1:1);
      s.goal=direction*(focus ? .044+.014*s.next() : .022+.020*s.next());
      s.release=t+.51+.94*s.next();
      s.glanceAt=s.release+1.18+s.next()*2.57;
    }
    if (t>s.release) s.goal=0;
    s.gaze+=(s.goal-s.gaze)*(1-Math.exp(-dt/.042));
    const lag=1-Math.exp(-dt/.39);
    s.turn+=(.66*s.gaze-s.turn)*lag;
    s.yaw+=(s.turn-s.yaw)*lag;
    const age=t-s.blinkAt;
    const blink=ease(age/s.closing)*(1-ease((age-s.closing-.023)/s.opening));
    if (age>s.closing+.023+s.opening) {
      s.blinkAt=t+(s.next()<.06 ? .15 : 2.42+s.next()*3.98);
      s.closing=.072+.023*s.next();
      s.opening=.128+.043*s.next();
    }
    return {blink,gaze:s.gaze-.36*s.yaw,yaw:s.yaw};
  }

  function sample(s,t,dt,img) {
    const quiet=img.classList.contains('silent');
    const emotion=img.dataset.emotion;
    // Start in a stable pose, not at zero with an abrupt ramp. The breath
    // clock belongs to the person and never restarts when dialogue advances.
    const effort=(emotion==='angry'||emotion==='pain') ? 1.08 : emotion==='sad' ? .85 : 1;
    const targetDepth=effort*(quiet ? .82 : .94);
    s.drive ??= targetDepth;
    s.drive+=(targetDepth-s.drive)*(1-Math.exp(-dt/1.2));
    const k=s.drive, phase=s.phase;
    const cycle=(t/s.period+phase/tau+.023*Math.sin(.71*t+phase))%1;
    const inhale=cycle<.40 ? ease(cycle/.40) : 1-ease((cycle-.40)/.55);
    const breath=(inhale-.44)*k*(1+.08*Math.sin(.91*t+phase));
    s.shoulder ??= breath;
    s.shoulder+=(breath-s.shoulder)*(1-Math.exp(-dt/.17));
    const sway=k*(.56*Math.sin(.62*t+phase)+.19*Math.sin(1.03*t+phase*2));
    s.cloth ??= sway;
    s.cloth+=(sway-s.cloth)*(1-Math.exp(-dt/.28));
    const focus=quiet ? (img===layer.firstElementChild ? 1 : -1) : 0;
    if (img.classList.contains('speaking') && s.generation!==window._typeGen) {
      s.generation=window._typeGen;
      if (t>s.release+.55) s.glanceAt=Math.min(s.glanceAt,t+.08+.14*s.next());
    }
    // A new typewriter line is not a physical cue to nod.
    const nod=k*.21*Math.sin(.83*t+phase);
    const roll=k*(.012*Math.sin(.66*t+phase*1.3)+.005*Math.sin(1.13*t+phase));
    return {breath,sway,cloth:s.cloth,shoulder:s.shoulder,nod,roll,...attention(s,t,dt,focus)};
  }

  const actors = new Map();
  const media = matchMedia('(prefers-reduced-motion: reduce)');
  const surface = document.createElement('canvas');
  surface.dataset.portraitMotion='';
  surface.setAttribute('aria-hidden','true');
  surface.style.cssText='position:absolute;pointer-events:none;bottom:0;left:50%;transform:translateX(-50%);height:100%;z-index:3';
  let gpu, frame=0, time=0, last=0, enabled=true, lost=false, needsPaint=false;
  const frameRoot=document.getElementById('appFrame');
  function remove(actor) {
    actor.img.style.clipPath=actor.clip;
    if (actor.from) gpu.release(actor.from);
    if (actor.texture) gpu.release(actor);
    actor.fallback?.cancel();
    actors.delete(actor.img);
  }
  function stop() {
    cancelAnimationFrame(frame);
    frame=last=0;
    for (const actor of actors.values()) remove(actor);
    if (surface.isConnected) surface.remove();
  }
  function canPlay() {
    return enabled && !media.matches && !document.hidden &&
      document.body.dataset.story==='hogwarts' &&
      !document.body.matches('.cg-active,.history-mode');
  }
  function fallback(actor) {
    // Some mobile WebViews disable WebGL. Individual transform properties
    // preserve the game's slide/zoom transform and keep the feet anchored.
    const k = actor.img.classList.contains('silent') ? .55 : 1;
    const {period,phase} = actor.clock;
    actor.fallback=actor.img.animate?.([
      {scale:'1 1',rotate:'0deg',easing:'ease-in-out'},
      {scale:(1+.003*k)+' '+(1+.008*k),rotate:(.22*k)+'deg',offset:.39,easing:'ease-in-out'},
      {scale:'1 1',rotate:'0deg'}
    ], {duration:period*1000,delay:-phase/tau*period*1000,iterations:Infinity});
  }
  const eventImage=document.getElementById('eventCG');
  let scenes,requested=false;
  function syncEvent(){
    if(!eventImage)return;
    // An opening CG can precede the first sprite that sets data-story.
    const story=document.body.dataset.story || (typeof STORY!=='undefined' && STORY?.id);
    const on=enabled&&!media.matches&&!document.hidden&&story==='hogwarts'&&
      document.body.matches('.cg-active:not(.history-mode)')&&
      eventImage.getAttribute('src')?.startsWith('sd_samples/cg/hogwarts/');
    if(scenes)return scenes.sync(!!on);
    if(!on||requested)return;
    requested=true;
    const build=document.querySelector('meta[name="pandora-build"]')?.content;
    const query=build?'?build='+encodeURIComponent(build):'';
    Promise.all([import('./event-motion.js'+query),import('./event-rigs.js'+query)]).then(([module,{events}])=>{
      scenes=module.mount(eventImage,renderer,rhythm,sample,events);
      syncEvent();
    }).catch(error=>{requested=false;console.warn('Event module unavailable',error)});
  }
  function start() {
    syncEvent();
    if (!canPlay()) return stop();
    const images = [...layer.querySelectorAll('img.char-sprite')];
    for (const a of actors.values()) if (!images.includes(a.img)) remove(a);
    for (const img of images) {
      if (!img.complete || !img.naturalWidth) continue;
      const key = img.getAttribute('src')?.match(/^sd_samples\/characters\/hogwarts\/([a-z0-9_/]+\.webp)$/)?.[1];
      const rig = rigs[key];
      const old=actors.get(img);
      if (old && old.rig===rig) { old.pending=false; continue; }
      if (!rig || img.naturalWidth!==rig[0] || img.naturalHeight!==rig[1]) {
        if(old)remove(old);
        continue;
      }
      const group=key.slice(0,key.lastIndexOf('/'));
      const transition=old?.texture && old.clipped && old.group===group &&
        old.rig.length>=8 && rig.length>=8 && old.rig[0]===rig[0] && old.rig[1]===rig[1];
      // Keep at most two textures. Rapid input shortens the current transition,
      // then uses the most recent decoded expression on this same element.
      if(transition && old.from){old.pending=true;continue}
      if(old && !transition)remove(old);
      if (gpu===undefined && !lost) {
        try { gpu=renderer(surface); }
        catch(error) { console.warn('Portrait renderer:',error); gpu=null; }
      }
      const actor={img,rig,group,clip:transition?old.clip:img.style.clipPath,clock:old?.clock||rhythm(img.id)};
      if (gpu && !lost) {
        try {
          const face=window.PandoraPortraitDepth?.[key];
          actor.shape=gpu.shape(rig,face,key);
          actor.pupils=face?.slice(5) || [0,0,0,0];
          actor.texture=gpu.upload(img);
          needsPaint=true;
          actor.corners=rig.slice(8,12).concat(rig.slice(16,20));
          actor.lids=rig.slice(12,16).concat(rig.slice(20,24));
        } catch(error) {
          gpu.release(actor);
          actor.texture=null;
          console.warn('Portrait fallback:',error);
        }
      }
      if (!actor.texture) {
        if(transition)remove(old);
        fallback(actor);
      }else if(transition){
        actor.clipped=true;
        actor.from=old;
        actor.elapsed=0;
        const distance=Math.hypot(rig[2]-old.rig[2],rig[3]-old.rig[3]);
        actor.duration=Math.min(.54,.32+.0025*distance);
      }
      actors.set(img,actor);
    }
    if (![...actors.values()].some(a=>a.texture)) {
      cancelAnimationFrame(frame);
      frame=last=0;
      if (surface.isConnected) surface.remove();
      return;
    }
    // Keep the two original photos as first/last children for speaker CSS.
    if (surface.previousElementSibling!==images[0]) images[0].after(surface);
    if (!frame) frame=requestAnimationFrame(paint);
  }
  function paint(now) {
    if (!canPlay() || !surface.isConnected) return stop();
    frame=requestAnimationFrame(paint);
    // A cached expression may arrive between two high-refresh frames.
    // Always composite the new texture before resuming frame throttling.
    if (!needsPaint && last && now-last<15) return;
    const dt=last?Math.min(.075,(now-last)/1000):.016;
    last=now;
    time+=dt;
    const box=layer.getBoundingClientRect();
    const w=frameRoot?.clientWidth || document.documentElement.clientWidth, h=box.height;
    if (!w||!h) return;
    const left=box.left+(box.width-w)*.5;
    const cast=[];
    for (const a of actors.values()) {
      if (!a.texture) continue;
      const style=getComputedStyle(a.img);
      a.alpha=style.visibility==='visible'?Number(style.opacity):0;
      a.z=Number(style.zIndex)||0;
      a.light=Number(style.filter.match(/brightness\(([.\d]+)\)/)?.[1]??1);
      a.saturation=Number(style.filter.match(/saturate\(([.\d]+)\)/)?.[1]??1);
      const b=a.img.getBoundingClientRect();
      const factor=Math.min(b.width/a.rig[0],b.height/a.rig[1]);
      const rw=a.rig[0]*factor, rh=a.rig[1]*factor;
      a.rect=[b.left+(b.width-rw)*.5-left,b.bottom-rh-box.top,rw,rh];
      cast.push(a);
    }
    const ratio=Math.min(window.devicePixelRatio||1,3);
    const width=Math.round(w*ratio),height=Math.round(h*ratio);
    if (surface.width!==width || surface.height!==height || !surface.style.width) {
      surface.width=width; surface.height=height;
      surface.style.width=w+'px';
    }
    gpu.begin(w,h);
    needsPaint=false;
    for (const a of cast.sort((a,b)=>a.z-b.z)) {
      if(a.from){
        a.progress=ease(a.elapsed/a.duration);
        a.elapsed+=dt*(a.pending?1.85:1);
        if(a.progress>=1){
          gpu.release(a.from);
          a.from=null;
          if(a.pending){a.pending=false;queueMicrotask(start)}
        }
      }
      gpu.draw(a,a.rect,sample(a.clock,time,dt,a.img));
      if (!a.clipped) {
        a.img.style.clipPath='inset(100%)';
        a.clipped=true;
      }
    }
  }
  surface.addEventListener('webglcontextlost',event=>{
    event.preventDefault();
    lost=true;
    stop();
    gpu=undefined;
    start();
  });
  surface.addEventListener('webglcontextrestored',()=>{ lost=false; stop(); start(); });
  const observer=new MutationObserver(start);
  observer.observe(layer,{childList:true});
  observer.observe(document.body,{attributes:true,attributeFilter:['class','data-story']});
  if(eventImage){
    observer.observe(eventImage,{attributes:true,attributeFilter:['src']});
    eventImage.addEventListener('load',syncEvent);
    eventImage.addEventListener('error',syncEvent);
  }
  layer.addEventListener('load',start,true);
  document.addEventListener('visibilitychange',start);
  media.addEventListener('change',start);
  window.PandoraPortraitMotion={
    setEnabled(value) { enabled=!!value; start(); }
  };
  start();
})();
