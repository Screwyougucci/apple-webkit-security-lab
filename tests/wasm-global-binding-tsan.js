// Run with a ThreadSanitizer-instrumented JavaScriptCore shell.
// This stresses imported mutable-global linking while allocation can trigger GC.
const moduleBytes = new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    0x02, 0x0a, 0x01, 0x03, 0x65, 0x6e, 0x76, 0x01, 0x67, 0x03, 0x7f, 0x01,
    0x07, 0x05, 0x01, 0x01, 0x67, 0x03, 0x00
]);
const module = new WebAssembly.Module(moduleBytes);
const retained = [];

for (let round = 0; round < 2000; ++round) {
    const global = new WebAssembly.Global({ value: 'i32', mutable: true }, round);
    const instance = new WebAssembly.Instance(module, { env: { g: global } });
    if (instance.exports.g.value !== round)
        throw new Error('initial imported-global value mismatch');
    global.value = round ^ 0x5a5a;
    if (instance.exports.g.value !== (round ^ 0x5a5a))
        throw new Error('imported-global binding mismatch');

    if ((round & 15) === 0)
        retained.push({ global, instance });

    if ((round & 7) === 0) {
        let churn = [];
        for (let i = 0; i < 32; ++i)
            churn.push(new ArrayBuffer(64 * 1024));
        churn = null;
    }
    // Do not call gc() explicitly: allocation churn should trigger collection
    // naturally, without forcing the synchronous mutator-thread GC path.
}

for (const entry of retained) {
    entry.global.value = 0x12345678;
    if (entry.instance.exports.g.value !== 0x12345678)
        throw new Error('retained imported-global binding mismatch');
}
print('PASS: ' + retained.length + ' retained instances; imported-global checks completed');
