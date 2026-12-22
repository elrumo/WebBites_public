// Where the API lives is a property of the installation, so these are filled in at startup by
// app/plugins/dev-api-origin.ts from the configured backend address (live bindings: importers
// see the updated value). Kept apart from devApi.js, which re-exports them, because that plugin
// runs on every page and the API reference should not load with it.
export let API_BASE_URL = '/v1/api'
export let OPENAPI_URL = '/_docs/scalar'
export let MCP_URL = '/mcp'
export let MCP_RESOURCE_METADATA_URL = '/.well-known/oauth-protected-resource/mcp'

export function setApiOrigin(origin) {
  const base = String(origin || '').replace(/\/+$/, '')
  API_BASE_URL = `${base}/v1/api`
  OPENAPI_URL = `${base}/_docs/scalar`
  MCP_URL = `${base}/mcp`
  MCP_RESOURCE_METADATA_URL = `${base}/.well-known/oauth-protected-resource/mcp`
}
