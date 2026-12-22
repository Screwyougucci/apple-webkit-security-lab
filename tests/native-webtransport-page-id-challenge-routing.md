# Native WebTransport page-ID challenge-routing regression test

## Current WebKit main IPC signature

The live GitHub WebKit main declaration currently has six arguments, in order:

1. WebTransportSessionIdentifier identifier
2. URL url
3. WebTransportOptions options
4. Vector<KeyValuePair<String, String>> additionalHeaders
5. WebPageProxyIdentifier pageID
6. IPC::Untrusted<ClientOrigin> clientOrigin

The receiver extracts ClientOrigin using unsafeExtractWithoutValidation(IPC::UnvalidatedReason::NeedsReview), checks URL/port/IP policy, duplicate sessions, feature enablement, and additional header validity, then passes pageID to NetworkTransportSession::create. It does not check allowsWebPageProxyIdentifier(m_webProcessIdentifier, pageID) before session creation.

Source files in current upstream main:
- https://github.com/WebKit/WebKit/blob/main/Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.messages.in
- https://github.com/WebKit/WebKit/blob/main/Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.cpp

## Why the test technique is grounded

WebKit already has a native site-isolation test that creates attacker and victim WKWebViews in distinct WebContent processes, obtains the victim's actual _webPageProxyIdentifierForTesting, enables IPCTestingAPIEnabled on the attacker view, and passes the foreign page ID in a forged GetRawCookies IPC. That test demonstrates the native harness can supply an actual foreign page ID to a NetworkProcess IPC. It does not test WebTransport.

The existing WKWebView WebTransport tests also exercise server-trust challenge handling using a local WebTransportServer fixture.

Source files:
- https://github.com/WebKit/WebKit/blob/main/Tools/TestWebKitAPI/Tests/WebKit/WKWebView/SiteIsolationNavigation.mm
- https://github.com/WebKit/WebKit/blob/main/Tools/TestWebKitAPI/Tests/WebKit/WKWebView/WebTransport.mm

## Proposed native experiment

Use local test origins and a local HTTP/3 WebTransport endpoint only.

1. Start the existing WebTransportServer fixture with its test certificate. Leave serverCertificateHashes empty so the normal NSURLAuthenticationMethodServerTrust challenge path is used.
2. Create victim and attacker WKWebViews in a shared website-data-store session but in separate WebContent processes and distinct test origins.
3. Confirm the process identifiers differ. Capture the victim and attacker WebPageProxy identifiers using the test-only WKWebView accessor.
4. Enable IPCTestingAPIEnabled only on the attacker view and load the existing CoreIPC testing helper.
5. Send InitializeWebTransportSession from the attacker process using its own page ID as a positive control. Supply valid URL, WebTransportOptions, additionalHeaders, and ClientOrigin values.
6. Repeat using the victim's valid page ID. Observe the WebTransport CONNECT request, whether NetworkTransportSession is created, and which WKWebView navigation delegate receives the server-trust challenge.
7. Run against a vulnerable-baseline build and a candidate receiver-side fix.

## Required observations

| Case | Required observation |
|---|---|
| Attacker uses own page ID | Positive control: session starts and only attacker page receives its challenge |
| Attacker uses victim's valid page ID | Does session creation occur? Does the server receive CONNECT? Does victim delegate receive a challenge initiated by attacker IPC? |
| Attacker uses unknown page ID | Record rejection/drop/fallback independently; do not infer it from the valid foreign ID case |
| Victim starts normal WebTransport | Positive control: victim receives its own challenge |

Do not inject invalid ClientOrigin values in this experiment. The source currently extracts the IPC::Untrusted<ClientOrigin> with NeedsReview; that separate review concern should not be conflated with page-ID routing, and a malformed origin may fail before the page-ID behavior is reached.

## Remaining implementation blocker

The existing CoreIPC helper supports async message sends and WebPageProxyIdentifier serialization, and the test harness already uses this to send forged IPC. However, the exact generated JavaScript typeInfo shapes for WebTransportSessionIdentifier, WebTransportOptions, Vector<KeyValuePair<String, String>>, and the nested Untrusted<ClientOrigin> have not been verified in a built TestWebKitAPI runtime. Do not guess the serialized payload: an error before the IPC reaches the NetworkProcess is not a negative exploit result.

The GitHub Actions workflow currently performs Node source assertions only. It has not built WebKit, run Tools/Scripts/run-api-tests, invoked InitializeWebTransportSession in a native process, or run a local HTTP/3 server.

## Expected fix and impact limits

The NetworkProcess should reject a pageID that is not in the allow-list for the sending WebContent process before NetworkTransportSession::create, following the nonfatal drop style used by the existing WebSocket CreateSocketChannel guard.

The prerequisite is a compromised WebContent process or equivalent IPC-sending capability. Ordinary website JavaScript has not been shown to access arbitrary page IDs. The potential impact is cross-page routing or UI confusion involving a WebTransport server-trust challenge. No account takeover, credential theft, client-certificate disclosure, or remote code execution has been demonstrated.
## Serializer evidence and a safe preflight probe

The source definitions now narrow the IPC argument construction:

- `WebTransportSessionIdentifier` is an `AtomicObjectIdentifier`; WebKit's `WTFArgumentCoders.serialization.in` exposes its 64-bit `toUInt64()` representation.
- `WebTransportOptions` serializes `allowPooling`, `requireUnreliable`, `serverCertificateHashes`, `congestionControl`, the two optional stream-count fields, `protocols`, and optional `datagramsReadableType`. The C++ defaults are `false`, `false`, empty hashes, `Default`, and empty protocols. `headersInit` is marked `[NotSerialized]`.
- `ClientOrigin` has `topOrigin` and `clientOrigin`, each a `SecurityOriginData` with a non-null validator. `SecurityOriginData` is a variant between a normal tuple (`protocol`, `host`, optional `port`) and a process-qualified opaque-origin identifier.
- CoreIPC's serializer explicitly supports variants selected by `variantType`/`variantIndex`, optionals represented by `{}` or `{ optionalValue: value }`, vectors as arrays, `KeyValuePair` as either `[key, value]` or `{ key, value }`, and `IPC::Untrusted` by serializing its inner type.

Before sending the IPC, load `tests/webtransport-coreipc-typeinfo-probe.js` after WebKit's `coreipc.js` in the attacker WKWebView. It returns the generated message argument names, `typeInfo` for the options/origin structs, enum values, and object-identifier registrations. This is intentionally read-only; it does not send a message.

Then perform a serializer-only preflight using the live `CoreIPC.messageByName` definition and `ArgumentSerializer.serializeArguments(definition.arguments, args)`. Do not send the message unless the preflight succeeds and the inspected metadata matches the current six-argument declaration. For ordinary tuple origins, the schema-derived candidate shape is `SecurityOriginData.data = Variant<SecurityOriginData::Tuple, ...>` where the tuple contains `protocol`, `host`, and an absent optional `port`; validate exact property names and enum numeric values against the runtime probe rather than hardcoding unobserved metadata.

The intended WebTransport call is `CoreIPC.Networking.NetworkConnectionToWebProcess.InitializeWebTransportSession(0, args, resolve)`. Use a non-colliding 64-bit session identifier, a URL serialized in the same `stringCopy` form used by the existing CoreIPC site-isolation test, `additionalHeaders: []`, `serverCertificateHashes: []`, and the victim page's real ID. Keep `ClientOrigin` consistent with the attacker's actual page origin. The own-page-ID case remains the positive control.

Repository probe: [webtransport-coreipc-typeinfo-probe.js](webtransport-coreipc-typeinfo-probe.js).

## Additional downstream source check

The current Cocoa `createParameters` path captures `pageID` in its TLS configuration closure. The inner verifier closure captures the same page ID and calls `didReceiveServerTrustChallenge` after only checking that the originating `NetworkConnectionToWebProcess` is still alive. The closure does not call `allowsWebPageProxyIdentifier`. This confirms there is no second page-ownership guard between the session initializer and the WebTransport server-trust callback. A dedicated source assertion for this is included in `webtransport-network-boundary-audit.test.js`.
## Concrete TestWebKitAPI patch

A native test patch has been added at [webkit-webtransport-page-id-native-test.patch](../patches/webkit-webtransport-page-id-native-test.patch). It inserts `WebTransport.ForeignPageProxyIdentifierCannotRouteServerTrustChallenge` into `Tools/TestWebKitAPI/Tests/WebKit/WKWebView/WebTransport.mm`.

The test topology deliberately avoids `HTTPServer::httpsProxyConfiguration()`. That fixture installs a TCP-only HTTPS proxy, and current WebKit's Cocoa WebTransport creation path rejects sessions when the configured proxy set is TCP-only. Instead, the page host uses a direct `HTTPServer::Protocol::Https` listener and a nonpersistent website data store. Victim and attacker pages load from `https://127.0.0.1:<page-server-port>` and `https://localhost:<page-server-port>`, respectively; the test asserts that site isolation places them in different WebContent processes.

The forged IPC's `ClientOrigin` is set to the attacker's actual `https://localhost:<page-server-port>` origin, including the explicit port. The WebTransport destinations use local `WebTransportServer` listeners. The script runs `ArgumentSerializer.serializeArguments` before sending the six-field IPC, so a serializer-shape error is distinguished from a NetworkProcess rejection.

The positive control first sends a session using the attacker's own page ID and expects the attacker's server-trust delegate to run. The foreign-ID case then sends the victim's real page ID and expects neither delegate nor the local server to observe a session. Against unpatched WebKit, the test is designed to fail if the victim challenge is routed cross-page.

## Reproduction runner and current CI status

A one-command native runner is available at [run-webtransport-native-repro.sh](run-webtransport-native-repro.sh). It requires macOS with Xcode 27 or later and a clean WebKit checkout matching the patch base.

Run the unpatched baseline:

```sh
bash tests/run-webtransport-native-repro.sh --baseline --webkit-dir ../WebKit
```

Run the proposed authorization fix:

```sh
bash tests/run-webtransport-native-repro.sh --fixed --webkit-dir ../WebKit
```

Run both sequentially in one WebKit checkout (the GitHub Actions workflow uses this mode to avoid requesting two macOS runners):

```sh
bash tests/run-webtransport-native-repro.sh --both --webkit-dir ../WebKit
```

The baseline mode only counts as a reproduction when the native test fails at the expected `victimReceivedChallenge` assertion. A build failure, serializer failure, timeout, or unrelated assertion is reported as inconclusive. The fixed mode passes only when the complete native test passes, including its own-page positive control.

The runner applies the native test patch itself. In fixed mode it also applies `patches/webkit-webtransport-page-id-authorization-fix.patch`. Use a fresh WebKit checkout for each mode; do not run both modes on the same already-patched checkout.

### Latest hosted CI result (2026-12-22)

The Xcode 27 fixed run #22 and unpatched baseline run #5 were both marked cancelled before a runner was assigned. Their job records show `runner_id: 0`, empty runner names, and no test steps. No native build or reproduction test ran:

- Fixed run: https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/51136930890
- Unpatched baseline: https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/51136941933

The fixed job was subsequently queued for retry. Its retry must be checked separately; do not treat the original cancelled attempt as evidence.

The source-level guard remains separate evidence: it verifies the missing authorization check in upstream source and verifies that the proposed patch adds the check before session creation. It does not prove runtime exploitability. Current conclusion remains **source-confirmed candidate; native reproduction pending**. The only hypothesized impact in this test is cross-page server-trust challenge routing after a compromised WebContent process can send forged IPC. No broader impact has been demonstrated.


## Impact boundary assessment (2026-12-22)

### Source-confirmed routing chain

1. `NetworkConnectionToWebProcess::initializeWebTransportSession` accepts the WebContent-supplied `pageID` and passes it into `NetworkTransportSession::create`. The current handler does not call `allowsWebPageProxyIdentifier(m_webProcessIdentifier, pageID)`.
2. On Cocoa, the WebTransport TLS verifier carries that same `pageID` into `AuthenticationManager::didReceiveAuthenticationChallenge` for the server-trust challenge.
3. `AuthenticationManager` forwards the page ID to the UI process in `NetworkProcessProxy::DidReceiveAuthenticationChallenge`.
4. `NetworkProcessProxy::didReceiveAuthenticationChallenge` resolves it with `WebProcessProxy::webPage(pageID)`. That overload returns `globalPageMap().get(pageID)`; it does not take or verify the originating WebContent process.
5. If the ID resolves, `WebPageProxy::didReceiveAuthenticationChallengeProxy` invokes that page's navigation client. On Cocoa this can reach that WKWebView's navigation delegate.

The WebSocket IPC receiver has a process-ownership allow-list check for its page ID. The WebTransport initializer currently lacks the analogous check. The proposed fix adds it before session construction and rejects the request with an empty optional result.

### What a successful native reproduction would establish

The test is designed to establish all of the following, not just a source-text pattern:

- An attacker WebContent process can send the real WebTransport initializer IPC with its own page ID and successfully reach its own TLS challenge delegate (positive control).
- The same sender can supply a different, live victim page ID.
- On an unpatched build, the victim WKWebView's authentication-challenge delegate is called for that attacker-created connection; the controlled test delegate accepts the test certificate, allowing the handshake/server session to complete.
- On the fixed build, the foreign page ID is rejected before a NetworkTransportSession is created, while the own-page positive control still succeeds.

Only the final two bullets together demonstrate the tested cross-page runtime behavior and that the proposed guard prevents it. Source audits and successful patch application are not native reproduction.

### Impact limits and preconditions

- **Precondition:** the sender must already be able to send forged WebKit IPC as a WebContent process, such as after a separate renderer compromise or equivalent IPC-test capability. Ordinary page JavaScript has not been shown to forge this IPC or choose arbitrary page IDs.
- **Demonstrated candidate impact:** wrong-page delivery of a WebTransport server-trust challenge into another live WKWebView's navigation delegate. If that app delegate grants the trust challenge, its decision can allow the attacker's WebTransport TLS handshake to proceed.
- **Conditional risk:** application-specific TLS trust-policy confusion or bypass where the victim WKWebView's delegate is more permissive than the attacker's intended page context. Default certificate validation should still reject an invalid certificate when the delegate performs default handling; the routing bug alone is not proof that invalid certificates are universally accepted.
- **Not demonstrated:** victim DOM or storage reads, cookie/password theft, client-certificate/private-key disclosure, arbitrary native code execution, renderer-to-renderer messaging, sandbox escape, or OS compromise. The inspected WebTransport Cocoa callback in this path constructs a server-trust challenge; no client-certificate disclosure is established by this test.

Do not assign a severity score or call this a confirmed exploitable WebKit vulnerability until the current native baseline and fixed runs complete and their logs show the expected assertions. Even if the baseline reproduces, describe the result narrowly as a compromised-WebContent-to-cross-page server-trust-delegate routing issue unless further independent evidence establishes more.

### Current validation status

- Source audit #88: passed, including patch-application and native harness source checks: https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/51143252532
- Earlier native baseline #7: failed before build/test because the shell tried to execute a non-executable runner script directly. It is not a reproduction result: https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/51141704708
- Older fixed build #22: still building WebKit with the earlier test-patch revision; it is not the current combined baseline/fixed test: https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/51136930890
- Current combined native run #32: queued; it invokes the runner through `bash` and is the run to use for baseline-versus-fixed runtime evidence: https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/51142913820
