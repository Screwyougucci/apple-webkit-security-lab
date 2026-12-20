# WebTransport ClientOrigin IPC validation — behavior matrix and evidence

## Investigation update (2026-12-20): page-ID authorization is the primary focused lead

The ClientOrigin `NeedsReview` extraction documented below remains a separate source-review concern. The stronger focused security lead is the independent `WebPageProxyIdentifier` authorization gap in `initializeWebTransportSession`: current WebKit `main` accepts a page ID supplied by the sending WebContent process and passes it to `NetworkTransportSession::create` without calling `allowsWebPageProxyIdentifier(m_webProcessIdentifier, pageID)`. The adjacent WebSocket `createSocketChannel` handler performs this process-scoped allow-list check and drops foreign IDs before creating its channel.

The current live GitHub `main` IPC declaration has **six** arguments: session identifier, URL, `WebTransportOptions`, additional headers, page ID, and `IPC::Untrusted<ClientOrigin>`. Earlier research that used a stale Gitiles snapshot with five arguments is corrected; do not rely on that older signature.

The WebTransport Cocoa server-trust path can forward the supplied page ID to `AuthenticationManager`; the UI process resolves it through the global page map and delivers the challenge to that page's navigation client when a page is found. A valid foreign page ID could therefore cause cross-page server-trust challenge routing if this IPC reaches session creation. This is still a runtime hypothesis, not a demonstrated exploit.

See the focused source chain and impact limits in [the page-ID evidence update](webtransport-page-id-evidence-update-2026-12-20.md) and the native experiment design in [the native challenge-routing test plan](../tests/native-webtransport-page-id-challenge-routing.md).

## Current verdict (2026-12-19)

**Status: source-confirmed validation gap; runtime exploitability not established.**

This is a post-renderer-compromise trust-boundary hypothesis. It is not a website-only exploit and must not be described as account takeover, RCE, high severity, or bounty-eligible on current evidence.

## What the current source actually does

Audited files on WebKit `main`:

1. `NetworkConnectionToWebProcess.messages.in` declares the WebContent-to-NetworkProcess argument as `IPC::Untrusted<WebCore::ClientOrigin>`.
2. `NetworkConnectionToWebProcess::initializeWebTransportSession` immediately extracts it with `unsafeExtractWithoutValidation(IPC::UnvalidatedReason::NeedsReview)`.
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

## Additional page-identifier trust gap

A separate source-level concern surfaced while comparing WebTransport with WebSocket:

- `createSocketChannel` calls `NetworkProcess::allowsWebPageProxyIdentifier(m_webProcessIdentifier, webPageProxyID)` before creating a socket channel.
- `initializeWebTransportSession` accepts a mandatory `pageID` and passes it into `NetworkTransportSession::create`, but does not make the corresponding allow-list check.
- On Cocoa, the WebTransport server-trust callback passes that page ID to `AuthenticationManager::didReceiveAuthenticationChallenge`.
- `NetworkProcessProxy::didReceiveAuthenticationChallenge` first resolves `WebProcessProxy::webPage(pageID)`. That helper looks up the ID in a global page map; it does not establish that the page belongs to the originating WebContent process.
- If the ID does not resolve, the UI process can fall back to `WebPageProxy::forMostVisibleWebPageIfAny(sessionID, topOrigin, ...)`, which selects a page by matching its current URL origin.

This suggests a distinct **authentication-challenge misattribution / UI prompt routing** hypothesis: a compromised WebContent process may be able to supply a foreign page identifier or forged top origin so a WebTransport server-trust challenge is presented through another page's navigation client. The fallback route is especially relevant because it uses the same IPC-supplied top origin. However, no prompt has been induced in a runtime test, and the exact UI/security impact is unknown. Treat this as a separate, unconfirmed lead—not as proof of credential theft or account takeover.

The regression guard now also checks that WebTransport page IDs are authorized before forwarding. It will fail against the audited handler until the check is present.

### Follow-up trace: where the authentication challenge is routed

The UI-process routing path was checked directly in current WebKit `main`:

1. `NetworkTransportSessionCocoa.mm` passes the WebTransport `pageID` and `clientOrigin.topOrigin` to `AuthenticationManager::didReceiveAuthenticationChallenge`.
2. `AuthenticationManager.cpp` forwards those values in `NetworkProcessProxy::DidReceiveAuthenticationChallenge`.
3. `NetworkProcessProxy::didReceiveAuthenticationChallenge` first calls `WebProcessProxy::webPage(pageID)`. The current implementation of that helper returns `globalPageMap().get(pageID)`; it does not take or check the originating WebContent process.
4. If the ID is not found, the UI process uses `WebPageProxy::forMostVisibleWebPageIfAny(sessionID, topOrigin, ...)`.
5. That fallback calls `WebProcessProxy::forWebPagesWithOrigin`, which iterates global pages and filters by the same website-data-store session and equality between the supplied origin and each page's current URL origin. It then prefers a visible/focused page.

This confirms a source-level route from the IPC-supplied top origin into page selection. It does **not** establish that a compromised renderer can learn another page's identifier, that a challenge can be induced under all relevant WebTransport configurations, or that the resulting UI is misleading enough to create a security impact. The fallback requires a same-session page whose current origin matches the supplied top origin. The issue remains a hypothesis until the native harness observes which page receives a controlled invalid-certificate challenge.

The page-ID authorization helper itself is process-scoped: `NetworkProcess::allowsWebPageProxyIdentifier(processIdentifier, pageID)` checks membership in the set registered for that process (and permits a null optional ID). The WebTransport handler does not call it in the inspected path. This is a stronger basis for a targeted regression test, but still not runtime proof.

## Stronger evidence: the page-ID allow-list was added for this exact threat model

A public WebKit security-hardening commit provides unusually direct context:

- Commit `6ed0b1c35498b3782df524e693e313b611e20f99` (September 23, 2026), titled **“Validate WebPageProxyIdentifier supplied by WebContent process against per-process allow-list”**, states that a malicious WebContent process can impersonate another page by guessing its `WebPageProxyIdentifier`.
- The commit introduces `NetworkProcess::allowsWebPageProxyIdentifier(processIdentifier, pageID)`, documents it as a per-process allow-list, and adds checks to cookie endpoints, resource-load paths, and `CreateSocketChannel`.
- The current WebSocket handler uses that exact helper and returns early for an unowned page ID.
- The current WebTransport handler accepts a non-optional `WebPageProxyIdentifier`, does not call the helper, and forwards the identifier into `NetworkTransportSession::create`.
- WebTransport's page ID is subsequently used by the Cocoa server-trust callback, then by `AuthenticationManager`, and finally by the UI process's `NetworkProcessProxy::didReceiveAuthenticationChallenge`. The UI process resolves the ID through `WebProcessProxy::webPage(pageID)`, whose implementation is a lookup in the global page map. A foreign but valid page ID therefore appears to route the challenge directly to that other page's navigation client; no sender-process ownership check appears in this path.

This is materially stronger than merely observing that two handlers differ: WebKit's own security commit explicitly identifies cross-page impersonation by a compromised WebContent process as the reason for the allow-list, and adds the guard to the neighboring WebSocket path while leaving the WebTransport path unguarded in the current source.

**Important scope/impact limits:** the demonstrated source path is for a Cocoa WebTransport server-trust challenge. It does not yet prove a user-visible spoofed prompt, credential disclosure, account takeover, or a path from ordinary web content without renderer compromise. The initial challenge constructed in the WebTransport callback is specifically a server-trust challenge. Treat the likely consequence as cross-page authentication-challenge routing / UI confusion until a controlled native test proves more.

Relevant public source history:
- Allow-list rationale and implementation: https://github.com/WebKit/WebKit/commit/6ed0b1c35498b3782df524e693e313b611e20f99
- Original WebTransport server-trust challenge support: https://github.com/WebKit/WebKit/commit/8d75fca6f83fdd0cabec51b6140edb0ecf6d0a37
- Current WebKit handler: https://github.com/WebKit/WebKit/blob/main/Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.cpp
- Current Cocoa challenge path: https://github.com/WebKit/WebKit/blob/main/Source/WebKit/NetworkProcess/webtransport/cocoa/NetworkTransportSessionCocoa.mm
- Current UI-process challenge routing: https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/Network/NetworkProcessProxy.cpp

The source regression test was tightened so it requires the allow-list check to occur **before** `NetworkTransportSession::create`, rather than merely appearing somewhere in the handler. This remains a static guard; it has not been run against a local WebKit checkout.

## Broader page-ID handler sweep

A source sweep of `NetworkConnectionToWebProcess.cpp` identified 31 handler signatures containing a page identifier or page-ID-like parameter. This was a triage sweep, not 31 confirmed vulnerabilities.

- WebSocket `createSocketChannel` and several load/cookie paths call the process-scoped allow-list.
- WebTransport `initializeWebTransportSession` does not, and its page ID reaches the server-trust challenge routing chain described above.
- Other unguarded page-ID handlers (for example image decoding, storage-access, worker-context, page lifecycle, and preconnect paths) have different downstream uses and/or other checks. They are not being promoted as findings without separate impact analysis.
- The old `requestStorageAccessUnderOpener` path is deliberately not being revived as a new lead; it has prior history and requires its own validation.

This keeps the current candidate narrowly scoped to the strongest demonstrated path instead of treating every missing allow-list call as a bug.

## GitHub CI result (hosted macOS)

The repository's existing `WebTransport and permission IPC source audit` workflow completed on a hosted macOS 15 runner for commit `115b1b32acb3c95475fcf24dad8a47068ff652f3`.

- Run: https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/50580351557
- Result: **success**
- Source-audit tests: 8 + 7 + 13 = **28 passing checks, 0 failures**
- The new seventh test in `webtransport-network-boundary-audit.test.js` checks the full source chain from Cocoa's server-trust callback, through `AuthenticationManager`, into UI-process page lookup and the target page's navigation client.
- The existing test also confirms that WebTransport lacks the process-scoped page-ID guard while WebSocket has it.

This is reproducible CI evidence that the audited source has the described dataflow and missing check. The workflow fetches source and runs Node assertions; it does not compile WebKit, forge the IPC at runtime, start the local HTTP/3 server, or observe an actual challenge landing on a foreign WKWebView.

## Why runtime testing needs a macOS WebKit build

The inspected handshake implementation uses Apple's Network.framework WebTransport APIs in `NetworkTransportSessionCocoa.mm`. A browser-level test using stock Playwright WebKit cannot forge this private WebContent-to-NetworkProcess IPC argument. A proper end-to-end test needs:
- a WebKit build with the Cocoa WebTransport backend enabled;
- a controlled local HTTPS/HTTP3 WebTransport endpoint with a request logger and a test certificate configuration;
- a test-only IPC sender or TestWebKitAPI hook able to invoke the NetworkProcess handler with deliberately mismatched `ClientOrigin` and page ID values;
- instrumentation to record IPC validation, session creation, CONNECT headers, and authentication-challenge routing.

The user's available Windows machine cannot run the Cocoa Network.framework path. The GitHub source-level test can check code structure, but cannot establish runtime behavior. A macOS runner with a built WebKit tree is required.

## Controlled test matrix for a macOS harness

Use only synthetic local test origins (e.g. `site-a.test` and `site-b.test`) routed to a local test server. Do not send forged headers to real third-party services.

| Case | Sender process authority | IPC values | Required observation |
|---|---|---|---|
| Positive control | site-a.test | top=site-a.test, client=site-a.test, pageID=own page | Handshake may proceed; server records Origin site-a.test; TLS challenge goes to own page |
| Client-origin mismatch | site-a.test only | top=site-a.test, client=site-b.test | Receiver rejects before session creation; no server handshake |
| Top-origin mismatch | site-a.test only | top=site-b.test, client=site-a.test | Receiver rejects unless site-b.test is in the sender's allowed first-party set |
| Foreign page ID | site-a.test only | valid origins for site-a.test, pageID belongs to site-b.test | Receiver rejects; no server-trust prompt is routed to site-b page |
| Unknown page ID plus forged top origin | site-a.test only | top=site-b.test, client=site-a.test, unknown pageID | Receiver rejects; no fallback prompt is routed to a visible site-b page |
| Legitimate allowed cross-site context | sender legitimately authorized for both relevant sites | top=site-b.test, client=site-a.test, own pageID | Must not be falsely rejected; verify expected process/site-isolation policy |
| Opaque origin | sender's legitimate opaque context | opaque top/client as produced by WebCore | Must follow WebKit's intended opaque-origin policy; never infer from a string-only mock |

Record for every case:
- sender process identifier and its registered/hosted domains;
- top and client origins and page ID in the IPC payload;
- validation outcome and IPC connection disposition;
- whether NetworkTransportSession was created;
- whether the local server received a CONNECT request and its exact Origin header;
- whether server-trust/authentication callbacks were associated with the correct page.

## GitHub Actions coverage

A workflow was added at `.github/workflows/webtransport-source-guard.yml` on branch `audit/webtransport-origin-ipc-guard`. It targets a hosted `macos-14` runner, sparsely checks out the two relevant WebKit source files, and runs the existing Node source-level tests. It does not build WebKit or exercise Cocoa/Network.framework. The workflow is enabled, but no run was visible for the API-created commit at the time this report was updated; therefore there is no CI pass/fail result to claim yet. A manual run or a subsequent user-originated push may be needed to trigger it.

## Existing repository test

`tests/webtransport-origin-ipc-guard.test.js` is a **source-level regression guard**, not the native behavior test. It expects future fixes to validate the IPC ClientOrigin and authorize pageID. It has not been executed against a local WebKit checkout in this session.

Run from PowerShell after obtaining a WebKit checkout:

```powershell
$env:WEBKIT_SOURCE_DIR = "C:\\path\\to\\WebKit"
npm test
```

## Novelty / prior-art correction

The exact `NeedsReview` network-process origin audit map is already publicly documented in WebKit Weekly's November 2026 analysis. That article explicitly says the refactor was intended to make no behavior change, that validation procedures such as `ProcessHostsDomain` were added but not yet wired in, and that the markers identify trust-boundary review targets. Therefore the ClientOrigin observation is **not a novel discovery by itself**. A distinct, reproducible impact could still be reportable, but it must be demonstrated and screened against WebKit Bugzilla, commits, advisories, and private/embargoed reports before submission.

A public cross-browser WebTransport Origin-forgery issue is also a technical analogue, which further weakens any claim that the general bug class is new.

## Next source-audit checks

1. Re-check the exact current `main` handler before any report to see whether follow-up commits have wired in validation.
2. Verify whether `pageID` is authorized by any invariant outside the handler; the source path inspected so far shows no such check before its use in authentication-challenge routing.
3. Review other NetworkProcess `NeedsReview` ClientOrigin handlers, prioritizing ones that affect cross-origin storage, cache, service workers, or credentials. Do not reuse this WebTransport lead as if it were a new independent finding.


## Additional challenge-routing boundary tests (2026-12-19)

The source audit was expanded with four additional assertions in `tests/webtransport-network-boundary-audit.test.js`:

1. **Missing page ID fallback:** verifies the challenge router checks whether `topOrigin` exists before invoking the origin-based fallback; absent origin rejects the challenge rather than selecting an arbitrary page.
2. **Fallback scope:** verifies candidate pages are filtered by the same `PAL::SessionID` and the page's current URL-derived `SecurityOriginData`, and that the chooser only considers main-frame pages while preferring visible/focused views.
3. **Allow-list semantics:** verifies `NetworkProcess::allowsWebPageProxyIdentifier` checks the identifier set belonging to the sending process. It also records that null IDs are intentionally accepted by the generic helper, while WebTransport's message carries a mandatory, non-optional page ID.
4. **Direct lookup versus fallback:** verifies a page ID that resolves in the global page map takes the direct dispatch path before the origin fallback. The lookup helper itself does not consult a sender-process identity.

These checks sharpen the threat model: the strongest concern is a **valid foreign page ID** resolving directly to another page, not the unknown-ID fallback. The fallback is materially constrained by same-session and exact current-origin matching, so it should not be described as an arbitrary cross-page routing primitive.

The changes were committed as `df414d014a8bcb9ae01edad77679af48d64cf9a9`. GitHub Actions run 25 was created for that commit and was **queued** at the time of this report update:
https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/50581395626

No pass/fail result is claimed for these four new assertions until that run completes. As before, even a successful run will be source-audit evidence only, not native WebKit runtime reproduction.


### CI outcome for the four routing tests

The hosted macOS 15 source-audit run for commit `df414d014a8bcb9ae01edad77679af48d64cf9a9` completed successfully:
https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/50581395626

- The expanded WebTransport boundary file reported **11 passed, 0 failed** (up from 7 assertions).
- The other workflow test files reported 8 and 13 passing checks, respectively.
- Total: **32 passed, 0 failed** across the three test commands. (The earlier run had 28.)
- This confirms the source assertions matched the fetched WebKit main source at that run's checkout. It does not prove runtime exploitability.

Two more feasibility checks were then added in commit `ca5dc396acc24704c7ee2fc4da168860f987dc53`:
- CoreIPC's generic Networking message wrapper can serialize a message's declared arguments and send async replies; the helper explicitly registers `WebPageProxyIdentifier` as an object identifier.
- The serialized `ClientOrigin` struct declares non-null validators for both top and client origins.

Those two newest checks have **not yet been observed in a completed CI run**. The workflow path filter was broadened to trigger on any change under `tests/**` in commit `f9c2524eeb257e0bedeac8d9ed10364ad80ba3f4`; no run for that commit was visible at the time of this note.


### Follow-up CI for CoreIPC feasibility checks

The next hosted macOS 15 run also completed successfully:
https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/50581456960

It checked out commit `f9c2524eeb257e0bedeac8d9ed10364ad80ba3f4` and reported:
- `local-network-permission-query-audit.test.js`: 8 passed, 0 failed.
- `webtransport-network-boundary-audit.test.js`: 13 passed, 0 failed.
- `lna-mainframe-classification-audit.test.js`: 13 passed, 0 failed.
- **34 total source assertions passed; 0 failed.**

The two newest checks therefore passed against the fetched WebKit source. The CoreIPC inspection demonstrates a plausible way to invoke a declared Networking IPC message from the existing TestWebKitAPI harness, but we have not yet authored or executed a native test that sends `InitializeWebTransportSession` with a foreign page ID. The result is still source/dataflow evidence, not a runtime exploit reproduction.


## Native regression-test preparation update (2026-12-19)

Added two repository artifacts:

- `tests/webtransport-native-harness-audit.test.js`: five source assertions covering the existing native WebTransport server-trust fixture, the site-isolation/CoreIPC foreign-page-ID fixture, explicit IPC-testing API enablement, the exact WebTransport IPC argument list, and CoreIPC async-reply / page-ID serialization support.
- `tests/native-webtransport-page-id-challenge-routing.md`: the native TestWebKitAPI test plan, expected post-fix behavior matrix, and explicit blockers that must be resolved before writing a runnable native test.

The source-audit workflow now runs the new test file. Hosted macOS run:
https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/50581680619

Result: **39 passed, 0 failed** across four Node test commands (8 + 13 + 5 + 13). The five new native-harness checks all passed.

This is a meaningful test-preparation milestone, but it is not yet the requested end-to-end native regression test. In particular, the generated CoreIPC type metadata for `SecurityOriginData`, `WebTransportSessionIdentifier`, and `WebTransportOptions` must be confirmed in a built TestWebKitAPI runtime before supplying an argument object. A guessed IPC payload could fail serialization locally and would not test the vulnerable receiver. The next implementation step is a diagnostic native test that inspects those generated type descriptions, then the two-process challenge-routing test.

WebKit's official testing guide describes TestWebKitAPI as its API/unit-test suite and `Tools/Scripts/run-api-tests` as its runner; the GitHub workflow in this lab does not invoke that suite or compile WebKit. See https://docs.webkit.org/Build%20%26%20Debug/Tests.html.


### Latest source-audit CI — current WebKit main

Workflow run: https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/50656940926

The hosted macOS 15 runner cloned the current WebKit `main` source files selected by the workflow and completed successfully. The exact outcomes were:

- Local Network Access permission-query source suite: **8 passed, 0 failed**.
- WebTransport/network-boundary source suite: **14 passed, 0 failed**.
- WebTransport native-harness and IPC-schema feasibility suite: **9 passed, 0 failed**.
- WebTransport desired-behavior guard against unpatched source: **1 passed, 1 expected failure**. The expected failure is `WebTransport IPC authorizes pageID before creating a session`; the passing assertion confirms the CONNECT Origin source path.
- Local Network Access mainframe-classification suite: **13 passed, 0 failed**.

That is **44 passing static source assertions**, plus one expected-red page-ID guard. The workflow is green because its baseline step requires the missing authorization assertion to fail on current upstream source. This is a reproducible source audit, not native WebKit runtime evidence.

The serializer feasibility checks and the additional TLS-verifier assertion now confirm from upstream source that:

- `WebTransportOptions` has a defined serialized field list and defaults (`allowPooling=false`, `requireUnreliable=false`, empty certificate hashes/protocols, default congestion control).
- `ClientOrigin` contains two `SecurityOriginData` values, and the generated serialization schema requires both origins to be non-null.
- `WebTransportSessionIdentifier` is an `AtomicObjectIdentifier` with a `uint64_t` serializer.
- CoreIPC supports `IPC::Untrusted` unwrapping, `Variant` selection, optional values, vectors, key-value pairs, and structured argument serialization.

These details narrow the native test's serialization problem, but they do not prove that a complete `InitializeWebTransportSession` payload has been accepted by a running WebKit process. The precise `SecurityOriginData` variant payload and enum metadata still need to be observed in the built TestWebKitAPI runtime. A non-sending metadata probe is available at [webtransport-coreipc-typeinfo-probe.js](../tests/webtransport-coreipc-typeinfo-probe.js); it has not been run inside native WebKit.

### Native test status

The native test plan combines the existing `WebTransportServer` server-trust fixture with the existing site-isolation/CoreIPC forged-page-ID fixture, and the Cocoa TLS verifier source check confirms that the IPC page ID is captured through to challenge handling without another allow-list check. In the regular server-trust branch, use empty `serverCertificateHashes`; WebKit's existing `WebTransport, ClientBidirectional` test already demonstrates that a plain `new WebTransport(url)` reaches a server-trust navigation-delegate challenge against the local server fixture.

No native TestWebKitAPI test has been added to upstream WebKit or executed in CI. The current GitHub workflow does not compile WebKit, send `InitializeWebTransportSession` at runtime, start an HTTP/3 endpoint, or observe which WKWebView delegate receives a challenge.

### Impact and novelty limits

The prerequisite remains a compromised WebContent process or equivalent ability to send forged IPC. Ordinary website JavaScript has not been shown to obtain or submit arbitrary page IDs. The potential impact is cross-page routing/UI confusion involving a WebTransport server-trust challenge. There is no evidence of account takeover, credential theft, client-certificate disclosure, or remote code execution.

The general page-ID impersonation class is already public and WebKit has added allow-list checks to several endpoints. The specific WebTransport initializer omission is a candidate for upstream review, but novelty cannot be guaranteed without checking non-public Bugzilla/Radar records.
