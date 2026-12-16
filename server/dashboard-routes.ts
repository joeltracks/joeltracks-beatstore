import type {Hono} from 'hono';
import {getCookie} from 'hono/cookie';
import type {Bindings} from './app.ts';
import type {SellerGuard} from './upload-routes.ts';
import {createDashboardRepository,validateFeature,validateLicense,validateOffer,type DashboardDependencies} from './dashboard.ts';
import {validId,UploadError} from './uploads.ts';
import {decideOffer,notifySeller} from './offer-mail.ts';
import {hash as digest,keyedHash} from './security.ts';
export function dashboardConfigured(env:Bindings,d:DashboardDependencies){return Boolean(d.dashboardRepository||env.SUPABASE_URL&&env.SUPABASE_SECRET_KEY);}
export function dashboardRepository(env:Bindings,d:DashboardDependencies){return d.dashboardRepository||createDashboardRepository(env.SUPABASE_URL!,env.SUPABASE_SECRET_KEY!);}
async function handled(c:any,work:()=>Promise<unknown>){try{return c.json(await work());}catch(e){if(e instanceof UploadError)return c.json({error:e.message},e.status);throw e;}}
export function registerDashboardRoutes(app:Hono<{Bindings:Bindings}>,guard:SellerGuard,d:DashboardDependencies){
 app.get('/api/seller/dashboard',c=>guard(c,async hash=>{
  if(!dashboardConfigured(c.env,d))return c.json({error:'Seller management is not configured.'},503);
  return handled(c,()=>dashboardRepository(c.env,d).data(hash));
 }));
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
  return decideOffer(dashboardRepository(c.env,d),d.offerMail,hash,id,data,c.env.APP_ORIGIN!);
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
  if(d.offerMail)await notifySeller(db,d.offerMail,data,saved.reference,c.env.APP_ORIGIN!);
  else if(c.env.VERCEL_HOSTED)console.error(JSON.stringify({event:'offer_sender_unavailable',reference:saved.reference}));
  return saved;
 }));
 app.post('/api/activity',async c=>{
  const choiceCookie=c.env.APP_ORIGIN?.startsWith('https:')?'__Host-jt-cookie-choice':'jt-cookie-choice-local';
  if(getCookie(c,choiceCookie)!=='v1.granted')return c.body(null,204);
  const data=await c.req.json();if(!data||!validId(data.id)||!validId(data.beatId)||!['play','favorite','cart'].includes(data.kind))return c.json({error:'Invalid event.'},400);
  if(dashboardConfigured(c.env,d))await dashboardRepository(c.env,d).event(data.id,data.beatId,data.kind);
  return c.body(null,204);
 });
}
