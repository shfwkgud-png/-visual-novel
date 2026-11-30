'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, 'novel.html'), 'utf8');
const sim = html.slice(html.indexOf('const IDOL_SIM = {'), html.indexOf('const IDOL_LORE ='));
function load() {
  return vm.runInNewContext(sim + '\nIDOL_SIM', {console});
}
const game = load(), a = game.init(), b = game.init();
a.personal.cash = 35000000;
assert.equal(game.loanRoom(a,'car'),6000000);
assert(game.apply(a,{action:'미팅',target:'시설',facility:'car'}).ok);
assert.equal(game.loanRoom(a,'car'),17500000);
assert.equal(game.loanRoom(b,'car'),6000000);
assert.equal(load().loanRoom(JSON.parse(JSON.stringify(a)),'car'),17500000);
assert(game.takeLoan(b,'car',6000000).ok);
b.personal.cash=0;
game.personalWeek(b);
assert.equal(b.personal.own.car,false);
assert.equal(b.personal.cash,788000);
assert.equal(game.assetLoan(b,'car'),null);
game.personalWeek(b);
assert.equal(b.personal.cash,388000);
console.log('PASS independent slot valuations, restored upgrade, sale proceeds and loan settlement');
