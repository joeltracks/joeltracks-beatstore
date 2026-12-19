import test from 'node:test';
import assert from 'node:assert/strict';
import { filterError, filterTrace } from '../monitoring/privacy.ts';

test('Sentry drops raw errors and personal data but keeps source locations', () => {
  const secret = 'buyer@example.org';
  const event = filterError({
    type:undefined,
    user: {email:secret}, request:{url:secret}, breadcrumbs:[{message:secret}],
    extra:{coupon:secret}, tags:{buyer:secret}, message:secret,
    exception:{values:[{type:'TypeError', value:secret, stacktrace:{frames:[
      {filename:'https://example.org/launch.js?token='+secret,lineno:44,vars:{secret}},
      {filename:'https://example.org/#offer='+secret}
    ]}}]}
  });
  assert.equal(event?.exception?.values?.[0].stacktrace?.frames?.[0].filename,'launch.js');
  assert.equal(JSON.stringify(event).includes(secret),false);
  assert.equal(filterError({type:undefined,message:secret}),null);
});

test('Sentry only permits named app timings without span or request payloads', () => {
  const sample = {type:'transaction' as const,transaction:'Store API',
    contexts:{trace:{trace_id:'a'.repeat(32),span_id:'b'.repeat(16),data:{secret:'private'}}},
    request:{url:'private'},extra:{token:'private'}};
  assert.equal(filterTrace({...sample,transaction:'GET /private'}),null);
  const result=filterTrace(sample);
  assert.equal(result?.transaction,'Store API');
  assert.equal(JSON.stringify(result).includes('private'),false);
});
