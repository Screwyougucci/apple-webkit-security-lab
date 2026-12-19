const { test } = require('node:test');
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

test('Wasm resizable-memory pressure sweep records data at each growth stage', async () => {
  await withWebKit(async (page) => {
    const results = await page.evaluate(() => {
      if (typeof WebAssembly.Memory.prototype.toResizableBuffer !== 'function')
        return { unsupported: true };

      function runCase(pressureCount, churnMode) {
        const pressureMemories = [];
        for (let i = 0; i < pressureCount; i++) {
          try {
            pressureMemories.push(new WebAssembly.Memory({ initial: 1, maximum: 100 }));
          } catch {
            break;
          }
        }

        const memory = new WebAssembly.Memory({ initial: 1, maximum: 4 });
        const buffer = memory.toResizableBuffer();
        const view = new Uint32Array(buffer);
        view[0] = 0x13579bdf;
        view[100] = 0x2468ace0;

        const beforeGrow = { first: view[0], later: view[100], viewLength: view.length };
        memory.grow(1);
        const immediatelyAfterGrow = {
          first: view[0],
          later: view[100],
          viewLength: view.length,
          bufferLength: buffer.byteLength,
          memoryLength: memory.buffer.byteLength
        };

        if (churnMode !== 'none') {
          for (let i = 0; i < 128; i++) {
            const allocation = new ArrayBuffer(64 * 1024);
            if (churnMode === 'fill')
              new Uint32Array(allocation).fill(0xdeadbeef);
          }
        }

        const afterChurn = { first: view[0], later: view[100], viewLength: view.length };
        return {
          requestedPressureCount: pressureCount,
          actualPressureCount: pressureMemories.length,
          churnMode,
          beforeGrow,
          immediatelyAfterGrow,
          afterChurn
        };
      }

      const results = [];
      for (const count of [0, 100, 500]) {
        for (const mode of ['none', 'allocate', 'fill'])
          results.push(runCase(count, mode));
      }
      return results;
    });

    if (results.unsupported) {
      console.log('Wasm resizable-buffer API unavailable');
      return;
    }
    console.log('WASM_GROWTH_PRESSURE_SWEEP=' + JSON.stringify(results));
  });
});
