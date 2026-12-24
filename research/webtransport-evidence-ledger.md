# WebTransport page-ID evidence ledger

Updated: 2026-12-24 (UTC)

## Executive assessment

**Classification: source-confirmed security hypothesis; native impact not yet demonstrated.**

The current WebKit source path contains a page identifier supplied to `InitializeWebTransportSession`, passes it into WebTransport session creation, and later uses it when routing a server-trust challenge. The receiver does not currently apply the process-scoped page-ID allow-list check before creating the session. This is a concrete authorization-boundary gap worth testing.

This is not yet proof that an attacker can cause a victim WKWebView to receive a challenge. The required native baseline/fixed comparison has not completed successfully. Ordinary website JavaScript access to arbitrary page identifiers has not been demonstrated; the hypothesized starting point is a compromised WebContent process or equivalent ability to send forged IPC.

## Evidence ladder

| Level | Evidence | Current status | What it establishes |
|---|---|---|---|
| E1 — source structure | Current upstream IPC declaration and receiver implementation | Source audits pass | The message carries `pageID`; receiver path lacks the process-scoped authorization guard before session creation. |
| E2 — downstream data flow | Cocoa WebTransport TLS path and UI-process challenge routing | Source-reviewed | The supplied page ID reaches a page lookup and challenge delivery path. This is a data-flow argument, not observed runtime behavior. |
| E3 — harness capability | Existing site-isolation spoofed-page-ID TestWebKitAPI pattern and WebTransport fixture | Source-reviewed; native harness not yet validated | WebKit has a native test pattern for submitting a real foreign page ID, and a WebTransport server-trust fixture. The combination still needs runtime execution. |
| E4 — vulnerable native behavior | Unpatched native TestWebKitAPI run | **Not yet established** | Must show the own-page positive control succeeds and the foreign-page case reaches the victim delegate. |
| E5 — fix effectiveness | Patched native TestWebKitAPI run | **Not yet established** | Must show foreign page ID is rejected before session creation while the own-page positive control still succeeds. |

## Source-level evidence

1. `NetworkConnectionToWebProcess.messages.in` declares `InitializeWebTransportSession` with a caller-supplied `WebPageProxyIdentifier`.
2. `NetworkConnectionToWebProcess::initializeWebTransportSession` performs other input and feature checks, then passes the supplied page ID to `NetworkTransportSession::create`; it does not first call `allowsWebPageProxyIdentifier(m_webProcessIdentifier, pageID)`.
3. The WebSocket channel creation path uses that same process-scoped allow-list helper before creating a channel. This provides a nearby implementation precedent for the proposed WebTransport guard.
4. The Cocoa WebTransport server-trust path carries the page ID into the authentication manager and UI-process challenge routing. The page lookup is global; source review did not find a sender-process ownership check in that downstream path.

### Additional authorization-helper verification

A follow-up read of WebKit `main` at commit `20addb72e9b62e6a09c07a62d9f338f9efd95d50` confirmed the helper semantics and lifecycle:

- `NetworkProcess::allowsWebPageProxyIdentifier(processIdentifier, pageID)` first finds the allow-list keyed by the sending process identifier, then requires that the set contains the supplied page ID. A missing process entry or foreign page ID returns false.
- The helper returns true for an empty optional page ID, but `InitializeWebTransportSession` declares `WebPageProxyIdentifier pageID` as a non-optional IPC argument and the receiver accepts `WebPageProxyIdentifier&& pageID`. The empty-optional exception therefore does not apply to this endpoint.
- The UI process populates the NetworkProcess allow-list when it associates a page with a WebContent process. The allow-list is cleared when that NetworkProcess connection is removed.
- The WebTransport Cocoa TLS verifier passes the same page ID to `AuthenticationManager`; the manager sends it to `NetworkProcessProxy::didReceiveAuthenticationChallenge`; the UI process resolves it through `WebProcessProxy::webPage(pageID)` and dispatches the challenge to that page's navigation client.

This validates that the proposed guard uses an existing process-ownership boundary, rather than an invented policy. This source snapshot is a follow-up source review and is not asserted to be the exact WebKit revision used by the still-running native jobs; those jobs must preserve their own checkout SHA in their result artifacts.

Relevant upstream source:
- [NetworkConnectionToWebProcess IPC declaration](https://github.com/WebKit/WebKit/blob/main/Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.messages.in)
- [NetworkConnectionToWebProcess implementation](https://github.com/WebKit/WebKit/blob/main/Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.cpp)
- [Cocoa WebTransport session](https://github.com/WebKit/WebKit/blob/main/Source/WebKit/NetworkProcess/webtransport/cocoa/NetworkTransportSessionCocoa.mm)
- [Authentication manager](https://github.com/WebKit/WebKit/blob/main/Source/WebKit/NetworkProcess/Authentication/AuthenticationManager.cpp)
- [UI-process network challenge routing](https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/Network/NetworkProcessProxy.cpp)
- [Existing site-isolation spoofed page-ID test](https://github.com/WebKit/WebKit/blob/main/Tools/TestWebKitAPI/Tests/WebKit/WKWebView/SiteIsolationNavigation.mm)

## Native experiment and pass criteria

The native regression test is `WebTransport.ForeignPageProxyIdentifierCannotRouteServerTrustChallenge` in `patches/webkit-webtransport-page-id-native-test.patch`.

The experiment uses two site-isolated WKWebViews in distinct WebContent processes and their real page-proxy identifiers. It uses valid local origins and a local WebTransport server-trust challenge. The test first sends an own-page-ID request as a positive control, then sends a foreign valid page ID.

A baseline run counts as **reproduced** only if:
- the own-page positive control receives its expected server-trust challenge; and
- the foreign-page case causes `victimReceivedChallenge` to become true, causing the expected negative assertion to fail.

A baseline build failure, IPC serialization error, server startup failure, timeout, unrelated assertion, or missing expected assertion is **inconclusive**, never a reproduction.

A fixed run counts as **passed** only if the full native test passes, including the own-page positive control and rejection of the foreign page ID before a foreign session is created.

Unknown/stale page-ID behavior is not substituted for the valid foreign-page-ID test. ClientOrigin validation is a separate issue and must not be used as evidence for this finding.

## CI evidence snapshot

The following status snapshot was checked on 2026-12-24 at approximately 00:50 UTC. Workflow statuses can change after this timestamp.

| Run | Workflow | Status at snapshot | Interpretation |
|---|---|---|---|
| [#51476717549](https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/51476717549) | Source audit | **Passed** on research-lab commit `fa22806723ae455fc3c49f18c707150e85d9b0d9` | Patch applicability, runner syntax, all source-boundary tests, expected unpatched source sentinel, and patched-source guard test passed. |
| [#51474874594](https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/51474874594) | Source audit | Failed | One new ledger assertion used lowercase `not a test result`, while the ledger uses `Not a test result.`. This was a case-sensitive test-fixture mismatch, not a WebKit source or native regression result. Corrected in commit `fa22806723ae455fc3c49f18c707150e85d9b0d9`; the subsequent source audit passed. |
| [#51469433458](https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/51469433458) | Combined native baseline then fix | In progress | WebKit checkout and simulator cleanup completed. The native build/test step remains active; no job logs or result artifacts were available at snapshot. |
| [#51468813182](https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/51468813182) | Standalone baseline | In progress | Native runner step remains active; no result artifacts available. This is an older duplicate baseline run. |
| [#51468664193](https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/51468664193) | Standalone baseline | In progress | Native runner step remains active; no result artifacts available. This is an older duplicate baseline run. |
| [#51469429560](https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/51469429560) | Source audit | Passed | Earlier source assertions and patch-shape checks only; no native behavior proof. |
| [#51469429141](https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/51469429141) | Standalone baseline | Run failed; job was cancelled | The only job concluded `cancelled`; this is not a native test failure or test result. |

The latest source audit is green, including the ledger test that initially failed due to capitalization. The combined native run and two older baseline jobs have not returned native test output or artifacts. None can yet be counted as E4 or E5 evidence.
 
## Proposed fix

Before `NetworkTransportSession::create`, reject the request unless:

```cpp
NetworkProcess::singleton().allowsWebPageProxyIdentifier(m_webProcessIdentifier, pageID)
```

The proposed patch logs and completes the initializer with `std::nullopt`, matching the nonfatal drop behavior used by the adjacent WebSocket path. This is the candidate fix under test, not yet a verified upstream correction.

## Impact and disclosure limits

Potential impact, if the native test confirms the route, is cross-page routing of a WebTransport server-trust challenge to a different WKWebView's navigation delegate. This could create a security/UI-confusion boundary violation. Do not describe this as credential theft, account takeover, client-certificate disclosure, remote code execution, or a normal-web-page exploit: none of those impacts has been demonstrated.

The general class of page-ID spoofing is not novel; WebKit already protects other IPC endpoints. Any upstream report should focus on this specific WebTransport endpoint omission and should be screened for existing/private reports before making a novelty claim.

## Next evidence actions

1. Retrieve the combined native run's build and test logs after completion.
2. If it fails before the test binary runs, classify it as an infrastructure/build blocker and use the exact error to repair CI.
3. If the baseline reaches the test, inspect the complete assertion output and verify the own-page positive control before classifying it as reproduced.
4. Inspect the fixed run output and verify both foreign-ID rejection and own-page positive control.
5. Preserve the exact WebKit commit, research-lab commit, Xcode/macOS versions, test patch and fix patch hashes, and raw native logs with the final evidence bundle.
6. Only after E4 and E5 are both met, update the assessment to native-reproduced and fixed-verified.
