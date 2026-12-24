import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("evidence ledger distinguishes source, harness, baseline and fix proof", () => {
  const ledger = fs.readFileSync(path.join(process.cwd(), "research", "webtransport-evidence-ledger.md"), "utf8");
  for (const marker of [
    "E1 — source structure",
    "E2 — downstream data flow",
    "E3 — harness capability",
    "E4 — vulnerable native behavior",
    "E5 — fix effectiveness",
    "source-confirmed security hypothesis; native impact not yet demonstrated",
    "Not a test result",
    "No result available yet",
  ])
    assert.ok(ledger.includes(marker), `Missing evidence boundary: ${marker}`);
  assert.match(ledger, /A baseline build failure.*is \*\*inconclusive\*\*/);
  assert.match(ledger, /A fixed run counts as \*\*passed\*\*/);
});
