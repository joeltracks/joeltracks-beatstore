import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {googleSearch,validateSeo} from '../server/search-console.ts';
import {published,searchCard,relatedIds,typeCollections,renderPublicPage} from '../server/store-seo.ts';

const id='46ba22e6-0bac-4a42-8bdf-ba62b01ecb5c';
test('West Coast tags and artist labels preserve SEO overrides and avoid duplicate two-beat artist pages',()=>{
  const tracks=published(['West Coast','west-coast','blxst'].map((tag,i)=>({
    id:id.slice(0,-1)+i,title:'Track '+i,status:'Published',genre:i===2?'Trap Beats':'R&B Beats',
    tags:i===2?[tag,'west coast']:['Blxst',tag,'Tyga'],bpm:104
  })));
  const pages=typeCollections(tracks.slice(0,2));
  assert.deepEqual(pages.map(p=>p.path),['/beats/west-coast-rnb-beats']);
  assert.deepEqual(typeCollections(tracks).find(p=>p.path.includes('west-coast'))?.ids,tracks.slice(0,2).map(t=>t.id));
  assert.equal(searchCard(tracks[0]).style,'Blxst x Tyga Type Beat');
  assert.ok(typeCollections(tracks).some(p=>p.path==='/beats/blxst-type-beats'));
  assert.equal(searchCard({...tracks[0],searchOverrides:{title:'Saved',description:'',slug:'',version:1}}).title,'Saved');
});
test('seven search pilots keep canonical paths, live facts, overrides and license schema',()=>{
  const cases:[string,string,string[],string,string][]=[
    ['nice guys','Trap Beats',["drake","future","21 savage"],'/beats/nice-guys-trap-beats-hfqE4ea3RpWfw-Y9DUPRnw','Drake x Future type beat'],
    ['Desires','R&B Beats',["partynextdoor","drake","chris brown"],'/beats/desires-rnb-beats-eo-Y-8xSQye4Kov4oEmGdg','Drake x PARTYNEXTDOOR type beat'],
    ['commoner','Afro Beats',["guitar","burna boy","wizkid"],'/beats/commoner-afro-beats-EyE8saFtSCqD4I_aP2WqqQ','Burna Boy x Wizkid guitar type beat'],
    ['Catch a body','R&B Beats',["guitar","kehlani","summer walker"],'/beats/catch-a-body-rnb-beats-hC6He_KCRJO9s2G5NQLHBQ','Kehlani x Summer Walker guitar type beat'],
    ['Disagreement','R&B Beats',["summer walker","coco jones","guitar"],'/beats/disagreement-rnb-beats-VQrLKbTKSMuqPmnUUHjAPg','Summer Walker guitar type beat'],
    ['Best for last','Afro Beats',["chris brown","rema","tems"],'/beats/best-for-last-afro-beats-ed6ccqGeRumSkrqoFR26Jw','Chris Brown x Rema type beat'],
    ['afrodisiac','R&B Beats',["old school","2000 rnb"],'/beats/afrodisiac-rnb-beats-ZgDk_27xSCqHfJTdHspa0g','2000s R&B type beat']
  ];
  const template='<head><title>JT</title></head><main id="main" tabindex="-1"></main>';
  for(const [title,genre,tags,path,target] of cases){
    const uid=Buffer.from(path.slice(-22),'base64url').toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
    const [track]=published([{id:uid,title,genre,tags,status:'Published',bpm:123,key:'G major',duration:180,fileAvailability:{mp3:true,wav:true}}]);
    const card=searchCard(track);
    assert.equal(card.path,path);
    assert.equal(card.subtitle?.toLowerCase(),target.toLowerCase());
    assert.ok(card.title.startsWith(card.subtitle+' – '+title));
    assert.ok(card.description.includes('123 BPM · G major'));
    const html=renderPublicPage(template,path,[track],null)!;
    assert.ok(html.includes('rel="canonical" href="https://www.joeltracks.com'+path+'"'));
    assert.ok(html.includes('<p>'+card.subtitle!.replaceAll('&','&amp;')+'</p>'));
    const schema=JSON.parse(html.match(/id="page-schema">(.+?)<\/script>/)![1]);
    assert.equal(schema.description,card.description);
    assert.equal(schema.offers.length,2);
    const manual=searchCard({...track,searchOverrides:{title:'Manual',description:'Edited',slug:'',version:1}});
    assert.equal(manual.title,'Manual');
    assert.equal(manual.description,'Edited');
    assert.equal(searchCard({...track,tags:[]}).subtitle,undefined);
    assert.equal(searchCard({...track,id}).subtitle,undefined);
  }
});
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
  const reports:any[]=[];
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
    reports.push(data);
    if(data.dimensions[0]==='date')return Response.json({rows:[{keys:[data.startDate],clicks:1}]});
    if(data.dimensions[0]==='query')return Response.json({rows:[{keys:['type beat'],clicks:2}]});
    return Response.json({rows:[{clicks:3}]});
  });
  const result=await googleSearch(config,28) as any;
  assert.equal(result.summary.clicks,3);
  assert.equal(result.previous.clicks,3);
  assert.equal(result.queries[0].clicks,2);
  assert.equal(result.previousQueries[0].keys[0],'type beat');
  assert.equal(result.daily[0].keys[0],result.startDate);
  assert.equal(Date.parse(result.startDate)-Date.parse(result.previousEnd),86400000);
  assert.equal(reports.filter(r=>r.startDate===result.previousStart).length,2);
  assert.equal(reports.filter(r=>r.startDate===result.startDate).length,3);
  assert.ok(reports.every(r=>r.type==='web'&&!r.dimensionFilterGroups&&r.rowLimit===1000));
  const term='r&b + guitar type beat';
  for(let i=0;i<2;i++){
    const trend=await googleSearch(config,28,undefined,term) as any;
    assert.equal(trend.daily[0].clicks,1);
  }
  assert.equal(reports.length,6);
  assert.deepEqual(reports[5].dimensionFilterGroups,[{filters:[{dimension:'query',operator:'equals',expression:term}]}]);
  assert.deepEqual(reports[5].dimensions,['date']);
  for(let i=0;i<2;i++)assert.equal((await googleSearch(config,28,'/beats/test') as any).verdict,'PASS');
  assert.equal(inspections,1);
  await assert.rejects(googleSearch('invalid',7),/Search Console is unavailable/);
});
test('type beat collections reflect only published artist tags and preserve seller edits',()=>{
  const beats=published([['guitar','kehlani','summer walker'],['Kehlani','ballad'],['kehlani','guitar'],['soulful'],['kehlani']].map((tags,i)=>({
    id:id.slice(0,-1)+i,title:'Beat '+i,status:i===4?'Draft':'Published',bpm:95+i,genre:'R&B Beats',tags
  })));
  assert.deepEqual(typeCollections(beats.slice(0,2)),[]);
  const collections=typeCollections(beats);
  const pages=collections.filter(c=>c.path.endsWith('-type-beats'));
  assert.deepEqual(collections.find(c=>c.path==='/beats/rnb-guitar-beats')?.ids,[beats[0].id,beats[2].id]);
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
