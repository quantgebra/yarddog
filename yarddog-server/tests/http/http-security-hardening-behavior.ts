import { test } from "vitest";
import * as assert from "node:assert/strict";
import { RoleRecord } from "@quantgebra/barnowl-rbac/RoleRecord.js";
import type { HttpThrottleSettings } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";
import * as authServersModule from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import type { AuthenticatedServer } from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import { TestBrowser } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";
import type { Answer } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";

const PASSWORD: string = "a-valid-test-password-123";

test(
    "every response carries security headers and UI pages load theme-init.js without inline scripts",
    responsesCarrySecurityHeadersAndExternalThemeScript,
);
test(
    "path-segment boundaries keep /api-docs out of /api and pre-parse API key checks reject unauthenticated bodies",
    pathBoundariesBodyLimitsAndPreParseApiAuthHold,
);
test(
    "throttling ignores forged X-Forwarded-For by default and isolates client IPs when trustProxy is enabled",
    requestThrottlingHonorsTrustProxySetting,
);

// =====================================================================================================================
async function responsesCarrySecurityHeadersAndExternalThemeScript(): Promise<void> {
    const server: AuthenticatedServer = await authServersModule.startAuthenticatedServer({});

    try {
        const healthResponse: Response = await fetch(`${server.baseUrl}/api/health`);
        const loginResponse: Response = await fetch(`${server.baseUrl}/login`);
        const themeScriptResponse: Response = await fetch(`${server.baseUrl}/theme-init.js`);
        const loginHtml: string = await loginResponse.text();
        const themeScriptText: string = await themeScriptResponse.text();

        for (const response of [healthResponse, loginResponse, themeScriptResponse]) {
            assert.equal(response.headers.get("x-powered-by"), null);
            assert.equal(response.headers.get("x-content-type-options"), "nosniff");
            assert.equal(response.headers.get("x-frame-options"), "DENY");
            // must be "same-origin" rather than "no-referrer": under the W3C Fetch Standard, "no-referrer" causes
            // browsers to serialize Origin: null on same-origin <form method="post"> navigations, breaking CSRF Origin
            // checks in LoginSessionGate
            assert.equal(response.headers.get("referrer-policy"), "same-origin");

            const csp: string = response.headers.get("content-security-policy") ?? "";

            assert.match(csp, /default-src 'self'/);
            assert.match(csp, /script-src 'self'(?:;|$)/);
            assert.match(csp, /frame-ancestors 'none'/);
            assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
        }

        assert.equal(loginResponse.status, 200);
        assert.match(loginHtml, /<script src="\/theme-init\.js"><\/script>/);
        assert.doesNotMatch(loginHtml, /<script>\s*try/);
        assert.equal(themeScriptResponse.status, 200);
        assert.match(themeScriptText, /yarddog-theme/);
    }
    finally {
        await server.stop();
    }
}

// =====================================================================================================================
async function pathBoundariesBodyLimitsAndPreParseApiAuthHold(): Promise<void> {
    const server: AuthenticatedServer = await authServersModule.startAuthenticatedServer({});

    try {
        await authServersModule.createLocalUser(server, "root", [RoleRecord.ADMINISTRATORS], PASSWORD);

        const apiKey: string = await authServersModule.createApiKey(server, "root");
        const unauthenticatedBrowser: TestBrowser = new TestBrowser(server.baseUrl);
        const loggedInBrowser: TestBrowser = new TestBrowser(server.baseUrl);

        // /api-docs shares a character prefix with /api, not a path segment, so it uses the UI login gate and HTML 404
        const unauthenticatedApiDocs: Answer = await unauthenticatedBrowser.get("/api-docs");

        assert.equal(unauthenticatedApiDocs.status, 303);
        assert.equal(unauthenticatedApiDocs.location, "/login?next=%2Fapi-docs");

        await loggedInBrowser.login("root", PASSWORD);

        const authenticatedApiDocs: Answer = await loggedInBrowser.get("/api-docs");

        assert.equal(authenticatedApiDocs.status, 404);
        assert.match(authenticatedApiDocs.text, /<!doctype html>/i);

        // unauthenticated POST /api/releases with invalid JSON is rejected 401 before express.json() parses the body
        const unauthenticatedMalformedJson: Response = await fetch(
            `${server.baseUrl}/api/releases`,
            {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                },
                body: "{not-valid-json",
            },
        );

        assert.equal(unauthenticatedMalformedJson.status, 401);
        assert.deepEqual(await unauthenticatedMalformedJson.json(), { error: "unauthenticated" });

        // once authenticated with a valid API key, invalid JSON reaches express.json() and returns 400 bad_request
        const authenticatedMalformedJson: Response = await fetch(
            `${server.baseUrl}/api/releases`,
            {
                method: "POST",
                headers: {
                    authorization: `Bearer ${apiKey}`,
                    "content-type": "application/json",
                },
                body: "{not-valid-json",
            },
        );

        assert.equal(authenticatedMalformedJson.status, 400);
        assert.deepEqual(await authenticatedMalformedJson.json(), { error: "bad_request" });

        // JSON payloads larger than 1 MiB are rejected with 413 payload_too_large
        const oversizedNote: string = "x".repeat(1_100_000);
        const oversizedResponse: Response = await fetch(
            `${server.baseUrl}/api/releases`,
            {
                method: "POST",
                headers: {
                    authorization: `Bearer ${apiKey}`,
                    "content-type": "application/json",
                },
                body: JSON.stringify({
                    projectId: "x",
                    note: oversizedNote,
                }),
            },
        );

        assert.equal(oversizedResponse.status, 413);
        assert.deepEqual(await oversizedResponse.json(), { error: "payload_too_large" });
    }
    finally {
        await server.stop();
    }
}

// =====================================================================================================================
async function requestThrottlingHonorsTrustProxySetting(): Promise<void> {
    const tightLimits: HttpThrottleSettings = {
        webhookMaximumCount: 2,
        inviteMaximumCount: 2,
        failedApiAuthMaximumCount: 2,
        windowMilliseconds: 60_000,
    };
    const untrustedServer: AuthenticatedServer = await authServersModule.startAuthenticatedServer({
        trustProxy: false,
        throttleSettings: tightLimits,
    });

    try {
        await authServersModule.createLocalUser(untrustedServer, "root", [RoleRecord.ADMINISTRATORS], PASSWORD);

        const apiKey: string = await authServersModule.createApiKey(untrustedServer, "root");

        // valid API key calls do not consume failed-auth slots
        for (let attempt: number = 0; attempt < 4; attempt += 1) {
            const okResponse: Response = await fetch(`${untrustedServer.baseUrl}/api/projects`, {
                headers: { authorization: `Bearer ${apiKey}` },
            });

            assert.equal(okResponse.status, 200);
        }

        // with trustProxy=false, rotating X-Forwarded-For cannot evade failed API-key throttling
        const firstFail: Response = await fetch(`${untrustedServer.baseUrl}/api/projects`, {
            headers: { "x-forwarded-for": "198.51.100.1" },
        });
        const secondFail: Response = await fetch(`${untrustedServer.baseUrl}/api/projects`, {
            headers: { "x-forwarded-for": "198.51.100.2" },
        });
        const throttledFail: Response = await fetch(`${untrustedServer.baseUrl}/api/projects`, {
            headers: { "x-forwarded-for": "198.51.100.3" },
        });

        assert.equal(firstFail.status, 401);
        assert.equal(secondFail.status, 401);
        assert.equal(throttledFail.status, 429);
        assert.ok(Number(throttledFail.headers.get("retry-after") ?? "0") >= 1);

        // invite and webhook routes also enforce their per-IP limits
        assert.equal((await fetch(`${untrustedServer.baseUrl}/invite/fake-1`)).status, 200);
        assert.equal((await fetch(`${untrustedServer.baseUrl}/invite/fake-2`)).status, 200);

        const throttledInvite: Response = await fetch(`${untrustedServer.baseUrl}/invite/fake-3`);

        assert.equal(throttledInvite.status, 429);
        assert.match(await throttledInvite.text(), /Too many requests from this address/);

        assert.equal(
            (await fetch(`${untrustedServer.baseUrl}/api/webhooks/config-repositories/missing`, { method: "POST" }))
                .status,
            404,
        );
        assert.equal(
            (await fetch(`${untrustedServer.baseUrl}/api/webhooks/config-repositories/missing`, { method: "POST" }))
                .status,
            404,
        );

        const throttledWebhook: Response = await fetch(
            `${untrustedServer.baseUrl}/api/webhooks/config-repositories/missing`,
            { method: "POST" },
        );

        assert.equal(throttledWebhook.status, 429);
    }
    finally {
        await untrustedServer.stop();
    }

    // with trustProxy=1, distinct X-Forwarded-For client IPs get independent buckets behind a reverse proxy
    const proxiedServer: AuthenticatedServer = await authServersModule.startAuthenticatedServer({
        trustProxy: 1,
        throttleSettings: tightLimits,
    });

    try {
        await authServersModule.createLocalUser(proxiedServer, "root", [RoleRecord.ADMINISTRATORS], PASSWORD);

        assert.equal(
            (await fetch(`${proxiedServer.baseUrl}/api/projects`, { headers: { "x-forwarded-for": "203.0.113.10" } }))
                .status,
            401,
        );
        assert.equal(
            (await fetch(`${proxiedServer.baseUrl}/api/projects`, { headers: { "x-forwarded-for": "203.0.113.10" } }))
                .status,
            401,
        );
        assert.equal(
            (await fetch(`${proxiedServer.baseUrl}/api/projects`, { headers: { "x-forwarded-for": "203.0.113.10" } }))
                .status,
            429,
        );

        // a different client IP behind the same reverse proxy is unaffected
        assert.equal(
            (await fetch(`${proxiedServer.baseUrl}/api/projects`, { headers: { "x-forwarded-for": "203.0.113.11" } }))
                .status,
            401,
        );
    }
    finally {
        await proxiedServer.stop();
    }
}
