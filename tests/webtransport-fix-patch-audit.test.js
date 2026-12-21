const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const patchPath = path.join(__dirname, "..", "patches", "webkit-webtransport-page-id-authorization-fix.patch");
const patch = fs.readFileSync(patchPath, "utf8");

test("WebTransport fix validates page IDs against the sending WebContent process", () => {
  assert.ok(patch.includes("NetworkProcess::singleton().allowsWebPageProxyIdentifier(m_webProcessIdentifier, pageID)"));
  assert.ok(patch.includes("return completionHandler(std::nullopt)"));
  assert.ok(patch.includes("NetworkTransportSession::create"));
  assert.ok(patch.indexOf("allowsWebPageProxyIdentifier") < patch.indexOf("NetworkTransportSession::create"));
  assert.ok(patch.includes("dropping request from process"));
});

test("WebTransport fix rejects only foreign IDs and follows WebSocket's drop-not-crash pattern", () => {
  assert.ok(patch.includes("RELEASE_LOG_ERROR(IPC"));
  assert.ok(patch.includes("completionHandler(std::nullopt)"));
  assert.equal(patch.includes("MESSAGE_CHECK("), false);
});
