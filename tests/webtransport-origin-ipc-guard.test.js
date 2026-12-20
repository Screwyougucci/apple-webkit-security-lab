/**
 * Source-level regression guard for WebKit's WebTransport page-identity boundary.
 * Run with WEBKIT_SOURCE_DIR set to a WebKit checkout.
 * This is not a runtime exploit PoC.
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
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i);
  }
  assert.fail("Unbalanced function body: " + signature);
}

test("WebTransport IPC authorizes pageID before creating a session", { skip: !root }, () => {
  const file = source("Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.cpp");
  const body = functionBody(file, "void NetworkConnectionToWebProcess::initializeWebTransportSession(");
  const authorization = body.indexOf("allowsWebPageProxyIdentifier(m_webProcessIdentifier, pageID)");
  const sessionCreation = body.indexOf("NetworkTransportSession::create(");
  assert.notEqual(authorization, -1, "WebTransport pageID must be checked against the sending process allow-list");
  assert.notEqual(sessionCreation, -1, "Expected WebTransport session creation");
  assert.ok(authorization < sessionCreation, "pageID authorization must precede session creation");
});

test("WebTransport handshake Origin is derived from the IPC ClientOrigin", { skip: !root }, () => {
  const file = source("Source/WebKit/NetworkProcess/webtransport/cocoa/NetworkTransportSessionCocoa.mm");
  assert.match(file, /clientOrigin\\.clientOrigin/);
  assert.match(file, /nw_webtransport_options_add_connect_request_header[\\s\\S]{0,220}\"origin\"/);
});
