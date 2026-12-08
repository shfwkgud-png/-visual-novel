'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const L=require('./storypacks/hogwarts-au/looks.js');
const context={window:{}};
for(const file of ['art.js','story.js'])
  vm.runInNewContext(fs.readFileSync('./storypacks/hogwarts-au/'+file,'utf8'),context);
const {characters,eventCGs:scenes}=context.window.PANDORA_HOGWARTS_STORY;
const entries=Object.entries(scenes).filter(([,e])=>['pose','pose_frame'].includes(e.kind));
assert(entries.length,'pose assets are registered');
const prior={version:1,background:'library',outfits:{},cg:null};
for(const [key,e] of entries){
  assert.equal(e.portrait,characters[e.actor].img,'latest face: '+key);
  assert.equal(e.transparent,true);
  const bytes=fs.readFileSync(e.url);
  assert.equal(bytes.subarray(1,4).toString(),'PNG',key);
  assert.equal(bytes[25],6,'RGBA: '+key);
  const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);
  assert(Math.max(width,height)>=1536,key);
  assert(Math.abs(width/height-(e.orientation==='landscape'?2:2/3))<.08,key);
  if(e.kind==='pose_frame'){
    assert.equal(scenes[e.parent]?.actor,e.actor);
    assert(scenes[e.parent].variants.includes(key));
    continue;
  }
  const data={cg:key,dialogue:[{speaker:'나레이터',char_id:null,onstage:[e.actor]}],visuals:{action:e.action}};
  const shown=L.scene(prior,data,'library',characters,scenes,[],{year:1,slot:0});
  assert.equal(shown.cg,key,'silent onstage actor, no partner or consent gate: '+key);
  assert.equal(L.scene(prior,data,'corridor',characters,scenes,[],{year:7,slot:3}).cg,key,'no room/time gate');
  assert.equal(L.line(JSON.parse(JSON.stringify(shown)),{},characters,scenes).cg,key,'save/history snapshot');
  assert.equal(L.scene(shown,{},'library',characters,scenes,[]).cg,null,'ending the pose clears it');
  assert.equal(L.acceptCG({...data,dialogue:[]},prior,characters,scenes,[]),null,'absent actor');
  assert.equal(L.acceptCG({...data,visuals:{action:'unrelated'}},prior,characters,scenes,[]),null,'wrong action');
  const custom={...characters,[e.actor]:{...characters[e.actor],img:'custom-face.png'}};
  assert.equal(L.scene(prior,data,'library',custom,scenes,[]).cg,null,'custom portrait is protected');
}
const standing=entries.find(([,e])=>e.action==='standing_bend');
assert(standing);
const [standingKey,actorEntry]=standing;
const narrated=text=>({narration:text,dialogue:[{speaker:'나레이터',onstage:[actorEntry.actor]}]});
assert.equal(L.scene(prior,narrated('그녀는 서서 몸을 숙인다.'),'library',characters,scenes,[]).cg,standingKey);
for(const text of ['그녀에게 서서 몸을 숙여 보라고 제안했다.','그녀는 서서 몸을 숙이지 않았다.','그녀는 서서 엎드렸던 기억을 떠올렸다.','그녀는 서서 몸을 숙이려다 그만두었다.'])
  assert.equal(L.scene(prior,narrated(text),'library',characters,scenes,[]).cg,null,text);
const missing=Object.keys(characters).find(id=>scenes[id+'/standing_bend']&&!scenes[id+'/standing_bend_bikini']);
if(missing){
  const data={cg:missing+'/standing_bend',dialogue:[{char_id:missing}],visuals:{action:'standing_bend_bikini'}};
  assert.equal(L.scene(prior,data,'library',characters,scenes,[]).cg,null,'missing bikini never substitutes uniform');
}
for(const value of ['../private.png','https://example.invalid/a.png','sd_samples/cg/hogwarts/../private.png','sd_samples/cg/hogwarts/a.png?token=x'])
  assert.equal(L.url('bad',{bad:{url:value}}),null,'unsafe path');
const prompt=L.prompt(characters,scenes,prior,1,new Set([actorEntry.actor]));
assert(prompt.includes(standingKey));
assert(prompt.includes('서서 엎드리기')&&prompt.includes('바닥에 엎드리기'));
const html=fs.readFileSync('./novel.html','utf8');
const picker=html.match(/function cgPickVariant\(name\) \{[\s\S]*?\n\}/)?.[0];
assert(picker);
const variants=entries.find(([,e])=>e.variants?.length===2);
assert(variants,'horizontal and vertical floor variants are both registered');
for(const [random,expected] of [[0,variants[1].variants[0]],[.999,variants[1].variants[1]]]){
  const actual=vm.runInNewContext(picker+'\ncgPickVariant('+JSON.stringify(variants[0])+')',{
    STORY:{id:'hogwarts',eventCGs:scenes},CHARACTERS:characters,window:{PandoraHogwartsLooks:L},
    CG_SCENE_BLOCK:{},CG_VARIANTS:{},Math:{random:()=>random,floor:Math.floor}
  });
  assert.equal(actual,expected,'both random branches resolve real PNGs');
}
assert(html.includes("if (name === currentCG) return;"),'a displayed scene is not rerolled per dialogue line');
assert(html.includes('#eventCG.transparent-pose { background: transparent; }'));
assert(html.includes("e.classList.toggle('transparent-pose',STORY.id==='hogwarts'&&STORY.eventCGs[resolved]?.transparent===true)"));
assert(html.includes("e.classList.remove('story-reveal','transparent-pose','cg-show')"));
console.log('PASS Hogwarts transparent poses: '+entries.length+' real PNGs, current faces, explicit/text actions, scene clearing, unavailable variants and safe paths');
