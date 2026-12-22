#!/usr/bin/env bash
# Reproduce the WebTransport page-ID routing regression in a native WebKit build.
# Usage:
#   tests/run-webtransport-native-repro.sh --both [--webkit-dir PATH]
#   tests/run-webtransport-native-repro.sh --baseline|--fixed [--webkit-dir PATH]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="both"
WEBKIT_DIR="${ROOT}/../WebKit"

while (($#)); do
    case "$1" in
        --baseline) MODE="baseline"; shift ;;
        --fixed) MODE="fixed"; shift ;;
        --both) MODE="both"; shift ;;
        --webkit-dir)
            [[ $# -ge 2 ]] || { echo "Missing path after --webkit-dir" >&2; exit 2; }
            WEBKIT_DIR="$2"
            shift 2
            ;;
        -h|--help)
            sed -n '2,6p' "$0"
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
    echo "Native TestWebKitAPI reproduction requires macOS with Xcode 27+." >&2
    exit 2
fi

# Capture xcodebuild output before parsing it. Piping xcodebuild directly
# into an early-exiting awk can close stdout early and make xcodebuild abort
# with NSFileHandleOperationException (Broken pipe) on hosted macOS runners.
XCODE_VERSION_OUTPUT="$(xcodebuild -version)"
IFS= read -r XCODE_VERSION_LINE <<< "$XCODE_VERSION_OUTPUT"
XCODE_VERSION="${XCODE_VERSION_LINE#Xcode }"
XCODE_MAJOR="${XCODE_VERSION%%.*}"
if [[ -z "$XCODE_MAJOR" || "$XCODE_MAJOR" -lt 27 ]]; then
    echo "WebKit main requires Xcode 27 or later; found ${XCODE_VERSION:-unknown}." >&2
    exit 2
fi

TEST_PATCH="$ROOT/patches/webkit-webtransport-page-id-native-test.patch"
FIX_PATCH="$ROOT/patches/webkit-webtransport-page-id-authorization-fix.patch"
TEST_NAME="WebTransport.ForeignPageProxyIdentifierCannotRouteServerTrustChallenge"
LOG_DIR="${WEBKIT_DIR}/WebKitBuild/Release"
ARTIFACT_DIR="${RUNNER_TEMP:-$LOG_DIR}"
mkdir -p "$LOG_DIR" "$ARTIFACT_DIR"

echo "Mode: $MODE"
echo "WebKit: $WEBKIT_DIR"
echo "Xcode: $XCODE_VERSION"

if ! git -C "$WEBKIT_DIR" apply --check "$TEST_PATCH"; then
    echo "Cannot apply native test patch. Use a clean WebKit checkout at the patch base." >&2
    exit 2
fi
git -C "$WEBKIT_DIR" apply "$TEST_PATCH"
git -C "$WEBKIT_DIR" diff --check

build_webkit() {
    local phase="$1"
    local log="$ARTIFACT_DIR/webkit-build-$phase.log"
    echo "Building WebKit framework and developer headers ($phase)..."
    if "$WEBKIT_DIR/Tools/Scripts/build-webkit" --release --no-swiftbrowser --no-service-controls >"$log" 2>&1; then
        tail -n 35 "$log"
    else
        local status=$?
        echo "build-webkit ($phase) failed with exit code $status" >&2
        grep -n -B 3 -A 6 -E '(^|[[:space:]])(fatal )?error:|FAILED:|CMake Error|ninja: build stopped|BUILD FAILED|\\*\\* BUILD FAILED \\*\\*' "$log" | tail -n 180 || true
        tail -n 100 "$log" >&2
        return "$status"
    fi
}

build_api_tests() {
    local phase="$1"
    local log="$ARTIFACT_DIR/api-tests-build-$phase.log"
    echo "Building TestWebKitAPI ($phase)..."
    if "$WEBKIT_DIR/Tools/Scripts/build-api-tests" --release --no-service-controls >"$log" 2>&1; then
        tail -n 25 "$log"
    else
        local status=$?
        echo "build-api-tests ($phase) failed with exit code $status" >&2
        tail -n 160 "$log" >&2
        return "$status"
    fi
}

run_targeted_test() {
    local phase="$1"
    local log="$ARTIFACT_DIR/webtransport-$phase-native.log"
    echo "Running $TEST_NAME ($phase)..."
    set +e
    "$WEBKIT_DIR/Tools/Scripts/run-api-tests" --release --webkit-only --build --timeout 120 "$TEST_NAME" 2>&1 | tee "$log"
    local status=${PIPESTATUS[0]}
    set -e
    return "$status"
}

apply_fix() {
    echo "Applying receiver-side page-ID authorization fix..."
    if ! git -C "$WEBKIT_DIR" apply --check "$FIX_PATCH"; then
        echo "Authorization fix patch does not apply to this WebKit revision." >&2
        return 2
    fi
    git -C "$WEBKIT_DIR" apply "$FIX_PATCH"
    git -C "$WEBKIT_DIR" diff --check
}

if [[ "$MODE" == "baseline" ]]; then
    build_webkit baseline
    build_api_tests baseline
    if run_targeted_test baseline; then
        echo "NOT REPRODUCED: unpatched WebKit passed the regression test." >&2
        exit 1
    else
        status=$?
        if grep -q "Value of: victimReceivedChallenge" "$ARTIFACT_DIR/webtransport-baseline-native.log"; then
            echo "REPRODUCED: unpatched WebKit routed the foreign-page challenge to the victim delegate."
            exit 0
        fi
        echo "INCONCLUSIVE: unpatched test failed outside the expected victim challenge assertion (exit $status)." >&2
        exit 1
    fi
fi

if [[ "$MODE" == "fixed" ]]; then
    apply_fix
    build_webkit fixed
    build_api_tests fixed
    if run_targeted_test fixed; then
        echo "PASS: fixed build rejected the foreign page ID and preserved the own-page positive control."
        exit 0
    else
        status=$?
        echo "FAIL: fixed build did not pass the native regression test (exit $status)." >&2
        exit "$status"
    fi
fi

# Combined mode uses one scarce hosted macOS runner and one checkout. First prove
# the unpatched behavior, then apply the guard and rebuild the changed targets.
build_webkit baseline
build_api_tests baseline
baseline_reproduced=false
if run_targeted_test baseline; then
    echo "NOT REPRODUCED: unpatched WebKit passed the regression test."
else
    baseline_status=$?
    if grep -q "Value of: victimReceivedChallenge" "$ARTIFACT_DIR/webtransport-baseline-native.log"; then
        baseline_reproduced=true
        echo "REPRODUCED: unpatched WebKit routed the foreign-page challenge to the victim delegate."
    else
        echo "INCONCLUSIVE: baseline failed outside the expected victim challenge assertion (exit $baseline_status)." >&2
    fi
fi

apply_fix
build_webkit fixed
build_api_tests fixed
fixed_passed=false
if run_targeted_test fixed; then
    fixed_passed=true
    echo "PASS: fixed build rejected the foreign page ID and preserved the own-page positive control."
else
    fixed_status=$?
    echo "FAIL: fixed native test failed (exit $fixed_status)." >&2
fi

if [[ "$baseline_reproduced" == true && "$fixed_passed" == true ]]; then
    echo "FINAL RESULT: baseline reproduced; fixed build passed."
    exit 0
fi

echo "FINAL RESULT: baseline_reproduced=$baseline_reproduced fixed_passed=$fixed_passed" >&2
exit 1
\n'*}"
XCODE_VERSION="${XCODE_VERSION_LINE#Xcode }"
XCODE_MAJOR="${XCODE_VERSION%%.*}"
if [[ -z "$XCODE_MAJOR" || "$XCODE_MAJOR" -lt 27 ]]; then
    echo "WebKit main requires Xcode 27 or later; found ${XCODE_VERSION:-unknown}." >&2
    exit 2
fi

TEST_PATCH="$ROOT/patches/webkit-webtransport-page-id-native-test.patch"
FIX_PATCH="$ROOT/patches/webkit-webtransport-page-id-authorization-fix.patch"
TEST_NAME="WebTransport.ForeignPageProxyIdentifierCannotRouteServerTrustChallenge"
LOG_DIR="${WEBKIT_DIR}/WebKitBuild/Release"
ARTIFACT_DIR="${RUNNER_TEMP:-$LOG_DIR}"
mkdir -p "$LOG_DIR" "$ARTIFACT_DIR"

echo "Mode: $MODE"
echo "WebKit: $WEBKIT_DIR"
echo "Xcode: $XCODE_VERSION"

if ! git -C "$WEBKIT_DIR" apply --check "$TEST_PATCH"; then
    echo "Cannot apply native test patch. Use a clean WebKit checkout at the patch base." >&2
    exit 2
fi
git -C "$WEBKIT_DIR" apply "$TEST_PATCH"
git -C "$WEBKIT_DIR" diff --check

build_webkit() {
    local phase="$1"
    local log="$ARTIFACT_DIR/webkit-build-$phase.log"
    echo "Building WebKit framework and developer headers ($phase)..."
    if "$WEBKIT_DIR/Tools/Scripts/build-webkit" --release --no-swiftbrowser --no-service-controls >"$log" 2>&1; then
        tail -n 35 "$log"
    else
        local status=$?
        echo "build-webkit ($phase) failed with exit code $status" >&2
        grep -n -B 3 -A 6 -E '(^|[[:space:]])(fatal )?error:|FAILED:|CMake Error|ninja: build stopped|BUILD FAILED|\\*\\* BUILD FAILED \\*\\*' "$log" | tail -n 180 || true
        tail -n 100 "$log" >&2
        return "$status"
    fi
}

build_api_tests() {
    local phase="$1"
    local log="$ARTIFACT_DIR/api-tests-build-$phase.log"
    echo "Building TestWebKitAPI ($phase)..."
    if "$WEBKIT_DIR/Tools/Scripts/build-api-tests" --release --no-service-controls >"$log" 2>&1; then
        tail -n 25 "$log"
    else
        local status=$?
        echo "build-api-tests ($phase) failed with exit code $status" >&2
        tail -n 160 "$log" >&2
        return "$status"
    fi
}

run_targeted_test() {
    local phase="$1"
    local log="$ARTIFACT_DIR/webtransport-$phase-native.log"
    echo "Running $TEST_NAME ($phase)..."
    set +e
    "$WEBKIT_DIR/Tools/Scripts/run-api-tests" --release --webkit-only --build --timeout 120 "$TEST_NAME" 2>&1 | tee "$log"
    local status=${PIPESTATUS[0]}
    set -e
    return "$status"
}

apply_fix() {
    echo "Applying receiver-side page-ID authorization fix..."
    if ! git -C "$WEBKIT_DIR" apply --check "$FIX_PATCH"; then
        echo "Authorization fix patch does not apply to this WebKit revision." >&2
        return 2
    fi
    git -C "$WEBKIT_DIR" apply "$FIX_PATCH"
    git -C "$WEBKIT_DIR" diff --check
}

if [[ "$MODE" == "baseline" ]]; then
    build_webkit baseline
    build_api_tests baseline
    if run_targeted_test baseline; then
        echo "NOT REPRODUCED: unpatched WebKit passed the regression test." >&2
        exit 1
    else
        status=$?
        if grep -q "Value of: victimReceivedChallenge" "$ARTIFACT_DIR/webtransport-baseline-native.log"; then
            echo "REPRODUCED: unpatched WebKit routed the foreign-page challenge to the victim delegate."
            exit 0
        fi
        echo "INCONCLUSIVE: unpatched test failed outside the expected victim challenge assertion (exit $status)." >&2
        exit 1
    fi
fi

if [[ "$MODE" == "fixed" ]]; then
    apply_fix
    build_webkit fixed
    build_api_tests fixed
    if run_targeted_test fixed; then
        echo "PASS: fixed build rejected the foreign page ID and preserved the own-page positive control."
        exit 0
    else
        status=$?
        echo "FAIL: fixed build did not pass the native regression test (exit $status)." >&2
        exit "$status"
    fi
fi

# Combined mode uses one scarce hosted macOS runner and one checkout. First prove
# the unpatched behavior, then apply the guard and rebuild the changed targets.
build_webkit baseline
build_api_tests baseline
baseline_reproduced=false
if run_targeted_test baseline; then
    echo "NOT REPRODUCED: unpatched WebKit passed the regression test."
else
    baseline_status=$?
    if grep -q "Value of: victimReceivedChallenge" "$ARTIFACT_DIR/webtransport-baseline-native.log"; then
        baseline_reproduced=true
        echo "REPRODUCED: unpatched WebKit routed the foreign-page challenge to the victim delegate."
    else
        echo "INCONCLUSIVE: baseline failed outside the expected victim challenge assertion (exit $baseline_status)." >&2
    fi
fi

apply_fix
build_webkit fixed
build_api_tests fixed
fixed_passed=false
if run_targeted_test fixed; then
    fixed_passed=true
    echo "PASS: fixed build rejected the foreign page ID and preserved the own-page positive control."
else
    fixed_status=$?
    echo "FAIL: fixed native test failed (exit $fixed_status)." >&2
fi

if [[ "$baseline_reproduced" == true && "$fixed_passed" == true ]]; then
    echo "FINAL RESULT: baseline reproduced; fixed build passed."
    exit 0
fi

echo "FINAL RESULT: baseline_reproduced=$baseline_reproduced fixed_passed=$fixed_passed" >&2
exit 1
