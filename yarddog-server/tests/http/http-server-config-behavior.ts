import { test } from "vitest";
import * as assert from "node:assert/strict";
import { HttpServerConfig } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";

test("the address on this machine contains the host and port", theAddressOnThisMachineIsTheHostAndThePort);
test("a server on every address is reached at loopback", aServerOnEveryAddressIsReachedAtTheLoopbackAddress);

// =====================================================================================================================
function theAddressOnThisMachineIsTheHostAndThePort(): void {
    assert.equal(HttpServerConfig.addressOf("127.0.0.1", 8420), "http://127.0.0.1:8420");
    assert.equal(HttpServerConfig.addressOf("localhost", 9000), "http://localhost:9000");
    assert.equal(HttpServerConfig.addressOf("::1", 9000), "http://[::1]:9000");
}

// =====================================================================================================================
function aServerOnEveryAddressIsReachedAtTheLoopbackAddress(): void {
    assert.equal(HttpServerConfig.addressOf("0.0.0.0", 8420), "http://127.0.0.1:8420");
    assert.equal(HttpServerConfig.addressOf("::", 8420), "http://127.0.0.1:8420");
}
