import {renderer} from './promo-art.js';

const designs={A:'Moonlight',B:'Vinyl',C:'Orbit'};
const clock=t=>new Date(Math.round(t*1000)).toISOString().slice(14,22);
const fonts=['/assets/branding/cut-angle/barlow-condensed-bold.woff2','/assets/fonts/poppins-500-latin.woff2'];
let branding;
async function assets(){
  const logo=new Image();
  logo.src='/assets/branding/cut-angle/wordmark.svg';
  const faces=await Promise.all(fonts.map((url,i)=>new FontFace(i?'pop':'brand','url('+url+')').load()));
  await logo.decode();
  faces.forEach(face=>document.fonts.add(face));
  return logo;
}

// Low, middle, high and broadband energy in 10 ms windows at 48 kHz.
function analyse(buffer){
  const pcm=buffer.getChannelData(0),right=buffer.getChannelData(buffer.numberOfChannels-1);
  const bins=[];
  let low=0,mid=0;
  for(let i=0;i<pcm.length;i+=480){
    let l=0,m=0,h=0,e=0;
    for(let j=i;j<Math.min(i+480,pcm.length);j+=4){
      const v=(pcm[j]+right[j])*.5;
      low+=(v-low)*.05;
      mid+=(v-mid)*.54;
      l+=low*low;m+=(mid-low)**2;h+=(v-mid)**2;e+=v*v;
    }
    bins.push([l,m,h,e]);
  }
  for(let k=0;k<4;k++){
    const sorted=Float32Array.from(bins,row=>row[k]).sort();
    const norm=Math.max(.000001,sorted[Math.floor(bins.length*.985)]);
    for(const row of bins)row[k]=Math.min(1,Math.sqrt(row[k]/norm));
  }
  return bins;
}

async function format(media){
  for(const [ext,video,audio] of [['mp4','avc','aac'],['webm','vp8','opus']]){
    if(await media.canEncodeAudio(audio,{sampleRate:48000,numberOfChannels:2,bitrate:192000})
      &&await media.canEncodeVideo(video,{width:1280,height:720,bitrate:5000000}))return {ext,video,audio};
  }
  return null;
}

export function openVideo(editor,track,vertical,verify){
  const modal=editor.closest('dialog'),panel=document.createElement('section');
  if(modal.hasAttribute('data-panel-closing'))return;
  const before=modal.getBoundingClientRect();
  editor.hidden=true;
  panel.className='promo-video';
  panel.innerHTML=`
    <button class="text-link" data-back>← Back to post</button>
    <div class="pv-frame"><canvas aria-hidden="true" width="${vertical?720:1280}" height="${vertical?1280:720}"></canvas></div>
    <div class="pv-tools">
      <fieldset disabled>
        <legend>Video template</legend>
        <div class="pv-options">${Object.entries(designs).map(([key,name])=>
          '<button data-design="'+key+'"><canvas width="160" height="90" aria-hidden="true"></canvas>'+name+'</button>').join('')}</div>
        <label class="field">Video format<select>
          <option value="wide">Full beat · 16:9</option><option value="tall">Vertical clip · 9:16</option>
        </select></label>
        <div class="pv-trim">
          <div class="pv-wave"><canvas width="800" height="100"></canvas><span></span>
            <input aria-label="Move clip start" type="range" min="0" step="0.01" value="0">
          </div>
          <div class="pv-values">
            <label class="field">Start (sec)<input data-start type="number" min="0" step="0.01" value="0"></label>
            <label class="field">Length (sec)<input data-length type="number" min="1" step="0.01" value="18"></label>
          </div>
        </div>
        <output></output>
      </fieldset>
      <progress value="0" max="1" aria-label="Video progress"></progress>
      <div class="pv-actions"><button class="btn secondary small" data-play disabled>Preview</button><button class="btn small" data-export disabled>Export</button></div>
      <a class="btn" hidden download>Download video</a>
      <p class="access-help" role="status">Loading published audio…</p>
    </div>`;
  editor.after(panel);
  modal.scrollTop=0;
  const el=s=>panel.querySelector(s),back=el('[data-back]'),group=el('fieldset'),mode=el('select'),
    start=el('[data-start]'),length=el('[data-length]'),slider=el('[type=range]'),status=el('[role=status]'),
    play=el('[data-play]'),save=el('[data-export]'),link=el('a'),progress=el('progress');
  const abort=new AbortController(),{signal}=abort;
  let media,type,ext;
  const hint='Export creates a video on this device. Keep this tab open.';
  let ctx,buffer,art,canvas,design='A',offset=0,len=0,total,job;
  mode.value=vertical?'tall':'wide';
  el('.pv-trim').hidden=!vertical;
  back.focus({preventScroll:true});
  modal.dispatchEvent(new CustomEvent('jt:promo-swap',{detail:{before,content:panel,direction:1}}));
  function clearFile(){
    if(link.href)URL.revokeObjectURL(link.href);
    link.removeAttribute('href');
    link.hidden=true;
  }
  function dispose(){
    observer.disconnect();
    abort.abort();
    stop();
    clearFile();
    ctx?.close();
    panel.remove();
    editor.hidden=false;
  }
  const observer=new MutationObserver(()=>{if(!panel.isConnected)dispose();});
  observer.observe(modal,{childList:true});
  modal.addEventListener('close',dispose,{signal});
  window.addEventListener('hashchange',dispose,{signal});

  back.onclick=()=>{
    if(modal.hasAttribute('data-panel-closing'))return;
    const before=modal.getBoundingClientRect();
    dispose();
    modal.scrollTop=0;
    editor.querySelector('[data-video]').focus({preventScroll:true});
    modal.dispatchEvent(new CustomEvent('jt:promo-swap',{detail:{before,content:editor,direction:-1}}));
  };

  function update(rebuild=false){
    stop();
    clearFile();
    vertical=mode.value==='tall';
    el('.pv-trim').hidden=!vertical;
    len=vertical?Math.min(total,Math.max(1,Number(length.value))):total;
    length.value=len;
    slider.max=start.max=(total-len).toFixed(2);
    offset=vertical?Math.min(Number(slider.max),Math.max(0,Number(start.value))):0;
    if(vertical)slider.value=start.value=offset;
    slider.setAttribute('aria-valuetext',clock(offset));
    const span=el('.pv-wave span');
    span.style.left=offset/total*100+'%';
    span.style.width=len/total*100+'%';
    slider.style.width=(total-len)/total*100+'%';
    el('output').textContent=clock(offset)+' – '+clock(offset+len)+'  /  '+clock(total);
    if(rebuild){
      art.setup(design,vertical);
      for(const btn of group.querySelectorAll('button'))btn.setAttribute('aria-pressed',btn.dataset.design===design);
    }
    canvas=art.draw(0,offset,len);
    if(rebuild)el('.pv-frame').replaceChildren(canvas);
    progress.value=0;
    status.textContent=save.disabled?'Video export needs a browser with media recording support.':hint;
  }
  function stop(){
    if(!job)return;
    const old=job;
    job=null;
    cancelAnimationFrame(old.frame);
    old.source?.stop();
    old.source?.disconnect();
    if(old.output&&!old.finished)old.output.cancel().catch(()=>{});
    group.disabled=false;
    play.disabled=false;
    play.textContent='Preview';
    save.textContent='Export '+ext.toUpperCase();
    status.textContent=hint;
  }
  // Use media timestamps rather than wall time. Slow devices take longer but never skip frames.
  async function encode(current){
    const target=new media.BufferTarget();
    const output=current.output=new media.Output({
      format:ext==='mp4'?new media.Mp4OutputFormat():new media.WebMOutputFormat(),target
    });
    const video=new media.CanvasSource(canvas,{codec:type.video,bitrate:5000000});
    const audio=new media.AudioBufferSource({codec:type.audio,bitrate:192000});
    const fps=30,frames=Math.ceil(len*fps);
    output.addVideoTrack(video,{frameRate:fps});
    output.addAudioTrack(audio);
    status.textContent='Rendering video…';
    await output.start();
    const first=Math.round(offset*48000),samples=Math.round(len*48000);
    let written=0;
    for(let i=0;i<frames;i++){
      if(current!==job)return;
      // Interleave small audio blocks to avoid duplicating a full decoded song in memory.
      if(i%fps===0){
        const size=Math.min(48000,samples-written);
        const block=ctx.createBuffer(2,size,48000);
        for(let ch=0;ch<2;ch++)buffer.copyFromChannel(block.getChannelData(ch),Math.min(ch,buffer.numberOfChannels-1),first+written);
        await audio.add(block);
        written+=size;
      }
      if(current!==job)return;
      art.draw(i/fps,offset,len);
      await video.add(i/fps,Math.min(1/fps,len-i/fps));
      if(current!==job)return;
      progress.value=(i+1)/frames;
      if(i%10===0){
        status.textContent='Rendering video · '+Math.floor(progress.value*100)+'%';
        await new Promise(resolve=>setTimeout(resolve,0));
      }
    }
    if(current!==job)return;
    audio.close();
    video.close();
    await output.finalize();
    if(current!==job)return;
    current.finished=true;
    stop();
    link.href=URL.createObjectURL(new Blob([target.buffer],{type:'video/'+ext}));
    link.download=track.seo.path.split('/').pop().slice(0,-23)+'-'+designs[design]+'-'+mode.value+'.'+ext;
    link.hidden=false;
    status.textContent='Video ready. Download before leaving this editor.';
  }
  async function run(exporting){
    if(job){
      const cancel=job.exporting||!exporting;
      stop();
      if(cancel)return;
    }
    const current=job={exporting};
    try{
      if(exporting){
        clearFile();
        group.disabled=play.disabled=true;
        save.textContent='Cancel';
        status.textContent='Checking publication…';
      }else play.textContent='Stop';
      if(!exporting)await ctx.resume();
      if(job!==current)return;
      if(exporting){
        const live=await verify();
        if(job!==current)return;
        if(live.previewUrl!==track.previewUrl||live.publicationVersion!==track.publicationVersion)throw new Error('changed');
        await encode(current);
        return;
      }
      const source=current.source=ctx.createBufferSource();
      source.buffer=buffer;
      source.connect(ctx.destination);
      const begin=ctx.currentTime;
      source.onended=()=>{
        if(job!==current)return;
        progress.value=1;
        stop();
      };
      source.start(begin,offset,len);
      let last=-1;
      function frame(){
        if(job!==current||current.finished)return;
        const time=Math.min(len,ctx.currentTime-begin);
        if(time-last>=1/32){
          art.draw(time,offset,len);
          progress.value=time/len;
          last=time;
        }
        current.frame=requestAnimationFrame(frame);
      }
      frame();
    }catch(e){
      if(job===current){
        const checking=exporting&&!current.output;
        stop();
        status.textContent=checking?'Couldn’t verify this version. Reopen the published beat.':'Couldn’t start video. Try a current desktop browser.';
      }
    }
  }
  async function init(){
    ctx=new AudioContext({sampleRate:48000});
    const [logo,audio]=await Promise.all([branding??=assets().catch(e=>{branding=null;throw e;}),
      fetch(track.previewUrl,{signal}).then(r=>{if(!r.ok)throw new Error();return r.arrayBuffer();})]);
    if(signal.aborted)return;
    status.textContent='Building waveform…';
    buffer=await ctx.decodeAudioData(audio);
    if(signal.aborted)return;
    total=Math.floor(buffer.duration*100)/100;
    if(total<1)throw new Error();
    length.max=total;
    const bins=analyse(buffer);
    art=renderer(track,logo,bins);
    const wave=el('.pv-wave canvas').getContext('2d');
    wave.fillStyle='#eef7f8';
    for(let i=0;i<200;i++){
      const h=2+94*bins[Math.floor(i*bins.length/200)][3];
      wave.fillRect(i*4,50-h/2,3,h);
    }
    for(const btn of group.querySelectorAll('button')){
      art.setup(btn.dataset.design,false);
      btn.querySelector('canvas').getContext('2d').drawImage(art.draw(1,0,total),0,0,160,90);
      btn.onclick=()=>{design=btn.dataset.design;update(true);};
    }
    slider.oninput=()=>{start.value=slider.value;update();};
    start.onchange=length.onchange=()=>update();
    mode.onchange=()=>update(true);
    play.onclick=()=>run(false);
    save.onclick=()=>run(true);
    media=await import('./promo-codecs.js');
    type=await format(media);
    if(signal.aborted)return;
    ext=type?.ext||'mp4';
    save.disabled=!type;
    save.textContent='Export '+ext.toUpperCase();
    group.disabled=false;
    play.disabled=false;
    update(true);
  }
  init().catch(()=>{status.textContent='Couldn’t prepare this beat. Go back and try again in a current browser.';});
}
