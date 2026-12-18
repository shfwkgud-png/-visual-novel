'use strict';
// Full source-grounded Hogwarts chapter playback regression.
// node tests-hogwarts-chapters.js
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=__dirname,dir=path.join(root,'storypacks/hogwarts-au');
const read=f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'));
const chapters=require(path.join(dir,'chapter-director.js'));
const world=require(path.join(dir,'world.js'));
const clock=require(path.join(dir,'time.js'));
const canon=require(path.join(dir,'canon-engine.js'));
const bridge=require(path.join(dir,'canon-bridge.js'));
const index=read('canon-index.json'),cast=read('cast.json');
const books=index.books.map(b=>read(b.path));
const bundle=bridge.compile(canon,index,books,cast);
const playbook=read('chapter-playbook.json');
const catalog=chapters.compile(playbook,bundle);
world.installChapterCatalog(catalog,chapters);
{
  const cards={colin:{name:'콜린 크리비',role:'호그와트 학생'},cedric:{name:'세드릭 디고리',role:'호그와트 학생'}};
  const at=id=>{
    const {date,slot,background}=catalog.byId[id];
    return world.lessonRoster({date,slot,world:{...world.createState(),active:{id}}},background,cards);
  };
  assert.equal(at('b02c06').allows('colin'),false,'a weekend chapter lesson is still a regular class');
  assert.equal(at('b04c18'),null,'the wand inspection is a cross-school event');
}
{
  const hp={house:'그리핀도르',date:'1992-04-07',slot:0,world:world.createState()};
  const agenda=world.calendarEvents(hp);
  assert.equal(bundle.dates.b01c12s01,'1991-12-25');
  assert.equal(bundle.dates.b01c14s02,'1992-05-09');
  const april=bridge.sync(bundle,null,hp.date,[]).state;
  assert.equal(april.statuses.b01c14s01,'canonical');
  assert.equal(april.statuses.b01c14s02,undefined,'detention cannot precede delivery');
  assert(agenda.some(x=>x.id==='norbert_hatching'&&x.date===hp.date));
  assert(agenda.some(x=>x.id==='goblet_lake'&&x.date===catalog.byId.b04c26.date));
  assert(!agenda.some(x=>x.id==='b01c12'||x.id==='tower_survival_morning'));
  assert.equal(world.calendarDestination(hp,'1992-04-06'),null);
  assert.equal(world.calendarDestination(hp,'1992-04-31'),null);
  assert.equal(world.calendarDestination(hp,hp.date,'after_school'),null);
  assert.equal(world.calendarDestination(hp,'1992-04-08').freeDay,true);
  const tower=world.calendarDestination(hp,'1992-05-09','norbert_delivery');
  assert.match(tower.sceneGuide,/크리스마스.*투명망토/);
  world.offer(hp.world,tower);
  assert.equal(world.calendarDestination(hp,'1992-05-18','forest_warning'),null);
  world.start(hp.world,{eventId:tower.id,optionId:'detention'});
  assert.equal(world.finish(hp.world),null);
  const record='필치가 내 이름을 적었다. 맥고나걸이 내게 숲에서 징계를 받으라고 했다.';
  assert(world.recordOutcome(hp.world,{event_id:tower.id,summary:record,evidence:record,complete:true,choice:'detention'},record,{date:tower.date,turn:1}));
  world.finish(hp.world);
  const forest=world.calendarDestination(hp,'1992-05-18','forest_warning');
  assert.match(world.offer(hp.world,forest).intro,/당신의 이름도/);
  assert.doesNotMatch(world.offer(world.createState(),forest).intro,/당신의 이름도/);
  const sameDay={...hp,world:world.createState()};
  sameDay.world.appointments=[{id:'meeting_2_padma',name:'파드마',actor:'padma',date:hp.date,place:'library',slot:2}];
  assert.deepEqual(world.calendarDestination(sameDay,hp.date,'meeting_2_padma').passed,['norbert_hatching']);
  assert.equal(world.calendarDestination(sameDay,'1992-04-08','meeting_2_padma'),null);
}
const yule=catalog.chapters.find(c=>c.id==='b04c23');
assert.equal(yule.date,'1994-12-25');
assert.equal(yule.background,'ballroom');
for(const id of ['hermione','krum','parvati','padma','cho','cedric','ginny','neville','crabbe','goyle']) assert(yule.actors.includes(id));
const curated=catalog.chapters.filter(x=>x.interactive);
assert.equal(curated.length,52);
assert.equal(new Set(curated.map(x=>x.sceneCue)).size,52);
assert(curated.every(x=>x.arrival.includes(x.sceneCue) && x.sceneCue.length>25));
assert(curated.every(x=>x.participation.options.every(p=>p.label.length>=12 &&
  !p.label.startsWith(x.title+' — '))));
assert.equal(catalog.summary.chapters,198);
assert.equal(catalog.summary.beats,433);
assert.equal(catalog.summary.interactive+catalog.summary.paired+catalog.summary.offscreen,198);
assert.equal(catalog.causalEdges.length,55);
assert.equal(new Set(catalog.chapters.map(x=>x.id)).size,198);
assert.equal(new Set(catalog.chapters.map(x=>x.arrival)).size,198);
assert.equal(catalog.chapters.reduce((n,c)=>n+c.beats.length,0),433);
for(const c of catalog.chapters) {
  assert.equal(c.beats[0].id.slice(0,6),c.id);
  assert(c.date>='1991-01-01'&&c.date<='1998-06-30');
  assert(c.actors.length>0);
  assert(c.arrival.includes(c.title));
  for(const b of c.beats){
    assert.equal(bundle.ledger.byId[b.id].fact,b.fact);
    assert.equal(bundle.ledger.byId[b.id].access,b.access);
  }
  if(c.interactive){
    assert(['public','local'].includes(c.access),c.id);
    assert(c.participation.options.length>=2);
    assert(c.background&&c.background.length>3);
  } else {
    assert(c.pairedEvent||c.exposure==='private_location'||c.exposure==='offcampus'||
      c.exposure==='gm_offscreen'||c.access==='private'||c.access==='gm',c.id);
  }
}
assert(!catalog.upcoming.some(c=>['private','gm'].includes(c.access)));
assert(!catalog.upcoming.some(c=>c.pairedEvent));
// Never teleport the first-year student back onto the train after sorting.
assert(!catalog.upcoming.some(c=>c.id==='b01c06'));
// A paired chapter is still source-linked, not a second duplicate encounter.
assert(catalog.byMajor.halloween_troll.includes('b01c10'));
assert(catalog.byMajor.battle_of_hogwarts.includes('b07c31'));
assert.equal(chapters.decorateMajor(catalog,'prince_tower'),'','private tower facts must not enter pre-scene prompt');
assert(chapters.decorateMajor(catalog,'battle_of_hogwarts').includes('호그와트 전투'));
const hidden=catalog.byId.b07c01; // enemy meeting, inaccessible GM content
assert.equal(hidden.access,'gm');
assert.equal(hidden.interactive,false);
assert.equal(chapters.unsafeBeat(hidden,hidden.beats[0].id,canon.createState(),true),null);

world.installChapterCatalog(catalog,chapters);
let date=clock.createState(),state=world.createState(),observed=[];
clock.chooseHouse(date,'그리핀도르');
let canState=null;
for(let i=0;i<200;i++){
  const ev=world.nextEvent(state,date.date,date.slot);
  if(!ev)break;
  assert(!observed.includes(ev.id),'duplicate encounter '+ev.id);
  assert(ev.date>=date.date,'calendar rewind before '+ev.id);
  const next=clock.moveToScene(date,ev.date,ev.slot);
  assert(!['clock-rewind','invalid-event-time'].includes(next.reason),ev.id+' '+next.reason);
  const scene=world.offer(state,ev);
  assert(scene && (ev.schoolBoundary||scene.choices.length>=3),'offering '+ev.id);
  const offered=world.shouldStartAmbient(state)?world.startAmbient(state):
    world.start(state,scene.choices.at(-1));
  assert(offered,'starting '+ev.id);
  assert(world.finish(state),'finishing '+ev.id);
  canState=bridge.sync(bundle,canState,date.date,state.decisions).state;
  observed.push(ev.id);
}
const separate=observed.filter(id=>/^b\d{2}c\d{2}$/.test(id));
assert.equal(separate.length,catalog.summary.interactive);
assert(observed.includes('battle_of_hogwarts'));
assert(observed.indexOf('b07c30')<observed.indexOf('battle_of_hogwarts'),
  'teacher expulsion must precede the final battle on May 2');
assert.equal(date.date,'1998-06-30');
assert(observed.indexOf('year_return_2')<observed.indexOf('b02c05'),'2학년 승강장이 자동차 사건보다 먼저');
assert.equal(bridge.sync(bundle,canState,date.date,state.decisions).progress.committed,433);
let chaptersState=chapters.createState();
const sync=chapters.sync(catalog,chaptersState,date.date,canState,state);
assert.equal(sync.totalRecorded,198);
assert(chapters.valid(JSON.parse(JSON.stringify(chaptersState))));
assert.equal(chaptersState.chapterStatus.b07c01.status,'private_offscreen');
assert.equal(chaptersState.chapterStatus.b07c31.status,'participated');
assert(!chapters.currentContext(catalog,chaptersState,state,canState).includes('볼드모트가 루시우스의 지팡이를 빼앗고'),
  'private enemy meeting leaked into player context');

// A fresh scene can be saved while active, then reopened without losing
// the original ID/choice and without inventing an encounter.
const live=world.createState(),next=chapters.eventFor(catalog.byId.b03c07,live);
assert.equal(next.id,'b03c07');
assert.equal(next.autoStart,true);
assert(world.offer(live,next));
const active=world.startAmbient(live);
assert.equal(active.id,'b03c07');
world.noteAction(live,'네빌에게 지금 무엇이 두려운지 묻는다');
const restored=JSON.parse(JSON.stringify(live));
assert.equal(world.resume(restored).mode,'active');
assert.equal(world.finish(restored),null);
const neville='네빌은 루핀의 격려를 듣고 무엇이 두려웠는지 천천히 설명했다.';
assert(world.recordOutcome(restored,{event_id:'b03c07',summary:neville,evidence:neville,
  complete:true,choice:'freeform',ties:{}},neville,{date:next.date,turn:1}));
assert.equal(world.finish(restored).id,'b03c07');
assert.equal(restored.finished.b03c07.choice,'freeform');
assert.equal(restored.finished.b03c07.actions.length,1);
assert.equal(world.finish(restored),null);

{
  const director=require(path.join(dir,'scene-director.js'));
  const route=world.createState();
  const liveEntries=catalog.chapters.filter(ch=>ch.interactive);
  assert.equal(liveEntries.filter(c=>c.background==='corridor').length,6);
  for(const ch of liveEntries){
    const ev=chapters.eventFor(ch,route), stage=director.createState();
    stage.lastLocation=ev.background;
    assert(director.stageEvent(stage,{date:ch.date},ev,'그리핀도르',route));
    const beat=director.take(stage).beat;
    assert.equal(beat.background,ch.background);
    assert.equal(beat.narration,ch.sceneCue);
    assert.equal(director.take(stage).eventId,ch.id);
  }
  for(const [id,room] of Object.entries({b02c05:'whomping_willow',b02c11:'dueling',b03c06:'divination_classroom',
    b04c20:'tri_dragon_arena',b04c31:'tri_hedge_maze',b06c30:'white_tomb'}))
    assert.equal(world.getEvent(id,route).background,room);
  const ids=['linen_bell','linen_roll','linen_stairs'];
  assert(ids.every(id=>observed.includes(id)));
  assert(observed.indexOf('hallows_school')<observed.indexOf(ids[0]));
  assert(observed.indexOf(ids[2])<observed.indexOf('b07c30'));
  function walk(side){
    let w=world.createState();
    const sections=[];
    for(const [i,id] of ids.entries()){
      const ev=world.getEvent(id,w);
      const rows=world.calendarEvents({world:w,date:ev.date,slot:0,house:'후플푸프'});
      assert(rows.some(row=>row.id===id&&row.available));
      const offer=world.offer(w,ev);
      const enter=world.startAmbient(w);
      assert(enter.instruction.includes(ev.opening));
      assert.equal(offer.background,ev.background);
      sections.push(enter.instruction);
      const options=world.activeChoices(w);
      assert.equal(options.length,2);
      const end=world.interrupt(w,options[side]);
      assert(end);
      assert.equal(world.finish(w),null);
      const result={event_id:id,summary:ev.options[side].label,evidence:ev.options[side].label,
        choice:end.choice,complete:true,canon:[],ties:{}};
      assert(!world.recordOutcome(w,result,'',{date:ev.date,turn:i+1}));
      assert(world.recordOutcome(w,result,result.evidence,{date:ev.date,turn:i+1}));
      assert(world.finish(w));
      w=JSON.parse(JSON.stringify(w));
      assert(world.valid(w));
    }
    sections.push(world.offer(w,world.getEvent('battle_of_hogwarts',w)).intro);
    return sections;
  }
  const a=walk(0),b=walk(1);
  assert.match(a[1],/빈 바구니/);assert.match(b[1],/그 종/);
  assert.match(a[2],/목소리가 닮/);assert.match(b[2],/식권을 꺼낸다/);
  assert.match(a[3],/그 계단/);assert.match(b[3],/등잔 하나/);
  assert.doesNotMatch(world.offer(route,world.getEvent('battle_of_hogwarts',route)).intro,/그 계단|등잔 하나/);
  const post={date:'1998-05-02',world:world.createState(),canon:bridge.sync(bundle,null,'1998-05-02',[]).state};
  const id='battle_of_hogwarts';
  assert.equal(chapters.news(catalog,post).length,10);
  post.world.finished[id]={choice:'observe'};
  const reports=chapters.news(catalog,post);
  assert.equal(reports.length,11);
  assert.equal(reports[0].id,'b07c36s01');
  assert.doesNotMatch(JSON.stringify(reports),/일기장|가택연금|크라우치 2세/);
  assert.equal(chapters.news(catalog,{...post,date:'1991-10-01'}).length,0);
  assert.equal(chapters.news(catalog,{...post,canonSyncError:'stale'}).length,0);
  const pages=()=>chapters.outcomeSequence(catalog,id,post.world,post.canon);
  const stage=director.createState();stage.lastLocation='hogwarts_battle_courtyard';
  assert(director.stageCanonResults(stage,pages()));
  const beats=[];
  while(director.hasPending(stage)){
    const frame=director.take(stage).beat;
    assert.equal(stage.lastLocation,'hogwarts_battle_courtyard');
    beats.push(frame);
  }
  const account=beats.findIndex(b=>b.id==='canon_b07c36s01');
  assert(account>0);
  assert.equal(beats[account].background,'forest_final_clearing');
  assert.match(beats[account].narration,/드레이코.*고개를 끄덕[\s\S]*죽었다고/);
  assert.equal(beats[account+1].background,'hogwarts_battle_courtyard');
  for(const key of ['b07c31s03','b07c34s03','b07c35s02','b07c36s01']){
    for(const status of ['pending','altered','prevented']){
      post.canon.statuses[key]=status;
      assert.equal(chapters.news(catalog,post).length,10);
      assert(!pages().some(e=>e.recollection));
    }
    post.canon.statuses[key]='canonical';
  }
  post.world.finished[id].outcome={summary:'전투에서 직접 만든 결과',canon:[{id:'b07c36s01',outcome:'altered'}]};
  assert.deepEqual(pages(),[]);
  assert.equal(chapters.news(catalog,post).length,10);
}
// Source facts remain hidden unless visible under access, direct presence and
// completed canon status; no local/private/GM discovery by clicking "next".
const sc=canon.createState();
const publicId='b01c10s01';
sc.statuses[publicId]='canonical';
const pub=catalog.byId.b01c10;
assert(chapters.unsafeBeat(pub,publicId,sc,false));
const local=catalog.byId.b02c07; // local-access bloodline incident
sc.statuses[local.beats[0].id]='canonical';
assert.equal(chapters.unsafeBeat(local,local.beats[0].id,sc,false),null);
assert(chapters.unsafeBeat(local,local.beats[0].id,sc,true));
const privateBeat=catalog.byId.b06c27.beats[0];
sc.statuses[privateBeat.id]='canonical';
assert.equal(chapters.unsafeBeat(catalog.byId.b06c27,privateBeat.id,sc,true),null);
const halloweenWorld=world.createState();
halloweenWorld.finished.halloween_troll={choice:'teachers',date:'1991-10-31'};
const halloweenCanon=bridge.sync(bundle,null,'1991-10-31',[]).state;
const revealed=chapters.outcomeSequence(catalog,'halloween_troll',halloweenWorld,halloweenCanon);
assert(revealed.some(x=>x.beatId==='b01c10s01'));
assert(revealed.every(x=>x.access==='public'||x.access==='local'));
const blockedWorld=world.createState();
blockedWorld.finished.b07c01={choice:'observe',date:'1997-09-01'};
assert.deepEqual(chapters.outcomeSequence(catalog,'b07c01',blockedWorld,halloweenCanon),[]);
const pending=canon.createState();pending.statuses[local.beats[0].id]='pending';
assert.match(chapters.unsafeBeat(local,local.beats[0].id,pending,true).narration,/결말을 확정하지 못했다/);

// The existing earned alternate ending still changes the actual 433-beat history.
const altered=bridge.sync(bundle,null,'1992-06-26',[{id:'stone_finale',choice:'preempt'}]);
assert.equal(altered.state.statuses.b01c17s01,'altered');
assert.equal(altered.state.statuses.b01c17s02,'altered');
assert(!chapters.ending(catalog,'b06c27',restored,altered.state));
const html=fs.readFileSync(path.join(root,'novel.html'),'utf8');
assert(html.includes('storypacks/hogwarts-au/chapter-director.js?v=9'));
assert(html.includes('storypacks/hogwarts-au/world.js?v=15'));
assert(html.includes('PandoraHogwartsWorld.installChapterCatalog'));
assert(html.includes('PandoraHogwartsChapters.currentContext'));
assert(html.includes('PandoraHogwartsChapters.ending('));
assert(html.includes('hw.nextEvent(world,clock.date,clock.slot,clock.canon,text===hw.fastChoice,clock.house)'));
new Function(html.slice(html.indexOf('<script>')+8,html.lastIndexOf('</script>')));
console.log(JSON.stringify({test:'hogwarts-all-chapters',result:'PASS',
  chapters:catalog.summary.chapters,beats:catalog.summary.beats,causalEdges:55,
  interactive:catalog.summary.interactive,linked:catalog.summary.paired,
  offscreen:catalog.summary.offscreen,playableEncounters:observed.length,
  sevenYearCompletion:date.date}));
