import { createClient } from '@supabase/supabase-js';
import { securityAlert } from './security-alerts.ts';
import type { Hono } from 'hono';
import type { Bindings } from './app.ts';
import { isCheckoutEmail, isJsonObject } from './checkout.ts';
import type { TransactionalEmail } from './resend.ts';
import { hash, keyedHash, randomToken, validToken } from './security.ts';

export interface WelcomeOffer {
  available(): Promise<boolean>;
  allow(email: string, requester: string): Promise<boolean>;
  issue(email: string, codeHash: string): Promise<boolean>;
  requestSubscription(email: string, confirmationHash: string, unsubscribeHash: string): Promise<boolean>;
  updateSubscription(action: 'confirm' | 'unsubscribe', tokenHash: string): Promise<boolean>;
  send(message: TransactionalEmail): Promise<unknown>;
  secret: string;
}

export function createWelcomeOffer(url: string, key: string, secret: string, send: WelcomeOffer['send'],
  checkoutOpen: () => Promise<boolean>, allowedEmail?: string): WelcomeOffer {
  const client = createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  async function rpc(name: string, parameters: Record<string, unknown> = {}) {
    const {data,error}=await client.rpc(name,parameters);
    if(error)throw new Error('Welcome offer storage is unavailable.');
    return data===true;
  }
  return {
    secret,send,
    async available(){try{return await checkoutOpen() && await rpc('jt_welcome_offer_ready');}catch{return false;}},
    async allow(email,requester){
      if(allowedEmail&&email!==allowedEmail)return false;
      return rpc('jt_allow_welcome_request',{
        p_email_hash:await keyedHash(secret,'welcome/email/'+email),
        p_ip_hash:await keyedHash(secret,'welcome/ip/'+requester)
      });
    },
    issue:(email,codeHash)=>rpc('jt_issue_welcome_coupon',{p_email:email,p_code_hash:codeHash}),
    requestSubscription:(email,confirmationHash,unsubscribeHash)=>rpc('jt_request_marketing_opt_in',{
      p_email:email,p_confirmation_hash:confirmationHash,p_unsubscribe_hash:unsubscribeHash
    }),
    updateSubscription:async(action,tokenHash)=>await rpc(action==='confirm'?'jt_confirm_marketing_opt_in':'jt_unsubscribe_marketing',
      action==='confirm'?{p_confirmation_hash:tokenHash}:{p_unsubscribe_hash:tokenHash}) || (action==='unsubscribe' && await rpc('jt_campaign_unsubscribe',{p_token:tokenHash}))
  };
}

export function registerWelcomeOffer(app: Hono<{Bindings:Bindings}>, welcome: WelcomeOffer | undefined,
  getOrigin: (env: Bindings)=>string) {
  app.post('/api/welcome-offer',async c=>{
    if(!welcome||!await welcome.available())return c.json({error:'The welcome offer is temporarily unavailable.'},503);
    const body:unknown=await c.req.json();
    const email=isJsonObject(body)&&typeof body.email==='string'?body.email.trim().toLowerCase():'';
    if(!isJsonObject(body)||typeof body.marketingOptIn!=='boolean'||!isCheckoutEmail(email)||
      !/^[^\s@<>()\[\],;:"\\]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email)) {
      return c.json({error:'Enter a valid email address.'},400);
    }
    const response=()=>c.json({requested:true},202);
    const requester=(c.env.VERCEL_HOSTED?c.req.header('x-vercel-forwarded-for'):c.req.header('CF-Connecting-IP'))||'local';
    if(!await welcome.allow(email,requester)){
      securityAlert('coupon_limit');
      return response();
    }
    const code='JT-'+(await keyedHash(welcome.secret,'welcome/code/'+email)).slice(0,20).toUpperCase();
    const eligible=await welcome.issue(email,await hash(code));
    const confirm=randomToken(), unsubscribe=randomToken();
    const subscribe=body.marketingOptIn&&await welcome.requestSubscription(email,await hash(confirm),await hash(unsubscribe));
    if(!eligible&&!subscribe)return response();
    const origin=getOrigin(c.env);
    const text=[eligible?'Your first-purchase code is '+code+'. Use it at checkout with this email address for 25% off after any bulk discount.':'',
      subscribe?'Confirm that you want future offers:\n'+origin+'/#welcome-confirm='+confirm:'',
      subscribe?'Unsubscribe or cancel this request:\n'+origin+'/#welcome-unsubscribe='+unsubscribe:'',
      'If you did not request this message, you can ignore it.','Joel Tracks\n248 Egerton, 20115, Kenya'].filter(Boolean).join('\n\n');
    await welcome.send({to:email,subject:eligible?'Your Joel Tracks welcome coupon':'Confirm Joel Tracks offers',text,idempotencyKey:'welcome/'+await hash(confirm)});
    return response();
  });
  app.post('/api/welcome-offer/:action',async c=>{
    const action=c.req.param('action');
    const body=await c.req.json();
    if(!welcome)return c.json({error:'Email preferences are temporarily unavailable.'},503);
    if((action!=='confirm'&&action!=='unsubscribe')||!validToken(body?.token))return c.json({error:'This email preferences link is invalid.'},400);
    const changed=await welcome.updateSubscription(action,await hash(body.token));
    return changed?c.json({updated:true}):c.json({error:'This link was already used or is no longer valid.'},404);
  });
}
