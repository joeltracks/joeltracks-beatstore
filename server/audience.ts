import { createClient } from '@supabase/supabase-js';
import type { Hono } from 'hono';
import type { Bindings } from './app.ts';
import type { SellerGuard } from './upload-routes.ts';
import type { TransactionalEmail } from './resend.ts';
import { hash, randomToken } from './security.ts';

type Sender = (email: TransactionalEmail) => Promise<string>;
type RPC = (name: string, args: Record<string,unknown>) => Promise<unknown>;

function database(env: Bindings): RPC {
  const client = createClient(env.SUPABASE_URL!,env.SUPABASE_SECRET_KEY!,{auth:{persistSession:false,autoRefreshToken:false}});
  return async (name,args) => {
    const {data,error}=await client.rpc(name,args);
    if(error?.message==='AUDIENCE_CHANGED') return false;
    if(error) throw new Error('Audience storage unavailable');
    return data;
  };
}

export async function sendNext(rpc: RPC, send: Sender, origin: string, session: string, id: string) {
  const token=randomToken(), digest=await hash(token);
  const item=await rpc('jt_campaign_next',{p_id:id,p_hash:session,p_token:digest}) as
    {email:string;subject:string;message:string}|null;
  if(!item) return {done:true};
  let sent=false;
  try {
    await send({to:item.email,subject:item.subject,idempotencyKey:'campaign/'+digest,
      text:[item.message,'Joel Tracks · 248 Egerton, 20115, Kenya',
        'You subscribed to Joel Tracks offers. Unsubscribe here:\n'+origin+'/#welcome-unsubscribe='+token].join('\n\n')});
    sent=true;
  } catch { /* A timeout can occur after Gmail accepts a message. Hold for manual review. */ }
  await rpc('jt_campaign_finish',{p_token:digest,p_sent:sent});
  return {done:false,sent};
}

export function registerAudience(app:Hono<{Bindings:Bindings}>,guard:SellerGuard,send?:Sender) {
  app.get('/api/seller/audience',c=>guard(c,async session=>{
    const report=await database(c.env)('jt_audience',{p_hash:session});
    return c.json({report,enabled:Boolean(send)});
  }));
  app.post('/api/seller/audience/:action',c=>guard(c,async session=>{
    if(!send) return c.json({error:'Campaign email is unavailable.'},503);
    const body=await c.req.json();
    const action=c.req.param('action');
    if(typeof body?.id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(body.id))
      return c.json({error:'Invalid campaign.'},400);
    const rpc=database(c.env);
    if(action==='next') return c.json(await sendNext(rpc,send,new URL(c.env.STORE_ORIGIN ?? c.env.APP_ORIGIN).origin,session,body.id));
    const {subject,message,count}=body;
    if(action!=='start'||!Number.isSafeInteger(count)||count<1||typeof subject!=='string'||!subject.trim()||
      subject.length>120||/[\x00-\x1f\x7f]/.test(subject)||typeof message!=='string'||!message.trim()||message.length>1800)
      return c.json({error:'Check the subject, message and recipient count.'},400);
    const started=await rpc('jt_campaign_start',{p_hash:session,p_id:body.id,p_count:count,
      p_subject:subject.trim(),p_message:message.trim()});
    if(!started) return c.json({error:'Campaign already created or subscriber count changed. Refresh Audience.'},409);
    return c.json({started:true});
  }));
}
