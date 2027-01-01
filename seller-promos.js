// Generate copy locally from the live snapshot. No seller drafts or account data enter the kit.
const promoPlatforms={youtube:'YouTube',instagram:'Instagram',tiktok:'TikTok',pinterest:'Pinterest',facebook:'Facebook'};
const promoVariants={full:'Full beat',preview:'Short preview',prompt:'Writing prompt'};

async function publishedPromoBeat(id){
  const {beats}=await accessAPI('catalog');
  const item=beats.find(t=>t.id===id&&t.status==='Published'&&!t.demo);
  if(!item||!/^\/beats\/[a-z0-9-]+-[a-zA-Z0-9_-]{22}$/.test(item.seo?.path)||expandBeatId(item.seo.path.slice(-22))!==id)
    throw new Error('This beat has no current storefront link. Check its publication status.');
  return item;
}

function promoKit(track,platform,variant){
  const url=new URL(track.seo.path,storefrontBase);
  url.search=new URLSearchParams({utm_source:platform,utm_medium:'organic_social',
    utm_campaign:'jt_'+track.id.replaceAll('-',''),utm_content:variant});
  const genre={'R&B Beats':'R&B','Afro Beats':'Afrobeats','Trap Beats':'Trap'}[track.genre]||'';
  const style=track.seo.subtitle||track.seo.style||genre+' Beat';
  const tempo=track.bpm+' BPM';
  const facts=[genre,tempo,track.key].filter(Boolean).join(' · ');
  const files=['mp3','wav','stems'].filter(key=>track.fileAvailability?.[key]).map(key=>key==='stems'?'Stems':key.toUpperCase());
  const prompt=genre==='Trap'?'Try four bars in half time. Where would you switch your flow?':
    genre==='Afrobeats'?'Sing a short hook, then let the percussion answer. What’s your first line?':
    'Sing your first line before the snare, then try it after. Which take would you keep?';
  const hook=variant==='prompt'?prompt:variant==='full'?'Listen to the full instrumental.':'What would you record over this beat?';
  const title=platform==='youtube'||platform==='pinterest'?[style,track.title,tempo].join(' | '):track.title+' · '+style;
  const name='“'+track.title+'” by Joel Tracks';
  const caption={
    youtube:[name+' · '+facts,hook,'Listen and compare licenses at the link below.'],
    instagram:[hook,name,facts,'Save this for your next session.'],
    tiktok:[hook,track.title+' · '+tempo+' · Joel Tracks'],
    pinterest:[style+' · '+facts,name,'Open the beat for the full preview and license options.'],
    facebook:[name,hook,facts,'Hear the beat and choose a license below.']
  }[platform].join('\n');
  const tags=[genre==='R&B'?'RnBBeats':genre==='Afrobeats'?'Afrobeats':'TrapBeats',
    ...track.tags.slice(0,3).map(t=>t.replace(/[^a-z0-9]/gi,'')),'JoelTracks'];
  const seen=new Set();
  const hashtags=tags.filter(t=>t&&!seen.has(t.toLowerCase())&&seen.add(t.toLowerCase())).map(t=>'#'+t).join(' ');
  return {title,caption,hashtags,link:url.href,files:files.join(' · ')};
}

function openPromoEditor(track){
  const options=items=>Object.entries(items).map(([value,label])=>'<option value="'+value+'">'+label+'</option>').join('');
  const field=(key,label,rows)=>'<label class="field">'+label+'<textarea data-promo="'+key+'" rows="'+rows+'"'+
    (key==='link'?' readonly':'')+'></textarea></label>';
  showDialog('Create promo',escapeHTML(track.title)+' · Published version',
    '<section class="promo-editor"><button class="btn secondary" data-video type="button">Create video '+icon('arrow',16)+'</button><div class="field-grid">'+
    '<label class="field">Platform<select data-platform>'+options(promoPlatforms)+'</select></label>'+
    '<label class="field">Format<select data-variant>'+options(promoVariants)+'</select></label></div>'+
    '<p class="access-help" data-promo-info></p>'+field('title','Title',2)+field('caption','Caption',4)+
    field('hashtags','Hashtags',2)+field('link','Trackable beat link',2)+
    '<p class="access-help" data-promo-hint></p><div class="publication-actions">'+
    '<button type="button" class="btn small" data-copy="post">Copy post</button>'+
    '<button type="button" class="btn secondary small" data-copy="link">Copy link</button>'+
    '<a class="text-link" target="_blank" rel="noopener noreferrer" href="'+escapeHTML(storefrontBase+track.seo.path)+'">View beat '+icon('external',16)+'</a></div>'+
    '<p class="form-status" role="status"></p></section>');
  const editor=modal.querySelector('.promo-editor');
  const platform=editor.querySelector('[data-platform]'),variant=editor.querySelector('[data-variant]');
  const status=editor.querySelector('[role=status]');
  const video=editor.querySelector('[data-video]');
  video.onclick=async()=>{
    video.disabled=true;
    status.textContent='Opening video studio…';
    try{
      const {openVideo}=await import('/seller-video.js');
      if(editor.isConnected&&modal.open){
        status.textContent='';
        openVideo(editor,track,variant.value!=='full',()=>publishedPromoBeat(track.id));
      }
    }catch{status.textContent='Couldn’t open the video studio. Reload and try again.';}
    finally{video.disabled=false;}
  };
  const fields=Array.from(editor.querySelectorAll('[data-promo]'));
  const drafts=new Map();
  let kit;
  function refresh(){
    const key=platform.value+'-'+variant.value;
    if(!drafts.has(key))drafts.set(key,promoKit(track,platform.value,variant.value));
    kit=drafts.get(key);
    for(const field of fields)field.value=kit[field.dataset.promo];
    editor.querySelector('[data-promo-info]').textContent='Available files by license · '+kit.files;
    editor.querySelector('[data-promo-hint]').textContent={
      youtube:variant.value==='full'?'Use the link in the video description.':'Connect your Short to the full video and put the store link in its description.',
      tiktok:'Use the tracked link in your profile where available.',
      instagram:'Use the tracked link in your profile or a Story link sticker.',
      pinterest:'Use Copy link for the Pin destination.',
      facebook:'Copy post includes the tracked link.'
    }[platform.value];
    status.textContent='';
  }
  platform.onchange=variant.onchange=refresh;
  for(const field of fields)if(!field.readOnly)field.oninput=()=>{
    kit[field.dataset.promo]=field.value;
    status.textContent='';
  };
  refresh();
  editor.addEventListener('click',async event=>{
    const button=event.target.closest('[data-copy]');
    if(!button||button.disabled)return;
    const selected=kit;
    const linkOnly=button.dataset.copy==='link';
    const inline=platform.value==='facebook'||(platform.value==='youtube'&&variant.value==='full');
    const text=linkOnly?kit.link:[kit.title,kit.caption,inline?kit.link:'',kit.hashtags].filter(Boolean).join('\n\n');
    button.disabled=true;
    status.textContent='Checking the live beat…';
    try{
      const live=await publishedPromoBeat(track.id);
      if(!editor.isConnected||!modal.open||selected!==kit)return;
      if(live.seo.path!==track.seo.path){status.textContent='The link changed. Reopen Create promo for the current link.';return;}
      try{
        await navigator.clipboard.writeText(text);
        status.textContent=linkOnly?'Link copied.':'Post copied.';
      }catch{
        const manual=document.createElement('textarea');
        manual.readOnly=true;manual.value=text;manual.setAttribute('aria-label','Copy manually');
        status.replaceChildren('Copy the selected text manually.',manual);manual.select();
      }
    }catch{status.textContent='Couldn’t verify this beat. Check that it’s still published and try again.';}
    finally{button.disabled=false;}
  });
}

document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-create-promo]');
  if(!button||button.disabled||route()!=='studio-catalog'||sellerView.stage!=='ready')return;
  const id=button.dataset.createPromo,status=document.getElementById('publication-status-'+id);
  button.disabled=true;
  try{
    status.textContent='Loading published beat…';
    const track=await publishedPromoBeat(id);
    if(button.isConnected&&sellerView.stage==='ready'&&!modal.open)openPromoEditor(track);
    status.textContent='';
  }catch{status.textContent='Couldn’t load the published beat. Refresh the library and try again.';}
  finally{button.disabled=false;}
});
