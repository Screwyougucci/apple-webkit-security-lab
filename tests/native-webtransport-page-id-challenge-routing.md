# Native WebTransport page-ID challenge-routing regression test

## Established source and test-harness facts

The current InitializeWebTransportSession IPC has exactly five arguments, in order:

1. WebTransportSessionIdentifier identifier
2. URL url
3. WebTransportOptions options
4. WebPageProxyIdentifier pageID
5. ClientOrigin clientOrigin

There is no additionalHeaders argument. ClientOrigin is a normal IPC struct in this declaration, not IPC::Untrusted<ClientOrigin>. Older lab text that described an extra-headers argument or unsafeExtractWithoutValidation(NeedsReview) in this WebTransport handler was inaccurate and is withdrawn. The focused finding is the page-ID authorization gap; do not bundle the stale ClientOrigin theory into it.

WebKit already has a native site-isolation test that creates attacker and victim WKWebViews in different WebContent processes, obtains the victim's actual page-proxy ID, enables CoreIPC testing on the attacker view, and sends an IPC message carrying that foreign ID. That existing test uses GetRawCookies, not WebTransport. Separately, the native WebTransport fixture contains server-trust challenge coverage.

## Proposed native experiment

Use only local test origins and a local HTTP/3 WebTransport endpoint.

1. Start the existing WebTransportServer fixture with its test certificate. Leave serverCertificateHashes empty so the ordinary server-trust challenge route is exercised.
2. Create victim and attacker WKWebViews in the same test website-data-store session but in distinct WebContent processes and on distinct test origins.
3. Confirm the process identifiers differ. Capture the victim and attacker WebPageProxy identifiers from the test-only WKWebView accessors.
4. Enable IPCTestingAPIEnabled only on the attacker view and load the existing CoreIPC testing helper.
5. Send InitializeWebTransportSession from the attacker process with its own page ID as a positive control, using valid URL, options, and ClientOrigin values.
6. Repeat with the victim's valid page ID. Instrument both navigation delegates and the local server to record CONNECT start and the recipient of the server-trust challenge.
7. Compare a vulnerable-baseline build with a candidate fix that checks allowsWebPageProxyIdentifier(m_webProcessIdentifier, pageID) before NetworkTransportSession::create.

## Required observations

| Case | What must be recorded |
|---|---|
| Attacker supplies its own page ID | Positive control: session behavior and challenge recipient |
| Attacker supplies victim's valid page ID | Whether session creation occurs, whether the server sees CONNECT, and whether victim navigation delegate receives attacker's server-trust challenge |
| Attacker supplies unknown page ID | Whether receiver rejects, drops, or routes through fallback; do not infer this from the foreign-valid-ID case |
| Normal WebTransport from victim | Positive control: victim receives its own challenge |

Do not use invalid or null ClientOrigin values in this test. That is a separate question and not part of the page-identity finding.

## Current blocker

The source confirms the exact five-field IPC declaration and CoreIPC's generic asynchronous-message path, including WebPageProxyIdentifier serialization. The exact generated JavaScript CoreIPC typeInfo representations for WebTransportOptions, WebTransportSessionIdentifier, and ClientOrigin have not yet been inspected in a built TestWebKitAPI runtime. Do not guess these values: if the serializer rejects a guessed object before sending, that is not evidence that the NetworkProcess rejects the message.

The current GitHub Actions workflow performs Node-based source assertions only. It has not built WebKit, run Tools/Scripts/run-api-tests, invoked InitializeWebTransportSession, or run a local HTTP/3 server.

## Expected regression

The receiver should reject a page ID that is not registered to the sending WebContent process before NetworkTransportSession::create. Use the same nonfatal rejection style as WebKit's existing page-ID hardening rather than turning a stale ID into renderer termination. The native test should verify no session creation or challenge occurs for the foreign ID.

## Impact limits

The current hypothesis requires a compromised WebContent process or equivalent IPC-sending capability. It is not a website-only attack. Even if reproduced, the observed effect so far is cross-page routing of a WebTransport server-trust challenge. There is currently no evidence of account takeover, credential theft, client-certificate disclosure, or remote code execution.