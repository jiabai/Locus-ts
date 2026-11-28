# Locus Activation Code Authorization Spec

> Supersession note (2026-08-24): the administrator-issued distribution path in this document is
> retained for administrator universal codes, but it is no longer the planned default desktop
> unlock path. Inactive or expired users self-request account-bound activation codes by email under
> `docs/product-specs/2026-08-24-self-service-email-activation-code.md`.

## Background

Locus uses email login and one-time activation codes. Successful redemption grants a 31-day monthly pass and the code's AI Credit allowance.

## Goals

- Let signed-in desktop users redeem a one-time activation code to open a 31-day monthly pass for processing.
- Let the configured administrator generate and inspect activation codes through Admin Web.
- Reuse the existing `Entitlement` record as the only processing gate.
- Keep videos, audio, transcripts, history, and local model cache on the user's machine. LLM key/config is managed by FrameQ server, not desktop `.env`.

## User-visible Requirements

- The account sheet shows an activation code input after email login when the user has no active monthly pass entitlement.
- A signed-in user can paste an activation code and redeem it.
- Successful redemption opens or extends the user's monthly pass entitlement by 31 days from the later of now or the current entitlement expiry.
- Invalid, expired, or already redeemed codes show a generic actionable error.
- Users without an active entitlement remain blocked from new processing and insight retry.

## Admin Requirements

- Admin login uses a purpose-scoped email OTP. Production requires `APP_ADMIN_EMAIL` and permits only that address to sign in as administrator.
- Admin sessions are stored in HttpOnly cookies and expire after 12 hours.
- The Admin page can generate one-time activation codes for 31-day monthly passes with a default 30-day redemption deadline.
- The Admin page lists users, current entitlement status, and activation code status.
- Full activation codes are shown only immediately after generation; the database stores hashes and a short prefix only.

## Non-goals

- No public self-serve checkout, WeChat purchase entry, invoice, refund, coupon marketplace, or multi-admin role system in this version.
- No automatic renewal and no paid-plan tiering beyond the fixed 31-day activation code.

## Acceptance Criteria

- The configured administrator can sign in, generate a code and see its prefix in the list. The database stores the code hash and prefix.
- A desktop user can redeem a valid code once and immediately receives an active monthly pass with `can_process=true`.
- Reusing the same code, redeeming an expired code, or using a wrong code does not extend the monthly pass entitlement.
- One administrator OTP creates at most one administrator session and cannot be consumed by the
  desktop-login flow; OTP attempt/consume/session writes commit or roll back together.

