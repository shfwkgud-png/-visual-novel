// Event art is lazy-loaded. Only measured sources participate.

const vertex=`#version 300 es
  in vec2 uv;
  in float relief;
  in vec4 weights;   // neck, rib, cloth, upper-body envelope
  in vec2 expansion;
  out vec2 tex;
  out float coverage;
  uniform vec2 stage, size;
  uniform vec4 rect, motion;
  uniform vec3 follow;
  uniform float yaw, clock;
  uniform vec2 pivot;
  uniform int effect;
  void main() {
    tex=uv;
    coverage=weights.w;
    vec2 p=uv*size;
    float unit=min(size.x,size.y);
    vec2 d=vec2(0.);
    if(effect<10) {
      vec2 arm=p-pivot;
      float turn=motion.z*weights.x;
      vec2 rotated=mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*arm;
      d+=rotated-arm;
      d.x+=relief*sin(yaw)*weights.x;
      d+=unit*motion.x*expansion*1.95;
      d.y-=unit*(.009*follow.z*weights.y+.0056*weights.x*follow.z);
      d.x+=unit*(.0072*motion.y*weights.x+.0046*follow.x*weights.z);
      if(effect==2) { // cloth and hair downstream of the rider
        d.y+=unit*weights.z*(.0065*sin(3.5*clock+uv.x*11.)+.0025*sin(5.7*clock+uv.y*9.));
      }
      if(effect==3) { // a dress settles after the turn
        d.x+=unit*weights.z*.010*sin(1.29*clock-uv.y*4.5);
      }
    } else {
      // The outline is transparent on these 19 story illustrations.
      float hem=smoothstep(.15,.90,uv.y);
      if(effect==11) { // flame around a fixed goblet
        float amount=1.-smoothstep(.04,.39,uv.y);
        d.x+=unit*.019*amount*sin(4.1*clock+uv.y*18.);
        d.y+=unit*.012*amount*cos(5.8*clock+uv.x*19.);
      } else if(effect==12) { // cloak
        d.x+=unit*.014*hem*sin(clock*1.43-uv.y*5.+uv.x*3.);
        d.y+=unit*.005*hem*sin(clock*1.17+uv.x*11.);
      } else if(effect==13) { // coiled basilisk: keep the coils down
        float neck=1.-smoothstep(.16,.63,uv.y);
        d+=unit*neck*vec2(.012*sin(clock*.84),-.005*motion.x);
      } else if(effect==14) { // dragon wing flexes outward from its joint
        float wing=smoothstep(.12,.44,uv.x)*(1.-smoothstep(.36,.62,uv.y));
        d.y+=unit*.012*wing*sin(clock*1.56+uv.x*1.8);
        d.y-=unit*.003*motion.x*smoothstep(.4,.6,uv.y);
      } else if(effect==15) { // tip of sorting hat
        d.x+=unit*.011*(1.-smoothstep(.22,.72,uv.y))*sin(clock*.98);
      } else if(effect==16) { // paper edges
        d.y+=unit*.005*sin(clock*1.12+uv.x*5.)*smoothstep(.22,.5,abs(uv.x-.5));
      } else if(effect==17) {
        d.y+=unit*.007*sin(clock*1.22);
      }
    }
    // No movement at the image rectangle edge, even for tightly cropped art.
    vec2 edge=min(uv,1.-uv);
    d*=smoothstep(0.,.046,min(edge.x,edge.y));
    vec2 screen=rect.xy+rect.zw*(p+d)/size;
    gl_Position=vec4(screen/stage*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
  }`;

const declarations=`
  precision highp int;
  uniform float clock;
  uniform int effect;
  in float coverage;
`;
const lighting=`
  if(effect>=10) {
    float a=tex.x+tex.y*.37;
    float sweep=exp(-130.*pow(abs(a-(.65+.85*sin(clock*.55))),2.));
    float strength=dot(c.rgb,vec3(.28,.55,.17));
    if(effect==11 && tex.y<.42) {
      c.rgb+=c.a*vec3(.12,.24,.3)*strength*(1.-smoothstep(.25,.42,tex.y))*
              (.48+.28*sin(clock*5.3+tex.x*25.)+.24*sin(clock*7.8-tex.y*12.));
    } else if(effect==17) {
      float radius=length(tex-.5);
      c.rgb+=vec3(.075,.09,.12)*strength*(.48+.48*sin(2.1*clock-radius*12.));
    } else if(effect==10||effect==16) {
      float reflection=.012*(1.+sin(1.42*clock+tex.y*4.5+tex.x*2.7));
      c.rgb+=vec3(1.,.92,.77)*strength*(reflection+sweep*(effect==10?.24:.075));
    }
    c.rgb=min(vec3(c.a),c.rgb);
  } else {
    float light=.55*sin(clock*1.28+tex.x*3.)+.45*sin(clock*2.3-tex.y*4.);
    c.rgb*=1.+.012*coverage*light;
  }`;

const props={
  goblet_of_fire:11,invisibility_cloak:12,basilisk:13,tri_horntail:14,
  sorting_hat:15,marauders_map:16,riddle_diary:16,prophecy_orb:17,
  philosophers_stone:17,resurrection_stone:17
};
function effectFor(id) {
  const [who,action]=id.split('/');
  if(who==='story') return props[action]??10;
  if(action==='flying') return 2;
  if(action==='dance') return 3;
  return 1;
}
function decodeMask(text) {
  if(!text) return null;
  const out=new Float32Array(65*81);
  let at=0;
  for(const byte of atob(text)){
    const b=byte.charCodeAt(0),end=at+1+(b>>4);
    out.fill((b&15)/15,at,end);
    at=end;
  }
  if(at!==out.length)throw Error('Invalid event mask');
  return out;
}
function smooth(a,b,x){
  const f=Math.max(0,Math.min(1,(x-a)/(b-a)));
  return f*f*(3-2*f);
}
function maskAt(mask,u,v){
  if(!mask)return 1;
  const x=Math.min(63.999,u*64), y=Math.min(79.999,v*80);
  const ix=Math.floor(x),iy=Math.floor(y),n=iy*65+ix;
  const row=i=>mask[i]*(1-x+ix)+mask[i+1]*(x-ix);
  return smooth(.25,.91,row(n)*(1-y+iy)+row(n+65)*(y-iy));
}

// Bake the support and movement weights once on image load. Distances in
// source pixels keep a lying subject independent of landscape/portrait crops.
function geometry(grid,entry) {
  const data=new Float32Array(grid.length*3);
  if(!entry.rig)return {data,pivot:[0,0]};
  const [w,h,cx,cy,lx,ly,rx,ry]=entry.rig;
  const mask=decodeMask(entry.mask), unit=Math.min(w,h);
  const floor=/\/floor_bend(_v2)?$/.test(entry.id);
  const standing=entry.id.includes('standing_bend')||entry.id.endsWith('floor_bend_bikini');
  const close=entry.id.endsWith('/hairline');
  const contact=entry.id.endsWith('/kiss_contact');
  const flying=entry.id.endsWith('/flying');
  const [ax,ay,bw,bh]=entry.depth||[.34*w,0,.35*w,.2*h];
  const faceX=ax+bw*.5,faceY=ay+bh*.46;
  const sx=(lx+rx)*.5,sy=(ly+ry)*.5;
  const span2=Math.max(1,(rx-lx)**2+(ry-ly)**2);
  const [hipA,hipB,...hands]=entry.anchors;
  const dx=close?0:(hipA[0]+hipB[0])*.5-sx, dy=close?unit:(hipA[1]+hipB[1])*.5-sy;
  const length=Math.max(.16*unit,Math.hypot(dx,dy));
  const ex=dx/length,ey=dy/length;
  const radius=Math.max(.105*unit,Math.min(.46*unit,Math.max(.61*Math.hypot(lx-rx,ly-ry),.89*bw)));
  for(let i=0;i<grid.length;i+=2){
    const u=grid[i],v=grid[i+1],x=u*w,y=v*h;
    const along=((x-sx)*ex+(y-sy)*ey)/length,side=((x-sx)*ey-(y-sy)*ex)/radius;
    const faceDist=Math.hypot((x-faceX)/bw,(y-faceY)/bh);
    const head=1-smooth(.32,.67,faceDist);
    const spine=smooth(-.27,.08,along)*(1-smooth(.20,.69,along));
    const rib=spine*(1-smooth(.58,1.18,Math.abs(side)));
    const foreground=maskAt(mask,u,v);
    let free=foreground;
    for(const [px,py] of hands) free*=smooth(.045,.136,Math.hypot(x-px,y-py)/unit);
    if(floor) free*=1-smooth(sy+.08*unit,sy+.19*unit,y);
    if(standing) free*=1-smooth(.32,.46,v);
    if(contact) free*=1-smooth(.58,.83,u);
    if(close) free*=1-smooth(.24,.35,Math.abs(u-.5));
    const sway=(close||contact) ? .28 : 1;
    const stiffness=(standing||floor) ? .84 : 1;
    const sleeve=smooth(.30,.78,Math.abs(side))*(1-smooth(.45,.82,along))*smooth(-.42,-.02,along);
    const slot=i*3;
    data[slot]=head*free*sway;
    data[slot+1]=close?0:free*stiffness*(1-.5*head)*rib;
    data[slot+2]=close?0:free*(1-head)*sleeve;
    if(flying){
      // Pin the cape along the line joining the shoulders. Wind reaches
      // full amplitude only on loose fabric away from the collar.
      const t=Math.max(0,Math.min(1,((x-lx)*(rx-lx)+(y-ly)*(ry-ly))/span2));
      const distance=Math.hypot(x-lx-t*(rx-lx),y-ly-t*(ry-ly));
      data[slot+2]*=smooth(.09,.25,distance/unit);
    }
    data[slot+3]=free*Math.max(head,rib,sleeve);
    const spread=.0029*data[slot+1]*Math.max(-1,Math.min(1,side));
    data[slot+4]=spread*ey;
    data[slot+5]=-spread*ex;
  }
  return {data,pivot:[cx,cy]};
}

function bindScene(gl,program,grid) {
  const buffer=gl.createBuffer();
  const loc=name=>gl.getUniformLocation(program,name);
  const timer=loc('clock'),effect=loc('effect'),pivot=loc('pivot');
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  for(const [name,n,offset] of [['weights',4,0],['expansion',2,16]]){
    const a=gl.getAttribLocation(program,name);
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a,n,gl.FLOAT,false,24,offset);
  }
  return {
    prepare(entry){
      const shape=geometry(grid,entry);
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.bufferData(gl.ARRAY_BUFFER,shape.data,gl.STATIC_DRAW);
      gl.uniform2fv(pivot,shape.pivot);
      gl.uniform1i(effect,effectFor(entry.id));
    },
    update(pose){ gl.uniform1f(timer,pose.clock); }
  };
}

// This canvas follows the original event image, including its fade, story
// padding and object-fit. The game still owns selection and scene timing.
export function mount(img,renderer,rhythm,sample,events) {
  const surface=document.createElement('canvas');
  surface.setAttribute('aria-hidden','true');
  surface.style.cssText='position:fixed;pointer-events:none;left:0;z-index:2';
  let gpu, actor, frame=0, time=0, last=0, active=false, lost=false;
  function stop(){
    cancelAnimationFrame(frame);
    frame=last=0;
    if(actor){
      img.style.clipPath=actor.clip;
      gpu.release(actor);
      actor=null;
    }
    surface.remove();
  }
  function sync(on){
    active=on;
    const src=img.getAttribute('src')||'';
    const key=src.match(/^sd_samples\/cg\/hogwarts\/([a-z0-9_/]+\.(?:webp|png))$/)?.[1];
    const entry=events[key];
    if(!on || lost || !entry || !img.complete || !img.naturalWidth ||
       img.currentSrc!==img.src || getComputedStyle(img).display==='none') return stop();
    if(actor?.key===key)return;
    stop();
    const r=entry.rig||entry.size;
    if(img.naturalWidth!==r[0]||img.naturalHeight!==r[1])return;
    try {
      if(gpu===undefined) gpu=renderer(surface,{vertex,declarations,lighting,bindScene});
      if(!gpu)return;
      actor={key,rig:r,light:1,saturation:1,alpha:1,clip:img.style.clipPath,
        clock:rhythm('event_'+entry.id.split('/')[0],time),pupils:entry.depth?.slice(5),
        corners:r.slice(8,12).concat(r.slice(16,20)),lids:r.slice(12,16).concat(r.slice(20,24))};
      gpu.prepare(entry);
      actor.shape=gpu.shape(r,entry.depth);
      actor.texture=gpu.upload(img);
      surface.dataset.eventMotion=entry.id;
      img.after(surface);
      frame=requestAnimationFrame(draw);
    }catch(error){stop(); console.warn('Event animation unavailable',error)}
  }
  function draw(now){
    if(!actor || !img.isConnected || !surface.isConnected || document.hidden) return stop();
    frame=requestAnimationFrame(draw);
    if(last&&now-last<15)return;
    const dt=last?Math.min(.06,(now-last)/1000):1/60;
    time+=dt; last=now;
    const css=getComputedStyle(img), box=img.getBoundingClientRect();
    const w=box.width,h=box.height;
    if(!w||!h||css.display==='none')return stop();
    const left=parseFloat(css.paddingLeft),top=parseFloat(css.paddingTop);
    const availableW=w-left-parseFloat(css.paddingRight),availableH=h-top-parseFloat(css.paddingBottom);
    const [iw,ih]=actor.rig, ratio=Math.min(availableW/iw,availableH/ih);
    const rw=iw*ratio,rh=ih*ratio;
    const density=Math.min(devicePixelRatio||1,3);
    const width=Math.round(w*density),height=Math.round(h*density);
    if(surface.width!==width || surface.height!==height || !actor.ready){
      surface.width=width; surface.height=height;
      surface.style.width=w+'px'; surface.style.height=h+'px';
      surface.style.backgroundColor=css.backgroundColor;
    }
    surface.style.top=css.top;
    surface.style.left=css.left;
    surface.style.opacity=css.opacity;
    const pose=sample(actor.clock,time,dt,img);
    pose.clock=time+actor.clock.phase;
    gpu.begin(w,h);
    gpu.draw(actor,[left+(availableW-rw)/2,top+(availableH-rh)/2,rw,rh],pose);
    if(!actor.ready){
      img.style.clipPath='inset(100%)';
      actor.ready=true;
    }
  }
  surface.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;stop();gpu=undefined});
  surface.addEventListener('webglcontextrestored',()=>{lost=false;sync(active)});
  return {sync};
}
