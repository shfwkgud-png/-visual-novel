// Reading controls are local presentation preferences. No network or model calls.
(() => {
  const el = id => document.getElementById(id);
  const screen = el('gameScreen'), dock = el('inputBar');
  const prefs = el('preferences');
  const storyLabel = id => 'vn_reader_' + id;
  const get = key => { try { return localStorage.getItem(key); } catch { return null; } };
  function put(key,value) {
    try { localStorage.setItem(key,value); }
    catch { showStatToast('기기 저장 공간을 확인해 주세요.',true); return false; }
    return true;
  }
  function button(label, action, cls) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = cls; b.textContent = label; b.onclick = action;
    return b;
  }
  // Independent, device-local appearance. Opening this sheet never applies AI or audio settings.
  const design = el('displayDesign'), root = document.documentElement;
  const appearance = { homeDesign:'a', playDesign:'b' };
  for (const [key, fallback] of Object.entries(appearance)) {
    const saved = get(storyLabel(key));
    const value = saved === 'a' || saved === 'b' ? saved : fallback;
    root.dataset[key] = value;
    design.querySelector('input[name="'+key+'"][value="'+value+'"]').checked = true;
  }
  for (const opener of [el('homeDesignBtn'),el('playDesignBtn')]) {
    opener.onclick = () => {
      if (opener === el('playDesignBtn')) closeTopMenu();
      design.showModal();
    };
  }
  design.addEventListener('click', event => event.stopPropagation());
  el('designDone').onclick = () => design.close();
  design.onchange = ({target}) => {
    if (!Object.hasOwn(appearance,target.name) || !target.checked) return;
    root.dataset[target.name] = target.value;
    try { localStorage.setItem(storyLabel(target.name),target.value); }
    catch { el('designNotice').textContent = '기기 저장 공간이 부족하거나 저장이 차단되어 이번에만 적용됩니다.'; }
  };
  el('libraryFavorites').onclick = () => {
    const active = homeFilter === '즐겨찾기' && el('tabHome').classList.contains('active');
    switchMainTab('home');
    setHomeFilter(active ? '전체' : '즐겨찾기');
    el('genreChips').scrollIntoView({block:'start'});
  };
  const settings = ['Font','Size','Speed','Auto','Shade','Vol','Duck'];
  for (const id of settings) {
    const field = el('reader'+id), saved = get(storyLabel(id));
    if (saved !== null) {
      if (field.type === 'checkbox') field.checked = saved === '1';
      else if (!field.options || [...field.options].some(o=>o.value === saved)) field.value = saved;
    }
  }
  function apply() {
    const value = id => Number(el('reader'+id).value);
    const style = document.documentElement.style;
    document.documentElement.dataset.readingFont = el('readerFont').value;
    if (value('Size')) style.setProperty('--reading-size',value('Size')+'px');
    else style.removeProperty('--reading-size');
    style.setProperty('--shade',value('Shade')/100);
    window._readingSpeed = value('Speed');
    window._autoWait = value('Auto');
    Ambient.volume(value('Vol')/100,el('readerDuck').checked);
  }
  prefs.oninput = apply;
  prefs.onchange = event => {
    const node = event.target;
    put(storyLabel(node.id.slice(6)),node.type === 'checkbox' ? Number(node.checked) : node.value);
    apply();
  };
  apply();
  el('readOptions').onclick = () => {
    closeTopMenu();
    el('trackText').textContent = Ambient.title();
    prefs.showModal();
  };
  function art(on) {
    if (on) { prefs.close(); clearTimeout(autoTimer); }
    document.body.classList.toggle('art-only',on);
    el('restoreControls').hidden = !on;
    if (!on && autoPlay) scheduleAuto();
  }
  el('artView').onclick = () => art(true);
  el('restoreControls').onclick = () => art(false);
  document.addEventListener('keydown',e => {
    if (!el('restoreControls').hidden) { e.stopImmediatePropagation(); e.preventDefault(); art(false); }
  },true);
  const toggle = el('toggleChoices'), actions = el('manageReply');
  function fold(closed) {
    screen.classList.toggle('choicesClosed',closed);
    toggle.setAttribute('aria-expanded',String(!closed));
    toggle.textContent = '선택지 '+(el('choiceBox')?.childElementCount || 0)+'개 '+ (closed ? '보기' : '접기');
    measure();
  }
  function manage(open) {
    dock.classList.toggle('managing',open);
    actions.setAttribute('aria-expanded',String(open));
    if (open) fold(true);
  }
  function measure() {
    const box = el('choiceBox');
    const height = box?.offsetHeight || 0;
    document.documentElement.style.setProperty('--dock-choices',height ? (height+8)+'px':'0px');
  }
  const resize = new ResizeObserver(measure);
  let watched;
  function adapt() {
    const choices = el('choiceBox');
    if (choices !== watched) {
      resize.disconnect(); watched = choices;
      if (choices) resize.observe(choices);
      fold(!!userInput.innerText.trim());
    }
    if (!dock.offsetHeight) manage(false);
    if (choices) toggle.textContent = '선택지 '+choices.childElementCount+'개 ' + (screen.classList.contains('choicesClosed')?'보기':'접기');
    const setup = window._startPhase === 'setup';
    dock.classList.toggle('setup', setup && STORY?.id === 'hogwarts');
    dock.classList.toggle('opening',!!window._startPhase && window._startPhase !== 'playing' && gameHistory.at(-1)?.role !== 'user');
    if (setup) userInput.dataset.placeholder = STORY?.id === 'hogwarts' ? '이름이나 특징을 적어 주세요' : '이름 / 나이 / 특징';
    else if (!gameState?.combat) userInput.dataset.placeholder = '대사나 행동을 입력하세요';
    measure();
  }
  const observe = new MutationObserver(adapt);
  observe.observe(screen,{childList:true});
  observe.observe(dock,{attributes:true,attributeFilter:['style']});
  toggle.onclick=()=>{manage(false);fold(!screen.classList.contains('choicesClosed'));};
  actions.onclick=()=>manage(!dock.classList.contains('managing'));
  el('redoBar').addEventListener('click',()=>manage(false));
  userInput.addEventListener('input',()=>{manage(false);fold(!!userInput.innerText.trim());});
  userInput.addEventListener('focus',()=>manage(false));
  el('defaultPlayer').onclick = () => {
    if (userInput.innerText.trim()) return showStatToast('작성 중인 내용을 먼저 확인해 주세요.');
    userInput.textContent = '신입생';
    sendMessage();
  };
  const favKey = () => 'vn_reader_favorites_' + (backupDeviceAccount()||'local');
  function favorites() {
    try { const f=JSON.parse(get(favKey())); return Array.isArray(f)?f:[]; } catch {return [];}
  }
  function favorite(id) {
    const update = () => {
      const on = favorites().includes(id);
      b.textContent = on ? '★' : '☆';
      b.setAttribute('aria-pressed',String(on));
      b.setAttribute('aria-label',on ? '즐겨찾기 해제' : '즐겨찾기 추가');
    };
    const b = button('',()=>{
      const f=favorites();
      put(favKey(),JSON.stringify(f.includes(id)?f.filter(k=>k!==id):[id,...f]));
      update();renderCatalog();
    },'favoriteToggle');
    update();el('detailTitle').append(b);
    el('accessInfo').textContent = [!authToken() && '로그인 필요',needsAiSetup() && 'AI 연결 설정 필요'].filter(Boolean).join(' · ') || '현재 연결로 시작할 수 있습니다.';
  }
  function rename(n) {
    const key = slotKey(n), raw=bulkGet(key);
    if (!raw) return;
    const save=JSON.parse(raw);
    const label=prompt('저장 이름을 입력하세요. 비우면 기본 이름으로 돌아갑니다.',save.slotLabel||'');
    if (label === null || bulkGet(key)!==raw) return;
    save.slotLabel=label.trim().slice(0,36);
    const ctx=cloudReadContext(), id=STORY.id, next=JSON.stringify(save);
    storeManualSlot(key,next).then(ok=>{
      if (id!==STORY.id) return;
      if (!ok || bulkGet(key)!==next) return showStatToast('저장 이름을 바꾸지 못했습니다.',true);
      renderSlots();
      if (cloudWritesEnabled(ctx.scope,ctx.epoch)&&!cloudBackupBlocked(key)) syncLocalSlot(key,next).catch(()=>{});
    });
  }
  function relations(ordered) {
    const cards = el('statusBody').querySelectorAll('.char-card');
    const appointments = gameState.hogwarts?.world?.appointments || [];
    const lines = new Map();
    for (const row of dialogueLog) if (!row.pending && !row.isPlayer && row.char_id && row.text) lines.set(row.char_id,row);
    ordered.filter(id=>!id.startsWith('__H__')).forEach((id,i)=>{
      const node=cards[i]?.querySelector('.char-info'), line=lines.get(id);
      if (!node) return;
      if (line) node.append(button('최근 대사  “'+line.text.slice(0,56)+(line.text.length>56?'…':'')+'”',()=>{
        toggleStatus(); el('logQuery').value = line.speaker || '';
        el('onlyMarks').setAttribute('aria-pressed','false');
        toggleBacklog();
      },'memory-jump'));
      const meeting=appointments.filter(p=>p.actor===id && !gameState.hogwarts.world.finished?.[p.id] &&
        !gameState.hogwarts.world.calendarPassed?.includes(p.id) && p.date>=gameState.hogwarts.date)
        .sort((a,b)=>a.date.localeCompare(b.date)||a.slot-b.slot)[0];
      if (meeting) node.append(button('약속 · '+meeting.date+' · '+meeting.place,()=>{
        toggleStatus();openHogwartsCalendar();
      },'memory-jump'));
    });
  }
  let limit=100;
  const query=el('logQuery'), marks=el('onlyMarks');
  const speaker = e => e.isPlayer ? e.speaker || playerName : resolveSpeakerName(e.speaker) || e.speaker || '나레이션';
  function entries() {
    const term=query.value.toLocaleLowerCase().trim(), marked=marks.getAttribute('aria-pressed')==='true';
    return dialogueLog.filter(e=>!e.pending && (!marked || e.bookmarked) &&
      (!term || [speaker(e),e.speaker,e.text,e.playedOn].join(' ').toLocaleLowerCase().includes(term)));
  }
  function history(more=false) {
    const body=el('backlogBody'), height=body.scrollHeight;
    if (!more) limit=100;
    const rows=entries();
    body.replaceChildren();
    if (rows.length>limit) {
      const earlier=button('이전 대화 더 보기  ·  '+(rows.length-limit),()=>{limit+=100;history(true);},'');
      earlier.id='logMore';body.append(earlier);
    }
    for (const e of rows.slice(-limit)) {
      const row=document.createElement('div'), header=document.createElement('div'), line=document.createElement('div');
      row.className='log-entry';header.className='log-speaker';
      header.textContent=[speaker(e),e.playedOn].filter(Boolean).join('  ·  ');
      const star=button(e.bookmarked?'★':'☆',()=>{
        e.bookmarked=!e.bookmarked;
        star.textContent=e.bookmarked?'★':'☆';
        star.setAttribute('aria-pressed',String(e.bookmarked));
        autoSave();
        if (marks.getAttribute('aria-pressed')==='true') row.remove();
        if (!entries().length) history();
      },'log-mark');
      star.setAttribute('aria-label','책갈피');star.setAttribute('aria-pressed',String(!!e.bookmarked));
      header.append(star);
      line.className=e.isPlayer?'log-text log-player':'log-text';line.textContent=e.text;
      row.append(header,line);body.append(row);
    }
    el('backlogCopy').disabled=!rows.length;
    el('backlogCopyStatus').textContent=rows.length?'':'표시할 대화가 없습니다.';
    body.scrollTop=more?Math.max(0,body.scrollHeight-height):body.scrollHeight;
  }
  query.oninput=()=>history();
  marks.onclick=()=>{marks.setAttribute('aria-pressed',String(marks.getAttribute('aria-pressed')!=='true'));history();};
  function copyText(){return entries().map(e=>speaker(e)+'\n'+e.text).join('\n\n');}
  el('creatorPreview').onclick=()=>{
    const modal=el('authorPreview');
    el('previewName').textContent=el('cTitle').value||'제목 미입력';
    el('previewBody').textContent=[el('cDesc').value, '처음 등장하는 인물',Object.keys(cStartCharSel).filter(id=>cStartCharSel[id]).map(id=>cChars[id]?.name||id).join(', ')||'지정 없음',
      '시작 장면',el('cStartPrompt').value||'미입력','작품 세계관',el('cWorld').value||'미입력'].join('\n\n');
    modal.showModal();
  };
  // Count foreground reading time only. Do not write account credentials or scene text.
  const playKey = id => 'vn_reader_play_' + (backupDeviceAccount()||'local') + '_' + id;
  let since = 0, activeKey = '';
  function clock() {
    const now = performance.now();
    if (activeKey) {
      const ms = Math.max(0,Math.floor(now-since));
      try { localStorage.setItem(activeKey, String((Number(get(activeKey))||0)+ms)); } catch {}
    }
    activeKey = !document.hidden && screen.offsetHeight > 0 && STORY?.id ? playKey(STORY.id) : '';
    since = now;
  }
  function playLabel(id) {
    const min = Math.floor(Number(get(playKey(id))||0)/60000);
    return min>0 ? ' · 이 기기 '+ (min>=60?Math.floor(min/60)+'시간 ':'') + (min%60)+'분' : '';
  }
  new MutationObserver(clock).observe(screen,{attributes:true,attributeFilter:['style']});
  document.addEventListener('visibilitychange',clock);
  window.addEventListener('pagehide',()=>{clock();activeKey='';});
  window.addEventListener('pageshow',clock);
  window.PandoraReader={history,entries,copyText,relations,favorites,favorite,rename,adapt,playLabel};
})();
