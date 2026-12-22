# WebTransport page-ID evidence update — 2026-12-20

## Current assessment

The focused candidate is a missing per-process authorization check for the WebPageProxyIdentifier supplied to WebTransport's InitializeWebTransportSession IPC. The live GitHub WebKit main source is the reference snapshot for this update; older Gitiles pages in earlier notes were behind current main and showed a previous five-argument signature.

Status: source-confirmed missing check, directly connected to a UI-process authentication-challenge routing path, with a reproducible native test design. The WebTransport cross-page routing effect has not yet been reproduced at runtime.

## Current-source evidence

### 1. Live main declaration and receiver

The current message declaration has six arguments: identifier, url, WebTransportOptions, additionalHeaders, pageID, and IPC::Untrusted<ClientOrigin>. The receiver extracts ClientOrigin via unsafeExtractWithoutValidation(IPC::UnvalidatedReason::NeedsReview), applies URL/port/IP/session/feature/header checks, and then creates NetworkTransportSession with the supplied pageID. There is no allowsWebPageProxyIdentifier(m_webProcessIdentifier, pageID) guard before creation.

Current upstream files:
- https://github.com/WebKit/WebKit/blob/main/Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.messages.in
- https://github.com/WebKit/WebKit/blob/main/Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.cpp

### 2. WebSocket uses the exact guard missing from WebTransport

Current NetworkConnectionToWebProcess.cpp's WebSocket createSocketChannel handler calls allowsWebPageProxyIdentifier(m_webProcessIdentifier, webPageProxyID). If the ID is not in the process-specific allow-list, it logs and drops the request before NetworkSocketChannel::create. The same handler does not use MESSAGE_CHECK for this stale/foreign page ID, avoiding renderer termination for normal page teardown races.

The helper NetworkProcess::allowsWebPageProxyIdentifier looks up the allowed page-ID set keyed by the sending ProcessIdentifier and checks membership.

Current upstream files:
- https://github.com/WebKit/WebKit/blob/main/Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.cpp
- https://github.com/WebKit/WebKit/blob/main/Source/WebKit/NetworkProcess/NetworkProcess.cpp

### 3. Existing native spoof test proves the test technique

Current SiteIsolationNavigation.mm contains ThirdPartyCookieBlockingSpoofedWebPageProxyID. It obtains the victim's _webPageProxyIdentifierForTesting value, enables IPCTestingAPIEnabled on the attacker view, confirms the two WKWebViews have different WebContent process IDs, then sends GetRawCookies using the victim page ID. It expects no cookies. This is direct evidence that TestWebKitAPI can inject a valid foreign page ID into a NetworkProcess IPC from another WebContent process.

Important distinction: the existing test exercises GetRawCookies, not WebTransport. It proves the setup technique, not the WebTransport impact.

Current upstream file: https://github.com/WebKit/WebKit/blob/main/Tools/TestWebKitAPI/Tests/WebKit/WKWebView/SiteIsolationNavigation.mm

### 4. WebTransport's pageID is later used for server-trust challenge routing

Current NetworkTransportSessionCocoa.mm's didReceiveServerTrustChallenge skips the ordinary UI challenge route when serverCertificateHashes is non-empty and instead checks the certificate hash. With the hashes empty, it constructs an NSURLAuthenticationMethodServerTrust challenge and forwards pageID plus clientOrigin.topOrigin to AuthenticationManager.

Current AuthenticationManager forwards pageID to NetworkProcessProxy. NetworkProcessProxy first resolves WebProcessProxy::webPage(pageID), which uses globalPageMap().get(pageID), without checking which WebContent process originated the WebTransport IPC. If a page resolves, the challenge is sent to that page's didReceiveAuthenticationChallengeProxy and its navigation client's didReceiveAuthenticationChallenge callback. Only a failed page lookup uses the top-origin/visibility fallback.

Current upstream files:
- https://github.com/WebKit/WebKit/blob/main/Source/WebKit/NetworkProcess/webtransport/cocoa/NetworkTransportSessionCocoa.mm
- https://github.com/WebKit/WebKit/blob/main/Source/WebKit/NetworkProcess/Authentication/AuthenticationManager.cpp
- https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/Network/NetworkProcessProxy.cpp
- https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/WebProcessProxy.cpp
- https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/WebPageProxy.cpp

## ClientOrigin is a separate secondary concern

The live main message wraps ClientOrigin in IPC::Untrusted, and the receiver currently calls unsafeExtractWithoutValidation(NeedsReview). That is a real source observation, but it is separate from the page-ID authorization issue. Do not present it as proof of origin spoofing or as the main impact; previous WebKit-origin review discussions exist, and this experiment should keep origin values valid and controlled.

## Native test plan and remaining blocker

The strongest next experiment combines the existing site-isolation/CoreIPC foreign-page-ID pattern with the existing WKWebView WebTransport server-trust fixture. Use a local HTTP/3 endpoint, a valid foreign page ID, and empty serverCertificateHashes. Test the attacker's own page ID first, then the victim's. Record session creation, CONNECT, and which page's navigation delegate receives the server-trust challenge.

Source-level serializer definitions now narrow the payload requirements: `WebTransportSessionIdentifier` is an `AtomicObjectIdentifier` represented through a 64-bit `toUInt64()` field; `WebTransportOptions` has a defined field list and default values; `ClientOrigin` has two non-null `SecurityOriginData` fields; and `SecurityOriginData` is a variant between a tuple (protocol, host, optional port) and an opaque-origin identifier. The CoreIPC helper shows the accepted general serialization forms for variants, optionals, vectors, key-value pairs, and `IPC::Untrusted`.

A non-sending runtime metadata probe was added at `tests/webtransport-coreipc-typeinfo-probe.js`. Once loaded in a built TestWebKitAPI WKWebView after `coreipc.js`, it reports generated argument definitions, struct typeInfo, enum values, and object-identifier registrations. The native test should first use those generated definitions to run `ArgumentSerializer.serializeArguments` as a serialization-only preflight; only a successful preflight should be followed by the IPC send. Do not count a preflight/serialization failure as receiver-side rejection.

The native test plan includes the intended call shape and constraints. The exact generated `typeInfo`/enum values still need to be observed in a built TestWebKitAPI runtime, and the end-to-end native test has not been run.

Latest GitHub Actions source workflow: https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/50660855365 (hosted macOS 15; 51 source assertions passed across the audit suites, plus one expected-red missing-guard assertion).

The source workflow's passing assertions establish current source structure and reusable test prerequisites only. They do not build WebKit or demonstrate challenge delivery to a foreign WKWebView.

## Impact and novelty limits

The necessary starting condition is a compromised WebContent process or equivalent capability to send forged IPC. Ordinary page JavaScript has not been shown to expose arbitrary page IDs. The potential impact is cross-page delivery of a WebTransport server-trust challenge (UI confusion / wrong navigation-client routing). No account takeover, credential theft, client-certificate disclosure, or RCE has been demonstrated.

The general page-ID impersonation class is already documented and WebKit has guarded multiple IPC endpoints. The WebTransport omission is a specific endpoint gap and may merit upstream review, but novelty cannot be guaranteed without checking private Bugzilla/Radar records and non-public reports.
## Native regression test implementation update

A concrete TestWebKitAPI patch now exists at `patches/webkit-webtransport-page-id-native-test.patch`. It combines WebKit's cross-process page-ID test pattern with the existing local WebTransport server-trust fixture. It uses a direct HTTPS page host with `127.0.0.1` and `localhost` origins rather than the HTTPS proxy fixture, because WebKit's WebTransport Cocoa backend refuses to create sessions when only TCP proxy configurations are present.

The test script performs a CoreIPC serializer preflight, uses the attacker's real `ClientOrigin` including the local page-server port, runs an own-page-ID positive control, then submits the victim's actual page ID. The intended vulnerable-baseline observation is that the victim delegate receives the attacker's server-trust challenge. The patched expected behavior is rejection before session creation.

Static CI for the direct-HTTPS patch passed 51 source assertions, with one expected-red page-ID authorization check: https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/50660855365.

The native workflow initially built only the TestWebKitAPI scheme, which failed in generated-header setup because `generate-platform-args` was absent from the build products. The workflow now builds the normal WebKit framework/developer headers first, then runs `build-api-tests`, then the named API test. The latest bootstrap-corrected run is https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/50661148830; the macOS runner remains in checkout and has not reached patch application, compilation, or test execution. No native compile or runtime reproduction has yet succeeded.

## Receiver-side page-ID guard patch and verification update — 2026-12-21

A minimal fix patch is now available at `patches/webkit-webtransport-page-id-authorization-fix.patch`. It checks:

```cpp
NetworkProcess::singleton().allowsWebPageProxyIdentifier(m_webProcessIdentifier, pageID)
```

before `NetworkTransportSession::create()`. A foreign or stale page identifier is logged and the async initializer completes with `std::nullopt`. This matches the established WebSocket receiver behavior: drop the invalid cross-process reference rather than terminate the WebContent process with a message check.

### Source-level before/after result

GitHub Actions run #74:
https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/50857101798

- Both the native test patch and the authorization patch pass `git apply --check` against the checked-out WebKit main source.
- On unpatched source, the page-ID guard test produces the expected red result: 1 pass, 1 fail, with the missing-authorization assertion.
- After applying the authorization patch, the same test produces 2 passes, 0 failures.
- The surrounding source audits and patch-shape checks pass.

This is source-level verification only. It does not establish that a real WebTransport server-trust challenge reaches a foreign WKWebView at runtime.

### Native build and regression runs

Run #15 exposed an unrelated host compiler failure with Xcode 26.6:
`WKSharingServicePickerDelegate.swift:153` failed to convert Swift `Span<UInt8>` to the C++ `std::span<const unsigned char>` bridge type.

The native workflow now selects Xcode 26.5 on the macOS 26 runner, preserves the complete build log, and extracts compiler errors into the Actions output.

- Run #16 is the unpatched native baseline. It applies the test patch only and is currently building WebKit.
- Run #17 applies both the test patch and the page-ID authorization fix before building and running the same targeted native regression test.

Run #16: https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/50856016438  
Run #17: https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/50857422499

Neither native run has produced a runtime test result as of this update. The vulnerability remains a source-confirmed candidate, not a runtime-proven exploit.

### CI-only build compatibility isolation — 2026-12-21

Native build artifacts identified two unrelated toolchain blockers before TestWebKitAPI compilation:

1. Xcode 26.5 compiles the optional `ENABLE_SERVICE_CONTROLS` source `WKSharingServicePickerDelegate.swift`, which currently fails Swift/C++ `Span<UInt8>` to `std::span<const unsigned char>` conversion.
2. Xcode 26.3 instead fails in third-party ANGLE `SimpleMutex.h`: `std::mutex` is not accepted as an annotated capability by its thread-safety attributes, and the warnings are treated as errors.

The supported solution is to use Xcode 26.5 (which got through ANGLE in prior builds) and pass WebKit's documented development-build option `--no-service-controls` to both `build-webkit` and `build-api-tests`. This excludes only the unrelated optional service-controls code from this test build; no WebKit or ANGLE source is modified, and the WebTransport implementation/test remain enabled.

The paired workflows now use this combination:

- Fixed build: run #21 — https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/50977358077
- Unpatched baseline: run #4 — https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/50977365998

At the time of this update both were queued. Runs #19 and baseline #2, which used Xcode 26.3 with service controls disabled, failed in ANGLE before reaching TestWebKitAPI. Native runtime proof remains outstanding.

