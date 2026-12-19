// Stress WebAssembly import linking while each import getter allocates.
// The getters run during instance initialization, unlike churn performed only
// after WebAssembly.Instance has returned. Run under a concurrent-GC TSan JSC.
const IMPORT_COUNT = 32;
const ROUNDS = 40;
const ALLOCATIONS_PER_GETTER = 8;
const ALLOCATION_SIZE = 16 * 1024;

function uleb(value) {
    const bytes = [];
    do {
        let byte = value & 0x7f;
        value >>>= 7;
        if (value) byte |= 0x80;
        bytes.push(byte);
    } while (value);
    return bytes;
}
function wasmString(value) {
    const bytes = Array.from(value, character => character.charCodeAt(0));
    return [...uleb(bytes.length), ...bytes];
}
function section(id, payload) {
    return [id, ...uleb(payload.length), ...payload];
}
function makeGlobalModule() {
    const imports = [...uleb(IMPORT_COUNT)];
    const exports = [...uleb(IMPORT_COUNT)];
    for (let i = 0; i < IMPORT_COUNT; ++i) {
        const name = 'g' + i;
        imports.push(...wasmString('env'), ...wasmString(name), 0x03, 0x7f, 0x01);
        exports.push(...wasmString(name), 0x03, ...uleb(i));
    }
    return new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...section(2, imports),
        ...section(7, exports)
    ]);
}
function makeFunctionModule() {
    const type = [0x01, 0x60, 0x00, 0x01, 0x7f]; // () -> i32
    const imports = [...uleb(IMPORT_COUNT)];
    const exports = [...uleb(IMPORT_COUNT)];
    for (let i = 0; i < IMPORT_COUNT; ++i) {
        const name = 'f' + i;
        imports.push(...wasmString('env'), ...wasmString(name), 0x00, 0x00);
        exports.push(...wasmString(name), 0x00, ...uleb(i));
    }
    return new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...section(1, type),
        ...section(2, imports),
        ...section(7, exports)
    ]);
}
function allocateDuringImportResolution() {
    let churn = [];
    for (let j = 0; j < ALLOCATIONS_PER_GETTER; ++j) {
        const buffer = new ArrayBuffer(ALLOCATION_SIZE);
        new Uint8Array(buffer)[0] = j + 1;
        churn.push(buffer);
    }
    churn = null;
}
function makeGetterImports(values, prefix) {
    const env = {};
    let getterCalls = 0;
    for (let i = 0; i < IMPORT_COUNT; ++i) {
        Object.defineProperty(env, prefix + i, {
            enumerable: true,
            get() {
                ++getterCalls;
                allocateDuringImportResolution();
                return values[i];
            }
        });
    }
    return { imports: { env }, getGetterCalls: () => getterCalls };
}

const module = new WebAssembly.Module(makeFunctionModule());
const retained = [];
let totalGetterCalls = 0;

for (let round = 0; round < ROUNDS; ++round) {
    const functions = Array.from({ length: IMPORT_COUNT }, (_, i) => () => ((round << 8) | i));
    const getterSet = makeGetterImports(functions, 'f');
    const instance = new WebAssembly.Instance(module, getterSet.imports);
    totalGetterCalls += getterSet.getGetterCalls();
    if (getterSet.getGetterCalls() !== IMPORT_COUNT)
        throw new Error('not all function import getters ran');

    for (let i = 0; i < IMPORT_COUNT; ++i) {
        if (instance.exports['f' + i]() !== ((round << 8) | i))
            throw new Error('imported function result mismatch');
    }
    if ((round & 3) === 0)
        retained.push({ functions, instance });
}
for (const entry of retained) {
    for (let i = 0; i < IMPORT_COUNT; ++i) {
        if (entry.instance.exports['f' + i]() !== entry.functions[i]())
            throw new Error('retained imported function mismatch');
    }
}
print('PASS: function imports during linking; rounds=' + ROUNDS +
    ', importsPerRound=' + IMPORT_COUNT + ', getterCalls=' + totalGetterCalls +
    ', retained=' + retained.length);
