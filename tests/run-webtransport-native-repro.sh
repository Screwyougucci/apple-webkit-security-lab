#!/usr/bin/env bash
# Reproduce the WebTransport page-ID routing regression in a native WebKit build.
# Usage: tests/run-webtransport-native-repro.sh [--baseline|--fixed] [--webkit-dir PATH]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="baseline"
WEBKIT_DIR="${ROOT}/../WebKit"

while (($#)); do
    case "$1" in
        --baseline) MODE="baseline"; shift ;;
        --fixed) MODE="fixed"; shift ;;
        --webkit-dir)
            [[ $# -ge 2 ]] || { echo "Missing path after --webkit-dir" >&2; exit 2; }
            WEBKIT_DIR="$2"
            shift 2
            ;;
        -h|--help)
            sed -n '2,5p' "$0"
            exit 0
            ;;
        *) echo "Unknown argument: $1" >&2; exit 2 ;;
    esac
done

WEBKIT_DIR="$(cd "$WEBKIT_DIR" 2>/dev/null && pwd)" || {
    echo "WebKit checkout not found. Pass --webkit-dir PATH." >&2
    exit 2
}
if [[ "$(uname -s)" != "Darwin" ]]; then
    echo "This is a native TestWebKitAPI test and must run on macOS with Xcode 27+." >&2
    exit 2
fi

XCODE_VERSION="$(xcodebuild -version | awk '/^Xcode / { print $2; exit }')"
XCODE_MAJOR="${XCODE_VERSION%%.*}"
if [[ -z "$XCODE_MAJOR" || "$XCODE_MAJOR" -lt 27 ]]; then
    echo "WebKit main requires Xcode 27 or later; found ${XCODE_VERSION:-unknown}." >&2
    exit 2
fi

TEST_PATCH="$ROOT/patches/webkit-webtransport-page-id-native-test.patch"
FIX_PATCH="$ROOT/patches/webkit-webtransport-page-id-authorization-fix.patch"
TEST_NAME="WebTransport.ForeignPageProxyIdentifierCannotRouteServerTrustChallenge"
LOG_DIR="${WEBKIT_DIR}/WebKitBuild/Release"
mkdir -p "$LOG_DIR"

echo "Mode: $MODE"
echo "WebKit: $WEBKIT_DIR"
echo "Xcode: $XCODE_VERSION"

if ! git -C "$WEBKIT_DIR" apply --check "$TEST_PATCH"; then
    echo "Cannot apply native test patch. Use a clean WebKit checkout at the revision this patch targets." >&2
    exit 2
fi
git -C "$WEBKIT_DIR" apply "$TEST_PATCH"
git -C "$WEBKIT_DIR" diff --check

if [[ "$MODE" == "fixed" ]]; then
    if ! git -C "$WEBKIT_DIR" apply --check "$FIX_PATCH"; then
        echo "Cannot apply authorization fix patch to this WebKit revision." >&2
        exit 2
    fi
    git -C "$WEBKIT_DIR" apply "$FIX_PATCH"
    git -C "$WEBKIT_DIR" diff --check
fi

echo "Building WebKit framework and developer headers..."
"$WEBKIT_DIR/Tools/Scripts/build-webkit" --release --no-swiftbrowser --no-service-controls

echo "Building TestWebKitAPI..."
"$WEBKIT_DIR/Tools/Scripts/build-api-tests" --release --no-service-controls

echo "Running $TEST_NAME..."
set +e
"$WEBKIT_DIR/Tools/Scripts/run-api-tests" --release --webkit-only --build --timeout 120 "$TEST_NAME" 2>&1 | tee "$LOG_DIR/webtransport-page-id-repro.log"
TEST_STATUS=${PIPESTATUS[0]}
set -e

if [[ "$MODE" == "fixed" ]]; then
    if [[ "$TEST_STATUS" -eq 0 ]]; then
        echo "PASS: fixed build rejected the foreign page ID and preserved the own-page positive control."
        exit 0
    fi
    echo "FAIL: fixed build did not pass the native regression test (exit $TEST_STATUS)." >&2
    exit "$TEST_STATUS"
fi

# A baseline failure counts as reproduction only when the expected cross-page
# challenge assertion failed. Build failures and unrelated test failures do not.
if [[ "$TEST_STATUS" -ne 0 ]] && grep -q "Value of: victimReceivedChallenge" "$LOG_DIR/webtransport-page-id-repro.log"; then
    echo "REPRODUCED: unpatched WebKit routed the foreign-page challenge to the victim delegate."
    echo "This is a test result, not proof of impact beyond the observed challenge routing."
    exit 0
fi

if [[ "$TEST_STATUS" -eq 0 ]]; then
    echo "NOT REPRODUCED: unpatched build passed. Recheck source revision and test assumptions." >&2
else
    echo "INCONCLUSIVE: test failed for a reason other than the expected victimReceivedChallenge assertion." >&2
fi
exit 1
