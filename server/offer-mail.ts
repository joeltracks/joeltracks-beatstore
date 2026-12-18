import {randomToken,hash as digest} from './security.ts';
import {sellerMailbox} from './gmail.ts';
import type {DashboardDependencies, DashboardRepository} from './dashboard.ts';
import {validateOffer} from './dashboard.ts';
import {UploadError} from './uploads.ts';

type Terms = {price:number; publishing:number|null; master:number|null; terms:string};
type Proposal = Terms & {artist:string; email:string; beatId:string};
type Offer = Proposal & {title:string; id:string; reference:string; revision:number; status:string; acceptedAt?:string};
type Sender = DashboardDependencies['offerMail'];

function summary(offer:Proposal, title:string, reference:string) {
  const share=(value:number|null)=>value===null?'Open to negotiation':value+'%';
  return [
    'Beat: '+title, 'Reference: '+reference, 'Artist / label: '+offer.artist,
    'Email: '+offer.email, 'Price: USD '+offer.price.toFixed(2),
    'Artist publishing share: '+share(offer.publishing),
    'Artist master share: '+share(offer.master),
    '', 'Release plans and terms:', offer.terms || 'None specified'
  ].join('\n');
}

// Gmail can time out after accepting a message. Never replay a committed write on mail failure.
async function notify(send:Sender, message:Parameters<NonNullable<Sender>>[0]) {
  try {
    if(send){await send(message);return 'submitted';}
  } catch { /* Avoid logging addresses, terms or provider responses. */ }
  console.error(JSON.stringify({event:'offer_mail_unconfirmed',key:message.idempotencyKey}));
  return 'unconfirmed';
}

export async function notifySeller(db:DashboardRepository, send:Sender, offer:Proposal, reference:string, origin:string) {
  const title=await db.beatTitle?.(offer.beatId).catch(()=>undefined);
  await notify(send,{
    to:sellerMailbox, subject:'Pending custom license offer · '+reference,
    idempotencyKey:reference+'-received',
    text:['A new custom license offer needs your review.',origin+'/#studio-offers','',
      summary(offer,title||offer.beatId,reference)].join('\n')
  });
}

export async function decideOffer(db:DashboardRepository, send:Sender, hash:string, id:string, body:any, origin:string) {
  if(!send)throw new UploadError('Email delivery is unavailable. No decision was saved.',503);
  const decision=body?.decision;
  if(!['accept','counter','decline'].includes(decision)||!Number.isInteger(body.revision))
    throw new UploadError('Choose a decision and review the current offer.');
  const {offers,catalog}=await db.data(hash) as {offers:Offer[];catalog:{id:string;publicationVersion:string;fileAvailability:Record<string,boolean>}[]};
  const offer=offers.find(item=>item.id===id);
  if(!offer||offer.revision!==body.revision||offer.acceptedAt||offer.status==='Declined')
    throw new UploadError('Refresh and review the latest offer before replying.',409);
  const counter=decision==='counter',declined=decision==='decline';
  const status=declined?'Declined':'Counter offered';
  // Seller acceptance preserves every financial term the buyer specified.
  const proposal=counter?body:{...offer,terms:body.terms,publishing:offer.publishing??body.publishing,master:offer.master??body.master};
  const values=validateOffer({...(declined?offer:proposal),status,revision:offer.revision},true);
  const token=randomToken();
  const snapshot:Record<string,unknown>={...values};
  if(!declined){
    const beat=catalog.find(item=>item.id===offer.beatId);
    const delivery=['mp3','wav','stems'].filter(file=>Array.isArray(body.delivery)&&body.delivery.includes(file));
    if(!beat||beat.publicationVersion!==body.publicationVersion||!delivery.length||delivery.length!==body.delivery.length||
       delivery.some(file=>!beat.fileAvailability[file]))throw new UploadError('Review the current beat and select available files.',409);
    if(!values.terms||values.publishing===null||values.master===null)throw new UploadError('Enter both splits and the full custom license terms.');
    Object.assign(snapshot,{delivery,publicationVersion:beat.publicationVersion,tokenHash:await digest(token)});
  }
  const result=await db.updateOffer(hash,id,snapshot,offer.revision) as {revision:number;agreement:string};
  const subject=declined?'Offer declined':counter?'New terms proposed':'Offer accepted';
  const text=declined?['Offer declined for '+offer.title+'.','Thank you for considering Joel Tracks.',offer.reference]:
    [subject+' for '+offer.title+'.','Review the beat and accept your custom license here:',
     origin+'/#offer='+token,'Keep this link private. Reply to this email to request changes.',
     'Acceptance does not process payment or release files.','',result.agreement];
  const delivery=await notify(send,{
    to:offer.email,subject:subject+' · Joel Tracks custom license',
    idempotencyKey:offer.reference+'-decision-'+result.revision,text:text.join('\n')
  });
  return {revision:result.revision,status,delivery};
}
