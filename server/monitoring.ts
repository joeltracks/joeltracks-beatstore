import { filterError, filterTrace } from '../monitoring/privacy.ts';
import { setErrorReporter } from './report-error.ts';
import { SecurityAlert } from './security-alerts.ts';

async function connect() {
  const dsn = process.env.JT_SENTRY_SERVER_DSN;
  if (!dsn) return;
  const sdk = await import('@sentry/node');
  const environment = process.env.VERCEL_ENV || 'development';
  sdk.init({
    dsn, environment, release: process.env.VERCEL_GIT_COMMIT_SHA || 'local',
    defaultIntegrations: false, traceLifecycle: 'static', tracePropagationTargets: [],
    tracesSampleRate: environment === 'development' ? 1 : 0.05,
    beforeSend: (event, hint) => filterError(event, hint.originalException instanceof SecurityAlert
      ? hint.originalException.signal : undefined), beforeSendTransaction: filterTrace
  });
  setErrorReporter(error => { sdk.captureException(error); });
  return sdk;
}

const ready = connect().catch(() => undefined);
export async function monitorApi(run: () => Response | Promise<Response>) {
  const sdk = await ready;
  if (!sdk) return run();
  return sdk.withIsolationScope(() => sdk.startSpan({ name: 'Store API', op: 'http.server' }, async () => {
    try {
      return await run();
    } catch (error) {
      sdk.captureException(error);
      throw error;
    }
  }));
}
