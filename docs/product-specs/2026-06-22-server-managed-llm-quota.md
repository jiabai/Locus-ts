# Server-Managed LLM Config and Monthly Quota

In managed mode, the administrator configures a dedicated Locus supplier key on the server. During generation, the worker requests credentials through the signed-in user's account. For user-owned keys, see the [BYOK specification](2026-11-10-llm-byok-custom-providers.md).

## Requirements

- Admin Web configures the managed provider, base URL, model, timeout and dedicated client API key. Desktop settings handle the user's separate BYOK profiles.
- The LLM API key is encrypted before being stored in SQLite and is never fully displayed in Admin responses.
- Each 31-day activation grants 20 AI Credits.
- Administrators may add quota only through the audited entitlement-adjustment operation. FrameQ has no supported administrator flow to silently set, reduce, or reset a user's remaining quota.
- Each distinct successful managed checkout consumes one AI Credit. Managed summary, inspiration, dissection and note title generation check out credentials per model call. Draft generation checks out once per run and shares the credentials across tool turns. Transcript polishing checks out once per run and shares the credentials across chunks.
- Reusing the same checkout request ID for the same user must not debit another Credit.
- Distinct concurrent checkout IDs must not overrun the remaining balance. Server checkout uses one
  database conditional entitlement update and the unique per-call usage event in the same
  transaction; an event-write failure rolls back the increment.
- Renewing before expiry extends entitlement and adds 20 more AI Credits; reactivating after expiry starts a fresh 31-day window with 20 Credits and 0 used.
- Account status shows entitlement and remaining AI Credits. User-facing copy must not present this balance as a guaranteed number of AI-generation actions.
- `/api/desktop/account` exposes separate gates: `can_process` means the signed-in user has an active entitlement for local video/audio/ASR processing; `can_generate_ai` means the user can start a confirmed AI output and therefore also requires server LLM config plus remaining quota.
- An inactive or expired entitlement blocks new local processing. An active user with exhausted Credits or missing managed LLM configuration can still run local transcription. The desktop's manual generation controls check `can_generate_ai` even when BYOK is selected. Once running, the BYOK worker calls the user's supplier directly. Draft search also requires an authenticated AnySearch checkout.

## Security Boundary

- The service stores and distributes only a dedicated supplier key for FrameQ clients, never the supplier master key.
- Transport relies on HTTPS; FrameQ does not use custom response-body encryption as a primary security boundary.
- Because the key is delivered to the desktop runtime, a sufficiently advanced user may extract it. The mitigation is a dedicated, revocable, low-blast-radius supplier key.
- The service does not proxy LLM requests and does not receive videos, audio, transcripts, generated insights, local history, cookies, or user local configuration.

## Acceptance Criteria

- Admin can save and replace the LLM config, including a new API key, without the key being exposed back in full.
- A desktop user can redeem an activation code and see 20 available AI Credits.
- Managed generation checks account/config readiness before requesting credentials. The server records the debit at checkout, and subsequent supplier failures preserve that debit.
- Reusing the same per-call checkout/request ID does not double-charge that same LLM API call attempt.
- Independent Prisma clients racing distinct IDs for the final Credit permit exactly one consumed
  result; racing the same ID consumes once and subsequent safe retry returns the existing checkout.
- When Credits reach 0, the desktop client blocks summary/inspiration generation with an account-panel explanation; local video extraction and ASR transcription remain available for signed-in users with active entitlement.
- An administrator quota grant increases `llmQuotaLimit`, preserves `llmQuotaUsed`, and creates an append-only record with administrator, user, reason, before/after values, and timestamp in the same transaction.
