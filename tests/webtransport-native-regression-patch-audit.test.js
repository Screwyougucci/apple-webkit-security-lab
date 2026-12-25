const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const patchPath = path.join(__dirname, "..", "patches", "webkit-webtransport-page-id-native-test.patch");
const patch = fs.readFileSync(patchPath, "utf8");

test("native WebTransport patch uses a two-process attacker/victim setup", () => {
  assert.ok(patch.includes("siteIsolatedViewAndDelegate(victimConfiguration)"));
  assert.ok(patch.includes("siteIsolatedViewAndDelegate(attackerConfiguration)"));
  assert.ok(patch.includes("IPCTestingAPIEnabled"));
  assert.ok(patch.includes("_webPageProxyIdentifierForTesting"));
  assert.ok(patch.includes("EXPECT_NE([attackerView _webProcessIdentifier], [victimView _webProcessIdentifier])"));
});

test("native WebTransport patch has an authorized positive control and a foreign-page regression case", () => {
  assert.ok(patch.includes("sendInitialize(ownPageServer.port(), attackerPageProxyIdentifier, 900001)"));
  assert.ok(patch.includes("sendInitialize(foreignPageServer.port(), victimPageProxyIdentifier, 900002)"));
  assert.ok(patch.includes("EXPECT_TRUE(attackerReceivedChallenge->load())"));
  assert.ok(patch.includes("EXPECT_FALSE(victimReceivedChallenge->load())"));
  assert.ok(patch.includes("std::atomic<bool>"));
  assert.ok(patch.includes("Util::waitFor"));
  assert.ok(patch.includes("definition.replyArguments[0].name"));
  assert.ok(patch.includes("Object.prototype.hasOwnProperty.call(connectionInfo, 'optionalValue')"));
  assert.ok(patch.includes("return accepted ? 'accepted' : 'rejected';"));
  assert.ok(patch.includes('EXPECT_WK_STREQ(ownResult.get(), "accepted")'));
  assert.ok(patch.includes('EXPECT_WK_STREQ(foreignResult.get(), "rejected")'));
  assert.ok(patch.includes("EXPECT_FALSE(foreignServerAcceptedSession.load())"));
  assert.ok(patch.includes('if ([foreignResult.get() isEqualToString:@"accepted"])'));
  assert.ok(patch.includes("EXPECT_TRUE(Util::waitFor([&] { return victimReceivedChallenge->load(); }, 20))"));
  assert.ok(patch.includes("co_await group.awaitableFailure()"));
  assert.ok(patch.includes("validateChallenge(challenge, expectedChallengePort->load())"));
});

test("CoreIPC payload is serialized before the native test sends it", () => {
  assert.ok(patch.includes("ArgumentSerializer.serializeArguments(definition.arguments, messageArguments)"));
  assert.ok(patch.includes("WebCore::SecurityOriginData::Tuple"));
  assert.ok(patch.includes("serverCertificateHashes: []"));
  assert.ok(patch.includes("additionalHeaders: []"));
  assert.ok(patch.includes("CoreIPC.Networking.NetworkConnectionToWebProcess.InitializeWebTransportSession(0, messageArguments, resolve)"));
});

test("unified diff hunk line counts are internally consistent", () => {
  const lines = patch.split("\n");
  const starts = [];
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/);
    if (match) starts.push({ index: i, oldCount: Number(match[2]), newCount: Number(match[4]) });
  }
  assert.equal(starts.length, 3, "Expected two import hunks and one test hunk");
  for (let h = 0; h < starts.length; h++) {
    const start = starts[h].index + 1;
    const end = h + 1 < starts.length ? starts[h + 1].index : lines.length;
    const body = lines.slice(start, end).filter(line => line.length);
    const oldCount = body.filter(line => line.startsWith(" ") || line.startsWith("-")).length;
    const newCount = body.filter(line => line.startsWith(" ") || line.startsWith("+")).length;
    assert.equal(oldCount, starts[h].oldCount, `Wrong old line count in hunk ${h + 1}`);
    assert.equal(newCount, starts[h].newCount, `Wrong new line count in hunk ${h + 1}`);
  }
});

const sourceRoot = process.env.WEBKIT_SOURCE_DIR;

function webkitSource(relativePath) {
  assert.ok(sourceRoot, "Set WEBKIT_SOURCE_DIR to a WebKit checkout");
  return fs.readFileSync(path.join(sourceRoot, relativePath), "utf8");
}

test("native test uses real WebKit helper and private API declarations", { skip: !sourceRoot }, () => {
  const helpers = webkitSource("Tools/TestWebKitAPI/Helpers/cocoa/SiteIsolationTestUtilities.h");
  assert.ok(helpers.includes("void setFeatureEnabled(WKWebViewConfiguration"));
  assert.ok(helpers.includes("siteIsolatedViewAndDelegate(RetainPtr<WKWebViewConfiguration>"));

  const delegate = webkitSource("Tools/TestWebKitAPI/Helpers/cocoa/TestNavigationDelegate.h");
  assert.ok(delegate.includes("didReceiveAuthenticationChallenge"));

  const webTransportServer = webkitSource("Tools/TestWebKitAPI/Helpers/cocoa/WebTransportServer.h");
  assert.ok(webTransportServer.includes("WebTransportServer(Function<ConnectionTask(ConnectionGroup)>&&"));

  const privateWebView = webkitSource("Source/WebKit/UIProcess/API/Cocoa/WKWebViewPrivate.h");
  assert.ok(privateWebView.includes("_webProcessIdentifier"));

  const testingWebView = webkitSource("Source/WebKit/UIProcess/API/Cocoa/WKWebViewPrivateForTesting.h");
  assert.ok(testingWebView.includes("_webPageProxyIdentifierForTesting"));
});
test("server fixture exposes a session-level ready/failure wait", { skip: !sourceRoot }, () => {
  const networkConnection = webkitSource("Tools/TestWebKitAPI/Helpers/cocoa/NetworkConnection.h");
  assert.ok(networkConnection.includes("Awaitable<void> awaitableFailure()"));
});
test("native regression fixture avoids TCP-only HTTPS proxies and matches the attacker origin", () => {
  assert.ok(patch.includes("HTTPServer::Protocol::Https)"));
  assert.ok(patch.includes("WKWebsiteDataStore nonPersistentDataStore"));
  assert.equal(patch.includes("httpsProxyConfiguration"), false);
  assert.ok(patch.includes("https://127.0.0.1:%u/victim"));
  assert.ok(patch.includes("https://localhost:%u/attacker"));
  assert.ok(patch.includes("const clientOriginPort = %u;"));
  assert.ok(patch.includes("host: { stringCopy: 'localhost' }, port: { optionalValue: clientOriginPort }"));
});

test("native workflows invoke the runner through bash because repository files are not executable", () => {
  const runtimeWorkflow = fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", "webtransport-native-runtime.yml"), "utf8");
  const baselineWorkflow = fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", "webtransport-native-baseline.yml"), "utf8");
  assert.ok(runtimeWorkflow.includes("bash tests/run-webtransport-native-repro.sh --both --webkit-dir WebKit"));
  assert.ok(baselineWorkflow.includes("bash tests/run-webtransport-native-repro.sh --baseline --webkit-dir WebKit"));
});


test("native IPC uses the page CoreIPC singleton for registered object identifiers", () => {
  assert.equal(patch.includes("const CoreIPC = new CoreIPCClass();"), false);
  assert.ok(patch.includes("CoreIPC.objectIdentifiers.push('WebKit::WebTransportSessionIdentifier')"));
});

test("native macOS CI reclaims simulator storage and retries disk-full Xcode cache failures", () => {
  const root = path.join(__dirname, "..");
  const runner = fs.readFileSync(path.join(root, "tests", "run-webtransport-native-repro.sh"), "utf8");
  const runtimeWorkflow = fs.readFileSync(path.join(root, ".github", "workflows", "webtransport-native-runtime.yml"), "utf8");
  const baselineWorkflow = fs.readFileSync(path.join(root, ".github", "workflows", "webtransport-native-baseline.yml"), "utf8");
  assert.match(runner, /No space left on device/);
  assert.match(runner, /failed to allocate to CAS file/);
  assert.ok(runner.includes('rm -rf "$HOME/Library/Developer/Xcode/DerivedData"'));
  for (const workflow of [runtimeWorkflow, baselineWorkflow]) {
    assert.ok(workflow.includes("xcrun simctl runtime delete all"));
    assert.ok(workflow.includes("df -h /"));
  }
});

test("evidence ledger separates source findings from native reproduction and fix proof", () => {
  const ledger = fs.readFileSync(path.join(__dirname, "..", "research", "webtransport-evidence-ledger.md"), "utf8");
  assert.match(ledger, /source-confirmed security hypothesis; native impact not yet demonstrated/i);
  assert.match(ledger, /E4 — vulnerable native behavior/);
  assert.match(ledger, /E5 — fix effectiveness/);
  assert.match(ledger, /A baseline build failure.*is \*\*inconclusive\*\*/);
  assert.match(ledger, /A fixed run counts as \*\*passed\*\*/);
  assert.match(ledger, /native test output or artifacts/);
});
