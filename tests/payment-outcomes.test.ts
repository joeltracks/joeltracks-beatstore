import assert from 'node:assert/strict';
import test from 'node:test';
import { dispatchPurchases } from '../server/purchase-analytics.ts';

for (const outcome of ['failed','abandoned'] as const) {
  test('verified '+outcome+' never counts as sales or coupon redemption', async()=>{
    let acknowledged:string[]=[];
    const queue={
      async attribute(){},
      async claim(){return [{visitor:'anon',session:'session',purchase:'stable',coupon:'coupon',
        timestamp:'2026-12-20T00:00:00Z',outcome,tiers:['basic'],welcome:true,
        totalKes:500000,lineKes:[500000],beatIds:['one'],totalUsd:3750,bulkUsd:0,welcomeUsd:1250}]},
      async acknowledge(ids:string[]){acknowledged=ids}
    };
    await assert.rejects(dispatchPurchases(queue,'test',async()=>new Response(null,{status:503})));
    assert.deepEqual(acknowledged,[]);
    await dispatchPurchases(queue,'test',async(_,init)=>{
      const {batch}=JSON.parse(String(init?.body));
      assert.equal(batch.length,1);
      assert.equal(batch[0].uuid,'stable');
      assert.equal(batch[0].event,'payment_'+outcome);
      assert.equal(batch[0].properties.amount_cents,undefined);
      return new Response(null,{status:200});
    });
    assert.deepEqual(acknowledged,['stable']);
  });
}
