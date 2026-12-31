import type {PublicMedia} from './publications.ts';

// Only called for verified seller covers or published artwork and with a server-signed R2 URL.
export async function thumbnail(media:PublicMedia,url:string){
  if(media.size>10*1024*1024)return;
  const source=await fetch(url,{signal:AbortSignal.timeout(5000),redirect:'error'});
  if(!source.ok||Number(source.headers.get('content-length'))!==media.size)return;
  const {default:sharp}=await import('sharp');
  const bytes=await sharp(await source.arrayBuffer(),{limitInputPixels:25_000_000})
    .rotate().resize(160,160,{fit:'cover',withoutEnlargement:true}).webp({quality:78}).toBuffer();
  return new Uint8Array(bytes);
}
