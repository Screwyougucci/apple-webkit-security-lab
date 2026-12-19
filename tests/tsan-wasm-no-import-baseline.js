// Control workload: create ordinary WebAssembly instances with no imports.
// Matches the imported-global stress loop's instance and allocation pressure,
// but does not create or link WebAssembly.Global objects.
const module = new WebAssembly.Module(new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00
]));
const retained = [];

for (let round = 0; round < 2000; ++round) {
    const instance = new WebAssembly.Instance(module);
    if (!instance || !(instance instanceof WebAssembly.Instance))
        throw new Error('ordinary Wasm instance construction failed');

    if ((round & 15) === 0)
        retained.push(instance);

    if ((round & 7) === 0) {
        let churn = [];
        for (let i = 0; i < 32; ++i)
            churn.push(new ArrayBuffer(64 * 1024));
        churn = null;
    }
}

print('PASS: ' + retained.length + ' retained ordinary Wasm instances; no imports or globals');
