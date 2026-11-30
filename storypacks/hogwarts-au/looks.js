/* Hogwarts scene outfits and first-person event illustrations. */
(function(root,factory){
  'use strict';
  const api=factory();
  if(typeof module!=='undefined'&&module.exports) module.exports=api;
  if(root) root.PandoraHogwartsLooks=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const own=(obj,key)=>!!obj&&Object.prototype.hasOwnProperty.call(obj,key);
  const object=value=>value&&typeof value==='object'&&!Array.isArray(value)?value:{};
  const idOK=id=>typeof id==='string'&&/^[a-z][a-z0-9_]*$/.test(id);
  const outfitOK=(card,key)=>key==='default'||(['yule','quidditch'].includes(key)&&own(card?.outfits,key));
  const spritePath=url=>typeof url==='string'&&/^sd_samples\/characters\/hogwarts\/[a-z0-9_/]+\.webp$/.test(url);
  const dormBackground=/^(?:gryffindor_|hufflepuff_|ravenclaw_|slytherin_)?dormitory$/;
  const cgPath=(url,key)=>typeof url==='string'&&(
    /^sd_samples\/cg\/hogwarts\/[a-z0-9_/]+\.webp$/.test(url)||
    (/^[a-z][a-z0-9_]*\/(deepthroat|facial)$/.test(key)&&url===`r2:nsfw_hogwarts_${key.replace('/','_')}`)
  );

  function snapshot(outfits,characters){
    const result={};
    for(const [id,key] of Object.entries(object(outfits)))
      if(idOK(id)&&own(characters,id)&&outfitOK(characters[id],key)) result[id]=key;
    return result;
  }
  function sprite(card,emotion,outfit){
    if(!card) return null;
    if(outfit!=='default'&&outfitOK(card,outfit)){
      const images=object(card.outfits[outfit]);
      const url=images[emotion]||images.normal;
      if(spritePath(url)) return url;
    }
    return card.emoImgs?.[emotion]||card.img||null;
  }
  function url(key,scenes,characters){
    const entry=typeof key==='string'&&own(scenes,key)?scenes[key]:null;
    return entry&&cgPath(entry.url,key)&&(!characters||entry.kind==='story'||sameFace(entry,characters))?entry.url:null;
  }
  function sameFace(entry,characters){
    return idOK(entry?.actor)&&own(characters,entry.actor)&&characters[entry.actor]?.img===entry.portrait;
  }
  function acceptCG(data,state,characters,scenes,activeIds,clock){
    const key=typeof data?.cg==='string'?data.cg:null;
    if(!key||!url(key,scenes)) return null;
    const entry=scenes[key],visuals=object(data.visuals);
    if(entry.kind==='story'){
      if(key==='story/sorting_hat'||visuals.action!=='story_reveal'||!entry.years.includes(clock?.year)) return null;
      return entry.backgrounds.includes('*')||entry.backgrounds.includes(state.background)?key:null;
    }
    if(!sameFace(entry,characters)) return null;
    const present=new Set(entry.kind!=='dorm'&&Array.isArray(activeIds)?activeIds:[]);
    for(const line of Array.isArray(data.dialogue)?data.dialogue:[]){
      if(idOK(line?.char_id)) present.add(line.char_id);
      if((entry.kind==='bath'||entry.kind==='adult'||entry.kind==='dorm')&&Array.isArray(line?.onstage))
        for(const actor of line.onstage) if(idOK(actor)) present.add(actor);
    }
    if(!present.has(entry.actor)) return null;
    const outfit=state.outfits[entry.actor]||'default';
    if(entry.outfit!==outfit) return null;
    if(entry.kind==='romance'){
      if(visuals.cgPartner!=='player'||visuals.cgConsent!=='mutual') return null;
    }else if(entry.kind==='adult'){
      if(visuals.action!=='adult'||visuals.cgPartner!=='player') return null;
      if(entry.moment&&visuals.cgMoment!==entry.moment) return null;
    }else if(entry.kind==='flying'){
      if(visuals.action!=='flying'||outfit!=='quidditch') return null;
    }else if(entry.kind==='bath'){
      if(state.background!=='prefects_bathroom'||visuals.action!=='bathing') return null;
    }else if(entry.kind==='dorm'){
      if(present.size!==1||visuals.action!=='dorm_seated'||visuals.cgPartner!=='player') return null;
      if((clock?.slot!==2&&clock?.slot!==3)||!dormBackground.test(state.background)) return null;
      if(entry.background!=='dormitory'&&entry.background!==state.background) return null;
    }else return null;
    return key;
  }
  function scene(previous,data,background,characters,scenes,activeIds,clock){
    const prior=object(previous),bg=typeof background==='string'?background:prior.background||null;
    const changed=bg!==prior.background;
    const outfits=changed?{}:snapshot(prior.outfits,characters);
    if(changed&&bg==='ballroom')
      for(const id of Object.keys(characters||{})) if(own(characters[id]?.outfits,'yule')) outfits[id]='yule';
    for(const [id,key] of Object.entries(snapshot(object(data?.visuals).outfits,characters))) outfits[id]=key;
    const next={version:1,background:bg,outfits,cg:null};
    if(!changed&&prior.dormDate&&prior.dormDate===clock?.date) next.dormDate=prior.dormDate;
    next.cg=clock?.sorting&&bg==='great_hall'&&url('story/sorting_hat',scenes,characters)
      ?'story/sorting_hat':acceptCG(data||{},next,characters,scenes,activeIds,clock);
    if(next.cg&&scenes[next.cg].kind==='dorm'){
      if(next.dormDate&&next.cg!==prior.cg) next.cg=null;
      else next.dormDate=clock.date;
    }
    return next;
  }
  function line(previous,dialogue,characters,scenes){
    const prior=object(previous),outfits=snapshot(prior.outfits,characters);
    const id=dialogue?.char_id,key=dialogue?.outfit;
    if(idOK(id)&&own(characters,id)&&outfitOK(characters[id],key)) outfits[id]=key;
    const next={version:1,background:prior.background||null,outfits,cg:url(prior.cg,scenes)?prior.cg:null};
    if(prior.dormDate) next.dormDate=prior.dormDate;
    if(next.cg){
      const entry=scenes[next.cg];
      if(entry.kind!=='story'&&(!sameFace(entry,characters)||entry.outfit!==(outfits[entry.actor]||'default'))) next.cg=null;
    }
    return next;
  }
  function prompt(characters,scenes,state,year,actors){
    const inScene=id=>!actors||actors.has(id);
    const looks=Object.entries(characters||{}).filter(([id,c])=>inScene(id)&&c?.outfits)
      .map(([id,c])=>id+'='+Object.keys(c.outfits).filter(k=>outfitOK(c,k)).join('/'));
    const storyArt=Object.entries(scenes||{}).filter(([key,e])=>e.kind==='story'&&key!=='story/sorting_hat'&&e.years.includes(year)&&url(key,scenes,characters))
      .map(([key,e])=>key+' ('+e.setting+(e.backgrounds.includes('*')?'':' / 배경 '+e.backgrounds.join(', '))+')');
    const available=Object.entries(scenes||{}).filter(([key,e])=>inScene(e.actor)&&url(key,scenes)&&sameFace(e,characters));
    const pictures=available.filter(([,e])=>e.kind!=='adult'&&e.kind!=='bath'&&e.kind!=='dorm')
      .map(([key,e])=>key+'('+e.kind+','+e.outfit+(e.setting?'; '+e.setting:'')+')');
    const baths=available.filter(([,e])=>e.kind==='bath').map(([key])=>key);
    const dorms=available.filter(([,e])=>e.kind==='dorm').map(([key])=>key);
    const adultIds=[...new Set(available.filter(([key,e])=>e.kind==='adult'&&/\/(deepthroat|facial)$/.test(key)).map(([,e])=>e.actor))];
    const localAdultIds=[...new Set(available.filter(([,e])=>e.kind==='adult'&&e.moment).map(([,e])=>e.actor))];
    if(!actors&&!looks.length&&!pictures.length&&!baths.length&&!dorms.length&&!adultIds.length&&!localAdultIds.length&&!storyArt.length) return '';
    return '\n\n## 호그와트 장면 의상·유저 시점 삽화\n'
      +'현장 인물이 하는 말은 dialogue에 화자별로 쓴다. 크래브=crabbe, 고일=goyle. 플레이어가 말을 건 상대는 자기 말투로 직접 답한다. 말없이 모습을 보이는 행동은 dialogue에 {"speaker":"나레이터","char_id":null,"onstage":["인물ID"],"text":"눈앞의 행동"} 형식으로 넣는다. onstage에는 이 순간 화면에 보일 한두 인물만 적는다. 다른 장소의 일이나 대화 중 언급한 사람은 빼고, 같은 행동을 narration에 중복하지 않는다.\n'
      +'실제 현재 장면에 맞는 그림만 고른다. 의상은 dialogue 항목의 outfit에 default/yule/quidditch를 넣고, 복장이 바뀌는 응답에는 visuals.outfits에도 char_id별로 적는다. yule=무도회 예복, quidditch=참가 선수의 경기복이다. 관중을 경기복으로 갈아입히지 않는다. 없는 의상·CG 키는 만들지 않는다.\n'
      +'의상 목록: '+looks.join(' · ')+'\n'
      +'CG 목록: '+pictures.join(' · ')+'\n'
      +(storyArt.length?'소품·크리처 그림: '+storyArt.join(' · ')+'\n플레이어가 물건이나 크리처를 직접 보는 순간에만 해당 cg 키와 visuals.action="story_reveal"을 넣는다. 소문이나 과거 이야기에서 언급한 경우, 멀리 있거나 이미 가려진 경우에는 쓰지 않는다. 그림을 쓰려고 발견이나 등장을 앞당기지 않는다. 퍽스(fawkes), 아라고그(aragog), 벅빅(buckbeak), 디멘터(dementors), 나기니(nagini)는 실제로 눈앞에 나타났을 때 onstage에 넣을 수 있다.\n':'')
      +(dorms.length?'기숙사 침실 CG: '+dorms.join(' · ')+'\n저녁이나 밤에 기숙사 침실에서 둘이 대화하던 중, 상대가 실제로 침대 가장자리에 살짝 기대어 앉아 플레이어를 내려다보는 순간에만 해당 키와 visuals.action="dorm_seated", visuals.cgPartner="player"를 넣는다. 해당 인물이 대사 또는 onstage에 있어야 한다. 공용실과 다른 인물이 함께 있는 장면에는 쓰지 않는다. 이 그림을 보여주려고 장면이나 자세를 새로 만들지는 않는다.\n':'')
      +(baths.length?'반장 욕실 CG: '+baths.join(' · ')+'\n반장 욕실(prefects_bathroom)에서 대상 인물이 실제로 욕조에 들어가 있는 때만 visuals.action="bathing"과 함께 해당 CG를 고른다. /bath_reclining은 옆으로 기대 앉은 자세, /bath_witcher는 양팔을 욕조 양쪽에 걸치고 다리를 앞으로 뻗은 자세, /bath_manga는 두 손을 머리 뒤에 받친 자세다. 현재 자세에 해당하는 컷이 없으면 cg=null이다.\n':'')
      +(adultIds.length?'성인용 CG: '+adultIds.map(id=>id+'/deepthroat, '+id+'/facial').join(' · ')+'\n':'')
      +(localAdultIds.length?'추가 성인용 CG 대상: '+localAdultIds.join(', ')+' (각 인물의 /hair_tie, /cheek_pull, /resting, /hairline)\n':'')
      +'cg는 위의 정확한 키 또는 null이다. 함께 춤·데이트·손잡기 같은 친밀한 순간이 유저와 실제로 성립한 때에만 romance 그림을 쓴다. visuals.cgPartner="player", visuals.cgConsent="mutual"를 함께 적는다. NPC끼리의 동행·춤에는 유저 시점 CG를 쓰지 않는다. 호감 점수만으로 관계·동의를 확정하지 않는다. 기존 배우자·파트너·가족 관계를 임의로 지우지 않으며, 실제 RP에서 달라진 관계가 있다면 그 경위를 따른다. 현장에 없거나 이미 죽은 인물을 삽화 때문에 등장시키지 않는다.\n'
      +(adultIds.length||localAdultIds.length?'성인용 CG는 이 성인 AU에서 플레이어와 해당 인물이 함께하는 실제 성인 장면에서만 쓴다. visuals.action="adult"과 visuals.cgPartner="player"를 함께 적는다. /deepthroat와 /facial은 해당 행위가 실제로 진행될 때만 고른다. 해당하지 않는 장면에서는 cg=null이다.\n':'')
      +(localAdultIds.length?'추가 컷의 정확한 순서: /hair_tie=상대가 머리를 묶는 순간(visuals.cgMoment="before_deep"), /cheek_pull=머리를 묶은 뒤, 헤어라인 전 볼을 살짝 당기고 입을 보여주는 순간(visuals.cgMoment="after_hair_tie"), /hairline=딥 진행 중 플레이어가 상대의 머리카락을 누르는 순간(visuals.cgMoment="during_deep"). /resting=방 안에서 플레이어와 둘이 함께 있는 베드 장면 직전(visuals.cgMoment="before_bed")은 별개다. 이 순간이 실제 서사에 없으면 해당 CG를 쓰지 않는다. 이 네 컷 외에는 cgMoment를 쓰지 않는다.\n':'')
      +'비행 CG는 실제 빗자루 탑승 장면에서만, 해당 인물의 quidditch 의상과 visuals.action="flying"을 함께 쓴다. 삽화의 복장과 현재 복장을 일치시킨다. 장면이 끝나면 cg=null. visuals는 표시 메타데이터이므로 NPC가 말로 설명하지 않는다.\n'
      +'현재 착장: '+JSON.stringify(Object.fromEntries(Object.entries(snapshot(state?.outfits,characters)).filter(([id])=>inScene(id))));
  }
  return {snapshot,sprite,url,acceptCG,scene,line,prompt};
});
