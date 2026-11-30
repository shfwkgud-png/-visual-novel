'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const pack = {};
for (const file of ['art.js', 'story.js']) {
  new Function('window', fs.readFileSync('storypacks/hogwarts-au/' + file, 'utf8'))(pack);
}
const hogwarts = pack.PANDORA_HOGWARTS_STORY;
const clock = require('./storypacks/hogwarts-au/time.js');
const scenes = require('./storypacks/hogwarts-au/scene-director.js');
const source = fs.readFileSync('novel.html', 'utf8');
const functions = ['allStories', 'openCreator', 'validateCreator', 'editCreatorChar', 'addCreatorChar',
  'renderEmoGrid', 'uploadEmoSlot', 'publishStory', 'beginStory', 'dispatchPlayerInput', 'runHogwartsAutomaticScene'];
const form = new Map();
function field(id) {
  if (!form.has(id)) form.set(id, { value: '', style: {}, focus() {} });
  return form.get(id);
}
let saved = {}, upload, pendingFile, scene, background;
const generated = [];
const noop = () => {};
const ctx = {
  BUILTIN_STORIES: { hogwarts }, getLocalStories: () => structuredClone(saved),
  lsSet(key, value) { assert.equal(key, 'vn_local_stories'); saved = JSON.parse(value); return true; },
  document: { getElementById: field }, requireLogin: () => true, LEGACY_CHAR_NAMES: new Set(), SPRITE_GENDER: {},
  EMO_SLOTS: [['normal', '기본'], ['smile', '미소']], getUploads: () => upload, saveUploads: u => {upload = u;},
  pickImageFile: cb => {pendingFile = cb({});}, fileToCanvas: noop, canvasToBlob: noop,
  uploadBlob: () => 'chosen.webp', confirm: () => false, builtinFaceById: () => null,
  alert: message => { throw Error(message); }, refreshBgSelect: noop, renderCharList: noop, renderCoverGallery: noop,
  renderCharGallery: noop, renderEventLists: noop, renderCreatorStep: noop, closeCreator: noop, switchMainTab: noop,
  PandoraHogwartsTime: clock, PandoraHogwartsScenes: scenes, HOGWARTS_CANON_BUNDLE: {}, syncHogwartsCanon: noop,
  performance, turnCount: 0, replaying: false, playerName: '주인공', playerDesc: '', gameHistory: [], dialogueLog: [],
  shownSprites: [], currentBgFile: '', ensureStateExtractReady: () => true, pendingStateExtractEntry: () => null,
  captureSnap: noop, pandoraPerfRecord: noop, syncHogwartsLooks: noop, updateStatusUI: noop, sceneVisualSnapshot: () => ({}),
  autoSave: noop, updateSceneBanner: noop, Ambient: { setMood: noop }, setBg: bg => {background = bg;},
  renderFixedStep: (text, choices, options) => {scene = {text, choices, options};},
  callGemini: active => {generated.push({active, text:ctx.gameHistory.at(-1).content});}
};
ctx.window = ctx;
vm.createContext(ctx);
for (const name of functions) {
  const start = source.search(new RegExp('^(?:async )?function ' + name + '\\(', 'm'));
  assert.notEqual(start, -1, name);
  vm.runInContext(source.slice(start, source.indexOf('\n}', start) + 2), ctx);
}
const enter = text => ctx.dispatchPlayerInput(text, {}, () => true, noop);

async function enroll() {
  ctx.STORY = ctx.allStories().hogwarts;
  ctx.gameState = {hogwarts: clock.createState()};
  const before = generated.length;
  await ctx.beginStory();
  assert.equal(ctx._startPhase, 'mode');
  await enter(scene.choices[0]);
  assert.equal(ctx._startPhase, 'setup');
  await enter('민서/20살/여/마법 역사 연구자');
  assert.equal(ctx._startPhase, 'hogwarts_sort');
  assert.equal(generated.length, before);
  await enter(scene.choices[2]);
  assert.equal(ctx.gameState.flags['기숙사'], '레번클로');
  assert.equal(ctx._startPhase, 'playing');
}

async function main() {
  upload = {faces: {}};
  ctx.openCreator('hogwarts');
  field('cTitle').value = '내 호그와트';
  ctx.publishStory();
  assert.equal(saved.hogwarts.title, '내 호그와트');
  for (const key of ['startPrompt','startBg','characters']) assert.equal(key in saved.hogwarts, false, key);
  assert.equal(ctx.allStories().hogwarts.prologue, hogwarts.prologue);
  await enroll();
  assert.match(scene.text, /레번클로 테이블/);
  assert.equal(generated.length, 0, 'regular sorting enters the built-in scene');

  ctx.openCreator('hogwarts');
  field('cStartPrompt').value = '도서관에서 편지를 발견하는 {이름}.';
  field('cStartBg').value = 'library';
  ctx.publishStory();
  await enroll();
  assert.equal(background, 'library');
  assert.match(generated.at(-1).text, /도서관에서 편지를 발견하는 민서/);
  assert.equal(generated.length, 1);

  const original = {...hogwarts, id:'fixture', startPrompt: name => name + '의 항해',
    startPromptText:'부두를 떠난다.', startBg:'port', prologueSteps:[{n:'첫 페이지', background:'map'}]};
  ctx.BUILTIN_STORIES.fixture = original;
  ctx.openCreator('fixture');
  field('cStartBg').value = 'forest';
  ctx.publishStory();
  assert.equal(saved.fixture.startPrompt, undefined);
  const revised = {...original, startPrompt: n => n + '의 새 항해', startPromptText:'배를 수리한다.', startBg:'pier'};
  ctx.BUILTIN_STORIES.fixture = revised;
  ctx.STORY = ctx.allStories().fixture;
  assert.equal(ctx.STORY.startPrompt, revised.startPrompt);
  assert.equal(ctx.STORY.startBg, 'forest');
  await ctx.beginStory();
  assert.equal(scene.options.background, 'forest');
  ctx.openCreator('fixture');
  field('cStartBg').value = revised.startBg;
  field('cStartPrompt').value = '직접 쓴 오프닝';
  ctx.publishStory();
  assert.equal(saved.fixture.startBg, undefined);
  ctx.BUILTIN_STORIES.fixture = {...revised, startBg:'harbor'};
  assert.equal(ctx.allStories().fixture.startBg, 'harbor');
  assert.equal(ctx.allStories().fixture.startPrompt, '직접 쓴 오프닝');
  saved.fixture.startPrompt = revised.startPromptText; // untouched legacy form stored its fully rendered text
  assert.equal(ctx.allStories().fixture.startPrompt, revised.startPrompt);

  const hermione = hogwarts.characters.hermione;
  ctx.openCreator('hogwarts');
  ctx.editCreatorChar('hermione');
  field('cCharRole').value = '도서관 안내자';
  ctx.addCreatorChar();
  ctx.publishStory();
  let card = ctx.allStories().hogwarts.characters.hermione;
  for (const key of ['speech','img','emoImgs','outfits'])
    assert.deepEqual(JSON.parse(JSON.stringify(card[key])), hermione[key], key);
  assert.equal(card.role, '도서관 안내자');
  // Old publishers only serialized the five visible character fields.
  saved.hogwarts.characters.hermione = Object.fromEntries(
    ['name','role','gender','age','personality'].map(key => [key,card[key]]));
  card = ctx.allStories().hogwarts.characters.hermione;
  assert.deepEqual(card.outfits, hermione.outfits);
  assert.equal(card.speech, hermione.speech);
  assert.equal(card.role, '도서관 안내자');

  const custom = {...saved.hogwarts, id:'user-story', startBg:'town', worldLore:'나만의 세계',
    characters:{u1:{...hermione, img:'story.webp', emoImgs:{pain:'my-pain.webp',normal:'story.webp'}}}};
  saved['user-story'] = custom;
  upload.faces.u1 = {url:'gallery.webp', emo:{smile:'gallery-smile.webp'}};
  ctx.openCreator('user-story');
  ctx.editCreatorChar('u1');
  assert.match(field('cEmoGrid').innerHTML, /story\.webp/);
  assert.doesNotMatch(field('cEmoGrid').innerHTML, /gallery/);
  field('cCharRole').value = '친구';
  ctx.addCreatorChar();
  ctx.editCreatorChar('u1');
  ctx.uploadEmoSlot('smile');
  await pendingFile;
  ctx.addCreatorChar();
  ctx.publishStory();
  card = saved['user-story'].characters.u1;
  assert.equal(card.img, 'story.webp');
  assert.deepEqual(card.emoImgs, {pain:'my-pain.webp',normal:'story.webp',smile:'chosen.webp'});
  assert.equal(card.speech, hermione.speech);
  assert.equal(card.role, '친구');
  assert.equal(saved['user-story'].startBg, 'town');
  console.log('PASS editor publication, legacy openings/cards, independent defaults, custom assets and both Hogwarts enrollment routes');
}
main().catch(err => {console.error(err);process.exitCode = 1;});
