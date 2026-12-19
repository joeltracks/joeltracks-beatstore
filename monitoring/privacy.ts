import type { ErrorEvent, BrowserOptions } from '@sentry/browser';
type TransactionEvent = Parameters<NonNullable<BrowserOptions['beforeSendTransaction']>>[0];

// Build a new event. Never forward request data, breadcrumbs, raw messages,
// URL fragments, frame variables, buyer identity or SDK-added contexts.
function metadata(event: ErrorEvent | TransactionEvent) {
  return {
    event_id: event.event_id, timestamp: event.timestamp, platform: event.platform,
    environment: event.environment, release: event.release
  };
}

export function filterError(event: ErrorEvent, securitySignal?: string): ErrorEvent | null {
  const exception = event.exception?.values?.at(-1);
  if (!exception) return null;
  const type = /^(Type|Range|Syntax|Reference|URI|Aggregate)?Error$/.test(exception.type ?? '')
    ? exception.type : 'Error';
  const frames = exception.stacktrace?.frames?.map(frame => {
    const path = frame.filename?.split(/[?#]/)[0].replaceAll('\\', '/');
    const filename = path?.match(/(?:^|\/)([\w.-]{1,80}\.[cm]?[jt]s)$/)?.[1];
    return {
      filename: filename || 'unknown', lineno: frame.lineno, colno: frame.colno,
      in_app: frame.in_app, function: /^[\w.$]{1,80}$/.test(frame.function ?? '') ? frame.function : undefined
    };
  });
  if (securitySignal && /^[a-z_]{1,40}$/.test(securitySignal)) {
    return { ...metadata(event), type: undefined, level: 'warning',
      tags: { jt_security: 'true', signal: securitySignal }, fingerprint:['jt-security', securitySignal],
      exception:{values:[{type:'SecurityAlert',value:securitySignal.replaceAll('_',' ')}]} };
  }
  return { ...metadata(event), type: undefined, level: 'error', exception: { values: [{
    type, value: 'Joel Tracks application error', stacktrace: { frames }
  }] } };
}

export function filterTrace(event: TransactionEvent): TransactionEvent | null {
  const trace = event.contexts?.trace;
  const name = event.transaction;
  if (!trace || (name !== 'Storefront render' && name !== 'Store API')) return null;
  return { ...metadata(event), type: 'transaction', transaction: name,
    start_timestamp: event.start_timestamp, spans: [],
    contexts: { trace: { trace_id: trace.trace_id, span_id: trace.span_id, op: trace.op } }
  };
}
