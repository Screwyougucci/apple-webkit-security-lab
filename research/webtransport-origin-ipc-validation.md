# WebTransport ClientOrigin IPC validation — behavior matrix and evidence

## Current verdict (2026-12-19)

**Status: source-confirmed validation gap; runtime exploitability not established.**

This is a post-renderer-compromise trust-boundary hypothesis. It is not a website-only exploit and must not be described as account takeover, RCE, high severity, or bounty-eligible on current evidence.

## What the current source actually does

Audited files on WebKit `main`:

1. `Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.messages.in` declares the WebContent-to-NetworkProcess argument as `IPC::Untrusted<WebCore::ClientOrigin>`.
2. `NetworkConnectionToWebProcess::initializeWebTransportSession` in `NetworkConnectionToWebProcess.cpp` immediately extracts it with `unsafeExtractWithoutValidation(IPC::UnvalidatedReason::NeedsReview)`.
3. The handler checks URL validity, port policy, disallowed IPs, duplicate session IDs, feature enablement, and additional-header validity. It does not call `ProcessHostsDomain` or another ClientOrigin validator before passing the value into `NetworkTransportSession::create`.
4. On Cocoa, `NetworkTransportSessionCocoa.mm` converts `clientOrigin.clientOrigin` to a string and installs it as the WebTransport CONNECT request's `Origin` header.
5. `NetworkValidationProcedures.h` defines `ProcessHostsDomain::checkUntrusted(ClientOrigin)`. That procedure checks the client domain against domains hosted by the sending process and checks the top origin through `ProcessMayClaimFirstPartyForCookies`. It is not called by the audited WebTransport handler.

This proves the dataflow and the missing receiver-side check in the inspected source. It does **not** prove a malicious renderer can cause a live server to receive a forged header, nor does it establish the practical impact.

## Behavior matrix — observed versus not yet observed

| Case | Source-level finding | Runtime result |
|---|---|---|
| Authorized client origin | No explicit ClientOrigin validator in this handler; value reaches session creation | Not run |
| Forged client origin (site A process claims site B) | No explicit check against process-hosted domains before session creation; Cocoa uses client origin for CONNECT Origin | Not run; server receipt unproven |
| Forged top origin | No explicit ClientOrigin validator here; top origin is carried into session and later used in server-trust authentication challenge association | Not run; impact unproven |
| Legitimate cross-site frame | No explicit validation here; process/site-isolation rules may affect legitimate cases | Not run |
| Opaque origin | The validator implementation treats an empty registrable domain as non-comparable; WebTransport behavior for opaque origins not tested | Not run |

**Important:** “No explicit check in this handler” is not equivalent to “the runtime accepts the forged value.” This matrix intentionally does not mark any forged case as passed.

## Why the runtime test needs a macOS WebKit build

The inspected handshake implementation uses Apple's Network.framework WebTransport APIs in `NetworkTransportSessionCocoa.mm`. A browser-level test using stock Playwright WebKit cannot forge this private WebContent-to-NetworkProcess IPC argument. A proper end-to-end test needs:
- a WebKit build with the Cocoa WebTransport backend enabled;
- a controlled local HTTPS/HTTP3 WebTransport endpoint with a request logger;
- a test-only IPC sender or TestWebKitAPI hook able to invoke the NetworkProcess handler with a deliberately mismatched `ClientOrigin`;
- instrumentation to record whether the IPC is rejected/connection terminated and whether the local server receives a CONNECT request.

The user's available Windows machine cannot run the Cocoa Network.framework path. The GitHub source-level test can check code structure, but cannot establish runtime behavior. A macOS runner with a built WebKit tree is required.

## Controlled test matrix for a macOS harness

Use only synthetic local test origins (e.g. `site-a.test` and `site-b.test`) routed to a local test server. Do not send forged headers to real third-party services.

| Case | Sender process authority | IPC ClientOrigin | Required observation |
|---|---|---|---|
| Positive control | site-a.test | top=site-a.test, client=site-a.test | Handshake may proceed; server records Origin site-a.test |
| Client-origin mismatch | site-a.test only | top=site-a.test, client=site-b.test | Receiver rejects before session creation; no server handshake |
| Top-origin mismatch | site-a.test only | top=site-b.test, client=site-a.test | Receiver rejects unless site-b.test is in the sender's allowed first-party set |
| Legitimate allowed cross-site context | sender legitimately authorized for both relevant sites | top=site-b.test, client=site-a.test | Must not be falsely rejected; verify expected process/site-isolation policy |
| Opaque origin | sender's legitimate opaque context | opaque top/client as produced by WebCore | Must follow WebKit's intended opaque-origin policy; never infer from a string-only mock |

Record for every case:
- sender process identifier and its registered/hosted domains;
- top and client origins in the IPC payload;
- validation outcome and IPC connection disposition;
- whether NetworkTransportSession was created;
- whether the local server received a CONNECT request;
- exact Origin header observed;
- whether server-trust/authentication callbacks were associated with the correct page.

## Existing repository test

`tests/webtransport-origin-ipc-guard.test.js` is a **source-level regression guard**, not the native behavior test. It expects a future fix to validate the IPC value and rejects the current `NeedsReview` extraction. It has not been executed against a local WebKit checkout in this session.

Run from PowerShell after obtaining a WebKit checkout:

```powershell
$env:WEBKIT_SOURCE_DIR = "C:\\path\\to\\WebKit"
npm test
```

## Novelty / prior-art correction

The exact `NeedsReview` network-process origin audit map is already publicly documented in WebKit Weekly's November 2026 analysis. That article explicitly says the refactor was intended to make no behavior change, that validation procedures such as `ProcessHostsDomain` were added but not yet wired in, and that the markers identify trust-boundary review targets. Therefore this specific observation is **not a novel discovery by itself**. A distinct, reproducible impact could still be reportable, but it must be demonstrated and screened against WebKit Bugzilla, commits, advisories, and private/embargoed reports before submission.

A public cross-browser WebTransport Origin-forgery issue is also a technical analogue, which further weakens any claim that the general bug class is new.

## Next source-audit checks

1. Determine whether a follow-up WebKit commit has wired a validator into this handler since the reviewed revision. Re-check the exact current `main` file before any report.
2. Inspect the UI-process/WebProcess page authorization for the mandatory `pageID` passed to WebTransport and compare it with `createSocketChannel`'s explicit `allowsWebPageProxyIdentifier` check. Keep this as a separate hypothesis until its downstream use and authority checks are fully traced.
3. Review other NetworkProcess `NeedsReview` ClientOrigin handlers, prioritizing ones that affect cross-origin storage, cache, service workers, or credentials. Do not reuse this WebTransport lead as if it were a new independent finding.
