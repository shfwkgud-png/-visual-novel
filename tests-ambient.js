'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, 'novel.html'), 'utf8');
const engine = html.slice(html.indexOf('const Ambient = '), html.indexOf('// ===== SCREEN FX'));

function app({ enabled = true, story = 'hogwarts' } = {}) {
  const audio = [], events = {};
  const screen = { style: { display: 'flex' } };
  const values = new Map([['vn_bgm2', enabled ? '1' : '0']]);
  const rng = Object.create(Math);
  rng.random = () => 0;
  const context = {
    STORY: { id: story }, gameState: { combat: false, time: '2일차 오전' },
    localStorage: { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) },
    document: { hidden: false, getElementById: id => id === 'gameScreen' ? screen : null,
      addEventListener: (event, handler) => { events[event] = handler; } },
    window: { addEventListener() {} }, Math: rng, setInterval() {}, clearInterval() {},
    Audio: class {
      constructor(src) { this.src = src; this.paused = true; audio.push(this); }
      addEventListener(event, handler) { this[event] = handler; }
      play() { this.paused = false; return Promise.resolve(); }
      pause() { this.paused = true; }
    }
  };
  const ambient = vm.runInNewContext(engine + '\nAmbient;', context);
  return { ambient, context, audio, events, screen, values, rng };
}

{
  const root = path.join(__dirname, 'storypacks/hogwarts-au/bgm');
  const files = ['daily_1.mp3', 'daily_2.mp3', 'daily_3.mp3', 'daily_4.mp3', 'daily_5.mp3', 'daily_6.mp3', 'daily_7.mp3', 'battle_1.mp3', 'battle_2.mp3'];
  assert.deepEqual(fs.readdirSync(root).sort(), files.sort());
  for (const file of files) assert.equal(fs.readFileSync(path.join(root, file)).subarray(0, 3).toString(), 'ID3');

  const { ambient, context, audio, rng } = app();
  rng.random = () => 0.99;
  ambient.setMood('battle');
  assert.match(audio.at(-1).src, /\/daily_7\.mp3$/);
  audio.at(-1).ended();
  assert.match(audio.at(-1).src, /\/daily_6\.mp3$/);
  ambient.setMood('tension');
  assert.equal(audio.length, 2);

  context.gameState.combat = true;
  ambient.syncCombat();
  assert.match(audio.at(-1).src, /\/battle_2\.mp3$/);
  audio.at(-1).ended();
  const opera = audio.at(-1);
  assert.match(opera.src, /\/battle_1\.mp3$/);
  ambient.setMood('romance');
  assert.equal(audio.length, 4);

  context.gameState.combat = false;
  ambient.syncCombat();
  assert.equal(opera.paused, true);
  assert.equal(opera.src, '');
  opera.ended();
  assert.equal(audio.length, 5);
  assert.match(audio.at(-1).src, /\/daily_7\.mp3$/);
}

{
  const { ambient, context, audio, events, screen, values } = app({ enabled: false });
  ambient.syncCombat();
  assert.equal(audio.length, 0);
  ambient.toggle();
  assert.equal(values.get('vn_bgm2'), '1');
  assert.match(audio.at(-1).src, /\/daily_1\.mp3$/);
  context.document.hidden = true;
  events.visibilitychange();
  assert.equal(audio.at(-1).paused, true);
  context.gameState.combat = true;
  ambient.syncCombat();
  const opera = audio.at(-1);
  assert.match(opera.src, /\/battle_1\.mp3$/);
  assert.equal(opera.paused, true);
  context.document.hidden = false;
  events.visibilitychange();
  assert.equal(opera.paused, false);
  ambient.toggle();
  assert.equal(opera.paused, true);
  assert.equal(opera.src, '');
  ambient.toggle();
  assert.match(audio.at(-1).src, /\/battle_1\.mp3$/);
  const restoredOpera = audio.at(-1);
  ambient.stop();
  screen.style.display = 'none';
  ambient.syncCombat();
  assert.equal(restoredOpera.src, '');
  assert.equal(audio.length, 3);
}

{
  const { ambient, context, audio } = app({ story: 'lovediary' });
  context.gameState.combat = true;
  ambient.syncCombat();
  assert.equal(audio.length, 0);
  ambient.setMood('battle');
  assert.match(audio.at(-1).src, /^https:\/\/.*\/img\?name=bgm_lovediary_tension_1$/);
}

console.log('PASS BGM: assets, random rotation, combat-only opera, mute, background, and legacy story routing');
