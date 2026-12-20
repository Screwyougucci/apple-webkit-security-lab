/**
 * Source-level feasibility checks for a native WebTransport page-ID routing test.
 * These inspect upstream fixtures; they do not compile or execute WebKit.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = process.env.WEBKIT_SOURCE_DIR;

function source(relativePath) {
  assert.ok(root, "Set WEBKIT_SOURCE_DIR to a WebKit source checkout");
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

function section(text, startMarker, endMarker) {
  const start = text.indexOf(startMarker);
  assert.notEqual(start, -1, "Missing start marker: " + startMarker);
  const end = text.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(end, -1, "Missing end marker: " + endMarker);
  return text.slice(start, end);
}

test("native WebTransport fixture has server-trust challenge coverage", () => {
  const testFile = source("Tools/TestWebKitAPI/Tests/WebKit/WKWebView/WebTransport.mm");
  assert.ok(testFile.includes("WebTransportServer"));
  assert.ok(testFile.includes("NSURLAuthenticationMethodServerTrust"));
  assert.ok(testFile.includes("didReceiveAuthenticationChallenge"));
  assert.ok(testFile.includes("credentialForTrust"));
});

test("site-isolation fixture obtains a foreign page ID from a different WebContent process", () => {
  const testFile = source("Tools/TestWebKitAPI/Tests/WebKit/WKWebView/SiteIsolationNavigation.mm");
  const test = section(testFile, "TEST(SiteIsolation, ThirdPartyCookieBlockingSpoofedWebPageProxyID)", "TEST(SiteIsolation, CrossSiteIframeCookieAccessDuringPageDismissal)");
  assert.ok(test.includes("victimPageProxyID = [victimView _webPageProxyIdentifierForTesting]"));
  assert.ok(test.includes("EXPECT_NE([attackerView _webProcessIdentifier], [victimView _webProcessIdentifier])"));
  assert.ok(test.includes("webPageProxyID: { optionalValue: %llun }"));
  assert.ok(test.includes("CoreIPC.Networking.NetworkConnectionToWebProcess.GetRawCookies"));
});

test("site-isolation fixture enables CoreIPC testing only on the attacker view", () => {
  const testFile = source("Tools/TestWebKitAPI/Tests/WebKit/WKWebView/SiteIsolationNavigation.mm");
  const test = section(testFile, "TEST(SiteIsolation, ThirdPartyCookieBlockingSpoofedWebPageProxyID)", "TEST(SiteIsolation, CrossSiteIframeCookieAccessDuringPageDismissal)");
  assert.ok(test.includes("IPCTestingAPIEnabled"));
  assert.ok(test.includes("_setEnabled:YES forFeature:feature"));
});

test("current InitializeWebTransportSession IPC declaration has six expected arguments", () => {
  const messages = source("Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.messages.in");
  const declaration = section(messages, "InitializeWebTransportSession(", "DestroyWebTransportSession(");
  for (const field of [
    "WebTransportSessionIdentifier identifier",
    "URL url",
    "struct WebCore::WebTransportOptions options",
    "Vector<KeyValuePair<String, String>> additionalHeaders",
    "WebKit::WebPageProxyIdentifier pageID",
    "IPC::Untrusted<WebCore::ClientOrigin> clientOrigin",
  ]) assert.ok(declaration.includes(field), "Missing IPC argument: " + field);
  assert.ok(declaration.includes("optional<WebCore::WebTransportConnectionInfo> connectionInfo"));
});

test("WebTransport handler currently extracts ClientOrigin with NeedsReview", () => {
  const handler = source("Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.cpp");
  const start = handler.indexOf("void NetworkConnectionToWebProcess::initializeWebTransportSession(");
  const end = handler.indexOf("void NetworkConnectionToWebProcess::destroyWebTransportSession(", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const body = handler.slice(start, end);
  assert.ok(body.includes("IPC::Untrusted<WebCore::ClientOrigin>&& untrustedClientOrigin"));
  assert.ok(body.includes("unsafeExtractWithoutValidation(IPC::UnvalidatedReason::NeedsReview)"));
});

test("CoreIPC supports asynchronous message replies and WebPageProxyIdentifier serialization", () => {
  const coreIPC = source("Tools/TestWebKitAPI/Resources/cocoa/coreipc.js");
  assert.ok(coreIPC.includes("WebKit::WebPageProxyIdentifier"));
  assert.ok(coreIPC.includes("sendWithAsyncReply"));
  assert.ok(coreIPC.includes("ArgumentSerializer.serializeArguments"));
});
