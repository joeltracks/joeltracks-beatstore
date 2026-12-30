import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {googleSearch,validateSeo} from '../server/search-console.ts';
import {published,searchCard,relatedIds,typeCollections,renderPublicPage} from '../server/store-seo.ts';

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
test('type beat collections reflect only published artist tags and preserve seller edits',()=>{
  const beats=published([['guitar','kehlani','summer walker'],['Kehlani','ballad'],['kehlani','guitar'],['soulful'],['kehlani']].map((tags,i)=>({
    id:id.slice(0,-1)+i,title:'Beat '+i,status:i===4?'Draft':'Published',bpm:95+i,genre:'R&B Beats',tags
  })));
  assert.deepEqual(typeCollections(beats.slice(0,2)),[]);
  const pages=typeCollections(beats);
  assert.equal(pages.length,1);
  assert.equal(pages[0].path,'/beats/kehlani-type-beats');
  assert.equal(pages[0].ids.length,3);
  assert.equal(searchCard(beats[0]).style,'Kehlani x Summer Walker Type Beat');
  assert.equal(searchCard(beats[3]).style,'Soulful R&B Beat');
  assert.equal(relatedIds(beats[0],beats)[0],beats[2].id);
  const custom={...beats[0],searchOverrides:{title:'Manual',description:'My description',slug:'chosen',version:1}};
  assert.equal(searchCard(custom).title,'Manual');
  assert.equal(searchCard(custom).description,'My description');
  const template='<head><title>JT</title></head><main id="main" tabindex="-1"></main>';
  const html=renderPublicPage(template,pages[0].path,beats,null)!;
  assert.match(html,/<h1>Kehlani Type Beats<\/h1>/);
  assert.match(html,/rel="canonical" href="https:\/\/www.joeltracks.com\/beats\/kehlani-type-beats"/);
  assert.doesNotMatch(html,/Beat 3|Beat 4/);
  assert.equal(renderPublicPage(template,'/beats/guitar-type-beats',beats,null),null);
});
