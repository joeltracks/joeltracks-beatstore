// Shared Hono code can also run outside Node. Only the Node entry installs a reporter.
export let reportError: (error: unknown) => void = () => {};
export function setErrorReporter(report: typeof reportError) {
  reportError = report;
}
