import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Run only against the existing synthetic Paystack policy. The input is the
// three saved local dashboard rows, supplied by start-fulfillment.ps1.
const tierIds = ['basic', 'premium', 'unlimited'];
const fileNames = { mp3: 'MP3', wav: 'WAV', stems: 'stems ZIP' };
const expected = { basic: ['mp3'], premium: ['mp3', 'wav'], unlimited: ['mp3', 'wav', 'stems'] };
const template = (await readFile(new URL('../../licenses/nonexclusive-beat-license.txt', import.meta.url), 'utf8')).trim();
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const rows = JSON.parse(Buffer.concat(chunks).toString('utf8'));
assert.deepEqual(rows.map(row => row.key), tierIds.map(tier => 'license.' + tier));

const version = 'jt-nonexclusive-review-2026-12-07-v1';
const drafts = rows.map(({ key, version: settingsVersion, value }, index) => {
  const tierId = tierIds[index];
  assert.ok(Number.isInteger(settingsVersion) && settingsVersion > 0);
  assert.deepEqual(value.delivery, expected[tierId]);
  for (const field of ['name', 'grant', 'limits', 'terms']) {
    assert.ok(typeof value[field] === 'string' && value[field].trim(), 'Missing saved license ' + field);
  }
  for (const field of ['publishing', 'major', 'indie']) {
    assert.ok(Number.isInteger(value[field]) && value[field] >= 0 && value[field] <= 100, 'Invalid saved royalty split');
  }
  const fields = {
    LICENSE_NAME: value.name,
    GRANT: value.grant,
    LIMITS: value.limits,
    TERMS: value.terms,
    FILES: value.delivery.map(format => fileNames[format]).join(', '),
    ARTIST_PUBLISHING: 100 - value.publishing,
    JT_PUBLISHING: value.publishing,
    ARTIST_MAJOR: value.major,
    JT_MAJOR: 100 - value.major,
    ARTIST_INDIE: value.indie,
    JT_INDIE: 100 - value.indie
  };
  const agreement = template.replace(/\{\{([A-Z_]+)\}\}/g, (_, field) => {
    assert.ok(Object.hasOwn(fields, field), 'Unknown license field ' + field);
    return String(fields[field]).trim();
  });
  assert.ok(!agreement.includes('{{'), 'Unresolved license field');
  return { key, tier: tierId, settings_version: settingsVersion, settings: value, version, agreement };
});

const payload = Buffer.from(JSON.stringify(drafts), 'utf8').toString('base64');
console.log(`
begin;
do $update$
declare changed integer;
begin
  if (select count(*) from jt_private.checkout_policy where enabled and pricing_version='synthetic-test' and currency='KES')<>1
      or exists(select 1 from jt_private.checkout_policy where enabled and pricing_version<>'synthetic-test') then
    raise exception 'Expected the isolated synthetic Paystack policy';
  end if;
  perform 1 from jt_private.store_settings
    where key in ('license.basic','license.premium','license.unlimited') order by key for share;
  update jt_private.checkout_license_terms t
    set template_version=d.version, agreement=d.agreement
    from jsonb_to_recordset(convert_from(decode('${payload}','base64'),'UTF8')::jsonb)
      d(key text,tier text,settings_version integer,settings jsonb,version text,agreement text)
    join jt_private.store_settings s on s.key=d.key and s.version=d.settings_version and s.value=d.settings
    where t.pricing_version='synthetic-test' and t.tier_id=d.tier and t.license_version=d.settings_version;
  get diagnostics changed = row_count;
  if changed <> 3 then raise exception 'Expected three matching test licenses'; end if;
end
$update$;
commit;
`);
