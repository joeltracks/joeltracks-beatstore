import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../playlist.js',import.meta.url),'utf8');
const eventTarget = { addEventListener(){} };
const context = vm.createContext({
  atob, btoa,
  window:eventTarget,
  document:{ ...eventTarget, getElementById:()=>eventTarget }
});
vm.runInContext(source,context);
test('short share links preserve the full beat ID and leave existing routes intact',async()=>{
  const app=await readFile(new URL('../app.js',import.meta.url),'utf8');
  const route=vm.runInContext(app.match(/^const route = .*?^};/ms)[0]+'\nroute',context);
  const path=vm.runInContext('beatSharePath',context);
  for(const id of ['46ba22e6-0bac-4a42-8bdf-ba62b01ecb5c','ffffffff-ffff-ffff-ffff-ffffffffffff','fbfbfbfb-fbfb-fbfb-fbfb-fbfbfbfbfbfb']){
    context.location={hash:path(id)};
    assert.match(context.location.hash,/^#b\/[\w-]{22}$/);
    assert.equal(route(),'beat-'+id);
    context.location.hash='#beat-'+id;
    assert.equal(route(),'beat-'+id);
  }
  assert.equal(path('demo-1'),'#beat-demo-1');
  context.location.hash='#b/invalid';
  assert.equal(route(),'beat-');
  context.location.hash='#beat-catalog';
  assert.equal(route(),'store');
});
const createPlaylist = vm.runInContext('createBeatPlaylist',context);
const available = id => id !== 'unpublished';

test('queued beats take priority and are skipped later in the same playlist',()=>{
  const playlist=createPlaylist();
  playlist.start(['a','b','c','d'],'a');
  assert.equal(playlist.add('c'),true);
  assert.equal(playlist.add('c'),false);
  playlist.add('unpublished');
  playlist.add('outside-playlist');
  assert.equal(playlist.next('a',available,true),'c');
  assert.equal(playlist.next('c',available,true),'outside-playlist');
  assert.equal(playlist.next('outside-playlist',available,true),'b');
  assert.equal(playlist.next('b',available,true),'d');
  assert.equal(playlist.next('d',available,true),undefined);
});

test('repeat all wraps, repeat one replays only on completion, and previous follows playback history',()=>{
  const playlist=createPlaylist();
  playlist.start(['a','b'],'b');
  playlist.cycleRepeat();
  assert.equal(playlist.next('b',available,true),'a');
  assert.equal(playlist.previous('a',available),'b');
  playlist.cycleRepeat();
  assert.equal(playlist.next('b',available,true),'b');
  assert.equal(playlist.next('b',available),'a');
  playlist.cycleRepeat();
  assert.equal(playlist.next('a',available,true),undefined);
});

test('shuffle plays unplayed beats once and keeps explicit queue order',()=>{
  const playlist=createPlaylist(()=>0);
  playlist.start(['a','b','c','d'],'b');
  playlist.toggleShuffle('b');
  playlist.add('first');
  playlist.add('removed');
  playlist.add('second');
  playlist.remove('removed');
  assert.equal(playlist.next('b',available,true),'first');
  assert.equal(playlist.next('first',available,true),'second');
  const ids=new Set();
  let current='second';
  for(let i=0;i<3;i++){
    current=playlist.next(current,available,true);
    ids.add(current);
  }
  assert.deepEqual(ids,new Set(['a','c','d']));
  assert.equal(playlist.next(current,available,true),undefined);
  playlist.cycleRepeat();
  const first=playlist.next(current,available,true);
  assert.notEqual(first,current);
  const cycle=new Set([first]);
  current=first;
  for(let i=1;i<4;i++){
    current=playlist.next(current,available,true);
    cycle.add(current);
  }
  assert.deepEqual(cycle,new Set(['a','b','c','d']));
});
