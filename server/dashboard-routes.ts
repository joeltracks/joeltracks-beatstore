import {googleSearch,validateSeo} from './search-console.ts';
import {published,searchCard,beatPath} from './store-seo.ts';
import type {Context,Hono} from 'hono';
import {getCookie} from 'hono/cookie';
import type {Bindings} from './app.ts';
import type {SellerGuard} from './upload-routes.ts';
import {createDashboardRepository,normalizeSearchDemandTerm,searchDemandGenres,validateFeature,validateLicense,validateOffer,type DashboardDependencies,type SearchDemandGenre} from './dashboard.ts';
import {validId,UploadError} from './uploads.ts';
import {decideOffer,notifySeller} from './offer-mail.ts';
import {hash as digest,keyedHash} from './security.ts';
export function dashboardConfigured(env:Bindings,d:DashboardDependencies){return Boolean(d.dashboardRepository||env.SUPABASE_URL&&env.SUPABASE_SECRET_KEY);}
export function dashboardRepository(env:Bindings,d:DashboardDependencies){return d.dashboardRepository||createDashboardRepository(env.SUPABASE_URL!,env.SUPABASE_SECRET_KEY!);}
async function handled(c:any,work:()=>Promise<unknown>){try{return c.json(await work());}catch(e){if(e instanceof UploadError)return c.json({error:e.message},e.status);throw e;}}
function hasAnalyticsConsent(c:Context<{Bindings:Bindings}>){
 const cookie=c.env.APP_ORIGIN?.startsWith('https:')?'__Host-jt-cookie-choice':'jt-cookie-choice-local';
 return getCookie(c,cookie)==='v2.granted';
}
export function registerDashboardRoutes(app:Hono<{Bindings:Bindings}>,guard:SellerGuard,d:DashboardDependencies){
 app.get('/api/seller/seo',c=>guard(c,async()=>handled(c,async()=>{
  const db=dashboardRepository(c.env,d);
  if(!db.seoCatalog)throw new UploadError('Catalog unavailable.',503);
  return {beats:published(await db.seoCatalog()).map(t=>({
    id:t.id,title:t.title,art:t.artworkUrl,hasTags:Boolean(t.tags?.length),
    defaults:searchCard({...t,searchOverrides:null}),saved:t.searchOverrides
  }))};
 })));
 app.post('/api/seller/seo',c=>guard(c,async hash=>handled(c,async()=>{
  const data=await c.req.json(),fields=validateSeo(data),db=dashboardRepository(c.env,d);
  if(!db.saveSeo)throw new UploadError('Editor unavailable.',503);
  return db.saveSeo(hash,data.id,fields);
 })));
 app.get('/api/seller/seo/google',c=>guard(c,async()=>handled(c,async()=>{
  const id=c.req.query('beat'),days=Number(c.req.query('days')??28);
  if(![7,28,90].includes(days))throw new UploadError('Choose a valid period.');
  const term=c.req.query('term');
  if(term!==undefined&&(!term.trim()||term.length>512||id))throw new UploadError('Choose a valid search term.');
  if(!id)return googleSearch(c.env.GSC_SERVICE_ACCOUNT_JSON,days,undefined,term);
  const track=published(await dashboardRepository(c.env,d).seoCatalog?.()??[]).find(t=>t.id===id);
  if(!track)throw new UploadError('Choose a published beat.');
  return googleSearch(c.env.GSC_SERVICE_ACCOUNT_JSON,days,beatPath(track));
 })));
 app.get('/api/seller/security',c=>guard(c,async hash=>handled(c,async()=>{
  const db=dashboardRepository(c.env,d);
  if(!db.security)throw new UploadError('Security report unavailable.',503);
  return db.security(hash);
 })));
 app.get('/api/seller/capacity',c=>guard(c,async hash=>handled(c,async()=>{
  const db=dashboardRepository(c.env,d);
  if(!db.capacity)throw new UploadError('Usage unavailable.',503);
  return db.capacity(hash);
 })));
 app.get('/api/seller/dashboard',c=>guard(c,async hash=>{
  if(!dashboardConfigured(c.env,d))return c.json({error:'Seller management is not configured.'},503);
  return handled(c,()=>dashboardRepository(c.env,d).data(hash));
 }));
 app.get('/api/seller/search-demand',c=>guard(c,async hash=>handled(c,async()=>{
  const days=c.req.query('days')??'30';
  const genre=(c.req.query('genre')??'all') as SearchDemandGenre;
  if((days!=='7'&&days!=='30')||!searchDemandGenres.includes(genre))throw new UploadError('Choose a valid search report period and category.');
  if(!dashboardConfigured(c.env,d))throw new UploadError('Search demand tracking has not been activated.',503);
  const db=dashboardRepository(c.env,d);
  if(!db.searchDemand)throw new UploadError('Search demand tracking has not been activated.',503);
  return db.searchDemand(hash,days==='7'?7:30,genre);
 })));
 app.get('/api/seller/beat-trends',c=>guard(c,async hash=>handled(c,async()=>{
  const days=c.req.query('days')??'30';
  const beatId=c.req.query('beat')||null;
  if((days!=='7'&&days!=='30')||(beatId!==null&&!validId(beatId)))throw new UploadError('Choose a valid beat and trend period.');
  const db=dashboardConfigured(c.env,d)?dashboardRepository(c.env,d):null;
  if(!db?.beatTrends)throw new UploadError('Beat trends and listening depth have not been activated.',503);
  return db.beatTrends(hash,days==='7'?7:30,beatId);
 })));
 app.post('/api/seller/settings/:kind',c=>guard(c,async hash=>handled(c,async()=>{
  if(!dashboardConfigured(c.env,d))throw new UploadError('Settings are unavailable.',503);
  const data=await c.req.json(),kind=c.req.param('kind');
  const db=dashboardRepository(c.env,d);
  if(kind==='feature'){
    const value=validateFeature(data);
    const ids=[value.topPlayedId,value.bestSellerId].filter((id):id is string=>Boolean(id));
    if(ids.length){
      const {catalog}=await db.data(hash) as {catalog?:{id:string}[]};
      if(ids.some(id=>!catalog?.some(beat=>beat.id===id)))throw new UploadError('Choose a currently published beat.');
    }
    // Older dashboards may still save only the featured beat and label.
    if(value.topPlayedId===undefined||value.bestSellerId===undefined){
      const {feature}=await db.settings() as {feature?:{topPlayedId?:string;bestSellerId?:string}};
      value.topPlayedId??=feature?.topPlayedId??'';
      value.bestSellerId??=feature?.bestSellerId??'';
    }
    return db.saveSetting(hash,'feature',value,data.version);
  }
  if(kind==='license'){
    const value=validateLicense(data);
    return db.saveSetting(hash,'license.'+data.id,value,data.version);
  }
  throw new UploadError('Settings not found.',404);
 })));
 app.post('/api/seller/offers/:id',c=>guard(c,async hash=>handled(c,async()=>{
  const id=c.req.param('id'),data=await c.req.json();if(!validId(id))throw new UploadError('Offer not found.',404);
  return decideOffer(dashboardRepository(c.env,d),d.offerMail,hash,id,data,c.env.STORE_ORIGIN ?? c.env.APP_ORIGIN);
 })));
 app.post('/api/seller/seen',c=>guard(c,async hash=>handled(c,async()=>{
  const kind=(await c.req.json())?.kind;if(!['offers','payments'].includes(kind))throw new UploadError('Unknown notification section.');
  await dashboardRepository(c.env,d).seen(hash,kind);return {saved:true};
 })));
}
export function registerPublicManagementRoutes(app:Hono<{Bindings:Bindings}>,d:DashboardDependencies){
 app.post('/api/offers/review',c=>handled(c,async()=>{
  const data=await c.req.json();
  if(typeof data?.token!=='string'||!/^[a-f0-9]{64}$/.test(data.token)||typeof data.accept!=='boolean')
    throw new UploadError('Open the private link in your email.');
  if(!dashboardConfigured(c.env,d))throw new UploadError('Offer review is unavailable.',503);
  const db=dashboardRepository(c.env,d);
  if(!db.reviewProposal)throw new UploadError('Offer review is unavailable.',503);
  return db.reviewProposal(await digest(data.token),data.accept);
 }));
 app.post('/api/offers',c=>handled(c,async()=>{
  if(!dashboardConfigured(c.env,d)||!c.env.SELLER_SESSION_SECRET&&!d.dashboardRepository)throw new UploadError('Custom offers are temporarily unavailable. Email JT instead.',503);
  const data=validateOffer(await c.req.json());
  if(!('email' in data))throw new UploadError('Enter your email address.');
  const db=dashboardRepository(c.env,d);
  const saved=await db.createOffer(data,await keyedHash(c.env.SELLER_SESSION_SECRET||'isolated-test-only',data.email));
  if(d.offerMail)await notifySeller(db,d.offerMail,data,saved.reference,c.env.STUDIO_ORIGIN ?? c.env.APP_ORIGIN);
  else if(c.env.VERCEL_HOSTED)console.error(JSON.stringify({event:'offer_sender_unavailable',reference:saved.reference}));
  return saved;
 }));
 app.post('/api/activity',async c=>{
  if(!hasAnalyticsConsent(c))return c.body(null,204);
  const data=await c.req.json();if(!data||!validId(data.id)||!validId(data.beatId)||!['play','favorite','cart'].includes(data.kind))return c.json({error:'Invalid event.'},400);
  if(dashboardConfigured(c.env,d))await dashboardRepository(c.env,d).event(data.id,data.beatId,data.kind);
  return c.body(null,204);
 });
 app.post('/api/search-demand',async c=>{
  if(!hasAnalyticsConsent(c))return c.body(null,204);
  const data=await c.req.json();
  if(!data||!validId(data.id)||(data.kind!=='search'&&data.kind!=='tag')||!searchDemandGenres.includes(data.genre)||typeof data.noResults!=='boolean'||
    (data.played!==undefined&&(typeof data.played!=='boolean'||(data.played&&(data.kind!=='search'||data.noResults)))))
    return c.json({error:'Invalid search event.'},400);
  const term=normalizeSearchDemandTerm(data.term);
  if(!term||!dashboardConfigured(c.env,d))return c.body(null,204);
  const db=dashboardRepository(c.env,d);
  try{await db.recordSearchDemand?.({id:data.id,kind:data.kind,term,genre:data.genre,...(data.played===undefined?{}:{played:data.played}),noResults:data.kind==='search'&&data.noResults});}
  catch(error){if(!(error instanceof UploadError&&error.status===503))throw error;}
  return c.body(null,204);
 });
 app.post('/api/preview-listening',async c=>{
  if(!hasAnalyticsConsent(c))return c.body(null,204);
  const data=await c.req.json();
  if(!data||!validId(data.id)||!validId(data.beatId)||typeof data.reached30!=='boolean'||typeof data.completed!=='boolean'||
    (data.skip!==undefined&&(typeof data.skip!=='boolean'||data.depth===undefined||(data.skip&&(data.completed||data.reached30))))||
    (data.depth!==undefined&&(!Number.isInteger(data.depth)||data.depth<0||data.depth>5||(data.depth===5)!==data.completed)))
    return c.json({error:'Invalid listening event.'},400);
  if(!dashboardConfigured(c.env,d))return c.body(null,204);
  try{await dashboardRepository(c.env,d).previewListening?.({id:data.id,beatId:data.beatId,...(data.skip===undefined?{}:{skip:data.skip}),...(data.depth===undefined?{}:{depth:data.depth}),reached30:data.reached30,completed:data.completed});}
  catch(error){if(!(error instanceof UploadError&&error.status===503))throw error;}
  return c.body(null,204);
 });
}
