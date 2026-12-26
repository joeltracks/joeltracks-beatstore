// Seller-only charts use the existing dashboard aggregates.
const beatActivityMetrics = { plays: 'Plays', favorites: 'Favorite saves', cart: 'Cart adds', paid: 'Paid orders' };
const sellerActivityDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const sellerActivityLimit = 12;
let sellerOverviewDay = '';
let sellerTrendDay = '', beatActivityMetric = 'plays', beatActivitySearch = '', beatActivitySelected = '';
let beatActivityShown = sellerActivityLimit;
const trendMetrics = {plays:'Plays',favorites:'Favorite saves',cart:'Cart adds',usd:'Paid USD revenue',kes:'Paid KES revenue'};
let trendBeat='', trendPeriod=30, trendMetric='plays', trendReport, trendRequest=0;

function sellerOverviewPlot(activity, period, metric) {
  const rows = activity.slice(-period);
  if (!rows.length) return '<p class="seller-analytics-empty">No daily activity is available yet.</p>';

  const counts = rows.map(row => Number(row[metric]) || 0);
  const isPlays = metric === 'plays';
  const monthly = metric === 'contacts';
  const display = value => isPlays || monthly ? formatCount(value) : managementMoney(value);
  const axisSteps = 4;
  const stepTarget = Math.max(isPlays || monthly ? 1 : 100, Math.max(...counts) / axisSteps);
  const magnitude = 10 ** Math.floor(Math.log10(stepTarget));
  const step = [1, 2, 5, 10].find(value => value * magnitude >= stepTarget) * magnitude;
  const peak = step * axisSteps;
  const points = rows.map((row, index) => {
    const date = monthly ? row.month.toLocaleString('en',{month:'long',year:'numeric'})
      : sellerActivityDate.format(new Date(row.day + 'T00:00:00Z'));
    const count = counts[index];
    const unit = monthly ? 'new contact' : isPlays ? 'play' : '';
    const value = display(count) + (unit ? ' '+unit+(count === 1 ? '' : 's') : '');
    return { day: monthly ? date : row.day, date, value, x: rows.length === 1 ? 50 : index / (rows.length - 1) * 100, y: (1 - count / peak) * 100 };
  });
  const previous = points.findIndex(point => point.day === sellerOverviewDay);
  const current = previous < 0 ? points.length - 1 : previous;
  const point = points[current];
  const label = monthly ? 'Monthly new contacts' : isPlays ? 'Daily plays in UTC' : 'Daily paid USD revenue in UTC';
  const coordinates = points.map(({x,y}) => x+','+y).join(' ');
  const axisDates = monthly ? rows.map((_,i)=>i) : [...new Set([0, Math.round((points.length - 1) / 2), points.length - 1])];
  return `
    <div class="seller-overview-readout" aria-hidden="true"><span data-overview-date>${escapeHTML(point.date)}</span><strong data-overview-value>${escapeHTML(point.value)}</strong></div>
    <div class="seller-overview-chart">
      <div class="seller-overview-count-axis" aria-hidden="true">${Array.from({length:axisSteps+1},(_,index)=>'<span>'+display(peak-index*step)+'</span>').join('')}</div>
      <div class="seller-overview-plot" style="--overview-x:${point.x}%;--overview-y:${point.y}%">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path class="seller-overview-grid" d="M0 0H100 M0 25H100 M0 50H100 M0 75H100 M0 100H100" vector-effect="non-scaling-stroke"/>
          <polyline class="seller-overview-line" points="${coordinates}" vector-effect="non-scaling-stroke"/>
        </svg>
        <span class="seller-overview-marker" aria-hidden="true"></span>
        <input type="range" id="seller-overview-scrub" min="0" max="${points.length-1}" value="${current}" aria-label="${label}" aria-valuetext="${escapeHTML(point.date+' · '+point.value)}">
        <div class="seller-overview-points" hidden>${points.map(p=>'<span data-day="'+escapeHTML(p.day)+'" data-date="'+escapeHTML(p.date)+'" data-value="'+escapeHTML(p.value)+'" data-x="'+p.x+'" data-y="'+p.y+'"></span>').join('')}</div>
      </div>
      <div class="seller-overview-date-axis" aria-hidden="true">${axisDates.map(index=>'<span style="--date-x:'+points[index].x+'%">'+escapeHTML(monthly ? rows[index].month.toLocaleString('en',{month:'short'}) : points[index].date)+'</span>').join('')}</div>
    </div>`;
}

function selectSellerOverviewPoint(input, index) {
  const plot = input.parentElement;
  const point = plot.querySelector('.seller-overview-points').children[index]?.dataset;
  if (!point || sellerOverviewDay === point.day && input.value === String(index)) return;
  sellerOverviewDay = point.day;
  input.value = String(index);
  input.setAttribute('aria-valuetext', point.date + ' · ' + point.value);
  plot.style.setProperty('--overview-x', point.x+'%');
  plot.style.setProperty('--overview-y', point.y+'%');
  const panel = plot.closest('.panel');
  panel.querySelector('[data-overview-date]').textContent = point.date;
  panel.querySelector('[data-overview-value]').textContent = point.value;
}

document.addEventListener('pointermove', event => {
  if (event.pointerType === 'touch' || event.target.id !== 'seller-overview-scrub') return;
  const input = event.target;
  const {left,width} = input.getBoundingClientRect();
  if (!width) return;
  const fraction = Math.max(0, Math.min(1, (event.clientX-left)/width));
  selectSellerOverviewPoint(input, Math.round(fraction * Number(input.max)));
});
document.addEventListener('input', event => {
  if (event.target.id === 'seller-overview-scrub') selectSellerOverviewPoint(event.target, Number(event.target.value));
});

function sellerTrendMarkup() {
  const fallback=!trendBeat&&['plays','usd'].includes(trendMetric)
    ? (sellerManagement.activity || []).map(row=>({...row,usd:row.cents})) : [];
  const rows = (trendReport?.rows??fallback).slice(-trendPeriod);
  if (!rows.length) return '<p class="seller-analytics-empty">No daily activity has been recorded.</p>';
  const metric = trendMetrics[trendMetric];
  const values = rows.map(row => Number(row[trendMetric] || 0));
  const peak = Math.max(1, ...values);
  const currency=['usd','kes'].includes(trendMetric)?trendMetric.toUpperCase():'';
  const display = value => currency ? managementMoney(value,currency) : formatCount(value);
  const total=values.reduce((sum,value)=>sum+value,0);
  const previous=trendReport?.rows.slice(0,-trendPeriod).reduce((sum,row)=>sum+Number(row[trendMetric]||0),0);
  const change=previous===undefined?'':total===previous?'Same as previous '+trendPeriod+' days':
    (total>previous?'+':'−')+display(Math.abs(total-previous))+' vs previous '+trendPeriod+' days';
  const dates = rows.map(row => sellerActivityDate.format(new Date(row.day + 'T00:00:00Z')));
  const chosen = rows.findIndex(row => row.day === sellerTrendDay);
  const index = chosen < 0 ? rows.length - 1 : chosen;
  const selected = dates[index] + ' · ' + display(values[index]);
  return '<div class="seller-trend-readout"><div><span>'+escapeHTML(metric)+metricInfo(metric)+' · Last '+trendPeriod+' days</span><strong>'+display(total)+'</strong>'+(change?'<span>'+escapeHTML(change)+'</span>':'')+'</div>'+
    '<p id="seller-trend-day">'+escapeHTML(selected)+'</p></div>'+
    '<div class="seller-trend-plot"><div class="seller-trend-bars" aria-hidden="true" style="--trend-days:'+rows.length+'">'+rows.map((row,i)=>
      '<span data-day="'+escapeHTML(row.day)+'" data-value="'+escapeHTML(dates[i]+' · '+display(values[i]))+'" class="seller-trend-bar'+(i===index?' is-selected':'')+'"><span style="--trend-height:'+Math.max(.012,values[i]/peak)+'"></span></span>').join('')+
    '</div><input type="range" id="seller-trend-scrub" aria-label="Daily '+escapeHTML(metric.toLowerCase())+' in UTC" aria-valuetext="'+escapeHTML(selected)+'" min="0" max="'+(rows.length-1)+'" value="'+index+'"></div>'+
    '<div class="seller-trend-axis" aria-hidden="true"><span>'+dates[0]+'</span><span>'+dates.at(-1)+'</span></div>'+
    (trendBeat&&currency?'<p class="seller-trend-note">Beat revenue uses the finalized checkout amounts recorded for that beat.</p>':'');
}

function sellerTrendPanel() {
  const beats=[...(sellerManagement.perBeat||[])].sort((a,b)=>a.title.localeCompare(b.title));
  if(trendBeat&&!beats.some(beat=>beat.id===trendBeat)){trendBeat='';trendReport=undefined;}
  const options=beats.map(beat=>'<option value="'+escapeHTML(beat.id)+'"'+(trendBeat===beat.id?' selected':'')+'>'+escapeHTML(beat.title)+'</option>').join('');
  return '<section class="panel seller-analytics-panel" id="seller-beat-trends"><div class="panel-heading"><div><h2>Beat trends</h2><p class="access-help">Daily totals in UTC. Today’s totals are in progress.</p></div>'+
    '<div class="admin-chart-controls seller-demand-filters"><label class="sr-only" for="seller-trend-beat">Beat for trends</label><select id="seller-trend-beat"><option value="">All beats</option>'+options+'</select>'+
    '<label class="sr-only" for="seller-trend-period">Beat trend period</label><select id="seller-trend-period">'+[7,30].map(days=>'<option value="'+days+'"'+(trendPeriod===days?' selected':'')+'>'+days+' days</option>').join('')+
    '</select></div></div><div class="seller-analytics-segments" role="group" aria-label="Beat trend metric">'+
    [['plays','Plays'],['favorites','Saves'],['cart','Cart adds'],['usd','USD revenue'],['kes','KES revenue']].map(([key,label])=>
      '<button type="button" data-beat-trend-metric="'+key+'" aria-pressed="'+(trendMetric===key)+'">'+label+'</button>').join('')+
    '</div><div id="seller-trend-data">'+sellerTrendMarkup()+'</div><p id="seller-trend-status" role="status">Loading beat trends…</p>'+
    '<div id="seller-listening-depth">'+sellerListeningMarkup()+'</div></section>';
}

const sellerMetricNotes={
  'License revenue':'Paid USD orders after discounts. Other currencies are shown separately in Payments.',
  'Licenses sold':'Total paid purchases across beats, including repeat sales.',
  'Plays':'Playback starts in the storefront. Repeats on the same beat within 30 seconds are suppressed.',
  'Favorite saves':'Times a listener saved a beat. Removing a favorite does not subtract a save. Repeats within 30 seconds are suppressed.',
  'Cart adds':'Times a beat was added to a cart. Changing tiers does not count. Repeats within 30 seconds are suppressed.',
  'Paid orders':'Paid orders containing this beat.',
  'Paid USD revenue':'Verified paid orders in USD after discounts. For a single beat, only its line amount counts.',
  'Paid KES revenue':'Verified paid orders in KES after discounts. For a single beat, only its line amount counts.',
  'Tracked plays':'Each playback session starts when audio plays, including autoplay. Pausing and resuming the same beat counts once.',
  '30 seconds played':'Tracked plays with at least 30 distinct seconds heard. Skipped audio and repeated sections add no extra time.',
  'Finished plays':'Tracked plays that reached the end after playing at least 95% of the beat.',
  'Skip rate':'Share of measured plays that switched to a different beat before 10 distinct seconds played. Pauses and natural endings are excluded.',
  'Listening retention':'Share of measured starts that played each fraction of the beat. Finish requires the end and at least 95% heard. Only plays since retention tracking began qualify.',
  'Searches':'Typing a phrase and pressing Enter, pausing for 1.2 seconds or playing a result records a search. Identical searches with the same category and result status count once per 30 seconds.',
  'Zero-result searches':'Searches with no matching published beats under the active category and tag filters.',
  'Tag selections':'Selecting a tag in the library. Removing a tag does not count. Same-tag repeats in the same category within 30 seconds count once.',
  'Search to play':'Share of measured searches that led to playback from a result row within 10 minutes. Includes searches with no matches. Each search counts once. Autoplay and tag clicks are excluded.'
};
function metricInfo(label){
  return '<button type="button" class="metric-info" data-measure="'+escapeHTML(label)+'" aria-label="How '+escapeHTML(label)+' is measured" aria-expanded="false"><span aria-hidden="true">i</span></button>';
}

// Use the top layer so explanations stay visible inside narrow, clipped chart panels.
let metricTip;
document.addEventListener('keydown',event=>{
  if(event.key==='Escape')metricTip?.hidePopover();
});
window.addEventListener('hashchange',()=>metricTip?.hidePopover());
document.addEventListener('click',event=>{
  const button=event.target.closest('.metric-info');
  if(!button){metricTip?.hidePopover();return;}
  if(metricTip?.anchorButton===button){metricTip.hidePopover();return;}
  metricTip?.hidePopover();
  const tip=document.createElement('div');
  metricTip=tip;
  tip.anchorButton=button;
  tip.className='metric-tip';
  tip.popover='manual';
  tip.setAttribute('role','status');
  tip.textContent=sellerMetricNotes[button.dataset.measure];
  document.body.append(tip);
  button.setAttribute('aria-expanded','true');
  const dismiss=()=>tip.hidePopover();
  function place(){
    const box=button.getBoundingClientRect();
    if(!button.isConnected||box.bottom<=0||box.top>=innerHeight)return dismiss();
    tip.style.left=Math.max(12,Math.min(innerWidth-tip.offsetWidth-12,box.left-tip.offsetWidth/2))+'px';
    tip.style.top=(box.bottom+tip.offsetHeight+16<innerHeight?box.bottom+6:Math.max(8,box.top-tip.offsetHeight-6))+'px';
  }
  tip.addEventListener('beforetoggle',e=>{
    if(e.newState!=='closed')return;
    button.setAttribute('aria-expanded','false');
    window.removeEventListener('scroll',place,true);
    window.removeEventListener('resize',dismiss);
    metricTip=undefined;
    queueMicrotask(()=>tip.remove());
  });
  tip.showPopover({source:button});
  place();
  revealChange(tip);
  window.addEventListener('scroll',place,true);
  window.addEventListener('resize',dismiss);
});

function retentionGraph(rows){
  const stages=['Start','10%','25%','50%','75%','Finish'];
  const counts=stages.map((_,i)=>rows.reduce((sum,row)=>sum+(row.retention?.[i]||0),0));
  const title='<h3>Listening retention '+metricInfo('Listening retention')+'</h3>';
  if(!counts[0])return title+'<p class="access-help">The graph will appear after the first measured play in this period.</p>';
  const rates=counts.map(n=>100*n/counts[0]);
  const points=rates.map((rate,i)=>i*20+','+(100-rate)).join(' ');
  return title+'<p class="access-help">Share of '+formatCount(counts[0])+' measured plays by portion heard</p>'+
    '<div class="retention-chart"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">'+
    '<polygon points="0,100 '+points+' 100,100"/><polyline points="'+points+'"/></svg>'+
    stages.map((label,i)=>'<div class="retention-stage" style="--heard:'+rates[i]+'%"><strong>'+Math.round(rates[i])+'%</strong>'+
      '<span>'+label+'</span><small>'+formatCount(counts[i])+'<span class="sr-only"> plays</span></small></div>').join('')+'</div>';
}

function sellerListeningMarkup(){
  if(!trendReport)return '';
  const rows=trendReport.rows.slice(-trendPeriod);
  const totals=rows.reduce((sum,row)=>({starts:sum.starts+row.listeningStarts,reached30:sum.reached30+row.reached30,completed:sum.completed+row.completed}),{starts:0,reached30:0,completed:0});
  const starts=rows.reduce((n,row)=>n+(row.skipStarts||0),0);
  const skips=rows.reduce((n,row)=>n+(row.skips||0),0);
  const skipRate='<div><dt>Skip rate'+metricInfo('Skip rate')+'</dt><dd>'+(starts?Math.round(100*skips/starts)+'% <small>'+formatCount(skips)+' of '+formatCount(starts)+'</small>':'—')+'</dd></div>';
  const count= (label,value,rate)=>'<div><dt>'+label+metricInfo(label)+'</dt><dd>'+formatCount(value)+(rate&&totals.starts?' <small>'+Math.round(100*value/totals.starts)+'%</small>':'')+'</dd></div>';
  return '<section class="seller-listening-summary" aria-labelledby="seller-listening-title"><h3 id="seller-listening-title">Listening depth</h3>'+
    '<p class="access-help">Percentages use tracked plays from listeners who opted in.</p><dl class="seller-beat-metrics">'+
    count('Tracked plays',totals.starts,false)+count('30 seconds played',totals.reached30,true)+count('Finished plays',totals.completed,true)+skipRate+'</dl>'+retentionGraph(rows)+'</section>';
}

function selectSellerTrendDay(input) {
  const plot = input.closest('.seller-trend-plot');
  const bar = plot.querySelector('.seller-trend-bars').children[Number(input.value)];
  if (!bar || bar.classList.contains('is-selected')) return;
  plot.querySelector('.is-selected')?.classList.remove('is-selected');
  bar.classList.add('is-selected');
  sellerTrendDay = bar.dataset.day;
  input.setAttribute('aria-valuetext',bar.dataset.value);
  document.getElementById('seller-trend-day').textContent=bar.dataset.value;
}

function rankedSellerBeats() {
  const paid = new Map((sellerManagement.salesByBeat || []).filter(beat=>beat.id).map(beat=>[beat.id,Number(beat.count)||0]));
  const search = beatActivitySearch.trim().toLowerCase();
  return (sellerManagement.perBeat || []).filter(beat=>beat.title.toLowerCase().includes(search)).map(beat=>({
    id:beat.id, title:beat.title, plays:Number(beat.plays)||0, favorites:Number(beat.favorites)||0, cart:Number(beat.cart)||0, paid:paid.get(beat.id)||0
  })).sort((a,b)=>b[beatActivityMetric]-a[beatActivityMetric] || a.title.localeCompare(b.title));
}

function sellerBeatRankMarkup(beats) {
  const max = Math.max(1,beats[0]?.[beatActivityMetric]||0);
  return beats.slice(0,beatActivityShown).map(beat=>{
    const id=escapeHTML(beat.id), expanded=beat.id===beatActivitySelected, count=beat[beatActivityMetric];
    return '<li data-activity-row="'+id+'"><button class="seller-beat-rank" type="button" data-beat-activity="'+id+'" aria-expanded="'+expanded+'" aria-controls="seller-beat-metrics-'+id+'">'+
      '<span class="seller-beat-name">'+escapeHTML(beat.title)+'</span><span class="seller-beat-meter" aria-hidden="true"><span style="--beat-activity-share:'+count/max+'"></span></span>'+
      '<strong>'+formatCount(count)+'<span class="sr-only"> '+beatActivityMetrics[beatActivityMetric].toLowerCase()+'</span></strong>'+icon('down',16)+'</button>'+
      '<dl class="seller-beat-metrics" id="seller-beat-metrics-'+id+'"'+(expanded?'':' hidden')+'>'+Object.entries(beatActivityMetrics).map(([key,label])=>
        '<div><dt>'+label+metricInfo(label)+'</dt><dd>'+formatCount(beat[key])+'</dd></div>').join('')+'</dl></li>';
  }).join('');
}

function sellerBeatActivityPanel() {
  const ranked = rankedSellerBeats();
  return '<section class="panel seller-analytics-panel" aria-labelledby="seller-beat-activity"><div class="panel-heading"><div><h2 id="seller-beat-activity">Beat activity</h2>'+
    '<p class="access-help">All-time recorded actions and paid orders by beat.</p></div></div>'+
    '<div class="seller-beat-filters"><div class="seller-analytics-segments" role="group" aria-label="Rank beats by">'+Object.entries(beatActivityMetrics).map(([key,label])=>
      '<button type="button" data-activity-metric="'+key+'" aria-pressed="'+(beatActivityMetric===key)+'">'+label+'</button>').join('')+
    '</div><label class="search-field">'+icon('search',18)+'<input id="seller-activity-search" type="search" aria-label="Search beat activity" placeholder="Find a beat" value="'+escapeHTML(beatActivitySearch)+'"></label></div>'+
    '<ol id="seller-beat-ranks" class="seller-beat-ranks" aria-label="Beats ranked by '+beatActivityMetrics[beatActivityMetric].toLowerCase()+'">'+sellerBeatRankMarkup(ranked)+'</ol>'+
    '<p id="seller-activity-empty" class="seller-analytics-empty" role="status"'+(ranked.length?' hidden':'')+'>'+sellerBeatEmptyMessage()+'</p>'+
    '<button type="button" class="btn secondary small" data-activity-more'+(ranked.length>beatActivityShown?'':' hidden')+'>Show more beats</button></section>';
}

function sellerBeatEmptyMessage() {
  return beatActivitySearch.trim() ? 'No beats match your search.' : 'Beat activity will appear here once you add beats to your library.';
}

function updateSellerBeatActivity(animate=false) {
  const list = document.getElementById('seller-beat-ranks');
  if (!list) return;
  const focus = document.activeElement?.dataset.beatActivity;
  const moves = animate && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const previous = new Map();
  if (moves) for (const row of list.children) {
    const fill = row.querySelector('.seller-beat-meter > span');
    const scale = fill.getBoundingClientRect().width / Math.max(1,fill.parentElement.clientWidth);
    previous.set(row.dataset.activityRow,{ top:row.getBoundingClientRect().top, scale });
  }
  const ranked = rankedSellerBeats();
  list.innerHTML=sellerBeatRankMarkup(ranked);
  list.setAttribute('aria-label','Beats ranked by '+beatActivityMetrics[beatActivityMetric].toLowerCase());
  const panel=list.closest('.panel');
  panel.querySelectorAll('[data-activity-metric]').forEach(button=>button.setAttribute('aria-pressed',String(beatActivityMetric===button.dataset.activityMetric)));
  const empty=document.getElementById('seller-activity-empty');
  empty.textContent=sellerBeatEmptyMessage();empty.hidden=ranked.length>0;
  panel.querySelector('[data-activity-more]').hidden=ranked.length<=beatActivityShown;
  if (focus) (list.querySelector('[data-beat-activity="'+CSS.escape(focus)+'"]') || document.getElementById('seller-activity-search')).focus({preventScroll:true});
  if (!moves) return;
  const timing = {duration:340,easing:'cubic-bezier(.22,1,.36,1)'};
  const frames = [...list.children].map(row=>{
    const before=previous.get(row.dataset.activityRow);
    const fill=row.querySelector('.seller-beat-meter > span');
    return {row,fill,dy:before?before.top-row.getBoundingClientRect().top:0,from:before?.scale||0,to:Number(fill.style.getPropertyValue('--beat-activity-share'))};
  });
  for (const {row,fill,dy,from,to} of frames) {
    if (Math.abs(dy)>1) row.animate([{transform:'translateY('+dy+'px)'},{transform:'none'}],timing);
    if (Math.abs(from-to)>.005) fill.animate([{transform:'scaleX('+from+')'},{transform:'scaleX('+to+')'}],timing);
  }
}

function updateSellerTrend() {
  const trend=document.getElementById('seller-trend-data');
  if (!trend) return false;
  trend.closest('.panel').querySelectorAll('[data-beat-trend-metric]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.beatTrendMetric===trendMetric)));
  const markup=sellerTrendMarkup();
  if (markup===trend.innerHTML) return true;
  const moves=!matchMedia('(prefers-reduced-motion: reduce)').matches;
  const heights=new Map();
  if (moves) for (const bar of trend.querySelectorAll('.seller-trend-bar')) {
    heights.set(bar.dataset.day,bar.firstElementChild.getBoundingClientRect().height/Math.max(1,bar.clientHeight));
  }
  trend.innerHTML=markup;
  if (moves) for (const bar of trend.querySelectorAll('.seller-trend-bar')) {
    const fill=bar.firstElementChild;
    const target=Number(fill.style.getPropertyValue('--trend-height'));
    const current=heights.get(bar.dataset.day)??.012;
    if (Math.abs(current-target)>.005) fill.animate([{transform:'scaleY('+current+')'},{transform:'scaleY('+target+')'}],{duration:300,easing:'cubic-bezier(.22,1,.36,1)'});
  }
  return true;
}

function refreshSellerAnalytics() {
  if (!updateSellerTrend()) return false;
  const stats=document.querySelector('#seller-live-report > .dashboard-stats');
  if (stats) stats.outerHTML=managementStats();
  updateSellerBeatActivity(true);
  return true;
}

async function loadSellerBeatTrends({quiet=false}={}){
  const panel=document.getElementById('seller-beat-trends');
  if(!panel||route()!=='studio-stats'||(quiet&&panel.dataset.loading==='true'))return;
  const request=++trendRequest;
  const status=panel.querySelector('#seller-trend-status');
  panel.dataset.loading='true';
  if(!quiet){
    trendReport=undefined;status.textContent='Loading beat trends…';
    updateSellerTrend();panel.querySelector('#seller-listening-depth').textContent='';
  }
  try{
    const params=new URLSearchParams({days:String(trendPeriod),beat:trendBeat});
    const report=await sellerAPI('beat-trends?'+params);
    if(request!==trendRequest||!panel.isConnected)return;
    if(quiet&&JSON.stringify(report)===JSON.stringify(trendReport))return;
    trendReport=report;status.textContent='';
    updateSellerTrend();panel.querySelector('#seller-listening-depth').innerHTML=sellerListeningMarkup();
  }catch(error){
    if(request!==trendRequest||!panel.isConnected)return;
    if(error.status===401||error.status===403){
      trendReport=undefined;panel.querySelector('#seller-trend-data').textContent='';
      panel.querySelector('#seller-listening-depth').textContent='';
    }
    if(!quiet||!trendReport)status.textContent=error.message;
  }finally{
    if(request===trendRequest&&panel.isConnected)panel.dataset.loading='false';
  }
}

document.addEventListener('jt:render',()=>{
  const panel=document.getElementById('seller-beat-trends');
  if(panel&&panel.dataset.loading===undefined)void loadSellerBeatTrends();
  if(!panel){trendReport=undefined;trendRequest++;}
});
document.addEventListener('change',event=>{
  if(event.target.id==='seller-trend-beat')trendBeat=event.target.value;
  else if(event.target.id==='seller-trend-period')trendPeriod=Number(event.target.value);
  else return;
  void loadSellerBeatTrends();
});
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-beat-trend-metric]');
  if(!button||button.dataset.beatTrendMetric===trendMetric)return;
  trendMetric=button.dataset.beatTrendMetric;
  updateSellerTrend();
});

let demandRequest=0, demandDays='30', demandGenre='all', demandView='queries';
const demandViews={queries:'Top searches',missing:'No results',tags:'Popular tags'};

function sellerSearchDemandPanel() {
  const genreOptions=[['all','All categories'],['rnb','R&B Beats'],['afro','Afro Beats'],['trap','Trap Beats']];
  return '<section class="panel seller-analytics-panel" aria-labelledby="seller-search-demand-title" id="seller-search-demand">'+
    '<div class="panel-heading"><div><h2 id="seller-search-demand-title">Search demand</h2><p class="access-help">Searches and tag selections from visitors who opted in to analytics.</p></div>'+
    '<div class="admin-chart-controls seller-demand-filters"><label class="sr-only" for="seller-demand-period">Search demand period</label><select id="seller-demand-period">'+
    ['7','30'].map(days=>'<option value="'+days+'"'+(demandDays===days?' selected':'')+'>Last '+days+' days</option>').join('')+
    '</select><label class="sr-only" for="seller-demand-genre">Search demand category</label><select id="seller-demand-genre">'+
    genreOptions.map(([id,label])=>'<option value="'+id+'"'+(demandGenre===id?' selected':'')+'>'+label+'</option>').join('')+
    '</select></div></div><ul class="seller-demand-totals" id="seller-demand-totals" hidden></ul>'+
    '<div class="seller-analytics-segments seller-demand-views" role="group" aria-label="Search demand report">'+Object.entries(demandViews).map(([key,label])=>
      '<button type="button" data-demand-view="'+key+'" aria-pressed="'+(demandView===key)+'">'+label+'</button>').join('')+
    '</div><div id="seller-demand-data" aria-busy="true"></div><p id="seller-demand-status" role="status">Loading search demand…</p></section>';
}

function renderSellerSearchDemand(panel, report) {
  const totals=panel.querySelector('#seller-demand-totals');
  const result=panel.querySelector('#seller-demand-data');
  const status=panel.querySelector('#seller-demand-status');
  totals.innerHTML=[['Searches',report.totals.searches],['Zero-result searches',report.totals.noResults],['Tag selections',report.totals.tags]].map(([label,value])=>
    '<li><span>'+label+metricInfo(label)+'</span><strong>'+formatCount(value)+'</strong></li>').join('');
  const {measured=0,converted=0}=report.totals;
  totals.innerHTML+='<li><span>Search to play'+metricInfo('Search to play')+'</span><strong>'+
    (measured?Math.round(100*converted/measured)+'%':'—')+'</strong><small>'+
    (measured?formatCount(converted)+' of '+formatCount(measured)+' measured searches':'Awaiting new searches')+'</small></li>';
  totals.hidden=false;
  const rows=report[demandView];
  const empty={queries:'Search phrases appear after two recorded searches.',missing:'Phrases appear here after two searches return no beats.',tags:'No tags were selected in this period.'};
  const unit=demandView==='tags'?'selections':demandView==='missing'?'searches with no results':'searches';
  result.innerHTML=rows.length?'<ol class="seller-demand-ranks" aria-label="'+demandViews[demandView]+'">'+rows.map(row=>
    '<li><span>'+(demandView==='tags'?'#':'')+escapeHTML(row.term)+'</span><span><strong>'+formatCount(row.count)+'</strong> '+unit+
    (demandView==='queries'&&row.measured?'<small>'+formatCount(row.converted)+' of '+formatCount(row.measured)+' led to plays · '+Math.round(100*row.converted/row.measured)+'%</small>':'')+'</span></li>').join('')+'</ol>':'';
  status.textContent=rows.length?'':empty[demandView];
}

let sellerDemandReport;
async function loadSellerSearchDemand({quiet=false}={}) {
  const panel=document.getElementById('seller-search-demand');
  if(!panel||route()!=='studio-stats')return;
  if(quiet&&panel.dataset.loading==='true')return;
  const request=++demandRequest;
  const result=panel.querySelector('#seller-demand-data');
  const status=panel.querySelector('#seller-demand-status');
  panel.dataset.loading='true';
  if(!quiet){
    sellerDemandReport=undefined;
    panel.querySelector('#seller-demand-totals').hidden=true;
    result.textContent='';result.setAttribute('aria-busy','true');status.textContent='Loading search demand…';
  }
  try{
    const params=new URLSearchParams({days:demandDays,genre:demandGenre});
    const report=await sellerAPI('search-demand?'+params);
    if(request!==demandRequest||!panel.isConnected)return;
    if(!quiet||JSON.stringify(report)!==JSON.stringify(sellerDemandReport))renderSellerSearchDemand(panel,report);
    sellerDemandReport=report;
  }catch(error){
    if(request!==demandRequest||!panel.isConnected)return;
    if(error.status===401||error.status===403){
      sellerDemandReport=undefined;
      panel.querySelector('#seller-demand-totals').hidden=true;
      result.textContent='';
    }
    if(!quiet||!sellerDemandReport)status.textContent=error.message;
  }finally{
    if(request===demandRequest&&panel.isConnected){
      panel.dataset.loading='false';
      result.setAttribute('aria-busy','false');
    }
  }
}

document.addEventListener('jt:render',()=>{
  const panel=document.getElementById('seller-search-demand');
  if(panel&&panel.dataset.loading===undefined)void loadSellerSearchDemand();
  if(!panel){sellerDemandReport=undefined;demandRequest++;}
});
document.addEventListener('change',event=>{
  if(event.target.id==='seller-demand-period')demandDays=event.target.value;
  else if(event.target.id==='seller-demand-genre')demandGenre=event.target.value;
  else return;
  void loadSellerSearchDemand();
});
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-demand-view]');
  if(!button||button.dataset.demandView===demandView)return;
  const panel=button.closest('#seller-search-demand');
  demandView=button.dataset.demandView;
  panel.querySelectorAll('[data-demand-view]').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
  if(sellerDemandReport)renderSellerSearchDemand(panel,sellerDemandReport);
});

document.addEventListener('input',event=>{
  if (event.target.id==='seller-trend-scrub') selectSellerTrendDay(event.target);
  if (event.target.id==='seller-activity-search') {
    beatActivitySearch=event.target.value;
    beatActivityShown=sellerActivityLimit;
    updateSellerBeatActivity();
  }
});
document.addEventListener('pointermove',event=>{
  if (event.pointerType!=='mouse' || event.buttons) return;
  const plot=event.target.closest('.seller-trend-plot');
  if (!plot) return;
  const input=plot.querySelector('input');
  const bounds=plot.getBoundingClientRect();
  const ratio=(event.clientX-bounds.left)/bounds.width;
  input.value=Math.floor(ratio*(Number(input.max)+1));
  selectSellerTrendDay(input);
});
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-activity-metric],[data-beat-activity],[data-activity-more]');
  if (!button) return;
  if (button.dataset.activityMetric) {
    if (beatActivityMetric===button.dataset.activityMetric) return;
    beatActivityMetric=button.dataset.activityMetric;
    updateSellerBeatActivity(true);
  } else if (button.dataset.beatActivity) {
    const id=button.dataset.beatActivity;
    const selected=button.closest('ol').querySelector('[aria-expanded="true"]');
    if (selected) {
      selected.setAttribute('aria-expanded','false');
      document.getElementById(selected.getAttribute('aria-controls')).hidden=true;
    }
    beatActivitySelected=beatActivitySelected===id?'':id;
    if (beatActivitySelected) {
      button.setAttribute('aria-expanded','true');
      document.getElementById(button.getAttribute('aria-controls')).hidden=false;
    }
  } else {
    const start=beatActivityShown;
    beatActivityShown+=sellerActivityLimit;
    updateSellerBeatActivity();
    document.querySelectorAll('.seller-beat-rank')[start]?.focus();
  }
});
