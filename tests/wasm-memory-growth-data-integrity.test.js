const { test } = require('node:test');
const assert = require('node:assert/strict');
const { webkit } = require('playwright');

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

test('Wasm resizable-memory contents survive growth with isolated allocation-pressure variants', async (t) => {
  await withWebKit(async (page) => {
    const results = await page.evaluate(() => {
      if (typeof WebAssembly.Memory.prototype.toResizableBuffer !== 'function')
        return { unsupported: true };

      function runCase(mode) {
        // Match the original regression's pre-growth WebAssembly.Memory pressure.
        const pressureMemories = [];
        for (let i = 0; i < 500; i++) {
          try {
            pressureMemories.push(new WebAssembly.Memory({ initial: 1, maximum: 100 }));
          } catch {
            break;
          }
        }

        const memory = new WebAssembly.Memory({ initial: 1, maximum: 4 });
        const buffer = memory.toResizableBuffer();
        const before = new Uint32Array(buffer);
        before[0] = 0x13579bdf;
        before[100] = 0x2468ace0;

        memory.grow(1);

        if (mode !== 'none') {
          for (let i = 0; i < 128; i++) {
            const allocation = new ArrayBuffer(64 * 1024);
            if (mode === 'fill')
              new Uint32Array(allocation).fill(0xdeadbeef);
          }
        }

        const after = new Uint32Array(buffer);
        return {
          mode,
          pressureMemoryCount: pressureMemories.length,
          byteLength: buffer.byteLength,
          memoryByteLength: memory.buffer.byteLength,
          firstWord: after[0],
          laterWord: after[100],
          expectedFirstWord: 0x13579bdf,
          expectedLaterWord: 0x2468ace0
        };
      }

      return ['none', 'allocate', 'fill'].map(runCase);
    });

    if (results.unsupported) return t.skip('WebAssembly.Memory.toResizableBuffer unavailable');

    assert.equal(results.length, 3);
    for (const result of results) {
      assert.equal(result.byteLength, 2 * 65536, JSON.stringify(result));
      assert.equal(result.memoryByteLength, 2 * 65536, JSON.stringify(result));
      assert.equal(result.firstWord, result.expectedFirstWord, JSON.stringify(result));
      assert.equal(result.laterWord, result.expectedLaterWord, JSON.stringify(result));
    }
  });
});
