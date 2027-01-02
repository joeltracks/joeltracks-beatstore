import {storefrontOrigin} from './domains.ts';
import {UploadError,validId} from './uploads.ts';

const property='sc-domain:joeltracks.com';
const tokenUrl='https://oauth2.googleapis.com/token';
const encode=(v:string)=>btoa(v).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const cache=new Map<string,{until:number,value:unknown}>();
let auth:{source:string,token:string,until:number}|undefined;

export function validateSeo(data:any){
  if(!validId(data?.id)||!Number.isInteger(data.version)||data.version<0||data.version>2147483646||
    typeof data.title!=='string'||data.title.length>100||typeof data.description!=='string'||data.description.length>320||
    typeof data.slug!=='string'||data.slug.length>68||(data.slug&&!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(data.slug)))
    throw new UploadError('Check the beat, field lengths and URL slug.');
  return {title:data.title.trim(),description:data.description.trim(),slug:data.slug,version:data.version};
}

async function post(url:string,body:string,token?:string){
  const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(9000),body,
    headers:token?{Authorization:'Bearer '+token,'Content-Type':'application/json'}:{'Content-Type':'application/x-www-form-urlencoded'}});
  if(!response.ok)throw new Error('Google request failed');
  return await response.json() as any;
}
async function access(source:string){
  if(auth?.source===source&&auth.until>Date.now())return auth.token;
  const {client_email,private_key}=JSON.parse(source);
  const iat=Math.floor(Date.now()/1000);
  const message=encode(JSON.stringify({alg:'RS256',typ:'JWT'}))+'.'+encode(JSON.stringify({
    iss:client_email,scope:'https://www.googleapis.com/auth/webmasters.readonly',aud:tokenUrl,iat,exp:iat+3600
  }));
  const bytes=Uint8Array.from(atob(private_key.replace(/-----[^-]+-----|\s/g,'')),c=>c.charCodeAt(0));
  const key=await crypto.subtle.importKey('pkcs8',bytes,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
  const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,new TextEncoder().encode(message));
  const assertion=message+'.'+encode(String.fromCharCode(...new Uint8Array(signature)));
  const {access_token}=await post(tokenUrl,new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}).toString());
  if(!access_token)throw new Error('Authorization failed');
  if(auth?.source!==source)cache.clear();
  auth={source,token:access_token,until:Date.now()+3300000};
  return access_token as string;
}

export async function googleSearch(source:string|undefined,days:number,path?:string,term?:string){
  if(!source)return {configured:false};
  try{
    const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Los_Angeles'}).format(new Date());
    const key=path||JSON.stringify([today,days,term]),hit=cache.get(key);
    if(auth?.source===source&&hit&&hit.until>Date.now())return hit.value;
    const token=await access(source);
    let value;
    if(path){
      const result=await post('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect',
        JSON.stringify({inspectionUrl:storefrontOrigin+path,siteUrl:property,languageCode:'en-US'}),token);
      const index=result.inspectionResult?.indexStatusResult;
      value={configured:true,verdict:index?.verdict||'UNKNOWN',coverage:index?.coverageState||'Status unavailable',crawl:index?.lastCrawlTime};
    }else{
      const date=(offset:number)=>new Date(Date.parse(today)-offset*86400000).toISOString().slice(0,10);
      const startDate=date(days),endDate=date(1);
      const previousStart=date(2*days),previousEnd=date(days+1);
      async function rows(dimensions:string[],previous=false){
        const range=previous?{startDate:previousStart,endDate:previousEnd}:{startDate,endDate};
        const dimensionFilterGroups=term?[{filters:[{dimension:'query',operator:'equals',expression:term}]}]:undefined;
        const response=await post('https://www.googleapis.com/webmasters/v3/sites/'+encodeURIComponent(property)+'/searchAnalytics/query',
          JSON.stringify({...range,dimensions,dimensionFilterGroups,type:'web',dataState:'all',rowLimit:1000}),token);
        return response.rows||[];
      }
      if(term){
        value={configured:true,startDate,endDate,daily:await rows(['date'])};
      }else{
        // Property totals include anonymized queries. Never derive them by adding visible rows.
        const [summary,queries,previous,previousQueries,daily]=await Promise.all([
          rows([]),rows(['query']),rows([],true),rows(['query'],true),rows(['date'])
        ]);
        value={configured:true,startDate,endDate,previousStart,previousEnd,summary:summary[0]||null,
          previous:previous[0]||null,queries,previousQueries,daily};
      }
    }
    if(cache.size>=500)cache.delete(cache.keys().next().value!);
    cache.set(key,{value,until:Date.now()+600000});
    return value;
  }catch{
    throw new UploadError('Google Search Console is unavailable. Check property access and try again.',503);
  }
}
