# Web User Dashboard Spec

## Background

Locus serves both desktop and browser sign-in at `/login`. Both use email OTP. Browser sign-in opens the dashboard. Desktop sign-in creates a browser session and a one-time ticket for the desktop app.

Users and support staff occasionally want a browser-side view of their own account state (email, plan expiry, remaining AI Credits, activation-code binding) without having to open the desktop app. The Admin Web already demonstrates a working "email OTP → httpOnly session cookie + CSRF double-token → server-rendered page" pattern; this spec reuses that pattern for a per-user web dashboard and keeps the desktop deep-link flow untouched.

## Goals

- Add a per-user Web dashboard at `GET /dashboard` that any signed-in user can reach in a browser.
- Browser users complete email-OTP sign-in and reach `/dashboard`.
- Reuse the existing `desktop_login` OTP purpose so a single issued OTP can be verified by either the desktop ticket path or the new web-session path; OTP issuance, rate limiting, TTL, and delivery semantics stay unchanged.
- Issue an HttpOnly `app_user_session` cookie and a script-readable `app_user_csrf` cookie. The deployment's `secureCookies` flag controls the `Secure` attribute.
- Show account information and quota on the dashboard: email, entitlement expiry, AI Credit limit / used / remaining, reset time, `can_process`, `can_generate_ai`, and bound activation-code identity when available. This mirrors the desktop `/api/desktop/account` contract.
- Desktop sign-in returns the deep-link `redirect_url` and sets a browser session for the dashboard.
- Plain web sign-in opens the dashboard.

## Non-goals

- No self-service purchase, refund, invoice, or WeChat Pay re-enablement in this version. The retired self-serve purchase flow stays retired.
- No activation-code redemption UI on the dashboard in this version; the page only displays the currently bound activation identity if one exists.
- No task-history list, no AI insight preferences editing, no LLM config editing, and no transcript review on the dashboard in this version. Only the account-and-quota block is in scope; everything else is a placeholder.
- No change to the desktop client binary, the Tauri deep-link handler, `/api/desktop/*` contracts, the worker, or the bundled ASR model path.
- No multi-device session list, no "revoke other sessions" UI, no SSO, no password login, no social login. Email OTP remains the only login factor.
- No public marketing site changes; the dashboard is an authenticated user page, not part of the public web marketing site.
- No version-number assignment in this spec. The work is out of scope for the already-tagged v0.3.0 and will land in a later iteration; the version bump is decided in the ExecPlan.

## Login Branching Requirements

- The single `/login` HTML page continues to be served by `GET /login`.
- The page's front-end script inspects the URL query:
  - With `desktop=1`, a missing or empty `redirect_uri` defaults to `pro.8xf.app://auth/callback`. If the effective URI matches that callback, desktop mode posts to `/auth/email/start` and `/auth/email/verify`. Successful verification returns `{ ticket, redirect_url }`, sets both user cookies and displays the success panel.
  - Otherwise the page operates in **web mode**: it posts to `/user/auth/email/start` and `/user/auth/email/verify` and on success sets the returned cookies via the browser's normal cookie handling, then performs `window.location.href = "/dashboard"`. No deep link is invoked.
- The desktop client supplies `desktop=1`, a state value and the registered callback. Opening `/login` without a query selects web mode.
- Web mode redirects only to the fixed path `/dashboard`.

## Desktop Login Success Page

After a successful desktop-mode OTP verification, the login page displays a success panel with these actions.

- Shows "登录成功" as the primary status.
- Tells the user they can close the browser and return to Locus.
- Shows a "去到 Web Dashboard" link pointing to `/dashboard` (the web session cookie was set by `/auth/email/verify`, so the link lands on the dashboard without re-auth).
- Triggers `pro.8xf.app://auth/callback?ticket=...&state=...` after a short delay so the operating system can pass the ticket to Locus.

The desktop client contract is unchanged: `/auth/email/verify` still returns `{ ticket, redirect_url }` and the desktop client still exchanges the ticket for a `session_token` via `/api/desktop/sessions/exchange`. The only addition is that the same verify call now also creates a web session and sets its cookies, giving the user optional browser-side access to `/dashboard`.

The web session and the desktop session are independent: logging out of `/dashboard` (via `POST /user/auth/logout`) revokes only the web cookie session and does not affect the desktop bearer token; the desktop `POST /api/desktop/logout` revokes only the bearer token and does not affect the web cookie session.

## Service Requirements

- Add `server/src/userAuth.ts` exporting a `UserAuthService` with:
  - `startEmailLogin({ email, ip, state })` that issues an OTP with the existing `desktop_login` purpose (no new purpose), reusing the store's `issueEmailOtp` and the same rate-limit / TTL / delivery-failure invalidation behavior as `AuthService`.
  - `verifyEmailCode({ email, code, state })` validates the OTP and creates a web session, returning `{ sessionToken, csrfToken, session: UserSessionRecord }`.
  - `authenticate(sessionToken)` that looks up a session by token hash and returns the session record or `null`.
  - `validateCsrf(session, csrfToken)` using the same constant-time comparison as `AdminAuthService`.
- Extend `server/src/auth.ts` `AuthService` with `verifyEmailCodeAndCreateWebSession({ email, code, state })` that atomically consumes the `desktop_login` OTP, creates a desktop ticket, AND creates a web user session in one store call. Returns `{ ticket, redirectUrl, sessionToken, csrfToken }`. This is the path used by `POST /auth/email/verify` (desktop mode) so the same verify call both hands the ticket to the desktop client via the deep link and sets the web session cookie so the user can optionally visit `/dashboard`. The existing `verifyEmailCode` method stays available for any caller that only needs a ticket, but the desktop route uses the new combined method.
- Add `server/src/routes/userAuth.ts` registering:
  - `POST /user/auth/email/start` — same request schema as `/auth/email/start`, calls `UserAuthService.startEmailLogin`.
  - `POST /user/auth/email/verify` calls `UserAuthService.verifyEmailCode`, sets both user cookies with `SameSite=Lax` and a `Max-Age` equal to the web session TTL, and returns `{ ok: true, redirect_url: "/dashboard" }`.
  - `POST /user/auth/logout` — validates the session cookie and CSRF, revokes the session, clears both cookies, returns `{ ok: true, redirect_url: "/login" }`.
- In `server/src/routes/desktopAuth.ts`, `POST /auth/email/verify` calls `AuthService.verifyEmailCodeAndCreateWebSession`, sets the same user cookies with the same attributes as web verification, and returns `{ ticket, redirect_url }`.
- Add `server/src/dashboardPage.ts` exporting `renderDashboardPage({ email, account, csrfToken })` that returns the HTML string for `/dashboard`. The page must:
  - Render the user's email, entitlement expiry, AI Credit limit / used / remaining / reset time, `can_process`, and `can_generate_ai`.
  - Render the bound activation-code identity (code prefix + redeemed-at) when one exists; otherwise show "未绑定激活码".
  - Include a logout action that posts to `/user/auth/logout` with the session's CSRF token in the `x-app-csrf` header.
  - Contain clearly marked placeholder sections for task history, settings, and other future modules, with no fake data.
- Add a dashboard route module (e.g. `server/src/routes/dashboard.ts`) registering:
  - `GET /dashboard` validates `app_user_session`. It redirects to `/login` on failure and otherwise renders the user's account snapshot.
  - `GET /api/dashboard/account` — validates the cookie and returns the same account-and-quota JSON shape as the desktop `/api/desktop/account` contract (email, entitlement expiry, quota limit/used/remaining, reset time, `can_process`, `can_generate_ai`, bound activation identity). This is the data source the server-rendered page uses; exposing it as JSON is for future client-side refresh, not for third parties.
- The user session TTL is `90` days, matching the existing desktop `SESSION_TTL_MS`, so web and desktop sessions have comparable lifetime.
- `server/src/server.ts` wires `UserAuthService` and the new route modules into `buildServer`, reusing the existing `secureCookies` dependency. No new environmental configuration is required.

## Store Requirements

- Add to `server/src/store/contracts.ts` and implement in both the memory store and PrismaStore:
  - `verifyUserOtpAndCreateWebSession(input: { email; state; codeHash; sessionTokenHash; csrfTokenHash; now; sessionExpiresAt })` — atomically consumes a `desktop_login` OTP (same table, same state/email/code matching, same attempt/failure accounting as `verifyDesktopOtpAndCreateTicket`) and creates a `UserSessionRecord`. Returns `{ status: "verified"; user; session } | { status: "invalid" } | { status: "temporarily_unavailable" }`.
  - `verifyDesktopOtpAndCreateTicketAndWebSession(input: { email; state; codeHash; ticketHash; sessionTokenHash; csrfTokenHash; now; ticketExpiresAt; sessionExpiresAt })` — atomically consumes a `desktop_login` OTP, creates a `DesktopLoginTicketRecord`, AND creates a `UserSessionRecord` in one transaction. Returns `{ status: "verified"; user; ticket; session } | { status: "invalid" } | { status: "temporarily_unavailable" }`. This is the combined path used by `POST /auth/email/verify` (desktop mode) so the OTP is consumed exactly once while producing both the desktop ticket and the web session.
  - `findUserSessionByTokenHash(tokenHash, now)` — returns the live `UserSessionRecord` (not revoked, not expired) or `null`.
  - `revokeUserSession(tokenHash, now)` — marks the session revoked.
  - `createUserSession(input)` — used internally by the verify paths.
- The OTP consumption MUST be shared across all three verify paths (desktop-ticket-only, web-session-only, desktop-ticket-and-web-session): an OTP consumed by any one path cannot be reused by another. All paths read and update the same OTP row.
- Prisma: add a `UserSession` model to `server/prisma/schema.prisma` mirroring `AdminSession` (id, userId, email, sessionTokenHash, csrfTokenHash, expiresAt, createdAt, revokedAt) and a migration under `server/prisma/migrations/`. The memory store gains an equivalent in-memory structure.
- No existing store method signature changes; additions only. Existing desktop and admin store behavior stays byte-for-byte identical. The new combined method is an addition; `verifyDesktopOtpAndCreateTicket` stays available for any caller that only needs a ticket.

## User-visible Behavior

- A user opens `/login` on the Locus site, enters their email and six-digit code, and reaches `/dashboard` with email, plan expiry, remaining AI Credits and processing capabilities.
- A user signing in from the desktop sees the success panel and can open the dashboard using the browser session created by that same verification. Locus receives the ticket through the deep link.
- A user on `/dashboard` can click logout and is returned to `/login`.
- Refreshing `/dashboard` while the session cookie is valid keeps the user on `/dashboard`; with an expired or absent cookie, the user is redirected to `/login`.
- Logging out of `/dashboard` does not sign out the desktop client; the desktop bearer token stays valid until it expires or is revoked via `POST /api/desktop/logout`.
- No video, audio, transcript, history, model cache, cookie, or local configuration data is sent to the server as part of dashboard rendering. Only email, entitlement, quota, and activation-code identity are read.

## Security and Compliance

- Only email-OTP-verified users obtain an `app_user_session` cookie. OTP issuance shares the existing rate limit, IP capture, TTL and delivery-failure invalidation.
- Logout requires the session cookie and a matching `x-app-csrf` header.
- No open redirect: web mode ignores any caller-supplied `redirect_uri` and only ever lands on `/dashboard` or `/login`.
- Dashboard pages set `cache-control: no-store` and are not cached by intermediaries.
- The dashboard must not render API keys, LLM config secrets, raw video URLs, file paths, transcripts, or notes that may contain support details. It renders only account and quota fields plus the activation-code prefix (not the full code).
- Audit logs for web login reuse the existing OTP issuance/verification logging; no new sensitive log fields are introduced.

## Acceptance Criteria

- `GET /login` with no query renders the login page in web mode; submitting email + code lands the browser on `/dashboard`.
- Desktop verification returns the registered `pro.8xf.app://auth/callback` deep link and a ticket, sets both user cookies, displays the success panel and triggers the deep link.
- Locus exchanges the ticket and state for a `session_token` via `POST /api/desktop/sessions/exchange`.
- After desktop verification, `GET /dashboard` and `GET /api/dashboard/account` accept the same browser session and return 200.
- Logging out of `/dashboard` (`POST /user/auth/logout`) revokes only the web session; the desktop bearer token still works for `/api/desktop/account` until it expires or `/api/desktop/logout` is called.
- An unrecognized redirect URI selects web mode and the browser uses the fixed dashboard destination.
- `GET /dashboard` without a valid session cookie redirects to `/login`.
- `GET /dashboard` with a valid session renders the user's email, expiry, AI Credit limit/used/remaining, `can_process`, `can_generate_ai`, and bound activation-code prefix.
- `GET /api/dashboard/account` returns 200 with the account JSON for a valid session, 401 otherwise.
- `POST /user/auth/logout` with a valid session and CSRF clears cookies and returns `{ ok: true, redirect_url: "/login" }`; missing CSRF returns 403; missing session returns 401.
- An OTP consumed by the combined desktop+web verify path is rejected by the web-only verify path and vice versa; an OTP consumed by either path is rejected by the other two.
- Existing desktop `/auth/email/start`, `/api/desktop/sessions/exchange`, `/api/desktop/account`, and admin routes behave identically before and after the change (regression tests pass unchanged). The only change to `/auth/email/verify` is the addition of cookie setting; the JSON response shape (`{ ticket, redirect_url }`) is unchanged.
- Server tests cover: web-mode login success, desktop-mode login sets cookies + returns ticket + renders success panel, dashboard rendering with and without entitlement, dashboard JSON, logout, CSRF/auth failures, OTP cross-path consumption rejection across all three verify paths, cookie `Secure`/`HttpOnly`/`SameSite` attributes, and web/desktop session independence.
- Prisma migration applies cleanly on a fresh database and on a database pre-seeded with desktop/admin data.
- `uv run ruff check worker`, `npm --prefix app run lint`, `npm --prefix app run build`, and `npm --prefix app test` remain green where the change touches them (server-only change is not expected to affect app/worker gates, but they are run as regression).
- `python scripts/validate_agents_docs.py --level WARN` remains green after governance-index sync.
