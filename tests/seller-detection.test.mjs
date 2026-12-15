import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {init,detectBpm,detectKey} from '../assets/vendor/sonare-2.0.0/analysis.js';

const code=await readFile(new URL('../assets/vendor/jt-detection.js',import.meta.url),'utf8');
function editor(){
  const workers=[],events={},fields={bpm:{value:''},key:{value:''}},status={},button={};
  const panel={classList:{add(){},remove(){}},querySelector:s=>s==='button'?button:status};
  const form={isConnected:true,dataset:{},elements:{namedItem:n=>fields[n]},querySelector:()=>panel};
  let starts=0;
  const context=vm.createContext({
    document:{addEventListener:(n,f)=>events[n]=f},window:{addEventListener(){}},
    Worker:class{postMessage(){workers.push(this);}terminate(){}},
    OfflineAudioContext:class{decodeAudioData(){return {length:10,getChannelData:()=>new Float32Array(10)};}},
    uploadRun:{active:false},sellerQueuedFiles:new Map([['wav',1]]),sellerMissingDetails:()=>[],
    scheduleSellerFiles:()=>starts++,setTimeout(){},clearTimeout(){}
  });
  const detection=vm.runInContext(code+'\nsellerDetection',context);
  async function select(name){
    detection.start(form,new File(['data'],name));
    await new Promise(resolve=>setImmediate(resolve));
    const worker=workers.at(-1);
    return data=>worker.onmessage({data});
  }
  return {detection,form,fields,status,select,events,starts:()=>starts};
}

test('explicit tempo and key tokens are parsed without treating track numbers as tempo',()=>{
  const {detection:{filename}}=editor();
  assert.deepEqual({...filename('Midnight_140BPM_F#min.wav')},{bpm:'140',key:'F# minor'});
  assert.deepEqual({...filename('Beat 107 [BPM 96] (Bb Major).mp3')},{bpm:'96',key:'Bb major'});
  assert.deepEqual({...filename('Beat 107 808.wav')},{bpm:'',key:''});
});
test('manual input wins, stale results are ignored and replaying a result cannot restart uploads',async()=>{
  const e=editor(),first=await e.select('old.wav'),second=await e.select('new.wav');
  first({bpm:80,key:'E major',strength:1});
  assert.equal(e.fields.bpm.value,'');
  e.fields.key.value='F minor';e.events.input({target:{form:e.form,name:'key'}});
  second({bpm:110,key:'A major',strength:.8});second({bpm:140,key:'G major',strength:.9});
  assert.equal(e.fields.key.value,'F minor');assert.equal(e.fields.bpm.value,'110');assert.equal(e.starts(),1);
});
test('weak keys remain suggestions and filename fields survive decoder failure',async()=>{
  const e=editor();
  (await e.select('demo.wav'))({bpm:90,key:'A minor',strength:.3});
  assert.equal(e.fields.key.value,'');assert.match(e.status.textContent,/uncertain/);
  (await e.select('demo_118bpm_C#m.mp3'))({error:true});
  assert.equal(e.fields.key.value,'C# minor');assert.equal(e.fields.bpm.value,'118');
  assert.match(e.status.textContent,/manually/);
});
test('vendored analysis engine recognizes a C major progression at 120 BPM',async()=>{
  await init();
  const sampleRate=22050,chords=[[60,64,67],[65,69,72],[67,71,74],[60,64,67]];
  const samples=Float32Array.from({length:sampleRate*16},(_,i)=>{
    const t=i/sampleRate,d=t%0.5;
    let x=.55*Math.sin(2*Math.PI*68*d)*Math.exp(-28*d);
    for(const midi of chords[Math.floor(t/2)%4])x+=.13*Math.sin(2*Math.PI*440*2**((midi-69)/12)*t);
    return x;
  });
  assert.equal(detectKey({samples,sampleRate}).name,'C major');
  assert.equal(Math.round(detectBpm({samples,sampleRate})),120);
});
