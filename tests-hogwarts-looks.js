'use strict';
const assert=require('assert/strict');
const fs=require('fs');
const vm=require('vm');
const L=require('./storypacks/hogwarts-au/looks.js');
const p='sd_samples/characters/hogwarts/';
const q='sd_samples/cg/hogwarts/';
const chars={
  hermione:{img:p+'hermione/2d/1_neutral_v2.webp',emoImgs:{angry:p+'hermione/2d/3_anger_v2.webp'},
    outfits:{yule:{normal:p+'hermione/outfits/yule/1_neutral_v1.webp'}}},
  harry:{img:p+'harry/2d/1_neutral_v2.webp',
    outfits:{quidditch:{normal:p+'harry/outfits/quidditch/1_neutral_v1.webp'}}},
  ron:{img:p+'ron/2d/1_neutral.webp',
    outfits:{quidditch:{normal:p+'ron/outfits/quidditch/1_neutral_v1.webp'}}},
  empty:null
};
const scenes={
  'hermione/together':{actor:'hermione',portrait:chars.hermione.img,outfit:'default',kind:'romance',url:q+'hermione/together_v1.webp'},
  'hermione/dance':{actor:'hermione',portrait:chars.hermione.img,outfit:'yule',kind:'romance',setting:'winter ballroom',url:q+'hermione/dance_v1.webp'},
  'harry/flying':{actor:'harry',portrait:chars.harry.img,outfit:'quidditch',kind:'flying',url:q+'harry/flying_v1.webp'}
};
const before={version:1,background:'library',outfits:{},cg:null};
const ball=L.scene(before,{},'ballroom',chars,scenes,[]);
assert.equal(ball.outfits.hermione,'yule');
assert.deepEqual(before,{version:1,background:'library',outfits:{},cg:null});
assert.equal(L.sprite(chars.hermione,'angry',ball.outfits.hermione),chars.hermione.outfits.yule.normal);
assert.equal(L.sprite(chars.hermione,'angry','default'),chars.hermione.emoImgs.angry);
const explicitDefault=L.scene(ball,{visuals:{outfits:{hermione:'default'}}},'ballroom',chars,scenes,[]);
assert.equal(L.scene(explicitDefault,{},'ballroom',chars,scenes,[]).outfits.hermione,'default');
assert.deepEqual(L.scene(ball,{},'classroom',chars,scenes,[]).outfits,{});
assert.equal(L.scene(ball,{visuals:{outfits:{hermione:'yule'}}},'library',chars,scenes,[]).outfits.hermione,'yule');
const spectators=L.scene(before,{},'quidditch',chars,scenes,['harry','ron']);
assert.deepEqual(spectators.outfits,{},'a pitch backdrop never dresses spectators as players');
const flight={cg:'harry/flying',dialogue:[{char_id:'harry'}],visuals:{outfits:{harry:'quidditch'},action:'flying'}};
assert.equal(L.scene(before,flight,'quidditch',chars,scenes,[]).cg,'harry/flying');
assert.equal(L.scene(before,flight,'hogwarts_grounds',chars,scenes,[]).cg,'harry/flying');
assert.equal(L.scene(before,{...flight,visuals:{outfits:{harry:'quidditch'}}},'quidditch',chars,scenes,[]).cg,null);
assert.equal(L.scene(before,{...flight,dialogue:[]},'quidditch',chars,scenes,[]).cg,null);
const date={cg:'hermione/together',dialogue:[{char_id:'hermione'}],visuals:{cgPartner:'player',cgConsent:'mutual'}};
const dateScene=L.scene(before,date,'library',chars,scenes,[]);
assert.equal(dateScene.cg,'hermione/together');
assert.equal(L.scene(before,{...date,visuals:{cgPartner:'krum',cgConsent:'mutual'}},'library',chars,scenes,[]).cg,null);
assert.equal(L.scene(before,{...date,visuals:{cgPartner:'player'},affection:{hermione:100}},'library',chars,scenes,[]).cg,null);
assert.equal(L.scene(before,{...date,dialogue:[]},'library',chars,scenes,[]).cg,null);
assert.equal(L.scene(before,{...date,cg:{key:'hermione/together'}},'library',chars,scenes,[]).cg,null);
assert.equal(L.scene(before,{...date,cg:'unknown/together'},'library',chars,scenes,[]).cg,null);
const dance={...date,cg:'hermione/dance'};
const danceScene=L.scene(before,dance,'ballroom',chars,scenes,[]);
assert.equal(danceScene.cg,'hermione/dance');
const danceOutside={...dance,visuals:{...dance.visuals,outfits:{hermione:'yule'}}};
assert.equal(L.scene(before,danceOutside,'courtyard',chars,scenes,[]).cg,'hermione/dance');
assert.equal(L.scene(before,dance,'library',chars,scenes,[]).cg,null,'a gown CG cannot cover a uniform scene');
const changed=L.line(danceScene,{char_id:'hermione',outfit:'default'},chars,scenes);
assert.equal(changed.outfits.hermione,'default');
assert.equal(changed.cg,null);
assert.equal(danceScene.cg,'hermione/dance','line changes do not mutate recorded snapshots');
assert.deepEqual(L.line(JSON.parse(JSON.stringify(danceScene)),{},chars,scenes),danceScene);
const custom={...chars,hermione:{...chars.hermione,img:'https://example.invalid/my-own-face.webp'}};
assert.equal(L.scene(before,date,'library',custom,scenes,[]).cg,null,'custom faces do not receive a different built-in CG face');
assert.equal(L.url('hermione/together',scenes),q+'hermione/together_v1.webp');
for(const url of ['../secret.webp','https://example.invalid/picture.webp',q+'../secret.webp',q+'hermione/a.webp?token=secret'])
  assert.equal(L.url('bad',{bad:{url}}),null);
assert.deepEqual(L.snapshot(JSON.parse('{"__proto__":"yule","hermione":"not-an-outfit","unknown":"yule","harry":"quidditch"}'),chars),{harry:'quidditch'});
assert.deepEqual(L.snapshot([],chars),{});
assert.deepEqual(L.scene(undefined,{},null,chars,scenes,[]).outfits,{});
assert.equal(L.prompt({}, {}, {}),'');
const prompt=L.prompt(chars,scenes,ball);
assert(prompt.includes('hermione/dance'));
assert(prompt.includes('winter ballroom'));
assert(prompt.includes('cgPartner="player"'));
assert(prompt.includes('관중을 경기복으로 갈아입히지'));
assert(!L.prompt(custom,scenes,before).includes('hermione/together('));
const privateScene={...scenes,'hermione/facial':{
  actor:'hermione',portrait:chars.hermione.img,outfit:'default',kind:'adult',url:'r2:nsfw_hogwarts_hermione_facial'
}};
const adult={cg:'hermione/facial',dialogue:[{char_id:'hermione'}],visuals:{action:'adult',cgPartner:'player'}};
assert.equal(L.scene(before,adult,'library',chars,privateScene,[]).cg,'hermione/facial');
assert.equal(L.scene(before,{...adult,visuals:{cgPartner:'player'}},'library',chars,privateScene,[]).cg,null);
assert.equal(L.scene(before,{...adult,visuals:{action:'adult',cgPartner:'other'}},'library',chars,privateScene,[]).cg,null);
assert.equal(L.scene(before,{...adult,dialogue:[]},'library',chars,privateScene,[]).cg,null);
const silentAdult={...adult,dialogue:[{char_id:null,onstage:['hermione']}]};
assert.equal(L.scene(before,silentAdult,'library',chars,privateScene,[]).cg,'hermione/facial');
assert.equal(L.scene(before,{...silentAdult,visuals:{...adult.visuals,cgConsent:null}},'library',chars,privateScene,[]).cg,'hermione/facial');
assert.equal(L.scene(before,{...silentAdult,dialogue:[{char_id:null,onstage:['ron']}]},'library',chars,privateScene,[]).cg,null);
assert.equal(L.scene(before,adult,'library',custom,privateScene,[]).cg,null);
assert.equal(L.url('hermione/facial',privateScene,chars),'r2:nsfw_hogwarts_hermione_facial');
assert.equal(L.url('hermione/facial',{'hermione/facial':{...privateScene['hermione/facial'],url:'r2:nsfw_hogwarts_harry_facial'}},chars),null);
const sandbox={window:{}};
vm.runInNewContext(fs.readFileSync('./storypacks/hogwarts-au/art.js','utf8'),sandbox);
vm.runInNewContext(fs.readFileSync('./storypacks/hogwarts-au/story.js','utf8'),sandbox);
const story=sandbox.window.PANDORA_HOGWARTS_STORY;
const privateEntries=Object.entries(story.eventCGs).filter(([,e])=>e.kind==='adult');
assert.equal(privateEntries.length,162);
assert.equal(new Set(privateEntries.map(([,e])=>e.actor)).size,43);
assert(privateEntries.every(([key,e])=>L.url(key,story.eventCGs,story.characters)===e.url));
const momentByScene={hair_tie:'before_deep',cheek_pull:'after_hair_tie',resting:'before_bed',hairline:'during_deep'};
for(const actor of 'alicia bellatrix cho crabbe daphne fleur ginny goyle hannah hermione katie lavender luna malfoy marietta maxime myrtle narcissa pansy'.split(' ')){
  for(const [scene,moment] of Object.entries(momentByScene)){
    const key=actor+'/'+scene,entry=story.eventCGs[key];
    assert.equal(entry.kind,'adult',key);
    assert.equal(entry.moment,moment,key);
    assert.equal(entry.portrait,story.characters[actor].img,key);
    if(scene==='hairline') assert.equal(entry.url,q+actor+'/hairline_'+({malfoy:'v4',cho:'v7',maxime:'v6'}[actor]||'v2')+'.webp',key);
    assert(fs.existsSync(entry.url),key+' asset missing');
    const sample={cg:key,dialogue:[{char_id:actor}],visuals:{action:'adult',cgPartner:'player',cgMoment:moment}};
    assert.equal(L.scene(before,sample,'library',story.characters,story.eventCGs,[]).cg,key);
    assert.equal(L.scene(before,{...sample,dialogue:[{char_id:null,onstage:[actor]}]},'library',story.characters,story.eventCGs,[]).cg,key);
    assert.equal(L.scene(before,{...sample,visuals:{...sample.visuals,cgMoment:'before_other'}},'library',story.characters,story.eventCGs,[]).cg,null);
    assert.equal(L.scene(before,{...sample,visuals:{...sample.visuals,action:'romance'}},'library',story.characters,story.eventCGs,[]).cg,null);
  }
}
assert.equal(story.eventCGs['malfoy/resting'].url,q+'malfoy/resting_v4.webp');
assert.equal(story.eventCGs['malfoy/cheek_pull'].url,q+'malfoy/cheek_pull_v3.webp');
const adultPrompt=L.prompt(story.characters,story.eventCGs,before);
const pansyPrompt=L.prompt(story.characters,story.eventCGs,before,3,new Set(['pansy']));
for(const scene of ['hair_tie','cheek_pull','resting']){
  const key='pansy/'+scene,entry=story.eventCGs[key];
  assert(pansyPrompt.includes(key));
  assert.equal(entry.url,q+'pansy/'+scene+'_v2.webp');
  assert(fs.existsSync(entry.url));
  const frame={cg:key,dialogue:[{char_id:null,onstage:['pansy']}],visuals:{action:'adult',cgPartner:'player',cgMoment:momentByScene[scene]}};
  assert.equal(L.scene(before,frame,'courtyard',story.characters,story.eventCGs,[],{slot:1}).cg,key);
  assert.equal(L.scene(before,{...frame,visuals:{...frame.visuals,cgMoment:'during_deep'}},'slytherin_dormitory',story.characters,story.eventCGs,[]).cg,null);
}
assert(pansyPrompt.includes('pansy/hairline'));
assert.equal(L.sprite(story.characters.pansy,'sad','default'),p+'pansy/2d/4_sadness_v1.webp');
assert.equal(L.sprite(story.characters.pansy,'pain','default'),p+'pansy/2d/6_pain_v1.webp');
assert.equal(story.eventCGs['pansy/pov_kiss'].url,q+'pansy/kiss_approach_v1.webp');
assert(adultPrompt.includes('malfoy/hairline'));
assert(adultPrompt.includes('/hair_tie=상대가 머리를 묶는 순간'));
assert(adultPrompt.includes('/cheek_pull=머리를 묶은 뒤, 헤어라인 전'));
assert(adultPrompt.includes('cgMoment="after_hair_tie"'));
assert(adultPrompt.includes('cgMoment="before_bed"'));
assert(adultPrompt.includes('이 네 컷에는 장소나 시간대 제한이 없으며'));
assert(!adultPrompt.split('\n').find(line=>line.startsWith('성인용 CG는')).includes('cgConsent'));
const bathEntries=Object.entries(story.eventCGs).filter(([,entry])=>entry.kind==='bath');
assert.equal(bathEntries.length,45);
assert.deepEqual(bathEntries.filter(([,entry])=>entry.actor==='pansy').map(([key])=>key),
  ['pansy/bath_reclining','pansy/bath_witcher','pansy/bath_manga']);
assert.deepEqual(bathEntries.filter(([,entry])=>entry.actor==='luna').map(([key])=>key),['luna/bath_reclining']);
assert.equal(story.eventCGs['crabbe/bath_witcher'],undefined);
for(const [key,entry] of bathEntries){
  const sample={cg:key,dialogue:[{char_id:null,onstage:[entry.actor]}],visuals:{action:'bathing'}};
  assert.equal(L.url(key,story.eventCGs,story.characters),entry.url,key);
  assert(fs.existsSync(entry.url),key+' asset missing');
  if(entry.actor==='pansy') assert.equal(entry.url,q+key+'_v2.webp');
  assert.equal(L.scene(before,sample,'prefects_bathroom',story.characters,story.eventCGs,[]).cg,key);
  assert.equal(L.scene(before,sample,'library',story.characters,story.eventCGs,[]).cg,null);
  assert.equal(L.scene(before,{...sample,visuals:{}},'prefects_bathroom',story.characters,story.eventCGs,[]).cg,null);
  assert.equal(L.scene(before,{...sample,dialogue:[]},'prefects_bathroom',story.characters,story.eventCGs,[]).cg,null);
}
assert(adultPrompt.includes('visuals.action="bathing"'));
assert(!adultPrompt.includes('luna/bath_manga'));
const dormEntries=Object.entries(story.eventCGs).filter(([,entry])=>entry.kind==='dorm');
assert.equal(dormEntries.length,19);
const afternoon={date:'1991-09-05',slot:1};
for(const [key,entry] of dormEntries){
  const sample={cg:key,dialogue:[{char_id:entry.actor}],visuals:{action:'dorm_seated',cgPartner:'player'}};
  const select=(prior=before,data=sample,bg='corridor',ids=[])=>L.scene(prior,data,bg,story.characters,story.eventCGs,ids,afternoon);
  assert(fs.existsSync(entry.url),key+' asset missing');
  assert.equal(L.url(key,story.eventCGs,story.characters),entry.url,key);
  const shown=select();
  assert.equal(shown.cg,key,'show outside the dorm during the day');
  assert.equal(select(before,sample,'common_room').cg,key);
  assert.equal(select(before,{...sample,cg:null}).cg,key,'resolve the action when the actor is unambiguous');
  assert.equal(select(before,{...sample,dialogue:[]}).cg,null);
  assert.equal(select(before,{...sample,dialogue:[{char_id:null,onstage:[entry.actor]}]}).cg,key);
  assert.equal(select(before,{...sample,dialogue:[...sample.dialogue,{char_id:'harry'}]}).cg,key);
  assert.equal(select(before,{...sample,visuals:{action:'dorm_seated'}}).cg,null);
  assert.equal(select(before,{...sample,visuals:{cgPartner:'player'}}).cg,null);
  assert.equal(select(shown).cg,key,'keep the current display');
  const finished=select(L.line(shown,sample.dialogue[0],story.characters,story.eventCGs),{});
  assert.equal(finished.cg,null,'clear the CG when the action ends');
  assert.equal(select({...finished,dormDate:afternoon.date}).cg,key,'allow another cue in the same place, including older saves');
}
assert(adultPrompt.includes('visuals.action="dorm_seated"'));
assert(adultPrompt.includes('visuals.action="foot_kiss"'));
assert(adultPrompt.includes('visuals.action="pov_kiss"'));
const shyIds=new Set([...dormEntries.map(([,entry])=>entry.actor),'parvati']);
const kissEntries=Object.entries(story.eventCGs).filter(([,entry])=>entry.kind==='kiss');
assert.deepEqual(new Set(kissEntries.map(([,entry])=>entry.actor)),shyIds);
for(const [key,entry] of kissEntries){
  const c=story.characters[entry.actor];
  assert.equal(L.sprite(c,'shy','default'),p+entry.actor+'/2d/9_shy_v2.webp');
  assert.equal(L.sprite(c,'pleasure','default'),p+entry.actor+'/2d/10_pleasure_v3.webp');
  const data={cg:key,visuals:{action:'pov_kiss',cgPartner:'player'},dialogue:[{speaker:'나레이터',onstage:[entry.actor]}]};
  assert.equal(L.scene(before,data,'corridor',story.characters,story.eventCGs,[]).cg,key);
  assert.equal(L.scene(before,{...data,dialogue:[]},'corridor',story.characters,story.eventCGs,[]).cg,null);
  assert.equal(L.line(L.scene(before,data,'corridor',story.characters,story.eventCGs,[]),{char_id:entry.actor},story.characters,story.eventCGs).cg,key);
}
const artScene=(data,bg='slytherin_dormitory',prior=before,ids=[])=>L.scene(prior,data,bg,story.characters,story.eventCGs,ids,{date:'1993-11-09',slot:1});
const action={narration:'당신이 그녀의 발등에 입을 맞췄다.',dialogue:[{char_id:'malfoy'}]};
const once=artScene(action);
assert.equal(once.cg,'malfoy/dorm_seated');
assert.equal(artScene(action,'slytherin_dormitory',{...once,dormDate:'1993-11-09',cg:null}).cg,'malfoy/dorm_seated');
assert.equal(artScene(action,'library').cg,'malfoy/dorm_seated');
assert.equal(artScene(action,'gryffindor_dormitory').cg,'malfoy/dorm_seated');
assert.equal(artScene({...action,narration:'당신은 발에 입을 맞추려다 멈췄다.'}).cg,null);
assert.equal(artScene({...action,dialogue:[{char_id:'malfoy'},{char_id:'narcissa'}]}).cg,null);
assert.equal(artScene({...action,narration:'당신과 그녀의 입술이 맞닿았다.'}).cg,'malfoy/pov_kiss');
assert.equal(artScene({...action,narration:'당신이 그녀의 손등에 입을 맞췄다.'}).cg,null);
assert.equal(artScene({dialogue:[{speaker:'나레이터',onstage:['malfoy'],text:'당신의 입술이 그녀의 발등에 닿았다.'}]}).cg,'malfoy/dorm_seated');
assert.equal(artScene({narration:'너는 그녀의 입술에 키스했다.'},'slytherin_dormitory',before,['malfoy']).cg,'malfoy/pov_kiss');
const kissSteps=L.sequence('malfoy/pov_kiss',story.eventCGs);
assert.deepEqual(Array.from(kissSteps,step=>step.kissFrame),['malfoy/pov_kiss','malfoy/kiss_before','malfoy/kiss_contact']);
let playing=artScene({narration:'당신과 그녀의 입술이 맞닿았다.',dialogue:[{char_id:'malfoy'}]});
assert.equal(L.line(playing,kissSteps[2],story.characters,story.eventCGs).cg,'malfoy/pov_kiss','no skipping the middle frame');
for(const step of kissSteps){
  playing=L.line(playing,step,story.characters,story.eventCGs);
  assert.equal(playing.cg,step.kissFrame);
  assert(fs.existsSync(L.url(playing.cg,story.eventCGs,story.characters)));
  assert.equal(L.line(JSON.parse(JSON.stringify(playing)),{char_id:'malfoy'},story.characters,story.eventCGs).cg,step.kissFrame);
}
assert.equal(L.line(playing,kissSteps[0],story.characters,story.eventCGs).cg,'malfoy/kiss_contact','no replay by a later dialogue');
for(const [key,entry] of kissEntries){
  const steps=L.sequence(key,story.eventCGs);
  assert.equal(steps.length,3,key);
  const expected=[key,entry.actor+'/kiss_before',entry.actor+'/kiss_contact'];
  let state=L.scene(before,{cg:key,dialogue:[{char_id:entry.actor}],visuals:{action:'pov_kiss',cgPartner:'player'}},'library',story.characters,story.eventCGs,[]);
  for(let i=0;i<steps.length;i++){
    state=L.line(state,steps[i],story.characters,story.eventCGs);
    assert.equal(state.cg,expected[i],key);
    const asset=L.url(state.cg,story.eventCGs,story.characters);
    assert(fs.existsSync(asset),asset);
    assert.equal(story.eventCGs[state.cg].portrait,story.characters[entry.actor].img);
  }
}
assert.equal(artScene({},'library',playing).cg,null);
assert(!adultPrompt.includes('malfoy/kiss_before'),'internal sequence frames are not model-selectable');
const storyArt=Object.entries(story.eventCGs).filter(([,entry])=>entry.kind==='story');
assert.equal(storyArt.length,19);
assert.deepEqual([...new Set(storyArt.flatMap(([,entry])=>entry.years))].sort(),[1,2,3,4,5,6,7]);
for(const [key,entry] of storyArt){
  const room=entry.backgrounds[0]==='*'?'library':entry.backgrounds[0];
  const year=entry.years[0], sorting=key==='story/sorting_hat';
  const shown=L.scene(before,{cg:key,visuals:{action:'story_reveal'}},room,story.characters,story.eventCGs,[],{year,sorting});
  assert.equal(shown.cg,key);
  assert.equal(L.line(shown,{char_id:'harry'},story.characters,story.eventCGs).cg,key);
  assert.equal(L.scene(shown,{cg:key},room,story.characters,story.eventCGs,[],{year}).cg,null);
  if(!sorting){
    const reveal={cg:key,visuals:{action:'story_reveal'}};
    assert.equal(L.scene(before,reveal,room,story.characters,story.eventCGs,[],{year:0}).cg,null);
    if(!entry.backgrounds.includes('*')) assert.equal(L.scene(before,reveal,'quidditch',story.characters,story.eventCGs,[],{year}).cg,null);
  }
}
const firstYearArt=L.prompt(story.characters,story.eventCGs,before,1);
const libraryArt=L.prompt(story.characters,story.eventCGs,before,1,new Set(['hermione']));
assert(libraryArt.includes('일반 인물 CG는 인물, 행동, 복장이 맞으면 장소나 시간대와 관계없이'));
for(const [id,year] of [['riddle_diary',2],['time_turner',3],['golden_egg',4],['slytherin_locket',5],['cave_decoy_locket',6]]){
  const key='story/'+id,reveal={cg:key,visuals:{action:'story_reveal'}};
  assert.equal(L.scene(before,reveal,'slytherin_dormitory',story.characters,story.eventCGs,[],{year}).cg,key);
}
assert(libraryArt.includes('hermione/dance'));
assert(!libraryArt.includes('malfoy/dance'));
assert(libraryArt.includes('story/philosophers_stone'),'a global story illustration does not need a present actor');
assert(libraryArt.length<firstYearArt.length);
assert(firstYearArt.includes('story/philosophers_stone'));
assert(!firstYearArt.includes('story/basilisk'));
assert(!firstYearArt.includes('story/elder_wand'));
const seventhYearArt=L.prompt(story.characters,story.eventCGs,before,7);
assert(seventhYearArt.includes('story/elder_wand'));
assert(!seventhYearArt.includes('story/philosophers_stone'));
const html=fs.readFileSync('./novel.html','utf8');
const cgFn=html.match(/function cgUrlFor\(name\) \{[\s\S]*?\n\}/)?.[0];
assert(cgFn);
const resolved=vm.runInNewContext(cgFn+'\ncgUrlFor("hermione/facial")',{
  STORY:{id:'hogwarts',eventCGs:story.eventCGs},CHARACTERS:story.characters,
  window:{PandoraHogwartsLooks:L},SYNC_URL:'https://fixture.invalid',encodeURIComponent
});
assert(resolved.includes('name=nsfw_hogwarts_hermione_facial'));
assert.deepEqual([...new URL(resolved).searchParams.keys()],['name']);
const bathUrl=vm.runInNewContext(cgFn+'\ncgUrlFor("malfoy/bath_manga")',{
  STORY:{id:'hogwarts',eventCGs:story.eventCGs},CHARACTERS:story.characters,
  window:{PandoraHogwartsLooks:L}
});
assert.equal(bathUrl,q+'malfoy/bath_manga_v1.webp');
console.log('PASS Hogwarts looks: wardrobe fallback, spectators, player-only mutual CG, appearance consistency, history snapshots and legacy defaults');
