# WebTransport page-ID evidence update — 2026-12-20

## Current assessment

The focused candidate is a missing per-process authorization check for the WebPageProxyIdentifier supplied to InitializeWebTransportSession. The source call chain connects that identifier to Cocoa's server-trust challenge route, which then identifies a UI-process WebPageProxy and invokes that page's navigation client.

Status: source-confirmed missing check plus an actionable native test design. Runtime misrouting has not been reproduced. Do not describe this as confirmed exploitability or as account takeover, credential theft, or RCE.

## Evidence

### 1. WebKit has explicitly addressed this exact page-identity threat model elsewhere

WebKit commit 6ed0b1c35498b3782df524e693e313b611e20f99, dated 2026-09-23, introduces a per-process WebPageProxyIdentifier allow-list. Its rationale states that a malicious WebContent process can impersonate another page by guessing its WebPageProxyIdentifier. The commit adds receiver-side checks to several NetworkProcess IPC handlers, including the WebSocket CreateSocketChannel path.

Source: https://github.com/WebKit/WebKit/commit/6ed0b1c35498b3782df524e693e313b611e20f99

### 2. The native test harness demonstrates a foreign page ID can be supplied over IPC

WebKit's SiteIsolationNavigation.mm test ThirdPartyCookieBlockingSpoofedWebPageProxyID creates victim and attacker WKWebViews in different WebContent processes, obtains the victim's actual _webPageProxyIdentifierForTesting value, enables IPCTestingAPIEnabled for the attacker view, and sends GetRawCookies over CoreIPC with the victim page ID. The test expects the receiver not to return the victim's cookies. This directly establishes that a native TestWebKitAPI test can obtain and submit a real foreign page ID across process boundaries.

Source: https://chromium.googlesource.com/external/github.com/WebKit/webkit/+/197eb3ab77a8c923e0653469699f87c26baea0e8/Tools/TestWebKitAPI/Tests/WebKit/WKWebView/SiteIsolationNavigation.mm

Important distinction: this existing test covers GetRawCookies, not WebTransport. It proves the page-ID forging test technique, not WebTransport impact.

### 3. Current WebTransport receiver shape and missing check

The current NetworkConnectionToWebProcess.cpp initializeWebTransportSession handler performs URL/port/IP and duplicate-session checks, then calls NetworkTransportSession::create with the IPC-supplied pageID. It does not call allowsWebPageProxyIdentifier(m_webProcessIdentifier, pageID) before creating the session.

Source snapshot: https://chromium.googlesource.com/external/github.com/WebKit/webkit/+/b061fa4644bfa034e274291f2f5b16a997bfcb1a/Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.cpp

The neighboring WebSocket createSocketChannel handler uses the per-process allow-list. The helper checks the supplied page identifier against the set registered for the sending process.

### 4. Correct current WebTransport IPC declaration

The declaration is a five-argument message: identifier, url, options, pageID, clientOrigin. It contains no additionalHeaders parameter and does not wrap ClientOrigin in IPC::Untrusted.

Source: https://chromium.googlesource.com/external/github.com/WebKit/webkit/+/f10b871ab9020a41d4e398647cfe587045ec8097/Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.messages.in

Correction: older research text that attributed unsafeExtractWithoutValidation(NeedsReview) or an extra-headers parameter to this WebTransport handler was stale/inaccurate. Those statements are withdrawn and are not the basis of this finding.

### 5. The page ID reaches the Cocoa server-trust challenge router

When the WebTransport Cocoa backend uses the ordinary server-trust route (serverCertificateHashes empty), its callback constructs an NSURLAuthenticationMethodServerTrust challenge and forwards pageID plus clientOrigin.topOrigin to AuthenticationManager. The UI-process NetworkProcessProxy first attempts to resolve pageID to a WebPageProxy; if found, it directly invokes that page's didReceiveAuthenticationChallengeProxy path, which calls the page's navigation client. The origin-based fallback is only used when direct page lookup misses.

Sources:
- https://chromium.googlesource.com/external/github.com/WebKit/webkit/+/8cc5d073e70ecb73fc5d907571c0052a419806f5/Source/WebKit/NetworkProcess/webtransport/cocoa/NetworkTransportSessionCocoa.mm
- https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/Network/NetworkProcessProxy.cpp
- https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/WebPageProxy.cpp

### 6. Native test plan and remaining blocker

The native test should combine the existing site-isolation/CoreIPC foreign-page-ID pattern with the existing WebTransportServer server-trust fixture. Use local endpoints, a valid foreign page ID, and empty serverCertificateHashes. Test the attacker's own page ID as a positive control. Record session creation, CONNECT, and which WKWebView navigation delegate receives the challenge.

The exact generated CoreIPC typeInfo representations for WebTransportOptions, WebTransportSessionIdentifier, and ClientOrigin still need to be observed in a built TestWebKitAPI runtime. Do not guess a serialized payload. No native TestWebKitAPI run has yet occurred.

The latest verified GitHub Actions run was source-audit-only. It ran on a hosted macOS runner but did not build WebKit or run the native tests. A green static audit is evidence that the checked source structure matches the assertions, not proof of runtime exploitability.

## Impact and novelty limits

The prerequisite is a compromised WebContent process or equivalent ability to send forged IPC. Ordinary page JavaScript has not been shown to access arbitrary page IDs. The potential impact is cross-page routing or UI confusion involving a WebTransport server-trust challenge. There is no evidence here of credential exfiltration, account takeover, client certificate disclosure, or RCE.

The general page-ID impersonation weakness is already public and explicitly addressed by WebKit in other IPC handlers. The WebTransport omission may still merit upstream review, but novelty cannot be guaranteed without checking private Bugzilla/Radar records and non-public reports.