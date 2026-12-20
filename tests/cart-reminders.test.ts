import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../server/app.ts';
import type {TransactionalEmail} from '../server/resend.ts';

const origin='https://store.example', id='10000000-0000-4000-8000-000000000001';
const items=[{beatId:id,tierId:'basic'}];
function fixture(){
 const mail:TransactionalEmail[]=[];
 let claimed=false;
 const app=createApp({carts:{key:'test'.repeat(10),send:async m=>{mail.push(m);return 'test';},
  async rpc(name,args){
   if(name==='jt_claim_cart'){
    if(claimed||args.p_ticket!==id)return null;
    claimed=true;return {id,email:'buyer@example.invalid'};
   }
   if(name==='jt_cart_action'&&args.p_action==='restore')return items;
   return true;
  }}});
 return {mail,post:(path:string,data:unknown)=>app.fetch(new Request(origin+'/api/'+path,{
  method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(data)
 }),{APP_ORIGIN:origin})};
}
test('reminder opt-in is explicit and excludes private offers',async()=>{
 const {mail,post}=fixture();
 const body={items,email:'buyer@example.invalid',optIn:true};
 for(const invalid of [{optIn:false},{email:'bad'},{items:[{beatId:id,tierId:'custom'}]},{items:[]}]){
  assert.equal((await post('cart-reminders/request',{...body,...invalid})).status,400);
 }
 const result=await post('cart-reminders/request',body);
 assert.equal(result.status,202);
 const {token}=await result.json();
 assert.match(token,/^[a-f0-9]{64}$/);
 assert.equal((await post('cart-reminders/cancel',{token})).status,200);
 assert.equal(mail.length,0);
});
test('only a claimed job sends one reminder with recovery and unsubscribe links',async()=>{
 const {mail,post}=fixture();
 const endpoint='internal/cart-reminder';
 await post(endpoint,{ticket:crypto.randomUUID()});
 assert.equal(mail.length,0);
 for(let i=0;i<2;i++)assert.equal((await post(endpoint,{ticket:id})).status,204);
 assert.equal(mail.length,1);
 const token=mail[0].text.split('#cart-restore=')[1].slice(0,64);
 assert.match(token,/^[a-f0-9]{64}$/);
 assert.ok(mail[0].text.includes('#cart-unsubscribe='+token));
 assert.deepEqual(await (await post('cart-reminders/restore',{token})).json(),{items});
 assert.equal((await post('cart-reminders/unsubscribe',{token})).status,200);
});
