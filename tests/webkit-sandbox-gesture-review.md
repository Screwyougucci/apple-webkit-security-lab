# Native regression plan: sandbox custom-protocol activation

> **Status update (2026-12-12): the original forged-gesture candidate is fixed upstream and is not a new finding.** WebKit commit [c3bf469630b2f91d17a6f0d3ea10bfc22089fc48](https://github.com/WebKit/WebKit/commit/c3bf469630b2f91d17a6f0d3ea10bfc22089fc48) applies `consumeIfNotVerifiablyFromUIProcess()` in both `decidePolicyForNavigationAction()` and `decidePolicyForNewWindowAction()`. Its commit message documents that the prior behavior let a compromised WebContent process forge a gesture token and cause Safari's `ExternalURLNavigationHandler` to treat custom-scheme navigation as user initiated. The fix marks that action consumed when UIProcess verification is enabled.
>
> The same upstream commit adds the native IPC regression test `LayoutTests/ipc/decide-policy-for-navigation-action-forged-data.html`. It forges a token in the WebKit test harness and observes the policy-delegate output, which now reports **has unconsumed user gesture - no**. It also tests rejection of a forged `invalidURLString`. This is the appropriate existing native regression test to use; this small Playwright lab does not contain a WebKit source checkout or native Cocoa build, so it cannot execute that test itself.
>
> The Cocoa sandbox helper still receives a boolean derived from token-identifier presence. That source-level detail alone is not a demonstrated bypass: the upstream fix ensures the corresponding `API::UserInitiatedAction` is consumed, and the upstream commit specifically closes the external-navigation trust failure. Do not claim a remaining vulnerability based only on the helper argument. Any separate sandbox-gate concern would need a distinct native test showing an unauthorized external handoff despite the consumed action; do not launch an external application to test it.
>
> **Verification against upstream:** the commit is an ancestor of WebKit `main` as checked on 2026-12-12. The native layout test exists on current upstream `main`. We inspected the test and fix but did not run a full WebKit build or `run-webkit-tests` in this repository.

## Original research question (historical)

Did the Cocoa UIProcess sandbox gate for external custom-protocol navigation rely on a genuine, unconsumed UIProcess-authorized user gesture, or could a WebContent-supplied gesture-token identifier be treated as sufficient after the UIProcess rejected its authenticity?

## Upstream fix and native test

- Fix commit: https://github.com/WebKit/WebKit/commit/c3bf469630b2f91d17a6f0d3ea10bfc22089fc48
- Native regression test: `LayoutTests/ipc/decide-policy-for-navigation-action-forged-data.html`
- Relevant implementation: `Source/WebKit/UIProcess/WebPageProxy.cpp`, `API::UserInitiatedAction`, and `API::NavigationAction::isProcessingUnconsumedUserGesture()`.
- The fix applies UIProcess verification to normal navigation and new-window navigation, rather than relying on token presence alone.
- The upstream test uses IPCTestingAPI to mutate a captured navigation IPC message. It does not launch an external app.

## How to run in a full WebKit checkout

On a supported macOS WebKit development checkout, build the WebKit test tools using the documented WebKit build workflow, then run the focused layout test:

```sh
Tools/Scripts/run-webkit-tests LayoutTests/ipc/decide-policy-for-navigation-action-forged-data.html
```

Record the exact WebKit revision, build configuration, platform, test-runner output, and whether IPCTestingAPI is enabled. This command has **not** been run from this research-lab repository.

## What the upstream test should establish

1. The test captures a genuine `DecidePolicyForNavigationActionAsync` message from its own test page.
2. It mutates the captured message to include a gesture-token identifier that the UIProcess did not issue.
3. With `VerifyWindowOpenUserGestureFromUIProcess=true`, the forged action is observed as consumed: the policy-delegate output says `has unconsumed user gesture - no`.
4. A forged `invalidURLString` is rejected by the UIProcess message check.
5. No external application is launched.

## Remaining limitation

This test validates the forged-token trust boundary and the consumed-action state. It is not a stand-alone proof of every Cocoa sandbox decision. A separate sandbox-only test would need an in-process observation seam for the final policy decision and must stop before any external handoff. Do not infer a bypass from the raw token-presence boolean without demonstrating that downstream authorization incorrectly permits the handoff.

## Research conclusion

- Original forged-gesture issue: **fixed upstream**.
- Existing native regression test: **present upstream**.
- Execution in this research lab: **not run; no full WebKit checkout/build available here**.
- New vulnerability demonstrated by this candidate: **none**.
