import Parse from 'parse/node.js'

/**
 * The XMLHttpRequest the Parse SDK talks through on a server, over `fetch`.
 *
 * The SDK's own one (the `xmlhttprequest` package) asks for `agent: false`, so every query opened a
 * new connection to Parse, TLS handshake included when Parse is on https. `fetch` keeps connections
 * open and reuses them. Only what the SDK's RESTController touches is here; `status` 0 is how it
 * recognises a network failure (it then retries).
 */
export class FetchXHR {
  readyState = 0
  status = 0
  responseText = ''
  onreadystatechange: (() => void) | null = null
  onabort: (() => void) | null = null
  _aborted = false
  private method = 'GET'
  private url = ''
  private requestHeaders: Record<string, string> = {}
  private responseHeaders = new Headers()
  private controller = new AbortController()

  open(method: string, url: string) {
    this.method = method
    this.url = url
  }

  setRequestHeader(name: string, value: string) {
    this.requestHeaders[name] = value
  }

  getResponseHeader(name: string) {
    return this.responseHeaders.get(name)
  }

  getAllResponseHeaders() {
    return [...this.responseHeaders].map(([name, value]) => `${name}: ${value}`).join('\r\n')
  }

  async send(body?: any) {
    try {
      const response = await fetch(this.url, {
        method: this.method,
        headers: this.requestHeaders,
        body: this.method === 'GET' || this.method === 'HEAD' ? undefined : body,
        signal: this.controller.signal,
      })
      this.responseText = await response.text()
      this.responseHeaders = response.headers
      this.status = response.status
    } catch {
      this.responseText = ''
      this.status = 0
    }
    if (this._aborted) return
    this.readyState = 4
    this.onreadystatechange?.()
  }

  abort() {
    this._aborted = true
    this.controller.abort()
    this.onabort?.()
  }
}

/** `_setXHR` is the SDK's own hook for this; it is not in its types. */
export function useKeepAliveParse() {
  ;(Parse as any).CoreManager.getRESTController()._setXHR(FetchXHR)
}
