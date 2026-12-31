import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {thumbnail} from '../server/thumbnail.ts';

test('large covers produce 160px WebP and reject mismatched lengths',async t=>{
 const png=await sharp({create:{width:960,height:720,channels:3,background:'#234067'}}).png().toBuffer();
 const media={key:'cover',contentType:'image/png',size:png.length};
 t.mock.method(globalThis,'fetch',async()=>new Response(new Uint8Array(png),{headers:{'Content-Length':String(png.length)}}));
 const out=await thumbnail(media,'https://r2.example/cover');
 assert(out);
 const {format,width,height}=await sharp(out).metadata();
 assert.deepEqual([format,width,height],['webp',160,160]);
 assert.equal(await thumbnail({...media,size:1},'https://r2.example/cover'),undefined);
});
