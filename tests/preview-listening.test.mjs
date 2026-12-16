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
  assert.deepEqual(f.events,[
    {id:'1',beatId:'beat',reached30:false,completed:false},
    {id:'1',beatId:'beat',reached30:true,completed:false},
    {id:'1',beatId:'beat',reached30:true,completed:true}
  ]);
  f.seek(0);f.play();
  assert.deepEqual(f.events.at(-1),{id:'2',beatId:'beat',reached30:false,completed:false});
});

test('skipping near the end and replaying the same section do not inflate milestones',()=>{
  const f=fixture();
  f.play();f.advance(20);f.seek(0);f.advance(20);f.seek(58);f.advance(2);f.finish();
  assert.deepEqual(f.events,[{id:'1',beatId:'beat',reached30:false,completed:false}]);
});

test('consent starts counting from the current position and withdrawal stops recording',()=>{
  const f=fixture();
  f.consent(false);f.play();f.advance(25);
  assert.deepEqual(f.events,[]);
  f.consent(true);f.advance(10);
  assert.equal(f.events.length,1);
  f.consent(false);f.advance(25);f.finish();
  assert.deepEqual(f.events,[{id:'1',beatId:'beat',reached30:false,completed:false}]);
});

test('a short preview can finish without reaching 30 seconds',()=>{
  const f=fixture(20);
  f.play();f.advance(20);f.finish();
  assert.deepEqual(f.events.at(-1),{id:'1',beatId:'beat',reached30:false,completed:true});
});
