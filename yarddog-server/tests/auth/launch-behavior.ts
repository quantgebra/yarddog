import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import * as authServersModule from "../support/AuthServers.ts";
import type { AuthenticatedServer } from "../support/AuthServers.ts";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import type { Answer, JsonAnswer } from "../support/TestBrowser.ts";
import { TestBrowser } from "../support/TestBrowser.ts";
import * as configRepositoryChangesModule from "@quantgebra/yarddog-server/tests/support/ConfigRepositoryChanges.ts";

const PASSWORD: string = "correct horse battery staple";

// =====================================================================================================================
// the way the target of the fixture configuration is made to behave: it does nothing, and can be made to wait, which
// shows deployments that are waiting or going on
type Gate = {
    close: () => void;
    open: () => void;
};

// =====================================================================================================================
// the parts of a release that the scenarios read from the api
type ReleaseBody = {
    id: string;
    version: string;
    createdBy: { name: string };
    config: {
        hash: string;
        origins: ConfigOriginBody[] | null;
    };
    packages: unknown[];
};

// =====================================================================================================================
// where the configuration was read from, as the api tells it
type ConfigOriginBody = {
    repository: string;
    type: string;
    location: string;
    path: string;
    ref: string;
    commit: string;
};

// =====================================================================================================================
// the parts of a deployment that the scenarios read from the api
type DeploymentBody = {
    id: string;
    status: string;
    requestedBy: { name: string };
    note: string;
    source: string;
    config: {
        hash: string | null;
        areCurrentFiles: boolean;
        origins: ConfigOriginBody[] | null;
    };
    environmentHash: string | null;
};

// =====================================================================================================================
type World = {
    server: AuthenticatedServer;
    gate: Gate;
    dev: TestBrowser;
    ops: TestBrowser;
    viewer: TestBrowser;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    // the fixture environment Prod gets its token from a secret of the server, and the fixture package repository logs
    // in with a credential of its own
    const credentials: string = await fs.mkdtemp(path.join(os.tmpdir(), "launch-credentials-"));

    await fs.writeFile(path.join(credentials, "fixture-token.json"), JSON.stringify({ value: "test-token" }));
    await fs.writeFile(
        path.join(credentials, "artifacts.json"),
        JSON.stringify({
            userName: "user",
            password: "password",
        }),
    );

    const server: AuthenticatedServer = await authServersModule.startAuthenticatedServer(
        {
            rules: [
                {
                    role: "global-viewers",
                    grants: [{ permission: "view" }],
                },
                {
                    role: "devs",
                    grants: [
                        { permission: "deploy" },
                        {
                            permission: "deploy-to",
                            subject: fixtureIdsModule.DEV_ENVIRONMENT_ID,
                            subjectKind: "environment",
                        },
                    ],
                },
                {
                    role: "ops",
                    grants: [{ permission: "deploy" }, { permission: "deploy-to" }],
                },
                {
                    role: "administrators",
                    grants: [{ permission: "admin" }],
                },
            ],
        },
        "127.0.0.1",
        null,
        null,
        credentials,
    );

    try {
        const world: World = await prepare(server);

        await releaseFormOffersVersionsAndMakesAReleaseOnlyForThoseWhoMay(world);
        await aReleaseIsNeverMadeTwiceAndItsVersionsAreCheckedWhenItIsDeployed(world);
        await deployingFromTheReleasePageStartsAtOnceAndGoesOnInTheBackground(world);
        await thePipelineAndTheEnvironmentsOfThePersonDecideWhereAReleaseGoes(world);
        await jsonApiMakesReleasesAndStartsDeployments(world);
    }
    finally {
        await server.stop();
        await fs.rm(credentials, {
            recursive: true,
            force: true,
        });
    }

    console.log("All launch scenarios passed.");
}

// =====================================================================================================================
// makes the fixture configuration's package repository list versions and its web target do nothing, and logs in the
// people that the scenarios use
async function prepare(server: AuthenticatedServer): Promise<World> {
    const repository: PackageRepository | undefined = server.deployServer.packageRepositories.all()[0];
    const targets: Target[] = server.deployServer.automationServer.targets.all();
    const state: { wait: Promise<void>; open: () => void } = {
        wait: Promise.resolve(),
        open: () => { },
    };

    if (repository === undefined || targets.length === 0) {
        throw new Error("the fixture configuration lacks a package repository or targets");
    }

    repository.packageVersions = async (): Promise<string[]> => ["1.0.0", "1.1.0", "2.0.0"];

    // commands do nothing, but wait for the scenario to let them end, whatever type of target they are run on
    for (const type of ["ssh"]) {
        server.deployServer.automationServer.processRunner.executors.register(
            type,
            {
                run: async (): Promise<void> => {
                    await state.wait;
                },
            },
        );
    }

    await authServersModule.createLocalUser(server, "dev", ["devs"], PASSWORD);
    await authServersModule.createLocalUser(server, "ops", ["ops"], PASSWORD);
    await authServersModule.createLocalUser(server, "viewer", ["global-viewers"], PASSWORD);

    const browsers: TestBrowser[] = [];

    for (const name of ["dev", "ops", "viewer"]) {
        const browser: TestBrowser = new TestBrowser(server.baseUrl);

        assert.equal((await browser.login(name, PASSWORD)).status, 303);
        browser.useApiKey(await authServersModule.createApiKey(server, name));
        browsers.push(browser);
    }

    return {
        server,
        gate: {
            close: () => {
                state.wait = new Promise<void>((resolve) => {
                    state.open = resolve;
                });
            },
            open: () => state.open(),
        },
        dev: browsers[0] as TestBrowser,
        ops: browsers[1] as TestBrowser,
        viewer: browsers[2] as TestBrowser,
    };
}

// =====================================================================================================================
// the id of the release that a page led to, from the address it redirected to
function releaseIdOf(answer: Answer): string {
    return /^\/releases\/([0-9a-f-]{36})$/.exec(answer.location ?? "")?.[1] ?? "";
}

// =====================================================================================================================
// the form that makes a release
function releaseForm(token: string, version: string, appVersion: string, note: string = ""): Record<string, string> {
    return {
        _csrf: token,
        projectId: fixtureIdsModule.FIXTURE_PROJECT_ID,
        version,
        "package.app": appVersion,
        note,
    };
}

// =====================================================================================================================
// waits until a deployment has the status, which it reaches in the background
async function waitForStatus(browser: TestBrowser, deploymentId: string, status: string): Promise<void> {
    let foundText: string = "";

    for (let attempt = 0; attempt < 300 && foundText !== status; attempt++) {
        const answer: Answer = await browser.get(`/api/deployments/${deploymentId}`);

        foundText = String((JSON.parse(answer.text) as { status?: string }).status);

        if (foundText !== status) {
            await new Promise<void>((resolve) => setTimeout(resolve, 20));
        }
    }

    const detail: Answer = await browser.get(`/api/deployments/${deploymentId}`);

    assert.equal(foundText, status, detail.text);
}

// =====================================================================================================================
async function releaseFormOffersVersionsAndMakesAReleaseOnlyForThoseWhoMay(world: World): Promise<void> {
    console.log("1. the release form offers the versions, the latest chosen, and only some may use it");

    const projectId: string = fixtureIdsModule.FIXTURE_PROJECT_ID;
    const form: Answer = await world.dev.get(`/releases/new?projectId=${projectId}`);

    assert.equal(form.status, 200);
    assert.match(form.text, /<h1>Make a release<\/h1>/);
    assert.match(form.text, /name="package\.app"/);
    assert.match(form.text, /<option value="2\.0\.0" selected>2\.0\.0 \(latest\)<\/option>/);
    assert.ok(form.text.indexOf('value="2.0.0"') < form.text.indexOf('value="1.1.0"'));
    assert.ok(form.text.indexOf('value="1.1.0"') < form.text.indexOf('value="1.0.0"'));

    // without a project it offers the projects, and the person who only looks is refused
    assert.match((await world.dev.get("/releases/new")).text, /Fixture Project/);
    assert.equal((await world.viewer.get(`/releases/new?projectId=${projectId}`)).status, 403);
    assert.equal((await world.dev.get("/releases/new?projectId=no-such-project")).status, 404);

    const token: string = await world.dev.csrfToken("/releases/new");
    const madeAnswer: Answer = await world.dev.post(
        "/releases",
        releaseForm(token, "spring", "1.1.0", "the spring release"),
    );
    const releaseId: string = releaseIdOf(madeAnswer);

    assert.equal(madeAnswer.status, 303);
    assert.ok(releaseId.length === 36, String(madeAnswer.location));

    const page: Answer = await world.dev.get(`/releases/${releaseId}`);

    assert.match(page.text, /<h1>Release spring<\/h1>/);
    assert.match(
        page.text,
        /<td>\s*1\.1\.0\s*(?:<a class="ext-link" href="https:\/\/packrat\.invalid\/nuget-ui\/package\/fixture-package\?version=1\.1\.0"[^>]*>&#8599;<\/a>\s*)?<\/td>/,
    );
    assert.match(page.text, /by dev/);
    assert.match(page.text, /the spring release/);

    // the page keeps the files that the release runs with in a closed disclosure, and the api has the same hashes
    assert.match(page.text, /<summary>\s*Configuration &amp; source/);
    assert.match(page.text, /data-key="release-packages"/);
    assert.match(page.text, /data-key="release-deployments"/);
    assert.match(page.text, /data-key="release-configuration"/);
    assert.doesNotMatch(page.text, /release-hero-progress/);
    assert.match(page.text, /fixture-project\.project\.json/);

    const configuredRelease: { config: { hash: string; files: { path: string }[] } } =
        JSON.parse((await world.dev.get(`/api/releases/${releaseId}`)).text);

    assert.match(configuredRelease.config.hash, /^[0-9a-f]{64}$/);
    assert.ok(configuredRelease.config.files.some((file) => file.path.endsWith("deploy.process.json")));
    assert.match((await world.dev.get("/releases")).text, new RegExp(`href="/releases/${releaseId}">spring</a>`));
    assert.match((await world.dev.get(`/projects/${projectId}`)).text, new RegExp(`href="/releases/${releaseId}"`));

    // the person who only looks sees the release but cannot make one, and the form is refused without the secret
    assert.equal((await world.viewer.get(`/releases/${releaseId}`)).status, 200);
    assert.doesNotMatch((await world.viewer.get("/releases")).text, /Make a release/);
    const viewerToken: string = await world.viewer.csrfToken("/account");
    const viewerForm: Record<string, string> = releaseForm(viewerToken, "x", "1.0.0");

    assert.equal((await world.viewer.post("/releases", viewerForm)).status, 403);
    assert.equal((await world.dev.post("/releases", { ...releaseForm("wrong", "y", "1.0.0") })).status, 403);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aReleaseIsNeverMadeTwiceAndItsVersionsAreCheckedWhenItIsDeployed(world: World): Promise<void> {
    console.log("2. a release that exists is refused with a link to it; a missing version fails its deployment");

    const token: string = await world.dev.csrfToken("/releases/new");
    const answerAgain: Answer = await world.dev.post("/releases", releaseForm(token, "spring", "1.0.0"));
    const missingAnswer: Answer = await world.dev.post("/releases", releaseForm(token, "summer", "9.9.9"));
    const unnamedAnswer: Answer = await world.dev.post("/releases", releaseForm(token, "autumn", ""));
    const emptyAnswer: Answer = await world.dev.post("/releases", releaseForm(token, "", "2.0.0"));

    assert.equal(answerAgain.status, 409);
    assert.match(answerAgain.text, /already has a release spring/);
    assert.match(answerAgain.text, /Open the release that there is/);
    assert.match(answerAgain.text, /<option value="1\.0\.0" selected>/);
    assert.equal(unnamedAnswer.status, 400);
    assert.match(unnamedAnswer.text, /Name the version of every package of the release; none is named for app\./);

    // a version that the package repository has not is not asked about when the release is made, and fails the
    // deployment before its steps
    assert.equal(missingAnswer.status, 303);

    const missingId: string = String(missingAnswer.location).replace("/releases/", "");
    const startedAnswer: Answer = await world.dev.post(`/releases/${missingId}/deployments`, {
        _csrf: token,
        environmentId: fixtureIdsModule.DEV_ENVIRONMENT_ID,
    });
    const deploymentId: string = String(startedAnswer.location).replace("/deployments/", "");

    await waitForStatus(world.dev, deploymentId, "failure");

    const failedAnswer: Answer = await world.dev.get(`/api/deployments/${deploymentId}`);

    assert.match(failedAnswer.text, /has no version \\"9\.9\.9\\" of the package \\"fixture-package\\" \(app\)/);

    // without a release version the first package's version is used, which is a release of its own
    assert.equal(emptyAnswer.status, 303);
    assert.match((await world.dev.get(String(emptyAnswer.location))).text, /<h1>Release 2\.0\.0<\/h1>/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function deployingFromTheReleasePageStartsAtOnceAndGoesOnInTheBackground(world: World): Promise<void> {
    console.log("3. deploying from the release page returns at once, shows who asked, and goes on in the background");

    const token: string = await world.dev.csrfToken("/releases/new");
    const releaseId: string = releaseIdOf(await world.dev.post("/releases", releaseForm(token, "autumn", "1.0.0")));
    const page: Answer = await world.dev.get(`/releases/${releaseId}`);
    const deployPage: Answer = await world.dev.get(`/releases/${releaseId}/deploy`);

    // the release page shows pipeline status and links to the dedicated deploy page without an inline deploy form
    assert.match(page.text, /waits for a successful deployment to dev/);
    assert.match(page.text, /class="next-step"/);
    assert.match(page.text, /Deploy to Dev/);
    assert.match(page.text, new RegExp(`href="/releases/${releaseId}/deploy\\?environmentId=`));
    assert.doesNotMatch(page.text, /<form method="post" action="\/releases\/[^"]+\/deployments"/);
    assert.doesNotMatch(page.text, /The project's files have changed since/);

    // the dedicated deploy page offers Dev to dev (not Prod) and exposes the override controls
    assert.equal(deployPage.status, 200);
    assert.match(deployPage.text, /<option value="e0000000-0000-4000-8000-000000000001" selected>Dev<\/option>/);
    assert.doesNotMatch(deployPage.text, /<option value="e0000000-0000-4000-8000-000000000003"/);
    assert.match(deployPage.text, /name="isCurrentConfig"/);

    world.gate.close();

    const startedAnswer: Answer = await world.dev.post(`/releases/${releaseId}/deployments`, {
        _csrf: token,
        environmentId: fixtureIdsModule.DEV_ENVIRONMENT_ID,
        note: "first try",
    });
    const deploymentId: string = /^\/deployments\/([0-9a-f-]{36})$/.exec(startedAnswer.location ?? "")?.[1] ?? "";

    assert.equal(startedAnswer.status, 303);
    assert.ok(deploymentId.length === 36);

    // the page answered while the deployment is going on, and says who asked and why
    await waitForStatus(world.dev, deploymentId, "running");

    const goingAnswer: Answer = await world.dev.get(`/deployments/${deploymentId}`);

    assert.match(goingAnswer.text, /<strong>Deployment in progress<\/strong>/);
    assert.match(goingAnswer.text, /data-step-tab="command"/);
    assert.match(goingAnswer.text, /data-step-panel="output"[\s\S]*data-step-panel="command"/);
    assert.match(goingAnswer.text, /dev <span class="muted">through ui<\/span>/);
    assert.match(goingAnswer.text, /first try/);
    assert.match(goingAnswer.text, /<dt>Project files<\/dt>\s*<dd>\s*<code>[0-9a-f]{64}<\/code>/);
    assert.match(goingAnswer.text, /<dt>Environment files<\/dt>\s*<dd>\s*<code>[0-9a-f]{64}<\/code>/);
    assert.match(goingAnswer.text, new RegExp(`<a href="/releases/${releaseId}">autumn</a>`));
    assert.match(goingAnswer.text, /data-live="true"/);

    // a second deployment of the same release to the same environment waits for its turn
    const secondAnswer: Answer = await world.dev.post(`/releases/${releaseId}/deployments`, {
        _csrf: token,
        environmentId: fixtureIdsModule.DEV_ENVIRONMENT_ID,
    });
    const secondId: string = /^\/deployments\/([0-9a-f-]{36})$/.exec(secondAnswer.location ?? "")?.[1] ?? "";

    await waitForStatus(world.dev, secondId, "queued");
    assert.match((await world.dev.get("/deployments?status=queued")).text, new RegExp(`/deployments/${secondId}`));

    world.gate.open();
    await waitForStatus(world.dev, deploymentId, "success");
    await waitForStatus(world.dev, secondId, "success");

    const doneAnswer: Answer = await world.dev.get(`/releases/${releaseId}`);

    assert.match(
        doneAnswer.text,
        /Stage open[\s\S]*Stage open/,
    );
    assert.match(doneAnswer.text, new RegExp(`href="/deployments/${secondId}">View deployment</a>`));
    assert.match(doneAnswer.text, /<summary>Deployment history <span class="release-details-count">2 total<\/span>/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function thePipelineAndTheEnvironmentsOfThePersonDecideWhereAReleaseGoes(world: World): Promise<void> {
    console.log("4. the pipeline and the person's rights decide where a release goes, and out of order needs a reason");

    const devToken: string = await world.dev.csrfToken("/releases/new");
    const opsToken: string = await world.ops.csrfToken("/releases/new");
    const freshReleaseId: string = releaseIdOf(
        await world.ops.post("/releases", releaseForm(opsToken, "winter", "1.0.0")),
    );
    const prod: string = fixtureIdsModule.PROD_ENVIRONMENT_ID;
    const toProd: (browser: TestBrowser, token: string, extra?: Record<string, string>) => Promise<Answer> =
        async (browser: TestBrowser, token: string, extra: Record<string, string> = {}) =>
            browser.post(`/releases/${freshReleaseId}/deployments`, {
                _csrf: token,
                environmentId: prod,
                ...extra,
            });

    // the person who may only deploy to Dev is refused Prod, whatever the pipeline says
    const forbiddenAnswer: Answer = await toProd(world.dev, devToken);

    assert.equal(forbiddenAnswer.status, 403);
    assert.match(forbiddenAnswer.text, /You may not deploy to the environment &quot;Prod&quot;/);

    // the person who may deploy anywhere is refused too: the release has not succeeded in dev, and the page says why
    const refusedAnswer: Answer = await toProd(world.ops, opsToken);

    assert.equal(refusedAnswer.status, 422);
    assert.match(refusedAnswer.text, /cannot be deployed to &quot;Prod&quot; yet: no path of successful deployments/);

    // out of order needs a reason, and with one it goes ahead and says so
    const noReason: Answer = await toProd(world.ops, opsToken, { isOutOfOrder: "on", note: "   " });

    assert.equal(noReason.status, 400);
    assert.match(noReason.text, /A reason is needed to deploy a release out of order\./);

    const forcedAnswer: Answer = await toProd(
        world.ops,
        opsToken,
        { isOutOfOrder: "on", note: "the customer is waiting" },
    );
    const forcedId: string = /^\/deployments\/([0-9a-f-]{36})$/.exec(forcedAnswer.location ?? "")?.[1] ?? "";

    assert.equal(forcedAnswer.status, 303);
    await waitForStatus(world.ops, forcedId, "success");

    const detail: Answer = await world.ops.get(`/deployments/${forcedId}`);

    assert.match(detail.text, /the customer is waiting/);
    assert.match(detail.text, /yes, the pipeline did not allow it yet/);

    // an environment that does not exist, and a release that does not exist, are not found
    assert.equal((await toProd(world.ops, opsToken, { environmentId: "no-such-environment" })).status, 400);
    const noRelease: Answer = await world.ops.post(
        "/releases/no-such-release/deployments",
        {
            _csrf: opsToken,
            environmentId: prod,
        },
    );

    assert.equal(noRelease.status, 404);

    // the person who only looks is not offered the form, and is refused if they send it anyway
    const viewerPage: Answer = await world.viewer.get(`/releases/${freshReleaseId}`);

    assert.match(viewerPage.text, /You may not deploy this release to any environment\./);
    assert.equal((await toProd(world.viewer, await world.viewer.csrfToken("/account"))).status, 403);
    console.log("PASS\n");
}

// =====================================================================================================================
async function jsonApiMakesReleasesAndStartsDeployments(world: World): Promise<void> {
    console.log("5. the api makes releases and starts deployments from json, and answers refusals with their kind");

    const project: string = fixtureIdsModule.FIXTURE_PROJECT_ID;
    const send: (path: string, body: unknown) => Promise<JsonAnswer> =
        async (path: string, body: unknown) => world.ops.json("POST", path, body);
    const createdJsonAnswer: JsonAnswer = await send(
        "/api/releases",
        {
            projectId: project,
            version: "api-1",
            packageVersions: { app: "1.1.0" },
            note: "from a script",
        },
    );
    const release: ReleaseBody = createdJsonAnswer.body as ReleaseBody;

    assert.equal(createdJsonAnswer.status, 201);
    assert.equal(createdJsonAnswer.location, `/api/releases/${release.id}`);
    assert.equal(release.version, "api-1");
    assert.equal(release.createdBy.name, "ops");
    assert.deepEqual(release.packages, [{ alias: "app", name: "fixture-package", version: "1.1.0" }]);

    // the release says which config repositories the configuration was read from, which here is one folder
    const [repository] = await configRepositoryChangesModule.list(world.server.deployServer);
    const origins: ConfigOriginBody[] = [
        {
            repository: repository?.name ?? "",
            type: "directory",
            location: repository?.location ?? "",
            path: repository?.path ?? "",
            ref: "",
            commit: "",
        },
    ];

    assert.deepEqual(release.config.origins, origins);
    const jsonAnswerAgain: JsonAnswer = await world.ops.json("GET", `/api/releases/${release.id}`, undefined);

    assert.deepEqual((jsonAnswerAgain.body as ReleaseBody).config.origins, origins);

    const releasePage: Answer = await world.ops.get(`/releases/${release.id}`);

    assert.match(releasePage.text, /Read from:/);
    assert.ok(releasePage.text.includes(`<strong>${repository?.name}</strong>`));
    assert.match(releasePage.text, /a folder, /);

    // the same version again is a clash that names the release, and the other mistakes are told apart
    const clash: JsonAnswer = await send(
        "/api/releases",
        {
            projectId: project,
            version: "api-1",
            packageVersions: { app: "1.0.0" },
        },
    );
    const unnamedVersion: JsonAnswer = await send("/api/releases", { projectId: project, version: "api-2" });
    const wrongJsonAnswer: JsonAnswer = await send("/api/releases", { version: 3 });
    const noProject: JsonAnswer = await send("/api/releases", { projectId: "no-such-project" });

    assert.equal(clash.status, 409);
    assert.equal((clash.body as { releaseId: string }).releaseId, release.id);
    assert.equal(unnamedVersion.status, 400);
    assert.equal(wrongJsonAnswer.status, 400);
    assert.equal(noProject.status, 404);

    // the project's current files can be asked for, with a reason, and the record says so
    const noReason: JsonAnswer = await send(
        "/api/deployments",
        {
            releaseId: release.id,
            environmentId: fixtureIdsModule.DEV_ENVIRONMENT_ID,
            shouldUseCurrentConfig: true,
        },
    );
    const withReason: JsonAnswer = await send(
        "/api/deployments",
        {
            releaseId: release.id,
            environmentId: fixtureIdsModule.DEV_ENVIRONMENT_ID,
            shouldUseCurrentConfig: true,
            note: "testing the current files",
        },
    );
    const asCurrent: DeploymentBody = withReason.body as DeploymentBody;

    assert.equal(noReason.status, 400);
    assert.match((noReason.body as { message: string }).message, /A reason is needed to deploy with the current/);
    assert.equal(withReason.status, 202);
    assert.equal(asCurrent.config.areCurrentFiles, true);
    assert.match(asCurrent.config.hash ?? "", /^[0-9a-f]{64}$/);
    // the files did not change since the release was made, so the current files are the same snapshot
    assert.equal(asCurrent.config.hash, release.config.hash);
    assert.match(asCurrent.environmentHash ?? "", /^[0-9a-f]{64}$/);

    // the deployment says the same about the configuration that its environment and targets came from
    assert.deepEqual(asCurrent.config.origins, origins);

    const deploymentPage: Answer = await world.ops.get(`/deployments/${asCurrent.id}`);

    assert.match(deploymentPage.text, /Config read from/);
    assert.ok(deploymentPage.text.includes(`<strong>${repository?.name}</strong>`));
    await waitForStatus(world.ops, asCurrent.id, "success");

    // a deployment is accepted at once, with its record, and the record is read with GET
    const acceptedJsonAnswer: JsonAnswer = await send(
        "/api/deployments",
        {
            releaseId: release.id,
            environmentId: fixtureIdsModule.DEV_ENVIRONMENT_ID,
            note: "api deployment",
        },
    );
    const deployment: DeploymentBody = acceptedJsonAnswer.body as DeploymentBody;

    assert.equal(acceptedJsonAnswer.status, 202);
    assert.equal(acceptedJsonAnswer.location, `/api/deployments/${deployment.id}`);
    assert.ok(["queued", "running", "success"].includes(deployment.status));
    assert.equal(deployment.requestedBy.name, "ops");
    assert.equal(deployment.note, "api deployment");
    assert.equal(deployment.source, "api");
    await waitForStatus(world.ops, deployment.id, "success");

    // what the pipeline does not allow is refused, and so is what the person may not do
    const refusedJsonAnswer: JsonAnswer = await send(
        "/api/deployments",
        {
            releaseId: release.id,
            environmentId: fixtureIdsModule.PROD_ENVIRONMENT_ID,
            isOutOfOrderAllowed: true,
        },
    );
    const forbiddenJsonAnswer: JsonAnswer = await world.viewer.json(
        "POST",
        "/api/deployments",
        {
            releaseId: release.id,
            environmentId: fixtureIdsModule.DEV_ENVIRONMENT_ID,
        },
    );

    assert.equal(refusedJsonAnswer.status, 400);
    assert.equal((refusedJsonAnswer.body as { error: string }).error, "invalid_request");
    assert.equal(forbiddenJsonAnswer.status, 403);
    assert.equal((forbiddenJsonAnswer.body as { error: string }).error, "forbidden");

    // the api needs a key and a json body, but no csrf secret of a login
    const stranger: TestBrowser = new TestBrowser(world.server.baseUrl);
    const evilHeaders: Record<string, string> = { origin: "https://evil.example" };

    assert.equal((await stranger.json("POST", "/api/releases", { projectId: "x" })).status, 401);
    assert.equal((await world.ops.json("POST", "/api/releases", { projectId: "x" })).status, 404);
    assert.equal((await world.ops.json("POST", "/api/releases", "{not json")).status, 400);
    assert.equal((await world.ops.json("POST", "/api/releases", { projectId: "x" }, evilHeaders)).status, 403);

    // the releases and the deployments of a release are read
    const readAnswer: Answer = await world.ops.get(`/api/releases/${release.id}`);
    const listedAnswer: Answer = await world.ops.get(`/api/releases?projectId=${project}&limit=2`);

    assert.equal((JSON.parse(readAnswer.text) as { deployments: unknown[] }).deployments.length, 2);
    assert.equal((JSON.parse(listedAnswer.text) as { releases: unknown[] }).releases.length, 2);
    assert.equal((await world.ops.get("/api/releases/no-such-release")).status, 404);
    assert.equal((await world.ops.get("/api/releases?limit=0")).status, 400);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
