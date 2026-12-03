/* Local evidence from accepted scenes. The caller supplies one save's ancestor chain in newest-first order. */
(function (root, factory) {
  'use strict';
  const api = factory(root.crypto || (typeof require === 'function' && require('node:crypto')));
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.PandoraHogwartsMemory = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (crypto) {
  'use strict';
  const text = value => typeof value === 'string' ? value : '';
  const normalized = value => value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  function castNames(cast) {
    const names = new Set();
    for (const person of Array.isArray(cast) ? cast : []) {
      for (const name of typeof person === 'string' ? [person] : [person?.id, person?.char_id, person?.name])
        if (text(name)) names.add(name);
    }
    return [...names];
  }

  function append(parentId, turn, playerText, scene, cast, room) {
    const lines = [];
    for (const line of Array.isArray(scene?.dialogue) ? scene.dialogue : []) {
      if (!text(line?.text).trim()) continue;
      lines.push(Object.freeze({speaker:text(line.speaker), char_id:text(line.char_id) || null, text:line.text}));
    }
    const facts = Array.isArray(scene?.chronicle) ? scene.chronicle.filter(v => text(v).trim()) : [];
    return Object.freeze({id:crypto.randomUUID(), parentId:parentId || null, turn, room:text(room),
      cast:Object.freeze(castNames(cast)), input:text(playerText), narration:text(scene?.narration),
      lines:Object.freeze(lines), facts:Object.freeze([...new Set(facts)])});
  }

  const stop = new Set(('그때 지난 예전 기억 기억나 다시 알려 알려줄래 알려줘 누구 무엇 무슨 어떻게 어떤 '+
    '그거 그것 이거 우리 내가 네가 너는 나는 뭔지 좀 또 전에 했지 했던 말해 말해줘 있었지 지금 '+
    '지난번 기억해 이야기 대해 뭐였지 뭐였더라 정확히 기억나는 알려주세요').split(' '));
  const recall = /기억|그때|예전|지난번|다시\s*(?:알려|말해)|뭐였|했더라|였더라/;
  const correction = /정정|바로잡|취소|번복|고쳐|수정|아니라|바꿨|바뀌었|바꾸기로/;
  const header = '[과거 기록 · 최신 정정 우선. 직접 한 말은 표시된 상대만 들었다. 서술·연대기·본인 기록은 다른 인물의 지식 근거가 아니다.]';
  const vocative = /^([\p{L}][\p{L} ]{0,35}?)[,，]\s*/u;
  function namesSpeaker(name, who) {
    return [who,who.split(/\s+/)[0]].some(part =>
      part && (name===part || name===part+'아' || name===part+'야'));
  }

  function addressedListener(raw, lines, actors, queryName, soloCast) {
    const address = vocative.exec(raw);
    if (!address || !actors.size) return null;
    const quote = raw.slice(address[0].length).trim();
    // A single spoken declaration can be attributed. Mixed stage directions, quoted speech
    // and internal thoughts remain player-only evidence, even with a name at the front.
    const sentence = quote.replace(/[.!！。…]+$/u,'');
    if (!sentence || /[\r\n.,，!！。?？…;；:“”"‘’'「」()（）[\]{}<>*]/u.test(sentence) ||
        /속으로|마음속|속마음|혼자(?:서|만)?\s*(?:생각|떠올|중얼)|혼잣말|되뇌|상상|말하지\s*(?:않|못)|말\s*대신|말하려|말할\s*뻔|(?:라|다|냐|자)고\s*(?:했|하|말|읽|적|썼|쓴|쓰|생각)|(?:척|시늉)(?:을|\s*하)/u.test(sentence) ||
        !/(?:야|요|습니다|입니다|어|아|해|지|게|자|래|거든|네|걸)$/u.test(sentence)) return null;
    const matching = new Map();
    for (const line of lines) {
      if (!text(line?.char_id) || !text(line.speaker) || !text(line.text).trim() ||
          !namesSpeaker(address[1],line.speaker)) continue;
      matching.set(line.char_id,line.speaker);
    }
    if (matching.size!==1) return null;
    const [[id,who]] = matching;
    if (!(actors.has(id)||actors.has(who)) || (queryName ? !namesSpeaker(queryName,who) : !soloCast)) return null;
    return {id,who,quote};
  }
  function searchTerms(input) {
    const words = new Map(), grams = new Set();
    for (const raw of normalized(input).match(/[가-힣a-z0-9]+/g) || []) {
      const term = raw.replace(/(?:이었더라|이었지|였더라|이었어|였지|인가요|인가|일까|이랑|에게|하고|에는|에서|으로|부터|까지|처럼|했던|한테|은|는|을|를|와|과|의|에|로|이|가)$/, '');
      if (!term || stop.has(term) || stop.has(raw)) continue;
      if (term.length === 1 && !/^[책색방꽃약돈날집차]$/.test(term)) continue;
      words.set(term, term.length === 1 ? 1 : 5 + Math.min(6,term.length));
      if (term.length > 2) for (let i=1; i<term.length && grams.size<40; i++)
        grams.add(term.slice(i-1,i+1));
      if (words.size >= 24) break;
    }
    for (const term of words.keys()) grams.delete(term);
    return {words,grams};
  }

  function excerpt(raw, offset, size) {
    if (raw.length <= size) return raw;
    // Keep the matching passage in a long speech, even if it was at the very end.
    const start = Math.max(0,Math.min(raw.length-size+2,offset-Math.floor(size/3)));
    const prefix = start ? '…' : '';
    const end = start+size-prefix.length-1;
    return prefix+raw.slice(start,end)+(end<raw.length ? '…' : '');
  }

  const schedule=/오늘|내일|모레|이따|다음\s*주|[월화수목금토일]요일|\d{1,2}월\s*\d{1,2}일/;
  const actions=[
    [/보내|보낼|넘겨|넘길|전달/, /보냈|넘겼|전달(?:했|을\s*마쳤|이\s*끝났)/],
    [/돌려주|돌려줄|반납/, /돌려줬|돌려주었|반납(?:했|을\s*마쳤)/],
    [/만나|만날|모일|모이/, /만났|만나고\s*왔|모였/],
  ];
  const itemWords=raw=>new Set((text(raw).match(/[가-힣]{3,}(?=[\s.,!?’”]|$)/g)||[])
    .filter(word=>/[을를은는]$/.test(word)).map(word=>word.slice(0,-1))
    .filter(word=>!/^(?:그거|그것|이거|이것|우리|너희|약속|용건|사안|오늘|내일|어제|아침|점심|정오|오후|저녁|밤|주말|이미|전달|반납|발송|직접)$/.test(word)));
  function clauses(raw) {
    return text(raw).replace(/“[^”]*”|"[^"]*"|‘[^’]*’|\([^()]*\)/g,'')
      .match(/[^.!?？\n]+[.!?？]?/g)?.map(clause=>clause.trim())||[];
  }
  const uncertain= /[?？]|아직|만약|아마|가정|하려고|할\s*뻔|것\s*같|다고\s*들었|다는\s*(?:말|얘기|소문)|(?:안|못)\s*(?:보냈|넘겼|전달|반납|돌려|만났|모였)|(?:하지|보내지|만나지|돌려주지)\s*(?:않|못)/;
  function resolvedPlans(records) {
    const resolved=new Map(), pending=new Map();
    // shortcut: link a named subject or a mutually confirmed reference to a single recent plan; retain ambiguous alternatives.
    for(let i=records.length-1;i>=0;i--){
      const record=records[i];
      if(!Array.isArray(record?.lines))continue;
      const input=text(record.input);
      for(const line of record.lines){
        if(!line?.char_id)continue;
        const actor=line.char_id;
        let open=pending.get(actor)||[];
        for(const clause of clauses(line.text)){
          if(uncertain.test(clause))continue;
          const finished=actions.findIndex(([,past])=>past.test(clause));
          if(finished>=0){
            const candidates=open.filter(plan=>plan.index>i&&plan.action===finished);
            const named=itemWords(clause);
            let matching=candidates.filter(plan=>[...named].some(word=>plan.items.has(word)));
            if(!named.size&&candidates.length===1&&candidates[0].index-i<=12&&
                !/속으로|생각만|마음속/.test(input)&&
                clauses(input).some(s=>!uncertain.test(s)&&actions[finished][1].test(s))){
              matching=candidates;
            }
            if(matching.length===1){
              const plan=matching[0];
              const resolution={actor,plan:plan.text,text:clause,record};
              for(const earlier of plan.lines)resolved.set(earlier,resolution);
              open=open.filter(other=>other!==plan);
            }
          }else if(schedule.test(clause)){
            const action=actions.findIndex(([future])=>future.test(clause));
            if(action>=0){
              const same=open.find(plan=>plan.action===action&&normalized(plan.text)===normalized(clause));
              if(same)same.lines.push(line);
              else open.push({index:i,action,text:clause,items:itemWords(clause),lines:[line]});
            }
          }
        }
        pending.set(actor,open.slice(-12));
      }
    }
    return resolved;
  }

  function select(records, query = {}, maxChars = 2200) {
    const limit = Math.floor(Number(maxChars));
    if (!Number.isFinite(limit) || limit<header.length+25 || !Array.isArray(records)) return '';
    const input = text(query.input).trim(), actors = new Set(castNames(query.cast));
    const address = vocative.exec(input), queryName = address?.[1];
    const addressed = queryName && ([...actors].some(name=>namesSpeaker(queryName,name)) ||
      records.some(record => Array.isArray(record?.lines) && record.lines.some(line =>
        text(line?.speaker) && namesSpeaker(queryName,line.speaker))));
    const privateRecall = !actors.size || query.perspective === 'player' || query.perspective === 'narrator';
    const {words,grams} = searchTerms(addressed ? input.slice(address[0].length) : input), allowRecent = recall.test(input);
    if (!words.size && !allowRecent) return '';
    const candidates = [], seen = new Set(), revisions = new Map(), frequencies = new Map();
    const resolved=resolvedPlans(records);
    let rank = 0;
    for (const record of records) {
      if (!record || query.excludeIds?.has(record.id)) continue;
      const recency = rank++;
      const overlap = Array.isArray(record.cast) && record.cast.some(name => actors.has(name));
      const sameRoom = !!query.room && query.room === record.room;
      function consider(raw, label, owner, scoped, resolution) {
        if (!text(raw).trim()) return;
        // A repeated actor name or a keyword in one sentence does not make every sentence in a long paragraph evidence.
        const passages = raw.length>320 ? raw.split(/(?<=[.!?。…])\s+/u) : [raw];
        for (const passage of passages) if (passage.trim()) rankPassage(passage,label,owner,scoped,resolution);
      }
      function rankPassage(raw, label, owner, scoped, resolution) {
        const content = normalized(raw), key = owner+'\n'+content;
        if (seen.has(key)) return;
        seen.add(key);
        let offset = 0, strongest = 0;
        const matches = [], partials = [], hits = [];
        for (const [term, weight] of words) {
          const pos = content.indexOf(term);
          if (pos < 0) continue;
          hits.push(term);
          if (weight > strongest) { strongest = weight; offset = pos; }
          if (term.length>1) matches.push(term);
        }
        for (const gram of grams) {
          const pos = content.indexOf(gram);
          if (pos >= 0) { partials.push(gram); if (!strongest) {offset=pos;strongest=2;} }
        }
        if (!hits.length && !partials.length && !(allowRecent && !words.size && scoped)) return;
        for (const key of [...hits,...partials]) frequencies.set(key,(frequencies.get(key)||0)+1);
        const newer = revisions.get(owner);
        if (matches.length && newer && matches.some(term => newer.has(term))) return;
        const amended = matches.length && correction.test(content);
        if (amended) {
          if (!newer) revisions.set(owner,new Set(matches)); else for (const term of matches) newer.add(term);
        }
        candidates.push({hits,partials,specific:!!matches.length || partials.length>=2,scoped,sameRoom,
          amended:!!amended,recency,raw,label,offset,turn:record.turn,resolution});
      }
      const lines = Array.isArray(record.lines) ? record.lines : [];
      for (const line of lines) {
        const narrator = line?.speaker === '나레이터' || line?.speaker === '나레이션';
        const scoped = actors.has(line?.char_id) || actors.has(line?.speaker);
        if (actors.size && !scoped && !(narrator && overlap)) continue;
        const who = line?.speaker || line?.char_id || '화자 미상';
        const resolution=resolved.get(line);
        consider(resolution?.plan||line?.text, narrator ? '서술' : who+' 발화', line?.char_id || who, scoped,resolution);
      }
      // Cast membership alone does not establish that a character heard dialogue or private input.
      if (!actors.size || overlap) {
        consider(record.narration,'서술','서술',false);
        for (const fact of Array.isArray(record.facts) ? record.facts : []) consider(fact,'연대기','연대기',false);
      }
      const said = addressedListener(text(record.input).trim(),lines,actors,queryName,query.cast?.length===1);
      if (said) consider(said.quote,'플레이어가 '+said.who+'에게 직접 한 말','플레이어→'+said.id,true);
      else if (privateRecall) consider(record.input,'플레이어 입력 (본인 기록)','플레이어',true);
    }
    if (!candidates.length) return '';
    const idf = new Map();
    for (const [key,frequency] of frequencies) idf.set(key,Math.log(1+(seen.size-frequency+0.5)/(frequency+0.5)));
    for (const item of candidates) {
      const exact = item.hits.reduce((n,key)=>n+words.get(key)*idf.get(key),0);
      const partial = item.partials.reduce((n,key)=>n+idf.get(key),0);
      // Overlapping n-grams help inflected/compound words; an exact term must not be counted again for every character pair.
      const lexical = exact + (exact ? Math.min(partial,exact*0.25) : partial);
      item.score = (lexical || 0.1)*(item.scoped?1.15:1)*(item.sameRoom?1.03:1)*(item.amended?1.15:1);
    }
    const hasSpecific = candidates.some(item=>item.specific);
    const ranked = hasSpecific ? candidates.filter(item=>item.specific) : candidates;
    ranked.sort((a,b)=>b.score-a.score || a.recency-b.recency);
    const strongest = ranked[0].score;
    let result = header;
    const rendered = new Set();
    for (const item of ranked) {
      if (item.score<strongest*0.4) break;
      if (!hasSpecific && rendered.size>=2) break;
      const resolution=item.resolution;
      const label = resolution ? '\n'+resolution.record.turn+'턴 '+item.label+' (이행 확인) · '
        : '\n'+item.turn+'턴 '+item.label+(item.amended?' (정정)':'')+' · ';
      const remaining = limit-result.length-label.length;
      if (remaining < 16) continue;
      const passage = resolution
        ? excerpt(resolution.text+' [이행된 당시 계획: '+resolution.plan+']',0,Math.min(420,remaining))
        : excerpt(item.raw,item.offset,Math.min(420,remaining));
      const key = item.label+'\n'+normalized(passage).replace(/[.!！。…]+$/u,'');
      if (rendered.has(key)) continue;
      rendered.add(key);
      result += label+passage;
    }
    return result===header ? '' : result;
  }
  return Object.freeze({append,select,resolvedPlans});
});
