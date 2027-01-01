import {articleHTML,type guides} from '../guides.js';
import {storefrontOrigin as site} from './domains.ts';
import {validId} from './uploads.ts';
import {initialLicenseSettings} from './license-defaults.ts';

const sections = [
  ['/beats','All beats','Browse R&B, Afro and Trap instrumentals by Joel Tracks. Preview full beats and compare licenses.'],
  ['/rnb-beats','R&B Beats','Listen to R&B instrumentals by Joel Tracks. Compare tempos, keys and license options for your next song.'],
  ['/afro-beats','Afro Beats','Explore Afrobeats instrumentals by Joel Tracks. Play the full beats and choose a license for your release.'],
  ['/trap-beats','Trap Beats','Preview Trap instrumentals by Joel Tracks. Find a tempo and key for your flow and compare beat licenses.']
] as const;
export const publicCollections=sections.map(([path])=>path);
export type SearchOverrides={title:string;description:string;slug:string;version:number};
type Track={relatedIds?:string[];searchOverrides?:SearchOverrides|null;id:string;title:string;genre:string;bpm:number;key:string;tags:string[];duration:number;
  artworkUrl:string;fileAvailability:Record<string,boolean>;status:string;demo?:boolean};
export function published(rows:unknown[]){
  return rows.filter((item):item is Track=>{
    const row=item as Partial<Track>|null;
    return row?.status==='Published'&&!row.demo&&validId(row.id)&&typeof row.title==='string';
  });
}
function slug(text:string){
  return text.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g,'').replace(/&/g,'n')
    .replace(/[^a-z0-9]+/g,'-').slice(0,68).replace(/^-|-$/g,'');
}
export function beatPath(track:Track){
  // Same lossless UUID encoding as short share links. Titles may change.
  const bytes=track.id.replaceAll('-','').match(/../g)!.map(hex=>parseInt(hex,16));
  const identity=btoa(String.fromCharCode(...bytes)).slice(0,22).replaceAll('+','-').replaceAll('/','_');
  return '/beats/'+ (track.searchOverrides?.slug||slug(track.title+' '+(track.genre||''))||'instrumental')+'-'+identity;
}
const esc=(s:unknown)=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function details(t:Track){
  return [t.genre,t.bpm&&t.bpm+' BPM',t.key].filter(Boolean).join(' · ');
}
// Only recognized artist references become type beats. Never treat arbitrary mood tags as artists.
const artistNames=['Drake','Future','21 Savage','PARTYNEXTDOOR','Chris Brown','Big Sean','Kendrick Lamar',
  'Tory Lanez','Kehlani','Summer Walker','Muni Long','Burna Boy','Wizkid','Don Toliver','The Kid LAROI',
  'Juice WRLD','Victony','Rema','Tems','Lil Baby','Roddy Ricch','Rotimi','Coco Jones','H.E.R.','JID',
  'Travis Scott','Gunna','Blxst','Tyga','Bryson Tiller','Yung Bleu','J. Cole','DaniLeigh'];
const normalize=(s:string)=>s.toLowerCase().replaceAll('.','').trim();
const artists=new Map(artistNames.map(name=>[normalize(name),name]));
function references(t:Track){
  return [...new Set((t.tags||[]).map(tag=>artists.get(normalize(tag))).filter((a):a is string=>!!a))];
}
function styleLabel(track:Track){
  const names=references(track).slice(0,2);
  if(names.length)return names.join(' x ')+' Type Beat';
  const tags=(track.tags||[]).map(normalize);
  const style=tags.includes('soulful')?'Soulful ':tags.includes('old school')?'Old School ':'';
  return style+(track.genre||'Instrumental').replace(/ Beats$/,' Beat');
}
// Explicit genre/tag matches only. Keep editorial labels and routes stable
// independently of tag punctuation or the order of published tracks.
const soundCollections = [
  {kind:'instrument',slug:'rnb-guitar-beats',heading:'R&B Guitar Beats',genre:'R&B Beats',tags:['guitar'],
    description:'Try a vocal melody over these guitar-led R&B instrumentals. Compare tempos and keys, then play the full beat before choosing a license.'},
  {kind:'instrument',slug:'afrobeats-guitar-beats',heading:'Afrobeats Guitar Beats',genre:'Afro Beats',tags:['guitar'],
    description:'Explore guitar in Afrobeats. Play a few grooves back to back to find the rhythm that fits your hook.'},
  {kind:'mood',slug:'soulful-rnb-beats',heading:'Soulful R&B Beats',genre:'R&B Beats',tags:['soulful'],
    description:'Find a soulful R&B instrumental for your next song. Listen for space between phrases and try your chorus at different tempos.'},
  {kind:'era',slug:'90s-2000s-rnb-beats',heading:'90s & 2000s R&B Beats',genre:'R&B Beats',
    tags:['90s','1990s','90s rnb','1990s rnb','2000 rnb','2000s','2000s rnb','00s','00s rnb'],
    description:'Revisit R&B from the ’90s and early 2000s. Compare full instrumentals inspired by those decades and choose a key for your vocal range.'},
  {kind:'style',slug:'west-coast-rnb-beats',heading:'West Coast R&B Beats',genre:'R&B Beats',tags:['west coast','west-coast'],
    description:'Try a sung hook and a rap verse over these West Coast R&B instrumentals. Listen for the groove that gives both parts room.'}
] as const;
const tempoCollections = [
  {genre:'R&B Beats',slug:'rnb',min:90,max:100,
    description:'Try your chorus over R&B beats from 90 to 100 BPM. Start with the slowest instrumental and listen for where you can take a breath between lines.'},
  {genre:'Afro Beats',slug:'afrobeats',min:90,max:95,
    description:'Compare Afrobeats instrumentals at 90 to 95 BPM. Sing the same short phrase over each groove to hear how the percussion changes your phrasing.'},
  {genre:'Trap Beats',slug:'trap',min:130,max:145,
    description:'Practice a verse over trap beats from 130 to 145 BPM. Try a half-time delivery first, then double the pace for the last four bars.'}
] as const;
function soundTag(tag:string){
  return normalize(tag).replace(/['’]/g,'').replaceAll('&','n').replace(/\s+/g,' ');
}
export function typeCollections(tracks:Track[]){
  const groups=new Map<string,Track[]>();
  for(const track of tracks)for(const name of references(track)){
    if(!groups.has(name))groups.set(name,[]);
    groups.get(name)!.push(track);
  }
  const artistPages=[...groups].filter(([,items])=>items.length>=3).map(([name,items])=>{
    const heading=name+' Type Beats';
    const bpms=items.map(t=>t.bpm).filter(n=>n>0);
    const range=bpms.length?' ('+Math.min(...bpms)+'–'+Math.max(...bpms)+' BPM)':'';
    return {path:'/beats/'+slug(name)+'-type-beats',heading,title:heading+' | Joel Tracks',
      description:'Listen to '+items.length+' '+name+' type beats by Joel Tracks'+range+'. Compare keys, tempos and license options for your release.',
      ids:items.map(t=>t.id)};
  });
  const soundPages=soundCollections.flatMap(({kind,slug,heading,genre,tags,description})=>{
    const matches=new Set<string>(tags);
    const ids=tracks.filter(t=>t.genre===genre && t.tags?.some(tag=>matches.has(soundTag(tag)))).map(t=>t.id);
    return ids.length<2?[]:[{kind,path:'/beats/'+slug,heading,title:heading+' | Joel Tracks',description,ids}];
  });
  const tempoPages=tempoCollections.flatMap(({genre,slug,min,max,description})=>{
    const items=tracks.filter(t=>t.genre===genre&&t.bpm>=min&&t.bpm<=max);
    if(items.length<3)return [];
    const heading=(genre==='Afro Beats'?'Afrobeats':genre)+' at '+min+'–'+max+' BPM';
    return [{kind:'tempo',path:'/beats/'+slug+'-'+min+'-'+max+'-bpm',heading,
      title:heading+' | Joel Tracks',description,ids:items.sort((a,b)=>a.bpm-b.bpm).map(t=>t.id)}];
  });
  return [...artistPages,...soundPages,...tempoPages];
}
export function relatedIds(track:Track,tracks:Track[]){
  const tags=new Set((track.tags||[]).map(normalize));
  const score=(t:Track)=>(t.tags||[]).filter(tag=>tags.has(normalize(tag))).length;
  return tracks.filter(t=>t.id!==track.id&&t.genre===track.genre)
    .sort((a,b)=>score(b)-score(a)||Math.abs(a.bpm-track.bpm)-Math.abs(b.bpm-track.bpm))
    .slice(0,3).map(t=>t.id);
}
// Editorial defaults for the seven search pilots. Keep the original style for
// storefront search and drop the copy if the seller changes its source tags.
const pilotCopy = new Map<string, {
  genre:string; tags:string[]; subtitle:string; describe:(name:string,facts:string)=>string;
}>([
  ['85fa84e1-e6b7-4695-9fc3-e63d0d43d19f',{
    genre:'Trap Beats',tags:['drake','future','21 savage'],subtitle:'Drake x Future Type Beat',
    describe:(name,facts)=>`Try a verse over “${name}”, a Drake x Future trap beat with a 21 Savage influence. ${facts}. Play the full instrumental and compare licenses.`
  }],
  ['7a8f98fb-cc52-4327-b82a-8bf8a0498676',{
    genre:'R&B Beats',tags:['drake','partynextdoor'],subtitle:'Drake x PARTYNEXTDOOR Type Beat',
    describe:(name,facts)=>`“${name}” is a Drake x PARTYNEXTDOOR type beat for R&B vocals. ${facts}. Hear the full arrangement before choosing a license.`
  }],
  ['13213cb1-a16d-482a-83e0-8fda3f65aaa9',{
    genre:'Afro Beats',tags:['burna boy','wizkid','guitar'],subtitle:'Burna Boy x Wizkid Guitar Type Beat',
    describe:(name,facts)=>`Hear the guitar on “${name}”, a Burna Boy x Wizkid Afrobeats instrumental. ${facts}. Play the full beat and explore licensing options.`
  }],
  ['842e877b-f282-4493-bdb3-61b93502c705',{
    genre:'R&B Beats',tags:['kehlani','summer walker','guitar'],subtitle:'Kehlani x Summer Walker Guitar Type Beat',
    describe:(name,facts)=>`Try your topline over “${name}”, an R&B guitar beat in the style of Kehlani and Summer Walker. ${facts}. Listen in full and compare licenses.`
  }],
  ['550acb29-b4ca-48cb-aa3e-69d45078c03e',{
    genre:'R&B Beats',tags:['summer walker','coco jones','guitar'],subtitle:'Summer Walker Guitar Type Beat',
    describe:(name,facts)=>`Looking for a Summer Walker guitar type beat? Play “${name}”, an R&B instrumental with a Coco Jones influence. ${facts}. Compare licenses for your song.`
  }],
  ['79de9c72-a19e-46e9-9292-baa8151dba27',{
    genre:'Afro Beats',tags:['chris brown','rema'],subtitle:'Chris Brown x Rema Type Beat',
    describe:(name,facts)=>`Play “${name}”, a Chris Brown x Rema type beat. ${facts}. Hear the full Afrobeats instrumental and choose a license for your release.`
  }],
  ['6600e4ff-6ef1-482a-877c-94dd1eca5ad2',{
    genre:'R&B Beats',tags:['old school','2000 rnb'],subtitle:'2000s R&B Type Beat',
    describe:(name,facts)=>`Bring an old-school sound to your next song with “${name}”, a 2000s R&B type beat. ${facts}. Listen from start to finish and compare licenses.`
  }]
]);
export function searchCard(track:Track){
  const style=styleLabel(track);
  const genre=track.genre?.replace(/ Beats$/,'');
  const guitar=(track.tags||[]).some(tag=>normalize(tag)==='guitar');
  const sound=[genre,guitar?'guitar':'','instrumental'].filter(Boolean).join(' ');
  const facts=[track.bpm&&track.bpm+' BPM',track.key].filter(Boolean).join(' · ');
  const copy=pilotCopy.get(track.id);
  if(copy && facts && copy.genre===track.genre && copy.tags.every(tag=>track.tags?.some(t=>normalize(t)===tag))){
    return {path:beatPath(track),style,subtitle:copy.subtitle,
      title:track.searchOverrides?.title||copy.subtitle+' – '+track.title+' | Joel Tracks',
      description:track.searchOverrides?.description||copy.describe(track.title,facts)};
  }
  return {path:beatPath(track),style,title:track.searchOverrides?.title||track.title+' – '+style+' | Joel Tracks',
    description:track.searchOverrides?.description||'Listen to “'+track.title+'”, '+(/^[aeioru]/i.test(sound)?'an ':'a ')+sound+
      ' by Joel Tracks.'+(facts?' '+facts+'.':'')+' Preview the full beat and compare licenses.'};
}
function licenseOffers(track:Track,settings:unknown){
  const saved=(settings as {licenses?:Record<string,{delivery?:string[];price?:number}>}|null)?.licenses;
  return (['basic','premium','unlimited'] as const).flatMap(id=>{
    const base=initialLicenseSettings[id], custom=saved?.[id];
    const files=custom?.delivery?.length?custom.delivery:base.delivery;
    const price=custom?.price??base.price;
    if(!Number.isFinite(price)||price<=0||!files.every(file=>['mp3','wav','stems'].includes(file)&&track.fileAvailability?.[file]===true))return [];
    return [{'@type':'Offer',name:base.name,price,priceCurrency:'USD',url:site+beatPath(track),
      description:files.map(file=>file==='stems'?'Stems':file.toUpperCase()).join(' + ')}];
  });
}

export function renderPublicPage(template:string,path:string,tracks:Track[],settings:unknown,collections=typeCollections(tracks)){
  const section=sections.find(([url])=>url===path);
  const track=section?undefined:tracks.find(t=>beatPath(t)===path);
  const collection=collections.find(c=>c.path===path);
  if(!section&&!track&&!collection)return null;
  const genre=track?.genre??collection?.heading??section?.[1];
  const related=track?(track.relatedIds??relatedIds(track,tracks)):[];
  const byId=new Map(tracks.map(t=>[t.id,t]));
  const visible=track||collection?(collection?.ids??related).map(id=>byId.get(id)!).filter(Boolean):
    tracks.filter(t=>genre==='All beats'||t.genre===genre);
  const browse=collections.filter(c=>c!==collection&&(track?c.ids.includes(track.id):visible.some(t=>c.ids.includes(t.id))));
  const url=site+path;
  const card=track?searchCard(track):undefined;
  const {title,description}=card??collection??{title:(genre==='All beats'?'Beats':genre)+' for Sale | Joel Tracks',description:section![2]};
  const art=track?.artworkUrl;
  const image=art&&/^\/api\/media\/[a-f0-9-]+\/[a-f0-9-]+\/artwork$/.test(art)?site+art:site+'/assets/branding/cut-angle/social-card.jpg';
  const offers=track?licenseOffers(track,settings):[];
  const schema=track?{'@context':'https://schema.org','@type':'Product',name:track.title+' – Beat license',
    url,description,image,brand:{'@type':'Brand',name:'Joel Tracks'},...(offers.length?{offers}:{})}:
    {'@context':'https://schema.org','@type':'CollectionPage',name:title,url,description,
     mainEntity:{'@type':'ItemList',itemListElement:visible.map((t,i)=>({'@type':'ListItem',position:i+1,url:site+beatPath(t),name:t.title}))}};
  const links=sections.map(([href,label])=>'<a href="'+href+'">'+esc(label)+'</a>').join(' · ');
  const summary=track?'<img src="'+esc(image)+'" alt="Cover artwork for '+esc(track.title)+'" width="240" height="240">'+
    '<p>'+esc(details(track))+' · '+Math.floor(track.duration/60)+':'+String(Math.floor(track.duration%60)).padStart(2,'0')+'</p>'+
    '<p>'+esc((track.tags||[]).map(tag=>'#'+tag).join(' '))+'</p><h2>Choose your license</h2><ul>'+
    offers.map(o=>'<li>'+esc(o.name)+' · '+esc(o.description)+' · USD $'+o.price+'</li>').join('')+
    '</ul><a href="/?page=licenses">Compare licenses</a>'+(visible.length?'<h2>Related beats</h2>':''):'';
  const content='<section class="shell page"><nav>'+links+'</nav><h1>'+esc(track?.title||genre)+'</h1><p>'+esc(description)+'</p>'+
    (card?'<p>'+esc(card.subtitle||card.style)+'</p>':'')+summary+
    '<ul>'+visible.map(t=>'<li><a href="'+beatPath(t)+'">'+esc(t.title)+'</a> · '+esc(details(t))+'</li>').join('')+'</ul>'+
    (browse.length?'<nav aria-label="Browse beat collections">'+browse.map(c=>'<a href="'+c.path+'">'+esc(c.heading)+'</a>').join(' · ')+'</nav>':'')+'</section>';
  return renderDocument(template,track?.id||'collection',title,description,url,image,schema,content,track?.title);
}

export function renderGuide(template:string,guide:typeof guides[number]){
  const url=site+'/blog/'+guide.slug;
  const image=site+'/assets/branding/cut-angle/social-card.jpg';
  const schema={'@context':'https://schema.org','@type':'Article',headline:guide.title,url,image,
    description:guide.description,author:{'@type':'Organization',name:'Joel Tracks',url:site}};
  return renderDocument(template,'guide',guide.title+' | Joel Tracks',guide.description,url,image,schema,articleHTML(guide));
}

function renderDocument(template:string,key:string,title:string,description:string,url:string,image:string,schema:object,content:string,beatTitle?:string){
  const meta=[
    '<title>'+esc(title)+'</title>','<link rel="canonical" href="'+url+'">',
    '<meta name="description" content="'+esc(description)+'">',
    ...Object.entries({'og:title':title,'og:description':description,'og:url':url,'og:image':image,
        'og:image:alt':beatTitle?'Cover artwork for '+beatTitle:'Joel Tracks','twitter:image':image})
      .map(([key,value])=>'<meta '+(key.startsWith('og:')?'property':'name')+'="'+key+'" content="'+esc(value)+'">'),
    '<script type="application/ld+json" id="page-schema">'+JSON.stringify(schema).replaceAll('<','\\u003c')+'</script>'
  ].join('\n');
  return template.replace('property="og:type" content="website"','property="og:type" content="'+(key==='guide'?'article':'website')+'"').replace(/(src|href)="(?!https?:|\/|#)/g,'$1="/')
    .replace(/<meta (?:property="og:(?:title|description|url|image[^"]*)"|name="(?:twitter:image|description)") [^>]*>/g,'')
    .replace(/<title>[^<]*<\/title>/,()=>meta)
    .replace('<main id="main" tabindex="-1"></main>',()=>'<main id="main" tabindex="-1" data-rendered="'+key+'">'+content+'</main>');
}
