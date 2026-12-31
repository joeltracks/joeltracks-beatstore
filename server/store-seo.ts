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
  'Travis Scott','Gunna'];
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
export function typeCollections(tracks:Track[]){
  const groups=new Map<string,Track[]>();
  for(const track of tracks)for(const name of references(track)){
    if(!groups.has(name))groups.set(name,[]);
    groups.get(name)!.push(track);
  }
  return [...groups].filter(([,items])=>items.length>=3).map(([name,items])=>{
    const heading=name+' Type Beats';
    const bpms=items.map(t=>t.bpm).filter(n=>n>0);
    const range=bpms.length?' ('+Math.min(...bpms)+'–'+Math.max(...bpms)+' BPM)':'';
    return {path:'/beats/'+slug(name)+'-type-beats',heading,title:heading+' | Joel Tracks',
      description:'Listen to '+items.length+' '+name+' type beats by Joel Tracks'+range+'. Compare keys, tempos and license options for your release.',
      ids:items.map(t=>t.id)};
  });
}
export function relatedIds(track:Track,tracks:Track[]){
  const tags=new Set((track.tags||[]).map(normalize));
  const score=(t:Track)=>(t.tags||[]).filter(tag=>tags.has(normalize(tag))).length;
  return tracks.filter(t=>t.id!==track.id&&t.genre===track.genre)
    .sort((a,b)=>score(b)-score(a)||Math.abs(a.bpm-track.bpm)-Math.abs(b.bpm-track.bpm))
    .slice(0,3).map(t=>t.id);
}
export function searchCard(track:Track){
  const style=styleLabel(track);
  const genre=track.genre?.replace(/ Beats$/,'');
  const guitar=(track.tags||[]).some(tag=>normalize(tag)==='guitar');
  const sound=[genre,guitar?'guitar':'','instrumental'].filter(Boolean).join(' ');
  const facts=[track.bpm&&track.bpm+' BPM',track.key].filter(Boolean).join(' · ');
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
  const visible=track?related.map(id=>tracks.find(t=>t.id===id)!):
    tracks.filter(t=>collection?collection.ids.includes(t.id):genre==='All beats'||t.genre===genre);
  const browse=collections.filter(c=>c!==collection&&(track?c.ids.includes(track.id):visible.some(t=>c.ids.includes(t.id))));
  const url=site+path;
  const {title,description}=track?searchCard(track):collection??{title:(genre==='All beats'?'Beats':genre)+' for Sale | Joel Tracks',description:section![2]};
  const art=track?.artworkUrl;
  const image=art&&/^\/api\/media\/[a-f0-9-]+\/[a-f0-9-]+\/artwork$/.test(art)?site+art:site+'/assets/branding/cut-angle/social-card.jpg';
  const offers=track?licenseOffers(track,settings):[];
  const schema=track?{'@context':'https://schema.org','@type':'Product',name:track.title+' – Beat license',
    url,description,image,brand:{'@type':'Brand',name:'Joel Tracks'},...(offers.length?{offers}:{})}:
    {'@context':'https://schema.org','@type':'CollectionPage',name:title,url,description,
     mainEntity:{'@type':'ItemList',itemListElement:visible.map((t,i)=>({'@type':'ListItem',position:i+1,url:site+beatPath(t),name:t.title}))}};
  const meta=[
    '<title>'+esc(title)+'</title>','<link rel="canonical" href="'+url+'">',
    '<meta name="description" content="'+esc(description)+'">',
    ...Object.entries({'og:title':title,'og:description':description,'og:url':url,'og:image':image,
        'og:image:alt':track?'Cover artwork for '+track.title:'Joel Tracks','twitter:image':image})
      .map(([key,value])=>'<meta '+(key.startsWith('og:')?'property':'name')+'="'+key+'" content="'+esc(value)+'">'),
    '<script type="application/ld+json" id="page-schema">'+JSON.stringify(schema).replaceAll('<','\\u003c')+'</script>'
  ].join('\n');
  const links=sections.map(([href,label])=>'<a href="'+href+'">'+esc(label)+'</a>').join(' · ');
  const summary=track?'<img src="'+esc(image)+'" alt="Cover artwork for '+esc(track.title)+'" width="240" height="240">'+
    '<p>'+esc(details(track))+' · '+Math.floor(track.duration/60)+':'+String(Math.floor(track.duration%60)).padStart(2,'0')+'</p>'+
    '<p>'+esc((track.tags||[]).map(tag=>'#'+tag).join(' '))+'</p><h2>Choose your license</h2><ul>'+
    offers.map(o=>'<li>'+esc(o.name)+' · '+esc(o.description)+' · USD $'+o.price+'</li>').join('')+
    '</ul><a href="/?page=licenses">Compare licenses</a>'+(visible.length?'<h2>Related beats</h2>':''):'';
  const content='<section class="shell page"><nav>'+links+'</nav><h1>'+esc(track?.title||genre)+'</h1><p>'+esc(description)+'</p>'+
    (track?'<p>'+esc(styleLabel(track))+'</p>':'')+summary+
    '<ul>'+visible.map(t=>'<li><a href="'+beatPath(t)+'">'+esc(t.title)+'</a> · '+esc(details(t))+'</li>').join('')+'</ul>'+
    (browse.length?'<nav aria-label="Browse type beats">'+browse.map(c=>'<a href="'+c.path+'">'+esc(c.heading)+'</a>').join(' · ')+'</nav>':'')+'</section>';
  return template.replace(/(src|href)="(?!https?:|\/|#)/g,'$1="/')
    .replace(/<meta (?:property="og:(?:title|description|url|image[^"]*)"|name="(?:twitter:image|description)") [^>]*>/g,'')
    .replace(/<title>[^<]*<\/title>/,()=>meta)
    .replace('<main id="main" tabindex="-1"></main>',()=>'<main id="main" tabindex="-1" data-rendered="'+(track?.id||'collection')+'">'+content+'</main>');
}
