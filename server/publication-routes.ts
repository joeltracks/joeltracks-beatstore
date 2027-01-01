import {beatPath,typeCollections,relatedIds,publicCollections,published,searchCard,renderPublicPage} from './store-seo.ts';
import type { CartService } from './cart-reminders.ts';
import type { Hono } from 'hono';
import type { Bindings } from './app.ts';
import type { SellerGuard } from './upload-routes.ts';
import { validId, UploadError } from './uploads.ts';
import { createPublicationRepository,createPublicationStorage,type PublicMedia,type PublicationStorage,type PublicationDependencies } from './publications.ts';
import {dashboardConfigured,dashboardRepository} from './dashboard-routes.ts';
import type {DashboardDependencies} from './dashboard.ts';
import { hash, validToken } from './security.ts';
import { guides } from '../guides.js';
import { renderGuide } from './store-seo.ts';
import { storefrontOrigin } from './domains.ts';

export function publicationRepository(env:Bindings,d:PublicationDependencies){return d.publicationRepository||createPublicationRepository(env.SUPABASE_URL!,env.SUPABASE_SECRET_KEY!);}
export function publicationStorage(env:Bindings,d:PublicationDependencies){return d.publicationStorage||createPublicationStorage('1b4bc53beb85cda4d8618ee8a695585f',env.R2_ACCESS_KEY_ID!,env.R2_SECRET_ACCESS_KEY!);}
export function publicationConfigured(env:Bindings,d:PublicationDependencies){return Boolean(d.publicationRepository||env.SUPABASE_URL&&env.SUPABASE_SECRET_KEY);}
export function storageConfigured(env:Bindings,d:PublicationDependencies){return Boolean(d.publicationStorage||env.R2_ACCESS_KEY_ID&&env.R2_SECRET_ACCESS_KEY);}

// Cache derivatives only after verifying the source. A cache failure must never block a release.
async function coverThumbnail(env:Bindings,storage:PublicationStorage,media:PublicMedia){
  const hit=await storage.readThumbnail?.(media.key).catch(()=>undefined);
  if(hit?.length)return hit;
  const image=await env.thumbnail!(media,await storage.sign(media));
  if(image?.length)await storage.saveThumbnail?.(media.key,image).catch(()=>{});
  return image;
}

export function registerPublicCatalogRoutes(app:Hono<{Bindings:Bindings}>,d:PublicationDependencies&DashboardDependencies&{carts?:CartService},welcomeAvailable?:()=>Promise<boolean>){
  app.get('/robots.txt',c=>{
    if(new URL(c.req.url).origin!==storefrontOrigin)return c.text('User-agent: *\nDisallow: /\n');
    // Google needs the public catalog to render beat pages.
    return c.text(['User-agent: *','Allow: /api/catalog$','Allow: /api/media/','Disallow: /api/',
      'Disallow: /access','Disallow: /studio','Disallow: /*?paymentReference=','',
      'Sitemap: '+storefrontOrigin+'/sitemap.xml',''].join('\n'));
  });
  app.get('/sitemap.xml',async c=>{
    if(new URL(c.req.url).origin!==storefrontOrigin)return c.notFound();
    if(!publicationConfigured(c.env,d))return c.text('Catalog unavailable',503);
    const beats=await publicationRepository(c.env,d).catalog();
    const paths=new Set(['','?page=licenses','?page=faqs','?page=blog','?page=contacts','?page=privacy','?page=terms']);
    for(const guide of guides)paths.add('blog/'+guide.slug);
    for(const path of publicCollections)paths.add(path.slice(1));
    const tracks=published(beats);
    for(const collection of typeCollections(tracks))paths.add(collection.path.slice(1));
    for(const track of tracks)paths.add(beatPath(track).slice(1));
    const urls=Array.from(paths,path=>'  <url><loc>'+storefrontOrigin+'/'+path+'</loc></url>');
    c.header('Content-Type','application/xml; charset=utf-8');
    c.header('Cache-Control','public, max-age=0, s-maxage=60');
    return c.body(['<?xml version="1.0" encoding="UTF-8"?>','<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...urls,'</urlset>',''].join('\n'));
  });
  // Use the same public payload for HTML and the catalog API. Never serialize request or session data.
  // One anonymous snapshot per warm handler. Revalidate against the database on
  // every read, including after writes from another instance or scheduled releases.
  function project(rows:unknown[],settings:unknown){
    const tracks=published(rows);
    const beats=tracks.map(track=>({...track,seo:searchCard(track),relatedIds:relatedIds(track,tracks)}));
    return {beats,typePages:typeCollections(tracks),settings};
  }
  let cached:{url:string;revision:string;data:ReturnType<typeof project>}|undefined;
  async function publicData(env:Bindings){
    const db=publicationConfigured(env,d)?publicationRepository(env,d):null;
    if(env.VERCEL_HOSTED&&db?.changed&&!d.dashboardRepository&&env.SUPABASE_URL){
      const url=env.SUPABASE_URL;
      const prior=cached?.url===url?cached:undefined;
      const fresh=await db.changed(prior?.revision??null);
      if(fresh){
        const data=project(fresh.rows,fresh.settings);
        cached={url,revision:fresh.revision,data};
        return data;
      }
      if(prior)return prior.data;
    }
    const [rows,settings]=await Promise.all([
      db?.catalog()??[],
      dashboardConfigured(env,d)?dashboardRepository(env,d).settings():null
    ]);
    return project(rows,settings);
  }
  async function catalog(env:Bindings){
    const [data,welcome]=await Promise.all([publicData(env),welcomeAvailable?.()]);
    return {...data,...(d.carts?{cartReminders:true}:{}),state:data.beats.length?'ready':'awaiting-publication',
      checkoutAvailable:false,...(welcome?{welcomeOfferAvailable:true}:{})};
  }
  app.get('/blog/:slug',async c=>{
    const url=new URL(c.req.url);
    const local=!c.env.VERCEL_HOSTED&&['localhost','127.0.0.1'].includes(url.hostname);
    const guide=guides.find(g=>url.pathname==='/blog/'+g.slug);
    if(!guide||(url.origin!==storefrontOrigin&&!local)||!c.env.storefrontTemplate)return c.notFound();
    c.header('Cache-Control','public, max-age=0, s-maxage=300');
    return c.html(renderGuide(await c.env.storefrontTemplate(),guide));
  });
  app.on('GET',[...publicCollections,'/beats/:slug'],async c=>{
    const url=new URL(c.req.url);
    const local=!c.env.VERCEL_HOSTED&&['localhost','127.0.0.1'].includes(url.hostname);
    if((url.origin!==storefrontOrigin&&!local)||!c.env.storefrontTemplate)return c.notFound();
    if(!publicationConfigured(c.env,d)&&!local)return c.text('Catalog unavailable',503);
    const [template,data]=await Promise.all([c.env.storefrontTemplate(),catalog(c.env)]);
    const html=renderPublicPage(template,c.req.path,data.beats,data.settings,data.typePages);
    if(!html){
      const renamed=data.beats.find(track=>c.req.path.endsWith(track.seo.path.slice(-23)));
      if(renamed)return c.redirect(renamed.seo.path,301);
      return c.notFound();
    }
    const snapshot=JSON.stringify(data).replaceAll('<','\\u003c');
    c.header('Cache-Control','public, max-age=0, s-maxage=60');
    return c.html(html.replace('</head>',()=>'<script type="application/json" id="public-catalog">'+snapshot+'</script></head>'));
  });
  app.get('/api/catalog',async c=>{
    c.header('Cache-Control','no-store');
    return c.json(await catalog(c.env));
  });
  app.on(['GET','POST'],'/api/beats/:beatId/favorite',async c=>{
    const param=c.req.param('beatId');
    if(!validId(param))return c.json({error:'Beat not found.'},404);
    const id=param.toLowerCase();
    const db=publicationConfigured(c.env,d)?publicationRepository(c.env,d):null;
    if(!db?.favoriteCount||!db.setFavorite)return c.json({error:'The favorite count is temporarily unavailable.'},503);
    try{
      let count:number|null;
      if(c.req.method!=='POST')count=await db.favoriteCount(id);
      else{
        const data=await c.req.json();
        if(!validToken(data?.browserKey)||typeof data.liked!=='boolean')return c.json({error:'Invalid favorite update.'},400);
        count=await db.setFavorite(id,await hash('beat-favorite:'+id+':'+data.browserKey),data.liked);
      }
      return count===null?c.json({error:'Beat not found.'},404):c.json({count});
    }catch(error){
      if(error instanceof UploadError&&error.status===429)return c.json({error:error.message},429);
      throw error;
    }
  });
  app.on(['GET','HEAD'],'/api/media/:beatId/:version/:kind',async c=>{
    c.header('Cache-Control','private, no-store');c.header('Referrer-Policy','no-referrer');
    const {beatId,version,kind}=c.req.param();
    if(!validId(beatId)||!validId(version)||!['preview','artwork'].includes(kind)||!publicationConfigured(c.env,d))return c.json({error:'Media not found.'},404);
    const media=await publicationRepository(c.env,d).media(beatId,version,kind);
    // No arbitrary object-key route, attachment selection, WAVs, stems or agreements.
    if(!media||!/^beats\/[a-f0-9-]{36}\/[a-f0-9-]{36}$/.test(media.key)||
      !(kind==='preview'?media.contentType==='audio/mpeg':['image/jpeg','image/png','image/webp'].includes(media.contentType)))return c.json({error:'Media not found.'},404);
    if(c.req.method==='HEAD'){
      c.header('Content-Type',media.contentType);c.header('Content-Length',String(media.size));c.header('Accept-Ranges','bytes');
      return c.newResponse(null,200);
    }
    if(!storageConfigured(c.env,d))return c.json({error:'Preview storage is temporarily unavailable.'},503);
    const storage=publicationStorage(c.env,d);
    if(kind==='artwork'&&c.req.query('size')==='160'&&c.env.thumbnail){
      const image=await coverThumbnail(c.env,storage,media).catch(()=>undefined);
      if(image){
        c.header('Cache-Control','public, max-age=300, s-maxage=3600');
        c.header('Content-Type','image/webp');
        return c.body(image);
      }
    }
    return c.redirect(await storage.sign(media),302);
  });
}
export function registerSellerPublicationRoutes(app:Hono<{Bindings:Bindings}>,guard:SellerGuard,d:PublicationDependencies){
  for(const action of ['publish','unpublish','schedule'] as const){
    app.post('/api/seller/beats/:beatId/'+action,c=>guard(c,async hash=>{
      const id=c.req.param('beatId');if(!validId(id))return c.json({error:'Beat not found.'},404);
      if(!publicationConfigured(c.env,d))return c.json({error:'Storefront publishing is not configured.'},503);
      try{
        const db=publicationRepository(c.env,d);
        if(action==='unpublish')return c.json(await db.unpublish(hash,id));
        let due:string|null=null;
        if(action==='schedule'){
          if(!db.schedule)return c.json({error:'Scheduling unavailable.'},503);
          const data=await c.req.json();
          if(data?.due===null){await db.schedule(hash,id,null);return c.json({scheduled:false});}
          const time=Date.parse(data?.due);
          if(typeof data?.due!=='string'||!Number.isFinite(time)||time<=Date.now()||time>Date.now()+365*86400000)
            return c.json({error:'Choose a future date within one year.'},400);
          due=new Date(time).toISOString();
        }
        if(!storageConfigured(c.env,d))return c.json({error:'Preview storage is not configured.'},503);
        const candidate=await db.candidate(hash,id),storage=publicationStorage(c.env,d);
        const duration=await storage.inspect(candidate);
        const cover=candidate.cover;
        if(c.env.thumbnail&&storage.saveThumbnail&&cover?.kind==='cover'&&cover.status==='ready'&&
          cover.final_key===`beats/${id}/${cover.id}`&&['image/jpeg','image/png','image/webp'].includes(cover.content_type)){
          await coverThumbnail(c.env,storage,{key:cover.final_key,size:cover.byte_size,contentType:cover.content_type}).catch(()=>{});
        }
        if(due){await db.schedule!(hash,id,due,candidate,duration);return c.json({scheduled:true,due});}
        // SQL rechecks identity/session, verified file IDs and the exact draft snapshot.
        return c.json(await db.publish(hash,id,candidate.snapshot,duration,candidate.previousVersion));
      }catch(error){if(error instanceof UploadError)return c.json({error:error.message},error.status as 400);throw error;}
    }));
  }
}
