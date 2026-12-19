const { test } = require('node:test');
const assert = require('node:assert/strict');
const { webkit } = require('playwright');

// Minimal Wasm module importing and re-exporting a mutable i32 global.
const MODULE_BYTES = [
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  0x02, 0x0a, 0x01, 0x03, 0x65, 0x6e, 0x76, 0x01, 0x67, 0x03, 0x7f, 0x01,
  0x07, 0x05, 0x01, 0x01, 0x67, 0x03, 0x00
];

async function withWebKit(run) {
  const browser = await webkit.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto('about:blank');
    await run(page);
  } finally {
    await browser.close();
  }
}

test('imported mutable Wasm globals remain coherent under repeated instantiation and allocation pressure', async (t) => {
  await withWebKit(async (page) => {
    const result = await page.evaluate(async (moduleBytes) => {
      const bytes = new Uint8Array(moduleBytes);
      let module;
      try {
        module = await WebAssembly.compile(bytes);
      } catch (error) {
        return { unsupported: error.name + ': ' + error.message };
      }

      const retained = [];
      let checks = 0;
      for (let i = 0; i < 600; i++) {
        const imported = new WebAssembly.Global({ value: 'i32', mutable: true }, i);
        const instance = await WebAssembly.instantiate(module, { env: { g: imported } });
        const exported = instance.exports.g;

        if (exported.value !== i) throw new Error('initial imported-global value mismatch');
        imported.value = (i ^ 0x5a5a) | 0;
        if (exported.value !== ((i ^ 0x5a5a) | 0))
          throw new Error('imported/exported global binding lost coherence');

        if ((i % 20) === 0) retained.push({ imported, instance });
        if ((i % 10) === 0) {
          const churn = [];
          for (let j = 0; j < 12; j++) churn.push(new ArrayBuffer(64 * 1024));
          churn.length = 0;
        }
        checks += 2;
      }

      for (const { imported, instance } of retained) {
        imported.value = 0x12340000;
        if (instance.exports.g.value !== 0x12340000)
          throw new Error('retained imported-global binding changed unexpectedly');
        checks++;
      }

      return { instances: 600, retainedInstances: retained.length, checks };
    }, MODULE_BYTES);

    if (result.unsupported) return t.skip('WebAssembly imported mutable globals unavailable: ' + result.unsupported);
    assert.deepEqual(result, { instances: 600, retainedInstances: 30, checks: 1230 });
  });
});
