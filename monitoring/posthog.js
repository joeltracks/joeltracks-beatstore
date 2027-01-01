import posthog from 'posthog-js/dist/module.full.no-external';

const campaign = {};
// Keep legacy storefront attribution separate from the validated promo links.
if(location.pathname==='/')for (const [key,value] of new URLSearchParams(location.search)) {
  if (/^utm_(source|medium|campaign)$/.test(key) && /^[a-z0-9_-]{1,60}$/i.test(value))
    campaign[key] = value;
}
if (document.referrer) {
  try {
    const referrer = new URL(document.referrer);
    if (referrer.origin !== location.origin) {
      campaign.$referrer = referrer.origin;
      campaign.$referring_domain = referrer.hostname;
    }
  } catch {}
}

// Only product properties, anonymous session keys and safe page metadata.
const fields = new Set(['token','distinct_id','$device_id','$session_id','$window_id','$lib','$lib_version',
  '$browser','$os','$device_type','$viewport_width','$viewport_height','$screen_width','$screen_height',
  '$insert_id','$time','$process_person_profile','$heatmap_data','$snapshot_data','$snapshot_bytes',
  '$snapshot_source','$snapshot_items','$snapshot_chunk','$snapshot_chunk_count','$snapshot_chunk_id',
  'view','entry','beat_id','collection','category','tier','item_count','listened_seconds','completed','welcome_applied','tiers','source','discount_rate']);

export function start({allowed,visual,page,promo}) {
  let recording=false;
  const url = view => location.origin + '/#' + view;
  posthog.init(JT_PH_TOKEN,{
    opt_out_useragent_filter:JT_PH_ENV==='local',
    api_host:JT_PH_HOST, defaults:'2026-06-25', persistence:'sessionStorage',
    person_profiles:'never', autocapture:false, capture_pageview:false, capture_pageleave:false,
    capture_performance:false, capture_exceptions:false, capture_dead_clicks:false,
    disable_surveys:true, disable_external_dependency_loading:true, advanced_disable_feature_flags:true,
    save_campaign_params:false, save_referrer:false, ip:false, disable_capture_url_hashes:true,
    capture_heatmaps:false, disable_session_recording:true, enable_recording_console_log:false,
    session_recording:{
      maskAllInputs:true,maskTextSelector:'*',blockSelector:'form,dialog,input,textarea,select,audio,video,#notice,#cookie-consent',
      recordHeaders:false,recordBody:false,maskCapturedNetworkRequestFn:()=>null
    },
    before_send(event) {
      if (!event || !allowed()) return null;
      if (['$snapshot','$$heatmap'].includes(event.event) && !visual()) return null;
      if (event.event.startsWith('$') && !['$snapshot','$$heatmap','$pageview'].includes(event.event)) return null;
      const props=event.properties;
      for (const key of Object.keys(props)) if (!fields.has(key)) delete props[key];
      if (props.$heatmap_data && !visual()) delete props.$heatmap_data;
      if (props.$heatmap_data) {
        const points=Object.values(props.$heatmap_data).flat();
        props.$heatmap_data = {[url(page())]:points};
      }
      props.jt_environment=JT_PH_ENV;
      props.$current_url=url(props.view || page());
      props.$pathname='/'+(props.view || page());
      if (event.event === '$pageview' && props.entry) Object.assign(props,campaign);
      if(promo && (event.event==='$pageview'||!event.event.startsWith('$')))Object.assign(props,promo);
      return event;
    }
  });
  function sync(){
    if (posthog.has_opted_out_capturing()) posthog.opt_in_capturing({captureEventName:false});
    const enabled=visual();
    if (recording===enabled) return;
    recording=enabled;
    posthog.set_config({capture_heatmaps:enabled});
    if (enabled) posthog.startSessionRecording();
    else posthog.stopSessionRecording();
  }
  sync();
  return {
    attribution: () => ({visitor:posthog.get_distinct_id(),session:posthog.get_session_id()}),
    sync,
    suspend(revoke){
      recording=false;
      posthog.stopSessionRecording();
      posthog.set_config({capture_heatmaps:false});
      if(revoke){promo=undefined;posthog.opt_out_capturing();}
    },
    send(name,properties){
      if(allowed())posthog.capture(name,properties);
    }
  };
}
