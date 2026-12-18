import { test } from "vitest";
import * as assert from "node:assert/strict";
import { RequestThrottle } from "@quantgebra/yarddog-server/http/RequestThrottle.ts";
import type { ThrottleDecision } from "@quantgebra/yarddog-server/http/RequestThrottle.ts";

test(
    "consume allows hits up to maximumCount per address and refuses excess hits until the window expires",
    consumeEnforcesPerAddressWindowLimitsAndResetsAfterExpiry,
);
test(
    "peek inspects exhaustion without consuming a slot",
    peekChecksExhaustionWithoutIncrementingCount,
);

// =====================================================================================================================
function consumeEnforcesPerAddressWindowLimitsAndResetsAfterExpiry(): void {
    let now: number = 1_000_000;
    const throttle: RequestThrottle = new RequestThrottle({
        maximumCount: 2,
        windowMilliseconds: 10_000,
        clock: () => now,
    });

    const firstHit: ThrottleDecision = throttle.consume("203.0.113.1");
    const secondHit: ThrottleDecision = throttle.consume("203.0.113.1");
    const thirdHit: ThrottleDecision = throttle.consume("203.0.113.1");
    const otherAddressHit: ThrottleDecision = throttle.consume("203.0.113.2");

    assert.deepEqual(firstHit, {
        isAllowed: true,
        retryAfterSeconds: 0,
    });
    assert.deepEqual(secondHit, {
        isAllowed: true,
        retryAfterSeconds: 0,
    });
    assert.deepEqual(thirdHit, {
        isAllowed: false,
        retryAfterSeconds: 10,
    });
    assert.deepEqual(otherAddressHit, {
        isAllowed: true,
        retryAfterSeconds: 0,
    });

    // halfway through the window, Retry-After reflects remaining whole seconds
    now += 4_500;
    assert.deepEqual(throttle.consume("203.0.113.1"), {
        isAllowed: false,
        retryAfterSeconds: 6,
    });

    // once the window expires, the address gets a fresh budget
    now += 5_500;
    assert.deepEqual(throttle.consume("203.0.113.1"), {
        isAllowed: true,
        retryAfterSeconds: 0,
    });
}

// =====================================================================================================================
function peekChecksExhaustionWithoutIncrementingCount(): void {
    let now: number = 5_000;
    const throttle: RequestThrottle = new RequestThrottle({
        maximumCount: 1,
        windowMilliseconds: 5_000,
        clock: () => now,
    });

    assert.equal(throttle.peek("198.51.100.7").isAllowed, true);
    assert.equal(throttle.peek("198.51.100.7").isAllowed, true);
    assert.equal(throttle.consume("198.51.100.7").isAllowed, true);
    assert.deepEqual(throttle.peek("198.51.100.7"), {
        isAllowed: false,
        retryAfterSeconds: 5,
    });

    now += 5_000;
    assert.equal(throttle.peek("198.51.100.7").isAllowed, true);
}
