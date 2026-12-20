/*
 * Run inside a TestWebKitAPI WKWebView after loading WebKit's coreipc.js.
 * This inspects generated IPC metadata only. It does not send any IPC message.
 */
(() => {
    try {
        const coreIPC = new CoreIPCClass();
        const message = Object.values(coreIPC.messageByName).find(candidate =>
            candidate.className === "NetworkConnectionToWebProcess"
            && candidate.functionName === "InitializeWebTransportSession"
        );
        const typeNames = [
            "WebCore::WebTransportOptions",
            "WebCore::ClientOrigin",
            "WebCore::SecurityOriginData",
            "WebCore::SecurityOriginData::Tuple",
        ];
        const typeInfo = Object.fromEntries(typeNames.map(name => [name, coreIPC.typeInfo[name] ?? null]));
        return {
            messageName: message?.name ?? null,
            messageArguments: message?.arguments ?? null,
            messageReplyArguments: message?.replyArguments ?? null,
            types: typeInfo,
            congestionControl: coreIPC.enumInfo["WebCore::WebTransportCongestionControl"] ?? null,
            readableStreamType: coreIPC.enumInfo["WebCore::ReadableStreamType"] ?? null,
            objectIdentifierTypes: coreIPC.objectIdentifiers.filter(name =>
                name.includes("WebTransportSessionIdentifier") || name.includes("WebPageProxyIdentifier")
            ),
        };
    } catch (error) {
        return { error: String(error) };
    }
})()
