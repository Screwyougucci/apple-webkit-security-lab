# Native regression plan: sandbox custom-protocol activation

Status: proposed; not executed.

## Question

Does the Cocoa UIProcess sandbox gate for external custom-protocol navigation rely on a genuine, unconsumed UIProcess-authorized user gesture, or can the mere presence of a WebContent-supplied gesture-token identifier satisfy it after the UIProcess has marked that activity consumed?

## Relevant code

- `Source/WebKit/UIProcess/WebPageProxy.cpp`, approximately lines 12572–12578: `frameSandboxAllowsOpeningExternalCustomProtocols`.
- Same file, approximately lines 12775–12778: normal navigation obtains `userInitiatedActivity` and consumes it when it cannot be verified as UIProcess-originated.
- Same file, approximately lines 12797–12803: Cocoa sandbox check passes the presence of `navigationAction->data().userGestureTokenIdentifier` as `hasUserGesture`.
- `Source/WebKit/UIProcess/API/APIUserInitiatedAction.h`: `consumed()` and `setConsumed()`.
- Upstream hardening commit: https://github.com/WebKit/WebKit/commit/c3bf469630b2f91d17a6f0d3ea10bfc22089fc48

## Controlled cases

Run only in a locally built WebKit test environment with the IPC testing facility enabled and the gesture-verification preference enabled.

1. **No gesture:** sandboxed subframe attempts a non-fetch custom-protocol navigation; expect the UIProcess sandbox decision to deny handoff.
2. **Real gesture:** repeat after a genuine user activation delivered through the UIProcess; expect behavior to match the HTML Standard and configured sandbox flags.
3. **Unverified token:** in the existing IPC test harness, use a synthetic WebContent message fixture whose token is not present in the UIProcess authorization map. Confirm the UIProcess marks the resulting action consumed. Observe only the sandbox decision; do not invoke or launch an external application.
4. **Comparison:** the unverified-token case must be treated identically to the no-gesture case. If it passes the sandbox gate, record the exact decision and relevant state as a reproducible candidate.

## Required evidence

- Exact WebKit commit and build configuration.
- Preference value and platform.
- Effective sandbox flags for the tested frame.
- Whether the UIProcess action is consumed.
- Boolean supplied to the sandbox helper.
- Final policy decision before any external handoff.
- Repeated results for all three cases.

## Stop conditions

Do not test against production apps or live systems. Do not trigger an actual external application. If the test cannot observe the policy decision without external handoff, stop and request a suitable test seam rather than proceeding.

## Expected interpretation

A discrepancy between the consumed UIProcess action and the sandbox helper's raw-token boolean is not alone proof of impact. Confirmation requires showing that the unverified case is allowed through a gate that should reject it under the configured sandbox flags.
