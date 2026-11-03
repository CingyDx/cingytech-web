# Security configuration — updated 2026-11-03

Publish only public/. No backend secrets belong in that directory. This is configuration documentation, not proof of a safe production deployment.

## Browser controls
public/_headers sets CSP, frame denial, nosniff, referrer policy, restricted browser capabilities, HSTS (without the unregistered preload directive), COOP same-origin-allow-popups and CORP same-origin. COEP is deliberately omitted: cross-origin isolation is not needed by this site and require-corp could break external integrations. Netlify owns the Server response header; hiding its name is not a security boundary.

CSP disallows inline/eval scripts and inline styles. The existing animation and a provider-like reCAPTCHA transform using Google official public test key were browser-tested under the strict policy; no CSP errors were observed. Google iframe emitted storage-permission warnings, not first-party errors. This does not validate production Netlify CAPTCHA detection or server token verification. Google origins are explicit.

## Contact forms
All three static declarations use both honeypot and Netlify-provided reCAPTCHA2. Both form attribute and widget marker must be detected during deployment. FormData automatically includes g-recaptcha-response; UI prevents an empty token from being posted. Netlify must reject missing/invalid tokens server-side. This has NOT been proven until a preview deployment and provider configuration checks are completed. Client maxlength is a usability control, not a server input limit.

netlify.toml declares a 30 requests/60 seconds per IP+domain rate rule on the dedicated /form-submit endpoint. Public forms submit there. The initial root-path rule caused 429s during normal page browsing and was replaced after live verification. Check post-processing deploy logs for accepted rate rule; invalid rules do not necessarily fail a deploy. Enforcement can lag by up to 10 seconds; it is not a guarantee against distributed floods. Alternate form submission paths may still reach Netlify Forms, so this rule does not replace CAPTCHA. No live flood test is authorized or needed.

Google Ads loads only after marketing consent; CAPTCHA is a separately disclosed form-security integration. Verify consent-denied usability and real CAPTCHA in preview before production. Never log contact details or challenge tokens in tests.

## Release checks
Run npm test, mobile/desktop browser checks, CSP console review, CAPTCHA provider detection, successful single agreed test with provider receipt, failure/expired challenge paths and rate-rule acceptance logs. Do not label a local mocked response as a real form delivery. Keep DNS changes separate from source deployment.
