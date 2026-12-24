import type { Hono } from 'hono';
import { createClient } from '@supabase/supabase-js';
import { hash, keyedHash, randomToken, validToken } from './security.ts';
import { validId } from './uploads.ts';
import { isCheckoutEmail } from './checkout.ts';
import type { TransactionalEmail } from './resend.ts';
import type { Bindings } from './app.ts';

type Rpc=(name:string,args:Record<string,unknown>)=>Promise<unknown>;
export type CartService={
  rpc:Rpc;
  key:string;
  send:(mail:TransactionalEmail)=>Promise<string>;
};
export function cartService(url:string,role:string,key:string,send:CartService['send']):CartService{
  const db=createClient(url,role,{auth:{persistSession:false,autoRefreshToken:false}});
  return {key,send,async rpc(name,args){
    const {data,error}=await db.rpc(name,args);
    if(error)throw Error('Cart service unavailable');
    return data;
  }};
}

export function registerCarts(app:Hono<{Bindings:Bindings}>,service:CartService|undefined){
  app.post('/api/cart-reminders/:action',async c=>{
    if(!service)return c.json({error:'Reminders are unavailable.'},503);
    const action=c.req.param('action');
    const data=await c.req.json();
    if(action==='request'){
      const email=typeof data?.email==='string'?data.email.trim().toLowerCase():'';
      const rows=data?.items;
      if(data?.optIn!==true||!isCheckoutEmail(email)||!/^[^\s@<>()\[\],;:"\\]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email)||
        !Array.isArray(rows)||!rows.length||rows.length>30||
        !rows.every(i=>validId(i?.beatId)&&['basic','premium','unlimited'].includes(i.tierId))||
        new Set(rows.map(i=>i.beatId)).size!==rows.length)
        return c.json({error:'Check your email, cart and reminder choice.'},400);
      const token=randomToken();
      const ip=c.req.header('x-vercel-forwarded-for')||'local';
      const accepted=await service.rpc('jt_request_cart',{p_email:email,p_items:rows.map(({beatId,tierId})=>({beatId,tierId})),
        p_cancel:await hash(token),p_ip:await keyedHash(service.key,'cart/'+ip)});
      if(!accepted)return c.json({error:'Reminder unavailable. Check your cart or try again later.'},429);
      return c.json({token},202);
    }
    if(!['restore','cancel','unsubscribe'].includes(action)||!validToken(data?.token))return c.json({error:'Invalid link.'},400);
    const result=await service.rpc('jt_cart_action',{p_action:action,p_hash:await hash(data.token)});
    if(!result)return c.json({error:'This reminder link has expired or was already used.'},410);
    return c.json(action==='restore'?{items:result}:{ok:true});
  });
  app.post('/api/internal/cart-reminder',async c=>{
    const ticket=(await c.req.json())?.ticket;
    if(!service||!validId(ticket))return c.body(null,404);
    const token=randomToken();
    const job=await service.rpc('jt_claim_cart',{p_ticket:ticket,p_link:await hash(token)}) as {email:string;id:string}|null;
    if(!job)return c.body(null,204);
    // Claim before submitting. An uncertain Gmail outcome stays on hold for review.
    const url=(c.env.STORE_ORIGIN ?? c.env.APP_ORIGIN)+'/#cart-';
    await service.send({to:job.email,subject:'Your Joel Tracks cart',idempotencyKey:'cart/'+job.id,
      text:['You requested a one-time reminder about your saved beats.',
        'Review your cart within seven days\n'+url+'restore='+token,
        'Prices, licenses and availability are checked again when you return.',
        'Stop future cart reminders\n'+url+'unsubscribe='+token,
        'Joel Tracks\n248 Egerton, 20115, Kenya'].join('\n\n')});
    await service.rpc('jt_cart_sent',{p_id:job.id});
    return c.body(null,204);
  });
}
