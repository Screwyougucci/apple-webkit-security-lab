# Native WebTransport page-ID challenge-routing regression test

## Intended native test

Add a TestWebKitAPI case alongside `SiteIsolationNavigation.mm` (or in a dedicated WKWebView test file) that uses the existing Cocoa WebTransport and site-isolation fixtures.

1. Create a local `WebTransportServer` with the existing test certificate setup.
2. Create two WKWebViews in the same website-data-store session but with distinct WebContent processes and distinct origins.
3. Enable `IPCTestingAPIEnabled` only on the attacker view, load `coreipc.js`, and capture both `_webPageProxyIdentifierForTesting` values.
4. From the attacker renderer, invoke `NetworkConnectionToWebProcess.InitializeWebTransportSession` through `CoreIPC.Networking`, using the controlled local server URL and the victim page ID.
5. Record which WKWebView navigation delegate receives the server-trust challenge. Use a separate own-page-ID control case.
6. Destroy the test session and assert the victim delegate never receives a challenge initiated by the attacker process once the authorization fix is applied.

## Required assertions

| Case | Expected after fix |
|---|---|
| Attacker uses its own page ID | Only attacker delegate receives the challenge |
| Attacker supplies victim page ID | NetworkProcess rejects the IPC before creating the WebTransport session; neither victim delegate nor fallback page receives it |
| Attacker supplies unknown page ID | IPC rejected before session creation |
| Normal WebTransport initiated by victim | Victim delegate receives the challenge |
| Invalid / null ClientOrigin members | IPC serialization or receiver validation rejects the message |

The test should be run against both the vulnerable baseline and a candidate fix. Baseline behavior is currently unknown at runtime; do not pre-label it as exploitable.

## Current implementation blocker — do not guess serialized values

The source confirms that the message declaration has these arguments, in order: session identifier, URL, WebTransportOptions, additional headers, page ID, and untrusted ClientOrigin. The CoreIPC JavaScript wrapper supports async replies and WebPageProxyIdentifier serialization. Existing tests also show how to enable the IPC testing API and how to force separate WebContent processes.

However, the exact generated `CoreIPC.typeInfo` representation for `SecurityOriginData`, `WebTransportSessionIdentifier`, and the nested `WebTransportOptions` must be inspected in a built TestWebKitAPI runtime before writing the final JavaScript argument object. A guessed object could fail in the serializer before it ever reaches the NetworkProcess, producing a false negative. The test also needs to confirm that the test-only IPC preference exposes the WebTransport message under the current feature configuration.

For that reason this repository currently contains source-audit checks for the harness prerequisites, not a purported native runtime test. The next concrete engineering step is a small diagnostic TestWebKitAPI test that reports the generated type metadata for those three types, followed by the end-to-end challenge-routing test.

## Security fix expected by the regression

In `NetworkConnectionToWebProcess::initializeWebTransportSession`, validate the untrusted ClientOrigin using the appropriate process-bound validator and verify `allowsWebPageProxyIdentifier(m_webProcessIdentifier, pageID)` before `NetworkTransportSession::create`. The test should assert rejection occurs before any session creation or network handshake. Do not weaken checks or add a production IPC bypass for testing.
