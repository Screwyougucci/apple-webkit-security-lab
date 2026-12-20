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
  assert.match(testFile, /WebTransportServer/);
  assert.match(testFile, /NSURLAuthenticationMethodServerTrust/);
  assert.match(testFile, /didReceiveAuthenticationChallenge/);
  assert.match(testFile, /credentialForTrust/);
});

test("site-isolation fixture obtains a foreign page ID from a different WebContent process", () => {
  const testFile = source("Tools/TestWebKitAPI/Tests/WebKit/WKWebView/SiteIsolationNavigation.mm");
  const test = section(testFile, "TEST(SiteIsolation, ThirdPartyCookieBlockingSpoofedWebPageProxyID)", "TEST(SiteIsolation, CrossSiteIframeCookieAccessDuringPageDismissal)");
  assert.match(test, /uint64_t victimPageProxyID = \\[victimView _webPageProxyIdentifierForTesting\\]/);
  assert.match(test, /EXPECT_NE\\(\\[attackerView _webProcessIdentifier\\], \\[victimView _webProcessIdentifier\\]\\)/);
  assert.match(test, /webPageProxyID: \\{ optionalValue: %llun \\}/);
  assert.match(test, /CoreIPC\\.Networking\\.NetworkConnectionToWebProcess\\.GetRawCookies/);
});

test("site-isolation fixture enables CoreIPC testing only on the attacker view", () => {
  const testFile = source("Tools/TestWebKitAPI/Tests/WebKit/WKWebView/SiteIsolationNavigation.mm");
  const test = section(testFile, "TEST(SiteIsolation, ThirdPartyCookieBlockingSpoofedWebPageProxyID)", "TEST(SiteIsolation, CrossSiteIframeCookieAccessDuringPageDismissal)");
  assert.match(test, /IPCTestingAPIEnabled/);
  assert.match(test, /_setEnabled:YES forFeature:feature/);
});

test("current InitializeWebTransportSession IPC declaration has five expected arguments", () => {
  const messages = source("Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.messages.in");
  const declaration = section(messages, "InitializeWebTransportSession(", "DestroyWebTransportSession(");
  for (const field of [
    "WebTransportSessionIdentifier identifier",
    "URL url",
    "struct WebCore::WebTransportOptions options",
    "WebKit::WebPageProxyIdentifier pageID",
    "struct WebCore::ClientOrigin clientOrigin",
  ]) assert.ok(declaration.includes(field), "Missing IPC argument: " + field);
  assert.match(declaration, /optional<WebCore::WebTransportConnectionInfo> connectionInfo/);
  assert.doesNotMatch(declaration, /additionalHeaders|IPC::Untrusted/);
});

test("CoreIPC supports asynchronous message replies and WebPageProxyIdentifier serialization", () => {
  const coreIPC = source("Tools/TestWebKitAPI/Resources/cocoa/coreipc.js");
  assert.match(coreIPC, /WebKit::WebPageProxyIdentifier/);
  assert.match(coreIPC, /sendWithAsyncReply\\(connectionIdentifier,\\s*name,\\s*serializedArguments/);
  assert.match(coreIPC, /ArgumentSerializer\\.serializeArguments\\(definition\\.arguments,\\s*messageArguments\\)/);
});
