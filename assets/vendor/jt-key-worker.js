// Seller-only analysis, loaded on demand. libsonare 2.0.0 is distributed under Apache-2.0.
import {init,detectKey,detectBpm} from './sonare-2.0.0/analysis.js';

self.onmessage=async({data:{samples,sampleRate}})=>{
  try{
    let energy=0;
    for(const sample of samples)energy+=sample*sample;
    if(samples.length<sampleRate*6||!(energy/samples.length>1e-8))throw Error();
    await init();
    const input={samples,sampleRate};
    const key=detectKey(input);
    self.postMessage({key:key.name,strength:key.confidence,bpm:Math.round(detectBpm(input))});
  }catch{self.postMessage({error:true});}
};
