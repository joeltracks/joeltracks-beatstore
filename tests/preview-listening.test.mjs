import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source=await readFile(new URL('../store-management.js',import.meta.url),'utf8');
const script=source.slice(source.indexOf('let previewListening;'),source.indexOf('const searchDemandCategory='));

function fixture(duration=60){
  const handlers=new Map(),documentHandlers=new Map(),events=[];
  let now=0,allowed=true,ids=0;
  const audio={duration,currentTime:0,playbackRate:1,paused:true,seeking:false,addEventListener:(name,handler)=>handlers.set(name,handler)};
  const context=vm.createContext({audio,activeTrack:'beat',sourceURL:'/preview',route:()=>'store',
    document:{addEventListener:(name,handler)=>documentHandlers.set(name,handler)},
    crypto:{randomUUID:()=>String(++ids)},performance:{now:()=>now},
    hasOptionalCookieConsent:()=>allowed,fetch:async (_url,options)=>events.push(JSON.parse(options.body))});
  vm.runInContext(script,context);
  return {events,
    change(){vm.runInContext("recordEarlySwitch('other')",context);},
    play(){audio.paused=false;handlers.get('playing')();},
    pause(){audio.paused=true;handlers.get('pause')();},
    advance(seconds){now+=seconds*1000;audio.currentTime+=seconds;handlers.get('timeupdate')();},
    seek(position){audio.seeking=true;handlers.get('seeking')();audio.currentTime=position;handlers.get('timeupdate')();audio.seeking=false;handlers.get('seeked')();},
    finish(){audio.paused=true;handlers.get('ended')();},
    consent(value){allowed=value;documentHandlers.get('jt:cookie-consent')();}
  };
}

test('listening tracks actual distinct audio with pause, resume and replay',()=>{
  const f=fixture();
  f.play();f.advance(20);f.pause();f.play();f.advance(10);f.advance(30);f.finish();
  assert.deepEqual(f.events.map(e=>[e.id,e.depth,e.reached30,e.completed]),[
    ['1',0,false,false],['1',2,false,false],['1',5,true,true]
  ]);
  f.seek(0);f.play();
  assert.deepEqual(f.events.at(-1),{id:'2',beatId:'beat',skip:false,depth:0,reached30:false,completed:false});
});

test('skipping near the end and replaying the same section do not inflate milestones',()=>{
  const f=fixture();
  f.play();f.advance(20);f.seek(0);f.advance(20);f.seek(58);f.advance(2);f.finish();
  assert.deepEqual(f.events.map(e=>e.depth),[0,2]); // distinct time only
  assert.deepEqual(f.events.slice(0,1),[{id:'1',beatId:'beat',skip:false,depth:0,reached30:false,completed:false}]);
});

test('consent starts counting from the current position and withdrawal stops recording',()=>{
  const f=fixture();
  f.consent(false);f.play();f.advance(25);
  assert.deepEqual(f.events,[]);
  f.consent(true);f.advance(10);
  assert.equal(f.events.length,1);
  f.consent(false);f.advance(25);f.finish();
  assert.deepEqual(f.events.map(e=>e.depth),[0]);
});

test('cumulative milestones flush once per minute and on changing tracks',()=>{
  const f=fixture(180);f.play();f.advance(18);f.advance(12);f.advance(15);
  assert.equal(f.events.length,1);
  f.advance(15);f.advance(30);f.change();
  assert.deepEqual(f.events.map(e=>[e.depth,e.reached30]),[[0,false],[2,true],[3,true]]);
});

test('a short preview can finish without reaching 30 seconds',()=>{
  const f=fixture(20);
  f.play();f.advance(20);f.finish();
  assert.deepEqual(f.events.at(-1),{id:'1',beatId:'beat',skip:false,depth:5,reached30:false,completed:true});
});

test('search conversion requires a result click followed by playback and counts once',()=>{
  const events=[],handlers={};
  const ctx=vm.createContext({
    document:{addEventListener:(key,fn,capture)=>{handlers[capture?'capture':key]=fn;}},
    window:{addEventListener(){}},audio:{paused:true,addEventListener:(key,fn)=>{handlers[key]=fn;}},
    route:()=>'store',hasOptionalCookieConsent:()=>true,matchingTracks:()=>[{id:'beat'}],
    catalogStatus:'ready',genre:'All beats',query:'Keys',tag:'',activeTrack:'beat',sourceURL:'url',
    crypto:{randomUUID:()=>String(events.length)},setTimeout:()=>1,clearTimeout(){},
    fetch:async (_,opts)=>events.push(JSON.parse(opts.body))
  });
  vm.runInContext(source.slice(source.indexOf('const searchDemandCategory='),source.indexOf('function customOfferForm')),ctx);
  const play=()=>handlers.capture({target:{closest:()=>({dataset:{id:'beat'},closest:()=>true})}});
  handlers.input({target:{id:'search'}});
  play(); // quick click before the debounce
  assert.equal(events.length,1);
  handlers.error();handlers.playing(); // failed request followed by autoplay
  assert.equal(events.length,1);
  play();handlers.playing();play();handlers.playing();
  assert.deepEqual(events.map(e=>[e.id,e.played]),[['0',false],['0',true]]);
  ctx.query='Piano';
  handlers.keydown({target:{id:'search'},key:'Enter'});
  handlers.playing();
  assert.equal(events.length,3);
  play();ctx.hasOptionalCookieConsent=()=>false;
  handlers['jt:cookie-consent']();handlers.playing();
  assert.equal(events.length,3);
});

test('early switch counts once, excluding pauses, finishes and ten seconds',()=>{
  const a=fixture();a.play();a.advance(5);a.pause();assert.equal(a.events.at(-1).skip,false);
  a.change();a.change();assert.equal(a.events.filter(e=>e.skip).length,1);
  const b=fixture();b.play();b.advance(10);b.change();assert.equal(b.events.at(-1).skip,false);
  const c=fixture(6);c.play();c.advance(6);c.finish();c.change();assert.equal(c.events.at(-1).skip,false);
});
