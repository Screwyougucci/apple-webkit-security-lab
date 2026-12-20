/**
 * Feasibility guard for a native WebTransport page-ID challenge-routing test.
 * This verifies the upstream fixtures and IPC test hooks exist; it does not
 * execute WebKit or claim the challenge is misrouted at runtime.
 * The separate guard suite is expected to fail twice on the vulnerable baseline.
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

test("native WebTransport fixture can observe server-trust challenges", () => {
  const testFile = source("Tools/TestWebKitAPI/Tests/WebKit/WKWebView/WebTransport.mm");
  assert.match(testFile, /WebTransportServer echoServer/);
  assert.match(testFile, /NSURLAuthenticationMethodServerTrust/);
  assert.match(testFile, /didReceiveAuthenticationChallenge/);
  assert.match(testFile, /credentialForTrust:challenge\.protectionSpace\.serverTrust/);
});

test("site-isolation fixture exposes distinct WebContent processes and foreign page IDs", () => {
  const testFile = source("Tools/TestWebKitAPI/Tests/WebKit/WKWebView/SiteIsolationNavigation.mm");
  const test = section(
    testFile,
    "TEST(SiteIsolation, ThirdPartyCookieBlockingSpoofedWebPageProxyID)",
    "TEST(SiteIsolation, CrossSiteIframeCookieAccessDuringPageDismissal)"
  );
  assert.match(test, /_webPageProxyIdentifierForTesting/);
  assert.match(test, /_webProcessIdentifier/);
  assert.match(test, /EXPECT_NE\(\[attackerView _webProcessIdentifier\], \[victimView _webProcessIdentifier\]\)/);
  assert.match(test, /CoreIPC\.Networking\.NetworkConnectionToWebProcess\.GetRawCookies/);
});

test("IPC testing API is explicitly enabled for the attacker view", () => {
  const testFile = source("Tools/TestWebKitAPI/Tests/WebKit/WKWebView/SiteIsolationNavigation.mm");
  const test = section(
    testFile,
    "TEST(SiteIsolation, ThirdPartyCookieBlockingSpoofedWebPageProxyID)",
    "TEST(SiteIsolation, CrossSiteIframeCookieAccessDuringPageDismissal)"
  );
  assert.match(test, /IPCTestingAPIEnabled/);
  assert.match(test, /_setEnabled:YES forFeature:feature/);
});

test("WebTransport initializer has the exact fields needed by a CoreIPC sender", () => {
  const messages = source("Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.messages.in");
  const declaration = section(
    messages,
    "InitializeWebTransportSession(",
    "DestroyWebTransportSession("
  );
  for (const field of [
    "WebTransportSessionIdentifier identifier",
    "URL url",
    "WebCore::WebTransportOptions options",
    "Vector<KeyValuePair<String, String>> additionalHeaders",
    "WebKit::WebPageProxyIdentifier pageID",
    "IPC::Untrusted<WebCore::ClientOrigin> clientOrigin",
  ]) {
    assert.ok(declaration.includes(field), "Missing IPC argument: " + field);
  }
  assert.match(declaration, /optional<WebCore::WebTransportConnectionInfo> connectionInfo/);
});

test("CoreIPC supports asynchronous replies and WebPageProxyIdentifier serialization", () => {
  const coreIPC = source("Tools/TestWebKitAPI/Resources/cocoa/coreipc.js");
  assert.match(coreIPC, /objectIdentifiers\.push\('WebKit::WebPageProxyIdentifier'\)/);
  assert.match(coreIPC, /sendWithAsyncReply\(connectionIdentifier,\s*name,\s*serializedArguments/);
  assert.match(coreIPC, /ArgumentSerializer\.serializeArguments\(definition\.arguments,\s*messageArguments\)/);
});
