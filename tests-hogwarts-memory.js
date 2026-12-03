'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const {append, select} = require('./storypacks/hogwarts-au/memory.js');
const hp = '헤르미온느 그레인저';
const line = (text, id='hermione', speaker=hp) => ({char_id:id,speaker,text,emotion:'normal'});
const bookQuery = {input:'헤르미온느, 그때 약속한 책갈피의 색과 책 제목을 다시 알려줄래?',
  cast:['hermione'],room:'library'};

test('immutable turn evidence serializes a parent link and exact dialogue without state or visual payloads',()=>{
  const scene = {dialogue:[line('  약속은 그대로야.\n같이 보자. ')],narration:'창문이 열렸다.',
    state_update:{inventory:{heavy:'x'.repeat(10000)}},chronicle:['창문이 열렸다.','창문이 열렸다.']};
  const original = append(null,1,'(혼자 적는다.)',scene,[{id:'hermione',name:hp}],'library');
  const next = append(original.id,2,'',{},[],'');
  const fork = append(original.id,2,'',{},[],'');
  assert.notEqual(next.id,fork.id);assert.equal(next.parentId,original.id);assert.equal(original.parentId,null);
  for (const value of [original,original.lines,original.lines[0],original.cast,original.facts])
    assert(Object.isFrozen(value));
  assert.deepEqual(original.facts,['창문이 열렸다.']);
  assert.equal(original.lines[0].text,scene.dialogue[0].text);
  assert(!JSON.stringify(original).includes('inventory'));
  scene.dialogue[0].text='교체';scene.chronicle[0]='변경';
  assert.equal(original.lines[0].text,'  약속은 그대로야.\n같이 보자. ');
  const window = {crypto:require('node:crypto')};
  vm.runInNewContext(fs.readFileSync(require.resolve('./storypacks/hogwarts-au/memory.js'),'utf8'),window);
  assert.equal(typeof window.PandoraHogwartsMemory.select,'function');
});

test('a 1000-turn archive retrieves the long-ago attributed book promise within the fixed input budget',()=>{
  const records = [];
  let parent = null;
  for (let turn=1;turn<=1000;turn++) {
    const answer = turn===3 ? '목요일 오후 여기서 은빛 책갈피를 끼운 『달무리 식물도감』을 같이 보자.' :
      '오늘의 과제 '+turn+'번은 태양 위치를 관찰한 뒤 기록하는 일이야.';
    const record = append(parent,turn,'어떤 과제를 할까?',{dialogue:[line(answer)],narration:'교실에서 종이 울린다.'},
      ['hermione'],turn===3?'library':'classroom');
    records.push(record);parent=record.id;
  }
  records.reverse();
  const result = select(records,bookQuery);
  assert.match(result,/3턴 헤르미온느 그레인저 발화 · 목요일 오후 여기서 은빛 책갈피.*달무리 식물도감/);
  assert.equal(result.split('은빛 책갈피').length,2);
  assert(result.length<=2200);
  assert(result.length*100<JSON.stringify(records).length,'prompt cost is independent of sending the full archive');
  const future = append(parent,1001,'',{dialogue:[line('책갈피는 황동이야.')]},['hermione'],'library');
  assert(!select(records,bookQuery).includes('황동'),'a sibling save is not in this chain');
  assert(select([future,...records],bookQuery).includes('황동'));
  assert.equal(select(records,{input:'퀴디치 빗자루 정비',cast:['hermione'],room:'classroom'}),'');
});

test('private input, bystanders and first-person quotes retain the correct knowledge boundaries',()=>{
  const entry = append(null,22,'나는 선생님께도 비밀로 하고 초록색 암호를 속으로만 되뇌었다.',
    {dialogue:[line('책갈피는 은빛이야.'),line('나는 호박 파이를 가져왔어.','ron','론 위즐리')],
      narration:'식탁 아래에서 종이가 떨어졌다.',chronicle:['종이가 둥근 식탁 아래에 떨어졌다.']},
    ['hermione','ron'],'great_hall');
  assert.equal(select([entry],{input:'비밀 암호가 뭐였지?',cast:['ron']}),'');
  assert.equal(select([entry],{input:'책갈피의 색',cast:['ron']}),'');
  assert.match(select([entry],{input:'암호',cast:[]}),/플레이어 입력 \(본인 기록\).*초록색 암호/);
  assert.match(select([entry],{input:'암호',cast:['ron'],perspective:'player'}),/본인 기록/);
  assert.match(select([entry],{input:'호박 파이',cast:['ron']}),/론 위즐리 발화 · 나는 호박 파이/);
  assert.match(select([entry],{input:'둥근 식탁',cast:[]}),/연대기 · 종이가 둥근 식탁/);
  const malformed = {turn:23,cast:{},lines:{},facts:true};
  assert.match(select([malformed,entry],{input:'둥근 식탁',cast:[]}),/연대기 · 종이가 둥근 식탁/);
  assert.match(select([malformed,entry],bookQuery),/책갈피는 은빛/);
});

test('a newer explicit correction takes precedence, keeps its original wording and stays within the character cap',()=>{
  const old = append(null,2,'',{dialogue:[line('책갈피는 은빛이야.')]},['hermione'],'library');
  const fresh = append(old.id,88,'',{dialogue:[line('정정할게. 책갈피는 금빛이야.')]},['hermione'],'library');
  const result = select(JSON.parse(JSON.stringify([fresh,old])),bookQuery);
  assert.match(result,/88턴 헤르미온느 그레인저 발화 \(정정\) · 정정할게. 책갈피는 금빛이야/);
  assert(!result.includes('은빛'));
  const long = append(null,6,'',{dialogue:[line('바람 소리가 들렸다. '.repeat(400)+'바다달맞이꽃 도감을 꺼냈어.')]},['hermione'],'library');
  const query = {...bookQuery,input:'바다달맞이꽃은?'};
  for (const cap of [0,40,110,200,2200]) assert(select([long],query,cap).length<=cap);
  assert(select([long],query,200).includes('바다달맞이꽃'));
  // Inflected and compound Korean words can match the text of the original voice line.
  assert(select([long],{...query,input:'달맞이꽃에도 물을 줄까?'}).includes('바다달맞이꽃'));
});

test('the actual addressee remembers a directly stated fact and preference, including from older records',()=>{
  const replies = {dialogue:[line('응, 기억할게.'),line('이제 시간이 됐어.','ron','론 위즐리')]};
  const pet = append(null,1,'헤르미온느, 내 고양이 이름은 루루야.',replies,['hermione','ron'],'library');
  const tea = append(pet.id,2,'헤르미온느야, 나는 복숭아 차를 좋아해.',replies,['hermione','ron'],'library');
  const records = JSON.parse(JSON.stringify([tea,pet])); // existing archive shape; neither answer repeats the fact
  const ask = (input,cast) => select(records,{input,cast,room:'great_hall'});
  assert.match(ask('헤르미온느, 내 고양이 이름은 뭐였지?',['hermione','ron']),
    /1턴 플레이어가 헤르미온느 그레인저에게 직접 한 말 · 내 고양이 이름은 루루야\./);
  assert.match(ask('내가 좋아하는 차는 뭐였지?',['hermione']),/복숭아 차를 좋아해/);
  assert(!ask('론, 내 고양이 이름은 뭐였지?',['ron','hermione']).includes('루루'));
  assert(!ask('무슨 차를 좋아했지?',['ron']).includes('복숭아'));
  const changed = append(tea.id,5,'헤르미온느, 정정할게 복숭아 차보다 홍차를 더 좋아해.',
    replies,['hermione'],'great_hall');
  const after = select([changed,...records],{input:'헤르미온느, 복숭아 차를 좋아했지?',cast:['hermione']});
  assert(after.includes('홍차를 더 좋아해'));assert(!after.includes('나는 복숭아 차를 좋아해.'));
});

test('ambiguous, private, mixed and quoted directions never become an NPC hearing a player statement',()=>{
  const inputs=['내 고양이 이름은 루루야.',
    '헤르미온느, 내 고양이 이름은 속으로만 루루라고 생각해.',
    '헤르미온느, 내 고양이 이름은 루루라고 말하려 했어.',
    '헤르미온느, (고양이 이름이 루루라는 메모를 숨긴다.)',
    '헤르미온느, 책을 받아. 내 고양이 이름 루루는 일기에만 적었어.',
    '헤르미온느, 책을 받아\n내 고양이 이름은 루루야.',
    '헤르미온느, 론이 “내 고양이 이름은 루루야”라고 말했어.',
    '헤르미온느, 내 고양이 이름은 루루라고 했다가 말을 삼켰어.',
    '헤르미온느, 내 고양이 이름이 루루야?'];
  const query={input:'헤르미온느, 내 고양이 이름은 뭐였지?',cast:['hermione']};
  for(const input of inputs){
    const r=append(null,1,input,{dialogue:[line('응.')]},['hermione'],'library');
    assert(!select([r],query).includes('루루'),input);
  }
  const noReply=append(null,1,'헤르미온느, 내 고양이 이름은 루루야.',
    {dialogue:[line('조금 기다려.','ron','론 위즐리')]},['hermione','ron'],'library');
  assert(!select([noReply],query).includes('루루'));
  const twins=append(null,1,'해리, 내 고양이 이름은 루루야.',
    {dialogue:[line('응.','harry1','해리 김'),line('응.','harry2','해리 박')]},['harry1','harry2'],'library');
  assert(!select([twins],{input:'해리, 내 고양이 이름은?',cast:['harry1']}).includes('루루'));
});

test('a confirmed transfer remains attached to its former plan when the reply names no object',()=>{
  const old=append(null,10,'언제 보낼까?',{dialogue:[line('서고의 봉인 서류를 내일 정오에 보내자.')]},['hermione'],'library');
  const query={input:'서고의 봉인 서류 약속을 기억해?',cast:['hermione'],room:'library'};
  const done=append(old.id,11,'그거 이미 어제 보냈잖아.',
    {dialogue:[line('맞아. 어제 부엉이로 보냈어.')]},['hermione'],'corridor');
  const remembered=select([done,old],{...query,excludeIds:new Set([done.id])});
  assert.match(remembered,/11턴.*이행 확인.*어제 부엉이로 보냈어.*이행된 당시 계획/);
  assert.doesNotMatch(remembered,/\n10턴/);
  const named=append(old.id,11,'확실해?',{dialogue:[line('봉인 서류는 어제 부엉이로 보냈어.')]},['hermione'],'corridor');
  assert.match(select([named,old],query),/이행 확인.*봉인 서류는 어제 부엉이로 보냈어/);
  for(const text of ['어제 안 보냈어.','어제 보냈다는 소문을 들었어.','어제 부엉이로 보냈어?','별개인 등기 편지를 어제 보냈어.']){
    const unrelated=append(old.id,11,'그거 이미 어제 보냈잖아.',{dialogue:[line(text)]},['hermione'],'corridor');
    assert.doesNotMatch(select([unrelated,old],query),/이행 확인/,text);
  }
  const other=append(old.id,11,'',{dialogue:[line('봉인 서류는 어제 보냈어.','ron','론 위즐리')]},['ron'],'corridor');
  assert.doesNotMatch(select([other,old],query),/이행 확인/);
  const anotherPlan=append(old.id,11,'',{dialogue:[line('내일 저녁에 도서관의 도감을 보내자.')]},['hermione'],'library');
  const ambiguous=append(anotherPlan.id,12,done.input,{dialogue:done.lines},['hermione'],'corridor');
  assert.doesNotMatch(select([ambiguous,anotherPlan,old],query),/이행 확인/);
  const next=append(done.id,12,'다른 일이 있어.',{dialogue:[line('모레 정오에 서고의 봉인 서류 사본을 보내자.')]},['hermione'],'library');
  const result=select([next,done,old],query);
  assert.match(result,/12턴.*모레 정오/);
  assert.match(result,/11턴.*이행 확인/);
});

test('a vocative and repeated book scenery cannot crowd out a rare attributed clue in long scenes',()=>{
  const clue='목요일 오후 여기서 은빛 책갈피를 끼운 『달무리 식물도감』을 같이 보자.';
  const archive=[];
  for(let turn=1;turn<=30;turn++){
    const narration=Array.from({length:10},(_,n)=>
      '헤르미온느는 책을 서가에 두고 '+turn+'번째 묶음에서 '+(n+1)+'번째 색인 카드를 꺼냈다.').join(' ');
    const dialogue=Array.from({length:4},(_,n)=>line('책을 읽고 '+(turn+n)+'번째 표본을 확인한 다음 관찰 결과를 적어 보자. '.repeat(2)));
    if(turn===2)dialogue.unshift(line(clue));
    archive.unshift(append(archive[0]?.id,turn,'관찰 결과를 적어 둔다.',{narration,dialogue},['hermione'],'library'));
  }
  const older=archive.slice(3); // the three most recent scenes are already sent verbatim
  const withName=select(older,bookQuery), without=select(older,{...bookQuery,input:bookQuery.input.split(', ')[1]});
  assert.equal(withName,without);
  assert.match(withName.split('\n')[1],/2턴 헤르미온느 그레인저 발화/);
  assert(withName.includes(clue));
  assert(!withName.includes('색인 카드'));
  assert(withName.length<250,'do not spend the remaining budget on weaker matches');
  const dups=['복숭아 차를 좋아해.','복숭아 차를 좋아해!'].map((t,i)=>
    append(null,i+1,'',{dialogue:[line(t)]},['hermione'],'library'));
  assert.equal(select(dups.reverse(),{input:'어떤 복숭아 차를 좋아해?',cast:['hermione']}).split('복숭아 차를 좋아해').length,2);
});
