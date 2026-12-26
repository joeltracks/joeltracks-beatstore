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
type Track={searchOverrides?:SearchOverrides|null;id:string;title:string;genre:string;bpm:number;key:string;tags:string[];duration:number;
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
export function searchCard(track:Track){
  return {path:beatPath(track),title:track.searchOverrides?.title||track.title+' – '+(track.genre||'Instrumental')+' | Joel Tracks',
    description:track.searchOverrides?.description||'Listen to '+track.title+' by Joel Tracks. '+details(track)+'. Preview the full beat and compare licenses.'+
      (track.tags?.length?' Tags: '+track.tags.slice(0,3).join(', ').slice(0,60)+'.':'')};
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

export function renderPublicPage(template:string,path:string,tracks:Track[],settings:unknown){
  const section=sections.find(([url])=>url===path);
  const track=section?undefined:tracks.find(t=>beatPath(t)===path);
  if(!section&&!track)return null;
  const genre=track?.genre??section?.[1];
  const list=tracks.filter(t=>t!==track&&(genre==='All beats'||t.genre===genre));
  const visible=track?list.slice(0,3):list;
  const url=site+path;
  const {title,description}=track?searchCard(track):{title:(genre==='All beats'?'Beats':genre)+' for Sale | Joel Tracks',description:section![2]};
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
  const content='<section class="shell page"><nav>'+links+'</nav><h1>'+esc(track?.title||genre)+'</h1><p>'+esc(description)+'</p>'+summary+
    '<ul>'+visible.map(t=>'<li><a href="'+beatPath(t)+'">'+esc(t.title)+'</a> · '+esc(details(t))+'</li>').join('')+'</ul></section>';
  return template.replace(/(src|href)="(?!https?:|\/|#)/g,'$1="/')
    .replace(/<meta (?:property="og:(?:title|description|url|image[^"]*)"|name="(?:twitter:image|description)") [^>]*>/g,'')
    .replace(/<title>[^<]*<\/title>/,()=>meta)
    .replace('<main id="main" tabindex="-1"></main>',()=>'<main id="main" tabindex="-1" data-rendered="'+(track?.id||'collection')+'">'+content+'</main>');
}
