# Apple WebKit Defensive Security Audit

**Audit date:** 2026-12-12 (local date)  
**Audited upstream:** [WebKit/WebKit](https://github.com/WebKit/WebKit)  
**Upstream revision observed:** `0696be630083dd5fb2d3af338ea4bb12eff38078`  
**Research lab revision:** `Screwyougucci/apple-webkit-security-lab` main at `9275cebef75608d56c12d6bd75bb46389420b1fa`  
**Status:** No new vulnerability confirmed in the reviewed paths.

## Executive result

This review found several genuine, high-impact WebKit memory-safety defects in recent public upstream history. They are **already fixed in the current upstream source inspected here**. They are useful examples of the kinds of root causes worth auditing, but they are not original discoveries and should not be submitted as new Apple bounty reports.

I also reviewed adjacent current code paths for the same failure patterns. In the inspected paths, the relevant validation, ownership, or synchronization protections are present. I did not establish a remaining exploitable defect.

This is a focused source review, not a complete WebKit audit. I did not build the full WebKit tree, run Apple platform builds, or execute ASan/TSan against a native WebKit build. Therefore, this report does not claim that all of WebKit is free of vulnerabilities.

## Repository and CI state

The research lab is a small Playwright regression harness, not a copy of the WebKit source tree. Its tracked coverage includes ArrayBuffer/TypedArray behavior, structured-clone transfer behavior, and WebAssembly memory/buffer lifetime behavior.

The latest recorded lab commit is `9275cebef75608d56c12d6bd75bb46389420b1fa` (2026-11-17). The latest recorded workflow run at that revision was run #11:
- Playwright 1.56.1: test step failed.
- Playwright 1.65.1: test step passed.

The failed 1.56.1 job was retried and failed again at the test step; 1.65.1 remained passing on that retry. The PR workflow run #12 then produced these results:
- Playwright 1.65.1: 15/17 passed; both new DOM re-entrancy tests failed because the bundled engine did not throw the expected `NotFoundError` after the pagehide callback moved the saved sibling.
- Playwright 1.56.1: 14/17 passed; the same two DOM tests failed, and the existing Wasm view-refresh test observed `0xDEADBEEF` instead of the original `0xCAFEBABE` marker after allocator pressure.

These failures are consistent with the Playwright-bundled WebKit builds not containing the corresponding upstream fixes: DOM re-entrancy fix `4c2da00c2a8ef79e46c0fd541b41d1c487a44ba3` and Wasm view-refresh fix `6b357f32c6075bb807f52fd6cf4a68fe0ba38256`. Current upstream source contains the relevant protections. The exact WebKit revisions bundled by these Playwright packages were not established, so this is a version-mismatch assessment rather than proof about current Safari. The PR remains draft and should not be merged as a green regression suite.

## Confirmed upstream security fixes reviewed

These are historical, publicly committed fixes—not new vulnerabilities found by this audit.

### 1. WebAudio asynchronous decode borrowed relocatable Wasm backing storage

**Classification:** FIXED upstream  
**Historical impact:** WebContent use-after-free read  
**Fix commit:** [31b710a896c2af288dc6dc41538346bc9e282ebd](https://github.com/WebKit/WebKit/commit/31b710a896c2af288dc6dc41538346bc9e282ebd)

The old design pinned an ArrayBuffer against transfer/detachment and passed it to an asynchronous decoder. That did not make WebAssembly-backed storage immovable: growing the Wasm memory could relocate its backing allocation while the decoder thread still held a span into the old storage.

The upstream fix snapshots the input bytes into owned storage and passes a `SharedBuffer` to the decoder. The current `BaseAudioContext.cpp` and `AsyncAudioDecoder.cpp` inspected here use that copied-buffer design.

**Current-source checks:**
- `Source/WebCore/Modules/webaudio/BaseAudioContext.cpp`
- `Source/WebCore/Modules/webaudio/AsyncAudioDecoder.cpp`
- [Fix commit](https://github.com/WebKit/WebKit/commit/31b710a896c2af288dc6dc41538346bc9e282ebd)

### 2. JSC concurrent marker could read a replaced Wasm::Memory object

**Classification:** FIXED upstream  
**Historical impact:** Concurrent use-after-free in WebContent garbage collection; the reviewed fix describes a crash-oriented impact, not a demonstrated data disclosure or write primitive  
**Fix commit:** [d4cc811eae0d70c275b513c2c97fa59e43ae9206](https://github.com/WebKit/WebKit/commit/d4cc811eae0d70c275b513c2c97fa59e43ae9206)

A newly allocated `JSWebAssemblyMemory` initially held a placeholder native memory object. A later `adopt()` replaced it while concurrent GC marking could inspect the cell. The old unsynchronized pointer swap allowed a marker to retain a pointer to the placeholder as it was released.

The current source protects both the swap in `adopt()` and the memory-size read in `visitChildrenImpl()` with the cell lock.

**Current-source checks:**
- `Source/JavaScriptCore/wasm/js/JSWebAssemblyMemory.cpp`
- `Source/JavaScriptCore/wasm/js/JSWebAssemblyMemory.h`
- [Fix commit](https://github.com/WebKit/WebKit/commit/d4cc811eae0d70c275b513c2c97fa59e43ae9206)

### 3. Resizable Wasm buffer growth left cached typed-array pointers stale

**Classification:** FIXED upstream  
**Historical impact:** Use-after-free after growing a resizable buffer backed by WebAssembly memory  
**Fix commit:** [6b357f32c6075bb807f52fd6cf4a68fe0ba38256](https://github.com/WebKit/WebKit/commit/6b357f32c6075bb807f52fd6cf4a68fe0ba38256)

The upstream fix explains that the buffer's backing-store pointer and each JavaScript typed-array view's cached data pointer both needed refreshing when a Wasm memory grow relocated the allocation. The fix updates the ArrayBuffer contents pointer and walks incoming references to refresh each live view's vector pointer.

The lab's existing `webkit-wasm-resizable-buffer.test.js` case is based on the same upstream regression scenario. In PR workflow #12, Playwright 1.56.1 observed the allocator marker `0xDEADBEEF` where the test expected `0xCAFEBABE`; Playwright 1.65.1 passed this specific test. Current upstream source contains both pointer-refresh operations. The exact WebKit revision bundled by Playwright 1.56.1 was not established, so this is evidence about that test binary—not evidence that current upstream WebKit or current Safari remains affected.

**Current-source checks:**
- `Source/JavaScriptCore/runtime/ArrayBuffer.cpp` — refreshes the backing store and live JSArrayBufferView pointers.
- `Source/JavaScriptCore/runtime/ArrayBuffer.h` — declares the refresh operation.
- `Source/JavaScriptCore/wasm/js/JSWebAssemblyMemory.cpp` — invokes refresh after successful growth of a resizable non-shared Wasm buffer.
- [Fix commit](https://github.com/WebKit/WebKit/commit/6b357f32c6075bb807f52fd6cf4a68fe0ba38256)

### 4. DOM before()/after() used a stale sibling after script re-entrancy

**Classification:** FIXED upstream  
**Historical impact:** DOM sibling-list corruption and a renderer crash path; the public fix does not establish a working sandbox escape  
**Fix commit:** [4c2da00c2a8ef79e46c0fd541b41d1c487a44ba3](https://github.com/WebKit/WebKit/commit/4c2da00c2a8ef79e46c0fd541b41d1c487a44ba3)

The insertion methods captured a reference sibling, then converted and detached insertion arguments. Detaching an argument could synchronously run pagehide or mutation-event script, which could move the saved sibling to another parent. The old path did not consistently revalidate the sibling before using it as an insertion anchor.

The current `Node::before()` and `Node::after()` pass the computed reference sibling to pre-insertion validation. The lower-level insertion path also performs the parent-membership check outside the script-execution-count conditional. `replaceWith()` checks whether the receiver still has its original parent after conversion.

A new Playwright regression test is included in this branch to exercise the pagehide re-entrancy behavior without attempting memory corruption.

**Current-source checks:**
- `Source/WebCore/dom/Node.cpp`
- `Source/WebCore/dom/ContainerNode.cpp`
- [Fix commit](https://github.com/WebKit/WebKit/commit/4c2da00c2a8ef79e46c0fd541b41d1c487a44ba3)

### 5. Streams self-hosted builtins exposed internal bookkeeping through prototype hooks

**Classification:** FIXED upstream  
**Historical impact:** Internal-object exposure and attacker-influenced values reaching internal stream slots; the exact native impact depends on downstream type validation  
**Fix commit:** [d90afc05b2e541c8ea55c2e74e6a71e940c34a6c](https://github.com/WebKit/WebKit/commit/d90afc05b2e541c8ea55c2e74e6a71e940c34a6c)

Self-hosted Streams builtins shared a realm with page-modifiable prototypes. Ordinary object assignment could invoke page-installed setters, and array destructuring could invoke a replaced iterator. The fix uses null-prototype internal dictionaries where ordinary assignments are required and indexed reads instead of hookable iteration for internal result arrays.

A focused scan of the current Streams self-hosted JavaScript files found the patched null-prototype dictionaries and no remaining array destructuring of those internal helper results in the scanned files. Remaining plain object literals inspected were used with private-slot operations or as default input dictionaries; their mere presence is not evidence of an exposure.

**Current-source checks:**
- `Source/WebCore/Modules/streams/ReadableStreamInternals.js`
- `Source/WebCore/Modules/streams/TransformStreamInternals.js`
- `Source/WebCore/Modules/streams/WritableStreamInternals.js`
- [Fix commit](https://github.com/WebKit/WebKit/commit/d90afc05b2e541c8ea55c2e74e6a71e940c34a6c)

### 6. ResizeObserver concurrent GC callback modified a non-atomic Node refcount

**Classification:** FIXED upstream  
**Historical impact:** Data race and refcount corruption during parallel GC; crash/UAF risk  
**Fix commit:** [90afb9b2b2befd6f1c62b175919cf24c4edb1ece](https://github.com/WebKit/WebKit/commit/90afb9b2b2befd6f1c62b175919cf24c4edb1ece)

A GC-thread callback temporarily created strong references to DOM nodes. Node refcounts are not thread-safe, so concurrent helper threads could race the refcount updates. The fix uses non-owning pointer reads in the marking callback and also corrected a sibling callback that had the same thread-safety problem.

The current `ResizeObserver::isReachableFromOpaqueRoots()` and `InternalObserverFromScript::visitAdditionalChildrenInGCThread()` inspected here avoid creating those temporary strong references.

**Current-source checks:**
- `Source/WebCore/page/ResizeObserver.cpp`
- `Source/WebCore/dom/InternalObserverFromScript.cpp`
- [Fix commit](https://github.com/WebKit/WebKit/commit/90afb9b2b2befd6f1c62b175919cf24c4edb1ece)

## New candidate under active investigation: sandbox custom-protocol activation

**Classification:** STRONG CANDIDATE — NOT REPRODUCED  
**Affected source path:** Cocoa-only navigation policy in `Source/WebKit/UIProcess/WebPageProxy.cpp`  
**Current upstream revision:** `0696be630083dd5fb2d3af338ea4bb12eff38078`  
**Relevant security hardening commit:** [c3bf469630b2f91d17a6f0d3ea10bfc22089fc48](https://github.com/WebKit/WebKit/commit/c3bf469630b2f91d17a6f0d3ea10bfc22089fc48)

### Observation

The December 7 navigation-policy hardening commit documents that a compromised WebContent process can supply a forged `userGestureTokenIdentifier`. The UIProcess now creates/looks up the corresponding `API::UserInitiatedAction` and, when `verifyWindowOpenUserGestureFromUIProcess()` is enabled, calls `consumeIfNotVerifiablyFromUIProcess()` to mark an unverified action consumed. The commit also adds validation for `NavigationActionData.invalidURLString`.

In current `WebPageProxy.cpp`, the normal navigation path performs that consumption at approximately lines 12775–12778. Shortly afterward, the Cocoa-only sandbox custom-protocol check at approximately lines 12797–12803 calls:

```cpp
frameSandboxAllowsOpeningExternalCustomProtocols(
    navigationAction->data().effectiveSandboxFlags,
    !!navigationAction->data().userGestureTokenIdentifier
)
```

The helper at approximately lines 12572–12578 uses the supplied boolean as `hasUserGesture`. The original token identifier remains present in `NavigationActionData` after the separate `API::UserInitiatedAction` object has been marked consumed. This appears to leave two different notions of gesture validity in the same navigation decision: the policy action's trusted/consumed state and the sandbox helper's raw token-presence state.

### Why this may matter

The HTML Standard's external-software handoff algorithm requires a sandboxed non-top-level navigable to be blocked when the custom-protocol sandbox flag applies and either the user-activation sandbox flag applies or transient activation is absent. The current helper appears intended to implement this rule.

If a forged token is marked consumed by the UIProcess but its mere presence still satisfies the helper's `hasUserGesture` parameter, the sandbox check may treat an unverified gesture as sufficient to permit a custom-protocol handoff. This could be a sandbox authorization bypass in the compromised-WebContent threat model.

### What is established

- The upstream security fix explicitly documents the forged-token trust problem.
- The current navigation path marks unverified user activity consumed when the verification preference is enabled.
- The later Cocoa sandbox check passes raw token presence as its gesture boolean.
- The HTML Standard requires actual transient activation for the relevant sandbox exception.
- The code path is guarded by `#if PLATFORM(COCOA)`.

### What is not established

- No native WebKit build or Cocoa runtime reproduction has been run.
- No external application launch or sandbox bypass has been demonstrated.
- The exact effect of the consumed action in downstream external-URL handling has not yet been traced to completion.
- The preference's default configuration across Safari releases has not been independently established.
- It is not yet known whether Apple has already tracked this exact interaction internally.

### Next verification

Use WebKit's local UIProcess/IPC testing infrastructure to compare two cases under `VerifyWindowOpenUserGestureFromUIProcess=true`: a genuine UIProcess-authorized gesture and a forged WebContent token that is marked consumed. For a sandbox configuration that requires activation before external-protocol handoff, verify that only the genuine gesture passes the sandbox decision. The test must observe the policy decision without launching an external application.

Do not report this as a confirmed vulnerability until the test demonstrates that the forged, consumed token passes the sandbox gate and the corresponding external-protocol handoff is incorrectly authorized.

## Adjacent-path review

| Area | Review performed | Result |
|---|---|---|
| WebAudio input lifetime | Checked the current asynchronous handoff and decoder parameter type | Current path copies into owned SharedBuffer storage |
| Wasm memory/GC lifetime | Checked `adopt()` and `visitChildrenImpl()` synchronization | Both sides use the cell lock |
| Wasm resizable-buffer growth | Checked backing-store refresh and typed-array cached-pointer refresh | Current source updates both; Playwright 1.56.1 regression test fails, 1.65.1 passes |
| DOM insertion re-entrancy | Checked `before()`, `after()`, `replaceWith()`, `append()`, `prepend()`, and `replaceChildren()` | Revalidation or no stale anchor in the inspected paths |
| Streams self-hosted JS | Scanned the 10 JavaScript files in the Streams module for plain object creation, destructuring, and hookable iteration patterns | Known dangerous forms addressed; no new exposure established |
| GC-thread observer callbacks | Checked the two callbacks changed by the ResizeObserver fix | Current code avoids refcount mutation from GC threads |

## New regression coverage added in this branch

`tests/webkit-dom-reentrancy.test.js` checks two standards-visible outcomes:
- `Node.after()` must throw `NotFoundError` if a synchronous subframe `pagehide` callback reparents its saved reference sibling during argument conversion.
- `Node.before()` must likewise reject a stale reference after a re-entrant callback moves the preceding sibling.

Both tests also verify the resulting parent/child relationships and that the destination container remains usable. They are regression tests for an already-fixed upstream issue, not proof of a new vulnerability.

**Execution status:** Run in PR workflow #12. Both Playwright versions failed both DOM assertions; the tests therefore detect that these bundled engines do not exhibit the fixed upstream behavior. They do not establish that current upstream WebKit or current Safari remains vulnerable.

## Findings and bounty assessment

- **New confirmed security vulnerabilities:** 0
- **New strong candidates under investigation:** 1 (sandbox custom-protocol activation; not reproduced)
- **Confirmed historical upstream security fixes reviewed:** 6
- **Apple bounty submission recommended from this audit:** No

The historical issues are already publicly fixed and therefore are not original findings. The current review did not demonstrate a new confidentiality, integrity, or availability impact in the inspected current-source paths.

## Limitations and next research step

This was a focused source audit based on public GitHub source and commit history. One additional Cocoa-only sandbox-activation candidate is now under investigation; it remains unconfirmed pending native UIProcess testing. It did not include a full WebKit build, native sanitizer run, Apple OS device validation, or exhaustive review of all WebCore/JSC callbacks.

The next useful step is to extend native regression coverage around thread-affinity contracts and lifetime transitions in WebCore, then run the tests against a locally built WebKit with ASan/TSan where supported. Any future candidate must be independently reproduced against an affected current build before disclosure.
