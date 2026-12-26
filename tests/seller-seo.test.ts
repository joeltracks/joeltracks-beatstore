import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {googleSearch,validateSeo} from '../server/search-console.ts';
import {published,searchCard} from '../server/store-seo.ts';

const id='46ba22e6-0bac-4a42-8bdf-ba62b01ecb5c';
test('seller metadata keeps stable identity and supports restoring defaults',()=>{
  const [beat]=published([{id,status:'Published',title:'Taste',genre:'R&B Beats'}]);
  const base=searchCard(beat);
  const fields={id,title:'New name',description:'New description',slug:'new-name',version:0};
  const edited=searchCard({...beat,searchOverrides:validateSeo(fields)});
  assert.equal(edited.path,'/beats/new-name'+base.path.slice(-23));
  assert.equal(edited.description,fields.description);
  assert.equal(edited.title,fields.title);
  assert.deepEqual(searchCard({...beat,searchOverrides:{title:'',description:'',slug:'',version:1}}),base);
  for(const bad of [{slug:'x/y'},{slug:'A'},{version:-1},{title:'x'.repeat(101)},{id:null}])assert.throws(()=>validateSeo({...fields,...bad}));
});
test('read-only OAuth and Google property, correct dates, URL inspection and safe failures',async t=>{
  assert.deepEqual(await googleSearch(undefined,28),{configured:false});
  const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const config=JSON.stringify({client_email:'test@example.invalid',private_key:privateKey.export({type:'pkcs8',format:'pem'})});
  let inspections=0;
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    const body=String(init.body);
    if(url==='https://oauth2.googleapis.com/token'){
      const jwt=new URLSearchParams(body).get('assertion')!;
      assert.equal(JSON.parse(Buffer.from(jwt.split('.')[1],'base64url').toString()).scope,'https://www.googleapis.com/auth/webmasters.readonly');
      return Response.json({access_token:'mock'});
    }
    const data=JSON.parse(body);
    if(url.includes('urlInspection')){
      inspections++;
      assert.equal(data.inspectionUrl,'https://www.joeltracks.com/beats/test');
      return Response.json({inspectionResult:{indexStatusResult:{verdict:'PASS'}}});
    }
    assert.match(url,/sc-domain%3Ajoeltracks.com/);
    assert.equal(Date.parse(data.endDate)-Date.parse(data.startDate),27*86400000);
    return Response.json({rows:[{clicks:3}]});
  });
  const result=await googleSearch(config,28) as any;
  assert.equal(result.summary.clicks,3);
  for(let i=0;i<2;i++)assert.equal((await googleSearch(config,28,'/beats/test') as any).verdict,'PASS');
  assert.equal(inspections,1);
  await assert.rejects(googleSearch('invalid',7),/Search Console is unavailable/);
});
