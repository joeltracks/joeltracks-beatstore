import {createHash} from 'node:crypto';
import {isStorefront,studioOrigin} from './domains.ts';
import {securityAlert} from './security-alerts.ts';

// Burst allowance per visitor per warm instance, refilled continuously over one minute.
export const limits={catalog:90,media:360,preview:90,forms:15,analytics:180};
type Group=keyof typeof limits;
type Counter=Exclude<Group,'preview'>|'deferred'|'auth'|'payment';
type Counts=Partial<Record<Counter,number>>;
type Pressure={alert:number;dbHigh:boolean;emailHigh:boolean};
type Pulse=(counts:Counts)=>Promise<Pressure>;
const pages=/^\/(?:beats(?:\/[\w-]+)?|blog\/[\w-]+|rnb-beats|afro-beats|trap-beats|sitemap\.xml|robots\.txt)$/;
const media=/^\/api\/media\/[a-f\d-]+\/[a-f\d-]+\/(artwork|preview)$/i;
const formPaths=new Set(['/api/cart-reminders/request','/api/welcome-offer','/api/offers','/api/access/request']);
const optional=new Set(['/api/activity','/api/search-demand','/api/preview-listening']);
export function groupFor(path:string,method:string):Group|undefined{
  if(method==='GET'||method==='HEAD'){
    if(pages.test(path)||path==='/api/catalog')return 'catalog';
    const kind=media.exec(path)?.[1];
    if(kind)return kind==='preview'?'preview':'media';
  }
  if(method==='POST'){
    if(formPaths.has(path))return 'forms';
    if(optional.has(path))return 'analytics';
  }
}

// Keep campaign attribution and preview size. Never alter private links, signed
// URLs, versioned static assets, root routing, or any payment parameters.
export function cleanPublicURL(url:URL){
  if(!url.search||!isStorefront(url.origin))return;
  const image=media.test(url.pathname)&&url.pathname.endsWith('/artwork');
  if(!image&&!pages.test(url.pathname))return;
  const clean=new URL(url.href);
  // Vercel appends rewrite captures to the internal query even on clean links.
  // Never redirect solely because of routing metadata.
  const internal=image?'path':/^\/(beats|blog)\//.test(url.pathname)?'slug':'';
  if(internal)clean.searchParams.delete(internal);
  if(image)clean.searchParams.delete('path[]');
  // Redirect only explicit cache-busters. Unknown provider parameters must
  // never produce a redirect back to the exact same public URL.
  if(![...clean.searchParams.keys()].some(key=>/^(v|cb|cachebust|cachebuster|random|nocache|_t|_)$/i.test(key))&&
     !(image&&clean.searchParams.getAll('size').length>1))return;
  const original=clean.href;
  for(const key of new Set(clean.searchParams.keys())){
    if(image?key==='size'&&url.searchParams.get('size')==='160':/^(utm_[a-z_]+|gclid|fbclid|msclkid|ttclid|ref|source|paymentReference|reference|trxref)$/i.test(key))continue;
    clean.searchParams.delete(key);
  }
  if(image&&clean.searchParams.has('size'))clean.search='?size=160';
  if(clean.href!==original)return clean.href;
}

export function databasePulse(url:string,key:string):Pulse{
  return async counts=>{
    const r=await fetch(url+'/rest/v1/rpc/jt_protection_pulse',{
      method:'POST',headers:{apikey:key,'Content-Type':'application/json',
        ...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{})},
      body:JSON.stringify({p_counts:counts}),signal:AbortSignal.timeout(1200)
    });
    if(!r.ok)throw Error('Protection metrics unavailable');
    return r.json();
  };
}

export function protectStore(handler:(r:Request)=>Promise<Response>,pulse:Pulse,now=Date.now){
  const buckets=new Map<string,{tokens:number;at:number}>();
  const salt=crypto.randomUUID();
  function limited(req:Request,group:Group){
    const ip=req.headers.get('x-vercel-forwarded-for')?.split(',')[0].trim();
    if(!ip)return false;
    const id=group+createHash('sha256').update(salt+ip).digest('hex');
    const time=now(),max=limits[group],old=buckets.get(id);
    const balance=old?Math.min(max,old.tokens+Math.max(0,time-old.at)*max/60000):max;
    buckets.delete(id);
    if(buckets.size>=4096)buckets.delete(buckets.keys().next().value!);
    buckets.set(id,{tokens:balance>=1?balance-1:balance,at:time});
    return balance<1;
  }

  let pending:Counts={},nextSample=0,nextFlush=0,validUntil=0;
  let pressure:Pressure|undefined,busy:Promise<void>|undefined;
  function sample(counter?:Counter){
    if(counter)pending[counter]=Math.min(1000000,(pending[counter]||0)+1);
    const t=now();
    if(busy)return busy;
    if(t<nextSample&&(!Object.keys(pending).length||t<nextFlush))return;
    const batch=pending;
    pending={};
    nextSample=t+300000;
    if(Object.keys(batch).length)nextFlush=t+15000;
    busy=pulse(batch).then(data=>{
      if(!data)return;
      pressure=data;validUntil=now()+600000;
      if(data.alert===95)securityAlert('budget_critical');
      else if(data.alert===85)securityAlert('budget_high');
      else if(data.alert===70)securityAlert('budget_watch');
    }).catch(()=>{nextSample=now()+60000;securityAlert('metrics_unavailable');})
      .finally(()=>{busy=undefined;});
    return busy;
  }
  function reject(message:string,status=429){
    return Response.json({error:message},{status,headers:{'Cache-Control':'private, no-store','Retry-After':status===429?'10':'300'}});
  }
  return async (req:Request)=>{
    const url=new URL(req.url),path=url.pathname,store=isStorefront(url.origin);
    const studio=url.origin===studioOrigin;
    if(!studio&&!store)return handler(req);
    const group=store?groupFor(path,req.method):undefined;
    if(group&&limited(req,group)){
      securityAlert('store_rate_limit');
      await sample(group==='preview'?'media':group);
      return reject('Too many requests. Please try again in a few seconds.');
    }
    if(group==='catalog'||group==='media'){
      const clean=cleanPublicURL(url);
      if(clean)return Response.redirect(clean,307);
    }
    const campaign=studio&&path==='/api/seller/audience/start'&&req.method==='POST';
    const report=studio&&path==='/api/seller/security';
    if(group==='analytics'||campaign||report){
      await sample();
      if(validUntil>now()&&pressure?.dbHigh&&group==='analytics'){
        await sample('deferred');
        return new Response(null,{status:204,headers:{'Cache-Control':'no-store'}});
      }
      if(validUntil>now()&&campaign&&(pressure?.emailHigh||pressure?.dbHigh)){
        await sample('deferred');
        return reject('New campaigns are paused at the usage threshold. Check Security before retrying.',503);
      }
    }
    // Never put checkout, webhooks, audio, uploads or delivery behind a monitoring call.
    const [response]=await Promise.all([handler(req),group==='catalog'||group==='forms'?sample():undefined]);
    if(response.status===429&&group==='forms')await sample('forms');
    if(response.status===429&&studio&&/^\/api\/seller\/(login|verify|enroll|recovery\/)/.test(path))await sample('auth');
    if(store&&((path==='/api/webhooks/paystack'&&response.status===401)||
      (response.status===429&&/^\/api\/(quotes|payment-attempts)/.test(path))))await sample('payment');
    return response;
  };
}
