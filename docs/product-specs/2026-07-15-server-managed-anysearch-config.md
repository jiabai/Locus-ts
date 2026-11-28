# Server-Managed Anysearch Config

Locus obtains search tools for draft generation through the AnySearch MCP server. An administrator configures the MCP URL and optional API key in Admin Web. Desktop checkout reads the saved configuration on each request.

## Requirements

- Admin Web can configure the anysearch MCP URL and an optional API key on the same admin page as the LLM config.
- The service encrypts the API key with AES-256-GCM before writing it to SQLite, using `APP_LLM_CONFIG_ENCRYPTION_KEY`. Admin responses expose only the last four characters. Authenticated desktop checkout returns the usable key for the MCP connection.
- The anysearch API key is optional (anonymous MCP access is valid). The admin form supports three key states: **set** (non-blank → overwrite), **keep** (blank, clear flag off → preserve existing key), and **clear** (clear flag on → remove the key → anonymous). Anonymous must remain reachable; the LLM config's two-state "blank = keep" form cannot express "clear", so it is not copied verbatim.
- The MCP URL is required; a save with an empty URL is rejected. A record with a URL but no key is the anonymous state.
- Admin Web writes the singleton record in the database. Server startup reads the encryption key from its environment.
- The `/api/desktop/anysearch/checkout` contract is unchanged: it returns `{ mcp_url, api_key }` with `api_key: null` for anonymous. When no anysearch record exists (or its URL is empty), checkout still returns `400 ANYSEARCH_CONFIG_MISSING`.
- Checkout reads the live store record per request, so an admin save takes effect immediately without a server restart.
- The TypeScript worker uses `APP_ANYSEARCH_SOURCE=server` and reads the configuration through [its MCP client](../../worker-ts/src/ai/workspace/mcp-client.ts).

## Security Boundary

- The anysearch key is a low-sensitivity, revocable Bearer token for an external search service; it is not a supplier master key.
- Encrypting the key at rest reuses the LLM config encryption key. Because that encryption key is itself currently sourced from `server/.env`, encryption-at-rest here is **consistency with the LLM path, not a defense against an attacker who already has `server/.env`**. Moving the encryption key out of `.env` into a secret manager is a shared hardening item for both LLM and anysearch config and is explicitly out of scope for this change.
- Production checkout uses HTTPS.
- The checkout endpoint authenticates the desktop session (`authenticateDesktop`) and returns the key only to a signed-in desktop client, identical to today. Configuration is admin-only (login + CSRF); end users see no anysearch disclosure.

## Acceptance Criteria

- Admin can save an anysearch MCP URL + key; the key is stored encrypted and only its last-4 is shown thereafter.
- Admin can save a URL with no key (anonymous); checkout then returns `api_key: null` and the worker builds the MCP config with no `Authorization` header.
- Admin can clear a previously saved key (switch to anonymous) via the explicit clear affordance; the stored key is removed and checkout returns `api_key: null`.
- Admin can replace the key by entering a new one; the old key is overwritten.
- Leaving the key field blank without the clear flag preserves the existing key.
- After saving, the next `/api/desktop/anysearch/checkout` returns the new values with no server restart.
- With no anysearch record saved, checkout returns `400 ANYSEARCH_CONFIG_MISSING`.
- `FRAMEQ_ANYSEARCH_MCP_URL` / `FRAMEQ_ANYSEARCH_API_KEY` are no longer read anywhere in `server/src`; setting them in the environment has no effect.
- The `生成文字稿` feature still generates a web-grounded draft end-to-end after the migration, with no worker code change.
