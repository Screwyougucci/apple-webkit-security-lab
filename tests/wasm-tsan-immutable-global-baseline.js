// Matched control: immutable imported i32 global with the same loop and allocation pressure.
// Run in a ThreadSanitizer-instrumented JavaScriptCore shell.
const moduleBytes = new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    // Import env.g as an immutable i32 global (mutability byte = 0).
    0x02, 0x0a, 0x01, 0x03, 0x65, 0x6e, 0x76, 0x01, 0x67, 0x03, 0x7f, 0x00,
    0x07, 0x05, 0x01, 0x01, 0x67, 0x03, 0x00
]);
const module = new WebAssembly.Module(moduleBytes);
const retained = [];

for (let round = 0; round < 2000; ++round) {
    const global = new WebAssembly.Global({ value: 'i32' }, round);
    const instance = new WebAssembly.Instance(module, { env: { g: global } });
    if (instance.exports.g.value !== round)
        throw new Error('immutable imported-global value mismatch');

    if ((round & 15) === 0)
        retained.push({ global, instance });

    if ((round & 7) === 0) {
        let churn = [];
        for (let i = 0; i < 32; ++i)
            churn.push(new ArrayBuffer(64 * 1024));
        churn = null;
    }
}

for (const entry of retained) {
    if (entry.instance.exports.g.value !== entry.global.value)
        throw new Error('retained immutable imported-global mismatch');
}
print('PASS: immutable imported-global baseline; retained pairs: ' + retained.length);
