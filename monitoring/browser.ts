import { init, globalHandlersIntegration, startSpan } from '@sentry/browser';
import { filterError, filterTrace } from './privacy.ts';

declare const hasOptionalCookieConsent: () => boolean;
declare const JT_BROWSER_DSN: string;
declare const JT_ENVIRONMENT: string;
declare const JT_RELEASE: string;

if (hasOptionalCookieConsent()) {
  init({
    dsn: JT_BROWSER_DSN, environment: JT_ENVIRONMENT, release: JT_RELEASE,
    defaultIntegrations: false, integrations: [globalHandlersIntegration()],
    traceLifecycle: 'static', tracePropagationTargets: [],
    tracesSampleRate: JT_ENVIRONMENT === 'development' ? 1 : 0.05,
    beforeSend: event => hasOptionalCookieConsent() ? filterError(event) : null,
    beforeSendTransaction: event => hasOptionalCookieConsent() ? filterTrace(event) : null
  });
  document.addEventListener('jt:render', () => {
    if (hasOptionalCookieConsent() && !document.hidden) {
      void startSpan({ name: 'Storefront render', op: 'ui.render' }, () =>
        new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    }
  });
}
