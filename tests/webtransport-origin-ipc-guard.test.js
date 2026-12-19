/**
 * Source-level regression guard for WebKit's WebTransport ClientOrigin IPC boundary.
 *
 * Run from this repository:
 *   PowerShell:
 *     $env:WEBKIT_SOURCE_DIR = "C:\\path\\to\\WebKit"
 *     npm test
 *
 * This is deliberately a source-level guard, NOT a runtime exploit PoC.
 * It should fail against the audited vulnerable source until the NetworkProcess
 * validates the IPC-supplied ClientOrigin before using it.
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
  assert.notEqual(start, -1, `Could not find function: ${signature}`);
  const open = text.indexOf("{", start);
  assert.notEqual(open, -1, `Could not find function body: ${signature}`);

  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    if (text[i] === "}" && --depth === 0)
      return text.slice(open + 1, i);
  }
  assert.fail(`Unbalanced function body: ${signature}`);
}

test("WebTransport IPC validates ClientOrigin before extraction/use", { skip: !root }, () => {
  const file = source("Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.cpp");
  const body = functionBody(
    file,
    "void NetworkConnectionToWebProcess::initializeWebTransportSession("
  );

  // Require the receiver-side validation helper to authenticate the claimed
  // client domain against the sending process and the top origin against its
  // allowed first-party set. A bare NeedsReview extraction is not sufficient.
  assert.match(
    body,
    /EXTRACT_WITH_MESSAGE_CHECK\\s*\\(\\s*\\w+\\s*,\\s*untrustedClientOrigin\\s*,\\s*(?:ProcessHostsDomain|ProcessHostsWebTransportClientOrigin)\\b/,
    "initializeWebTransportSession must validate ClientOrigin against the sending process"
  );
  assert.doesNotMatch(
    body,
    /untrustedClientOrigin\\)\\.unsafeExtractWithoutValidation\\(IPC::UnvalidatedReason::NeedsReview\\)/,
    "WebTransport ClientOrigin must not be extracted with NeedsReview"
  );
});

test("WebTransport handshake Origin is treated as a security-sensitive sink", { skip: !root }, () => {
  const file = source("Source/WebKit/NetworkProcess/webtransport/cocoa/NetworkTransportSessionCocoa.mm");

  // This documents why the IPC argument must be authenticated: it supplies
  // the Origin request header sent by the privileged NetworkProcess.
  assert.match(
    file,
    /nw_webtransport_options_add_connect_request_header\\)\\(options,\\s*"origin",\\s*makeUTF8CString\\(clientOrigin\\)/
  );
});
