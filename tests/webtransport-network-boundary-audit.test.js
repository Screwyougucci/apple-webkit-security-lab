/**
 * Source audit for cross-origin permission-state and WebTransport IPC boundaries.
 * This is a source audit, not a runtime exploit PoC.
 *
 * Run with WEBKIT_SOURCE_DIR set to a WebKit checkout:
 *   node --test tests/webtransport-network-boundary-audit.test.js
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

test("Local Network Access permission query accepts an unvalidated ClientOrigin over IPC", { skip: !root }, () => {
  const messages = source("Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.messages.in");
  assert.match(
    messages,
    /QueryLocalNetworkAccessPermission\s*\(\s*std::optional<WebKit::WebPageProxyIdentifier>\s+webPageProxyID,\s*struct IPC::Untrusted<WebCore::ClientOrigin>\s+origin/
  );

  const handlerFile = source("Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.cpp");
  const handler = section(
    handlerFile,
    "void NetworkConnectionToWebProcess::queryLocalNetworkAccessPermission(",
    "void NetworkConnectionToWebProcess::createSocketChannel("
  );

  assert.match(
    handler,
    /unsafeExtractWithoutValidation\s*\(\s*IPC::UnvalidatedReason::NeedsReview\s*\)/
  );
  assert.match(
    handler,
    /Messages::NetworkProcessProxy::QueryLocalNetworkAccessPermission\(sessionID\(\),\s*webPageProxyID,\s*origin,\s*addressSpace\)/
  );
  assert.doesNotMatch(handler, /ProcessHostsDomain|ProcessMayClaimFirstPartyForCookies|allowsWebPageProxyIdentifier|allowsFirstPartyForCookies/);
});

test("the Local Network Access Permissions API bypasses the UI-process origin validator used by other permissions", { skip: !root }, () => {
  const webPermissionController = source("Source/WebKit/WebProcess/WebCoreSupport/WebPermissionController.cpp");
  assert.match(webPermissionController, /descriptor\.name\s*==\s*WebCore::PermissionName::LocalNetwork/);
  assert.match(webPermissionController, /Messages::NetworkConnectionToWebProcess::QueryLocalNetworkAccessPermission\(proxyIdentifier,\s*origin,\s*addressSpace\)/);

  const uiPermissionController = source("Source/WebKit/UIProcess/WebPermissionControllerProxy.cpp");
  assert.match(uiPermissionController, /ProcessCommittedClientOrigin\s*\{\s*m_process\.get\(\)\s*\}/);
});

test("WebsiteDataStore returns a stored origin-pair permission before resolving or validating pageID", { skip: !root }, () => {
  const store = source("Source/WebKit/UIProcess/WebsiteData/WebsiteDataStore.cpp");
  const query = section(
    store,
    "void WebsiteDataStore::queryLocalNetworkAccessPermission(",
    "void WebsiteDataStore::cancelLocalNetworkAccessPrompts("
  );

  const storedDecision = query.indexOf("m_localNetworkAccessPermissions.getOptional");
  const pageLookup = query.indexOf("WebProcessProxy::webPage");
  assert.ok(storedDecision >= 0, "Stored local-network permission lookup is missing");
  assert.ok(pageLookup >= 0, "Expected the later page lookup");
  assert.ok(storedDecision < pageLookup, "Stored permission result is returned before page lookup");
  assert.match(query, /return completionHandler\(\*permission\)/);
  assert.match(query, /origin\.clientOrigin\s*!=\s*origin\.topOrigin/);

  const header = source("Source/WebKit/UIProcess/WebsiteData/WebsiteDataStore.h");
  assert.match(header, /using LocalNetworkAccessPermissionKey\s*=\s*std::pair<WebCore::ClientOrigin,\s*WebCore::IPAddressSpace>/);
});

test("the permission result flows back to navigator.permissions.query", { skip: !root }, () => {
  const permissions = source("Source/WebCore/Modules/permissions/Permissions.cpp");
  assert.match(permissions, /name\s*==\s*"local-network"/);
  assert.match(permissions, /name\s*==\s*"loopback-network"/);
  assert.match(permissions, /PermissionController::singleton\(\)\.query/);
  assert.match(permissions, /promise->resolve<IDLInterface<PermissionStatus>>/);
});

test("WebTransport still lacks the per-process pageID allow-list check", { skip: !root }, () => {
  const file = source("Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.cpp");
  const handler = section(
    file,
    "void NetworkConnectionToWebProcess::initializeWebTransportSession(",
    "void NetworkConnectionToWebProcess::destroyWebTransportSession("
  );
  assert.match(handler, /unsafeExtractWithoutValidation\s*\(\s*IPC::UnvalidatedReason::NeedsReview\s*\)/);
  assert.doesNotMatch(handler, /allowsWebPageProxyIdentifier/);

  const socketHandler = section(
    file,
    "void NetworkConnectionToWebProcess::createSocketChannel(",
    "void NetworkConnectionToWebProcess::removeSocketChannel("
  );
  assert.match(socketHandler, /allowsWebPageProxyIdentifier\s*\(\s*m_webProcessIdentifier/);
});

test("the existing WebTransport and site-isolation tests provide reusable native harnesses", { skip: !root }, () => {
  const webTransportTest = source("Tools/TestWebKitAPI/Tests/WebKit/WKWebView/WebTransport.mm");
  assert.match(webTransportTest, /WebTransportServer echoServer/);
  assert.match(webTransportTest, /NSURLAuthenticationMethodServerTrust/);
  assert.match(webTransportTest, /didReceiveAuthenticationChallenge/);

  const siteIsolationTest = source("Tools/TestWebKitAPI/Tests/WebKit/WKWebView/SiteIsolationNavigation.mm");
  assert.match(siteIsolationTest, /ThirdPartyCookieBlockingSpoofedWebPageProxyID/);
  assert.match(siteIsolationTest, /_webPageProxyIdentifierForTesting/);
  assert.match(siteIsolationTest, /CoreIPC\.Networking\.NetworkConnectionToWebProcess\.GetRawCookies/);
  assert.match(siteIsolationTest, /EXPECT_NE\(\[attackerView _webProcessIdentifier\], \[victimView _webProcessIdentifier\]\)/);
});

test("WebTransport server-trust challenge forwards the IPC pageID into UI-process page routing", { skip: !root }, () => {
  const cocoa = source("Source/WebKit/NetworkProcess/webtransport/cocoa/NetworkTransportSessionCocoa.mm");
  const serverTrust = section(
    cocoa,
    "static void didReceiveServerTrustChallenge(",
    "static String joinProtocolStrings("
  );
  assert.ok(serverTrust.includes("authenticationManager())->didReceiveAuthenticationChallenge("));
  assert.ok(serverTrust.includes("pageID, &clientOrigin.topOrigin"));

  const authentication = source("Source/WebKit/NetworkProcess/Authentication/AuthenticationManager.cpp");
  const receiveChallenge = section(
    authentication,
    "void AuthenticationManager::didReceiveAuthenticationChallenge(PAL::SessionID",
    "void AuthenticationManager::didReceiveAuthenticationChallenge(IPC::MessageSender"
  );
  assert.match(
    receiveChallenge,
    /Messages::NetworkProcessProxy::DidReceiveAuthenticationChallenge\(sessionID,\s*\*pageID,\s*topOriginData/
  );

  const ui = source("Source/WebKit/UIProcess/Network/NetworkProcessProxy.cpp");
  const route = section(
    ui,
    "void NetworkProcessProxy::didReceiveAuthenticationChallenge(",
    "void NetworkProcessProxy::requestLocalNetworkAccessPermission("
  );
  assert.match(route, /WebProcessProxy::webPage\(pageID\)/);
  assert.match(route, /page->didReceiveAuthenticationChallengeProxy/);

  const process = source("Source/WebKit/UIProcess/WebProcessProxy.cpp");
  const lookup = section(
    process,
    "WebPageProxy* WebProcessProxy::webPage(WebPageProxyIdentifier pageID)",
    "WebPageProxy* WebProcessProxy::webPage(PageIdentifier pageID)"
  );
  assert.match(lookup, /return globalPageMap\(\)\.get\(pageID\)/);
  assert.doesNotMatch(lookup, /isAssociatedWithPage|allowsWebPageProxyIdentifier/);

  const page = source("Source/WebKit/UIProcess/WebPageProxy.cpp");
  const pageHandler = section(
    page,
    "void WebPageProxy::didReceiveAuthenticationChallengeProxy(",
    "bool WebPageProxy::canShowLocalNetworkAccessPrompt("
  );
  assert.match(pageHandler, /m_navigationClient->didReceiveAuthenticationChallenge\(\*this/);
});
