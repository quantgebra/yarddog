import { test } from "vitest";
import * as assert from "node:assert/strict";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";
import * as net from "node:net";
import type { AddressInfo, Server } from "node:net";
import * as path from "node:path";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { DeployServerConfig } from "@quantgebra/yarddog-server/DeployServerConfig.ts";
import { HttpServerConfig } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";
import { Main } from "@quantgebra/yarddog-server/Main.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

const deployConfig: DeployServerConfig = new DeployServerConfig(
    pathsModule.PLUGINS_DIRECTORY,
    ConfigRepositories.fromDirectory(pathsModule.CONFIG_FIXTURES_DIRECTORY),
    ":memory:",
);

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    await programServesAndShutsDownInOrder();
    await programThatCannotListenClosesTheDeployServer();

    console.log("All main scenarios passed.");
}

// =====================================================================================================================
function httpConfigOn(port: number): HttpServerConfig {
    return new HttpServerConfig("127.0.0.1", port);
}

// =====================================================================================================================
async function programServesAndShutsDownInOrder(): Promise<void> {
    console.log("1. a program serves http once started, and shuts down the http server and then the database, once");

    const program: Main = await Main.create(httpConfigOn(0), deployConfig);

    await program.start();

    const port: number = program.httpServer.listeningPort();
    const response: Response = await fetch(`http://127.0.0.1:${port}/api/health`);

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
        status: "ok",
        version: "1.0.0-dev",
        commit: null,
        builtAt: null,
    });

    await program.shutDown();
    await assert.rejects(fetch(`http://127.0.0.1:${port}/api/health`));
    await assert.rejects(ReleaseRecord.findByProjectAndVersion(
        program.deployServer.entityManager.fork(),
        "project",
        "1.0.0"),
    );

    // a second shut down finds nothing left to do and does not fail
    await program.shutDown();
    console.log("PASS\n");
}

// =====================================================================================================================
async function programThatCannotListenClosesTheDeployServer(): Promise<void> {
    console.log("2. a program whose port is taken fails to start, and does not leave the database open");

    const blocker: Server = net.createServer();

    await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));

    try {
        const takenPort: number = (blocker.address() as AddressInfo).port;
        const program: Main = await Main.create(httpConfigOn(takenPort), deployConfig);

        await assert.rejects(program.start(), /is already in use/);
        await assert.rejects(ReleaseRecord.findByProjectAndVersion(
            program.deployServer.entityManager.fork(),
            "project",
            "1.0.0"),
        );
    }
    finally {
        await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }

    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
