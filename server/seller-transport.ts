import { securityAlert } from './security-alerts.ts';

const beforeConnect = new Set(['EAI_AGAIN','ECONNREFUSED','UND_ERR_CONNECT_TIMEOUT']);
const gateway = new Set([502,503,504]);

function transportReason(error: unknown) {
  const e = error as {name?:string; cause?:{code?:string}; code?:string} | undefined;
  const code = e?.cause?.code ?? e?.code ?? '';
  if (beforeConnect.has(code) || ['ECONNRESET','ENOTFOUND','UND_ERR_SOCKET','ETIMEDOUT'].includes(code)) return code;
  return e?.name === 'TimeoutError' ? 'timeout' : 'network';
}

// Capture only bounded classifications before auth-js wraps transport failures as status 0.
export function sellerFetch(key:string): typeof fetch {
  return async (input,init) => {
    const headers=new Headers(init?.headers);
    if(key.startsWith('sb_publishable_') && headers.get('authorization')==='Bearer '+key)
      headers.delete('authorization');
    const url=new URL(input instanceof Request ? input.url : input);
    const method=init?.method ?? (input instanceof Request ? input.method : 'GET');
    const read=method==='GET' && url.pathname==='/auth/v1/user';
    const login=method==='POST' && url.pathname==='/auth/v1/token' && url.searchParams.get('grant_type')==='password';
    const operation=read?'user':login?'password':url.pathname.endsWith('/verify')?'verify':
      url.pathname.endsWith('/token')?'token':'auth';
    const start=Date.now();
    for(let attempt=1;;attempt++){
      let reason:string;
      let retry=false;
      let response:Response|undefined;
      let failure:unknown;
      try {
        response=await fetch(input,{...init,headers,signal:AbortSignal.timeout(read?4500:10000)});
        if(response.status<500 && response.status!==429 && response.status!==408)return response;
        reason='provider';
        retry=read && gateway.has(response.status);
      } catch(error) {
        failure=error;
        reason=transportReason(error);
        // A dropped response may already have issued a session. Only retry passwords
        // on pre-connect failures. Never replay MFA, recovery, refresh or writes.
        retry=read || (login && beforeConnect.has(reason) && typeof init?.body==='string');
      }
      retry=retry && attempt===1 && Date.now()-start<5000;
      console.warn(JSON.stringify({event:'seller_auth_transport',operation,reason,attempt,retry,
        status:response?.status??0,elapsedMs:Date.now()-start}));
      if(!retry){
        if(response?.status!==429)securityAlert('seller_auth_unavailable');
        if(response)return response;
        throw failure;
      }
      await response?.body?.cancel().catch(()=>{});
      await new Promise(resolve=>setTimeout(resolve,150+Math.floor(Math.random()*100)));
    }
  };
}
