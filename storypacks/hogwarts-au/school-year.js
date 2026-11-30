(function(root,factory){
  const api=factory(
    root.PandoraHogwartsTime||(typeof require==='function'?require('./time.js'):null),
    root.PandoraHogwartsMagic||(typeof require==='function'?require('./magic.js'):null));
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  root.PandoraHogwartsSchoolYear=api;
})(globalThis,function(Time,Magic){
  'use strict';
  const houses=['그리핀도르','슬리데린','레번클로','후플푸프'];
  const teachers=new Set(['albus','mcgonagall','flitwick','snape','sprout','hooch','binns','sinistra',
    'quirrell','lockhart','lupin','moody','umbridge','slughorn','carrow_amy','carrow_al']);
  const dayMs=86400000;
  const timestamp=date=>Date.parse(date+'T00:00:00Z');
  const iso=time=>new Date(time).toISOString().slice(0,10);
  const closing=year=>(1991+year)+(year===1?'-06-26':'-06-30');
  const awardsId=year=>'year_awards_'+year;
  const summerId=year=>'year_summer_'+year;
  const returnId=year=>'year_return_'+year;
  const startDate=year=>(1990+year)+'-09-01';
  const pointAmounts={오:5,'십':10,열:10,'십오':15,열다섯:15,'이십':20,스무:20};
  const pause='(?:…+|\\.{2,})';
  const verbs='드립니다|드리죠|드리겠습니다|드릴게요|줍니다|준다|주겠습니다|주겠다|주지|주마|깎(?:는다|습니다|겠습니다|겠다|지)|(?:부여|수여|추가|가산|차감|감점)(?:합니다|한다|하겠습니다|하겠다|하죠|이다)?';
  const confirmed='(?=$|[\\s.,!…。！])(?!\\s*(?:않|못|말|아니|하지))';
  const target='('+houses.join('|')+')(?:에겐|에게|에서|에)\\s*(\\d{1,2}|오|십오|열다섯|십|열|이십|스무)\\s*점';
  const grant=new RegExp(target+'(?:을|이)?\\s*(?:'+pause+'\\s*)?('+verbs+')'+confirmed,'g');
  const fragment=new RegExp(target+'(?:을|이)?\\s*'+pause+'\\s*$');
  const answer=new RegExp('^\\s*(?:'+verbs+')'+confirmed);
  const uncertain=/[?？]|(?:줄|깎을|할)\s*(?:수|까)|만약|라면|예를 들어|점이라고|됐다고/;
  const prompt='기숙사 가감점은 교수의 확정된 대사에서만 기록한다. 정당한 사건이 있을 때 먼저 학생 이름과 이유를 말한 뒤 같은 대사에서 “그리핀도르에 5점을 준다” 또는 “슬리데린에서 5점을 깎겠다”처럼 말한다. 가능한 배점은 5·10·15·20점이며 같은 공로를 반복 포상하지 않는다. 기숙사 점수 자체를 상태 JSON에 써서 변경하지 않는다.';
  function record(hp,date,dialogue,turn,playerName,characters={}){
    if(!Time.valid(hp)||!hp.house||!hp.world||!Number.isSafeInteger(turn)||!Array.isArray(dialogue))return [];
    const year=Time.studyYear(date);
    if(date<startDate(year)||date>closing(year)||hp.world?.finished?.[awardsId(year)])return [];
    const ledger=Array.isArray(hp.world.houseAwards)?hp.world.houseAwards:[];
    if(ledger.some(row=>row.turn===turn&&row.date===date))return [];
    const added=[];
    for(const [i,line] of dialogue.entries()){
      if(!teachers.has(line?.char_id)||line.isPlayer||line.isPlayerLine||typeof line.text!=='string'||uncertain.test(line.text))continue;
      const next=dialogue[i+1];
      const continuation=fragment.test(line.text)&&next?.char_id===line.char_id&&
        !next.isPlayer&&!next.isPlayerLine&&typeof next.text==='string'&&!uncertain.test(next.text)
        ? answer.exec(next.text)?.[0].trim():null;
      const spoken=continuation?line.text.trim()+' '+continuation:line.text;
      for(const match of spoken.matchAll(grant)){
        const [,house,amount,verb]=match;
        const number=pointAmounts[amount]??Number(amount);
        if(![5,10,15,20].includes(number))continue;
        const delta=/깎|차감|감점/.test(verb)?-number:number;
        const text=spoken.trim().slice(0,200);
        const key=line.char_id+'|'+house+'|'+delta+'|'+text.replace(/\s/g,'');
        if(ledger.some(row=>row.date===date&&row.key===key)||added.some(row=>row.key===key))continue;
        const player=house===hp.house&&!!playerName&&line.text.includes(playerName);
        added.push({key,date,turn,house,delta,player,actor:characters[line.char_id]?.name||'담당 교수',reason:text});
      }
    }
    if(added.length)hp.world.houseAwards=ledger.concat(added);
    return added;
  }
  function sample(key){
    let value=2166136261;
    for(let i=0;i<key.length;i++)value=Math.imul(value^key.charCodeAt(i),16777619);
    return (value>>>0)%100;
  }
  const npcSeasons=new Map();
  function season(year){
    if(npcSeasons.has(year))return npcSeasons.get(year);
    const entries=[];
    for(let t=timestamp(startDate(year));t<=timestamp(closing(year));t+=dayMs){
      const date=iso(t),day=Magic.schoolDay(date);
      if(!day)continue;
      for(const house of houses){
        const roll=sample(date+'|class|'+house);
        if(roll<28)entries.push({date,house,delta:roll<7?10:5,reason:'수업 실습 우수'});
        else if(roll>95)entries.push({date,house,delta:-5,reason:'복도 규율 위반'});
      }
      if(day.weekday===5&&day.week%4===2){
        const match=houses.map(house=>({house,roll:sample(date+'|quidditch|'+house)})).sort((a,b)=>a.roll-b.roll);
        entries.push({date,house:match[0].house,delta:15,reason:'기숙사 퀴디치 경기 승리'});
      }
    }
    npcSeasons.set(year,entries);
    return entries;
  }
  function scoreboard(hp,year=Time.studyYear(hp.date)){
    const date=hp.date<closing(year)?hp.date:closing(year);
    const entries=season(year).filter(row=>row.date<=date);
    const awarded=(Array.isArray(hp.world?.houseAwards)?hp.world.houseAwards:[])
      .filter(row=>houses.includes(row.house)&&Number.isSafeInteger(row.delta)&&row.date>=startDate(year)&&row.date<=date);
    entries.push(...awarded);
    if(year===1&&date===closing(year)){
      if(hp.world?.finished?.stone_finale?.choice==='preempt')entries.push({
        date,house:hp.house,delta:30,player:true,reason:'마법사의 돌 보호에 기여한 공로'});
      else if(hp.canon?.statuses?.b01c17s02==='canonical')entries.push({
        date,house:'그리핀도르',delta:30,reason:'마법사의 돌 사건을 막은 학생들의 공로'});
    }
    entries.sort((a,b)=>a.date.localeCompare(b.date));
    const standings=houses.map(house=>({house,points:entries.reduce((sum,row)=>sum+(row.house===house?row.delta:0),0)}))
      .sort((a,b)=>b.points-a.points);
    return {year,standings,winners:standings.filter(row=>row.points===standings[0].points).map(row=>row.house),
      recent:entries.slice(-8).reverse(),playerPoints:entries.filter(row=>row.player).reduce((sum,row)=>sum+row.delta,0),
      closed:hp.date>closing(year)||!!hp.world?.finished?.[awardsId(year)]};
  }
  const transitions=[];
  for(let year=1;year<=7;year++){
    const date=closing(year),start=startDate(year);
    transitions.push({id:awardsId(year),year,date,slot:year===1?0:2,title:year+'학년 시상',background:'great_hall',schoolBoundary:'awards'});
    if(year>1)transitions.push({id:returnId(year),year,date:start,slot:0,title:year+'학년 개학',background:'platform_nine_three_quarters',schoolBoundary:'return'});
    if(year>1&&year<7)transitions.push({id:'year_farewell_'+year,year,date,slot:3,title:'학년 마지막 작별',background:'hogwarts_express_compartment',schoolBoundary:'farewell'});
    if(year<7)transitions.push({id:summerId(year),year,date:(1991+year)+'-07-01',slot:1,title:'여름 방학',background:'diagon_alley',schoolBoundary:'summer'});
  }
  function scene(event,hp){
    const {year,schoolBoundary}=event;
    const next='▶ 학사 장면 이어가기 — ';
    const jump=(id,date)=>'▶ 달력 이동 ['+id+'] '+date;
    if(schoolBoundary==='awards'){
      const board=scoreboard(hp,year);
      return {narration:year+'학년 마지막 연회\n\n'+board.standings.map(row=>
        (board.standings.findIndex(x=>x.points===row.points)+1)+'위 · '+row.house+' '+row.points+'점').join('\n')
        +'\n\n올해의 기숙사 컵은 '+board.winners.join('과 ')+'에게 돌아갔다.'
        +(board.playerPoints?' 당신의 올해 기숙사 기여는 '+(board.playerPoints>0?'+':'')+board.playerPoints+'점이다.':'')
        +(year===7?' 연회는 학교를 다시 세운 사람들과 돌아오지 못한 이들을 기억하는 시간으로 이어졌다.':''),
        choices:[year===7?'▶ 7년의 여정을 돌아보고 결말을 이야기한다':
          jump(year===1?'end_of_first_year':'year_farewell_'+year,event.date)]};
    }
    if(schoolBoundary==='farewell'){
      const friends=Object.entries(hp.world.ties||{}).filter(([,tie])=>tie>=3).sort((a,b)=>b[1]-a[1]);
      return {narration:'귀향 열차가 증기를 내뿜는다. '+(friends.length?'일 년 동안 가까워진 학생들이 객실 문에서 발걸음을 늦춘다.':'학생들은 짐을 올리고 서로 짧게 손을 흔든다.'),
        choices:[jump(summerId(year),(1991+year)+'-07-01'),'떠나기 전에 친한 학생이 남았는지 찾아본다.']};
    }
    if(schoolBoundary==='summer')return {narration:'종소리와 수업표가 한동안 멀어진다. 부엉이 편지를 띄우거나, 약속을 잡거나, 개학 준비로 넘어갈 수 있다.',
      choices:['부엉이 편지를 보내 방학 중 만날 수 있는지 묻는다.','필요한 교재를 사러 서점에 들른다.',
        jump(returnId(year+1),startDate(year+1))]};
    const arrival={
      2:'킹스크로스 역. 수레 바퀴 소리가 북적이는 승강장을 메운다. 당신은 여기서 학교로 가는 길을 직접 정한다.',
      3:'개학 열차가 짙은 구름 아래에서 기다린다. 빈 객실을 찾아도 좋고, 지난 학년의 친구를 찾아도 좋다.',
      4:'승강장에서 월드컵 이야기가 끊이질 않는다. 이제 그 소란을 뒤로하고 학교로 돌아가는 날이다.',
      5:'개학 열차의 객실마다 학교를 둘러싼 소문이 오간다. 승강장에 선 학생들의 분위기는 작년과 다르다.',
      6:'교직원들이 다시 문을 연 학교로 학생을 맞아들인다. 경비는 강화됐고, 누구와 먼저 이야기를 나눌지는 당신 몫이다.',
      7:'새 학년을 맞은 학교는 평소보다 긴장돼 있다. 익숙한 자리들이 보여도 그 자리를 지키는 사람이 모두 같지는 않다.'
    };
    return {narration:year+'학년 9월 1일\n\n'+arrival[year],
      choices:year===2?[next+'열차를 타고 호그와트로 향한다','승강장에서 해리와 론이 보이는지 살핀다.']
        :[next+'개학날 첫 장면을 이어간다','지난 학년의 친구에게 인사한다.']};
  }
  return Object.freeze({record,scoreboard,transitions,scene,prompt,awardsId,closing});
});
