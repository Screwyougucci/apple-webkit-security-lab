# Site-isolation attachment-sandbox policy propagation review

**Status:** Unconfirmed defensive review lead — not a vulnerability finding.

## Question

Does a cross-process child-frame navigation ever reach
`CachedResourceLoader::canRequestInContentDispositionAttachmentSandbox()`
with a remote parent whose `frameDocumentSecurityPolicy()` is temporarily absent,
even though that parent document should enforce the Content-Disposition attachment
sandbox?

The current remote-parent branch returns `true` (allow) when the policy snapshot is
missing:

```cpp
auto securityPolicy = parentFrame->frameDocumentSecurityPolicy();
return !securityPolicy || !securityPolicy->isContentDispositionAttachmentSandboxed;
```

That is a fail-open fallback, but its presence alone does not establish a bypass.
The key missing fact is whether a committed sandboxed parent can be represented by
a remote frame with no policy snapshot at a point when a child main-resource request
is checked.

## Relevant upstream change

WebKit commit
[293ed7ceb5f429c6de9ab338ef1a83aedfea832c](https://github.com/WebKit/WebKit/commit/293ed7ceb5f429c6de9ab338ef1a83aedfea832c)
added `isContentDispositionAttachmentSandboxed` to `DocumentSecurityPolicy`,
serialized it in `FrameTreeSyncData`, and changed the attachment-sandbox check to
read the remote parent's synced policy instead of relying on a local owner element.

The commit added a LayoutTest for a cross-site frame under
`Content-Disposition: attachment` sandboxing with site isolation enabled.

## Source observations

- `RemoteFrame::frameDocumentSecurityPolicy()` returns the optional policy stored
  in `frameTreeSyncData().frameDocumentSecurityPolicy`.
- `LocalFrame::frameDocumentSecurityPolicy()` returns no value when there is no
  current document; otherwise it constructs the policy from the current document.
- The attachment-sandbox check uses the local parent document when the parent is
  local, and the synced policy when the parent is remote.
- The neighboring raw-cookie ITP handlers were reviewed separately; no second
  cookie bypass was identified.

## Safe regression-test matrix

In a full WebKit checkout and supported macOS test environment, extend the existing
attachment-sandbox LayoutTest coverage to exercise:

1. A committed cross-origin remote parent with attachment sandboxing enabled.
2. A nested frame chain with both local and remote ancestors.
3. A child navigation while the parent is transitioning between committed and
   provisional documents.
4. A back/forward-cache restore followed by a child navigation.
5. The corresponding non-sandboxed control case, which should still load.

For each sandboxed case, assert that the protected cross-origin child main resource
does not commit. For the control case, assert that it does commit. Keep the test
self-contained with local test-server resources; do not contact external sites.

## Decision criteria

- **Not a finding:** the policy snapshot is always present for a committed sandboxed
  remote parent at the check point, or a missing snapshot can only occur when no
  applicable sandboxed document exists.
- **Potential issue requiring more proof:** a deterministic supported lifecycle
  sequence produces a missing remote-parent policy while the committed parent is
  sandboxed, and the child main-resource request is consequently allowed.
- Do not report this as a vulnerability unless the latter behavior is reproduced
  and its security impact is independently established.

## Execution limitation

This research environment does not contain a full WebKit checkout or a native
WebKitTestRunner build. The upstream test and the proposed matrix have not been
executed here.
