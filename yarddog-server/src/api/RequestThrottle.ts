import type * as express from "express";

// =====================================================================================================================
// the limits of a request throttle window: how many requests or failures one client address may make in the window
export type RequestThrottleOptions = {
    maximumCount: number;
    windowMilliseconds: number;
    clock?: () => number;
};

// =====================================================================================================================
// how one client address's count in the active window is tracked
type WindowCounter = {
    count: number;
    expiresAt: number;
};

// =====================================================================================================================
// whether a client address is currently allowed through or must wait until its window resets
export type ThrottleDecision = {
    isAllowed: boolean;
    retryAfterSeconds: number;
};

// caps how many tracked client addresses are kept in memory at once so spoofed or distributed floods cannot grow the
// map without bound
const MAXIMUM_TRACKED_ADDRESS_COUNT: number = 10_000;

// =====================================================================================================================
// limits how often one client IP address may hit a sensitive HTTP route (such as invitation links or public webhooks)
// or accumulate failed API-key authentication attempts, evicting expired windows automatically so memory stays bounded
export class RequestThrottle {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // sends a standard JSON 429 response with a Retry-After header
    public static sendJsonRefusal(response: express.Response, retryAfterSeconds: number, message: string): void {
        response
            .status(429)
            .setHeader("Retry-After", String(retryAfterSeconds))
            .json({
                error: "too_many_requests",
                message,
            });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the client address Express resolved for the request (honoring trust proxy when configured)
    private static addressOf(request: express.Request): string {
        return request.ip || request.socket.remoteAddress || "unknown";
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // maximum hits allowed within one window before refusing with 429
    private readonly maximumCount: number;
    // length of each counting window in milliseconds
    private readonly windowMilliseconds: number;
    // clock returning current epoch milliseconds, injectable for deterministic tests
    private readonly clock: () => number;
    // active window counters keyed by client IP address, in insertion order
    private readonly countersByAddress: Map<string, WindowCounter> = new Map();
    // epoch milliseconds when expired entries were last swept
    private lastSweptAt: number = 0;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(options: RequestThrottleOptions) {
        this.maximumCount = options.maximumCount;
        this.windowMilliseconds = options.windowMilliseconds;
        this.clock = options.clock ?? Date.now;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes an Express middleware that counts every matching request and refuses excess ones with onRefused
    public createRequestHandler(
        onRefused: (request: express.Request, response: express.Response, retryAfterSeconds: number) => void,
    ): express.RequestHandler {
        const result: express.RequestHandler = (
            request: express.Request,
            response: express.Response,
            next: express.NextFunction,
        ): void => {
            const decision: ThrottleDecision = this.consume(RequestThrottle.addressOf(request));

            if (decision.isAllowed) {
                next();
            }
            else {
                onRefused(request, response, decision.retryAfterSeconds);
            }
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes an Express middleware that only counts responses ending with the given failure status (such as 401), while
    // immediately refusing requests from an address that has already exceeded the failure ceiling
    public createFailureRequestHandler(failureStatus: number, message: string): express.RequestHandler {
        const result: express.RequestHandler = (
            request: express.Request,
            response: express.Response,
            next: express.NextFunction,
        ): void => {
            const address: string = RequestThrottle.addressOf(request);
            const decision: ThrottleDecision = this.peek(address);

            if (decision.isAllowed) {
                response.on("finish", () => {
                    if (response.statusCode === failureStatus) {
                        this.consume(address);
                    }
                });
                next();
            }
            else {
                RequestThrottle.sendJsonRefusal(response, decision.retryAfterSeconds, message);
            }
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // increments the client address's counter in the current window and says whether it is still within the limit
    public consume(address: string): ThrottleDecision {
        const now: number = this.clock();

        this.sweepExpired(now);

        let counter: WindowCounter | undefined = this.countersByAddress.get(address);

        if (counter === undefined || counter.expiresAt <= now) {
            this.evictOldestIfFull();
            counter = {
                count: 0,
                expiresAt: now + this.windowMilliseconds,
            };
            this.countersByAddress.set(address, counter);
        }

        counter.count += 1;

        const isAllowed: boolean = counter.count <= this.maximumCount;
        const retryAfterSeconds: number = isAllowed ? 0 : Math.max(1, Math.ceil((counter.expiresAt - now) / 1000));
        const result: ThrottleDecision = {
            isAllowed,
            retryAfterSeconds,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // checks whether the client address has already exhausted its current window without consuming another slot
    public peek(address: string): ThrottleDecision {
        const now: number = this.clock();

        this.sweepExpired(now);

        const counter: WindowCounter | undefined = this.countersByAddress.get(address);
        const isActiveWindow: boolean = counter !== undefined && counter.expiresAt > now;
        const isExhausted: boolean = isActiveWindow && (counter as WindowCounter).count >= this.maximumCount;
        let isAllowed: boolean = true;
        let retryAfterSeconds: number = 0;

        if (isExhausted) {
            isAllowed = false;
            retryAfterSeconds = Math.max(1, Math.ceil(((counter as WindowCounter).expiresAt - now) / 1000));
        }

        const result: ThrottleDecision = {
            isAllowed,
            retryAfterSeconds,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // removes expired counters once per window interval so inactive addresses do not accumulate
    private sweepExpired(now: number): void {
        const isSweepDue: boolean = now - this.lastSweptAt >= this.windowMilliseconds;

        if (isSweepDue) {
            this.lastSweptAt = now;

            for (const [address, counter] of this.countersByAddress.entries()) {
                if (counter.expiresAt <= now) {
                    this.countersByAddress.delete(address);
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // drops the oldest tracked address if the map reached MAXIMUM_TRACKED_ADDRESS_COUNT inside a single window
    private evictOldestIfFull(): void {
        if (this.countersByAddress.size >= MAXIMUM_TRACKED_ADDRESS_COUNT) {
            for (const [address, counter] of this.countersByAddress.entries()) {
                if (counter.expiresAt <= this.clock()) {
                    this.countersByAddress.delete(address);
                }
            }

            if (this.countersByAddress.size >= MAXIMUM_TRACKED_ADDRESS_COUNT) {
                const oldestKey: string | undefined = this.countersByAddress.keys().next().value;

                if (oldestKey !== undefined) {
                    this.countersByAddress.delete(oldestKey);
                }
            }
        }
    }
}
