import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('home keeps a short explanation, About keeps device tools collapsed, and diagnostics stay out of the home UI',()=>{
  const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  const home=html.slice(html.indexOf('id="workspace"'),html.indexOf('id="backToGroups"'));
  assert.match(home,/Split bills with friends/);assert.match(home,/id="gettingStarted"/);
  assert.doesNotMatch(home,/id="localGroups"|diagnostics stored|id="voiceTraceStatus"/);
  const about=html.slice(html.indexOf('<dialog id="aboutDialog"'),html.indexOf('</dialog>',html.indexOf('<dialog id="aboutDialog"')));
  assert.match(about,/class="about-popup"/);assert.match(about,/id="localGroups"/);
  assert.doesNotMatch(about,/<details[^>]*\sopen(?:\s|>)/);
  for(const id of ['exportLedger','resetLedger','restoreCloud','checkHistory','replayTour'])assert.ok(about.includes('id="'+id+'"'));
});
