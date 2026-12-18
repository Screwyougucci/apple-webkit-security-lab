// Control workload for the imported-global ThreadSanitizer experiment.
// Intentionally exercises allocation and natural GC without creating WebAssembly objects.
const retained = [];

for (let round = 0; round < 2000; ++round) {
    let churn = [];
    for (let i = 0; i < 32; ++i)
        churn.push(new ArrayBuffer(64 * 1024));
    if ((round & 15) === 0)
        retained.push(churn[0]);
    churn = null;
}

print('PASS: allocation-only baseline completed; retained buffers: ' + retained.length);
