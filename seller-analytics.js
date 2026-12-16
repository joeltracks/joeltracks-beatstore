// Seller-only charts use the existing dashboard aggregates.
const beatActivityMetrics = { plays: 'Preview starts', favorites: 'Favorite saves', cart: 'Cart adds', paid: 'Paid orders' };
const sellerActivityDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const sellerActivityLimit = 12;
let sellerTrendDay = '', beatActivityMetric = 'plays', beatActivitySearch = '', beatActivitySelected = '';
let beatActivityShown = sellerActivityLimit;

function sellerTrendLabel() { return sellerMetric === 'cents' ? 'Paid USD revenue' : 'Preview starts'; }

function sellerTrendMarkup() {
  const rows = (sellerManagement.activity || []).slice(-sellerRange);
  if (!rows.length) return '<p class="seller-analytics-empty">No daily activity has been recorded.</p>';
  const metric = sellerTrendLabel();
  const values = rows.map(row => Number(row[sellerMetric] || 0));
  const peak = Math.max(1, ...values);
  const display = value => sellerMetric === 'cents' ? managementMoney(value) : formatCount(value);
  const dates = rows.map(row => sellerActivityDate.format(new Date(row.day + 'T00:00:00Z')));
  const chosen = rows.findIndex(row => row.day === sellerTrendDay);
  const index = chosen < 0 ? rows.length - 1 : chosen;
  const selected = dates[index] + ' · ' + display(values[index]);
  return '<div class="seller-trend-readout"><div><span>'+escapeHTML(metric)+' · Last '+sellerRange+' days</span><strong>'+display(values.reduce((sum, value) => sum + value, 0))+'</strong></div>'+
    '<p id="seller-trend-day">'+escapeHTML(selected)+'</p></div>'+
    '<div class="seller-trend-plot"><div class="seller-trend-bars" aria-hidden="true" style="--trend-days:'+rows.length+'">'+rows.map((row,i)=>
      '<span data-day="'+escapeHTML(row.day)+'" data-value="'+escapeHTML(dates[i]+' · '+display(values[i]))+'" class="seller-trend-bar'+(i===index?' is-selected':'')+'"><span style="--trend-height:'+Math.max(.012,values[i]/peak)+'"></span></span>').join('')+
    '</div><input type="range" id="seller-trend-scrub" aria-label="Daily '+escapeHTML(metric.toLowerCase())+' in UTC" aria-valuetext="'+escapeHTML(selected)+'" min="0" max="'+(rows.length-1)+'" value="'+index+'"></div>'+
    '<div class="seller-trend-axis" aria-hidden="true"><span>'+dates[0]+'</span><span>'+dates.at(-1)+'</span></div>';
}

function sellerTrendPanel() {
  return '<section class="panel seller-analytics-panel"><div class="panel-heading"><div><h2>Daily activity</h2><p class="access-help">Daily totals in UTC</p></div>'+
    '<div class="admin-chart-controls"><div class="seller-analytics-segments" role="group" aria-label="Daily activity metric">'+
    [['plays','Previews'],['cents','USD revenue']].map(([key,label])=>'<button type="button" data-admin-metric="'+key+'" aria-pressed="'+(sellerMetric===key)+'">'+label+'</button>').join('')+
    '</div><label class="sr-only" for="seller-chart-range">Daily activity period</label><select id="seller-chart-range">'+[7,30].map(days=>'<option value="'+days+'"'+(sellerRange===days?' selected':'')+'>'+days+' days</option>').join('')+
    '</select></div></div><div id="seller-trend-data">'+sellerTrendMarkup()+'</div></section>';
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
        '<div><dt>'+label+'</dt><dd>'+formatCount(beat[key])+'</dd></div>').join('')+'</dl></li>';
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
  trend.closest('.panel').querySelectorAll('[data-admin-metric]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.adminMetric===sellerMetric)));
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
    '<li><span>'+label+'</span><strong>'+formatCount(value)+'</strong></li>').join('');
  totals.hidden=false;
  const rows=report[demandView];
  const empty={queries:'Search phrases appear after two recorded searches.',missing:'Phrases appear here after two searches return no beats.',tags:'No tags were selected in this period.'};
  const unit=demandView==='tags'?'selections':demandView==='missing'?'searches with no results':'searches';
  result.innerHTML=rows.length?'<ol class="seller-demand-ranks" aria-label="'+demandViews[demandView]+'">'+rows.map(row=>
    '<li><span>'+(demandView==='tags'?'#':'')+escapeHTML(row.term)+'</span><span><strong>'+formatCount(row.count)+'</strong> '+unit+'</span></li>').join('')+'</ol>':'';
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
