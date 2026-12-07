import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { crc32 } from 'node:zlib';

const id = (type, index) => type + '0000000-0000-4000-8000-' + String(4100 + index).padStart(12, '0');
export const beats = [
  { id: id(1, 1), title: 'Night Session', slug: 'night-session', note: 220 },
  { id: id(1, 2), title: 'Day Session', slug: 'day-session', note: 440 }
];
export const packages = {
  basic: ['mp3'],
  premium: ['mp3', 'wav'],
  unlimited: ['mp3', 'wav', 'stems']
};
const mime = { mp3: 'audio/mpeg', wav: 'audio/wav', stems: 'application/zip' };
const pricing = { basic: 5000, premium: 10000, unlimited: 50000 };

function wav(data) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(data.length + 36, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(44100, 24);
  header.writeUInt32LE(88200, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function stemArchive(audio) {
  const name = Buffer.from('tone-stem.wav');
  const fingerprint = crc32(audio);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(fingerprint, 14);
  local.writeUInt32LE(audio.length, 18);
  local.writeUInt32LE(audio.length, 22);
  local.writeUInt16LE(name.length, 26);
  const directory = Buffer.alloc(46);
  directory.writeUInt32LE(0x02014b50, 0);
  directory.writeUInt16LE(20, 4);
  local.copy(directory, 6, 4, 30);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(directory.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + audio.length, 16);
  return Buffer.concat([local, name, audio, directory, name, end]);
}

export async function fixtureFiles() {
  const source = await readFile(new URL('../../assets/vendor/lame.min.js', import.meta.url), 'utf8');
  const { Mp3Encoder } = runInNewContext(source + '\n;lamejs;');
  return beats.flatMap((beat, index) => {
    const samples = new Int16Array(4608);
    for (let position = 0; position < samples.length; position++) {
      samples[position] = Math.round(1650 * Math.sin(2 * Math.PI * beat.note * position / 44100));
    }
    const encoder = new Mp3Encoder(1, 44100, 64);
    const mp3 = Buffer.concat([Buffer.from(encoder.encodeBuffer(samples)), Buffer.from(encoder.flush())]);
    const wave = wav(Buffer.from(samples.buffer));
    const files = { mp3, wav: wave, stems: stemArchive(wave) };
    return packages.unlimited.map((kind, offset) => {
      const assetId = id(2, index * 3 + offset + 1);
      const file = files[kind];
      return {
        id: assetId, beat_id: beat.id, kind, key: 'beats/' + beat.id + '/' + assetId,
        filename: beat.slug + (kind === 'stems' ? '-stems.zip' : '.' + kind),
        content_type: mime[kind], bytes: file.length, sha256: createHash('sha256').update(file).digest('hex'), file
      };
    });
  });
}

export function seedSql(files) {
  const assets = files.map(({ file: _file, ...metadata }) => metadata);
  const publications = beats.map((beat, index) => ({ ...beat, version: id(3, index + 1) }));
  const terms = Object.entries(packages).map(([tier, delivery]) => ({
    tier, price: pricing[tier], agreement: [
      'Test agreement for the ' + tier + ' tier',
      'Files included\n' + delivery.map(kind => kind === 'stems' ? 'Stems ZIP' : kind.toUpperCase()).join(', ') +
        '. These files belong to the beat named above.',
      'Usage\nThis agreement and these audio files are synthetic test material. No commercial use, copyright transfer, or license is granted.',
      'Delivery\nAfter verification, the confirmation link opens only the files in this package and a copy of this agreement.'
    ].join('\n\n')
  }));
  return `
begin;
do $$ begin
  if (select count(*) from jt_private.checkout_policy where enabled and pricing_version='synthetic-test' and currency='KES')<>1
    or exists(select 1 from jt_private.checkout_policy where enabled and pricing_version<>'synthetic-test') then
    raise exception 'Expected the isolated synthetic Paystack checkout policy';
  end if;
end $$;
insert into jt_private.beats(id,title,genre,bpm)
  select id,title,'R&B Beats',92 from jsonb_to_recordset($data$${JSON.stringify(publications)}$data$) p(id uuid,title text)
  on conflict(id) do nothing;
insert into jt_private.beat_assets(id,beat_id,kind,filename,content_type,byte_size,sha256,staging_key,final_key,status,is_current,verified_at)
  select id,beat_id,kind,filename,content_type,bytes,sha256,'staging/fulfillment-lab/'||id,key,'ready',true,now()
  from jsonb_to_recordset($data$${JSON.stringify(assets)}$data$)
    a(id uuid,beat_id uuid,kind text,filename text,content_type text,bytes bigint,sha256 text,key text)
  on conflict(id) do nothing;
insert into jt_private.beat_publications(beat_id,version,snapshot,duration)
  select id,version,jt_private.beat_snapshot(id),0.104
  from jsonb_to_recordset($data$${JSON.stringify(publications)}$data$) p(id uuid,version uuid)
  on conflict(beat_id) do nothing;
insert into jt_private.checkout_license_terms(pricing_version,tier_id,license_version,template_version,agreement,price_cents)
  select 'synthetic-test',tier,s.version,'fulfillment-lab',agreement,price
  from jsonb_to_recordset($data$${JSON.stringify(terms)}$data$) t(tier text,price bigint,agreement text)
  join jt_private.store_settings s on s.key='license.'||t.tier
  on conflict(pricing_version,tier_id) do nothing;
commit;
`;
}
