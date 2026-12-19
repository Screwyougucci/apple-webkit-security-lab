# WebTransport ClientOrigin IPC validation — controlled regression plan

## Status

- **Lead:** plausible, source-confirmed trust-boundary gap.
- **Exploitability:** not yet demonstrated.
- **Severity:** unassigned; do not call this high/critical or bounty-eligible yet.
- **Test status:** source-level guard added; native WebKit IPC regression test has not been run.
- **No external targets:** all runtime validation must use a local, controlled WebTransport endpoint and a WebKit test build.

## Exact source path

1. `Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.messages.in` declares:

   `InitializeWebTransportSession(..., IPC::Untrusted<WebCore::ClientOrigin> clientOrigin)`

2. `Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.cpp` receives that value in `NetworkConnectionToWebProcess::initializeWebTransportSession`, then calls:

   `unsafeExtractWithoutValidation(IPC::UnvalidatedReason::NeedsReview)`

   The handler validates URL/port/IP restrictions and additional headers, but the audited function body does not validate the claimed `ClientOrigin` against the sending process before passing it to `NetworkTransportSession::create`.

3. `Source/WebKit/NetworkProcess/webtransport/cocoa/NetworkTransportSessionCocoa.mm` constructs the WebTransport CONNECT request's `Origin` header from `clientOrigin.clientOrigin.toString()` via `nw_webtransport_options_add_connect_request_header`.

4. `Source/WebKit/NetworkProcess/NetworkValidationProcedures.h` already contains `ProcessHostsDomain`, including a `checkUntrusted(const WebCore::ClientOrigin&)` overload. It checks that the client domain is hosted by the sending WebContent process and that the top origin is allowed as a first party. It also contains a WebSocket-specific client-origin validator. The WebTransport handler does not currently use either validator.

## Threat model and hypothesis

This requires a compromised WebContent process capable of sending forged IPC; ordinary JavaScript cannot directly supply this IPC argument. If the NetworkProcess accepts a forged `ClientOrigin`, the privileged network stack may emit a WebTransport handshake with an attacker-chosen `Origin` value. A server that relies on the Origin header as its browser-origin authorization boundary could then misidentify the requesting site.

This is a potential post-renderer-compromise isolation failure, not a standalone website-to-browser exploit. The actual impact depends on server behavior and whether the connection and response are usable under the relevant WebKit policy.

## Controlled runtime regression matrix

Use only a local WebTransport server with a request logger and two synthetic origins, for example `https://site-a.test` and `https://site-b.test`. Do not use real accounts or third-party endpoints.

| Case | IPC sender's authorized site | Claimed ClientOrigin | Expected after fix |
|---|---|---|---|
| Positive control | site-a.test | site-a.test | Session may proceed; server sees Origin: site-a.test |
| Forged client origin | site-a.test | site-b.test | IPC rejected/renderer terminated; server receives no handshake |
| Forged top origin | site-a.test | topOrigin=site-b.test, clientOrigin=site-a.test | IPC rejected unless site-b.test is in the sender's allowed first-party set |
| Legitimate cross-site frame | site-a.test process hosting site-a.test frame under allowed site-b.test top frame | topOrigin=site-b.test, clientOrigin=site-a.test | Session may proceed only if both process-hosting and first-party checks pass |
| Opaque origin | controlled opaque origin | opaque origin | Follow WebKit's documented opaque-origin policy; no accidental acceptance of a non-opaque forged site |

For each case record:
- the IPC validation result (accepted/rejected and whether the sender is terminated);
- whether the local server received a CONNECT request;
- the exact Origin header observed by the local server;
- whether a session/response was returned to the WebContent process.

The security assertion is not merely that the server rejects the request. The NetworkProcess must reject a sender claiming a site it is not authorized to host, before creating the network session.

## Regression artifacts in this repository

- `tests/webtransport-origin-ipc-guard.test.js` is a **source-level guard**. It is expected to fail against the currently audited source because the handler uses `NeedsReview` rather than a ClientOrigin validation procedure. After a proper fix, it should pass.
- Run it on a local WebKit checkout from PowerShell:

  ```powershell
  $env:WEBKIT_SOURCE_DIR = "C:\\path\\to\\WebKit"
  npm test
  ```

This static test is not a substitute for the runtime matrix above. A native TestWebKitAPI/NetworkProcess IPC test is still needed to prove the behavior end-to-end.

## Novelty screening

The public WebKit searches performed for this audit did not surface a matching WebKit bug or patch specifically fixing WebTransport's `ClientOrigin` validation path. That is not proof that no private, embargoed, or otherwise undiscoverable report exists.

There is a closely analogous public Mozilla report, Bugzilla 2031769, describing a compromised renderer forging WebTransport's Origin header through an IPC-supplied principal. That is a cross-browser analogue, not evidence that WebKit has already reported or fixed this exact path. It does mean the general bug class is known and should not be described as a new class of vulnerability.

## Fix direction to evaluate (not applied)

Use an appropriate receiver-side validator before extraction, likely `ProcessHostsDomain` or a dedicated WebTransport ClientOrigin validator, with the process-hosting check for `clientOrigin` and the first-party allowlist check for `topOrigin`. Confirm legitimate worker and cross-site-frame cases before choosing the exact validator. Also separately review whether the supplied `pageID` needs an `allowsWebPageProxyIdentifier` check; that is not included in this finding's current impact claim.
