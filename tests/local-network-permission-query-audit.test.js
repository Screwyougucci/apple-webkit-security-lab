/**
 * Source audit for the Local Network Access permission-query IPC trust boundary.
 * This verifies source structure only; it is not a runtime exploit PoC.
 *
 * Run with WEBKIT_SOURCE_DIR set to a WebKit checkout:
 *   node --test tests/local-network-permission-query-audit.test.js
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

test("LNA permission IPC accepts an optional page ID and an untrusted ClientOrigin", { skip: !root }, () => {
  const messages = source("Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.messages.in");
  assert.match(
    messages,
    /QueryLocalNetworkAccessPermission\s*\(\s*std::optional<WebKit::WebPageProxyIdentifier>\s+webPageProxyID,\s*struct IPC::Untrusted<WebCore::ClientOrigin>\s+origin,\s*enum:uint8_t WebCore::IPAddressSpace addressSpace/
  );
});

test("NetworkProcess handler extracts the LNA origin without validation and forwards it", { skip: !root }, () => {
  const file = source("Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.cpp");
  const handler = section(
    file,
    "void NetworkConnectionToWebProcess::queryLocalNetworkAccessPermission(",
    "void NetworkConnectionToWebProcess::createSocketChannel("
  );

  assert.match(handler, /unsafeExtractWithoutValidation\s*\(\s*IPC::UnvalidatedReason::NeedsReview\s*\)/);
  assert.match(
    handler,
    /Messages::NetworkProcessProxy::QueryLocalNetworkAccessPermission\(sessionID\(\),\s*webPageProxyID,\s*origin,\s*addressSpace\)/
  );
  assert.doesNotMatch(handler, /ProcessHostsDomain|ProcessMayClaimFirstPartyForCookies|allowsWebPageProxyIdentifier|allowsFirstPartyForCookies/);
});

test("the LNA Permissions API branch bypasses the generic committed-origin validator", { skip: !root }, () => {
  const webPermissionController = source("Source/WebKit/WebProcess/WebCoreSupport/WebPermissionController.cpp");
  assert.match(webPermissionController, /descriptor\.name\s*==\s*WebCore::PermissionName::LocalNetwork/);
  assert.match(
    webPermissionController,
    /Messages::NetworkConnectionToWebProcess::QueryLocalNetworkAccessPermission\(proxyIdentifier,\s*origin,\s*addressSpace\)/
  );

  const uiPermissionController = source("Source/WebKit/UIProcess/WebPermissionControllerProxy.cpp");
  assert.match(
    uiPermissionController,
    /EXTRACT_WITH_MESSAGE_CHECK_COMPLETION\s*\(\s*clientOrigin,\s*untrustedClientOrigin,\s*completionHandler\(std::nullopt\),\s*ProcessCommittedClientOrigin\s*\{\s*m_process\.get\(\)\s*\}\s*\)/
  );
});

test("WebsiteDataStore returns a recorded permission before looking up pageID or comparing origins", { skip: !root }, () => {
  const store = source("Source/WebKit/UIProcess/WebsiteData/WebsiteDataStore.cpp");
  const query = section(
    store,
    "void WebsiteDataStore::queryLocalNetworkAccessPermission(",
    "void WebsiteDataStore::cancelLocalNetworkAccessPrompts("
  );

  const storedDecision = query.indexOf("m_localNetworkAccessPermissions.getOptional");
  const pageLookup = query.indexOf("WebProcessProxy::webPage");
  const originEquality = query.indexOf("origin.clientOrigin != origin.topOrigin");

  assert.ok(storedDecision >= 0);
  assert.ok(pageLookup >= 0);
  assert.ok(originEquality >= 0);
  assert.ok(storedDecision < pageLookup);
  assert.ok(storedDecision < originEquality);
  assert.match(query, /return completionHandler\(\*permission\)/);

  const header = source("Source/WebKit/UIProcess/WebsiteData/WebsiteDataStore.h");
  assert.match(
    header,
    /using LocalNetworkAccessPermissionKey\s*=\s*std::pair<WebCore::ClientOrigin,\s*WebCore::IPAddressSpace>/
  );
});

test("permission state is returned to navigator.permissions.query and has explicit enum values", { skip: !root }, () => {
  const permissions = source("Source/WebCore/Modules/permissions/Permissions.cpp");
  assert.match(permissions, /name\s*==\s*"local-network"/);
  assert.match(permissions, /name\s*==\s*"loopback-network"/);
  assert.match(permissions, /promise->resolve<IDLInterface<PermissionStatus>>/);

  const permissionState = source("Source/WebCore/Modules/permissions/PermissionState.h");
  assert.match(permissionState, /enum class PermissionState\s*:\s*uint8_t\s*\{\s*Granted,\s*Denied,\s*Prompt/s);

  const addressSpace = source("Source/WebCore/Modules/fetch/IPAddressSpace.h");
  assert.match(addressSpace, /enum class IPAddressSpace\s*:\s*uint8_t\s*\{\s*Public,\s*Local,\s*Loopback,\s*Unknown/s);
});

test("actual LNA request enforcement reconstructs and validates origin independently of permission queries", { skip: !root }, () => {
  const loaderFile = source("Source/WebKit/NetworkProcess/NetworkResourceLoader.cpp");
  const check = section(
    loaderFile,
    "void NetworkResourceLoader::checkLocalNetworkAccess(",
    "void NetworkResourceLoader::processClearSiteDataHeader("
  );

  assert.match(check, /localNetworkAccessFrameRecord\s*\(\s*\*?clientFrameID/);
  assert.match(check, /recordMatchesClient\s*=\s*record\s*&&\s*record->origin\s*==\s*sourceOrigin/);
  assert.match(check, /if\s*\(\s*!recordMatchesClient\s*\)\s*sourceOrigin\s*=\s*SecurityOriginData::createOpaque\(\)/);
  assert.match(check, /allowsFirstPartyForCookies\s*\(\s*connection->webProcessIdentifier\(\)\s*,\s*topOriginDomain\s*\)/);
  assert.match(check, /WebCore::checkLocalNetworkAccess\s*\(/);
  assert.match(check, /networkSession->requestLocalNetworkAccessPermission\s*\(\s*webPageProxyID\(\)\s*,\s*clientOrigin\s*,\s*connectionAddressSpace/);
  assert.doesNotMatch(check, /queryLocalNetworkAccessPermission|QueryLocalNetworkAccessPermission/);
});

test("existing native LNA and site-isolation tests can seed and query permission state across processes", { skip: !root }, () => {
  const lnaTests = source("Tools/TestWebKitAPI/Tests/WebKit/WKWebView/LocalNetworkAccessTests.mm");
  assert.match(lnaTests, /answerLoopbackPromptsWith/);
  assert.match(lnaTests, /WKPermissionDecisionGrant/);
  assert.match(lnaTests, /recordedLoopbackPermission/);
  assert.match(lnaTests, /navigator\.permissions\.query\(\{ name: 'loopback-network' \}\)/);

  const siteIsolationTests = source("Tools/TestWebKitAPI/Tests/WebKit/WKWebView/SiteIsolationNavigation.mm");
  assert.match(siteIsolationTests, /ThirdPartyCookieBlockingSpoofedWebPageProxyID/);
  assert.match(siteIsolationTests, /victimConfiguration copy/);
  assert.match(siteIsolationTests, /IPCTestingAPIEnabled/);
  assert.match(siteIsolationTests, /new CoreIPCClass\(\)/);
  assert.match(siteIsolationTests, /CoreIPC\.Networking\.NetworkConnectionToWebProcess\.GetRawCookies/);
  assert.match(siteIsolationTests, /EXPECT_NE\(\[attackerView _webProcessIdentifier\], \[victimView _webProcessIdentifier\]\)/);
});

test("CoreIPC serializer supports the exact optional and SecurityOriginData shapes required by the test", { skip: !root }, () => {
  const coreIPC = source("Tools/TestWebKitAPI/Resources/cocoa/coreipc.js");
  assert.match(coreIPC, /this\.messages = deepCopy\(IPC\.messages\)/);
  assert.match(coreIPC, /this\.Networking = this\.initializeMessages\("Networking"\)/);
  assert.match(coreIPC, /for\s*\(const\s*\[key,\s*value\]\s*of\s*Object\.entries\(this\.messages\)\)/);
  assert.ok(coreIPC.includes("case 'IPC::Untrusted':"));
  assert.ok(coreIPC.includes("return ArgumentSerializer.serializeArgument({type: innerType, name: argumentDefinition.name}, argument)"));
  assert.ok(coreIPC.includes("static serializeOptional(innerType, argument)"));
  assert.ok(coreIPC.includes('if (Object.hasOwn(argument, "optionalValue"))'));
  assert.ok(coreIPC.includes("static serializeVariant(innerType, argument)"));
  assert.ok(coreIPC.includes("static parseOptional(buffer, position, innerType)"));
  assert.ok(coreIPC.includes("return [newPosition, {optionalValue: optionalValue}]"));
  assert.match(coreIPC, /static serializeType\(argumentDefinition, argument\)/);

  const serialization = source("Source/WebKit/Shared/WebCoreArgumentCoders.serialization.in");
  assert.match(serialization, /struct WebCore::ClientOrigin\s*\{\s*\[Validator='!topOrigin->isNull\(\)'\]\s*WebCore::SecurityOriginData topOrigin;\s*\[Validator='!clientOrigin->isNull\(\)'\]\s*WebCore::SecurityOriginData clientOrigin;/s);
  assert.match(
    serialization,
    /class WebCore::SecurityOriginData\s*\{\s*Variant<WebCore::SecurityOriginData::Tuple,\s*WebCore::OpaqueOriginIdentifierProcessQualified> data\(\);/s
  );
  assert.match(serialization, /class WebCore::SecurityOriginData::Tuple\s*\{\s*\[Validator='!protocol->isHashTableDeletedValue\(\)'\]\s*String protocol;\s*String host;\s*std::optional<uint16_t> port;/s);
});
, { skip: !root }, () => {
  const lnaTests = source("Tools/TestWebKitAPI/Tests/WebKit/WKWebView/LocalNetworkAccessTests.mm");
  assert.match(lnaTests, /answerLoopbackPromptsWith/);
  assert.match(lnaTests, /WKPermissionDecisionGrant/);
  assert.match(lnaTests, /recordedLoopbackPermission/);
  assert.match(lnaTests, /navigator\.permissions\.query\(\{ name: 'loopback-network' \}\)/);

  const siteIsolationTests = source("Tools/TestWebKitAPI/Tests/WebKit/WKWebView/SiteIsolationNavigation.mm");
  assert.match(siteIsolationTests, /ThirdPartyCookieBlockingSpoofedWebPageProxyID/);
  assert.match(siteIsolationTests, /victimConfiguration copy/);
  assert.match(siteIsolationTests, /IPCTestingAPIEnabled/);
  assert.match(siteIsolationTests, /new CoreIPCClass\(\)/);
  assert.match(siteIsolationTests, /CoreIPC\.Networking\.NetworkConnectionToWebProcess\.GetRawCookies/);
  assert.match(siteIsolationTests, /EXPECT_NE\(\[attackerView _webProcessIdentifier\], \[victimView _webProcessIdentifier\]\)/);
});

test("CoreIPC serializer supports the exact optional and SecurityOriginData shapes required by the test", { skip: !root }, () => {
  const coreIPC = source("Tools/TestWebKitAPI/Resources/cocoa/coreipc.js");
  assert.match(coreIPC, /this\.messages = deepCopy\(IPC\.messages\)/);
  assert.match(coreIPC, /this\.Networking = this\.initializeMessages\("Networking"\)/);
  assert.match(coreIPC, /for\s*\(const\s*\[key,\s*value\]\s*of\s*Object\.entries\(this\.messages\)\)/);
  assert.ok(coreIPC.includes("case 'IPC::Untrusted':"));
  assert.ok(coreIPC.includes("return ArgumentSerializer.serializeArgument({type: innerType, name: argumentDefinition.name}, argument)"));
  assert.ok(coreIPC.includes("static serializeOptional(innerType, argument)"));
  assert.ok(coreIPC.includes('if (Object.hasOwn(argument, "optionalValue"))'));
  assert.ok(coreIPC.includes("static serializeVariant(innerType, argument)"));
  assert.ok(coreIPC.includes("static parseOptional(buffer, position, innerType)"));
  assert.ok(coreIPC.includes("return [newPosition, {optionalValue: optionalValue}]"));
  assert.match(coreIPC, /static serializeType\(argumentDefinition, argument\)/);

  const serialization = source("Source/WebKit/Shared/WebCoreArgumentCoders.serialization.in");
  assert.match(serialization, /struct WebCore::ClientOrigin\s*\{\s*\[Validator='!topOrigin->isNull\(\)'\]\s*WebCore::SecurityOriginData topOrigin;\s*\[Validator='!clientOrigin->isNull\(\)'\]\s*WebCore::SecurityOriginData clientOrigin;/s);
  assert.match(
    serialization,
    /class WebCore::SecurityOriginData\s*\{\s*Variant<WebCore::SecurityOriginData::Tuple,\s*WebCore::OpaqueOriginIdentifierProcessQualified> data\(\);/s
  );
  assert.match(serialization, /class WebCore::SecurityOriginData::Tuple\s*\{\s*\[Validator='!protocol->isHashTableDeletedValue\(\)'\]\s*String protocol;\s*String host;\s*std::optional<uint16_t> port;/s);
});
