import {sellerMailbox} from './gmail.ts';
import type {DashboardDependencies, DashboardRepository} from './dashboard.ts';
import {validateOffer} from './dashboard.ts';
import {UploadError} from './uploads.ts';

type Terms = {price:number; publishing:number|null; master:number|null; terms:string};
type Proposal = Terms & {artist:string; email:string; beatId:string};
type Offer = Proposal & {title:string; id:string; reference:string; revision:number; status:string};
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

export async function decideOffer(db:DashboardRepository, send:Sender, hash:string, id:string, body:any) {
  if(!send)throw new UploadError('Email delivery is unavailable. No decision was saved.',503);
  const decision=body?.decision;
  if(!['accept','counter','confirm','decline'].includes(decision)||!Number.isInteger(body.revision))
    throw new UploadError('Choose a decision and review the current offer.');
  const {offers}=await db.data(hash) as {offers:Offer[]};
  const offer=offers.find(item=>item.id===id);
  if(!offer||offer.revision!==body.revision||!['Offer received','Counter offered'].includes(offer.status))
    throw new UploadError('Refresh and review the latest offer before replying.',409);
  if((decision==='accept'&&offer.status!=='Offer received')||(decision==='confirm'&&offer.status!=='Counter offered'))
    throw new UploadError('Check the negotiation status before replying.',409);

  const counter=decision==='counter',declined=decision==='decline';
  const status=counter?'Counter offered':declined?'Declined':'Terms agreed';
  // Only a counterproposal can change terms. Identity and recipient always come from the inbox.
  const values=validateOffer({...(counter?body:offer),status,revision:offer.revision},true);
  if(counter&&values.price===offer.price&&values.master===offer.master&&values.publishing===offer.publishing&&values.terms===offer.terms)
    throw new UploadError('Change the price, shares or terms before proposing new terms.');
  const result=await db.updateOffer(hash,id,values,offer.revision) as {revision:number};
  const subject=counter?'New terms proposed':declined?'Offer declined':decision==='confirm'?'Terms confirmed':'Offer accepted';
  const next=counter?'Reply to this email to agree or suggest changes.':declined?'Thank you for considering Joel Tracks.':'Reply to this email to arrange the final agreement and payment.';
  const delivery=await notify(send,{
    to:offer.email,subject:subject+' · Joel Tracks custom license',
    idempotencyKey:offer.reference+'-decision-'+result.revision,
    text:[subject+' for '+offer.title+'.',next,'','This negotiation does not grant usage rights or process payment.','',
      summary({...offer,...values},offer.title,offer.reference),'','Joel Tracks'].join('\n')
  });
  return {revision:result.revision,status,delivery};
}
