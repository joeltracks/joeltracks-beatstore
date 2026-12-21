import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source=await readFile(new URL('../launch.js',import.meta.url),'utf8');
const script=source.slice(source.indexOf('let previewAttempt;'),source.indexOf('async function playBeat('));

function fixture(){
  const events={}, plays=[], notices=[];
  let timer;
  const audio={
    paused:true,currentTime:0,
    addEventListener(name,fn){events[name]=fn;},
    set src(url){this.url=url;this.currentTime=0;this.error=null;},
    play(){this.paused=false;return Promise.resolve();},
    pause(){this.paused=true;events.pause();}
  };
  const ctx=vm.createContext({audio,URL,sourceURL:'/api/media/beat/version/preview',activeTrack:'beat',
    location:{href:'https://store.example/'},route:()=>'store',announce:text=>notices.push(text),
    setTimeout:fn=>timer=fn,clearTimeout:()=>{timer=undefined;},
    recordStoreAction:id=>plays.push(id),syncPlayButtons(){}});
  vm.runInContext(script,ctx);
  return {audio,events,plays,notices,start:ctx.startPreview,timer:()=>timer};
}

test('a stalled preview reconnects once at the same position without duplicating the play',async()=>{
  const f=fixture();
  await f.start(true);
  f.events.playing();
  f.audio.currentTime=48.5;
  f.events.waiting();
  f.timer()();
  await Promise.resolve();
  assert.match(f.audio.url,/preview\?retry=/);
  assert.equal(f.audio.currentTime,48.5);
  assert.deepEqual(f.plays,['beat']);
  f.timer()();
  assert.equal(f.timer(),undefined);
  assert.equal(f.audio.paused,true);
  assert.match(f.notices.at(-1),/press Play/);
});

test('playing or pausing cancels pending stall recovery',async()=>{
  const f=fixture();
  await f.start(true);
  f.events.playing();
  assert.equal(f.timer(),undefined);
  f.events.waiting();
  const late=f.timer();
  f.audio.pause();
  late();
  assert.equal(f.audio.url,undefined);
  assert.equal(f.timer(),undefined);
});
