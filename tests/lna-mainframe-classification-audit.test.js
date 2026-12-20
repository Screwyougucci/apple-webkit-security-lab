/**
 * Source audit for the LNA main-frame classification trust boundary.
 * This is a source-level regression guard, not a runtime exploit PoC.
 *
 * Run with WEBKIT_SOURCE_DIR set to a WebKit checkout:
 *   node --test tests/lna-mainframe-classification-audit.test.js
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

function functionBody(text, signature) {
  const start = text.indexOf(signature);
  assert.notEqual(start, -1, "Could not find function: " + signature);
  const open = text.indexOf("{", start);
  assert.notEqual(open, -1, "Could not find function body: " + signature);

  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{")
      depth++;
    else if (text[i] === "}") {
      depth--;
      if (!depth)
        return text.slice(open + 1, i);
    }
  }
  assert.fail("Unbalanced function body: " + signature);
}

test("PerformSynchronousLoad is a WebContent IPC returning response bytes", { skip: !root }, () => {
  const messages = source("Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.messages.in");
  assert.match(messages, /\[\s*ExceptionForEnabledBy,\s*DispatchedFrom=WebContent,\s*DispatchedTo=Networking\s*\]/s);
  assert.match(
    messages,
    /PerformSynchronousLoad\s*\(\s*struct WebKit::NetworkResourceLoadParameters resourceLoadParameters\s*\)\s*->\s*\(\s*WebCore::ResourceError error,\s*WebCore::ResourceResponse response,\s*Vector<uint8_t> data\s*\)\s*Synchronous/
  );

  const loader = source("Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.cpp");
  const body = functionBody(loader, "void NetworkConnectionToWebProcess::performSynchronousLoad(");
  assert.match(body, /allowsFirstPartyForCookies\s*\(\s*m_webProcessIdentifier,\s*loadParameters\.request\.firstPartyForCookies\(\)\s*\)/);
  assert.match(body, /allowsWebPageProxyIdentifier\s*\(\s*m_webProcessIdentifier,\s*loadParameters\.webPageProxyID\s*\)/);
  assert.match(body, /NetworkResourceLoader::create\s*\(\s*WTF::move\(loadParameters\),\s*\*this/);
  assert.doesNotMatch(body, /requester\(\)|options\.mode|frameAncestorOrigins|isMainFrameLoad/);
});

test("serialized request metadata exposes requester, options, and frame ancestry without validators", { skip: !root }, () => {
  const params = source("Source/WebKit/NetworkProcess/NetworkResourceLoadParameters.serialization.in");
  const p = functionBody(params, "struct WebKit::NetworkResourceLoadParameters");
  assert.match(p, /WebCore::ResourceRequest request;/);
  assert.match(p, /WebCore::FetchOptions options;/);
  assert.match(p, /Vector<Ref<WebCore::SecurityOrigin>> frameAncestorOrigins;/);
  assert.doesNotMatch(p, /Validator/);

  const request = source("Source/WebKit/Shared/WebCoreArgumentCoders.serialization.in");
  const requestData = functionBody(request, "[CustomHeader, Nested] class WebCore::ResourceRequest::RequestData");
  assert.match(requestData, /WebCore::ResourceRequestRequester m_requester;/);
  assert.doesNotMatch(requestData, /Validator[^;\n]*ResourceRequestRequester/);

  const base = source("Source/WebCore/platform/network/ResourceRequestBase.h");
  assert.match(base, /enum class ResourceRequestRequester\s*:\s*uint8_t\s*\{\s*Unspecified,\s*Main,/);
  assert.match(base, /ResourceRequestRequester requester\(\) const/);
});

test("renderer-supplied metadata is what the NetworkResourceLoader uses to classify main-frame loads", { skip: !root }, () => {
  const header = source("Source/WebKit/NetworkProcess/NetworkResourceLoader.h");
  assert.match(header, /bool isMainResource\(\) const\s*\{\s*return m_parameters\.request\.requester\(\)\s*==\s*WebCore::ResourceRequestRequester::Main;\s*\}/);
  assert.match(header, /bool isMainFrameLoad\(\) const\s*\{\s*return isMainResource\(\)\s*&&\s*m_parameters\.frameAncestorOrigins\.isEmpty\(\);\s*\}/);

  const loader = source("Source/WebKit/NetworkProcess/NetworkResourceLoader.cpp");
  assert.match(loader, /isMainFrameLoad\(\)\s*\?\s*NetworkLoadChecker::LoadType::MainFrame\s*:\s*NetworkLoadChecker::LoadType::Other/);

  const checker = source("Source/WebKit/NetworkProcess/NetworkLoadChecker.cpp");
  assert.match(checker, /if\s*\(m_requestLoadType\s*==\s*LoadType::MainFrame\)\s*m_origin\s*=\s*m_topOrigin;/);
});

test("the LNA exemption trusts a same-registrable-domain main-frame label before checking address space or permission", { skip: !root }, () => {
  const loader = source("Source/WebKit/NetworkProcess/NetworkResourceLoader.cpp");
  const body = functionBody(loader, "void NetworkResourceLoader::checkLocalNetworkAccess(");

  const exemption = body.indexOf("if (isMainFrameLoad() && RegistrableDomain { originalRequest().url() } == RegistrableDomain { originalRequest().firstPartyForCookies() })");
  const policyCheck = body.indexOf("WebCore::checkLocalNetworkAccess(");
  const permissionCheck = body.indexOf("requestLocalNetworkAccessPermission(");
  assert.ok(exemption >= 0, "Expected the main-frame/registrable-domain exemption");
  assert.ok(policyCheck > exemption, "LNA policy check must occur after the exemption");
  assert.ok(permissionCheck > exemption, "Permission lookup must occur after the exemption");
  assert.match(body, /return completionHandler\(std::nullopt\)/);
});

test("the registrable-domain comparison ignores URL ports, including for IP literals", { skip: !root }, () => {
  const domain = source("Source/WebCore/platform/RegistrableDomain.h");
  assert.match(domain, /registrableDomainFromHost\(const URL& url\)[\s\S]*?url\.host\(\)\.toString\(\)/);
  assert.match(domain, /registrableDomainFromHost\(const String& host\)/);

  const suffix = source("Source/WebCore/platform/PublicSuffixStore.cpp");
  assert.match(suffix, /lowercaseHost == "localhost"_s \|\| URL::hostIsIPAddress\(lowercaseHost\)/);

  // Host-only projection of two distinct origins used by WebKit's own LNA fixture.
  const page = new URL("http://127.0.0.1:41001/");
  const target = new URL("http://127.0.0.1:41002/");
  assert.notEqual(page.port, target.port);
  assert.equal(page.hostname, target.hostname);
});

test("Navigate response mode takes the Basic path before the CORS access-control check", { skip: !root }, () => {
  const serialization = source("Source/WebKit/Shared/WebCoreArgumentCoders.serialization.in");
  assert.match(
    serialization,
    /enum class WebCore::FetchOptionsMode\s*:\s*uint8_t\s*\{\s*Navigate,\s*SameOrigin,\s*NoCors,\s*Cors/s
  );

  const checker = source("Source/WebKit/NetworkProcess/NetworkLoadChecker.cpp");
  const body = functionBody(checker, "ResourceError NetworkLoadChecker::validateResponse(");
  const navigation = body.indexOf("m_options.mode == FetchOptions::Mode::Navigate");
  const basic = body.indexOf("response.setTainting(ResourceResponse::Tainting::Basic)");
  const cors = body.indexOf("passesAccessControlCheck(");
  assert.ok(navigation >= 0);
  assert.ok(basic > navigation);
  assert.ok(cors > basic, "CORS access-control check is after the Navigate early-return path");
});

test("synchronous network loading returns buffered response bytes to WebContent", { skip: !root }, () => {
  const loader = source("Source/WebKit/NetworkProcess/NetworkResourceLoader.cpp");
  const send = functionBody(loader, "static void sendReplyToSynchronousRequest(");
  assert.match(send, /Vector<uint8_t> responseBuffer/);
  assert.match(send, /responseBuffer\.append\(buffer->makeContiguous\(\)->span\(\)\)/);
  assert.match(send, /data\.delayedReply\(data\.error,\s*data\.response,\s*WTF::move\(responseBuffer\)\)/);

  const webLoader = source("Source/WebKit/WebProcess/Network/WebLoaderStrategy.cpp");
  const body = functionBody(webLoader, "void WebLoaderStrategy::loadResourceSynchronously(");
  assert.match(body, /sendSync\s*\(\s*Messages::NetworkConnectionToWebProcess::PerformSynchronousLoad/);
  assert.match(body, /std::tie\(error,\s*response,\s*data\)\s*=\s*sendResult\.takeReply\(\)/);
});

test("the normal WebKit LNA fixture is a public page and loopback target on different ports", { skip: !root }, () => {
  const tests = source("Tools/TestWebKitAPI/Tests/WebKit/WKWebView/LocalNetworkAccessTests.mm");
  assert.ok(tests.includes("A public client is staged with two servers:"));
  assert.ok(tests.includes("the page server's port is mapped"));
  assert.ok(tests.includes("public by the override"));
  assert.ok(tests.includes("the fetch target sits on a second, unmapped port"));
  assert.match(tests, /createWebViewWithAddressSpaceOverrides\(makeString\("127\.0\.0\.1:"_s,\s*pageServer\.port\(\),\s*"=public"_s\)\)/);
  assert.match(tests, /TEST\(LocalNetworkAccessTests,\s*PublicPageFetchingLoopbackIsBlockedWithoutGrant\)/);
  assert.match(tests, /EXPECT_TRUE\(waitForFetchResult\(webView\.get\(\)\)\.startsWith\("error:"_s\)\)/);
});


test("the allowed-first-party gate checks only the registrable domain, not scheme or port", { skip: !root }, () => {
  const networkProcess = source("Source/WebKit/NetworkProcess/NetworkProcess.cpp");
  const body = functionBody(
    networkProcess,
    "bool NetworkProcess::allowsFirstPartyForCookies(WebCore::ProcessIdentifier processIdentifier, const URL& firstParty)"
  );
  assert.match(body, /return allowsFirstPartyForCookies\s*\(\s*processIdentifier,\s*RegistrableDomain\s*\{\s*firstParty\s*\}\s*\)/);

  const domainOverload = functionBody(
    networkProcess,
    "bool NetworkProcess::allowsFirstPartyForCookies(WebCore::ProcessIdentifier processIdentifier, const RegistrableDomain& firstPartyDomain)"
  );
  assert.match(domainOverload, /set\.contains\(firstPartyDomain\)/);
  assert.doesNotMatch(domainOverload, /protocol\(\)|port\(\)|Site\s*\{/);
});

test("redirected responses re-enter LNA checking while the exemption uses the original request", { skip: !root }, () => {
  const networkLoad = source("Source/WebKit/NetworkProcess/NetworkLoad.cpp");
  const redirect = functionBody(
    networkLoad,
    "void NetworkLoad::willPerformHTTPRedirection("
  );
  assert.match(redirect, /m_currentRequest\s*=\s*request/);
  assert.match(redirect, /client->willSendRedirectedRequest/);
  assert.match(redirect, /updateRequest\(protectedThis->m_currentRequest,\s*newRequest\)/);

  const notify = functionBody(
    networkLoad,
    "void NetworkLoad::notifyDidReceiveResponse("
  );
  assert.match(notify, /client->didReceiveResponse/);

  const loader = source("Source/WebKit/NetworkProcess/NetworkResourceLoader.cpp");
  const receive = functionBody(
    loader,
    "void NetworkResourceLoader::didReceiveResponse("
  );
  assert.match(
    receive,
    /checkLocalNetworkAccess\s*\(\s*m_parameters\.request,\s*m_networkLoad\s*\?\s*m_networkLoad->currentRequest\(\)\.url\(\)\s*:\s*m_response\.url\(\)/
  );

  const lna = functionBody(
    loader,
    "void NetworkResourceLoader::checkLocalNetworkAccess("
  );
  const earlyReturn = lna.slice(0, lna.indexOf("CheckedPtr networkSession"));
  assert.match(earlyReturn, /originalRequest\(\)\.url\(\)/);
  assert.match(earlyReturn, /originalRequest\(\)\.firstPartyForCookies\(\)/);
  assert.doesNotMatch(earlyReturn, /currentURL|request\.url\(\)/);
});


test("an empty frame-ancestor list makes the parent-origin CORP context absent", { skip: !root }, () => {
  const parameters = source("Source/WebKit/NetworkProcess/NetworkResourceLoadParameters.cpp");
  const parentOrigin = functionBody(
    parameters,
    "NetworkResourceLoadParameters::parentOrigin() const"
  );
  assert.match(parentOrigin, /if\s*\(frameAncestorOrigins\.isEmpty\(\)\)\s*return nullptr/);
  assert.match(parentOrigin, /return frameAncestorOrigins\.first\(\)\.ptr\(\)/);
});


test("synchronous loads are permitted to follow redirects after the redirect LNA check", { skip: !root }, () => {
  const loader = source("Source/WebKit/NetworkProcess/NetworkResourceLoader.cpp");
  const redirect = functionBody(
    loader,
    "void NetworkResourceLoader::continueWillSendRedirectedRequestAfterLocalNetworkAccessCheck("
  );
  assert.match(redirect, /checkRedirection/);
  assert.match(redirect, /if\s*\(this->isSynchronous\(\)\)/);
  assert.match(redirect, /this->continueWillSendRequest\(WTF::move\(result->redirectRequest\),\s*false/);
  assert.match(redirect, /this->continueWillSendRedirectedRequest\(/);
});

test("Navigate mode returns a Basic response before CORS, and empty ancestors disable navigation CORP", { skip: !root }, () => {
  const checker = source("Source/WebKit/NetworkProcess/NetworkLoadChecker.cpp");
  const validate = functionBody(checker, "ResourceError NetworkLoadChecker::validateResponse(");

  const navigateBranch = validate.indexOf("if (m_options.mode == FetchOptions::Mode::Navigate || m_isSameOriginRequest)");
  const basicTaint = validate.indexOf("response.setTainting(ResourceResponse::Tainting::Basic)");
  const corsAssertion = validate.indexOf("ASSERT(m_options.mode == FetchOptions::Mode::Cors)");
  const corsCall = validate.indexOf("passesAccessControlCheck(");
  assert.ok(navigateBranch >= 0 && basicTaint > navigateBranch);
  assert.ok(corsAssertion > basicTaint);
  assert.ok(corsCall > corsAssertion);
  assert.match(validate, /if\s*\(m_parentOrigin\s*&&\s*m_options\.mode\s*==\s*FetchOptions::Mode::Navigate\)/);

  const parameters = source("Source/WebKit/NetworkProcess/NetworkResourceLoadParameters.cpp");
  const parentOrigin = functionBody(parameters, "NetworkResourceLoadParameters::parentOrigin() const");
  assert.match(parentOrigin, /if\s*\(frameAncestorOrigins\.isEmpty\(\)\)\s*return nullptr/);
});

