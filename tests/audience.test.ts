import test from 'node:test';
import assert from 'node:assert/strict';
import { sendNext } from '../server/audience.ts';
import { hash } from '../server/security.ts';

test('campaign sends only a claimed address and includes its private unsubscribe link', async()=>{
  let digest:unknown,finished=false;
  const result=await sendNext(async(name,args)=>{
    if(name==='jt_campaign_next'){
      assert.equal(args.p_hash,'seller');
      digest=args.p_token;
      return {email:'mock@example.invalid',subject:'Beats',message:'Hello'};
    }
    assert.equal(name,'jt_campaign_finish');
    assert.deepEqual(args,{p_token:digest,p_sent:true});
    finished=true;
  },async mail=>{
    assert.equal(mail.to,'mock@example.invalid');
    assert.equal(await hash(mail.text.split('/#welcome-unsubscribe=')[1]),digest);
    return 'mock';
  },'https://example.invalid','seller','id');
  assert.ok(result.sent && finished);
});

test('no delivery when queue is empty, timeout held for review without retry',async()=>{
  let sends=0;
  const fail=async()=>{sends++;throw new Error('timeout')};
  assert.ok((await sendNext(async()=>null,fail,'','seller','id')).done);
  const result=await sendNext(async(name,args)=>{
    if(name==='jt_campaign_next') return {email:'mock@example.invalid',message:'Hi',subject:'Hello'};
    assert.equal(args.p_sent,false);
  },fail,'','seller','id');
  assert.equal(result.sent,false);
  assert.equal(sends,1);
});
