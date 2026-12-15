'use strict';
/* Offline living-world integration & regression test.
   node tests-hogwarts-world.js
   Tests deterministic story choices, calendar, NPC memory and 433 canon beats. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const dir=path.join(__dirname,'storypacks','hogwarts-au');
const clock=require(path.join(dir,'time.js'));
const world=require(path.join(dir,'world.js'));
const engine=require(path.join(dir,'canon-engine.js'));
const bridge=require(path.join(dir,'canon-bridge.js'));
const read=(p)=>JSON.parse(fs.readFileSync(path.join(dir,p),'utf8'));
const meta=read('canon-index.json'),cast=read('cast.json');
const bundle=bridge.compile(engine,meta,meta.books.map(b=>read(b.path)),cast);

assert.equal(bundle.ledger.events.length,433);
assert.equal(bundle.dates.b01c07s01,'1991-09-01');
assert.equal(bundle.dates.b01c10s01,'1991-10-31');
assert.equal(bundle.dates.b02c08s01,'1992-10-31');
assert.equal(bundle.dates.b04c32s01,'1995-06-24');
assert.equal(bundle.dates.b06c27s01,'1997-06-12');
assert.equal(bundle.dates.b06c29s01,'1997-06-13');
assert(bundle.dates.b06c29s01 > bundle.dates.b06c27s01);
assert.equal(bundle.dates[bundle.ledger.events.at(-1).id],'1998-05-02');
assert.equal(bridge.sync(bundle,null,'1991-09-01',[]).progress.committed,15);
const beforeTroll=bridge.sync(bundle,null,'1991-10-30',[]).state;
assert.match(bridge.context(bundle,beforeTroll),/친구 무리로 굳어지기 전/);
const afterTroll=bridge.sync(bundle,beforeTroll,'1991-10-31',[]).state;
assert.match(bridge.context(bundle,afterTroll),/세 사람의 우정이 형성됐다/);

let c=clock.createState(),s=world.createState();
assert.equal(clock.advance(c,'친구에게 말한다').advanced,false);
assert.equal(clock.advance(c,'▶ 다음 일정').advanced,false);
assert.equal(clock.chooseHouse(c,'🐍 슬리데린').ok,true);
assert.equal(clock.chooseHouse(c,'🦁 그리핀도르').ok,false);
assert.equal(world.nextEvent(s,c.date).id,'first_invitations');
let e=world.nextEvent(s,c.date),p=world.offer(s,e);
assert.equal(p.choices.length,4);
assert.equal(p.choices.filter(x=>x.includes('malfoy')).length,1);
assert.equal(world.resume(JSON.parse(JSON.stringify(s))).mode,'offer');
let shifted=clock.moveToScene(c,e.date,e.slot);
assert(shifted.advanced);
assert.equal(c.date,'1991-09-03');
assert.equal(clock.moveToScene(c,'1991-09-02',0).advanced,false);
assert.equal(clock.advance(c,'너와 더 오래 이야기하고 싶어').advanced,false);
assert.equal(c.date,'1991-09-03');
let scene=world.start(s,p.choices.find(x=>x.includes('hermione')));
assert.deepEqual(scene.actors,['hermione'],'the Slytherin meeting is offstage on the library branch');
assert.equal(scene.id,'first_invitations');
assert.equal(world.resume(JSON.parse(JSON.stringify(s))).mode,'active');
const study='헤르미온느와 함께 과제를 마치고 도서관을 나왔다. 말포이는 모임에 오지 않은 당신에게 불만을 표시했다.';
assert(world.recordOutcome(s,{event_id:'first_invitations',summary:study,evidence:study,complete:true,
  choice:'hermione',ties:{hermione:3,malfoy:-1}},study,{date:c.date,turn:1,actors:['hermione','malfoy']}));
assert(!world.finish(s).offscreen.includes('헤르미온느는 혼자'));
assert.equal(s.ties.hermione,3);
assert.equal(s.ties.malfoy,-1);
assert.equal(s.agency.first_circle,'hermione');
assert.equal(world.finish(s),null);
const winter=world.EVENTS.find(x=>x.id==='winter_choice');
assert(world.offer(s,winter).intro.includes('학기 초 모임에 오지'));
assert.equal(world.ending(s),null);
assert.equal(world.isNext('▶ 다음 장면 — 다음 사건·일상으로 진행'),true);
assert.equal(world.isFinish('▶ 장면 마치기 — 결과를 확정하고 이어가기'),true);
assert.equal(world.isNext('▶ 다음 장면을 자세히 설명한다'),false);
assert.equal(world.nextEvent(world.createState(),'1992-06-27').year,1,'summer routine remains in the first school year');
assert.equal(world.nextEvent(world.createState(),'1993-01-01').year,2,'winter routine remains in the second school year');
const freeTalk=world.createState();
world.offer(freeTalk,world.EVENTS.find(x=>x.id==='halloween_troll'));
world.startAmbient(freeTalk);
assert.equal(world.noteAction(freeTalk,'교수에게 트롤의 위치를 알린다'),true);

assert.doesNotMatch(world.context(world.createState()),/아직 초면/);
const seenMalfoy=[{char_id:'malfoy',bgFile:'potions',text:'지난 과제는 네가 맡기로 했잖아.'},
  {speaker:'나레이터',bgFile:'potions',text:'두 사람은 작별하기 전에 짧게 입을 맞췄다.'},
  {isPlayer:true,bgFile:'potions',text:'말포이는 모르는 플레이어의 추측'},
  {char_id:'malfoy',bgFile:'potions',text:'오늘도 같은 자리에서 기다릴게.'},
  {char_id:'malfoy',bgFile:'potions',pending:true,text:'아직 나오지 않은 약속'},
  {isPlayer:true,bgFile:'potions',text:'자리를 떠난다.'},
  {char_id:'albus',bgFile:'great_hall',text:'다른 사람에게 한 약속'}];
const oldRecall=world.encounterRecall(seenMalfoy,['malfoy'],{malfoy:{name:'드레이코 말포이'}},
  {potions:{label:'지하 교실'}},'potions');
assert.match(oldRecall,/드레이코 말포이.*지하 교실.*짧게 입을 맞췄다/);
assert.match(oldRecall,/오늘도 같은 자리에서 기다릴게/);
assert.doesNotMatch(oldRecall,/플레이어의 추측|아직 나오지 않은 약속|다른 사람에게 한 약속/);
const privateLog=[
  {char_id:'malfoy',bgFile:'potions',text:'양피지는 내일 여기서 돌려줘. 약속이야.'},
  {isPlayer:true,bgFile:'potions',text:'솥을 준비해 정제를 시작한다.'},
  {speaker:'나레이터',bgFile:'potions',sprites:['malfoy'],text:'말포이가 떠난 빈 실습실에서 은백색 응결액이 완성됐다.'},
  {isPlayer:true,bgFile:'hidden_room',text:'약병과 양피지를 마호가니 장식장에 감춘다.'},
  {speaker:'나레이터',bgFile:'hidden_room',text:'두 물건은 장식장 뒤편의 비밀 홈에 은닉됐다.'},
  {isPlayer:true,bgFile:'potions',text:'말포이에게 약병을 어디에 숨겼는지 몰래 전한다.'},
  {char_id:'malfoy',bgFile:'potions',text:'이제 어디 있는지 알겠어.'},
  {isPlayer:true,bgFile:'potions',text:'두 번째 병도 몰래 밀봉한다.'},
  {speaker:'나레이터',bgFile:'potions',pending:true,text:'두 번째 병의 밀봉을 마쳤다.'}
];
const knowledge=world.encounterRecall(privateLog,['malfoy'],{malfoy:{name:'드레이코 말포이'}},
  {potions:{label:'지하 교실'},hidden_room:{label:'필요의 방'}},'potions');
const [witnessed,unseen]=knowledge.split('## 목격·전달이 확인되지 않은 플레이어 행동 (GM 참고)');
assert.match(witnessed,/양피지는 내일 여기서 돌려줘/);
assert.doesNotMatch(witnessed,/응결액이 완성|장식장 뒤편/);
assert.match(unseen,/정제를 시작한다.*응결액이 완성/);
assert.match(unseen,/필요의 방.*마호가니 장식장에 감춘다.*비밀 홈에 은닉됐다/);
assert.doesNotMatch(unseen,/두 번째 병|말포이에게 약병을 어디에 숨겼는지 몰래 전한다/);
assert.match(unseen,/이후 실제로 목격했거나 전달받았거나 단서로 알아낸 장면/);
assert.match(world.encounterRecall(privateLog,[],{},{},null),/응결액이 완성/);
const planLog=[
  {isPlayer:true,bgFile:'library',text:'그 봉인 서류는 언제 보낼까?'},
  {char_id:'hermione',bgFile:'library',text:'서고의 봉인 서류를 내일 정오에 보내기로 약속하자.'},
  {isPlayer:true,bgFile:'corridor',text:'그거 이미 어제 보냈잖아.'},
  {char_id:'hermione',bgFile:'corridor',text:'맞아. 어제 부엉이로 보냈어.'},
  {isPlayer:true,bgFile:'library',text:'안녕.'},
  {char_id:'hermione',bgFile:'library',text:'왔구나. 책을 읽고 있었어.'}
];
const planCards={hermione:{name:'헤르미온느 그레인저'}};
const planRooms={library:{label:'도서관'},corridor:{label:'복도'}};
const returning=world.encounterRecall(planLog,['hermione'],planCards,planRooms,'library');
assert.match(returning,/\[복도\] 이행 확인: 어제 부엉이로 보냈어.*이행된 당시 계획/);
const soloEvening=world.encounterRecall(planLog,[],planCards,planRooms,'dormitory');
assert.match(soloEvening,/최근 약속의 이행 확인 \(GM 참고\)/);
assert.match(soloEvening,/헤르미온느 그레인저의 확인: 어제 부엉이로 보냈어/);
const unfinished=planLog.map((line,i)=>i===3?{...line,text:'아직 보낸 적 없어.'}:line);
assert.doesNotMatch(world.encounterRecall(unfinished,[],planCards,planRooms,'dormitory'),/최근 약속의 이행 확인/);
assert.match(world.context(freeTalk),/성공 확정 아님/);
assert.equal(world.finish(freeTalk),null,'intent alone must wait for a scene result');
const reported='교수는 트롤이 있는 복도의 위치를 전달받고 다른 교직원에게 대응을 요청했다.';
assert(world.recordOutcome(freeTalk,{event_id:'halloween_troll',summary:reported,evidence:reported,
  complete:true,choice:'freeform',ties:{}},reported,{date:'1991-10-31',turn:1}));
world.finish(freeTalk);
assert.equal(freeTalk.decisions[0].choice,'freeform');
assert.deepEqual(freeTalk.decisions[0].actions,['교수에게 트롤의 위치를 알린다']);


// Earned, non-automatic alternate finale: clues from two distinct earlier events.
let alt=world.createState(),ac=clock.createState();
clock.chooseHouse(ac,'🦅 레번클로');
let eventCount=0;
while (eventCount++<30) {
  let ev=world.nextEvent(alt,ac.date);
  if(!ev||ev.year>1)break;
  const offer=world.offer(alt,ev);
  assert(offer);
  clock.moveToScene(ac,ev.date,ev.slot);
  let selected=offer.choices.find(x=>{
    if(ev.id==='first_quidditch')return x.includes('investigate');
    if(ev.id==='mirror_rumor')return x.includes('records');
    if(ev.id==='stone_finale')return x.includes('preempt');
    return x.includes('skip');
  });
  assert(selected,'Missing eligible choice: '+ev.id);
  assert(world.start(alt,selected),'Could not select '+ev.id);
  if(!selected.includes('] skip')){
    const confirmed={
      first_quidditch:'빗자루에 걸린 방해 마법을 조사해 이상 징후를 기록으로 남겼다.',
      mirror_rumor:'도서관 기록에서 돌을 노리는 자의 접근 경로를 찾아 증거를 확보했다.',
      stone_finale:'교수들은 두 자료를 대조한 뒤 퀴렐을 조사하고 마법사의 돌을 경비했다.'
    }[ev.id];
    assert(world.recordOutcome(alt,{event_id:ev.id,summary:confirmed,evidence:confirmed,complete:true,
      choice:world.parseChoice(selected).optionId,ties:{}},confirmed,{date:ev.date,turn:eventCount}));
  }
  assert(world.finish(alt),'Could not finish '+ev.id);
}
assert(alt.decisions.some(x=>x.id==='stone_finale'&&x.choice==='preempt'));
const branch=bridge.sync(bundle,null,'1992-06-26',alt.decisions);
assert.equal(branch.state.statuses.b01c17s01,'altered');
assert.equal(branch.state.statuses.b01c17s02,'altered');
assert.equal(branch.state.world.stone_destroyed,true);
assert.equal(branch.progress.pending,0);

const unknown=world.createState();
const originalFinale=world.offer(unknown,world.EVENTS.find(x=>x.id==='stone_finale'));
assert(!originalFinale.choices.some(x=>x.includes('preempt')));
assert.equal(world.start(unknown,'▶ 선택 [stone_finale] preempt — unearned'),null);

// Run a complete 7-school-year episode flow entirely offline.
c=clock.createState();clock.chooseHouse(c,'🐍 슬리데린');s=world.createState();
let count=0,seen=new Set(),canonState=null,year1=0;
while(count++<130) {
  const ev=world.nextEvent(s,c.date);
  if(!ev)break;
  assert(!seen.has(ev.id),'Duplicate event '+ev.id);
  seen.add(ev.id);
  const move=clock.moveToScene(c,ev.date,ev.slot);
  assert.notEqual(move.reason,'clock-rewind');
  assert.notEqual(move.reason,'invalid-event-time');
  assert(clock.valid(c));
  const offered=world.offer(s,ev);
  assert(offered&&(ev.schoolBoundary||offered.choices.length>=3));
  const chosen=ev.schoolBoundary?world.startAmbient(s):world.start(s,offered.choices.at(-1));
  assert(chosen);
  assert(world.finish(s));
  if(ev.year===1)year1++;
  const snap=JSON.parse(JSON.stringify({c,s}));
  assert(clock.valid(snap.c)&&world.valid(snap.s));
  // Background canon is committed after player decision; never witnessed offscreen.
  const res=bridge.sync(bundle,canonState,c.date,s.decisions);
  canonState=res.state;
  assert(!Object.keys(canonState.witnessed).length);
}
assert(year1>=11,'Missing year-one core events');
assert(seen.has('battle_of_hogwarts'));
assert(seen.has('year_awards_7'));
assert.equal(c.date,'1998-06-30');
assert.equal(world.nextEvent(s,c.date),null);
assert.equal(bridge.sync(bundle,canonState,c.date,s.decisions).progress.committed,433);
assert.equal(engine.playerKnowledge(bundle.ledger,canonState).some(x=>x.fact.includes('퀴렐이 볼드모트의 숙주')),false);
assert.equal(world.ending(s).title,'호그와트 이후의 삶'); // skipped battle, fallback route

const school=require('./storypacks/hogwarts-au/school-year.js');
const legacy={...clock.createState(),date:'1991-09-23',house:'그리핀도르',world:world.createState()};
const snapshot=JSON.stringify(legacy);
const baseline=school.scoreboard(legacy);
assert.equal(baseline.standings.length,4);
assert(baseline.standings.every(row=>row.points!==0),'all houses earn points offscreen');
assert.equal(JSON.stringify(legacy),snapshot,'reading scores does not alter a legacy save');
const actual={char_id:'mcgonagall',text:'민수, 급우를 도왔으니 그리핀도르에 10점을 준다.'};
assert.deepEqual(school.record(legacy,legacy.date,[{...actual,char_id:'harry'}],1,'민수'),[]);
assert.deepEqual(school.record(legacy,legacy.date,[{...actual,text:'조건이 맞으면 그리핀도르에 10점을 줄 수 있다.'}],1,'민수'),[]);
assert.equal(school.record(legacy,legacy.date,[actual],1,'민수').length,1);
assert.deepEqual(school.record(legacy,legacy.date,[actual],1,'민수'),[]);
assert.deepEqual(school.record(legacy,legacy.date,[actual],2,'민수'),[]);
assert.equal(school.scoreboard(legacy).playerPoints,10);
assert.deepEqual(school.scoreboard(JSON.parse(JSON.stringify(legacy))),school.scoreboard(legacy));

const classDay={...legacy,date:'1991-09-25',world:world.createState()};
const quirrell={char_id:'quirrell',text:'정확한…… 이해입니다, 김형조 군. 오늘 토론은…… 매우 인상적이었습니다. 그리핀도르에 5점을……'};
const continuation={char_id:'quirrell',text:'주겠습니다……'};
assert.deepEqual(school.record(classDay,classDay.date,[quirrell],5,'김형조'),[]);
assert.deepEqual(school.record(classDay,classDay.date,[quirrell,{...continuation,char_id:'harry'}],5,'김형조'),[]);
assert.deepEqual(school.record(classDay,classDay.date,[quirrell,{...continuation,text:'줄까요?'}],5,'김형조'),[]);
assert.equal(school.record(classDay,classDay.date,[quirrell,continuation],5,'김형조')[0].delta,5);
assert.equal(school.scoreboard(classDay).standings.find(row=>row.house==='그리핀도르').points,50);
assert.equal(school.scoreboard(classDay).playerPoints,5);
assert.deepEqual(school.record(classDay,classDay.date,[quirrell,continuation],5,'김형조'),[]);
const cut={...quirrell,text:'김형조 군. 그리핀도르에서 5점을…… 깎겠습니다.'};
assert.equal(school.record(classDay,classDay.date,[cut],6,'김형조')[0].delta,-5);
assert.equal(school.scoreboard(classDay).playerPoints,0);
const noAward={char_id:'mcgonagall',text:'그리핀도르에 10점을 주지는 않겠다.'};
assert.deepEqual(school.record(classDay,classDay.date,[noAward],7,'민수'),[]);
const twoAwards=[actual,{char_id:'snape',text:'민수, 복도에서 뛰었으니 그리핀도르에서 5점을 깎겠다.'}];
assert.deepEqual(school.record(classDay,classDay.date,twoAwards,7,'민수').map(x=>x.delta),[10,-5]);
assert.deepEqual(school.record(classDay,classDay.date,twoAwards,7,'민수'),[]);

const social={...clock.createState(),house:'그리핀도르',world:world.createState(),date:'1991-09-23',slot:1};
const cards={hermione:{name:'헤르미온느'}};
world.commitSocialTurn(social,'library',{dialogue:[{char_id:'hermione',text:'좋아, 내일 도서관에서 만나자.'}]},'내일 도서관에서 만나자.',1,cards);
const appt=social.world.appointments[0];assert(appt.anyTime);
clock.moveToScene(social,appt.date,2);
world.commitSocialTurn(social,'library',{dialogue:[{char_id:'hermione',text:'안녕.'}]},'안녕.',2,cards);
assert.equal(world.nextEvent(social.world,social.date,social.slot,null,false,social.house).id,appt.id);
assert.equal(world.calendarDestination(social,social.date,appt.id).slot,2);

const pickupClock={...clock.createState(),house:'그리핀도르',world:world.createState(),date:'1991-09-26',slot:1};
const fredCards={fred:{name:'프레드 위즐리'}};
const fredLine={char_id:'fred',text:'하하! 바로 그 추진력이지! 미적미적 간만 보다간 퍼시 녀석이 냄새 맡고 기숙사 복도 통금 빗장을 세 개나 걸어 잠글 텐데 말이야. 오늘 밤 벽감에 파이어위스키 플라스크랑 빈 방 약도, 확실하게 챙겨둘 테니까 아주 제대로 판을 벌여봐라. 대신 내기 잊지 마.'};
const fredReply={dialogue:[{...fredLine,appointment:{playerQuote:'모델이 지어낸 인용'}}]};
const beforePickup=structuredClone(pickupClock);
world.commitSocialTurn(pickupClock,'great_hall',fredReply,'그렇게 진행해.',12,fredCards);
const pickup=world.calendarEvents(pickupClock).find(p=>p.category==='약속');
assert.deepEqual([pickup.date,pickup.slot,pickup.title],['1991-09-26',3,'복도 벽감 물건 수령 · 프레드 위즐리']);
const routeToPickup=world.calendarDestination(pickupClock,pickup.date,pickup.id);
assert.equal(routeToPickup.background,'corridor');
assert.deepEqual(routeToPickup.actors,[]);
assert.match(routeToPickup.intro,/물건이 있는지 확인/);
world.restoreLatestAppointments(beforePickup,structuredClone(beforePickup),'great_hall',fredReply,'그렇게 진행해.',12,fredCards);
world.restoreLatestAppointments(beforePickup,structuredClone(beforePickup),'great_hall',fredReply,'그렇게 진행해.',12,fredCards);
assert.equal(beforePickup.world.appointments.length,1);
assert.equal(beforePickup.world.conversation,undefined);
for(const [player,text] of [
  ['그래.','오늘 밤 벽감에 약도를 챙겨둘까?'],
  ['그래.','시간이 되면 오늘 밤 벽감에 약도를 챙겨둘 테니 가져가.'],
  ['벽감에 놓지 마.',fredLine.text],
  ['그래.','만약 시간이 되면 오늘 밤 벽감에 약도를 챙겨둘게.'],
  ['좋아.','다음에 약도를 챙겨둘게.'],
  ['그래.','오늘 밤 같이 하자.']
]) {
  const hp={...pickupClock,world:world.createState()};
  world.commitSocialTurn(hp,'great_hall',{dialogue:[{char_id:'fred',text}]},player,13,fredCards);
  assert.equal(hp.world.appointments?.length||0,0,text);
}
const meetingCards={...cards,ron:{name:'론 위즐리'},harry:{name:'해리 포터'}};
const meetingState=()=>({...pickupClock,world:world.createState()});
const reply=(char_id,text)=>({char_id,text});
function speak(hp,turn,input,...dialogue) {
  world.commitSocialTurn(hp,'great_hall',{dialogue},input,turn,meetingCards);
}
const schedule=hp=>world.calendarEvents(hp).filter(row=>row.category==='약속')
  .map(row=>[row.date,row.slot,row.anyTime,row.title]);
for(const [actor,input,text,date,slot,anyTime,title] of [
  ['hermione','내일 오후 도서관에서 공부하자.','좋아. 내일 오후 도서관에서 보자.','1991-09-27',1,false,'도서관'],
  ['hermione','오늘 목요일 저녁 도서관에서 보자.','좋아. 오늘 목요일 저녁 도서관에서 보자.','1991-09-26',2,false,'도서관'],
  ['harry','내일 방과 후 퀴디치 경기장에서 연습하자.','좋아. 내일 방과 후 퀴디치 경기장에서 연습하자.','1991-09-27',2,false,'퀴디치 경기장'],
  ['harry','모레 밤 천문탑에서 만나자.','좋아. 모레 밤 천문탑에서 보자.','1991-09-28',3,false,'천문탑'],
  ['ron','다음 주 월요일 해그리드 오두막에서 만나자.','좋아. 다음 주 월요일 해그리드 오두막에서 보자.','1991-09-30',1,true,'해그리드의 오두막'],
  ['ron','내일 저녁 그리핀도르 공용실에서 만나자.','좋아. 내일 저녁 그리핀도르 공용실에서 보자.','1991-09-27',2,false,'그리핀도르 공용실'],
]){
  const hp=meetingState();
  speak(hp,1,input,reply(actor,text));
  assert.deepEqual(schedule(hp),[[date,slot,anyTime,title+' 약속 · '+meetingCards[actor].name]],input);
}
const offersState=meetingState();
speak(offersState,1,'시간 있어?',reply('hermione','내일 저녁 도서관에서 공부할래?'),reply('ron','모레 안뜰에서 연습할래?'));
assert.deepEqual(schedule(offersState),[],'proposals alone do not appear on the calendar');
const reopened=JSON.parse(JSON.stringify(offersState));
speak(reopened,2,'시간표를 잠시 확인한다.',reply('ron','난 짐을 정리하고 있을게.'));
speak(reopened,3,'헤르미온느, 좋아.',reply('hermione','그래, 그때 봐.'),reply('ron','그래, 그때 봐.'));
assert.deepEqual(schedule(reopened),[['1991-09-27',2,false,'도서관 약속 · 헤르미온느']]);
speak(reopened,4,'론, 좋아. 그때 보자.',reply('ron','응, 거기서 봐.'));
assert.equal(schedule(reopened).length,2);
speak(reopened,5,'헤르미온느, 약속 취소하지 마.',reply('hermione','알겠어. 예정대로 할게.'));
assert.equal(schedule(reopened).length,2);
speak(reopened,6,'헤르미온느, 약속을 취소할게.',reply('hermione','알겠어. 다음에 보자.'));
assert.deepEqual(schedule(reopened),[['1991-09-28',1,true,'안뜰 약속 · 론 위즐리']]);
const legacyOffer=meetingState();
speak(legacyOffer,1,'언제 연습할까?',reply('ron','모레 안뜰에서 연습할래?'));
legacyOffer.world.conversation.offer={actor:'ron',text:legacyOffer.world.conversation.offers.ron};
delete legacyOffer.world.conversation.offers;
speak(legacyOffer,2,'응, 그러자.',reply('ron','그래, 거기서 봐.'));
assert.equal(schedule(legacyOffer).length,1);
const conditional=meetingState();
speak(conditional,1,'내일 저녁 도서관에서 만나자.',reply('hermione','시간이 되면 내일 저녁 도서관에서 보자.'));
assert.deepEqual(schedule(conditional),[]);
const canonicalMeeting=meetingState();
canonicalMeeting.date='1991-09-02';
const invitation=world.calendarDestination(canonicalMeeting,'1991-09-03','first_invitations');
assert(invitation.actors.includes('hermione')&&invitation.actors.includes('malfoy'));
const afterBattle={...social,date:'1998-06-30',world:world.createState()};
world.recoverMissedFinale(afterBattle);world.recoverMissedFinale(afterBattle);
assert.equal(afterBattle.world.decisions.length,1);
assert.equal(afterBattle.world.finished.battle_of_hogwarts.choice,'skip');
assert.equal(world.ending(afterBattle.world).title,'호그와트 이후의 삶');

const route=world.calendarDestination(legacy,'1992-09-02');
assert.equal(route.id,'year_awards_1','calendar jumps present the ceremony before crossing years');
assert.equal(route.intercepted,true);
legacy.date='1992-07-01';
legacy.world.finished.year_summer_1={choice:'observe'};
assert.equal(world.calendarDestination(legacy,'1992-09-02').id,'year_return_2');
const completed=school.scoreboard(legacy);
assert(completed.closed);
assert.equal(school.scoreboard({...legacy,date:'1992-09-01'}).standings.every(row=>row.points===0),true);
assert.deepEqual(school.scoreboard({...legacy,date:'1992-09-01'},1),completed);
const opening=school.scene(world.getEvent('year_return_2',legacy.world),legacy);
assert.match(opening.narration,/킹스크로스/);
assert(opening.choices.some(world.isNext));

// Built-in story must remain SFW-only and include reachable endings.
const storyScript=fs.readFileSync(path.join(dir,'story.js'),'utf8');
const window={};
new Function('window',fs.readFileSync(path.join(dir,'art.js'),'utf8'))(window);
new Function('window',storyScript)(window);
const pack=window.PANDORA_HOGWARTS_STORY;
assert(pack);
assert.equal(pack.id,'hogwarts');
assert.equal(pack.maxSprites,2);
assert.equal(pack.endings.length,5);
for (const id of ['malfoy','crabbe','goyle','anthony','michael']) {
  assert.equal(pack.characters[id].gender,'여성');
  assert.equal(cast.actors.find(actor=>actor.id===id).auGender,'female');
}
assert.match(pack.worldLore,/말포이는 경쟁 구도 속에서도 해리에게 사적인 호감/);
assert.match(pack.worldLore,/말포이와 주인공도 연애할 수 있다/);
assert.doesNotMatch(world.context(world.createState()),/점수로 연애|갑작스런 고백 금지/);
assert.match(pack.worldLore,/여성 말포이는 해리를 명성과 기숙사 경쟁의 맞수로 대하고, 론에게는 위즐리 가문의 형편과 가치관을 빌미로 비꼬며, 헤르미온느에게는 머글 태생이라는 혈통 편견/);
assert.match(pack.characters.ron.personality,/친구 곁에 서는 용기/);
assert(!('cgManifest' in pack));
const backgrounds=new Set(Object.values(pack.customBgs).map(entry=>entry.url));
const portraitBackgrounds=new Set(Object.values(pack.customBgs).map(entry=>entry.portraitUrl));
const portraits=new Set(Object.values(pack.characters).flatMap(card=>Object.values(card.emoImgs||{})));
assert.equal(backgrounds.size,93);
assert.equal(portraitBackgrounds.size,93);
assert(backgrounds.has('sd_samples/backgrounds/hogwarts/school_laundry.webp'));
assert(portraitBackgrounds.has('sd_samples/backgrounds/hogwarts/school_laundry_portrait.webp'));
assert.equal(portraits.size,330);
const outfits=new Set(Object.values(pack.characters).flatMap(card=>Object.values(card.outfits||{}).flatMap(Object.values)));
const eventCGs=new Set(Object.values(pack.eventCGs).map(entry=>entry.url));
const localEventCGs=[...eventCGs].filter(url=>url.startsWith('sd_samples/'));
const privateEventCGs=[...eventCGs].filter(url=>url.startsWith('r2:'));
const poseURLs=new Set(Object.values(pack.eventCGs).filter(e=>['pose','pose_frame'].includes(e.kind)).map(e=>e.url));
assert.equal(outfits.size,45);
assert.equal(localEventCGs.length,413);
assert.equal(privateEventCGs.length,86);
assert.equal(eventCGs.size,499);
for(const id of ['malfoy','selwyn'])
  assert.equal(pack.eventCGs[id+'/standing_bend_bikini']?.url,'sd_samples/cg/hogwarts/'+id+'/standing_bend_bikini_v1.png');
for(const url of privateEventCGs) assert.match(url,/^r2:nsfw_hogwarts_[a-z0-9_]+_(deepthroat|facial)$/);
for(const entry of Object.values(pack.eventCGs)) assert.equal(typeof entry.setting,'string');
const danceStudents='alicia angelina cho crabbe daphne fleur ginny goyle hannah hermione katie lavender luna malfoy marietta millicent padma pansy parvati penelope romilda susan hopkins selwyn'.split(' ');
assert.equal(Object.keys(pack.eventCGs).filter(key=>key.endsWith('/dance')).length,danceStudents.length);
for(const id of danceStudents){
  assert.equal(pack.eventCGs[id+'/dance'].outfit,'yule',id);
  assert.equal(pack.eventCGs[id+'/dance'].portrait,pack.characters[id].img,id);
}
assert(pack.eventCGs['hermione/dance']&&pack.eventCGs['ron/flying']);
const ron=pack.characters.ron;
assert(Object.values(ron.emoImgs).every(url=>url.endsWith('_v6.webp')));
assert.equal(pack.eventCGs['ron/flying'].portrait,ron.img);
assert.equal(pack.eventCGs['ron/flying'].url,'sd_samples/cg/hogwarts/ron/flying_v2.webp');
assert.equal(pack.eventCGs['george/flying'].portrait,pack.characters.george.img);
assert.equal(pack.eventCGs['hermione/together'].portrait,pack.characters.hermione.img);
const harry=pack.characters.harry;
assert.equal(pack.eventCGs['harry/flying'].portrait,harry.img);
assert.equal(pack.eventCGs['harry/flying'].url,'sd_samples/cg/hogwarts/harry/flying_v1.webp');
assert.equal(pack.eventCGs['harry/flying'].outfit,'quidditch');
for(const id of ['romilda','alecto']){
  const card=pack.characters[id];
  assert.equal(card.img,card.emoImgs.normal);
  assert.notEqual(card.emoImgs.smile,card.img,id);
  assert.equal(pack.eventCGs[id+'/together'].portrait,card.img,id);
  assert.equal(pack.eventCGs[id+'/together'].outfit,'default',id);
}
for (const [key, entry] of Object.entries(pack.customBgs)) {
  assert.equal(entry.portraitUrl, entry.url.replace(/\.webp$/, '_portrait.webp'), key);
}
for (const id of ['harry','ron','hermione','crabbe','goyle'])
  assert.equal(Object.keys(pack.characters[id].emoImgs).length,['harry','ron'].includes(id)?6:7);
for (const url of [...backgrounds,...portraitBackgrounds,...portraits,...outfits,...localEventCGs]) {
  assert.match(url,/^sd_samples\/(backgrounds|characters|cg)\/hogwarts\/[a-z0-9_/]+\.(?:webp|png)$/);
  const bytes=fs.readFileSync(path.join(__dirname,url));
  if(url.endsWith('.png')){
    assert(poseURLs.has(url),'PNG is an explicitly registered transparent pose: '+url);
    assert.equal(bytes.subarray(1,4).toString(),'PNG',url);
    assert.equal(bytes[25],6,'transparent RGBA: '+url);
  }else assert.equal(bytes.toString('ascii',8,12),'WEBP',url);
}
assert(!pack.characters.fred.emoImgs.angry);
assert.equal(Object.values(pack.characters).filter(card=>card.img).length,110);
for(const id of 'aragog buckbeak dementors fawkes nagini binns bloody_baron charlie colin dudley ernie_bus fat_lady firenze fudge lee nearly_headless_nick riddle stan vernon'.split(' ')){
  assert.equal(pack.characters[id].img,`sd_samples/characters/hogwarts/${id}/2d/1_neutral.webp`,id);
}
assert.equal(pack.characters.deen.img,pack.characters.dean.img);
assert.equal(pack.characters.moaning_myrtle.img,pack.characters.myrtle.img);
for(const year of [1991,1992,1995,1997]){
  for(const house of ['그리핀도르','레번클로','슬리데린','후플푸프']){
    for(const room of Object.keys(world.activities)){
      for (const id of world.classmates({date:year+'-09-09',slot:1,house},room))
        assert(pack.characters[id]?.emoImgs?.normal,'Missing daily encounter portrait: '+id);
    }
  }
}
const generated=JSON.parse(fs.readFileSync(path.join(__dirname,'docs/hogwarts-occasions-assets.json'),'utf8'));
assert.equal(generated.assets.length,231);
assert.equal(new Set(generated.assets.map(a=>a.target)).size,231);
const activeGenerated=new Set(generated.assets.filter(a=>a.active).map(a=>a.target));
assert.equal(activeGenerated.size,180);
for(const [id,version,count] of [['harry','v5',6],['percy','v2',3],['snape','v3',6],['crabbe','v4',6],['goyle','v4',6]]){
  const card=pack.characters[id];
  assert.equal(card.img,`sd_samples/characters/hogwarts/${id}/2d/1_neutral_${version}.webp`);
  const legacy=Object.values(card.emoImgs).filter(url=>!/\/(?:9_shy_v2|10_pleasure_v3)\.webp$/.test(url));
  assert.equal(new Set(legacy).size,count-(card.emoImgs.shy?1:0),id);
  for(const sprite of legacy) assert(activeGenerated.has(sprite),sprite);
}
for(const id of ['crabbe','goyle']){
  const card=pack.characters[id];
  assert(activeGenerated.has(card.outfits.yule.normal),id+' yule');
  for(const scene of ['dance','together']){
    const entry=pack.eventCGs[id+'/'+scene];
    assert.equal(entry.portrait,card.img,id+'/'+scene);
    assert(activeGenerated.has(entry.url),entry.url);
  }
}
for(const asset of generated.assets){
  const bytes=fs.readFileSync(path.join(__dirname,asset.target));
  assert.equal(require('node:crypto').createHash('sha256').update(bytes).digest('hex'),asset.sha256,asset.key);
  assert.equal(bytes.toString('ascii',12,16),'VP8L',asset.key+' expected lossless WebP');
  assert.equal(bytes[20],0x2f,asset.key);
  const dimensions=bytes.readUInt32LE(21);
  const width=(dimensions&0x3fff)+1,height=((dimensions>>>14)&0x3fff)+1;
  assert.equal(width,asset.width,asset.key);assert.equal(height,asset.height,asset.key);
  assert(height>width,asset.key+' must stay portrait');
}

const html=fs.readFileSync(path.join(__dirname,'novel.html'),'utf8');
assert(html.includes('storypacks/hogwarts-au/world.js?v=15'));
assert(html.includes('storypacks/hogwarts-au/canon-bridge.js?v=7'));
assert(html.includes('moveToScene(clock,upcoming.date,upcoming.slot)'));
assert(html.includes('gameState.hogwarts.world = PandoraHogwartsWorld.createState()'));
assert(html.includes('await syncHogwartsCanon()'));
assert(html.includes('World') && html.includes('7년의 여정을 돌아보고 결말'));
const start=html.indexOf('<script>'),end=html.lastIndexOf('</script>');
assert(start>=0&&end>start);
new Function(html.slice(start+8,end));
console.log(JSON.stringify({test:'hogwarts-living-world',result:'PASS',events:seen.size,
  firstYearEvents:year1,canonBeats:canonState.cursor,year7:c.date,
  alternateCanonBranch:branch.progress.altered,endingCount:pack.endings.length}));
