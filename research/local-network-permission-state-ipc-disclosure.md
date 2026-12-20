# Local Network Access permission-state IPC disclosure

**Research status:** source-confirmed trust-boundary gap; no runtime reproduction yet.  
**Potential impact:** disclosure of another origin's recorded Local Network Access permission state to a compromised WebContent process in the same website-data-store session. This does not grant Local Network Access or disclose device/network contents.

## Executive finding

The WebContent-to-NetworkProcess message QueryLocalNetworkAccessPermission accepts an optional WebPageProxyIdentifier and an IPC::Untrusted<WebCore::ClientOrigin>. Its handler extracts the origin with unsafeExtractWithoutValidation(NeedsReview) and forwards the caller-supplied origin to the UI process without checking that the sending WebContent process is authorized to claim those origins.

The UI-process WebsiteDataStore::queryLocalNetworkAccessPermission first looks up the exact (ClientOrigin, IPAddressSpace) key in its recorded-permission map. If it finds a record, it immediately returns that permission state. Only after a cache miss does it look up the optional page ID and require clientOrigin == topOrigin before asking the embedder.

Consequently, a compromised WebContent process may be able to forge the origin pair for a different site and query an existing recorded permission state. On the cache-hit path, the attacker need not supply a page ID at all. The response is a small enum (Granted, Denied, or Prompt) and is returned to the caller.

## Source trace

1. **IPC declaration** — Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.messages.in declares:
   ~~~cpp
   QueryLocalNetworkAccessPermission(
       std::optional<WebKit::WebPageProxyIdentifier> webPageProxyID,
       struct IPC::Untrusted<WebCore::ClientOrigin> origin,
       enum:uint8_t WebCore::IPAddressSpace addressSpace)
       -> (enum:uint8_t std::optional<WebCore::PermissionState> state)
   ~~~

2. **NetworkProcess receiver** — Source/WebKit/NetworkProcess/NetworkConnectionToWebProcess.cpp:
   ~~~cpp
   auto origin = WTF::move(untrustedOrigin)
       .unsafeExtractWithoutValidation(IPC::UnvalidatedReason::NeedsReview);
   protect(NetworkProcess::singleton().parentProcessConnection())->sendWithAsyncReply(
       Messages::NetworkProcessProxy::QueryLocalNetworkAccessPermission(
           sessionID(), webPageProxyID, origin, addressSpace),
       WTF::move(completion));
   ~~~
   No ProcessHostsDomain, ProcessMayClaimFirstPartyForCookies, or page-ID allow-list check occurs in this handler.

3. **WebContent caller** — Source/WebKit/WebProcess/WebCoreSupport/WebPermissionController.cpp intercepts PermissionName::LocalNetwork and LoopbackNetwork and sends this message directly to the NetworkProcess. The ordinary UI-process permission query path instead uses WebPermissionControllerProxy::query, which validates the untrusted origin with ProcessCommittedClientOrigin { m_process.get() }. The Local Network Access branch does not use that validator.

4. **UI-process forwarding** — NetworkProcessProxy::queryLocalNetworkAccessPermission resolves the WebsiteDataStore from the IPC connection's sessionID and forwards the received origin, optional page ID and address space.

5. **Early-return ordering** — WebsiteDataStore::queryLocalNetworkAccessPermission currently checks the stored map before resolving the page ID:
   ~~~cpp
   if (auto permission = m_localNetworkAccessPermissions.getOptional(
           LocalNetworkAccessPermissionKey { origin, addressSpace }))
       return completionHandler(*permission);

   RefPtr page = pageID ? WebProcessProxy::webPage(*pageID) : nullptr;
   if (!page || origin.clientOrigin != origin.topOrigin)
       return completionHandler(WebCore::PermissionState::Prompt);
   ~~~
   The map key is explicitly std::pair<WebCore::ClientOrigin, WebCore::IPAddressSpace>. The comment in WebsiteDataStore.h says the full origin pair prevents a grant from following the same origin when embedded in an unrelated site. Because the cache lookup uses attacker-supplied ClientOrigin before any ownership or origin check, the map partitioning does not by itself protect this IPC boundary.

6. **Response to script** — Permissions.cpp maps the local-network and loopback-network descriptors and resolves a PermissionStatus with the returned state. The normal query therefore exposes the state to JavaScript; the direct CoreIPC call would expose the IPC reply to the compromised WebContent process.

## Preconditions and limits

- The attacker must already control or have compromised a WebContent process sufficiently to issue a forged internal IPC message. This is **not** a website-only JavaScript exploit.
- The victim and attacker pages must use the same WebsiteDataStore / profile session, because the permission map is scoped to that store.
- A matching recorded decision must already exist for the exact topOrigin, clientOrigin, and address-space tuple.
- The disclosure is limited to permission state. It does not grant access, bypass the Local Network Access enforcement check, read local-network responses, or reveal which device was reached.
- The current source does not demonstrate that the query IPC can be invoked from a stock, uncompromised page. The proof-of-concept must use WebKit's TestWebKitAPI CoreIPC testing facility to simulate a compromised renderer.

**Impact calibration:** this is an origin-scoped privacy / permission-state disclosure candidate. It is not currently supported as high or critical severity. A real report would need to show a cross-process, cross-origin state disclosure in a native test and establish whether the returned state is considered security-sensitive under WebKit's threat model.

## Negative-control audit: actual LNA enforcement is separate

The NetworkProcess request-enforcement path was also traced in `NetworkResourceLoader::checkLocalNetworkAccess`:

- It reconstructs the effective client and top origins from the request parameters and, for main-resource navigations, the navigation requester.
- It retrieves the frame's recorded LNA metadata via `localNetworkAccessFrameRecord`.
- It requires that the frame record's origin match the claimed source origin. If it does not, the source origin is replaced with an opaque origin.
- It verifies the top-level domain against `NetworkProcess::allowsFirstPartyForCookies` for the requesting WebContent process.
- It calls `WebCore::checkLocalNetworkAccess` to calculate the policy requirement.
- Only then does it call `networkSession->requestLocalNetworkAccessPermission` with the reconstructed `ClientOrigin`.

This is an important impact limit: the forged-origin permission *query* described above does not feed the actual LNA request authorization path. We found no source evidence that this query lets the compromised renderer turn a forged `Granted` result into permission to contact a local or loopback address. The supported impact remains disclosure of a stored permission state, not an access-control bypass.

A new source-audit check in `tests/local-network-permission-query-audit.test.js` verifies these independent safeguards in the current loader implementation. This remains source-structure evidence, not a runtime exploit test.

## Why the test is unusually feasible

WebKit already has both halves of the required native test harness:

- Tools/TestWebKitAPI/Tests/WebKit/WKWebView/LocalNetworkAccessTests.mm seeds a permission decision by making a controlled public-to-loopback fetch and answering the UI delegate prompt. Its recordedLoopbackPermission() helper reads the result through navigator.permissions.query({ name: 'loopback-network' }).
- Tools/TestWebKitAPI/Tests/WebKit/WKWebView/SiteIsolationNavigation.mm, test ThirdPartyCookieBlockingSpoofedWebPageProxyID, creates victim and attacker WKWebViews in distinct WebContent processes, shares the victim's website data store with the attacker view, enables IPCTestingAPIEnabled, loads coreipc.js, and sends a forged NetworkProcess IPC message.

The source definitions also provide the CoreIPC serialization format:
- ClientOrigin has topOrigin and clientOrigin.
- SecurityOriginData serializes its data field as a variant whose tuple contains protocol, host, and optional port.
- std::optional uses { } to encode no value in coreipc.js.
- IPAddressSpace values are Public = 0, Local = 1, Loopback = 2, Unknown = 3.
- PermissionState values are Granted = 0, Denied = 1, Prompt = 2.

## Proposed controlled native test

Use only synthetic test origins and WebKit's in-process HTTP test servers.

1. Create a victim WKWebView with Local Network Access enabled. Configure its page-server port as Public using the existing test address-space override helper. Use a separate loopback target server.
2. Have the victim page fetch the target and grant the loopback prompt with WKPermissionDecisionGrant. Confirm that its own navigator.permissions.query({name:'loopback-network'}) returns granted.
3. Copy the victim configuration / website data store into an attacker WKWebView, enable site isolation and IPCTestingAPI, then navigate it to a different synthetic site. Assert that victim and attacker use different WebContent process identifiers.
4. From the attacker view, issue QueryLocalNetworkAccessPermission with:
   - no page ID (webPageProxyID: {});
   - both topOrigin and clientOrigin set to the victim's exact origin tuple;
   - addressSpace: 2 (IPAddressSpace::Loopback).
5. Compare the direct IPC reply against controls:
   - attacker origin + loopback: expected prompt / no stored decision;
   - victim origin + loopback from victim's ordinary Permissions API: expected granted;
   - forged victim origin + loopback from attacker CoreIPC: current source predicts granted;
   - after revoking the victim permission, repeat and expect no disclosure of the former grant.

An indicative CoreIPC payload shape, to be validated inside TestWebKitAPI, is:

~~~javascript
const CoreIPC = new CoreIPCClass();
const victim = new URL(victimOrigin);
const encodedOrigin = {
    data: {
        variantType: "WebCore::SecurityOriginData::Tuple",
        variant: {
            protocol: victim.protocol.slice(0, -1),
            host: victim.hostname,
            port: victim.port ? { optionalValue: Number(victim.port) } : { },
        },
    },
};

const reply = await new Promise(resolve =>
    CoreIPC.Networking.NetworkConnectionToWebProcess.QueryLocalNetworkAccessPermission(0, {
        webPageProxyID: { }, // absent std::optional<WebPageProxyIdentifier>
        origin: { topOrigin: encodedOrigin, clientOrigin: encodedOrigin },
        addressSpace: 2, // IPAddressSpace::Loopback
    }, resolve)
);
~~~

The CoreIPC call has not been run. The current coreipc.js parser indicates that the reply is unwrapped as `reply.state.optionalValue`, where the nested value is the numeric PermissionState enum (0=Granted, 1=Denied, 2=Prompt). This is source-derived from `ArgumentParser.parseOptional` and `untypeResult`, not confirmed in a live TestWebKitAPI execution. The payload is derived from WebKit's current serializer definitions, not claimed as a tested PoC.

## Novelty screening

Public source search found the feature implementation and its expected semantics, but not this specific untrusted-IPC permission-state disclosure:

- [WebKit Bug 324190](https://bugs.webkit.org/show_bug.cgi?id=324190) records the feature work that added the decision map and navigator.permissions.query(); it is not this security issue.
- [WebKit change f83ad9](https://commits.webkit.org/321658@main) explains that queries are answered in the networking process where the permission decision is enforced and that the stored key is the full origin pair plus address space.
- [WebKit change 2917d6](https://github.com/WebKit/WebKit/commit/2917d6c16d9c986306a567222dda3ef72e2a1ddb) introduced the embedder prompt and UI-process storage path.
- WebKit's public September 2026 page-ID allow-list fix establishes that a compromised WebContent process supplying another page's identifier is a threat they defend against. The LNA query uses an optional page ID but appears to trust the origin before checking it.
- [WebKit change 315884@main](https://results.webkit.org/commit?id=315884%40main&repository_id=webkit) (June 26, 2026) fixed four UI-process trust-boundary cases where a compromised WebContent process could spoof another site's origin and cause a privileged service to apply the wrong site's permission/authorization decision. It re-derived origins from UI-owned committed-frame state. This is strong prior art for the *bug class*, but the LNA `QueryLocalNetworkAccessPermission` message is a separate NetworkProcess/UIProcess path and still needs exact overlap screening. The public [WebKit Weekly analysis](https://webkitweekly.com/report/2026-W25/commits/5ca4d87ac7) describes the same threat model and test-only IPC manipulation technique.
- [WebKit Bug 326144](https://bugs.webkit.org/show_bug.cgi?id=326144) and [draft PR 76950](https://github.com/WebKit/WebKit/pull/76950) are adjacent prior art: they address routing an LNA navigation prompt to the initiating page and validating the initiator frame against the claimed origin. The draft's change is on the *request/prompt* path; the candidate here is the separate *permission-state query* path, which returns an existing map entry before looking up pageID or validating ClientOrigin. Treat this as overlap requiring careful reviewer screening, not as proof that the query disclosure is already known.

Public searches cannot rule out undisclosed, private, or embargoed reports. The feature bug and its implementation are known prior art; only the distinct forged-origin state disclosure remains a candidate.

## GitHub Actions source-audit result

The hosted macOS workflow completed successfully in runs #3, #4 and #7: run #3 tested 13 assertions on commit a33c0a6a6ba6209f58265b8edc003fc60daf8580, and run #4 re-tested the same 13 assertions plus the CoreIPC dynamic-message exposure check on commit 1a6226e52ddcd9b706c880ae372d1fb63afd9eb2, both on macos-15-arm64 (macOS 15.8.3). The log shows:
- Local Network Access IPC audit: 7 passed, 0 failed, 0 skipped in runs #3/#4; run #7 rechecked those plus the new enforcement-path negative control.
- WebTransport / page-ID source audit: 6 passed, 0 failed, 0 skipped.

[Open run #3](https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/50570159639) and [run #4](https://github.com/Screwyougucci/apple-webkit-security-lab/actions/runs/50570345396).

These are source-structure checks against a shallow checkout of WebKit main. The workflow did not build or launch WebKit, run TestWebKitAPI, send the forged CoreIPC message, or observe a permission-state reply. Thus the source evidence is independently repeatable in CI, but the cross-process disclosure remains runtime-unverified.

## Current verdict

**Worth a native regression test; not yet a confirmed vulnerability.** The source chain is specific and the existing WebKit tests provide the required test infrastructure. No native WebKit test has been executed in this session. A failing source-level guard is not a substitute for the cross-process runtime result.
