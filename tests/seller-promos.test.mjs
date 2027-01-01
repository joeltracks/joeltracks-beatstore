import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const source=await readFile(new URL('../seller-promos.js',import.meta.url),'utf8');
const publishing=await readFile(new URL('../seller-publishing.js',import.meta.url),'utf8');
const playlist=await readFile(new URL('../playlist.js',import.meta.url),'utf8');
const origin='https://www.joeltracks.com';
const live={id:'519b92f5-7c1a-4316-a5c0-6631c24c3fb2',genre:'R&B Beats',title:'All day',bpm:103,key:'G major',
  tags:['blxst','tyga','west coast'],status:'Published',fileAvailability:{mp3:true,wav:true},assets:[],
  seo:{style:'Blxst x Tyga Type Beat',path:'/beats/all-day-rnb-beats-UZuS9XwaQxalwGYxwkw_sg'}};
function setup(beats=[live]){
  const ctx=vm.createContext({URL,URLSearchParams,atob,storefrontBase:origin,document:new EventTarget(),
    accessAPI:async path=>{assert.equal(path,'catalog');return {beats};},escapeHTML:String,icon:()=>'',
    sellerBeatData:{publishingAvailable:true},uploadRun:{active:false},sellerQueuedFiles:new Map()});
  vm.runInContext(playlist.slice(playlist.indexOf('function expandBeatId'),playlist.indexOf('function shareBeat('))+source+'\n'+publishing,ctx);
  return ctx;
}
test('create promo appears only for published beats and always reads the live snapshot',async()=>{
  const ctx=setup();
  assert.doesNotMatch(ctx.sellerPublicationControls(live),/data-create-promo/);
  assert.match(ctx.sellerPublicationControls({...live,publication:{isPublished:true,needsUpdate:true}}),/data-create-promo/);
  assert.equal(await ctx.publishedPromoBeat(live.id),live);
  for(const item of [{...live,status:'Draft'},{...live,demo:true},{...live,seo:{path:'https://example.org'}},
    {...live,seo:{path:live.seo.path.replace('UZuS','AAAA')}}]){
    await assert.rejects(setup([item]).publishedPromoBeat(live.id));
  }
});
test('every platform and variation has an identifiable canonical URL and only public file details',()=>{
  const ctx=setup(),urls=new Set();
  for(const source of ['youtube','instagram','facebook','tiktok','pinterest']){
    for(const variant of ['preview','prompt','full']){
      const kit=ctx.promoKit(live,source,variant);
      const url=new URL(kit.link);
      assert.equal(url.origin+url.pathname,origin+live.seo.path);
      assert.equal(url.searchParams.get('utm_source'),source);
      assert.equal(url.searchParams.get('utm_content'),variant);
      assert.equal(url.searchParams.get('utm_medium'),'organic_social');
      assert.equal(url.searchParams.get('utm_campaign'),'jt_'+live.id.replaceAll('-',''));
      assert.match(kit.title,/All day/);
      assert.match(kit.hashtags,/#westcoast/);
      assert.equal(kit.files,'MP3 · WAV');
      urls.add(kit.link);
    }
  }
  assert.equal(urls.size,15);
});
