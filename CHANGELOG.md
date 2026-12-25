# Changelog

## [Unreleased]

## [0.2.0] - 2027-01-11

- Zitadel: an HTTP SMS provider handler (`kwtsms-auth-relay/zitadel`) checks the `ZITADEL-Signature` header and sends Zitadel SMS codes through kwtSMS.
- Casdoor: an HTTP body template for the Custom HTTP SMS provider that sends Casdoor SMS codes through kwtSMS directly (recipes/casdoor-body-template.json).
- authentik: a webhook mapping for the Generic SMS provider (recipes/authentik-webhook-mapping.py).
- Ory Kratos: an HTTP SMS courier body and Arabic SMS texts that send Kratos sign-up, sign-in and verification codes through kwtSMS directly (recipes/ory-kratos/).
- WSO2 Identity Server and Asgardeo: a custom SMS provider handler (`kwtsms-auth-relay/wso2`) sends WSO2 SMS through kwtSMS.
- Authgear: a Custom SMS Gateway script that sends Authgear SMS through kwtSMS directly (recipes/authgear-custom-sms.ts).
- Okta: a Telephony Inline Hook handler (`kwtsms-auth-relay/okta`) sends Okta SMS sign-in codes through kwtSMS and answers Okta in its own format. Anything not delivered (test mode, voice calls, refused numbers, kwtSMS errors) is handed back so Okta sends the code itself.
- Shared stores: an optional `add` makes the limits exact on several servers (README, "Serverless and several instances").
- Bug fixes.

## [0.1.0] - 2026-11-16

- First release: send Clerk and Neon Auth SMS (OTP) through kwtSMS. Web-standard handlers for Clerk's `sms.created` webhook and Neon Auth's `send.otp` webhook, an Express adapter, and examples for Next.js, Cloudflare Workers and Express.
- Webhook signatures are verified before anything is sent: Svix for Clerk, Ed25519 for Neon Auth.
- Safe by default: test mode unless `live: true`, country allowlist (Kuwait), resend cooldown, per-number hourly cap, one send per event id, and logs that never hold the code or the full number.
