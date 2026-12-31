import { createClient } from '@supabase/supabase-js';
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { parseWebStream } from 'music-metadata';
import { UploadError, type Asset } from './uploads.ts';

export interface PublicationCandidate { snapshot: Record<string,unknown>; mp3: Asset; cover: Asset|null; files?:Asset[]; previousVersion:string|null; }
export interface PublicMedia { key:string; contentType:string; size:number; }
export interface PublicationRepository {
  catalog():Promise<unknown[]>;
  changed?(revision:string|null):Promise<{revision:string;rows:unknown[];settings:unknown}|null>;
  favoriteCount?(id:string):Promise<number|null>;
  setFavorite?(id:string,browserHash:string,liked:boolean):Promise<number|null>;
  states(hash:string):Promise<Record<string,unknown>>;
  candidate(hash:string,id:string):Promise<PublicationCandidate>;
  publish(hash:string,id:string,snapshot:Record<string,unknown>,duration:number,previousVersion:string|null):Promise<unknown>;
  schedule?(hash:string,id:string,due:string|null,candidate?:PublicationCandidate,duration?:number):Promise<void>;
  unpublish(hash:string,id:string):Promise<unknown>;
  media(id:string,version:string,kind:string):Promise<PublicMedia|null>;
}
export interface PublicationStorage {
  inspect(candidate:PublicationCandidate):Promise<number>;
  readThumbnail?(key:string):Promise<Uint8Array<ArrayBuffer>|undefined>;
  saveThumbnail?(key:string,image:Uint8Array):Promise<void>;
  sign(media:PublicMedia):Promise<string>;
}
export interface PublicationDependencies { publicationRepository?:PublicationRepository; publicationStorage?:PublicationStorage; }
export const previewLinkSeconds=600;
export function createPublicationRepository(url:string,key:string):PublicationRepository {
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(10000)})}});
  async function rpc<T>(name:string,args:Record<string,unknown>={}):Promise<T>{
    const {data,error}=await db.rpc(name,args);
    if(error){
      if(error.code==='42501')throw new UploadError('Your seller session expired. Sign in again.',401);
      if(error.message.includes('BEAT_NOT_FOUND'))throw new UploadError('Beat not found.',404);
      if(error.message.includes('FAVORITE_RATE_LIMIT'))throw new UploadError('Too many favorite updates. Please try again later.',429);
      if(error.message.includes('PUBLICATION_MP3_REQUIRED'))throw new UploadError('Upload and verify an MP3 before publishing. A WAV upload creates the MP3 automatically.');
      if(error.message.includes('PUBLICATION_PENDING'))throw new UploadError('Finish or cancel incomplete uploads before publishing.',409);
      if(error.message.includes('PUBLICATION_CHANGED'))throw new UploadError('The draft changed during publication. Review it and publish again.',409);
      throw new Error('PUBLICATION_DATABASE_UNAVAILABLE');
    }
    return data as T;
  }
  return {
    changed:revision=>rpc('jt_catalog_if_changed',{p_revision:revision}),
    catalog:()=>rpc('jt_search_catalog'),states:hash=>rpc('jt_publication_states',{p_hash:hash}),
    favoriteCount:id=>rpc('jt_beat_favorite_count',{p_beat:id}),
    setFavorite:(id,browserHash,liked)=>rpc('jt_set_beat_favorite',{p_beat:id,p_browser_hash:browserHash,p_liked:liked}),
    candidate:(hash,id)=>rpc('jt_publication_candidate',{p_hash:hash,p_id:id}),
    publish:(hash,id,snapshot,duration,previousVersion)=>rpc('jt_publish_beat',{p_hash:hash,p_id:id,p_snapshot:snapshot,p_duration:duration,p_previous:previousVersion}),
    schedule:(hash,id,due,candidate,duration)=>rpc('jt_schedule_release',{p_hash:hash,p_id:id,p_due:due,
      p_snapshot:candidate?.snapshot??null,p_duration:duration??null,p_previous:candidate?.previousVersion??null}),
    unpublish:(hash,id)=>rpc('jt_unpublish_beat',{p_hash:hash,p_id:id}),
    media:(id,version,kind)=>rpc('jt_public_media',{p_id:id,p_version:version,p_kind:kind})
  };
}
export function createPublicationStorage(accountId:string,accessKeyId:string,secretAccessKey:string,localEndpoint?:string,Bucket='joeltracks-private'):PublicationStorage {
  const s3=new S3Client({region:'auto',endpoint:localEndpoint||`https://${accountId}.r2.cloudflarestorage.com`,forcePathStyle:true,credentials:{accessKeyId,secretAccessKey},requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED',maxAttempts:2});
  return {
    // Immutable source IDs keep replacements separate. This prefix is never public.
    async readThumbnail(key){
      const result=await s3.send(new GetObjectCommand({Bucket,Key:'thumbnails/v1/'+key+'.webp'}),
        {abortSignal:AbortSignal.timeout(1800)});
      if(!result.Body||result.ContentType!=='image/webp'||!result.ContentLength||result.ContentLength>200000){
        result.Body?.transformToWebStream().cancel().catch(()=>{});
        return;
      }
      return new Uint8Array(await result.Body.transformToByteArray());
    },
    async saveThumbnail(key,image){
      await s3.send(new PutObjectCommand({Bucket,Key:'thumbnails/v1/'+key+'.webp',Body:image,ContentType:'image/webp',IfNoneMatch:'*'}),
        {abortSignal:AbortSignal.timeout(2500)});
    },
    async inspect(candidate){
      for(const asset of candidate.files||[candidate.mp3,candidate.cover].filter((a):a is Asset=>Boolean(a))){
        if(asset.status!=='ready'||!asset.final_key||asset.final_key!==`beats/${asset.beat_id}/${asset.id}`)throw new UploadError('Publish only verified beat files.');
        const head=await s3.send(new HeadObjectCommand({Bucket,Key:asset.final_key}));
        if(head.ContentLength!==asset.byte_size)throw new UploadError('A verified file is missing or changed. Upload it again before publishing.');
      }
      const response=await s3.send(new GetObjectCommand({Bucket,Key:candidate.mp3.final_key!}),{abortSignal:AbortSignal.timeout(240000)});
      if(!response.Body)throw new UploadError('The MP3 could not be read.');
      const stream=response.Body.transformToWebStream();
      try{
        const metadata=await parseWebStream(stream,{mimeType:'audio/mpeg',size:candidate.mp3.byte_size},{duration:true,skipCovers:true});
        const duration=metadata.format.duration;
        if(!duration||!Number.isFinite(duration)||duration>86400||!/Layer 3/.test(metadata.format.codec||''))throw new UploadError('This MP3 has no readable audio duration. Export a fresh MP3 or upload its WAV.');
        return duration;
      }finally{await stream.cancel().catch(()=>{});(response.Body as {destroy?:()=>void}).destroy?.();}
    },
    sign:media=>getSignedUrl(s3,new GetObjectCommand({Bucket,Key:media.key,ResponseContentType:media.contentType,ResponseContentDisposition:'inline',ResponseCacheControl:'no-store'}),{expiresIn:previewLinkSeconds})
  };
}
