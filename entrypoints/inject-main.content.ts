// Runs in the page's MAIN world so it can observe Facebook's own fetch/XHR
// calls. It only reads response bodies for /api/graphql/ requests and forwards
// each parsed JSON payload to the isolated content script via window.postMessage.
// It must never alter requests or responses — the FB page has to keep working.

const POST_MESSAGE_SOURCE = 'fb-apartments-map';

export default defineContentScript({
  matches: ['*://*.facebook.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    console.log('[fbam-inject] installed on', location.href);
    const isGraphqlUrl = (url: string): boolean => url.includes('/api/graphql/');

    // FB sometimes streams a GraphQL response as several newline-delimited JSON
    // objects in one body. Split and parse each independently so one bad chunk
    // doesn't discard the rest.
    const forwardBody = (rawBody: string): void => {
      if (!rawBody) return;
      console.log(`[fbam-inject] graphql response body, ${rawBody.length} chars`);
      const lines = rawBody.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let payload: unknown;
        try {
          payload = JSON.parse(trimmed);
        } catch {
          continue;
        }
        try {
          window.postMessage(
            { source: POST_MESSAGE_SOURCE, type: 'graphql-payload', payload },
            '*',
          );
        } catch {
          // postMessage can throw on non-cloneable payloads; skip those.
        }
      }
    };

    const resolveUrl = (input: unknown): string => {
      try {
        if (typeof input === 'string') return input;
        if (input instanceof Request) return input.url;
        if (input instanceof URL) return input.href;
        const maybe = (input as { url?: unknown } | null)?.url;
        return typeof maybe === 'string' ? maybe : '';
      } catch {
        return '';
      }
    };

    // --- fetch ---
    const originalFetch = window.fetch;
    window.fetch = function patchedFetch(
      this: unknown,
      ...args: Parameters<typeof fetch>
    ): ReturnType<typeof fetch> {
      const promise = originalFetch.apply(this as typeof globalThis, args);
      try {
        const url = resolveUrl(args[0]);
        if (url && isGraphqlUrl(url)) {
          console.log('[fbam-inject] observed graphql fetch:', url);
          promise
            .then((response) => {
              try {
                response
                  .clone()
                  .text()
                  .then(forwardBody)
                  .catch(() => {});
              } catch {
                // clone() can throw if body was already consumed elsewhere.
              }
            })
            .catch(() => {});
        }
      } catch {
        // Never let observation interfere with the real request.
      }
      return promise;
    };

    // --- XMLHttpRequest ---
    const URL_KEY = '__fbApartmentsUrl';
    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function patchedOpen(
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      ...rest: unknown[]
    ) {
      try {
        (this as unknown as Record<string, unknown>)[URL_KEY] =
          typeof url === 'string' ? url : url.href;
      } catch {
        // ignore
      }
      // @ts-expect-error — forward the original variadic signature untouched.
      return originalOpen.call(this, method, url, ...rest);
    };

    XMLHttpRequest.prototype.send = function patchedSend(
      this: XMLHttpRequest,
      ...args: Parameters<XMLHttpRequest['send']>
    ) {
      try {
        const url = (this as unknown as Record<string, unknown>)[URL_KEY];
        if (typeof url === 'string' && isGraphqlUrl(url)) {
          console.log('[fbam-inject] observed graphql XHR:', url);
          this.addEventListener('load', function onLoad(this: XMLHttpRequest) {
            try {
              if (this.responseType === '' || this.responseType === 'text') {
                forwardBody(this.responseText);
              }
            } catch {
              // ignore unreadable responses
            }
          });
        }
      } catch {
        // Never let observation interfere with the real request.
      }
      return originalSend.apply(this, args);
    };
  },
});
