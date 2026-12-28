import type * as http from "node:http";

// =====================================================================================================================
// prefix of webhook endpoints whose raw request bytes are preserved for HMAC signature verification
export const WEBHOOKS_PATH_PREFIX: string = "/api/webhooks/";

// =====================================================================================================================
// weak map from incoming HTTP messages to their unparsed payload bytes, avoiding memory retention after requests end
const RAW_BODY_BY_REQUEST: WeakMap<http.IncomingMessage, Buffer> = new WeakMap<http.IncomingMessage, Buffer>();

// =====================================================================================================================
// records the unparsed body buffer when the incoming request targets a webhook route
export function recordIfWebhook(request: http.IncomingMessage, buffer: Buffer): void {
    const requestUrl: string = request.url ?? "";

    if (requestUrl.startsWith(WEBHOOKS_PATH_PREFIX)) {
        RAW_BODY_BY_REQUEST.set(request, Buffer.from(buffer));
    }
}

// =====================================================================================================================
// returns the raw payload bytes recorded for a webhook request, or an empty buffer when the request carried no body
export function rawBodyOf(request: http.IncomingMessage): Buffer {
    return RAW_BODY_BY_REQUEST.get(request) ?? Buffer.alloc(0);
}
