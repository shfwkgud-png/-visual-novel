// PANDORA browser integration checks. Every external request is intercepted.
// No real login, real API key, external model call, or provider account is used.
// npm install --no-save --package-lock=false playwright@1.62.1
// npx playwright install --with-deps chromium
// node tests-browser.js
// Optional: PANDORA_BROWSER=webkit node tests-browser.js
// Optional local runtime reuse: PANDORA_BROWSER_EXECUTABLE=/path/to/chromium
'use strict';
const assert = require('assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const playwright = require('playwright');

const STORY_ID = 'u_browser_fixture';
const FIRST_INPUT = '검증자/25살/남/차분한 도서관 방문객';
const SECOND_INPUT = '책을 돌려주고 일곱 닢의 사례를 받는다.';
const THIRD_INPUT = '서가를 정리하고 두 닢의 사례를 받는다.';
const FIXTURE = {
  id: STORY_ID, title: '브라우저 검증 이야기', genre: '기타',
  desc: '네트워크를 차단한 자동 검증용 도서관 이야기.',
  worldLore: '평화로운 도서관이다. 모든 등장인물은 성인이다. 책을 정리하고 대화를 나눈다.',
  prologue: '조용한 도서관에 아침 햇살이 들어왔다.',
  startPromptText: '도서관에서 안내원에게 인사한다.',
  protagonist: { name: '검증자', desc: '25살 성인 방문객' },
  initialState: { status: '방문객', gold: 10, rep: 0, location: '도서관', time: '1일차 아침', injuries: [] },
  characters: { guide: { name: '안내원', role: '도서관 안내원', personality: '30살 성인. 친절하고 차분한 존댓말을 쓴다.' } },
  events: [], endings: [], startChars: ['guide'],
};
// Match a newly published creator story: it has startPrompt, not a built-in
// prologue or startPromptText. This is the legacy startup path that regressed.
const CUSTOM_START_FIXTURE = {
  id: 'u_browser_custom_start', title: '커스텀 시작 장면 검증', genre: '일상',
  desc: '성인 사서와 방문객이 조용한 도서관에서 약속을 지키는 이야기.',
  worldLore: '평화로운 도서관이다. 등장인물은 모두 성인이고, 지급과 수령이 끝난 거래만 기록한다.',
  protagonist: { name: '다온', desc: '26살 성인 방문객' },
  initialState: { status: '방문객', gold: 0, rep: 0, location: '도서관 접수대', time: '1일차 아침', injuries: [] },
  characters: { guide: { name: '민서', role: '도서관 사서', gender: '여성', age: '30살',
    personality: '30살 성인 사서. 영수증을 읽을 때는 반드시 “확인했습니다”라고 차분한 존댓말로 말한다.' } },
  customBgs: { library: { label: '도서관 접수대', url: 'https://fixture.invalid/library.png' } },
  startBg: 'library',
  startPrompt: '아침 도서관 접수대. 민서가 사례금 열 닢을 {이름}에게 지급하고 수령이 완료된 직후부터 시작한다.',
  startChars: ['guide'], events: [], endings: [],
};
const LONG_STORY_FIXTURE = {
  ...CUSTOM_START_FIXTURE,
  id: 'u_browser_long_session', title: '장기 저장·기억 전달 검증',
  desc: '50턴의 모의 응답으로 기억 전달과 저장 복원을 확인한다. 실제 모델 품질 검사가 아니다.',
  initialState: { ...CUSTOM_START_FIXTURE.initialState, gold: 7 },
  startPrompt: '민서와 다음 날 오전 10시 위층 열람실에서 장부를 확인하기로 이미 약속했다. 준호에게는 알리지 않았다. 오늘은 장부 1쪽부터 차례로 확인한다.',
  characters: { ...CUSTOM_START_FIXTURE.characters,
    friend: { name: '준호', role: '지하 서고의 기록원', age: '32살', personality: '약속을 전해 듣지 않은 성인 기록원.' } },
};
const LONG_PROMISE = '민서와 내일 오전 10시 위층 열람실에서 장부 확인. 준호에게 알리지 않음.';
const CLOUD_FIXTURE = {
  cfg: { orKey: 'fixture-cloud-key-never-read', freeTestMode: false, orModel: 'fixture-paid-setting-never-render' },
  'save:u_cloud_fixture': {
    gameState: { gold: 91, location: '도서관' }, turnCount: 7, savedAt: 1794355200000,
    gameHistory: [{ role: 'user', content: 'fixture-private-cloud-player-text' },
      { role: 'assistant', content: '{"narration":"fixture-private-cloud-story-text"}' }],
  },
  stories: { u_cloud_fixture: { title: 'fixture-private-cloud-episode-title' } },
  uploads: { faces: { guide: 'https://fixture.invalid/face.png' }, bgs: { library: 'https://fixture.invalid/library.png' } },
};
const CLOUD_DELETED_KEY = 'save:' + STORY_ID;
const CLOUD_PAST_SAVE = { dataVersion: 5, turnCount: 3, savedAt: 1794355100000,
  gameState: { gold: 17, location: '도서관', time: '1일차 아침' },
  gameHistory: [{ role: 'assistant', content: JSON.stringify({ narration: '보관된 세 번째 장면.', dialogue: [] }) }],
  dialogueLog: [], apiKey: 'fixture-old-key-must-not-be-imported' };
const ARTIFACTS = process.env.PANDORA_BROWSER_ARTIFACTS || path.join(os.tmpdir(), 'pandora-browser');
fs.mkdirSync(ARTIFACTS, { recursive: true });
const results = [];
let browser, server, serveGatedScene;

function deferred() {
  let resolve;
  return { promise: new Promise(r => { resolve = r; }), release: () => resolve() };
}

async function within(promise, label) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Timed out waiting for ' + label)), 12000);
    })]);
  } finally { clearTimeout(timer); }
}

// This server serves only checked-out test assets. It never proxies requests.
async function startServer() {
  const root = path.resolve(__dirname);
  server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/__fixture/stream' && serveGatedScene) { serveGatedScene(res); return; }
    const file = path.resolve(root, '.' + decodeURIComponent(pathname === '/' ? '/novel.html' : pathname));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404); res.end(); return;
    }
    const mime = { '.woff2': 'font/woff2', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', ETag: '"browser-fixture"' });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return 'http://127.0.0.1:' + server.address().port;
}

function sse(value) {
  const raw = typeof value === 'string' ? value : JSON.stringify(value);
  const events = [];
  for (let i = 0; i < raw.length; i += 53) {
    events.push('data: ' + JSON.stringify({ model: 'fixture/model:free', choices: [{ delta: { content: raw.slice(i, i + 53) } }] }));
  }
  events.push('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 100, cost: 0 } }));
  // CRLF and an unterminated final data line exercise production stream framing.
  return events.join('\r\n\r\n') + '\r\n\r\ndata: [DONE]';
}

function fixtureReply(kind, user) {
  if (kind === 'probe') return { ok: true };
  if (kind === 'choices') return { choices: ['안내원에게 책의 위치를 묻는다', '열람실을 둘러본다'] };
  // The recorder now also receives a settled-event ledger. Select the fixture
  // from its current scene, never from old quoted transactions in that ledger.
  const sceneMarker = '[이번 턴 장면]';
  const inputMarker = '[이번 플레이어 입력]\n';
  const currentAction = /\[이번 행동과 이미 끝난 사건\]\n이번 플레이어 입력: ([\s\S]*?)\n현재 위치:/.exec(user);
  const current = user.includes(sceneMarker) ? user.slice(user.lastIndexOf(sceneMarker) + sceneMarker.length)
    : user.includes(inputMarker) ? user.slice(user.lastIndexOf(inputMarker) + inputMarker.length)
    : currentAction ? currentAction[1] : user;
  if (current.includes('사례금 열 닢')) {
    if (kind === 'state') return { state_update: { gold: 10 },
      transactions: [{ kind: 'reward', item: '사례금', counterparty: '민서', delta: 10,
        evidence: '아침 도서관 접수대에서 민서가 사례금 열 닢을 건네고 다온이 모두 받았다.' }],
      choices: ['민서에게 영수증을 요청한다', '열람실로 간다'], chronicle: [] };
    return {
      narration: '아침 도서관 접수대에서 민서가 사례금 열 닢을 건네고 다온이 모두 받았다.',
      dialogue: [{ speaker: '민서', char_id: 'guide', emotion: 'normal', pose: 'upper', text: '사례금 열 닢의 지급을 확인했습니다.' }],
      background: null, mood: null, ending: null, cg: null, combat: false,
    };
  }
  const second = /일곱 닢|두 번째 책/.test(current);
  const third = /두 닢|세 번째 서가/.test(current);
  const delta = second ? 7 : third ? 2 : 4;
  const narration = second ? '두 번째 책을 돌려주자 안내원이 일곱 닢의 사례를 건넸다.'
    : third ? '세 번째 서가를 정리하자 안내원이 두 닢의 사례를 건넸다.'
    : '안내원이 도서관 방문을 반기며 네 닢의 사례를 건넸다.';
  if (kind === 'state') return {
    state_update: { gold: delta },
    transactions: [{ kind: 'reward', item: second ? '책 반환 사례금' : third ? '서가 정리 사례금' : '방문 사례금',
      counterparty: '안내원', delta, evidence: narration }],
    choices: ['안내원에게 책의 위치를 묻는다', '열람실을 둘러본다'],
    chronicle: [],
  };
  return {
    narration,
    dialogue: [{ speaker: '안내원', char_id: 'guide', emotion: 'normal', pose: 'upper', text: '도와주셔서 감사합니다. 천천히 둘러보세요.' }],
    background: null, mood: null, ending: null, cg: null, combat: false,
  };
}

function longSessionReply(kind, turn) {
  if (kind === 'summary') return {
    summary: LONG_PROMISE + ' 현재 플레이에서는 새로운 거래 없이 장부를 차례로 확인했다.',
    chronicle: [],
  };
  const scene = `장기 검증 ${turn}번째 장면. 민서와 장부 ${turn}쪽을 확인했다. 새로운 거래는 없었다.`;
  if (kind === 'state') return {
    state_update: { location: '도서관 접수대', player: { note: LONG_PROMISE },
      chars: { guide: { knows: LONG_PROMISE } } },
    choices: [`장부 ${turn + 1}쪽을 확인한다`, '잠시 쉬며 창밖을 본다'], chronicle: [],
  };
  return { narration: scene,
    dialogue: [{ speaker: '민서', char_id: 'guide', emotion: 'normal', pose: 'upper', text: `${turn}쪽 확인했습니다.` }],
    background: null, mood: null, ending: null, cg: null, combat: false };
}

async function createFixturePage(origin, mobile, options = {}) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
    isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1,
    serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  const net = { calls: [], prompts: [], syncCalls: [], errors: [], externalBlocked: 0,
    holdState: null, nextMainStatus: null, nextStateStatus: null, mainTurn: 0, quotaCalls: 0 };
  const story = options.story || FIXTURE;
  await context.addInitScript(({ story, id, freeMode, model }) => {
    if (sessionStorage.getItem('pandora_fixture_seeded')) return;
    sessionStorage.setItem('pandora_fixture_seeded', '1');
    // Credentials here are intentionally invalid. External traffic is never continued.
    localStorage.setItem('vn_auth', 'local-browser-fixture-not-a-real-login');
    localStorage.setItem('vn_auth_user', 'browser-fixture');
    localStorage.setItem('vn_bgm2', '0');
    localStorage.setItem('vn_local_stories', JSON.stringify({ [id]: story }));
    localStorage.setItem('vn_cfg', JSON.stringify({
      provider: 'openrouter', orKey: 'sk-or-v1-test-no-network',
      apiKey: 'AIza-test-no-network', nimUrl: 'https://nim-fixture.invalid',
      orModel: model || 'google/gemini-3.6-flash', orModelBy: { nakin: 'google/gemini-3.1-pro-preview' },
      freeTestMode: freeMode, freeTestModel: 'openrouter/free', splitPipe: true,
    }));
  }, { story, id: story.id, freeMode: options.freeMode === true, model: options.model });
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin) { await route.continue(); return; }
    if (url.hostname === 'openrouter.ai' && url.pathname === '/api/v1/key' && request.method() === 'GET') {
      net.quotaCalls++;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: {
        is_free_tier: true, free_model_daily_requests: { used: 17, limit: 50, remaining: 33 },
      } }) });
      return;
    }
    if (url.hostname === 'pandora-sync.pasokong99.workers.dev' && ['/sync', '/sync/list', '/sync/capabilities', '/sync/versions'].includes(url.pathname)) {
      const key = url.searchParams.get('key');
      const history = url.searchParams.get('history') === '1', version = url.searchParams.get('version');
      net.syncCalls.push({ method: request.method(), path: url.pathname, key, history, version });
      if (request.method() !== 'GET') {
        net.errors.push('cloud write attempted while browser fixture cloud backup is off');
        await route.fulfill({ status: 409, contentType: 'application/json', body: '{"error":"Fixture rejects cloud writes"}' });
        return;
      }
      if (key === 'cfg') net.errors.push('cloud inspection fetched connection settings');
      const data = url.pathname === '/sync/list' ? { keys: history
        ? [...Object.keys(CLOUD_FIXTURE).filter(k => k.startsWith('save:')), CLOUD_DELETED_KEY] : Object.keys(CLOUD_FIXTURE),
        list_complete: true, ...(history ? { history: true } : {}) }
        : url.pathname === '/sync/capabilities' ? { protocol: 2, atomic: true, history: true, maxVersions: 6 }
        : url.pathname === '/sync/versions' ? { key, versions: key === CLOUD_DELETED_KEY ? [
          { revision: 'deleted-r4', savedAt: 1794355200000, deleted: true, bytes: 0, current: true },
          { revision: 'past-r3', savedAt: 1794355100000, deleted: false, bytes: 500, current: false },
        ] : [], maxVersions: 6 }
        : key === CLOUD_DELETED_KEY && version === 'past-r3' ? CLOUD_PAST_SAVE : CLOUD_FIXTURE[key];
      await route.fulfill({ status: data === undefined ? 404 : 200, contentType: 'application/json',
        headers: { 'Access-Control-Expose-Headers': 'ETag', ETag: data === undefined ? '"missing"' : '"fixture-' + encodeURIComponent(key || 'catalog') + '"' },
        body: JSON.stringify(data ?? null) });
      return;
    }
    const modelRequest = request.method() === 'POST' && (
      (url.hostname === 'openrouter.ai' && url.pathname === '/api/v1/chat/completions') ||
      (url.hostname === 'pandora-sync.pasokong99.workers.dev' && url.pathname === '/gen')
    );
    if (modelRequest) {
      let body;
      try { body = request.postDataJSON(); } catch { body = {}; }
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const sys = String(messages[0]?.content || '');
      const user = String(messages[messages.length - 1]?.content || '');
      const kind = /boolean field ok/.test(sys) ? 'probe'
        : /상태 기록관/.test(sys) || /\[이번 턴 장면\]/.test(user) ? 'state'
        : /사실 기록원/.test(sys) && /통합 요약/.test(sys) ? 'summary'
        : /선택지 작가/.test(sys) ? 'choices' : 'main';
      if (kind === 'main') net.mainTurn++;
      net.calls.push({ kind, model: body.model, maxTokens: body.max_tokens, systemHead: sys.slice(0, 90) });
      // Only this explicitly requested fixture context retains prompt text for
      // assertions. Failure logging below continues to print metadata only.
      if (options.capturePrompts) net.prompts.push({ kind,
        messages: messages.map(message => ({ role: message.role, content: String(message.content || '') })) });
      try {
        if (options.model) {
          assert.equal(body.model,options.model);
          assert.deepEqual(body.provider.only,['google-vertex']);
          assert.equal(body.stream,kind !== 'state');
          if (kind === 'state') {
            assert.equal(url.hostname,'openrouter.ai');
            assert.equal(body.response_format.type,'json_schema');
            assert.deepEqual(body.response_format.json_schema.schema.required,['state_update']);
          } else assert.equal(body.response_format,undefined);
        } else {
        assert.ok(body.model === 'openrouter/free' || /:free$/.test(body.model), 'free mode selected a paid model');
        assert.ok(!body.provider?.only?.includes('google-vertex'), 'free request retained Google Vertex-only routing');
        assert.equal(body.provider?.max_price?.prompt, 0, 'free request lacks a zero input-price cap');
        assert.equal(body.provider?.max_price?.completion, 0, 'free request lacks a zero output-price cap');
        assert.ok(body.max_tokens <= 8000, 'small/main request retained an unbounded 16K output budget');
        if (kind === 'probe') assert.ok(body.max_tokens <= 128, 'connection probe requested more than 128 output tokens');
        }
      } catch (e) { net.errors.push(e.message); }
      if (net.capacityOnce?.delete(kind)) {
        await route.fulfill({status:429,contentType:'application/json',
          body:JSON.stringify({error:{code:429,message:'Resource exhausted. Please try again later.'}})});
        return;
      }
      if (kind === 'main' && net.nextMainStatus) {
        const status = net.nextMainStatus; net.nextMainStatus = null;
        await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { code: status, message: 'Fixture free quota exhausted' } }) });
        return;
      }
      if (kind === 'state' && net.nextStateStatus) {
        const status = net.nextStateStatus; net.nextStateStatus = null;
        await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { code: status, message: 'Fixture interrupted recorder' } }) });
        return;
      }
      if (kind === 'state' && net.holdState) {
        const held = net.holdState; net.holdState = null;
        held.reached.release();
        await held.resume.promise;
      }
      const reply = options.reply ? options.reply(kind, user, body) : options.longSession ? longSessionReply(kind, net.mainTurn) : fixtureReply(kind, user);
      if (options.integrated && kind === 'main') Object.assign(reply,
        options.reply ? options.reply('state', user, body) : fixtureReply('state', user));
      await route.fulfill(body.stream === false
        ? {status:200,contentType:'application/json',body:JSON.stringify({
          choices:[{message:{content:typeof reply === 'string' ? reply : JSON.stringify(reply)},finish_reason:'stop'}],
          usage:{prompt_tokens:100,completion_tokens:100,cost:0}})}
        : { status: 200, contentType: 'text/event-stream', body: sse(reply) });
      return;
    }
    // Default deny is essential: newly introduced provider endpoints cannot escape.
    net.externalBlocked++;
    if (request.resourceType() === 'image') {
      await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' });
    } else {
      await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"External network disabled by browser test"}' });
    }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  // A separate cloud-safety context installs its fake clock before application
  // timers exist. Existing playthrough scenarios retain their real clock.
  if (options.clock) await page.clock.install({ time: new Date('2026-11-11T00:00:00Z') });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', dialog => dialog.accept());
  await page.goto(origin + '/novel.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('mainScreen')?.style.display === 'flex');
  await page.locator('#libraryHeader').waitFor({state:'visible'});
  return { context, page, net, errors, mobile };
}

async function check(ctx, name, fn) {
  const fullName = (ctx.mobile ? 'mobile' : 'desktop') + ': ' + name;
  try {
    await fn();
    assert.deepEqual(ctx.net.errors, [], 'outbound request policy failed');
    assert.deepEqual(ctx.errors, [], 'uncaught browser script error');
    results.push({ name: fullName, passed: true });
    console.log('PASS ' + fullName);
  } catch (e) {
    results.push({ name: fullName, passed: false, error: e.message });
    // Only fixture role/model metadata is logged; no headers, keys or full prompts.
    console.error('Fixture request roles:', JSON.stringify(ctx.net.calls));
    await ctx.page.screenshot({ path: path.join(ARTIFACTS, fullName.replace(/[^a-z0-9]+/gi, '-') + '.png'), fullPage: true }).catch(() => {});
    throw new Error(fullName + '\n' + e.stack);
  }
}

async function drainDialogue(page) {
  for (let i = 0; i < 60; i++) {
    if (await page.evaluate(() => inputMode && !sendBtn.disabled && !replaying && !isShowing &&
      !waitingForTap && dialogueQueue.length === 0 && inputBar.style.display !== 'none')) return;
    // A real click/tap exercises typewriter completion and dialogue queue transitions.
    if (await page.locator('#dialoguePanel').isVisible()) {
      const box = await page.locator('#dialoguePanel').boundingBox();
      if (box) {
        const x = box.x + box.width * 0.8, y = box.y + Math.min(box.height - 2, 14);
        if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
      }
    }
    await page.waitForTimeout(80);
  }
  throw new Error('Dialogue did not reach an input boundary: ' + await page.evaluate(() => JSON.stringify({ inputMode, busy: sendBtn.disabled, replaying, isShowing, waitingForTap, queued: dialogueQueue.length, phase: window._startPhase })));
}

async function waitForStoryChoice(page, sought) {
  for(let attempt=0; attempt<115; attempt++) {
    const button=page.locator('#choiceBox .choice-btn').filter({hasText:sought});
    if(await button.count() && await button.first().isVisible()) return;
    // Hogwarts magic submenus are overlaid near the dialogue on narrow mobile
    // viewports. For that one menu, advance narration through the app nav
    // handler; retain real taps for ordinary cinematic story progression.
    if(/마법 연습/.test(sought)){
      await page.evaluate(()=>{if(isShowing||waitingForTap)navNext();});
    } else if(await page.locator('#dialoguePanel').isVisible()) {
      const box=await page.locator('#dialoguePanel').boundingBox();
      if(box) {
        const x=box.x+box.width*0.8,y=box.y+Math.min(box.height-2,14);
        if(await page.evaluate(()=>navigator.maxTouchPoints>0))await page.touchscreen.tap(x,y);
        else await page.mouse.click(x,y);
      }
    }
    await page.waitForTimeout(70);
  }
  const debug=await page.evaluate(()=>({
    phase:window._startPhase,clock:gameState?.hogwarts?.date,
    house:gameState?.hogwarts?.house,
    director:gameState?.hogwarts?.scene,
    pending:gameState?.hogwarts?.world?.pending,
    active:gameState?.hogwarts?.world?.active,
    choiceTexts:[...document.querySelectorAll('#choiceBox .choice-btn')].map(x=>x.textContent),
    queue:dialogueQueue.length,inputMode,isShowing,waitingForTap,
    inFlight:!!window._inputRequest,busy:sendBtn.disabled,
    tail:gameHistory.slice(-2).map(x=>String(x.content||'').slice(0,160)),
    currentBgFile,windowPending:window._pendingChoices
  }));
  throw Error('Hogwarts choice not presented: '+sought+' | '+JSON.stringify(debug));
}

async function chooseHogwartsMenu(page, label) {
  await drainDialogue(page);
  await page.locator('#moreBtn').click();
  await page.locator('#hogwartsMenu button').filter({ hasText: label }).click();
}

async function enterText(page, text) {
  await drainDialogue(page);
  await page.locator('#userInput').fill(text);
  await page.locator('#sendBtn').click();
}

async function waitGold(page, gold) {
  await page.waitForFunction(expected => gameState.gold === expected && !sendBtn.disabled &&
    gameHistory[gameHistory.length - 1]?._stateExtract?.status === 'applied', gold);
  await drainDialogue(page);
}

async function openSlots(page) {
  await page.locator('#moreBtn').click();
  await page.locator('#topMenu button').filter({ hasText: '세이브 슬롯' }).click();
  await page.locator('#slotPanel').waitFor({ state: 'visible' });
}

async function configureAndStart(ctx) {
  const { page } = ctx;
  await check(ctx, 'free settings preserve the normal model and survive reload', async () => {
    await page.locator('#tabMy').click();
    await page.locator('#pageMy button').filter({ hasText: 'AI 연결 설정' }).click();
    await page.locator('#freeTestModeChk').check();
    await page.locator('#orKeyInput').fill('sk-or-v1-test-no-network');
    await page.locator('#freeModelSel').selectOption('openrouter/free');
    await page.locator('#freeTestModeChk').uncheck();
    assert.equal(await page.locator('#orModelSel').inputValue(), 'google/gemini-3.1-pro-preview');
    assert.equal(await page.locator('#orOnlyStory').isChecked(), true);
    await page.locator('#freeTestModeChk').check();
    await page.locator('#apiModal .start-btn').click();
    const saved = await page.evaluate(() => {
      const c = JSON.parse(localStorage.getItem('vn_cfg'));
      return { free: c.freeTestMode, freeModel: c.freeTestModel, normalModel: c.orModel, provider: c.provider,
        perStoryModel: c.orModelBy.nakin, keptGeminiKey: c.apiKey === 'AIza-test-no-network', nimUrl: c.nimUrl };
    });
    assert.deepEqual(saved, { free: true, freeModel: 'openrouter/free', normalModel: 'google/gemini-3.6-flash', provider: 'openrouter',
      perStoryModel: 'google/gemini-3.1-pro-preview', keptGeminiKey: true, nimUrl: 'https://nim-fixture.invalid' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('mainScreen')?.style.display === 'flex');
    await page.locator('#libraryHeader').waitFor({state:'visible'});
    await page.locator('#tabMy').click();
    await page.locator('#pageMy button').filter({ hasText: 'AI 연결 설정' }).click();
    assert.equal(await page.locator('#freeTestModeChk').isChecked(), true);
    assert.equal(await page.locator('#freeModelSel').inputValue(), 'openrouter/free');
    await page.locator('#settingsCloseBtn').click();
  });
  await check(ctx, 'connection probe rejects a paid model and accepts a tiny free response', async () => {
    await page.locator('#pageMy button').filter({ hasText: 'AI 연결 설정' }).click();
    const before = ctx.net.calls.length;
    await page.locator('#freeModelSel').selectOption('custom');
    await page.locator('#freeModelInput').fill('google/gemini-3.6-flash');
    await page.locator('#freeApiCheckBtn').click();
    assert.equal(ctx.net.calls.length, before, 'invalid paid model reached the network');
    assert.match(await page.locator('#freeApiCheckStatus').innerText(), /무료 모델/);
    await page.locator('#freeModelSel').selectOption('openrouter/free');
    await page.locator('#freeApiCheckBtn').click();
    await page.waitForFunction(() => document.getElementById('freeApiCheckStatus').textContent.includes('연결 확인 완료'));
    assert.equal(ctx.net.calls.length, before + 1);
    assert.equal(ctx.net.calls[before].kind, 'probe');
    await page.locator('#settingsCloseBtn').click();
  });
  await check(ctx, 'real start controls and first state extraction commit once', async () => {
    await page.locator('#myStories .play-item').filter({ hasText: FIXTURE.title }).click();
    await page.locator('#detailNewBtn').click();
    await page.waitForFunction(() => window._startPhase === 'mode');
    await drainDialogue(page);
    await page.locator('#choiceBox .choice-btn').filter({ hasText: '스토리 모드' }).click();
    await page.waitForFunction(() => window._startPhase === 'setup');
    await drainDialogue(page);
    assert.equal(ctx.net.calls.filter(c => c.kind !== 'probe').length, 0,
      'fixed character setup must not generate an unnecessary model request');
    await enterText(page, FIRST_INPUT);
    await waitGold(page, 14);
    assert.equal(ctx.net.calls.filter(c => c.kind === 'main').length, 1);
    assert.equal(ctx.net.calls.filter(c => c.kind === 'state').length, 1);
    assert.ok((await page.locator('#dialogueText').textContent()).trim());
  });
}

async function backlogCopyCheck(ctx) {
  const {page,net}=ctx;
  await check(ctx,'dialogue records copy names and text in order with a clipboard fallback',async()=>{
    const before=net.calls.length;
    await page.evaluate(()=>{
      const clipboard=Object.getOwnPropertyDescriptor(navigator,'clipboard');
      const exec=document.execCommand;
      const log=dialogueLog;
      window.__restoreBacklogTest=()=>{
        dialogueLog=log;
        document.execCommand=exec;
        if(clipboard)Object.defineProperty(navigator,'clipboard',clipboard);
        else delete navigator.clipboard;
        delete window.__restoreBacklogTest;
        delete window.__copiedBacklog;
      };
      dialogueLog=[
        {isPlayer:true,speaker:'검증자',text:'과제를 건넨다.'},
        {speaker:'나레이터',text:'<조용히> 문이 닫힌다.'},
        {speaker:'안내원',text:'여기 두세요.\n내일 확인할게요.'}
      ];
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
        writeText:async text=>{window.__copiedBacklog=text;}
      }});
    });
    try {
      await page.getByRole('button',{name:'대화 기록',exact:true}).click();
      const copy=page.getByRole('button',{name:'대화 기록 복사',exact:true});
      const expected='검증자\n과제를 건넨다.\n\n나레이터\n<조용히> 문이 닫힌다.\n\n안내원\n여기 두세요.\n내일 확인할게요.';
      await copy.click();
      await page.locator('#backlogCopyStatus').getByText('3개 기록을 복사했습니다.').waitFor();
      assert.equal(await page.evaluate(()=>window.__copiedBacklog),expected);
      await page.evaluate(()=>{
        delete window.__copiedBacklog;
        navigator.clipboard.writeText=async()=>{throw Error('Clipboard access unavailable');};
        document.execCommand=command=>{
          if(command!=='copy')return false;
          window.__copiedBacklog=document.activeElement.value;
          return true;
        };
      });
      await copy.click();
      await page.waitForFunction(text=>window.__copiedBacklog===text,expected);
      await page.evaluate(()=>{dialogueLog=[];renderBacklog();});
      assert.ok(await copy.isDisabled());
      assert.equal(net.calls.length,before);
    } finally {
      await page.locator('#backlogClose').click();
      await page.evaluate(()=>window.__restoreBacklogTest());
    }
  });
}

async function playthrough(ctx) {
  const { page, net } = ctx;
  await configureAndStart(ctx);
  await backlogCopyCheck(ctx);
  await check(ctx, 'two turns, slot save, regenerate and undo keep exact state', async () => {
    await openSlots(page);
    await page.locator('#slotList .slot-item').first().getByRole('button', { name: '저장', exact: true }).click();
    await page.locator('#slotPanel').getByRole('button',{name:'닫기',exact:true}).click();
    await enterText(page, SECOND_INPUT);
    await waitGold(page, 21);
    assert.ok(!await page.locator('#redoBar').isVisible());
    await page.locator('#manageReply').click();
    const actions=page.locator('#redoBar button');
    assert.equal(await actions.count(),3);
    for(const action of await actions.all()) assert.ok(await action.isVisible());
    const undoRow=await page.locator('#redoBar').boundingBox();
    const composer=await page.locator('#inputRow').boundingBox();
    assert.ok(undoRow.y+undoRow.height<=composer.y,'turn actions remain directly above the composer');
    await actions.filter({ hasText: '다시 답변' }).click();
    await waitGold(page, 21);
    assert.equal(net.calls.filter(c => c.kind === 'main').length, 3);
    await page.locator('#manageReply').click();
    await page.locator('#redoBar button').filter({ hasText: '되돌리기' }).click();
    await page.waitForFunction(() => gameState.gold === 14 && !sendBtn.disabled);
    assert.ok((await page.locator('#userInput').innerText()).includes('일곱 닢'));
  });
  await check(ctx, 'slot reload and browser reload do not call the model or duplicate state', async () => {
    const before = net.calls.length;
    await openSlots(page);
    await page.locator('#slotList .slot-item').first().getByRole('button', { name: '불러오기', exact: true }).click();
    await waitGold(page, 14);
    assert.equal(net.calls.length, before);
    // Wait for an actual IndexedDB read transaction after the production save writes.
    await page.evaluate(async () => {
      if (!_bulkDB) return;
      await new Promise((resolve, reject) => {
        const tx = _bulkDB.transaction(_bulkDB.objectStoreNames[0], 'readonly');
        tx.oncomplete = resolve; tx.onerror = reject;
        tx.objectStore(_bulkDB.objectStoreNames[0]).get(saveKeyFor(STORY.id));
      });
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('mainScreen')?.style.display === 'flex');
    await page.locator('#libraryHeader').waitFor({state:'visible'});
    await page.locator('#tabMy').click();
    await page.locator('#myStories .play-item').filter({ hasText: FIXTURE.title }).click();
    await page.locator('#detailContinueBtn').click();
    await waitGold(page, 14);
    assert.equal(net.calls.length, before);
  });
  await check(ctx, 'slot two and browser reload hide input until AUTO finishes the restored scene', async () => {
    const before = net.calls.length;
    const history = await page.evaluate(() => JSON.stringify(gameHistory));
    const finishRestoredScene = async () => {
      await page.waitForFunction(() => replaying && !inputMode);
      assert.equal(await page.locator('#inputBar').isVisible(), false, 'restored dialogue exposed the next input before replay ended');
      assert.equal(await page.locator('#redoBar').isVisible(), false, 'restored dialogue exposed a stale redo bar');
      assert.equal(await page.locator('#choiceBox').count(), 0, 'restored dialogue kept stale choices visible');
      assert.equal(net.calls.length, before, 'loading a completed scene requested a model response');
      assert.equal(await page.evaluate(() => autoPlay), false);
      await page.locator('#autoBtn').click();
      await page.waitForFunction(() => !replaying && inputMode && !sendBtn.disabled && !isShowing &&
        !waitingForTap && dialogueQueue.length === 0, undefined, { timeout: 20000 });
      assert.equal(await page.locator('#inputBar').isVisible(), true, 'AUTO completion did not restore input');
      assert.equal(await page.evaluate(() => gameState.gold), 14);
      assert.equal(await page.evaluate(() => JSON.stringify(gameHistory)), history, 'replaying changed the canonical turn history');
      assert.equal(net.calls.length, before, 'AUTO playback generated a new turn');
      await page.locator('#autoBtn').click();
      assert.equal(await page.evaluate(() => autoPlay), false);
    };
    await openSlots(page);
    await page.locator('#slotList .slot-item').nth(1).getByRole('button', { name: '저장', exact: true }).click();
    await page.locator('#slotList .slot-item').nth(1).getByRole('button', { name: '불러오기', exact: true }).click();
    await finishRestoredScene();
    await flushLocalSave(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('mainScreen')?.style.display === 'flex');
    await page.locator('#libraryHeader').waitFor({state:'visible'});
    await page.locator('#tabMy').click();
    await page.locator('#myStories .play-item').filter({ hasText: FIXTURE.title }).click();
    await page.locator('#detailContinueBtn').click();
    await finishRestoredScene();
  });
  await check(ctx, 'next input waits for delayed extraction before requesting a new scene', async () => {
    const held = { reached: deferred(), resume: deferred() };
    net.holdState = held;
    try {
      await enterText(page, SECOND_INPUT);
      await within(held.reached.promise, 'the delayed state request');
      await drainDialogue(page);
      assert.equal(await page.evaluate(() => gameState.gold), 14);
      const mainBefore = net.calls.filter(c => c.kind === 'main').length;
      await page.locator('#userInput').fill(THIRD_INPUT);
      await page.locator('#sendBtn').click();
      await page.waitForFunction(() => !!window._inputRequest && sendBtn.disabled);
      assert.equal(net.calls.filter(c => c.kind === 'main').length, mainBefore, 'new scene requested before the old state committed');
      held.resume.release();
      await waitGold(page, 23);
      assert.equal(net.calls.filter(c => c.kind === 'main').length, mainBefore + 1);
      assert.equal(await page.evaluate(() => gameHistory[gameHistory.length - 1]._turnBefore.state.gold), 21);
    } finally { held.resume.release(); }
  });
  await check(ctx, 'free quota error stops without retrying or switching to a paid model', async () => {
    const before = net.calls.length;
    net.nextMainStatus = 429;
    await enterText(page, '열람실의 책을 살펴본다.');
    await page.waitForFunction(() => !sendBtn.disabled && !window._mainRequest && !window._inputRequest);
    assert.equal(net.calls.length, before + 1, 'quota error generated additional API attempts');
    await page.waitForFunction(() => String(window._typeFull).includes('(429)'));
    assert.equal(await page.evaluate(() => gameHistory.at(-1).role), 'user');
    assert.equal(await page.evaluate(() => gameState.gold), 23);
    await page.waitForFunction(() => document.getElementById('dialogueText').textContent.trim().length > 0);
    assert.ok((await page.locator('#dialogueText').innerText()).trim(), 'failure left an empty dialogue screen');
    // Exercise the resume listener with its recorded background scope. This is a
    // synthetic visibility event, not a claim about physical iOS suspension.
    await page.evaluate(() => {
      window._bgDuringGen = true;
      window._bgGenScope = turnWorkScope();
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(850);
    assert.equal(net.calls.length, before + 1, 'visibility resume retried an exhausted free quota');
  });
  await check(ctx, 'input and menus fit the viewport after orientation and focus changes', async () => {
    await page.evaluate(() => enterInputMode());
    for (const size of ctx.mobile ? [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 390, height: 844 }] : [{ width: 1280, height: 900 }]) {
      await page.setViewportSize(size);
      await page.locator('#userInput').focus();
      await page.waitForTimeout(220);
      const bounds = await page.evaluate(() => {
        const b = document.getElementById('inputBar').getBoundingClientRect();
        const s = document.getElementById('sendBtn').getBoundingClientRect();
        return { width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth,
          inputLeft: b.left, inputRight: b.right, sendLeft: s.left, sendRight: s.right, sendBottom: s.bottom };
      });
      assert.ok(bounds.scrollWidth <= bounds.width + 2, 'document overflows horizontally');
      assert.ok(bounds.inputLeft >= -2 && bounds.inputRight <= bounds.width + 2, 'input bar exceeds viewport width');
      assert.ok(bounds.sendLeft >= 0 && bounds.sendRight <= bounds.width + 2 && bounds.sendBottom <= bounds.height + 2, 'send control is outside the viewport');
      await page.locator('#userInput').blur();
    }
    await page.screenshot({ path: path.join(ARTIFACTS, (ctx.mobile ? 'mobile' : 'desktop') + '-game.png'), fullPage: true });
  });
}

async function cloudSafetyChecks(ctx) {
  const { page, net } = ctx;
  await check(ctx, 'logged-in MY defaults cloud backup off and autosave never uploads after 25 seconds', async () => {
    await page.locator('#tabMy').click();
    assert.match(await page.locator('#myProfile').innerText(), /browser-fixture/);
    assert.match(await page.locator('#myProfile').innerText(), /클라우드 백업 꺼짐/);
    assert.equal(await page.getByRole('button', { name: '자동 백업 켜기', exact: true }).isVisible(), true);
    assert.equal(await page.getByRole('button', { name: '↑ 지금 백업', exact: true }).isDisabled(), true);
    // Exercise the real local autosave entry point, including its cloud-backup
    // scheduling hook, in a fresh logged-in browser without enabling uploads.
    await page.evaluate(() => autoSave());
    await page.clock.fastForward(25000);
    await page.evaluate(async () => { await Promise.allSettled([..._cloudPendingWrites]); });
    assert.equal(net.syncCalls.filter(call => call.method !== 'GET').length, 0, 'autosave uploaded despite the default cloud-off state');
    assert.equal(net.calls.length, 0, 'cloud safety checks unexpectedly generated a model request');
    assert.match(await page.locator('#myProfile').innerText(), /클라우드 백업 꺼짐/);
    const cfg = await page.evaluate(() => JSON.parse(localStorage.getItem('vn_cfg')));
    assert.equal(cfg.freeTestMode, true); assert.equal(cfg.provider, 'openrouter');
    assert.equal(cfg.orModel, 'google/gemini-3.6-flash');
  });
  await check(ctx, 'backup inspection is GET-only, omits credentials and preserves local free settings and saves', async () => {
    const snapshot = () => page.evaluate(() => ({
      cfg: localStorage.getItem('vn_cfg'), stories: localStorage.getItem('vn_local_stories'),
      saves: Object.fromEntries(bulkKeys(/^vn_save_|^nakin_save$|^vn_slot_/).map(key => [key, bulkGet(key)])),
    }));
    const before = await snapshot();
    await page.getByRole('button', { name: '백업 확인', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('syncStatus').textContent.includes('읽기만 완료'));
    const status = await page.locator('#syncStatus').innerText();
    assert.match(status, /클라우드 4개 항목/);
    assert.match(status, /save:u_cloud_fixture.*7턴.*기록 2개/);
    assert.match(status, /제작 에피소드 1개/); assert.match(status, /이미지 목록 2개/);
    assert.match(status, /연결 설정 백업 있음/);
    for (const forbidden of ['fixture-cloud-key-never-read', 'fixture-paid-setting-never-render',
      'fixture-private-cloud-player-text', 'fixture-private-cloud-story-text', 'fixture-private-cloud-episode-title']) {
      assert.ok(!status.includes(forbidden), 'cloud inspection exposed private backup contents');
    }
    assert.ok(net.syncCalls.some(call => call.path === '/sync/list'), 'inspection never queried the backup list');
    assert.ok(net.syncCalls.every(call => call.method === 'GET'), 'inspection wrote to cloud storage');
    assert.equal(net.syncCalls.filter(call => call.key === 'cfg').length, 0, 'inspection downloaded API settings');
    assert.deepEqual(await snapshot(), before, 'read-only inspection changed local settings or saves');
    await page.clock.fastForward(25000);
    await page.evaluate(async () => { await Promise.allSettled([..._cloudPendingWrites]); });
    assert.ok(net.syncCalls.every(call => call.method === 'GET'), 'inspection enabled a delayed cloud upload');
    assert.equal(await page.getByRole('button', { name: '↑ 지금 백업', exact: true }).isDisabled(), true);
    await page.locator('#pageMy button').filter({ hasText: 'AI 연결 설정' }).click();
    assert.equal(await page.locator('#freeTestModeChk').isChecked(), true);
    assert.equal(await page.locator('#freeModelSel').inputValue(), 'openrouter/free');
    await page.locator('#settingsCloseBtn').click();
    await page.screenshot({ path: path.join(ARTIFACTS, (ctx.mobile ? 'mobile' : 'desktop') + '-cloud-inspection.png'), fullPage: true });
  });
  await check(ctx, 'a deleted cloud save is selectable in history and recovers into an empty local slot', async () => {
    const before = await page.evaluate(() => ({ cfg: localStorage.getItem('vn_cfg'),
      current: Object.fromEntries(bulkKeys(/^vn_save_|^nakin_save$/).map(key => [key, bulkGet(key)])) }));
    await page.getByRole('button', { name: '이전 백업 보기 · 빈 슬롯으로 복구', exact: true }).click();
    await page.locator('#cloudHistoryPanel select').selectOption(CLOUD_DELETED_KEY);
    const versions = page.locator('#cloudHistoryVersions button');
    await versions.first().waitFor({ state: 'visible' });
    assert.equal(await versions.count(), 1, 'deleted head itself appeared as a recoverable revision');
    await versions.first().click();
    await page.waitForFunction(() => document.getElementById('syncStatus').textContent.includes('1번 빈 슬롯에 복구했습니다'));
    const after = await page.evaluate(id => ({ cfg: localStorage.getItem('vn_cfg'),
      current: Object.fromEntries(bulkKeys(/^vn_save_|^nakin_save$/).map(key => [key, bulkGet(key)])),
      restored: JSON.parse(bulkGet('vn_slot_' + id + '_1')), cloudEnabled: cloudWritesEnabled() }), STORY_ID);
    assert.equal(after.cfg, before.cfg); assert.deepEqual(after.current, before.current);
    assert.equal(after.restored.turnCount, 3); assert.equal(after.restored.restoredFrom.revision, 'past-r3');
    assert.equal(after.restored.apiKey, undefined); assert.equal(after.cloudEnabled, false);
    assert.ok(net.syncCalls.some(call => call.path === '/sync/list' && call.history));
    assert.ok(net.syncCalls.some(call => call.key === CLOUD_DELETED_KEY && call.version === 'past-r3'));
    assert.ok(net.syncCalls.every(call => call.method === 'GET'));
    assert.equal(net.calls.length, 0);
  });
  await check(ctx, 'backup conflicts are named without writing either copy', async () => {
    const local = await page.evaluate(() => {
      const save = JSON.stringify({ turnCount: 14, gameState: { gold: 3 }, gameHistory: [] });
      bulkSetSilent('vn_save_u_cloud_fixture', save);
      localStorage.setItem('vn_uploads', JSON.stringify({ faces: { guide: { url: 'fixture-distinct.png' } }, bgs: {} }));
      return save;
    });
    await page.getByRole('button', { name: '자동 백업 켜기', exact: true }).click();
    const blocked = page.locator('#cloudBackupBlocked');
    await blocked.waitFor({ state: 'visible' });
    const details = await blocked.innerText();
    assert.match(details, /자동 백업 보류 3개/);
    assert.match(details, /u_cloud_fixture · 현재 플레이 · 이 기기 14턴 · 클라우드 7턴/);
    assert.match(details, /등록 이미지 · 이 기기와 내용이 다름/);
    assert.equal(await page.getByRole('button', { name: '↑ 지금 백업', exact: true }).isEnabled(), true);
    assert.equal(await page.evaluate(() => bulkGet('vn_save_u_cloud_fixture')), local);
    assert.ok(net.syncCalls.every(call => call.method === 'GET'));
    assert.equal(await page.evaluate(() => cloudBackupBlocked('save:u_cloud_fixture')), true);
    await page.getByRole('button', { name: '자동 백업 끄기', exact: true }).click();
  });
}

async function customStartChecks(ctx) {
  const { page, net } = ctx;
  await check(ctx, 'creator-shaped custom story starts locally then sends its opening and full start-character card once', async () => {
    await page.locator('#tabMy').click();
    await page.locator('#myStories .play-item').filter({ hasText: CUSTOM_START_FIXTURE.title }).click();
    await page.locator('#detailNewBtn').click();
    await page.waitForFunction(() => window._startPhase === 'mode');
    await drainDialogue(page);
    assert.equal(net.calls.length, 0, 'custom prologue unexpectedly called a model');
    assert.ok((await page.locator('#dialogueText').innerText()).includes(CUSTOM_START_FIXTURE.desc),
      'custom prologue did not render the public synopsis');

    await page.locator('#choiceBox .choice-btn').filter({ hasText: '스토리 모드' }).click();
    await page.waitForFunction(() => window._startPhase === 'setup');
    await drainDialogue(page);
    assert.equal(net.calls.length, 0, 'custom mode selection or character setup called a model');
    assert.match(await page.locator('#dialogueText').innerText(), /캐릭터를 설정해 주세요/);

    await enterText(page, '다온/26살/남/차분한 성인 방문객');
    await waitGold(page, 10);
    assert.deepEqual(net.calls.map(call => call.kind), ['main', 'state'],
      'custom startup must make one main request and one state extraction only');
    const firstMain = net.prompts.filter(prompt => prompt.kind === 'main');
    assert.equal(firstMain.length, 1);
    const lastUser = [...firstMain[0].messages].reverse().find(message => message.role === 'user');
    assert.ok(lastUser, 'main request omitted the player setup input');
    assert.ok(lastUser.content.includes(CUSTOM_START_FIXTURE.startPrompt.replace('{이름}', '다온')),
      'creator startPrompt was lost before the first main request');
    assert.ok(lastUser.content.includes(CUSTOM_START_FIXTURE.characters.guide.personality),
      'the selected start character reached the request as a name without its detailed card');
    assert.ok(lastUser.content.includes("반드시 '민서'"), 'opening request did not require the selected first character');
    const completePrompt = firstMain[0].messages.map(message => message.content).join('\n');
    assert.ok(!completePrompt.includes('이번 첫 응답은 "프롤로그"다'),
      'legacy AI prologue instructions leaked into the first playable scene');
    assert.ok(!completePrompt.includes('프롤로그에는 특정 인물을 등장'),
      'first playable scene still forbids the selected NPC from appearing');
    assert.equal(await page.evaluate(() => window._startPhase), 'playing');
  });
  await check(ctx, 'original expression rules and request examples reach the API without entering the save', async () => {
    const original = await page.evaluate(() => ({
      rules: '## 표현 수위 (절대 규칙):' + ENGINE_RULES_PROMPT.split('## 표현 수위 (절대 규칙):')[1],
      examples: PRIMING_SHOTS,
      history: gameHistory.map(row => ({ role: row.role, content: row.content })),
    }));
    assert.equal(original.examples.length, 2);
    const main = net.prompts.find(prompt => prompt.kind === 'main');
    assert.ok(main.messages[0].content.includes(original.rules));
    assert.deepEqual(main.messages.slice(1, 3), original.examples);
    for (const example of original.examples) {
      assert.ok(!original.history.some(row => row.content === example.content));
      assert.ok(net.prompts.filter(prompt => prompt.kind !== 'main').every(prompt =>
        prompt.messages.every(row => !row.content.includes(example.content))));
    }
  });
}

async function flushLocalSave(page) {
  await page.evaluate(async () => {
    if (!_bulkDB) return;
    await new Promise((resolve, reject) => {
      const tx = _bulkDB.transaction('kv', 'readonly');
      tx.oncomplete = resolve; tx.onerror = reject;
      tx.objectStore('kv').get(saveKeyFor(STORY.id));
    });
  });
}

async function startFixtureStory(ctx, fixture, setup = FIRST_INPUT) {
  const { page } = ctx;
  await page.locator('#tabMy').click();
  await page.locator('#myStories .play-item').filter({ hasText: fixture.title }).click();
  await page.locator('#detailNewBtn').click();
  await page.waitForFunction(() => window._startPhase === 'mode');
  await drainDialogue(page);
  await page.locator('#choiceBox .choice-btn').filter({ hasText: '스토리 모드' }).click();
  await page.waitForFunction(() => window._startPhase === 'setup');
  await enterText(page, setup);
}

async function quotaAndIntegratedChecks(ctx) {
  const { page, net } = ctx;
  await check(ctx, 'quota inspection uses GET only and integrated setting saves one request per ordinary turn', async () => {
    await page.locator('#tabMy').click();
    await page.locator('#pageMy button').filter({ hasText: 'AI 연결 설정' }).click();
    await page.locator('#freeApiQuotaBtn').click();
    await page.waitForFunction(() => /33/.test(document.getElementById('freeApiQuotaStatus').textContent));
    assert.equal(net.quotaCalls, 1);
    assert.equal(net.calls.length, 0, 'looking up the quota generated a model response');
    await page.locator('#aiPipelineSel').selectOption('integrated');
    await page.locator('#apiModal .start-btn').click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('vn_cfg')).splitPipe), false);
    await startFixtureStory(ctx, FIXTURE);
    await page.waitForFunction(() => turnCount === 1 && gameState.gold === 14 && !sendBtn.disabled);
    await drainDialogue(page);
    assert.deepEqual(net.calls.map(call => call.kind), ['main'], 'integrated first turn still ran a state extraction');
    await enterText(page, SECOND_INPUT);
    await page.waitForFunction(() => turnCount === 2 && gameState.gold === 21 && !sendBtn.disabled);
    await drainDialogue(page);
    assert.deepEqual(net.calls.map(call => call.kind), ['main', 'main']);
    assert.equal(await page.evaluate(() => pendingStateExtractEntry()), null);
  });
}

async function longSessionChecks(ctx) {
  const { page, net } = ctx;
  let checkpoint;
  await check(ctx, '50 fixture turns retain the private promise across real summary, history trimming and slot writes', async () => {
    await startFixtureStory(ctx, LONG_STORY_FIXTURE, '다온/26살/남/차분한 성인 방문객');
    await waitGold(page, 7);
    for (let turn = 2; turn <= 50; turn++) {
      await enterText(page, `[장기 검증 ${turn}] 새로운 거래 없이 장부 ${turn}쪽을 민서와 확인한다.`);
      await page.waitForFunction(expected => turnCount === expected && !sendBtn.disabled &&
        gameHistory[gameHistory.length - 1]?._stateExtract?.status === 'applied', turn);
      await drainDialogue(page);
      if (turn === 25) {
        await page.waitForFunction(() => !window._summaryPending);
        checkpoint = await page.evaluate(() => ({ state: JSON.parse(JSON.stringify(gameState)),
          summary: storySummary, boundary: summaryIndex, dropped: histDropped, turn: turnCount }));
        await openSlots(page);
        await page.locator('#slotList .slot-item').first().getByRole('button', { name: '저장', exact: true }).click();
        await page.locator('#slotPanel').getByRole('button',{name:'닫기',exact:true}).click();
      }
    }
    await page.waitForFunction(() => !window._summaryPending);
    const memory = await page.evaluate(() => ({ gold: gameState.gold, turn: turnCount,
      summary: storySummary, history: gameHistory.length, dropped: histDropped,
      remaining: gameHistory.length - summaryIndex, currentWindow: recentWindowCount(),
      guideKnows: gameState.metChars.guide?.knows || '', friendKnows: gameState.metChars.friend?.knows || '',
      pending: !!pendingStateExtractEntry() }));
    assert.equal(memory.turn, 50); assert.equal(memory.gold, 7);
    assert.ok(memory.dropped > 0, 'long test never crossed the history trim boundary');
    assert.ok(memory.history <= 60, 'successfully summarized history grew beyond its retention cap');
    assert.ok(memory.currentWindow >= memory.remaining, 'unsummarized original text was omitted from the next prompt');
    assert.ok(memory.summary.includes(LONG_PROMISE));
    assert.ok(memory.guideKnows.includes('오전 10시'));
    assert.ok(!memory.friendKnows.includes('오전 10시'), 'private knowledge was assigned to the absent character');
    assert.equal(memory.pending, false);
    assert.equal(net.calls.filter(call => call.kind === 'main').length, 50);
    assert.equal(net.calls.filter(call => call.kind === 'state').length, 50);
    assert.ok(net.calls.filter(call => call.kind === 'summary').length >= 5, 'long test did not exercise repeated memory updates');
    const lastMain = net.prompts.filter(prompt => prompt.kind === 'main').at(-1);
    assert.ok(lastMain.messages.some(message => message.content.includes(LONG_PROMISE)),
      'the retained promise never reached the actual main request');
  });
  await check(ctx, 'interrupted turn survives browser reload and a 25-turn slot restores its exact memory without a new scene', async () => {
    net.nextStateStatus = 503;
    await enterText(page, '[장기 검증 51] 새로운 거래 없이 장부 51쪽을 민서와 확인한다.');
    await page.waitForFunction(() => turnCount === 51 && !sendBtn.disabled &&
      gameHistory[gameHistory.length - 1]?._stateExtract?.status === 'failed');
    await drainDialogue(page);
    await flushLocalSave(page);
    const mainBefore = net.calls.filter(call => call.kind === 'main').length;
    const stateBefore = net.calls.filter(call => call.kind === 'state').length;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('mainScreen')?.style.display === 'flex');
    await page.locator('#libraryHeader').waitFor({state:'visible'});
    await page.locator('#tabMy').click();
    await page.locator('#myStories .play-item').filter({ hasText: LONG_STORY_FIXTURE.title }).click();
    await page.locator('#detailContinueBtn').click();
    await waitGold(page, 7);
    assert.equal(await page.evaluate(() => turnCount), 51);
    assert.equal(net.calls.filter(call => call.kind === 'main').length, mainBefore, 'reload generated the story a second time');
    assert.equal(net.calls.filter(call => call.kind === 'state').length, stateBefore + 1,
      'persisted failed receipt did not resume exactly once');
    const callsBefore = net.calls.length;
    await openSlots(page);
    await page.locator('#slotList .slot-item').first().getByRole('button', { name: '불러오기', exact: true }).click();
    await waitGold(page, 7);
    const restored = await page.evaluate(() => ({ state: JSON.parse(JSON.stringify(gameState)),
      summary: storySummary, boundary: summaryIndex, dropped: histDropped, turn: turnCount }));
    assert.deepEqual(restored, checkpoint, 'slot restore mixed a later scene or summary into an earlier checkpoint');
    assert.equal(net.calls.length, callsBefore, 'restoring a completed slot called a model');
    await page.evaluate(() => {
      window._bgDuringGen = true; window._bgGenScope = turnWorkScope();
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(850);
    assert.equal(net.calls.length, callsBefore, 'synthetic foreground return generated a completed turn again');
  });
  await check(ctx, 'a superseded receipt in a persisted save survives two restores and the next send uses the committed balance', async () => {
    const {id, prose, gold} = await page.evaluate(() => {
      const previous=gameHistory.findLast(h=>h._stateExtract?.status==='applied' && h._stateExtract.turn < turnCount);
      previous._stateExtract.status='failed';
      autoSave();
      return {id:previous._stateExtract.id,prose:previous.content,gold:gameState.gold};
    });
    const count=kind=>net.calls.filter(call=>call.kind===kind).length;
    const before={main:count('main'),state:count('state')};
    for(let i=0;i<2;i++){
      await flushLocalSave(page);
      await page.reload({waitUntil:'domcontentloaded'});
      await page.locator('#libraryHeader').waitFor({state:'visible'});
      await page.locator('#tabMy').click();
      await page.locator('#myStories .play-item').filter({hasText:LONG_STORY_FIXTURE.title}).click();
      await page.locator('#detailContinueBtn').click();
      await waitGold(page,gold);
      const historical=await page.evaluate(id=>{
        const row=gameHistory.find(h=>h._stateExtract?.id===id);
        return [row._stateExtract.status,row._stateExtract.previousStatus,row.content];
      },id);
      assert.deepEqual(historical,['superseded','failed',prose]);
      assert.deepEqual([count('main'),count('state')],[before.main,before.state]);
    }
    await enterText(page,'[장기 검증 26] 새로운 거래 없이 장부 26쪽을 민서와 확인한다.');
    await page.waitForFunction(()=>turnCount===26 && gameHistory.at(-1)?._stateExtract?.status==='applied');
    assert.equal(await page.evaluate(()=>gameState.gold),gold);
    assert.deepEqual([count('main'),count('state')],[before.main+1,before.state+1]);
  });
}


const HOGWARTS_CAPTURE_SCENE='루핀은 결박된 페티그루의 지팡이를 회수했다. 도주를 막은 일행은 목격 증거와 함께 그를 마법부 경비대에 인계했다.';
function hogwartsArtReply(kind, user = '', body = {}) {
  const input=/\[플레이어 입력\] ([\s\S]*?)\n\[본편 응답/.exec(user)?.[1]||user;
  // Dynamic context precedes the current input and can quote older fixture tags.
  const playerInput=input.trim().split('\n\n').at(-1);
  if(input.endsWith('해리, 론, 주말에 시간 있어?')){
    return {background:'great_hall',dialogue:[
      {char_id:'harry',speaker:'해리 포터',text:'모레 밤 천문탑에서 모일까?'},
      {char_id:'ron',speaker:'론 위즐리',text:'내일 도서관에서 그 책을 같이 볼래?'}
    ],choices:['생각해 본다.'],state_update:{}};
  }
  if(input.endsWith('해리, 좋아. 그때 보자.')||input.endsWith('론, 좋아. 그때 보자.')){
    const harry=input.endsWith('해리, 좋아. 그때 보자.');
    return {background:'great_hall',dialogue:[
      {char_id:harry?'harry':'ron',speaker:harry?'해리 포터':'론 위즐리',text:'그래, 그때 봐.'}
    ],choices:['다른 이야기를 꺼낸다.'],state_update:{}};
  }
  if(input.endsWith('프레드, 그렇게 진행해.')){
    return kind==='main'
      ? {background:'great_hall',narration:'프레드가 웃는다.',dialogue:[{char_id:'fred',speaker:'프레드 위즐리',text:'하하! 바로 그 추진력이지! 미적미적 간만 보다간 퍼시 녀석이 냄새 맡고 기숙사 복도 통금 빗장을 세 개나 걸어 잠글 텐데 말이야. 오늘 밤 벽감에 파이어위스키 플라스크랑 빈 방 약도, 확실하게 챙겨둘 테니까 아주 제대로 판을 벌여봐라. 대신 내기 잊지 마.'}],
        choices:['식사를 마친다.'],state_update:{},chronicle:[]}
      : {state_update:{},choices:['식사를 마친다.'],chronicle:[]};
  }
  if(input.endsWith('안뜰에서 도서관으로 간다.')){
    if(kind==='main')return {background:'library',narration:'도서관 문을 열고 안으로 들어간다. 드레이코 말포이, 그는 책장을 넘긴다.',dialogue:[
      {char_id:'hermione',speaker:'헤르미온느',text:'어둠의 마법 방어술은 내일 화요일 오전이야. 수요일엔 약초학이랑 천문학이 배정되어 있잖아.'}
    ]};
    if(kind==='state')return {state_update:{},choices:['말포이 도련님에게 책을 건넨다.','서가를 살핀다'],chronicle:[]};
  }
  if(user.includes('목요일 오후 도서관에서 그 책을 같이 볼래?') || user.includes('도서관 약속 · 파드마 파틸')){
    if(kind==='state')return {state_update:{},choices:['책을 펼친다'],chronicle:[]};
    if(kind==='main')return {background:'library',narration:'파드마가 책갈피를 꽂는다.',
      dialogue:[{speaker:'파드마 파틸',char_id:'padma',text:'좋아. 목요일 오후 도서관에서 보자.'}]};
  }
  if (kind==='main' && user.includes('모임 입구에 크래브와 고일이 함께 있다.')) {
    return {narration:'모임 입구에서 두 학생이 길을 비켜 준다.',dialogue:[
      {speaker:'크래브',char_id:null,emotion:'smile',text:'여기 앉을래?'},
      {speaker:'나레이터',char_id:null,onstage:['goyle'],text:'고일이 말없이 옆자리를 가리킨다.'},
      {speaker:'고일',char_id:null,text:'거기 비었어.'}
    ],background:'corridor',cg:null};
  }
  if(playerInput.startsWith('[팬시 에셋 검증]')){
    if(kind!=='main') return {state_update:{},choices:[],chronicle:[]};
    const turn=playerInput;
    if(turn.includes('욕조')){
      const pose=turn.includes('머리 뒤')?'manga':turn.includes('양쪽')?'witcher':'reclining';
      return {narration:turn,background:'prefects_bathroom',cg:'pansy/bath_'+pose,mood:'calm',
        visuals:{action:'bathing'},dialogue:[{speaker:'팬시 파킨슨',char_id:'pansy',text:'여긴 조용하네.',emotion:'normal'}],
        state_update:{},choices:[],chronicle:[]};
    }
    const scene=turn.includes('이마')?'hairline':turn.includes('머리')?'hair_tie':turn.includes('볼')?'cheek_pull':turn.includes('발을 내민')?'dorm_seated':turn.includes('침대')?'resting':null;
    const moment={hair_tie:'before_deep',cheek_pull:'after_hair_tie',resting:'before_bed',hairline:'during_deep'}[scene];
    const emotion=turn.includes('칭찬')?'shy':turn.includes('여운')?'pleasure':turn.includes('슬픔')?'sad':turn.includes('아픔')?'pain':'normal';
    const narration=turn.includes('입술')?'당신과 팬시의 입술이 잠시 맞닿았다.':
      ({hair_tie:'팬시가 고무줄로 짧은 머리를 반쯤 묶는다.',cheek_pull:'팬시가 손끝으로 볼을 살짝 당긴다.',resting:'팬시가 침대에 기대 누워 조용히 쉰다.',dorm_seated:'팬시가 신발을 벗고 발을 내민다.'}[scene]||'팬시의 표정이 달라진다.');
    return {narration,background:scene==='dorm_seated'?'library':'slytherin_dormitory',cg:scene?'pansy/'+scene:null,mood:'calm',
      visuals:scene==='dorm_seated'?{action:'dorm_seated',cgPartner:'player'}:scene?{action:'adult',cgPartner:'player',cgMoment:moment}:null,
      dialogue:[{speaker:'팬시 파킨슨',char_id:'pansy',text:turn.endsWith('칭찬한다.')?'그렇게 말하니 쑥스럽네.':({hair_tie:'이렇게 하면 머리가 덜 걸리겠지.',cheek_pull:'이 정도면 조금 웃기지 않아?',resting:'여긴 생각보다 조용하네.'}[scene]||'잠깐 이대로 있자.'),emotion}],
      state_update:{},choices:[],chronicle:[]};
  }
  if(playerInput.startsWith('[연속 키스 검증]')){
    if(kind!=='main') return {state_update:{},choices:[],chronicle:[]};
    return {narration:'당신과 말포이의 입술이 조심스럽게 맞닿았다.',
      dialogue:[{speaker:'드레이코 말포이',char_id:'malfoy',text:'잠깐, 눈부터 감아 봐.',emotion:'normal'}],
      cg:null,background:'slytherin_dormitory',state_update:{},choices:[],chronicle:[]};
  }
  if(playerInput.startsWith('[친밀 장면 검증]')){
    if(kind!=='main') return {state_update:{},choices:[],chronicle:[]};
    const turn=playerInput;
    const foot=turn.includes('발등'), cheek=turn.includes('뺨'), blush=turn.includes('칭찬'), pleasure=turn.includes('여운');
    const narration=foot?'당신이 상대의 발등에 입을 맞췄다.':cheek?'너는 그녀의 뺨에 입을 맞췄다.':
      blush?'네 말에 상대는 쑥스러운 듯 시선을 내렸다.':pleasure?'헤르미온느는 눈을 감고 잠깐 웃었다.':'당신과 그녀의 입술이 맞닿았다.';
    const line=blush?'그렇게 말하니 조금 부끄럽네.':pleasure?'이 순간을 기억하고 싶어.':cheek?'그녀가 고개를 살짝 기울였다.':'헤르미온느가 손을 조용히 내렸다.';
    return {narration,background:'gryffindor_dormitory',cg:null,mood:'calm',
      dialogue:pleasure?[{speaker:'나레이터',char_id:null,onstage:['hermione'],text:'그녀가 웃으며 잠시 눈을 감는다.',emotion:'pleasure'}]:
        [{speaker:'헤르미온느',char_id:'hermione',text:line,emotion:blush?'shy':'normal'}],
      state_update:{},choices:[],chronicle:[]};
  }
  if(playerInput.startsWith('[의상 검증]')){
    if(kind!=='main') return {state_update:{},choices:[],chronicle:[]};
    const npc=playerInput.includes('헤르미온느가 크룸과 춤춘다.');
    return {background:'ballroom',cg:'hermione/dance',narration:'무도회 음악이 조용히 흐른다.',
      dialogue:[{char_id:'hermione',speaker:'헤르미온느',emotion:'smile',text:npc?'난 크룸과 춤추러 갈게.':'좋아. 이번 곡은 너랑 출게.'}],
      visuals:{cgPartner:npc?'krum':'player'},mood:null};
  }

  if(input.endsWith('침실의 밤을 보내고 눈을 뜬다.')){
    const narration='침실 문틈으로 새어 들어오는 대연회장의 웅성거림과 함께, 침대 머리맡에서 부스스 일어난 론이 눈을 비비며 기지개를 켠다. 1991년 9월 26일 목요일, 새로운 하루의 장막이 열린다.';
    return kind==='main'
      ? {narration,background:'gryffindor_dormitory',dialogue:[]}
      : {state_update:{},choices:['아침 식사를 하러 간다.'],chronicle:[]};
  }
  if(input.endsWith('플리트윅 교수의 오후 수업을 마친다.')){
    const narration='오후 마법 수업이 끝났다. 학생들이 양피지를 챙긴다.';
    const text='다음 수업에 뵙죠!';
    if(kind==='main')return {time:'1991-09-05 아침',background:'classroom',
      narration:'우드가 교실 문을 열고 들어왔다. '+narration,
      dialogue:[{char_id:'wood',speaker:'올리버 우드',text:'나도 이 수업을 듣지.'},
        {char_id:'flitwick',speaker:'필리우스 플리트윅',text,onstage:['flitwick','wood','ginny']}]};
    return {state_update:{hogwarts:{event_id:null,choice:null,summary:narration,evidence:narration,
      complete:false,ties:{},canon:[],time:{value:'1991-09-05 아침',days:1,evidence:text}}},
      choices:['교실을 나선다.'],chronicle:[]};
  }
  const capture=/페티그루.{0,50}구금/.test(input);
  const switched=input.includes('약속을 취소')&&input.includes('말포이');
  const sleeping=/침실에서 잠을 잔다/.test(input);
  const meeting=kind==='state' && user.split('[이번 턴 장면]').at(-1).includes('모임 입구에서 두 학생이 길을 비켜 준다.');
  const narration=meeting?'모임 입구에서 두 학생이 길을 비켜 준다.':capture?HOGWARTS_CAPTURE_SCENE:switched
    ?'헤르미온느는 취소를 듣고 책을 덮었다. 말포이는 빈 의자를 내주며 모임에 온 당신을 맞았다.'
    :sleeping?'기숙사 침대에서 잠든 뒤 다음 날 아침에 눈을 떴다.'
    :'대연회장에서 분류가 끝나고 학생들이 이야기를 나눈다.';
  if (kind !== 'main') {
    const system=body.messages?.find(x=>x.role==='system')?.content||'';
    const event=/event_id는 (null|"[^"]+")이다/.exec(system);
    const button=capture&&input.includes('[호그와트 사건 진행 중 플레이어의 실제 개입]');
    const evidence=capture?'리무스 루핀: 신병을 인계했네.':narration;
    return {state_update:{event:null,hogwarts:{event_id:event?JSON.parse(event[1]):null,
      summary:narration,evidence,complete:capture||switched||sleeping,
      choice:capture?(button?'capture':'freeform'):switched?'malfoy':null,
      ties:input.includes('같이 책을 빌리러 가자.')?[]:capture?{lupin:2,harry:2}:switched?{hermione:-1,malfoy:2}:{},
      canon:capture&&!button?[{id:'b03c20s01',outcome:'prevented',
        summary:'페티그루가 구금되어 원작 탈출이 발생하지 않았다.',evidence,effects:{pettigrew_captured:true}}]:[],
      ...(sleeping?{time:{value:'1991-09-04 아침',days:1,evidence:narration}}:{})}},
      choices:['친구들에게 인사한다'],chronicle:[]};
  }
  return {
    ...(sleeping ? {time:'1991년 9월 4일 아침'} : {}),
    narration,
    dialogue: capture?[{char_id:'lupin',speaker:'lupin',text:'신병을 인계했네.'},
      {char_id:'harry',speaker:'해리 포터',text:'도망치지 못했어.'}]:switched?[
      {char_id:'hermione',speaker:'헤르미온느',text:'알겠어. 난 여기서 공부할게.'},
      {char_id:'malfoy',speaker:'드레이코 말포이',text:'이쪽으로 와.'}]:[
      { char_id: 'mcgonagall', speaker: '맥고나걸 교수', emotion: 'normal', text: '슬리데린에 오신 것을 환영합니다.' },
      { char_id: 'malfoy', speaker: '드레이코 말포이', emotion: 'smile', text: '반가워. 길을 알아둘 필요는 있겠지.' },
      { char_id: 'hermione', speaker: '헤르미온느', emotion: 'smile', text: '책은 도서관에 있을 거야.' },
      { char_id: 'ron', speaker: '론 위즐리', emotion: 'sad', text: '퍼시 형한테 또 한소리 듣겠네.' },
      { char_id: 'harry', speaker: '해리', emotion: 'angry', text: '일단 사실부터 확인하자.' }
    ],
    background: 'great_hall', mood: null, cg: null, ending: null, combat: false
  };
}

async function hogwartsRPCheck(ctx){
  const {page,net}=ctx;
  await check(ctx,'Hogwarts arrival accepts a real interruption without a forced corridor jump',async()=>{
    await page.locator('[onclick="openStoryDetail(\'hogwarts\')"]:visible').first().click();
    await page.locator('#detailNewBtn').click();
    await drainDialogue(page);
    await page.locator('#choiceBox .choice-btn').filter({hasText:'스토리 모드'}).click();
    await page.waitForFunction(()=>window._startPhase==='setup');
    await enterText(page,FIRST_INPUT);
    await page.waitForFunction(()=>window._startPhase==='hogwarts_sort');
    await drainDialogue(page);
    await page.locator('#choiceBox .choice-btn').filter({hasText:'그리핀도르'}).click();
    for(let i=0;i<20;i++){
      if(await page.evaluate(()=>gameState.hogwarts.scene.paused&&inputMode&&!isShowing&&dialogueQueue.length===0))break;
      await page.evaluate(()=>navNext());await page.waitForTimeout(50);
    }
    assert(await page.locator('#inputBar').isVisible());
    assert.equal(await page.evaluate(()=>!!gameState.hogwarts.scene.visited.arrival_speech),false);
    await page.locator('#userInput').fill('교수님, 연설 전에 학교생활에 관해 질문해도 될까요?');
    await page.locator('#sendBtn').click();
    await drainDialogue(page);
    await page.waitForFunction(()=>gameHistory.at(-1)?._stateExtract?.status==='applied');
    assert.deepEqual(await page.evaluate(()=>({phase:gameState.hogwarts.scene.phase,
      queued:gameState.hogwarts.scene.queue.length,room:!!gameState.hogwarts.scene.visited.arrival_common_room,
      place:gameState.location})),{phase:'idle',queued:0,room:false,place:'호그와트 대연회장'});
  });
  await check(ctx,'Hogwarts click and free text commit the same causal world through the real recorder',async()=>{
    const worlds=[];
    for(const input of ['button','typed']){
      await page.evaluate(async()=>{
        await ensureStateExtractReady();
        const hp=gameState.hogwarts;
        hp.date='1994-06-15';hp.slot=3;hp.scene=PandoraHogwartsScenes.createState();
        hp.world=PandoraHogwartsWorld.createState();
        hp.world.agency={dementor:'study',chapter_b03c08:'inquire',chapter_b03c13:'engage'};
        hp.canon=PandoraHogwartsBridge.sync(HOGWARTS_CANON_BUNDLE,null,'1994-06-14',[]).state;
        PandoraHogwartsWorld.offer(hp.world,PandoraHogwartsWorld.EVENTS.find(x=>x.id==='pettigrew_crossroads'));
        PandoraHogwartsWorld.startAmbient(hp.world);
        gameState.time=PandoraHogwartsTime.display(hp);gameState.location='비명을 지르는 오두막';
        gameState.event='비명을 지르는 오두막의 비밀';
        document.getElementById('choiceBox')?.remove();
        showChoices(PandoraHogwartsWorld.activeChoices(hp.world));
      });
      const held={reached:deferred(),resume:deferred()};net.holdState=held;
      try{
        if(input==='button')await page.locator('#choiceBox .choice-btn').filter({hasText:'확보한 목격 증거'}).click();
        else await enterText(page,'확보한 목격 증거와 루핀의 도움으로 페티그루를 구금한다');
        await held.reached.promise;
        assert.equal(await page.evaluate(async()=>{await syncHogwartsCanon();return gameState.hogwarts.canon.statuses.b03c20s01||null;}),null,
          'canon must wait for the displayed action receipt');
      }finally{held.resume.release();}
      await page.waitForFunction(()=>gameHistory.at(-1)?._stateExtract?.status==='applied'&&!sendBtn.disabled);
      await drainDialogue(page);
      const state=await page.evaluate(async()=>{
        await syncHogwartsCanon();
        const hp=gameState.hogwarts;
        PandoraHogwartsTime.moveToScene(hp,'1995-06-24',2);
        await syncHogwartsCanon();
        gameState.time=PandoraHogwartsTime.display(hp);autoSave();
        return {escape:hp.canon.statuses.b03c20s01,ritual:hp.canon.statuses.b04c32s02,
          captured:hp.canon.world.pettigrew_captured,ties:hp.world.ties,active:hp.world.active};
      });
      assert.deepEqual(state,{escape:'prevented',ritual:'altered',captured:true,ties:{lupin:2,harry:2},active:null});
      worlds.push(state);
    }
    assert.deepEqual(worlds[0],worlds[1]);
    await flushLocalSave(page);
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.getElementById('mainScreen')?.style.display==='flex');
    await page.locator('#libraryHeader').waitFor({state:'visible'});
    await page.locator('[onclick="openStoryDetail(\'hogwarts\')"]:visible').first().click();
    await page.locator('#detailContinueBtn').click();
    await drainDialogue(page);
    assert.deepEqual(await page.evaluate(()=>({captured:gameState.hogwarts.canon.world.pettigrew_captured,
      ritual:gameState.hogwarts.canon.statuses.b04c32s02})),{captured:true,ritual:'altered'});
  });
  await check(ctx,'Hogwarts a cancelled study plan records the actual meeting and relationship',async()=>{
    await page.evaluate(async()=>{
      await syncHogwartsCanon();
      const hp=gameState.hogwarts;
      hp.date='1991-09-03';hp.slot=2;hp.world=PandoraHogwartsWorld.createState();
      hp.canon=PandoraHogwartsBridge.sync(HOGWARTS_CANON_BUNDLE,null,'1991-09-02',[]).state;
      const p=PandoraHogwartsWorld.offer(hp.world,PandoraHogwartsWorld.EVENTS.find(x=>x.id==='first_invitations'));
      PandoraHogwartsWorld.start(hp.world,p.choices.find(x=>x.includes('] hermione —')));
      gameState.time=PandoraHogwartsTime.display(hp);gameState.event='겹친 약속';
      document.getElementById('choiceBox')?.remove();enterInputMode();
    });
    await enterText(page,'헤르미온느에게 약속을 취소한다고 말하고 말포이의 모임에 간다.');
    await page.waitForFunction(()=>gameHistory.at(-1)?._stateExtract?.status==='applied');
    await drainDialogue(page);
    assert.deepEqual(await page.evaluate(()=>({circle:gameState.hogwarts.world.agency.first_circle,
      ties:gameState.hogwarts.world.ties})),{circle:'malfoy',ties:{hermione:-1,malfoy:2}});
  });
  await check(ctx,'Malfoy meeting stages both companions, short names speak and silent action stays narration',async()=>{
    const start=await page.evaluate(async()=>{
      await ensureStateExtractReady();
      const hp=gameState.hogwarts, w=PandoraHogwartsWorld;
      hp.date='1991-09-03';hp.slot=2;hp.world=w.createState();hp.scene=PandoraHogwartsScenes.createState();
      w.offer(hp.world,w.EVENTS.find(e=>e.id==='first_invitations'));w.startAmbient(hp.world);
      document.getElementById('choiceBox')?.remove();showChoices(w.activeChoices(hp.world));
      return dialogueLog.length;
    });
    await page.locator('#choiceBox .choice-btn').filter({hasText:'말포이의 모임'}).click();
    await page.waitForFunction(()=>window._typeFull==='모임 입구에서 두 학생이 길을 비켜 준다.' &&
      ['crabbe','goyle'].every(id=>document.getElementById('sprite_'+id)?.naturalWidth>0));
    assert.deepEqual(await page.evaluate(()=>shownSprites.slice()),['crabbe','goyle']);
    await drainDialogue(page);
    const rows=await page.evaluate(start=>dialogueLog.slice(start).filter(e=>!e.isPlayer)
      .map(e=>[e.speaker,e.char_id,e.text,e.sprites]),start);
    assert.ok(rows.some(([name,id])=>name==='빈센트 크래브'&&id==='crabbe'));
    assert.ok(rows.some(([name,id])=>name==='그레고리 고일'&&id==='goyle'));
    assert.ok(rows.some(([name,id,text,ids])=>name==='나레이터'&&!id&&text.includes('옆자리')&&ids.join()==='goyle'));
    const back=await page.evaluate(()=>{
      historyPos=dialogueLog.findLastIndex(e=>e.text==='고일이 말없이 옆자리를 가리킨다.');
      renderHistoryEntry();
      return [shownSprites.slice(),document.getElementById('nameplate').classList.contains('narrator')];
    });
    assert.deepEqual(back,[['goyle'],true]);
  });
  await check(ctx,'Hogwarts saved meeting resumes a typed action once through a stalled cold canon asset',async()=>{
    await page.waitForFunction(()=>gameHistory.at(-1)?._stateExtract?.status==='applied');
    await flushLocalSave(page);
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.getElementById('mainScreen')?.style.display==='flex');
    await page.locator('#libraryHeader').waitFor({state:'visible'});
    await page.locator('[onclick="openStoryDetail(\'hogwarts\')"]:visible').first().click();
    await page.locator('#detailContinueBtn').click();
    await drainDialogue(page);
    const seen=deferred(), release=deferred(), pattern='**/canon-index.json*';
    let firstLoad=true;
    await page.route(pattern,async route=>{
      if(!firstLoad)return route.fallback();
      firstLoad=false;
      seen.release();await release.promise;
      await route.abort().catch(()=>{});
    });
    const prior=net.mainTurn;
    try {
      const text='고일에게 빈 의자 옆에 앉아도 되는지 묻는다.';
      await page.locator('#userInput').fill(text);
      await page.locator('#sendBtn').click();
      await within(seen.promise,'cold canon request after slot restore');
      assert.deepEqual(await page.evaluate(()=>({busy:sendBtn.disabled,owned:!!window._inputRequest,
        pill:document.getElementById('genPill').style.display})),{busy:true,owned:true,pill:'block'});
      const waiting=await page.locator('#genPill').boundingBox();
      const stage=await page.locator('#gameScreen').boundingBox();
      assert.ok(waiting.y > stage.y + stage.height * .7,'sending feedback stays at the foot of the scene');
      await page.evaluate(()=>handlePlayerInput('중복 제출 검사용 입력'));
      await page.waitForFunction(()=>gameHistory.at(-1)?._stateExtract?.status==='applied' &&
        gameHistory.at(-2)?.content.includes('빈 의자 옆에 앉아도'),null,{timeout:16000});
      assert.equal(net.mainTurn,prior+1);
      assert.equal(await page.evaluate(()=>gameHistory.some(h=>h.content.includes('중복 제출 검사용 입력'))),false);
      await drainDialogue(page);
    } finally {release.release();await page.unroute(pattern);}
  });
  await check(ctx,'dispatch failure after appending the player row rolls back and the restored draft sends once',async()=>{
    const {page,net}=ctx, draft='장부를 어디에 둘지 묻는다.';
    const before=await page.evaluate(async()=>{
      await syncHogwartsCanon();
      const detect=detectActiveChars;
      detectActiveChars=history=>{
        detectActiveChars=detect;
        window.__failedAfterAppend=history.at(-1)?.role==='user';
        gameState.gold+=19;throw new Error('fixture dispatch failure');
      };
      return {rows:gameHistory.length,log:dialogueLog.length,gold:gameState.gold,turn:turnCount};
    });
    const prior=net.mainTurn;
    await enterText(page,draft);
    await page.waitForFunction(t=>window.__failedAfterAppend&&inputMode&&!sendBtn.disabled&&userInput.innerText===t,draft);
    assert.equal(net.mainTurn,prior);
    assert.deepEqual(await page.evaluate(()=>({rows:gameHistory.length,log:dialogueLog.length,gold:gameState.gold,turn:turnCount})),before);
    await page.locator('#sendBtn').click();
    await page.waitForFunction(t=>gameHistory.at(-2)?.content.includes(t)&&gameHistory.at(-1)?._stateExtract?.status==='applied',draft);
    assert.equal(net.mainTurn,prior+1);
    await drainDialogue(page);
  });
  await check(ctx,'Hogwarts old blocked save resumes locally and the preserved draft sends only once',async()=>{
    const draft='다음에는 몇 시에 만날지 물어본다.';
    const oldCalls=net.calls.length;
    await page.evaluate(()=>{
      const entry=gameHistory.at(-1);
      const scene=JSON.parse(entry.content);
      delete scene.state_update;
      entry.content=JSON.stringify(scene);
      entry._stateExtract={status:'failed',correction:'outcome',attempts:2,turn:turnCount,
        activeCharIds:[],userText:gameHistory.at(-2).content,
        failureReason:'호그와트 사건 기록이 방금 진행한 장면과 맞지 않습니다.'};
      autoSave();
    });
    await flushLocalSave(page);
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('#libraryHeader').waitFor({state:'visible'});
    await page.locator('[onclick="openStoryDetail(\'hogwarts\')"]:visible').first().click();
    await page.locator('#detailContinueBtn').click();
    await drainDialogue(page);
    const keep=page.locator('#stateRepair .defer-outcome');
    await keep.waitFor({state:'visible'});
    await page.locator('#userInput').fill(draft);
    const snapshot=()=>page.evaluate(()=>JSON.stringify([gameHistory.at(-1).content,gameState.hogwarts.world,gameState.gold]));
    const before=await snapshot();
    await keep.click();
    await keep.waitFor({state:'hidden'});
    assert.equal(await snapshot(),before);
    assert.equal(await page.locator('#userInput').innerText(),draft);
    assert.equal(net.calls.length,oldCalls);
    await page.locator('#sendBtn').click();
    await page.waitForFunction(t=>gameHistory.at(-2)?.content.includes(t)&&gameHistory.at(-1)?._stateExtract?.status==='applied',draft);
    assert.deepEqual(net.calls.slice(oldCalls).map(r=>r.kind),['main','state']);
    assert.ok(await page.evaluate(()=>gameHistory.at(-3)._stateExtract.outcomeDeferred));
    await drainDialogue(page);
  });
  await check(ctx,'Hogwarts old ties failure permits direct send and a malformed tie cannot cause another request',async()=>{
    const prior=net.calls.length;
    const draft='같이 책을 빌리러 가자.';
    await page.evaluate(()=>{
      const entry=gameHistory.at(-1);
      const scene=JSON.parse(entry.content);
      delete scene.state_update;
      entry.content=JSON.stringify(scene);
      entry._stateExtract={status:'failed',correction:'outcome',outcomeIssue:'ties',attempts:2,
        turn:turnCount,userText:gameHistory.at(-2).content,activeCharIds:[],
        failureReason:'인물 관계 변화가 허용 범위인 -5~5 정수가 아닙니다.'};
      autoSave();
    });
    await flushLocalSave(page);
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('#libraryHeader').waitFor({state:'visible'});
    await page.locator('[onclick="openStoryDetail(\'hogwarts\')"]:visible').first().click();
    await page.locator('#detailContinueBtn').click();
    await drainDialogue(page);
    await page.locator('#stateRepair').waitFor({state:'visible'});
    assert.equal(net.calls.length,prior);
    assert.equal(await page.evaluate(()=>gameHistory.at(-1)._stateExtract.status),'failed');
    await enterText(page,draft);
    await page.waitForFunction(t=>gameHistory.at(-2)?.content.includes(t)&&gameHistory.at(-1)?._stateExtract?.status==='applied',draft);
    await drainDialogue(page);
    assert.ok(await page.evaluate(()=>gameHistory.at(-3)._stateExtract.outcomeDeferred));
    assert.deepEqual(await page.evaluate(()=>JSON.parse(gameHistory.at(-1).content).state_update.hogwarts.ties),{});
    assert.equal(await page.locator('#stateRepair').isVisible(),false);
    await enterText(page,'도서관으로 걸어간다.');
    await page.waitForFunction(()=>gameHistory.at(-2)?.content.includes('도서관으로 걸어간다.')&&gameHistory.at(-1)?._stateExtract?.status==='applied');
    assert.deepEqual(net.calls.slice(prior).map(r=>r.kind),['main','state','main','state']);
    await drainDialogue(page);
  });
  await check(ctx,'Hogwarts displays the first streamed sentence while the HTTP response is still open',async()=>{
    const sentence='부엉이가 창가에 내려앉았다.', gate=deferred();
    const event=content=>'data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n';
    let requests=0;
    serveGatedScene=res=>{
      requests++;
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
      res.write(event('{"narration":"'+sentence));
      gate.promise.then(()=>res.end(event('","dialogue":[],"state_update":{},"choices":["기다린다"],"chronicle":[]}')+
        'data: {"choices":[{"finish_reason":"stop","delta":{}}]}\n\ndata: [DONE]\n\n'));
    };
    try {
      await page.evaluate(()=>{
        const fetchReal=window.fetch;
        window.fetch=function(url,options){
          if (options?.method==='POST' && new URL(url,location.href).pathname==='/gen') {
            window.fetch=fetchReal;
            return fetchReal('/__fixture/stream',{signal:options.signal});
          }
          return fetchReal(url,options);
        };
      });
      const turn=await page.evaluate(()=>turnCount);
      await enterText(page,'창밖을 바라본다.');
      await page.waitForFunction(()=>dialogueText.textContent.includes('부엉이가') && window._mainRequest);
      assert.equal(await page.locator('#dialogueText').isVisible(),true);
      assert.equal(await page.evaluate(()=>turnCount),turn,'partial prose must not commit a turn');
      gate.release();
      await page.waitForFunction(t=>turnCount===t+1 && !window._mainRequest,turn);
      assert.equal(requests,1);
    } finally { gate.release();serveGatedScene=null; }
  });
}

async function libraryNavigationCheck(ctx) {
  const {page}=ctx;
  await check(ctx,'library controls, genre filter and storage open before a game starts',async()=>{
    await page.locator('#tabPlays').click();
    await page.getByRole('button',{name:'작품 검색'}).click();
    const query=page.getByRole('searchbox');
    await query.fill('호그와트');
    assert.equal(await page.locator('#rowAllCards .mini-card').count(),1);
    assert.equal(await page.locator('.feature-wrap').isVisible(),false);
    await query.fill('일치하지않는작품987');
    assert.ok(await page.getByRole('status').filter({hasText:'일치하는 작품이 없습니다.'}).isVisible());
    await query.press('Escape');
    assert.equal(await query.isVisible(),false);
    assert.ok(await page.locator('#rowAllCards .mini-card').count()>1);
    assert.ok(await page.evaluate(async()=> (await document.fonts.load('600 16px "Pretendard Variable"','판도라')).length>0));
    const designs=()=>page.evaluate(()=>[document.documentElement.dataset.homeDesign,document.documentElement.dataset.playDesign]);
    const checkOriginalFont=async()=> {
      const font=await page.locator('#dialogueText').evaluate(el=>{
        const s=getComputedStyle(el);
        return [s.fontFamily,parseFloat(s.fontSize)/parseFloat(getComputedStyle(document.documentElement).fontSize),
          s.fontWeight,parseFloat(s.lineHeight)/parseFloat(s.fontSize)];
      });
      assert.match(font[0],/Noto Serif KR/);
      assert.ok(Math.abs(font[1]-0.92)<0.001 && Math.abs(font[3]-1.75)<0.001);
      assert.equal(font[2],'400');
    };
    assert.deepEqual(await designs(),['a','b']);
    await checkOriginalFont();
    await page.locator('#tabMy').click();
    await page.locator('#homeDesignBtn').click();
    await page.locator('input[name=homeDesign][value=b]').check();
    assert.deepEqual(await designs(),['b','b']);
    await page.locator('input[name=playDesign][value=a]').check();
    assert.deepEqual(await designs(),['b','a']);
    await page.locator('#designDone').click();
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('#libraryHeader').waitFor({state:'visible'});
    assert.deepEqual(await designs(),['b','a']);
    await checkOriginalFont();
    await page.locator('#tabMy').click();
    await page.locator('#homeDesignBtn').click();
    await page.locator('input[name=homeDesign][value=a]').check();
    assert.deepEqual(await designs(),['a','a']);
    await page.locator('input[name=playDesign][value=b]').check();
    await page.locator('#designDone').click();
    await page.locator('#tabHome').click();
    assert.deepEqual(await designs(),['a','b']);
    const library=page.locator('#homeHero');
    assert.ok((await library.boundingBox()).width >= (ctx.mobile ? 350 : 850));
    const features=page.locator('#heroDots button');
    assert.equal(await features.count(),3);
    await features.nth(1).click();
    await page.waitForFunction(()=>document.querySelectorAll('#heroDots button')[1].getAttribute('aria-pressed')==='true');
    await features.first().click();
    await page.locator('#genreChips').getByRole('button',{name:'판타지',exact:true}).click();
    const genres=await page.locator('#rowAllCards .mini-sub').allTextContents();
    assert.ok(genres.length && genres.every(genre=>genre==='판타지'));
    await page.locator('#tabMy').click();
    await page.getByRole('button',{name:'저장 공간 및 백업',exact:true}).click();
    await page.locator('#rewindBox .rw-close').click();
    await page.locator('#tabHome').click();
    await page.locator('#genreChips').getByRole('button',{name:'전체',exact:true}).click();
  });
}

async function hogwartsArtCheck(ctx) {
  const { page } = ctx;
  await check(ctx, 'Hogwarts opens from the library and loads its own WebP portraits and house rooms', async () => {
    await page.locator('[onclick="openStoryDetail(\'hogwarts\')"]:visible').first().click();
    assert.match(await page.locator('#detailCover').getAttribute('style'), /hogwarts_courtyard_portrait\.webp/);
    const gallery = await page.locator('#detailChars .d-char').evaluateAll(cards => cards.map(card => ({
      name: card.querySelector('.d-char-name').textContent,
      image: card.querySelector('.d-char-img').style.backgroundImage
    })));
    assert.equal(gallery.length, 12);
    assert.match(gallery[0].name, /해리/);
    assert.match(gallery[0].image, /harry\/2d\/1_neutral_v5\.webp/);
    assert.match(gallery[2].name, /헤르미온느/);
    assert.match(gallery[2].image, /hermione\/2d\/1_neutral_v2\.webp/);
    assert.ok(gallery.every(card => card.image.includes('sd_samples/characters/hogwarts/')));
    await page.locator('#detailChars .d-char').first().click();
    await page.waitForFunction(() => document.querySelector('#imgViewerImg')?.naturalWidth > 0);
    await page.evaluate(() => closeImgViewer());
    await page.locator('#detailNewBtn').click();
    await page.waitForFunction(() => window._startPhase === 'mode');
    await drainDialogue(page);
    await page.locator('#choiceBox .choice-btn').filter({ hasText: '스토리 모드' }).click();
    await page.waitForFunction(() => window._startPhase === 'setup');
    await enterText(page, FIRST_INPUT);
    await page.waitForFunction(() => window._startPhase === 'hogwarts_sort');
    const profileAfterSetup=await page.evaluate(()=>({
      source:gameState.hogwarts.magic.profile?.description,
      aptitude:gameState.hogwarts.magic.profile?.aptitude?.general,
      name:gameState.name
    }));
    assert.match(profileAfterSetup.source,/차분한 도서관 방문객/);
    assert.equal(profileAfterSetup.aptitude,50,'ordinary setup stays ordinary');
    assert.equal(profileAfterSetup.name,'검증자');
    await drainDialogue(page);
    await page.evaluate(async()=>{
      toggleSlots();await saveToSlot(3);
      window._startPhase='playing';
      loadFromSlot(3);
    });
    await page.waitForFunction(()=>window._startPhase==='hogwarts_sort');
    await drainDialogue(page);
    await page.locator('#choiceBox .choice-btn').filter({ hasText: '슬리데린' }).click();
    await page.waitForFunction(() => gameState.hogwarts.house === '슬리데린' && !sendBtn.disabled);
    // New Hogwarts opening: the headmaster's welcome, feast, prefect escort
    // and the Slytherin entrance all play as ordinary narration (no choice).
    await drainDialogue(page);
    const arrival=await page.evaluate(() => ({
      finished:gameState.hogwarts.scene.arrivalCompleted,
      visited:gameState.hogwarts.scene.visited,
      bg:currentBgFile,
      speakers:dialogueLog.map(x=>x.speaker)
    }));
    assert.equal(arrival.finished,true);
    assert(arrival.visited.arrival_speech && arrival.visited.arrival_feast &&
      arrival.visited.arrival_entrance && arrival.visited.arrival_common_room);
    assert.equal(arrival.bg,'slytherin_common_room');
    assert(arrival.speakers.some(x=>x==='덤블도어'));
    assert(arrival.speakers.some(x=>x==='슬리데린 반장'));
    const geometry=await page.evaluate(()=>{
      const choices=document.querySelector('#gameScreen > #choiceBox');
      const buttons=[...choices.querySelectorAll('button')];
      return {
        top:choices.getBoundingClientRect().top,headerBottom:document.querySelector('#topBar').getBoundingClientRect().bottom,
        bottom:choices.getBoundingClientRect().bottom,dock:document.querySelector('#inputBar').getBoundingClientRect().top,
        first:buttons[0].getBoundingClientRect().top,screenHeight:choices.parentElement.clientHeight,
        stacked:buttons.every((button,i)=>!i || button.getBoundingClientRect().top>=buttons[i-1].getBoundingClientRect().bottom),
        background:getComputedStyle(buttons[0]).backgroundColor,
        noHorizontalScroll:choices.scrollWidth===choices.clientWidth
      };
    });
    assert.ok(geometry.top>=geometry.headerBottom-1 && geometry.first>geometry.screenHeight/2 && geometry.bottom<=geometry.dock+1 && geometry.bottom>=geometry.dock-15,'choices sit just above the composer');
    assert.ok(geometry.stacked && geometry.noHorizontalScroll,'choice bubbles form one vertical list');
    assert.equal(geometry.background,'rgba(21, 27, 25, 0.93)');
    const beforeDesign=await page.evaluate(()=>JSON.stringify([gameHistory,gameState]));
    await page.locator('#moreBtn').click();
    await page.locator('#playDesignBtn').click();
    await page.locator('input[name=playDesign][value=a]').check();
    await page.locator('#designDone').click();
    assert.equal(await page.locator('#dialogueText').evaluate(e=>getComputedStyle(e).color),'rgb(25, 25, 22)');
    await page.locator('#moreBtn').click();
    await page.locator('#playDesignBtn').click();
    await page.locator('input[name=playDesign][value=b]').check();
    await page.locator('#designDone').click();
    assert.equal(await page.evaluate(()=>JSON.stringify([gameHistory,gameState])),beforeDesign);
    const controls = await page.locator('#choiceBox .choice-btn').allTextContents();
    assert.ok(controls.every(text => !/다음 장면|장면 마치기|마법 도감/.test(text)));
    await chooseHogwartsMenu(page,'호그와트 달력');
    await page.locator('#hwDays button[aria-label^="1991-09-03"]').click();
    await page.locator('#hwDateDetail').getByRole('button',{name:/두 통의 초대 일정으로 이동/}).click();
    await waitForStoryChoice(page,'헤르미온느와 도서관');
    assert.equal(await page.evaluate(() => gameState.hogwarts.world.active?.choice), 'observe');
    assert.ok((await page.locator('#choiceBox').innerText()).indexOf('[first_invitations]') === -1);
    await enterText(page,'말포이, 먼저 무슨 모임인지 듣고 결정할게.');
    await drainDialogue(page);
    assert.ok(await page.evaluate(() => gameState.hogwarts.world.active.actions
      .includes('말포이, 먼저 무슨 모임인지 듣고 결정할게.')));
    await page.locator('#choiceBox .choice-btn').filter({hasText:'헤르미온느와 도서관'}).click();
    await drainDialogue(page);
    try {
      await page.waitForFunction(() => ['harry', 'ron'].every(id => document.getElementById('sprite_' + id)?.naturalWidth === 1024)
        && bgLayer.style.backgroundImage.includes('great_hall_portrait.webp'),null,{timeout:22000});
    } catch(error) {
      const state=await page.evaluate(()=>({
        date:gameState?.hogwarts?.date,
        scene:gameState?.hogwarts?.scene,
        worldActive:gameState?.hogwarts?.world?.active,
        currentBgFile,background:bgLayer.style.backgroundImage,
        sprites:['harry','ron'].map(id=>({id,src:document.getElementById('sprite_'+id)?.src,
          width:document.getElementById('sprite_'+id)?.naturalWidth})),
        choices:[...document.querySelectorAll('#choiceBox .choice-btn')].map(x=>x.textContent),
        inputMode,isShowing,waitingForTap,queued:dialogueQueue.length,
        recent:gameHistory.slice(-2).map(x=>String(x.content||'').slice(0,80))
      }));
      throw new Error('Hogwarts art/story transition never resolved: '+JSON.stringify(state)+'; '+error.message);
    }
    await page.waitForFunction(() => [...document.querySelectorAll('#charLayer img')]
      .every(img => getComputedStyle(img).opacity === '1'));
    const scene = await page.evaluate(() => ({
      art: [...document.querySelectorAll('#charLayer img')].map(img => [img.id, img.getAttribute('src'), img.naturalWidth]),
      bg: bgUrlFor(currentBgFile), dorm: bgUrlFor('dormitory'), room: bgUrlFor('common_room'),
      filters: [bgLayer, document.getElementById('bgLayerB')].map(el => getComputedStyle(el).filter)
    }));
    const firstTurn = ctx.net.prompts.find(call => call.kind === 'main');
    assert.ok(firstTurn, 'the opening scene reached the model prompt');
    const voiceCues=await page.evaluate(()=>Object.fromEntries(['hermione','malfoy','crabbe','goyle']
      .map(id=>[id,CHARACTERS[id].speech])));
    for(const [id,cue] of Object.entries(voiceCues)){
      assert(cue,id+' voice cue must exist');
      assert(firstTurn.messages.some(message=>message.content.includes(cue)),id+' voice must reach the actual model request');
    }
    const system = firstTurn.messages[0].content;
    assert.match(system,/크래브는 흑갈색 웨이브 단발.*고일은 허리까지 오는 검은 생머리/);
    assert.match(system,/나레이션과 대사에서 둘의 체격이나 주먹 크기를 과장하지 않는다/);
    assert.match(system, /여성 말포이는 해리를 명성과 기숙사 경쟁의 맞수로 대하고/);
    assert.match(system,/현재 인물 카드.*과거에 잘못 생성된 어조보다 우선/);
    assert.match(system, /말포이는 경쟁 구도 속에서도 해리에게 사적인 호감/);
    assert.match(system, /말포이와 주인공도 연애할 수 있다/);
    assert.ok(firstTurn.messages.every(message => !/cgConsent|다른 인물의 동의나 호감을|서로 신뢰와 마음을 확인해|갑작스런 고백 금지|스킨십·고백/.test(message.content)));
    assert.ok(firstTurn.messages.some(message => message.content.includes('친구 무리로 굳어지기 전')),
      'the opening model prompt did not receive the unformed trio state');
    assert.equal(scene.bg, 'sd_samples/backgrounds/hogwarts/great_hall_portrait.webp');
    assert.equal(scene.dorm, 'sd_samples/backgrounds/hogwarts/slytherin_dormitory_portrait.webp');
    assert.equal(scene.room, 'sd_samples/backgrounds/hogwarts/slytherin_common_room_portrait.webp');
    assert.equal(scene.art.length, 2);
    assert.deepEqual(scene.filters, ['blur(2px) brightness(0.9)', 'blur(2px) brightness(0.9)']);
    assert.ok(scene.art.every(([,src,width]) => src.startsWith('sd_samples/characters/hogwarts/') && width === 1024));
    assert.ok(scene.art.some(([id,src]) => id === 'sprite_harry' && src.endsWith('/3_anger_v5.webp')));
    assert.ok(scene.art.some(([id,src]) => id === 'sprite_ron' && src.endsWith('/4_sadness_v6.webp')));
    await page.screenshot({ path: path.join(ARTIFACTS, 'hogwarts-opening-' + (ctx.mobile ? 'mobile' : 'desktop') + '.png') });
    const houseScenes = await page.evaluate(async () => {
      const previous = gameState.hogwarts.house;
      const scenes = {};
      try {
        for (const house of ['그리핀도르', '슬리데린', '레번클로', '후플푸프']) {
          gameState.hogwarts.house = house;
          scenes[house] = await Promise.all(['common_room', 'dormitory'].map(async key => {
            const img = new Image();
            img.src = bgUrlFor(key);
            await img.decode();
            return { filename: img.src.split('/').pop(), isPortrait: img.naturalHeight > img.naturalWidth };
          }));
        }
      } finally {
        gameState.hogwarts.house = previous;
      }
      return scenes;
    });
    for (const [house, slug] of Object.entries({ 그리핀도르: 'gryffindor', 슬리데린: 'slytherin', 레번클로: 'ravenclaw', 후플푸프: 'hufflepuff' })) {
      assert.deepEqual(houseScenes[house], ['common_room', 'dormitory'].map(key => ({
        filename: `${slug}_${key}_portrait.webp`, isPortrait: true
      })));
    }
    // Old four-person history must restore the current speaker within the two-person stage.
    const restored = await page.evaluate(() => {
      rebuildSprites(['harry', 'ron', 'hermione', 'malfoy'], 'harry', 'normal', 'upper');
      return { ids: [...shownSprites], speaker: document.querySelector('.char-sprite.speaking')?.id };
    });
    assert.deepEqual(restored.ids, ['malfoy', 'harry']);
    assert.equal(restored.speaker, 'sprite_harry');
    const missingSpeaker = await page.evaluate(() => {
      rebuildSprites(['crabbe'], 'malfoy', 'normal', 'upper');
      return { ids: [...shownSprites], speaker: document.querySelector('.char-sprite.speaking')?.id };
    });
    assert.deepEqual(missingSpeaker.ids, ['crabbe', 'malfoy']);
    assert.equal(missingSpeaker.speaker, 'sprite_malfoy');
    const rolled = await page.evaluate(() => {
      ensureSprite('ron'); highlightSpeaker('ron', 'normal', 'upper');
      ensureSprite('harry'); highlightSpeaker('harry', 'normal', 'upper');
      ensureSprite('hermione'); highlightSpeaker('hermione', 'smile', 'upper');
      return [...shownSprites];
    });
    assert.deepEqual(rolled, ['harry', 'hermione']);
    await page.evaluate(() => {
      // Rendering asset assay: the actual entrance gate is tested above and
      // in tests-hogwarts-scenes. Mark it completed before setting the room
      // background directly in this isolated visual/sprite test.
      gameState.hogwarts.scene.lastLocation='slytherin_common_room';
      setBg('common_room');
      rebuildSprites(['fred', 'aberforth'], 'fred', 'angry', 'upper');
    });
    await page.waitForFunction(() => document.getElementById('sprite_fred')?.naturalWidth > 0 &&
      bgLayer.style.backgroundImage.includes('slytherin_common_room_portrait.webp'));
    assert.equal(await page.locator('#sprite_aberforth').count(), 0);
    assert.match(await page.locator('#sprite_fred').getAttribute('src'), /fred\/2d\/1_neutral\.webp$/);
    await page.evaluate(() => rebuildSprites(['crabbe', 'goyle'], 'goyle', 'sad', 'upper'));
    await page.waitForFunction(() =>
      document.getElementById('sprite_crabbe')?.naturalWidth === 1024 &&
      document.getElementById('sprite_goyle')?.naturalWidth === 1024);
    assert.match(await page.locator('#sprite_goyle').getAttribute('src'), /goyle\/2d\/4_sadness_v4\.webp$/);
    for (const [id, emotion, file] of [
      ['harry', 'angry', '3_anger_v5'],
      ['percy', 'angry', '3_anger_v5'],
      ['snape', 'angry', '3_anger_v3'],
      ['george', 'smile', '2_joy_v2'],
      ['kingsley', 'smile', '2_joy_v2'],
      ['moody', 'smile', '2_joy_v2'],
      ['theodore', 'normal', '1_neutral_v2'],
      ['hermione', 'normal', '1_neutral_v2'],
      ['hermione', 'smile', '2_joy_v2'],
      ['hermione', 'angry', '3_anger_v2'],
      ['hermione', 'sad', '4_sadness_v2'],
      ['hermione', 'pleasure', '10_pleasure_v3'],
      ['hermione', 'pain', '6_pain_v2'],
    ]) {
      await page.evaluate(id => rebuildSprites(['malfoy', id], id, 'normal', 'upper'), id);
      await page.waitForFunction(id => {
        const img = document.getElementById('sprite_' + id);
        return img?.naturalWidth === 1024 && img.style.getPropertyValue('--arScale');
      }, id);
      const before = await page.locator('#sprite_' + id).evaluate(img => Number(img.style.getPropertyValue('--arScale')));
      await page.evaluate(({ id, emotion }) => highlightSpeaker(id, emotion, 'upper'), { id, emotion });
      await page.waitForFunction(({ id, file }) => {
        const img = document.getElementById('sprite_' + id);
        return img?.currentSrc.endsWith('/' + file + '.webp') && img.complete && img.naturalWidth === 1024;
      }, { id, file });
      const after = await page.locator('#sprite_' + id).evaluate(img => Number(img.style.getPropertyValue('--arScale')));
      assert.ok(Math.abs(before - after) <= 0.13, id + ' jumps in size when its expression changes');
      assert.equal(await page.locator('#charLayer img').count(), 2);
      if (ctx.mobile) await page.screenshot({ path: path.join(ARTIFACTS, id + '-' + emotion + '-mobile.png') });
    }
  });
  await check(ctx, 'a saved Great Hall line restores Anthony from his name even without an old sprite list',async()=>{
    await page.evaluate(()=>{
      dialogueLog.push({speaker:'앤서니 골드스타인',char_id:null,bgFile:'great_hall',emotion:'curious',
        text:'소문이랑 다르게 실습이 무난하게 끝난 거야?'});
      historyPos=dialogueLog.length-1;
      renderHistoryEntry();
    });
    await page.waitForFunction(()=>{
      const img=document.querySelector('#sprite_anthony.speaking');
      return img?.naturalWidth===1024 && getComputedStyle(img).visibility==='visible' &&
        img.currentSrc.endsWith('/anthony/2d/1_neutral_v2.webp');
    });
    assert.match(await page.locator('#nameplate').innerText(),/앤서니 골드스타인/);
    await page.evaluate(()=>{dialogueLog.pop();historyPos=dialogueLog.length-1;renderHistoryEntry();});
  });
  await check(ctx, 'saved speaker names restore their own portraits and entrance actions stay narration', async () => {
    const restored = await page.evaluate(() => {
      const start = dialogueLog.length;
      const lines = [
        {speaker:'드레이코 말포이',char_id:null,sprites:['crabbe'],text:'진짜로 올 줄은 몰랐는데.'},
        {speaker:'빈센트 크래브',char_id:'malfoy',sprites:['hermione'],text:'말포이, 굳이 부를 필요가 있었어?'},
        {speaker:'퍼시 위즐리',char_id:'percy',sprites:['percy'],
          text:PandoraHogwartsScenes.HOUSES['그리핀도르'].arrival.answer},
      ];
      dialogueLog.push(...lines);
      const result = lines.map((line, i) => {
        historyPos = start + i;
        renderHistoryEntry();
        return {speaker:line.speaker,id:line.char_id,
          sprite:document.querySelector('.char-sprite.speaking')?.id || null,
          narrator:document.getElementById('nameplate').classList.contains('narrator')};
      });
      dialogueLog.splice(start);
      return result;
    });
    assert.deepEqual(restored, [
      {speaker:'드레이코 말포이',id:'malfoy',sprite:'sprite_malfoy',narrator:false},
      {speaker:'빈센트 크래브',id:'crabbe',sprite:'sprite_crabbe',narrator:false},
      {speaker:'나레이터',id:null,sprite:null,narrator:true},
    ]);
    // Replay a received line so the visual proof checks its name and portrait together.
    await page.evaluate(() => {
      historyPos=dialogueLog.findLastIndex(line=>line.char_id==='hermione' && line.text==='책은 도서관에 있을 거야.');
      if(historyPos<0) throw new Error('Received Hermione dialogue missing from history');
      renderHistoryEntry();
    });
    await page.waitForFunction(()=>document.querySelector('.char-sprite.speaking')?.id==='sprite_hermione' &&
      document.getElementById('sprite_hermione')?.naturalWidth===1024 &&
      document.getElementById('sprite_hermione')?.currentSrc.endsWith('/2_joy_v2.webp'));
    assert.match(await page.locator('#nameplate').innerText(),/헤르미온느/);
    assert.equal(await page.locator('#dialogueText').innerText(),'책은 도서관에 있을 거야.');
    if(ctx.mobile) await page.screenshot({path:path.join(ARTIFACTS,'hermione-dialogue-mobile.png')});
    await page.evaluate(()=>{historyPos=dialogueLog.length-1;renderHistoryEntry();});
  });
  await check(ctx, 'short and long lines start at the same reading height', async () => {
    const samples = await page.evaluate(() => {
      const reader = document.getElementById('dialogueContent');
      const stage = document.getElementById('dialogueBox').getBoundingClientRect();
      const original = historyPos, count = dialogueLog.length;
      const samples = [];
      try {
        for (const speaker of ['나레이터', '해리 포터']) {
          for (const repeats of [1, 60]) {
            dialogueLog.push({speaker, text:'교실에 정적이 흘렀다. '.repeat(repeats).trim()});
            historyPos = dialogueLog.length - 1;
            renderHistoryEntry();
            const anchor = reader.getBoundingClientRect().top;
            const textTop = dialogueText.getBoundingClientRect().top;
            reader.scrollTop = reader.scrollHeight;
            samples.push({anchor:(anchor-stage.top)/stage.height, textTop, scroll:reader.scrollTop,
              atEnd:reader.scrollTop+reader.clientHeight>=reader.scrollHeight-1});
          }
        }
      } finally {
        dialogueLog.splice(count);
        historyPos = original;
        renderHistoryEntry();
      }
      return samples;
    });
    for (const sample of samples) assert.ok(Math.abs(sample.anchor-.61)<.002,'reading starts at 61% of the stage');
    for (const i of [0, 2]) {
      assert.ok(Math.abs(samples[i].textTop-samples[i+1].textTop)<1,'line length must not move the first line');
      assert.ok(samples[i+1].scroll>0 && samples[i+1].atEnd,'the last line can still be read');
    }
  });
  await check(ctx, 'Hogwarts spellbook, first lesson and magic-only state save', async () => {
    await drainDialogue(page);
    // Spellbook is now tested independently after the cinematic art fixture.
    // This keeps the first canonical scene and model art checks unchanged.
    const magicLoaded=await page.evaluate(() => ({
      exists:!!window.PandoraHogwartsMagic,subjectCount:PandoraHogwartsMagic.SUBJECTS.length,
      spellCount:PandoraHogwartsMagic.SPELLS.length,study:gameState.hogwarts.magic
    }));
    assert.equal(magicLoaded.exists,true);
    assert.equal(magicLoaded.subjectCount,14);
    assert.equal(magicLoaded.spellCount,51);
    assert.equal(magicLoaded.study.schemaVersion,1);
    await chooseHogwartsMenu(page,'마법 도감');
    await drainDialogue(page);
    await page.waitForFunction(() => !window._inputRequest && !sendBtn.disabled);
    await page.locator('#choiceBox .choice-btn').filter({hasText:'마법 수업'}).first().click();
    await waitForStoryChoice(page,'마법 연습 — 지팡이 빛');
    await page.locator('#choiceBox .choice-btn').filter({hasText:'마법 연습 — 지팡이 빛'}).first().click();
    await page.waitForFunction(() => (gameState?.hogwarts?.magic?.spells?.lumos?.xp||0)>0);
    await drainDialogue(page);
    const firstNight=await page.evaluate(() => ({
      xp:gameState.hogwarts.magic.spells.lumos?.xp||0,
      date:gameState.hogwarts.date,
      last:dialogueText.textContent
    }));
    assert.equal(firstNight.date,'1991-09-03');
    assert(firstNight.xp>0,'spell lesson after school begins must record practice');
    await page.locator('#choiceBox .choice-btn').filter({hasText:'마법 메뉴 닫기'}).first().click();
    await drainDialogue(page);
  });
  await check(ctx, 'Hogwarts prodigy profile loaded in both desktop and mobile engine', async () => {
    const result=await page.evaluate(()=>{
      const M=window.PandoraHogwartsMagic,P=window.PandoraHogwartsProfile;
      const state=M.createState('1991-09-01');
      const desc='나는 호그와트 역사상 가장 뛰어난 마법적 재능을 가진 천재다. 어둠의 마법에 천부적인 소질이 있다. 하지만 능력을 숨긴다.';
      const profile=P.configure(state,desc,{spells:M.SPELLS,worldMode:'canon_centered'});
      const blocked=M.cast(state,'crucio',{date:'1991-09-03'});
      const learned=M.lesson(state,'accio',{date:'1991-09-03',location:'호그와트 도서관',
        selfStudy:true,studyMethod:'book'});
      const known=state.profile.knownBy;
      const parsed=P.parseSetup(desc,'신입생');
      const serialized=JSON.parse(JSON.stringify(state));
      return {exists:!!P, aptitude:profile.aptitude.general,dark:profile.aptitude.dark,
        conceal:profile.concealAbilities,world:profile.worldMode,
        blocked:blocked.ok,learned:learned.ok,known:Object.keys(known).length,
        parsed:parsed.description,restore:P.ensure(serialized).aptitude.general};
    });
    assert.equal(result.exists,true);
    assert.equal(result.aptitude,100);
    assert.equal(result.dark,100);
    assert.equal(result.conceal,true);
    assert.equal(result.world,'canon_centered');
    assert.equal(result.blocked,false);
    assert.equal(result.learned,true);
    assert.equal(result.known,0);
    assert.match(result.parsed,/호그와트 역사상/);
    assert.equal(result.restore,100);
  });
  await check(ctx, 'Hogwarts rapid background updates reject stale crossfade callbacks', async()=>{
    await page.evaluate(()=>{setBg('corridor');setBg('great_hall');});
    await page.waitForTimeout(1200);
    const bg=await page.evaluate(()=>({
      key:currentBgFile,actual:bgLayer.style.backgroundImage
    }));
    assert.equal(bg.key,'great_hall','scene state must retain final destination');
    assert.match(bg.actual,/great_hall_portrait\.webp/,
      'stale image preload/fade must never overwrite the latest background');
  });
  await check(ctx, 'Hogwarts roleplay sleep advances the saved date without a scene control', async () => {
    const before = await page.evaluate(() => gameState.hogwarts.date);
    await enterText(page,'내일은 무슨 수업이야?');
    await drainDialogue(page);
    assert.equal(await page.evaluate(() => gameState.hogwarts.date),before,'a future plan keeps the current date');
    await enterText(page,'(침실에서 잠을 잔다.)');
    await drainDialogue(page);
    assert.deepEqual(await page.evaluate(() => ({date:gameState.hogwarts.date,
      slot:gameState.hogwarts.slot,active:gameState.hogwarts.world.active})),
      {date:'1991-09-04',slot:0,active:null});
    await flushLocalSave(page);
    assert.equal(await page.evaluate(() => JSON.parse(bulkGet(saveKeyFor(STORY.id))).gameState.hogwarts.date),
      '1991-09-04');
  });
  await check(ctx, 'Afternoon class dismissal keeps the banner, saved clock and next turn in sync',async()=>{
    await enterText(page,'플리트윅 교수의 오후 수업을 마친다.');
    await drainDialogue(page);
    await page.waitForFunction(()=>gameHistory.at(-1)?._stateExtract?.status==='applied' &&
      document.querySelector('#choiceBox')?.textContent.includes('교실을 나선다'));
    assert.match(await page.locator('#sceneBanner').textContent(),/9월 4일 오후/);
    await flushLocalSave(page);
    const saved=await page.evaluate(()=>JSON.parse(bulkGet(saveKeyFor(STORY.id))));
    assert.equal(saved.gameState.hogwarts.date,'1991-09-04');
    assert.equal(saved.gameState.hogwarts.slot,1);
    const answer=JSON.parse(saved.gameHistory.at(-1).content);
    assert.match(answer.time,/9월 4일 오후/);
    assert.equal(answer.state_update.hogwarts.time,undefined);
    assert.deepEqual(answer.dialogue.map(line=>line.char_id),['flitwick']);
    assert.deepEqual(answer.dialogue[0].onstage,['flitwick']);
    assert.equal(answer.narration.trim(),'오후 마법 수업이 끝났다. 학생들이 양피지를 챙긴다.');
    const log=await page.evaluate(()=>dialogueLog.slice(-8).map(line=>line.text).join(' '));
    assert.doesNotMatch(log,/우드가 교실|나도 이 수업/);
    assert.match(log,/다음 수업에 뵙죠/);
  });
}

async function hogwartsDatedDawnCheck(ctx) {
  const {page}=ctx;
  await check(ctx,'Hogwarts commits the reported weekday dawn and repairs a stalled saved clock on reload',async()=>{
    await page.locator('[onclick="openStoryDetail(\'hogwarts\')"]:visible').first().click();
    await page.locator('#detailNewBtn').click();
    await waitForStoryChoice(page,'스토리 모드');
    await page.locator('#choiceBox .choice-btn').filter({hasText:'스토리 모드'}).click();
    await page.waitForFunction(()=>window._startPhase==='setup');
    await page.evaluate(()=>{
      const save=JSON.parse(JSON.stringify(currentSavePayload()));
      const hp=save.gameState.hogwarts;
      Object.assign(hp,{date:'1991-09-25',slot:3,house:'그리핀도르',world:PandoraHogwartsWorld.createState(),
        scene:PandoraHogwartsScenes.createState()});
      hp.scene.arrivalCompleted=true;
      hp.scene.lastLocation='gryffindor_dormitory';
      save.startPhase='playing';
      save.lastBg='gryffindor_dormitory';
      save.gameState.location='그리핀도르 침실';
      save.gameState.event=null;
      save.gameHistory=[];
      save.dialogueLog=[];
      restoreAndReplay(save,false);
    });
    assert.match(await page.locator('#sceneBanner').textContent(),/9월 25일 밤/);
    await enterText(page,'침실의 밤을 보내고 눈을 뜬다.');
    await drainDialogue(page);
    await page.waitForFunction(()=>gameHistory.at(-1)?._stateExtract?.status==='applied');
    assert.match(await page.locator('#sceneBanner').textContent(),/9월 26일 아침/);
    await flushLocalSave(page);
    const day=await page.evaluate(()=>{
      const save=JSON.parse(bulkGet(saveKeyFor(STORY.id)));
      const committed=save.gameState.hogwarts.date;
      Object.assign(save.gameState.hogwarts,{date:'1991-09-25',slot:3});
      restoreAndReplay(save,false);
      return committed;
    });
    assert.equal(day,'1991-09-26');
    await drainDialogue(page);
    assert.match(await page.locator('#sceneBanner').textContent(),/9월 26일 아침/);
    await page.evaluate(()=>historyBack());
    assert.match(await page.locator('#sceneBanner').textContent(),/현재 플레이 · 1991년 9월 26일 아침/);
    await page.evaluate(()=>exitHistory());
    assert.doesNotMatch(await page.locator('#sceneBanner').textContent(),/현재 플레이/);
    assert.equal(await page.evaluate(()=>gameState.hogwarts.date),'1991-09-26');
  });
}

async function hogwartsSlotBackgroundCheck(ctx) {
  const {page, context} = ctx;
  await check(ctx, 'Hogwarts slot one restores its recorded room and preserves the slot', async () => {
    const raw = await page.evaluate(() => {
      const save = JSON.parse(JSON.stringify(currentSavePayload()));
      const room = 'slytherin_common_room';
      save.gameState.hogwarts.house = '슬리데린';
      save.gameState.hogwarts.scene.lastLocation = 'corridor';
      save.gameState.hogwarts.visuals = {version:1, background:room, outfits:{}, cg:null};
      save.lastBg = room;
      save.gameHistory = [{role:'assistant', content:JSON.stringify({
        background:'unregistered_room', narration:'자리에 앉는다.', dialogue:[], choices:['주위를 살핀다']
      })}];
      const raw = JSON.stringify(save);
      if (!bulkSetSilent(slotKey(1), raw)) throw new Error('Test slot could not be saved');
      setBgFile('great_hall');
      toggleSlots();
      return raw;
    });
    await page.locator('#slotList .slot-item').first().getByRole('button',{name:'불러오기', exact:true}).click();
    await page.waitForFunction(() => currentBgFile==='slytherin_common_room' &&
      bgLayer.style.backgroundImage.includes('/slytherin_common_room_portrait.webp'), null, {timeout:4500});
    await drainDialogue(page);
    assert.deepEqual(await page.evaluate(() => [lastBg,gameState.hogwarts.scene.lastLocation,bulkGet(slotKey(1))]),
      ['slytherin_common_room','corridor',raw]);
  });

  await check(ctx,'Hogwarts slot two resumes the class in the afternoon without rewriting the original slot',async()=>{
    const original=await page.evaluate(()=>{
      const save=JSON.parse(JSON.stringify(currentSavePayload()));
      Object.assign(save.gameState.hogwarts,{date:'1991-09-05',slot:0});
      save.gameState.time=PandoraHogwartsTime.display(save.gameState.hogwarts);
      const before=JSON.parse(JSON.stringify(save.gameState));
      Object.assign(before.hogwarts,{date:'1991-09-04',slot:1});
      before.time=PandoraHogwartsTime.display(before.hogwarts);
      const lesson={narration:'마법 수업이 끝났다.',dialogue:[{speaker:'필리우스 플리트윅',char_id:'flitwick',text:'다음 수업에 뵙죠!'}],
        choices:['교실을 나선다.'],state_update:{hogwarts:{time:{days:1,value:'1991-09-05 아침',evidence:'다음 수업에 뵙죠!'}}}};
      save.gameHistory=[{role:'assistant',content:JSON.stringify({narration:'교수가 교탁에 선다.',dialogue:[]})},
        {role:'user',content:'교재를 덮는다.'},{role:'assistant',_turnBefore:{state:before},content:JSON.stringify(lesson)}];
      save.dialogueLog=[];save.turnCount=19;
      const raw=JSON.stringify(save);
      if(!bulkSetSilent(slotKey(2),raw))throw Error('Slot two fixture was not stored');
      toggleSlots();return raw;
    });
    const row=page.locator('#slotList .slot-item').nth(1);
    await row.getByRole('button',{name:'9월 5일 오후로 이어가기'}).click();
    await drainDialogue(page);
    assert.match(await page.locator('#sceneBanner').textContent(),/9월 5일 오후/);
    await flushLocalSave(page);
    const resumed=await page.evaluate(()=>JSON.parse(bulkGet(saveKeyFor(STORY.id))));
    assert.equal(resumed.turnCount,19);
    assert.equal(resumed.gameState.hogwarts.slot,1);
    const last=JSON.parse(resumed.gameHistory.at(-1).content);
    assert.equal(last.dialogue[0].text,'다음 수업에 뵙죠!');
    assert.deepEqual(last.choices,['교실을 나선다.']);
    await page.evaluate(()=>toggleSlots());
    await row.getByRole('button',{name:'9월 4일 오후 · 마지막 입력 직전'}).click();
    await drainDialogue(page);
    assert.match(await page.locator('#sceneBanner').textContent(),/9월 4일 오후/);
    assert.deepEqual(await page.evaluate(()=>[turnCount,gameHistory.length,bulkGet(slotKey(2))]),[18,1,original]);
  });

  await check(ctx, 'Hogwarts falls back to the same location when a portrait background fails', async () => {
    const portrait = '**/sd_samples/backgrounds/hogwarts/library_portrait.webp';
    const abort = route => route.abort('failed');
    await context.route(portrait, abort);
    try {
      await page.evaluate(() => setBg('library'));
      await page.waitForFunction(() => currentBgFile==='library' &&
        bgLayer.style.backgroundImage.includes('/library.webp'), null, {timeout:4500});
    } finally { await context.unroute(portrait, abort); }
  });
  await check(ctx, 'Hogwarts loads the corrected Crabbe dessert illustration', async () => {
    await page.evaluate(() => showEventCG('crabbe/together'));
    await page.waitForFunction(() => {
      const image = document.getElementById('eventCG');
      return image.complete && image.naturalWidth > 0 &&
        image.getAttribute('src')==='sd_samples/cg/hogwarts/crabbe/together_v5.webp';
    }, null, {timeout:4500});
    await page.evaluate(() => hideEventCG());
  });
}

async function hogwartsSchoolYearCheck(ctx) {
  const {page}=ctx;

  await check(ctx,'Hogwarts restores a committed stammered house award once',async()=>{
    await page.evaluate(()=>{
      const save=JSON.parse(JSON.stringify(currentSavePayload()));
      const hp=save.gameState.hogwarts;
      Object.assign(hp,{date:'1991-09-25',slot:1,house:'그리핀도르',scene:PandoraHogwartsScenes.createState(),
        world:PandoraHogwartsWorld.createState(),canon:null});
      save.playerName='김형조';save.gameState.name='김형조';save.turnCount=20;
      save.gameState.time=PandoraHogwartsTime.display(hp);
      save.gameState.location='교실';save.gameState.event=null;save.lastBg='classroom';
      const reply={background:'classroom',state_update:{},choices:['교실을 돌아본다.'],
        dialogue:[{speaker:'퀴리너스 퀴렐',text:'김형조 군. 정확한…… 이해입니다. 그리핀도르에 5점을……'},
          {speaker:'퀴리너스 퀴렐',text:'주겠습니다……'}]};
      save.gameHistory=[{role:'user',content:'수업에서 질문에 답한다.'},
        {role:'assistant',content:JSON.stringify(reply),_turnBefore:{state:{hogwarts:structuredClone(hp)}}}];
      save.dialogueLog=[];
      restoreAndReplay(save,false);
    });
    await drainDialogue(page);
    const points=()=>page.evaluate(()=>{
      const hp=gameState.hogwarts,board=PandoraHogwartsSchoolYear.scoreboard(hp);
      return [board.standings.find(row=>row.house==='그리핀도르').points,board.playerPoints,hp.world.houseAwards.length];
    });
    assert.deepEqual(await points(),[50,5,1]);
    await page.evaluate(()=>restoreAndReplay(JSON.parse(JSON.stringify(currentSavePayload())),false));
    await drainDialogue(page);
    assert.deepEqual(await points(),[50,5,1]);
  });

  await check(ctx,'Hogwarts legacy slot keeps ties through the cup, farewell, summer and next school year',async()=>{
    const original=await page.evaluate(()=>{
      const save=JSON.parse(JSON.stringify(currentSavePayload()));
      const hp=save.gameState.hogwarts;
      Object.assign(hp,{date:'1993-06-29',slot:1,house:'그리핀도르',scene:PandoraHogwartsScenes.createState(),
        world:PandoraHogwartsWorld.createState(),canon:null});
      hp.world.ties.padma=4;
      hp.scene.lastLocation='library';
      save.gameState.time=PandoraHogwartsTime.display(hp);
      save.gameState.location='도서관';save.gameState.event=null;
      save.lastBg='library';
      save.gameHistory=[{role:'assistant',content:JSON.stringify({background:'library',narration:'학년 마지막 수업을 마쳤다.',dialogue:[],choices:['주위를 살핀다']})}];
      save.dialogueLog=[];
      const raw=JSON.stringify(save);
      bulkSetSilent(slotKey(1),raw);toggleSlots();loadFromSlot(1);
      return raw;
    });
    await drainDialogue(page);
    await page.locator('#moreBtn').click();
    await page.getByRole('button',{name:'상태 보기',exact:true}).click();
    await page.locator('#tabHouse').click();
    const ranks=page.getByRole('list',{name:'기숙사 순위'});
    assert.equal(await ranks.locator('li').count(),4);
    assert.match(await ranks.innerText(),/그리핀도르.*내 기숙사/);
    await page.locator('#statusClose').click();
    await page.evaluate(()=>selectChoice('▶ 달력 이동 [year_return_3] 1993-09-01'));
    for(const [id,button] of [['year_awards_2','학년 마지막 작별'],
      ['year_farewell_2','여름 방학'],['year_summer_2','3학년 개학']]){
      await page.waitForFunction(id=>gameState.hogwarts.world.finished[id],id);
      await waitForStoryChoice(page,button);
      await page.locator('#choiceBox .choice-btn').filter({hasText:button}).click();
    }
    await page.waitForFunction(()=>gameState.hogwarts.world.finished.year_return_3);
    await waitForStoryChoice(page,'개학날 첫 장면을 이어간다');
    const resumed=await page.evaluate(()=>({
      clock:gameState.hogwarts.date,tie:gameState.hogwarts.world.ties.padma,
      background:currentBgFile,points:PandoraHogwartsSchoolYear.scoreboard(gameState.hogwarts).standings.map(row=>row.points),
      awards:gameState.hogwarts.world.decisions.filter(row=>row.id==='year_awards_2').length,
      original:bulkGet(slotKey(1))
    }));
    assert.deepEqual(resumed,{clock:'1993-09-01',tie:4,background:'platform_nine_three_quarters',points:[0,0,0,0],awards:1,original});
    await page.evaluate(()=>{toggleSlots();loadFromSlot(1);});
    await drainDialogue(page);
  });
}

async function hogwartsEncounterRecallCheck(ctx){
  const {page,net}=ctx;
  await check(ctx,'Hogwarts restores shared memories and marks unwitnessed actions from the older backlog',async()=>{
    await page.evaluate(()=>{
      const save=JSON.parse(JSON.stringify(currentSavePayload()));
      const hp=save.gameState.hogwarts;
      Object.assign(hp,{date:'1991-09-25',slot:1,house:'그리핀도르',scene:PandoraHogwartsScenes.createState(),
        world:PandoraHogwartsWorld.createState(),canon:null});
      const line={char_id:'malfoy',speaker:'드레이코 말포이',text:'과제는 가져왔어?',bgFile:'potions'};
      PandoraHogwartsWorld.commitSocialTurn(hp,'potions',{dialogue:[line]},'말포이에게 다가온다.',11,CHARACTERS);
      hp.scene.lastLocation='potions';hp.visuals={version:1,background:'potions',outfits:{},cg:null};
      save.gameState.location='지하 마법약 교실';save.gameState.time=PandoraHogwartsTime.display(hp);save.gameState.event=null;
      save.gameState.metChars={malfoy:{name:'드레이코 말포이',intimacy:10,relationship:'만남'}};
      save.lastBg='potions';save.turnCount=11;
      save.gameHistory=[{role:'assistant',content:JSON.stringify({background:'potions',dialogue:[line],choices:['과제를 건넨다.']})}];
      save.dialogueLog=[
        {isPlayer:true,bgFile:'library',text:'그 봉인 서류는 언제 보낼까?'},
        {char_id:'hermione',speaker:'헤르미온느',bgFile:'library',text:'서고의 봉인 서류를 내일 정오에 보내기로 약속하자.'},
        {isPlayer:true,bgFile:'corridor',text:'그거 이미 어제 보냈잖아.'},
        {char_id:'hermione',speaker:'헤르미온느',bgFile:'corridor',text:'맞아. 어제 부엉이로 보냈어.'},
        {...line,text:'과제는 지난번처럼 여기 두고 가.'},
        {char_id:null,speaker:'나레이터',text:'두 사람은 작별하기 전에 짧게 입을 맞췄다.',bgFile:'potions'},
        {isPlayer:true,bgFile:'potions',text:'혼자 응결액 정제를 시작한다.'},
        {speaker:'나레이터',bgFile:'potions',text:'빈 실습실에서 침묵의 응결액을 완성했다.',sprites:['malfoy']},
        {isPlayer:true,bgFile:'potions',text:'몰래 약병을 마호가니 장식장에 감춘다.'},
        {speaker:'나레이터',bgFile:'potions',text:'약병을 장식장 비밀 홈에 은닉했다.'},
        {isPlayer:true,bgFile:'potions',text:'며칠 뒤 교실로 들어간다.'},line];
      restoreAndReplay(save,false);
    });
    await drainDialogue(page);
    await enterText(page,'말포이, 과제를 가져왔어.');
    await page.waitForFunction(()=>gameHistory.at(-1)?.role==='assistant'&&gameHistory.at(-2)?.content.includes('과제를 가져왔어'));
    const messages=net.prompts.findLast(item=>item.kind==='main').messages;
    assert.match(messages[0].content,/650~900자.*하한 500자/);
    assert.match(messages[0].content,/마지막에 다른 표현으로 정리해 덧붙이지 않는다.*위 분량 기준을 따른다/);
    assert.doesNotMatch(messages[0].content,/공통 분량 하한은 적용하지 않는다/);
    const prompt=messages.at(-1).content;
    assert.match(prompt,/드레이코 말포이\(malfoy\).*짧게 입을 맞췄다/);
    assert.match(prompt,/신뢰·경계 수치 변화 기록 없음/);
    assert.match(prompt,/최근 약속의 이행 확인 \(GM 참고\)[\s\S]*어제 부엉이로 보냈어.*이행된 당시 계획/);
    const privateMemory=prompt.split('## 목격·전달이 확인되지 않은 플레이어 행동 (GM 참고)')[1];
    assert.ok(privateMemory,'the actual model request contains the witness boundary');
    assert.match(privateMemory,/정제를 시작한다.*침묵의 응결액을 완성했다/);
    assert.match(privateMemory,/마호가니 장식장에 감춘다.*은닉했다/);
    assert.match(privateMemory,/이전 대사의 질문·추측·근거 없는 단정/);
    assert.doesNotMatch(prompt,/유저 행동으로 쌓인 인상: 아직 초면/);
    await drainDialogue(page);
  });
}

async function hogwartsPickupCheck(ctx) {
  const {page}=ctx;
  await check(ctx,'Hogwarts schedules Fred’s spoken pickup and restores it from the latest saved answer',async()=>{
    await page.locator('[onclick="openStoryDetail(\'hogwarts\')"]:visible').first().click();
    await page.locator('#detailNewBtn').click();
    await waitForStoryChoice(page,'스토리 모드');
    await page.locator('#choiceBox .choice-btn').filter({hasText:'스토리 모드'}).click();
    await page.waitForFunction(()=>window._startPhase==='setup');
    await page.evaluate(()=>{
      const save=JSON.parse(JSON.stringify(currentSavePayload()));
      const hp=save.gameState.hogwarts;
      Object.assign(hp,{date:'1991-09-26',slot:1,house:'그리핀도르',world:PandoraHogwartsWorld.createState(),
        scene:PandoraHogwartsScenes.createState()});
      hp.scene.arrivalCompleted=true;
      save.startPhase='playing';
      save.lastBg='great_hall';
      save.gameHistory=[];save.dialogueLog=[];
      restoreAndReplay(save,false);
    });
    await enterText(page,'프레드, 그렇게 진행해.');
    await drainDialogue(page);
    await page.waitForFunction(()=>gameState.hogwarts.world.appointments?.length===1);
    await flushLocalSave(page);
    await page.evaluate(()=>{
      const save=JSON.parse(bulkGet(saveKeyFor(STORY.id)));
      if(save.gameState.hogwarts.world.appointments?.[0]?.actor!=='fred')throw new Error('pickup was not saved');
      delete save.gameState.hogwarts.world.appointments;
      restoreAndReplay(save,false);
    });
    await drainDialogue(page);
    await page.locator('#sceneBanner .hwOpen').click();
    const day=page.locator('#hwDays button[aria-label^="1991-09-26"]');
    assert.equal(await day.locator('.hwDots .meeting').count(),1);
    const detail=page.locator('#hwDateDetail');
    assert.match(await detail.innerText(),/약속 · 밤/);
    assert.match(await detail.innerText(),/복도 벽감 물건 수령 · 프레드 위즐리/);
    assert(await detail.getByRole('button',{name:/프레드 위즐리 일정으로 이동/}).isVisible());
  });
  await check(ctx,'Hogwarts calendar news opens only after public events and leaves game and calendar untouched',async()=>{
    assert.equal(await page.locator('#hwPress').isVisible(),false);
    await page.getByRole('button',{name:'달력 닫기'}).click();
    const before=await page.evaluate(()=>{
      const original=JSON.stringify(gameState.hogwarts);
      const hp=structuredClone(gameState.hogwarts);
      hp.date='1998-05-02';hp.world=PandoraHogwartsWorld.createState();
      hp.world.finished.battle_of_hogwarts={choice:'observe'};
      hp.canon=PandoraHogwartsBridge.sync(HOGWARTS_CANON_BUNDLE,null,hp.date,[]).state;
      PandoraHogwartsCalendar.open(hp,()=>'',()=>{throw new Error('reading moved time');});
      return original;
    });
    const press=page.locator('#hwPress'),story=page.locator('#hwPressPage');
    await press.click();
    await page.waitForFunction(()=>document.querySelector('#hwPressPage img')?.naturalWidth>0,null,{timeout:5000});
    assert.match(await story.innerText(),/드레이코.*살아.*고개를 끄덕/);
    assert.equal(await page.locator('#hwDays').isVisible(),false);
    assert.equal(await page.evaluate(()=>{const q=document.getElementById('hwCalendar');return q.scrollWidth<=q.clientWidth+1;}),true);
    await page.screenshot({path:path.join(ARTIFACTS,'news-'+(ctx.mobile?'mobile':'desktop')+'.png')});
    await story.getByRole('button',{name:/지난 소식/}).click();
    assert.match(await story.innerText(),/결혼식/);
    await press.click();
    assert.equal(await page.locator('#hwMonth').inputValue(),'1998-05');
    await page.getByRole('button',{name:'달력 닫기'}).click();
    assert.equal(await page.evaluate(()=>JSON.stringify(gameState.hogwarts)),before);
    await page.locator('#sceneBanner .hwOpen').click();
    assert.equal(await press.isVisible(),false);
    assert.equal(await story.innerText(),'');
  });
  await check(ctx,'Hogwarts calendar separates two accepted plans and labels a time still to be agreed',async()=>{
    await page.getByRole('button',{name:'달력 닫기'}).click();
    await enterText(page,'해리, 론, 주말에 시간 있어?');
    await drainDialogue(page);
    assert.equal(await page.evaluate(()=>gameState.hogwarts.world.appointments.length),1);
    await enterText(page,'해리, 좋아. 그때 보자.');
    await drainDialogue(page);
    assert.equal(await page.evaluate(()=>gameState.hogwarts.world.appointments.length),2);
    await enterText(page,'론, 좋아. 그때 보자.');
    await drainDialogue(page);
    assert.equal(await page.evaluate(()=>gameState.hogwarts.world.appointments.length),3);
    await flushLocalSave(page);
    await page.locator('#sceneBanner .hwOpen').click();
    await page.locator('#hwDays button[aria-label^="1991-09-27"]').click();
    const detail=page.locator('#hwDateDetail');
    assert.match(await detail.innerText(),/약속 · 시간 미정[\s\S]*도서관 약속 · 론 위즐리/);
    await page.locator('#hwDays button[aria-label^="1991-09-28"]').click();
    assert.match(await detail.innerText(),/약속 · 밤[\s\S]*천문탑 약속 · 해리 포터/);
    assert(await detail.getByRole('button',{name:/해리 포터 일정으로 이동/}).isVisible());
  });
}

async function hogwartsSocialCheck(ctx){
  const {page,net}=ctx;
  await check(ctx,'Hogwarts legacy slot keeps a library conversation, meets Padma before Halloween and restores the appointment',async()=>{
    await page.evaluate(()=>{
      const save=JSON.parse(JSON.stringify(currentSavePayload()));
      const hp=save.gameState.hogwarts;
      Object.assign(hp,{date:'1991-09-23',slot:1,house:'그리핀도르',scene:PandoraHogwartsScenes.createState(),world:PandoraHogwartsWorld.createState(),canon:null});
      hp.scene.lastLocation='library';hp.visuals={version:1,background:'library',outfits:{},cg:null};
      save.gameState.location='도서관';save.gameState.time=PandoraHogwartsTime.display(hp);save.gameState.event=null;
      save.gameState.metChars={padma:{location:'도서관'}};
      const line={speaker:'파드마 파틸',char_id:'padma',text:'참고서를 찾았어.',emotion:'normal'};
      save.lastBg='library';save.gameHistory=[{role:'assistant',content:JSON.stringify({background:'library',dialogue:[line]})}];
      delete hp.magic.seenClasses;
      save.dialogueLog=[{speaker:'미네르바 맥고나걸',char_id:'mcgonagall',text:'성냥을 바늘로 바꾸어 보세요.',bgFile:'classroom'},
        {...line,bgFile:'library',sprites:['padma']}];
      bulkSetSilent(slotKey(1),JSON.stringify(save));toggleSlots();loadFromSlot(1);
    });
    await drainDialogue(page);
    assert.equal(await page.evaluate(()=>gameState.hogwarts.date),'1991-09-23');
    assert.equal(await page.evaluate(()=>gameState.hogwarts.magic.seenClasses.transfiguration),true);
    assert.equal(await page.evaluate(()=>JSON.parse(bulkGet(slotKey(1))).gameState.hogwarts.magic.seenClasses),undefined);
    await chooseHogwartsMenu(page,'호그와트 달력');
    for(const [date,topic] of [['17','바늘귀를 내고 실을 통과시키기'],['24','휘어진 바늘을 원래 성냥으로 복원하기'],['26','자유활동']]){
      await page.locator('#hwDays button[aria-label^="1991-09-'+date+'"]').click();
      assert.ok((await page.locator('#hwDateDetail .hwLessons').innerText()).includes(topic));
    }
    await page.locator('#hwCalendar button[aria-label="달력 닫기"]').click();
    await page.evaluate(()=>{
      setBg('hogwarts_courtyard');gameState.location='안뜰';
      const cfg=JSON.parse(localStorage.getItem('vn_cfg'));
      delete cfg.splitPipe;
      localStorage.setItem('vn_cfg',JSON.stringify(cfg));
    });
    assert.equal(await page.evaluate(()=>splitPipeOn()),false);
    const promptStart=net.prompts.length;
    await enterText(page,'안뜰에서 도서관으로 간다.');
    await page.waitForFunction(()=>currentBgFile==='library');
    await drainDialogue(page);
    const arrival=net.prompts.findLast(p=>p.kind==='main').messages.map(m=>m.content).join('\n');
    assert.match(arrival,/실제 장면 기록에 이미 나온 수업: 변신술/);
    assert.match(arrival,/마법 주문학 6차시/);
    assert.match(arrival,/9월 24일 화요일 아침 변신술 \/ 오후 약초학/);
    assert.match(arrival,/드레이코 말포이\(malfoy\).*딸인 성인 여성/);
    assert.match(await page.locator('#choiceBox').innerText(),/말포이 아가씨에게 책을 건넨다/);
    assert.equal(await page.evaluate(()=>dialogueLog.some(line=>line.text.includes('드레이코 말포이, 그녀는 책장을 넘긴다.'))),true);
    assert.deepEqual(net.prompts.slice(promptStart).map(p=>p.kind),['main']);
    assert.equal(await page.evaluate(()=>pendingStateExtractEntry()),null);
    const roster=arrival.split('char_id=null:\n')[1].split('\n\n')[0];
    const actual=roster.split('\n').flatMap(line=>{
      const separator=line.indexOf(': ');
      return line.slice(separator+2).split(', ').map(member=>[member,line.slice(0,separator)]);
    });
    const expected=await page.evaluate(()=>Object.entries(CHARACTERS).map(([id,c])=>[id+'='+c.name,c.role||'역할 미정']));
    assert.deepEqual(actual.sort(),expected.sort());
    const scheduleTurn=await page.evaluate(()=>({
      history:JSON.parse(gameHistory.at(-1).content).dialogue.map(line=>line.text).join(' '),
      visible:dialogueLog.filter(line=>line.char_id==='hermione').map(line=>line.text).join(' '),
      date:gameState.hogwarts.date
    }));
    for(const text of [scheduleTurn.history,scheduleTurn.visible]){
      assert.match(text,/9월 24일 화요일 오전에는 변신술 수업이 있어/);
      assert.match(text,/9월 25일 수요일에는 아침 마법의 역사, 오후 어둠의 마법 방어술 수업이 있어/);
      assert.doesNotMatch(text,/방어술은 내일|약초학이랑 천문학/);
    }
    assert.equal(scheduleTurn.date,'1991-09-23');
    assert.match(arrival,/고양이가 교수로 변하는 첫 시범과 자기소개를 다시 시작하지 않는다/);
    assert.match(arrival,/도착한 뒤에만 마주칠 수 있는 사람/);assert.match(arrival,/프레드 위즐리\(fred\)/);
    // Put Padma back at her table for the pre-social save/appointment path.
    await page.evaluate(()=>{toggleSlots();loadFromSlot(1);});
    await drainDialogue(page);
    await enterText(page,'파드마, 목요일 오후 도서관에서 그 책을 같이 볼래?');
    await page.waitForFunction(()=>gameState.hogwarts.world.appointments?.length===1);
    await drainDialogue(page);
    const main=net.prompts.findLast(p=>p.kind==='main').messages.map(m=>m.content).join('\n');
    assert.match(main,/주변에 먼저 와 있는 사람/);
    assert.doesNotMatch(main,/매 응답에 최소 1명의|여러 인물이 있으면 서로 주고받게 해서|매 턴 최소 하나는 주인공과 무관한 움직임/);
    await page.evaluate(async()=>{await saveToSlot(1);toggleSlots();loadFromSlot(1);});
    await drainDialogue(page);
    await page.locator('#sceneBanner .hwOpen').click();
    await page.locator('#hwDiary button').filter({hasText:'파드마 파틸'}).click();
    assert.match(await page.locator('#hwDateDetail').innerText(),/약속 · 오후/);
    await page.locator('#hwDateDetail').getByRole('button',{name:/파드마 파틸.*일정으로 이동/}).click();
    await page.waitForFunction(()=>gameState.hogwarts.date==='1991-09-26');
    await drainDialogue(page);
    await page.waitForFunction(()=>gameState.hogwarts.world.active?.id.startsWith('meeting_'));
    await drainDialogue(page);
    const meeting=net.prompts.findLast(p=>p.kind==='main').messages.map(m=>m.content).join('\n');
    assert.match(meeting,/주변에 먼저 와 있는 사람/);assert.match(meeting,/파드마 파틸/);
    const continued=await page.evaluate(async()=>{await saveToSlot(1);toggleSlots();loadFromSlot(1);return gameState.hogwarts.world.active.id;});
    assert.match(continued,/^meeting_/);
  });
}

async function appUpdateChecks(ctx){
  const {page,context}=ctx;
  const loaded=await page.evaluate(()=>APP_BUILD);
  const fixture={loaded,latest:loaded,status:200,etag:'"same-content"'};
  await context.route('**/app-build.json?*',route=>route.fulfill({status:fixture.status,
    contentType:'application/json',headers:{ETag:fixture.etag},body:JSON.stringify({build:fixture.latest})}));
  await context.route('**/novel.html*',async route=>{
    const response=await route.fetch();
    const body=(await response.text()).replace(/(<meta name="pandora-build" content=")[a-f0-9]{64}(">)/,
      (_match,before,after)=>before+fixture.loaded+after);
    await route.fulfill({response,body});
  });
  await check(ctx,'same loaded app ignores compressed ETags, resume and failed update checks',async()=>{
    const before=page.url();
    for(const etag of ['"same-content"','W/"same-content"','"new-deploy-identical-code"']){
      fixture.etag=etag;
      assert.equal(await page.evaluate(()=>checkAppUpdate()),false);
      assert.equal(await page.locator('#appUpdateBanner').count(),0);
    }
    const checked=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/app-build.json'));
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
    await checked;
    assert.equal(page.url(),before,'same-version bfcache resume must not replace the page');
    fixture.status=503;
    assert.equal(await page.evaluate(()=>checkAppUpdate()),false);
    fixture.status=200;
    assert.equal(await page.evaluate(()=>checkAppUpdate()),false);
    assert.equal(await page.locator('#appUpdateBanner').count(),0);
  });
  await check(ctx,'new code on a cached first load shows one readable dismissible update banner',async()=>{
    fixture.latest='b'.repeat(64);
    assert.equal(await page.evaluate(()=>checkAppUpdate()),true);
    await page.evaluate(()=>checkAppUpdate());
    assert.equal(await page.locator('#appUpdateBanner').count(),1);
    await page.getByRole('button',{name:'갱신 알림 닫기'}).click();
    await page.evaluate(()=>checkAppUpdate());
    assert.equal(await page.locator('#appUpdateBanner').count(),0);
    fixture.latest='c'.repeat(64);
    await page.evaluate(()=>checkAppUpdate());
    const viewport=page.viewportSize();
    await page.setViewportSize({width:320,height:viewport.height});
    const banner=await page.locator('#appUpdateBanner').boundingBox();
    const button=page.locator('#appUpdateBanner').getByRole('button',{name:'갱신',exact:true});
    assert(banner.x>=8&&banner.x+banner.width<=312,'banner must fit a narrow phone');
    assert.equal(await button.evaluate(e=>getComputedStyle(e).whiteSpace),'nowrap');
    const bounds=await button.boundingBox();assert(bounds.width>bounds.height,'갱신 must remain one horizontal label');
    await page.setViewportSize(viewport);
    await page.screenshot({path:path.join(ARTIFACTS,'app-update-banner-'+(ctx.mobile?'mobile':'desktop')+'.jpg'),type:'jpeg',quality:100});
  });
  await check(ctx,'actual update navigation preserves the local career and does not repeat the banner',async()=>{
    await page.evaluate(()=>autoSave());await flushLocalSave(page);
    const snapshot=()=>page.evaluate(()=>({name:playerName,desc:playerDesc,date:gameState.hogwarts.date,
      house:gameState.hogwarts.house,profile:gameState.hogwarts.magic.profile,turns:turnCount,
      summary:storySummary,gold:gameState.gold,model:OPENROUTER_MODEL,free:FREE_TEST_MODE}));
    const before=await snapshot(),mainCalls=ctx.net.calls.filter(c=>c.kind==='main').length,url=page.url();
    fixture.loaded=fixture.latest;
    await Promise.all([page.waitForURL(next=>next.href!==url),
      page.locator('#appUpdateBanner').getByRole('button',{name:'갱신',exact:true}).click()]);
    await page.waitForFunction(()=>document.getElementById('mainScreen')?.style.display==='flex');
    assert.equal(await page.evaluate(()=>APP_BUILD),fixture.latest);
    assert.equal(await page.evaluate(()=>checkAppUpdate()),false);
    assert.equal(await page.locator('#appUpdateBanner').count(),0);
    await page.locator('#libraryHeader').waitFor({state:'visible'});
    await page.locator('[onclick="openStoryDetail(\'hogwarts\')"]:visible').first().click();
    await page.locator('#detailContinueBtn').click();await drainDialogue(page);
    assert.deepEqual(await snapshot(),before,'refresh must keep character, progress, ability and connection preferences');
    assert.equal(ctx.net.calls.filter(c=>c.kind==='main').length,mainCalls,'restoring an update must not request a new AI scene');
    await page.evaluate(()=>checkAppUpdate());
    assert.equal(await page.locator('#appUpdateBanner').count(),0);
    await page.screenshot({path:path.join(ARTIFACTS,'app-update-restored-'+(ctx.mobile?'mobile':'desktop')+'.jpg'),type:'jpeg',quality:100});
  });
}

async function hogwartsLooksCheck(ctx){
  const {page}=ctx;
  await check(ctx,'Hogwarts Yule costumes keep their look across emotions and recorded speakers',async()=>{
    await page.evaluate(()=>{
      gameState.hogwarts.world=PandoraHogwartsWorld.createState();
      gameState.hogwarts.date='1994-12-25';gameState.hogwarts.slot=2;
      window._looksRespond=data=>{
        document.querySelectorAll('#choiceBox').forEach(e=>e.remove());
        inputMode=false;inputBar.style.display='none';waitingForTap=false;
        const reply={narration:'',choices:null,state_update:null,cg:null,...data};
        gameHistory.push({role:'assistant',content:JSON.stringify(reply)});
        processResponse(reply,(reply.dialogue||[]).map(d=>d.char_id));
      };
      window._looksRespond({background:'ballroom',dialogue:['hermione','harry','parvati','padma','cho','ron','fred'].map(id=>({
        char_id:id,speaker:CHARACTERS[id].name,emotion:'angry',text:CHARACTERS[id].name+'의 무도회 대사.'
      }))});
    });
    await drainDialogue(page);
    const recorded=await page.evaluate(()=>['hermione','harry','parvati','padma','cho','ron','fred'].map(id=>{
      const row=dialogueLog.findLast(d=>d.char_id===id&&d.text.endsWith('의 무도회 대사.'));
      return {id,outfit:row?.looks?.[id],sprite:PandoraHogwartsLooks.sprite(CHARACTERS[id],'angry',row?.looks?.[id])};
    }));
    for(const row of recorded){assert.equal(row.outfit,'yule');assert.match(row.sprite,new RegExp('/'+row.id+'/outfits/yule/'));}
    assert.match(recorded.find(row=>row.id==='ron').sprite,/ron\/outfits\/yule\/1_neutral_v2\.webp$/);
    await page.evaluate(()=>{
      historyBack();
      while(historyPos>0&&dialogueLog[historyPos].char_id!=='harry')historyBack();
    });
    await page.waitForFunction(()=>document.getElementById('sprite_harry')?.complete&&
      document.getElementById('sprite_harry')?.naturalWidth>0);
    assert.equal(await page.locator('#sprite_harry').getAttribute('src'),recorded.find(row=>row.id==='harry').sprite);
    await page.screenshot({path:path.join(ARTIFACTS,'hogwarts-harry-yule-'+(ctx.mobile?'mobile':'desktop')+'.jpg'),type:'jpeg',quality:100});
    await page.evaluate(()=>{
      while(historyPos>0&&dialogueLog[historyPos].char_id!=='hermione')historyBack();
    });
    await page.waitForFunction(()=>document.getElementById('sprite_hermione')?.complete&&
      document.getElementById('sprite_hermione')?.naturalWidth>0);
    assert.match(await page.locator('#sprite_hermione').getAttribute('src'),/hermione\/outfits\/yule\/1_neutral_v1\.webp$/);
    await page.screenshot({path:path.join(ARTIFACTS,'hogwarts-yule-'+(ctx.mobile?'mobile':'desktop')+'.jpg'),type:'jpeg',quality:100});
    await page.evaluate(()=>exitHistory());
  });
  await check(ctx,'Hogwarts streaming never shows a player dance CG for an NPC partner',async()=>{
    await page.evaluate(()=>{
      window._looksCGCalls=[];window._looksOriginalCG=showEventCG;
      showEventCG=name=>{window._looksCGCalls.push(name);return window._looksOriginalCG(name);};
    });
    await enterText(page,'[의상 검증] 헤르미온느가 크룸과 춤춘다.');
    await drainDialogue(page);
    assert.deepEqual(await page.evaluate(()=>window._looksCGCalls),[],
      'even a transient streamed CG call must wait for partner validation');
    assert.equal(await page.evaluate(()=>currentCG),null);
    await enterText(page,'[의상 검증] 서로 동의하고 헤르미온느와 춤춘다.');
    await drainDialogue(page);
    await page.waitForFunction(()=>currentCG==='hermione/dance'&&document.getElementById('eventCG').naturalHeight>
      document.getElementById('eventCG').naturalWidth&&document.getElementById('eventCG').naturalWidth>0);
    assert.match(await page.locator('#eventCG').getAttribute('src'),/^sd_samples\/cg\/hogwarts\/hermione\/dance_v1\.webp$/);
    assert.equal(await page.locator('#eventCG').evaluate(e=>getComputedStyle(e).objectFit),'contain');
    const prompt=ctx.net.prompts.findLast(call=>call.kind==='main');
    assert(prompt.messages.some(m=>m.content.includes('cgPartner="player"')));
    await page.evaluate(()=>{showEventCG=window._looksOriginalCG;delete window._looksOriginalCG;});
    await page.screenshot({path:path.join(ARTIFACTS,'hogwarts-player-dance-'+(ctx.mobile?'mobile':'desktop')+'.jpg'),type:'jpeg',quality:100});
  });
  await check(ctx,'Hogwarts saves and reloads the gown and player CG without resetting the career',async()=>{
    await flushLocalSave(page);
    const before=await page.evaluate(()=>({name:playerName,date:gameState.hogwarts.date,house:gameState.hogwarts.house,
      profile:gameState.hogwarts.magic.profile,visuals:gameState.hogwarts.visuals}));
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.getElementById('mainScreen')?.style.display==='flex');
    await page.locator('#libraryHeader').waitFor({state:'visible'});
    await page.locator('[onclick="openStoryDetail(\'hogwarts\')"]:visible').first().click();
    await page.locator('#detailContinueBtn').click();
    await drainDialogue(page);
    const after=await page.evaluate(()=>({name:playerName,date:gameState.hogwarts.date,house:gameState.hogwarts.house,
      profile:gameState.hogwarts.magic.profile,visuals:gameState.hogwarts.visuals}));
    assert.deepEqual(after,before);
    assert.equal(await page.evaluate(()=>currentCG),'hermione/dance');
    assert.match(await page.locator('#sprite_hermione').getAttribute('src'),/\/outfits\/yule\//);
    await page.evaluate(()=>{
      const reply={background:'library',cg:'hermione/together',narration:'',choices:null,state_update:null,
        visuals:{cgPartner:'player'},
        dialogue:[{char_id:'hermione',speaker:'헤르미온느',text:'책은 여기 있어.',emotion:'normal'}]};
      document.querySelectorAll('#choiceBox').forEach(e=>e.remove());
      inputMode=false;inputBar.style.display='none';waitingForTap=false;
      gameHistory.push({role:'assistant',content:JSON.stringify(reply)});processResponse(reply,['hermione']);
    });
    await drainDialogue(page);
    await page.evaluate(()=>{
      historyBack();
      while(historyPos>0&&dialogueLog[historyPos].cg!=='hermione/dance')historyBack();
    });
    assert.equal(await page.evaluate(()=>currentCG),'hermione/dance');
    assert.match(await page.locator('#sprite_hermione').getAttribute('src'),/\/outfits\/yule\//);
    await page.evaluate(()=>exitHistory());
    assert.equal(await page.evaluate(()=>currentCG),'hermione/together');
    await page.waitForFunction(()=>document.getElementById('eventCG').naturalWidth>0);
    assert.match(await page.locator('#eventCG').getAttribute('src'),/hermione\/together_v1\.webp$/);
    assert.match(await page.locator('#sprite_hermione').getAttribute('src'),/\/2d\/1_neutral_v2\.webp$/);
  });
  await check(ctx,'Hogwarts Quidditch participants and spectators keep distinct clothes and flight history',async()=>{
    for(const [id,version] of [['ron','v2'],['george','v1'],['harry','v1']]){
      await page.evaluate(id=>{
        const reply={background:'quidditch',cg:id+'/flying',narration:'',choices:null,state_update:null,
          visuals:{outfits:{[id]:'quidditch'},action:'flying'},dialogue:[
            {char_id:'hermione',speaker:'헤르미온느',text:'난 관중석에서 볼게.'},
            {char_id:id,speaker:CHARACTERS[id].name,text:'빗자루를 타고 올라갈게.',emotion:'angry'}]};
        document.querySelectorAll('#choiceBox').forEach(e=>e.remove());
        inputMode=false;inputBar.style.display='none';waitingForTap=false;
        gameHistory.push({role:'assistant',content:JSON.stringify(reply)});processResponse(reply,['hermione',id]);
      },id);
      await drainDialogue(page);
      await page.waitForFunction(id=>document.getElementById('eventCG').naturalWidth>0&&currentCG===id+'/flying',id);
      assert.equal(await page.locator('#sprite_'+id).getAttribute('src'),
        'sd_samples/characters/hogwarts/'+id+'/outfits/quidditch/1_neutral_'+version+'.webp');
      assert.match(await page.locator('#sprite_hermione').getAttribute('src'),/hermione\/2d\//);
      assert.equal(await page.evaluate(id=>dialogueLog.findLast(d=>d.char_id===id).cg,id),id+'/flying');
      assert.equal(await page.locator('#eventCG').getAttribute('src'),'sd_samples/cg/hogwarts/'+id+'/flying_'+version+'.webp');
      await page.waitForFunction(()=>getComputedStyle(document.getElementById('eventCG')).opacity==='1');
      await page.screenshot({path:path.join(ARTIFACTS,'hogwarts-'+id+'-flight-'+(ctx.mobile?'mobile':'desktop')+'.jpg'),type:'jpeg',quality:100});
    }
  });
  await check(ctx,'Hogwarts Malfoy, Crabbe, Goyle, Lavender, Luna and Romilda use their individual dance CG and matching gown',async()=>{
    for(const id of ['malfoy','crabbe','goyle','lavender','luna','romilda']){
      await page.evaluate(id=>{
        const text={malfoy:'발은 밟지 마. 이번 곡은 내가 고를 테니까.',crabbe:'손 들어 봐. 이번엔 내가 돈다!',goyle:'응. 박자 맞춰 볼게.',
          lavender:'이 음악 좋지? 한 바퀴 더 돌자!',luna:'발이 가는 대로 가 봐. 음악도 길을 찾을 거야.',
          romilda:'자, 이번엔 내가 돌게. 손 들어 봐!'}[id];
        const reply={background:'ballroom',cg:id+'/dance',narration:'',state_update:null,
          choices:['(음악에 맞춰 춤을 춘다)','(천천히 이야기를 나눈다)'],
          visuals:{outfits:{[id]:'yule'},cgPartner:'player'},
          dialogue:[{char_id:id,speaker:CHARACTERS[id].name,text,emotion:'smile'}]};
        document.querySelectorAll('#choiceBox').forEach(e=>e.remove());
        inputMode=false;inputBar.style.display='none';waitingForTap=false;
        gameHistory.push({role:'assistant',content:JSON.stringify(reply)});processResponse(reply,[id]);
      },id);
      await drainDialogue(page);
      await page.waitForFunction(id=>currentCG===id+'/dance'&&document.getElementById('eventCG').complete&&document.getElementById('eventCG').naturalWidth>0,id);
      await page.waitForFunction(()=>getComputedStyle(document.getElementById('eventCG')).opacity==='1');
      assert.equal(await page.locator('#choiceBox').count(),1);
      assert.match(await page.locator('#eventCG').getAttribute('src'),new RegExp('/'+id+'/dance_'+(id==='crabbe'||id==='goyle'?'v4':'v1')+'\\.webp$'));
      const gown=await page.evaluate(id=>CHARACTERS[id].outfits.yule.normal,id);
      assert.equal(await page.locator('#sprite_'+id).getAttribute('src'),gown);
      if(id==='crabbe')assert.match(gown,/1_neutral_v5\.webp$/);
      if(id==='goyle')assert.match(gown,/1_neutral_v4\.webp$/);
      if(id==='lavender')assert.match(gown,/1_neutral_v2\.webp$/);
      assert.equal(await page.evaluate(()=>dialogueLog.findLast(d=>!d.isPlayer).cg),id+'/dance');
      if(['malfoy','crabbe','goyle','lavender','romilda'].includes(id))
        await page.screenshot({path:path.join(ARTIFACTS,'hogwarts-'+id+'-dance-'+(ctx.mobile?'mobile':'desktop')+'.jpg'),type:'jpeg',quality:100});
    }
  });
  await check(ctx,'Hogwarts typed scenes show the correct kiss CG or reaction sprite without provider CG metadata',async()=>{
    await page.evaluate(()=>{
      gameState.hogwarts.scene.lastLocation='gryffindor_dormitory';
      gameState.hogwarts.slot=1;
      setBg('gryffindor_dormitory');
    });
    for(const [input,expected,emotion] of [
      ['헤르미온느에게 칭찬을 건넨다.',null,'9_shy_v2'],
      ['둘만의 순간의 여운을 즐긴다.',null,'10_pleasure_v3'],
      ['헤르미온느의 입술에 입맞춘다.','pov_kiss'],
      ['헤르미온느의 뺨에 입맞춘다.',null],
      ['헤르미온느의 발등에 입맞춘다.','dorm_seated'],
    ]){
      await enterText(page,'[친밀 장면 검증] '+input);
      await drainDialogue(page);
      assert.equal(await page.evaluate(()=>currentCG),expected?'hermione/'+(expected==='pov_kiss'?'kiss_contact':expected):null,input);
      if(emotion){
        const sprite=page.locator('#sprite_hermione');
        assert.equal(await sprite.getAttribute('src'),'sd_samples/characters/hogwarts/hermione/2d/'+emotion+'.webp');
        const framing=await sprite.evaluate(async image=>{
          const neutral=new Image();
          neutral.src=CHARACTERS.hermione.img;
          await Promise.all([image.decode(),neutral.decode()]);
          return [[image.naturalWidth,image.naturalHeight],[neutral.naturalWidth,neutral.naturalHeight]];
        });
        assert.deepEqual(framing[0],framing[1]);
      }
      if(expected){
        const image=page.locator('#eventCG');
        assert.equal(await image.getAttribute('src'),'sd_samples/cg/hogwarts/hermione/'+(expected==='pov_kiss'?'kiss_contact':expected)+'_v1.webp');
        await image.evaluate(element=>element.decode());
        assert(await image.isVisible());
        assert.equal(await page.evaluate(()=>dialogueLog.findLast(row=>!row.isPlayer).cg),'hermione/'+(expected==='pov_kiss'?'kiss_contact':expected));
      }
    }
  });
  await check(ctx,'Hogwarts Pansy portraits, scene images and three bath poses load from typed turns',async()=>{
    await page.evaluate(()=>{gameState.hogwarts.slot=2;gameState.hogwarts.scene.lastLocation='slytherin_dormitory';setBg('slytherin_dormitory');});
    for(const [input,asset,portrait] of [
      ['팬시를 칭찬한다.','9_shy_v2',true],
      ['팬시가 여운을 느낀다.','10_pleasure_v3',true],
      ['팬시가 슬픔을 느낀다.','4_sadness_v1',true],
      ['팬시가 아픔을 느낀다.','6_pain_v1',true],
      ['팬시의 입술에 입맞춘다.','pov_kiss'],
      ['팬시가 짧은 머리를 묶는다.','hair_tie'],
      ['팬시가 볼을 살짝 당긴다.','cheek_pull'],
      ['팬시가 이마를 가까이하고 눈을 들어 바라본다.','hairline'],
      ['팬시가 침대에 기대어 쉰다.','resting'],
      ['팬시가 도서관에서 신발을 벗고 발을 내민다.','dorm_seated'],
    ]){
      if(asset==='dorm_seated')await page.evaluate(()=>{gameState.hogwarts.slot=1;gameState.hogwarts.scene.lastLocation='library';setBg('library');});
      await enterText(page,'[팬시 에셋 검증] '+input);
      await drainDialogue(page);
      const image=page.locator(portrait?'#sprite_pansy':'#eventCG');
      assert.equal(await image.getAttribute('src'),portrait
        ?'sd_samples/characters/hogwarts/pansy/2d/'+asset+'.webp'
        :'sd_samples/cg/hogwarts/pansy/'+(asset==='pov_kiss'?'kiss_contact_v1':asset+(asset==='dorm_seated'?'_v1':'_v2'))+'.webp',input);
      await image.evaluate(el=>el.decode());
      assert(await image.isVisible());
    }
    await page.evaluate(()=>{gameState.hogwarts.scene.lastLocation='prefects_bathroom';setBg('prefects_bathroom');});
    for(const [pose,input] of [
      ['reclining','팬시가 욕조에서 옆으로 기댄다.'],
      ['witcher','팬시가 욕조 양쪽에 팔을 걸친다.'],
      ['manga','팬시가 욕조에서 두 손을 머리 뒤에 받친다.'],
    ]){
      await enterText(page,'[팬시 에셋 검증] '+input);
      await drainDialogue(page);
      const image=page.locator('#eventCG');
      assert.equal(await image.getAttribute('src'),'sd_samples/cg/hogwarts/pansy/bath_'+pose+'_v2.webp',input);
      await image.evaluate(el=>el.decode());
      assert(await image.isVisible());
      assert.equal(await page.evaluate(()=>dialogueLog.findLast(row=>!row.isPlayer).cg),'pansy/bath_'+pose);
    }
  });
  await check(ctx,'Hogwarts Malfoy kiss plays three ordered images through taps and history',async()=>{
    await page.evaluate(()=>{
      gameState.hogwarts.scene.lastLocation='slytherin_dormitory';
      setBg('slytherin_dormitory');
      window._kissCGCalls=[];
      window._kissOriginalCG=showEventCG;
      showEventCG=name=>{if(name!==currentCG)window._kissCGCalls.push(name);return window._kissOriginalCG(name);};
    });
    await enterText(page,'[연속 키스 검증] 말포이와 입맞춘다.');
    await page.waitForFunction(()=>currentCG==='malfoy/pov_kiss'&&!window._stream);
    const stages=[['pov_kiss','approach'],['kiss_before','before'],['kiss_contact','contact']];
    for(const [key,file] of stages){
      for(let i=0;i<24&&await page.evaluate(()=>currentCG)!=='malfoy/'+key;i++){
        await page.evaluate(()=>navNext());
        await page.waitForTimeout(80);
      }
      assert.equal(await page.evaluate(()=>currentCG),'malfoy/'+key);
      const image=page.locator('#eventCG');
      assert.equal(await image.getAttribute('src'),'sd_samples/cg/hogwarts/malfoy/kiss_'+file+'_v1.webp');
      await image.evaluate(element=>element.decode());
      assert(await image.isVisible());
      await page.waitForFunction(()=>getComputedStyle(document.getElementById('eventCG')).opacity==='1');
      assert.equal(await page.locator('#charLayer').evaluate(layer=>getComputedStyle(layer).opacity),'0');
      await page.screenshot({path:path.join(ARTIFACTS,'malfoy-kiss-'+file+'-'+(ctx.mobile?'mobile':'desktop')+'.jpg'),type:'jpeg',quality:90});
    }
    assert.deepEqual(await page.evaluate(()=>window._kissCGCalls),stages.map(([key])=>'malfoy/'+key));
    await page.evaluate(()=>historyBack());
    assert.equal(await page.evaluate(()=>currentCG),'malfoy/kiss_before');
    await page.evaluate(()=>exitHistory());
    assert.equal(await page.evaluate(()=>currentCG),'malfoy/kiss_contact');
    await drainDialogue(page);
    const shown=await page.evaluate(()=>dialogueLog.filter(row=>STORY.eventCGs['malfoy/pov_kiss'].sequence.some(frame=>frame.text===row.text)).map(row=>row.cg));
    assert.deepEqual(shown.slice(-3),stages.map(([key])=>'malfoy/'+key));
    await page.evaluate(()=>{
      autoSave();
      const save=JSON.parse(bulkGet(saveKeyFor(STORY.id)));
      restoreAndReplay(save,false);
    });
    await drainDialogue(page);
    assert.equal(await page.evaluate(()=>currentCG),'malfoy/kiss_contact');
    await page.evaluate(()=>{showEventCG=window._kissOriginalCG;delete window._kissOriginalCG;});
  });
  await check(ctx,'Hogwarts women each play their own ordered three-frame kiss',async()=>{
    const ids=await page.evaluate(()=>Object.values(STORY.eventCGs).filter(entry=>entry.kind==='kiss').map(entry=>entry.actor));
    assert.equal(ids.length,22);
    for(const id of ids){
      await page.evaluate(id=>{
        document.querySelectorAll('#choiceBox').forEach(element=>element.remove());
        inputMode=false;inputBar.style.display='none';waitingForTap=false;
        const reply={narration:'',cg:id+'/pov_kiss',background:'library',choices:null,state_update:null,
          visuals:{action:'pov_kiss',cgPartner:'player',outfits:{[id]:'default'}},
          dialogue:[{char_id:id,speaker:CHARACTERS[id].name,emotion:'normal',text:'잠깐, 가까이 와 봐.'}]};
        gameHistory.push({role:'assistant',content:JSON.stringify(reply)});
        processResponse(reply,[id]);
      },id);
      for(const stage of ['pov_kiss','kiss_before','kiss_contact']){
        for(let attempt=0;attempt<20&&await page.evaluate(()=>currentCG)!==id+'/'+stage;attempt++){
          await page.evaluate(()=>navNext());await page.waitForTimeout(60);
        }
        assert.equal(await page.evaluate(()=>currentCG),id+'/'+stage);
        const expected=await page.evaluate(key=>STORY.eventCGs[key].url,id+'/'+stage);
        const image=page.locator('#eventCG');
        assert.equal(await image.getAttribute('src'),expected);
        const dimensions=await image.evaluate(async element=>{await element.decode();return [element.naturalWidth,element.naturalHeight];});
        assert(dimensions[0]>=800&&dimensions[1]>dimensions[0],id+'/'+stage);
        assert.equal(await page.locator('#charLayer').evaluate(layer=>getComputedStyle(layer).opacity),'0');
      }
      await page.evaluate(()=>historyBack());
      assert.equal(await page.evaluate(()=>currentCG),id+'/kiss_before');
      await page.evaluate(()=>exitHistory());
      assert.equal(await page.evaluate(()=>currentCG),id+'/kiss_contact');
      await drainDialogue(page);
      console.log('PASS '+id+' approach → before → contact, history restored');
    }
  });
  await check(ctx,'Hogwarts pending per-line wardrobe survives restore and legacy saves infer a ballroom look',async()=>{
    const result=await page.evaluate(()=>{
      const before={date:gameState.hogwarts.date,house:gameState.hogwarts.house};
      const reply={background:'library',cg:null,narration:'',choices:null,state_update:null,dialogue:[
        {char_id:'hermione',speaker:'헤르미온느',text:'먼저 책부터 돌려놓을게.',outfit:'default'},
        {char_id:'hermione',speaker:'헤르미온느',text:'예복으로 갈아입었어.',outfit:'yule',emotion:'angry'}]};
      document.querySelectorAll('#choiceBox').forEach(e=>e.remove());
      inputMode=false;inputBar.style.display='none';waitingForTap=false;
      gameHistory.push({role:'assistant',content:JSON.stringify(reply)});processResponse(reply,['hermione']);
      const pending=dialogueLog.findLast(d=>d.pending&&d.outfit==='yule');
      autoSave();const save=JSON.parse(bulkGet(saveKeyFor(STORY.id)));restoreAndReplay(save,false);
      return {before,pending:!!pending};
    });
    assert.equal(result.pending,true);
    await drainDialogue(page);
    assert.match(await page.locator('#sprite_hermione').getAttribute('src'),/\/outfits\/yule\//);
    const legacy=await page.evaluate(()=>{
      autoSave();const save=JSON.parse(bulkGet(saveKeyFor(STORY.id)));
      delete save.gameState.hogwarts.visuals;
      for(const d of save.dialogueLog){delete d.looks;delete d.cg;delete d.outfit;}
      save.lastBg='ballroom';
      const last=save.gameHistory.findLast(h=>h.role==='assistant');
      last.content=JSON.stringify({background:'ballroom',dialogue:[{char_id:'hermione',speaker:'헤르미온느',text:'음악이 시작됐네.',emotion:'angry'}]});
      restoreAndReplay(save,false);
      return {date:gameState.hogwarts.date,house:gameState.hogwarts.house};
    });
    await drainDialogue(page);
    assert.deepEqual(legacy,result.before);
    assert.match(await page.locator('#sprite_hermione').getAttribute('src'),/\/outfits\/yule\//);
  });
}

async function readerProtectionChecks(origin,mobile) {
  const ctx=await createFixturePage(origin,mobile,{model:'google/gemini-3.8-flash'});
  const {page,net}=ctx;
  const open=async id=>page.locator('#'+id).click();
  try {
    await check(ctx,'closing unsaved settings leaves the active provider, RP option and pipeline intact',async()=>{
      await open('tabMy');
      const read=()=>page.evaluate(()=>[PROVIDER,geminiSceneNoteEnabled(),splitPipeOn(),AI_CONTEXT_MODE]);
      const initial=await read();
      await page.locator('#pageMy button').filter({hasText:'AI 연결 설정'}).click();
      await open('geminiSceneNote');await open('provGemini');
      await page.locator('#aiPipelineSel').selectOption('integrated');
      await page.locator('#aiContextSel').selectOption('full');
      assert.deepEqual(await read(),initial);
      await open('settingsCloseBtn');
      assert.deepEqual(await read(),initial);
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('vn_cfg')).provider),initial[0]);
    });
    await check(ctx,'reader controls, search and bookmarks preserve the original transcript',async()=>{
      await page.locator('#myStories .play-item').filter({hasText:FIXTURE.title}).click();
      await open('detailNewBtn');await drainDialogue(page);
      await page.locator('#choiceBox .choice-btn').filter({hasText:'스토리 모드'}).click();
      await drainDialogue(page);
      for (const [text,gold] of [[FIRST_INPUT,14],[SECOND_INPUT,21],[THIRD_INPUT,23]]) {
        await enterText(page,text);await waitGold(page,gold);await drainDialogue(page);
      }
      const before=await page.evaluate(()=>gameHistory.map(e=>e.content));
      await open('moreBtn');await open('readOptions');
      await page.locator('#readerSize').selectOption('18');
      await page.locator('#readerFont').selectOption('sans');
      assert.match(await page.locator('#dialogueText').evaluate(el=>getComputedStyle(el).fontFamily),/Pretendard Variable/);
      assert.equal(await page.evaluate(()=>localStorage.getItem('vn_reader_Font')),'sans');
      await page.locator('#readerFont').selectOption('serif');
      assert.match(await page.locator('#dialogueText').evaluate(el=>getComputedStyle(el).fontFamily),/Noto Serif KR/);
      assert.equal(await page.locator('#dialogueText').evaluate(el=>getComputedStyle(el).fontSize),'18px');
      await page.locator('#readerSpeed').selectOption('0');
      await open('artView');await open('restoreControls');
      await page.getByRole('button',{name:'대화 기록',exact:true}).click();
      await page.locator('#logQuery').fill('서가');
      await page.locator('.log-mark').last().click();
      await open('onlyMarks');
      assert.equal(await page.locator('.log-entry').count(),1);
      await open('backlogClose');
      assert.deepEqual(await page.evaluate(()=>gameHistory.map(e=>e.content)),before);
    });
    await check(ctx,'token quota failure preserves saved rewind points',async()=>{
      await flushLocalSave(page);
      const checkpoints=()=>page.evaluate(()=>[turnSnaps.length,JSON.parse(bulkGet(snapKeyFor(STORY.id))||'[]').length]);
      const before=await checkpoints();assert.ok(before.every(n=>n>0));
      await page.evaluate(()=>{
        const orig=Storage.prototype.setItem;
        Storage.prototype.setItem=function(k,v){
          if(k==='vn_tokens')throw new DOMException('test only','QuotaExceededError');
          return orig.call(this,k,v);
        };
        try {recTokens(2,1,false,0);}finally{Storage.prototype.setItem=orig;}
      });
      await flushLocalSave(page);assert.deepEqual(await checkpoints(),before);
    });
    await check(ctx,'a failed replacement cannot persist a rollback when leaving through Home',async()=>{
      const read=()=>page.evaluate(()=>[turnCount,gameState.gold,gameHistory.at(-1).content,dialogueLog.at(-1).text]);
      const before=await read(),count=net.calls.length;
      net.nextMainStatus=429;
      await open('manageReply');
      await page.locator('#redoBar button').first().click();
      await page.waitForFunction(()=>!window._replacementTurn && !sendBtn.disabled);
      assert.equal(net.calls.length,count+1);
      assert.deepEqual(await read(),before);
      await open('moreBtn');await page.locator('#topMenu button').filter({hasText:'홈으로'}).click();
      await flushLocalSave(page);
      const saved=await page.evaluate(()=>{
        const x=JSON.parse(bulkGet(saveKeyFor(STORY.id)));
        return [x.turnCount,x.gameState.gold,x.gameHistory.at(-1).content,x.dialogueLog.at(-1).text];
      });
      assert.deepEqual(saved,before);
    });
  } finally {await ctx.context.close();}
}

async function geminiCapacityCheck(origin,mobile) {
  const ctx = await createFixturePage(origin,mobile,{model:'google/gemini-3.8-flash',capturePrompts:true});
  const {page,net}=ctx;
  try {
    await check(ctx,'transient Vertex capacity failure retries only the affected request, commits once and continues',async()=>{
      await page.locator('#tabMy').click();
      await page.locator('#myStories .play-item').filter({hasText:FIXTURE.title}).click();
      await page.locator('#detailNewBtn').click();
      await drainDialogue(page);
      await page.locator('#choiceBox .choice-btn').filter({hasText:'스토리 모드'}).click();
      await drainDialogue(page);
      net.capacityOnce=new Set(['main','state']);
      await enterText(page,FIRST_INPUT);
      await waitGold(page,14);
      assert.deepEqual(net.calls.map(c=>c.kind),['main','main','state','state']);
      assert.deepEqual(net.prompts[0],net.prompts[1]);
      assert.deepEqual(net.prompts[2],net.prompts[3]);
      assert.deepEqual(await page.evaluate(input=>[window._lastTurnLatency.capacityRetries,gameState._turnStats.extractLatency.capacityRetries,
        turnCount,gameHistory.filter(r=>r.role==='user' && r.content.startsWith(input)).length,
        gameHistory.filter(r=>r.role==='user' && r.content.includes('스토리 모드') && !r.content.startsWith(input)).length],
        FIRST_INPUT),[1,1,1,1,1]);
      await drainDialogue(page);
      await enterText(page,SECOND_INPUT);
      await waitGold(page,21);
      assert.deepEqual(net.calls.slice(4).map(c=>c.kind),['main','state']);
      assert.equal(await page.evaluate(()=>turnCount),2);
    });
  } finally { await ctx.context.close(); }
}

async function recorderJsonRecoveryCheck(origin,mobile) {
  let repairAllowed = false;
  const ctx = await createFixturePage(origin,mobile,{model:'google/gemini-3.8-flash',capturePrompts:true,
    reply:(kind,user)=> {
      const marker = '\n[직전 형식 오류 응답';
      const scene = user.includes(marker) ? user.slice(0,user.indexOf(marker)) : user;
      const reply = fixtureReply(kind,scene);
      if (kind !== 'state') return reply;
      const broken = JSON.stringify(reply).replace(/}$/,',"missing":}');
      if (!repairAllowed) return broken;
      if (!user.includes(marker)) return broken;
      assert.ok(user.includes(JSON.stringify({failed_response:broken})), 'retry lost the actual malformed JSON');
      return reply;
    }});
  const {page,net} = ctx;
  try {
    await check(ctx,'Gemini recorder format failure preserves draft, recovers after reload, and sends two more turns',async()=>{
      await page.locator('#tabMy').click();
      await page.locator('#myStories .play-item').filter({hasText:FIXTURE.title}).click();
      await page.locator('#detailNewBtn').click();
      await drainDialogue(page);
      await page.locator('#choiceBox .choice-btn').filter({hasText:'스토리 모드'}).click();
      await drainDialogue(page);
      await enterText(page,FIRST_INPUT);
      await page.waitForFunction(()=>gameHistory.at(-1)?._stateExtract?.status==='failed'&&!window._splitExtractPending);
      await drainDialogue(page);
      assert.equal(await page.evaluate(()=>gameState.gold),10);
      await enterText(page,SECOND_INPUT);
      await page.waitForFunction(()=>!window._inputRequest&&!sendBtn.disabled);
      assert.equal(await page.locator('#userInput').innerText(),SECOND_INPUT);
      assert.equal(net.calls.filter(c=>c.kind==='main').length,1);
      const savedFailure=await page.evaluate(()=>gameHistory.at(-1)._stateExtract.failedReply);
      assert.ok(savedFailure.includes('"state_update"'));
      await flushLocalSave(page);
      repairAllowed = true;
      await page.reload({waitUntil:'domcontentloaded'});
      await page.locator('#libraryHeader').waitFor({state:'visible'});
      await page.locator('#tabMy').click();
      await page.locator('#myStories .play-item').filter({hasText:FIXTURE.title}).click();
      await page.locator('#detailContinueBtn').click();
      await drainDialogue(page);
      const count=net.calls.length;
      await page.locator('#stateRepair button').click();
      await waitGold(page,14);
      assert.equal(net.calls.length,count+1,'only one manual repair');
      assert.equal(net.calls.filter(c=>c.kind==='main').length,1,'reload regenerated the scene');
      assert.equal(await page.evaluate(()=>gameHistory.at(-1)._stateExtract.failedReply),undefined);
      for (const [input,gold] of [[SECOND_INPUT,21],[THIRD_INPUT,23]]) {
        await drainDialogue(page);
        await enterText(page,input);
        await waitGold(page,gold);
      }
      assert.equal(net.calls.filter(c=>c.kind==='main').length,3);
      assert.equal(await page.evaluate(()=>pendingStateExtractEntry()),null);
      const mainPrompts = net.prompts.filter(p=>p.kind==='main');
      assert.ok(mainPrompts.every(p=>!JSON.stringify(p).includes('failed_response')));
      for (const [index, input] of [[1, SECOND_INPUT], [2, THIRD_INPUT]]) {
        const lastUser = mainPrompts[index].messages.at(-1).content;
        assert.ok(lastUser.endsWith('[이번 플레이어 입력]\n' + input));
        assert.equal(lastUser.split(input).length - 1, 1);
      }
      await drainDialogue(page);
      await page.screenshot({path:path.join(ARTIFACTS,'recorder-json-recovered-'+(mobile?'mobile':'desktop')+'.png')});
    });
  } finally { await ctx.context.close(); }
}

(async () => {
  try {
    const origin = await startServer();
    const engineName = process.env.PANDORA_BROWSER || 'chromium';
    assert.ok(['chromium', 'webkit'].includes(engineName), 'PANDORA_BROWSER must be chromium or webkit');
    const launch = { headless: true };
    if (process.env.PANDORA_BROWSER_EXECUTABLE) launch.executablePath = process.env.PANDORA_BROWSER_EXECUTABLE;
    browser = await playwright[engineName].launch(launch);
    for (const mobile of engineName === 'webkit' ? [true] : [false, true]) {
      await readerProtectionChecks(origin,mobile);
      await geminiCapacityCheck(origin,mobile);
      await recorderJsonRecoveryCheck(origin,mobile);
      const hogwartsCtx = await createFixturePage(origin, mobile, {
        freeMode: true, integrated: true, reply: hogwartsArtReply, capturePrompts: true
      });
      try { await libraryNavigationCheck(hogwartsCtx); await hogwartsArtCheck(hogwartsCtx); await hogwartsLooksCheck(hogwartsCtx); await appUpdateChecks(hogwartsCtx); await hogwartsSlotBackgroundCheck(hogwartsCtx); await hogwartsSchoolYearCheck(hogwartsCtx); await hogwartsSocialCheck(hogwartsCtx); await hogwartsEncounterRecallCheck(hogwartsCtx); }
      finally { await hogwartsCtx.context.close(); }
      const hogwartsRPCtx=await createFixturePage(origin,mobile,{freeMode:true,reply:hogwartsArtReply,capturePrompts:true});
      try{await hogwartsRPCheck(hogwartsRPCtx);}
      finally{await hogwartsRPCtx.context.close();}
      const pickupCtx=await createFixturePage(origin,mobile,{freeMode:true,integrated:true,reply:hogwartsArtReply});
      try{await hogwartsPickupCheck(pickupCtx);}
      finally{await pickupCtx.context.close();}
      const dateCtx=await createFixturePage(origin,mobile,{freeMode:true,reply:hogwartsArtReply});
      try{await hogwartsDatedDawnCheck(dateCtx);}
      finally{await dateCtx.context.close();}
      const ctx = await createFixturePage(origin, mobile);
      try { await playthrough(ctx); }
      finally { await ctx.context.close(); }
      const cloudCtx = await createFixturePage(origin, mobile, { freeMode: true, clock: true });
      try { await cloudSafetyChecks(cloudCtx); }
      finally { await cloudCtx.context.close(); }
      const customCtx = await createFixturePage(origin, mobile, {
        freeMode: true, story: CUSTOM_START_FIXTURE, capturePrompts: true,
      });
      try { await customStartChecks(customCtx); }
      finally { await customCtx.context.close(); }
      const integratedCtx = await createFixturePage(origin, mobile, { freeMode: true, integrated: true });
      try { await quotaAndIntegratedChecks(integratedCtx); }
      finally { await integratedCtx.context.close(); }
      if (mobile) {
        const longCtx = await createFixturePage(origin, mobile, {
          freeMode: true, story: LONG_STORY_FIXTURE, longSession: true, capturePrompts: true,
        });
        try { await longSessionChecks(longCtx); }
        finally { await longCtx.context.close(); }
      }
    }
    console.log('\n' + results.length + '/' + results.length + ' browser scenarios passed (' + engineName + '). All model responses were local fixtures.');
  } catch (e) {
    console.error(e.stack || e);
    process.exitCode = 1;
  } finally {
    fs.writeFileSync(path.join(ARTIFACTS, 'results-' + (process.env.PANDORA_BROWSER || 'chromium') + '.json'), JSON.stringify(results, null, 2));
    if (browser) await browser.close();
    if (server) await new Promise(resolve => server.close(resolve));
  }
})();
