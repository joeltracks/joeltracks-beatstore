import {createClient} from '@supabase/supabase-js';
import {UploadError,validId} from './uploads.ts';
import {initialLicenseSettings} from './license-defaults.ts';
export const licenseIds=['basic','premium','unlimited','custom'] as const;
export const featureLabels=['Featured beat','Beat of the month','Top played','Top seller'];
export const searchDemandGenres=['all','rnb','afro','trap'] as const;
export type SearchDemandGenre=typeof searchDemandGenres[number];
export type SearchDemandEvent={id:string;kind:'search'|'tag';term:string;genre:SearchDemandGenre;noResults:boolean;played?:boolean};
export type PreviewListeningEvent={id:string;beatId:string;reached30:boolean;completed:boolean;depth?:number;skip?:boolean};
export interface DashboardRepository{
  security?(hash:string):Promise<unknown>;
  capacity?(hash:string):Promise<unknown>;
  seoCatalog?():Promise<unknown[]>;
  saveSeo?(hash:string,id:string,data:import('./store-seo.ts').SearchOverrides):Promise<unknown>;
  data(hash:string):Promise<unknown>;settings():Promise<unknown>;
  saveSetting(hash:string,key:string,value:unknown,version:number):Promise<unknown>;
  beatTitle?(id:string):Promise<string|undefined>;
  createOffer(data:unknown,emailHash:string):Promise<{reference:string}>;
  reviewProposal?(tokenHash:string,accept:boolean):Promise<unknown>;
  updateOffer(hash:string,id:string,data:unknown,version:number):Promise<unknown>;
  seen(hash:string,kind:string):Promise<void>;event(id:string,beatId:string,kind:string):Promise<void>;
  recordSearchDemand?(event:SearchDemandEvent):Promise<void>;
  searchDemand?(hash:string,days:7|30,genre:SearchDemandGenre):Promise<unknown>;
  previewListening?(event:PreviewListeningEvent):Promise<void>;
  beatTrends?(hash:string,days:7|30,beatId:string|null):Promise<unknown>;
}
export interface DashboardDependencies{
  dashboardRepository?:DashboardRepository;
  offerMail?:(email:import('./resend.ts').TransactionalEmail)=>Promise<string>;
}
export function createDashboardRepository(url:string,key:string):DashboardRepository{
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(10000)})}});
  async function rpc<T>(name:string,args:Record<string,unknown>={}):Promise<T>{const {data,error}=await db.rpc(name,args);if(error){
    if(error.message.includes('PROPOSAL_UNAVAILABLE'))throw new UploadError('This offer is unavailable. Check your latest email or contact Joel Tracks.',410);
    if(error.message.includes('PROPOSAL_INCOMPLETE'))throw new UploadError('Confirm available files, both splits and full contract terms.');
    if(error.code==='42501')throw new UploadError('Seller session expired. Sign in again.',401);
    if(error.message.includes('VERSION_CHANGED'))throw new UploadError('This record changed in another tab. Refresh and review it before saving.',409);
    if(error.message.includes('NOT_PUBLISHED'))throw new UploadError('Choose a currently published beat.',400);
    if(error.message.includes('RATE_LIMIT'))throw new UploadError('Too many requests. Please try again later.',429);
    if(error.code==='PGRST202'&&['jt_record_search_outcome','jt_record_search_demand','jt_seller_search_demand'].includes(name))
      throw new UploadError('Search demand tracking has not been activated.',503);
    if(error.code==='PGRST202'&&['jt_record_preview_depth','jt_record_preview_listening','jt_seller_beat_trends'].includes(name))
      throw new UploadError('Beat trends and listening depth have not been activated.',503);
    throw new Error('DASHBOARD_DATABASE_UNAVAILABLE');}return data as T;}
  return{data:hash=>rpc('jt_seller_dashboard',{p_hash:hash}),settings:()=>rpc('jt_store_settings'),
    saveSetting:(hash,key,value,version)=>rpc('jt_save_store_setting',{p_hash:hash,p_key:key,p_value:value,p_version:version}),
    async beatTitle(id){
      const beats=await rpc<{id:string;title:string}[]>('jt_public_catalog');
      return beats.find(beat=>beat.id===id)?.title;
    },
    createOffer:(data,emailHash)=>rpc('jt_submit_custom_offer',{p_data:data,p_email_hash:emailHash}),
    reviewProposal:(tokenHash,accept)=>rpc('jt_review_proposal',{p_token_hash:tokenHash,p_accept:accept}),
    updateOffer:(hash,id,data,version)=>rpc('jt_issue_proposal',{p_hash:hash,p_id:id,p_data:data,p_version:version}),
    seen:(hash,kind)=>rpc('jt_dashboard_seen',{p_hash:hash,p_kind:kind}),
    event:(id,beatId,kind)=>rpc('jt_record_beat_activity',{p_id:id,p_beat:beatId,p_kind:kind}),
    recordSearchDemand:event=>rpc(event.played===undefined?'jt_record_search_demand':'jt_record_search_outcome',{p_played:event.played,p_id:event.id,p_kind:event.kind,p_term:event.term,p_genre:event.genre,p_no_results:event.noResults}),
    security:hash=>rpc('jt_seller_security',{p_hash:hash}),
    capacity:hash=>rpc('jt_seller_capacity',{p_hash:hash}),
    seoCatalog:()=>rpc('jt_search_catalog',{}),
    saveSeo:(hash,id,data)=>rpc('jt_save_beat_seo',{p_hash:hash,p_id:id,p_title:data.title,p_description:data.description,p_slug:data.slug,p_version:data.version}),
    searchDemand:(hash,days,genre)=>rpc('jt_seller_search_demand',{p_hash:hash,p_days:days,p_genre:genre}),
    previewListening:event=>rpc(event.skip!==undefined?'jt_record_listen':event.depth===undefined?'jt_record_preview_listening':'jt_record_preview_depth',{p_skip:event.skip,p_depth:event.depth,p_id:event.id,p_beat:event.beatId,p_reached_30:event.reached30,p_completed:event.completed}),
    beatTrends:(hash,days,beatId)=>rpc('jt_seller_beat_trends',{p_hash:hash,p_days:days,p_beat:beatId})};
}

export function normalizeSearchDemandTerm(value:unknown):string {
  if(typeof value!=='string'||value.length>112)return '';
  const term=value.normalize('NFKC').trim().replace(/^#/u,'').replace(/\s+/gu,' ').toLowerCase();
  if(term.length<2||term.length>56||term.split(' ').length>6)return '';
  if(!/^[\p{L}\p{N}]+(?:[ &'’\-]+[\p{L}\p{N}]+)*$/u.test(term))return '';
  return (term.match(/[\p{N}]/gu)?.length??0)>6?'':term;
}
function text(value:unknown,max:number,required=false){if(typeof value!=='string'||value.length>max||required&&!value.trim())throw new UploadError('Check the required fields and text lengths.');return value.trim();}
function percent(value:unknown,nullable=false){if(nullable&&(value===null||value===''))return null;if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>100)throw new UploadError('Artist shares must be between 0 and 100.');return Math.round(value*100)/100;}
function price(value:unknown){if(typeof value!=='number'||!Number.isFinite(value)||value<0.01||value>1000000)throw new UploadError('Enter a price between $0.01 and $1,000,000.');return Math.round(value*100)/100;}
export function validateLicense(data:any){
  if(!data||!licenseIds.includes(data.id)||!Number.isInteger(data.version)||data.version<1)throw new UploadError('Choose a valid license version.');
  const id=data.id as typeof licenseIds[number],custom=id==='custom';
  const delivery=custom?[]:data.delivery;
  if(!Array.isArray(delivery)||!custom&&(!delivery.length||delivery.length>3)||delivery.some((v:unknown)=>!['mp3','wav','stems'].includes(String(v))))throw new UploadError('Choose the license delivery files.');
  return {id,name:initialLicenseSettings[id].name,price:custom?null:price(data.price),delivery:[...new Set(delivery)],publishing:custom?50:percent(data.publishing),major:custom?90:percent(data.major),indie:custom?70:percent(data.indie),grant:text(data.grant,4000),limits:text(data.limits,4000),terms:text(data.terms,4000),usageDefaultsVersion:1};
}
export function validateFeature(data:any){
  const isSelection=(id:unknown)=>id===''||validId(id);
  if(!data||!isSelection(data.beatId)||!featureLabels.includes(data.label)||!Number.isInteger(data.version)||data.version<1)
    throw new UploadError('Choose a published beat, label and current settings version.');
  const result:{beatId:string;label:string;topPlayedId?:string;bestSellerId?:string}={beatId:data.beatId,label:data.label};
  for(const field of ['topPlayedId','bestSellerId'] as const){
    if(data[field]===undefined)continue;
    if(!isSelection(data[field]))throw new UploadError('Select a published beat for each spotlight.');
    result[field]=data[field];
  }
  return result;
}
export function validateOffer(data:any,update=false){
  if(!data||(!update&&!validId(data.beatId)))throw new UploadError('Choose a published beat.');
  const values={
    price:price(data.price),
    publishing:percent(data.publishing,update),
    master:percent(data.master,update),
    terms:text(update?data.terms:data.terms??'',4000)
  };
  if(update){if(!['Offer received','Counter offered','Terms agreed','Declined'].includes(data.status)||!Number.isInteger(data.revision)||data.revision<1)throw new UploadError('Choose a valid offer status and revision.');return {...values,status:data.status};}
  const email=text(data.email,254,true).toLowerCase();if(!/^[^\s@<>()\[\],;:"\\\x00-\x1f\x7f]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email))throw new UploadError('Enter a valid email address.');
  return {...values,beatId:data.beatId,artist:text(data.artist,100,true),email};
}
