import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { Configuration } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { Environment } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import { CredentialError } from "@quantgebra/yarddog-server/credentials/CredentialError.ts";
import { CredentialService } from "@quantgebra/yarddog-server/credentials/CredentialService.ts";
import type {
    CredentialNeed,
    CredentialsView,
    CredentialView,
    RepositoryCheck,
} from "@quantgebra/yarddog-server/credentials/CredentialService.ts";
import { CredentialStore } from "@quantgebra/yarddog-runtime/credentials/CredentialStore.ts";
import { Database } from "@quantgebra/yarddog-server/Database.ts";
import { LiveConfiguration } from "@quantgebra/yarddog-server/LiveConfiguration.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import {
    NugetPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/nuget/NugetPackageRepository.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

// =====================================================================================================================
// what the scenarios work with: the credentials in a folder, the configuration in use with two package repositories
// that log in (one on this machine that answers as a test says), and the service
type World = {
    folder: string;
    credentialStore: CredentialStore;
    liveConfiguration: LiveConfiguration;
    credentialService: CredentialService;
    answer: { status: number };
    askedUrls: string[];
    configFolder: string;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const folder: string = await fs.mkdtemp(path.join(os.tmpdir(), "credential-service-test-"));
    const database: Database = await Database.open(":memory:");
    const answer: { status: number } = { status: 200 };
    const askedUrls: string[] = [];
    const server: http.Server = http.createServer((request, response) => {
        askedUrls.push(`${request.url} ${request.headers.authorization ?? ""}`);
        response.statusCode = answer.status;
        response.end("{}");
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
        const world: World = await prepare(
            folder,
            `http://127.0.0.1:${(server.address() as AddressInfo).port}/nuget/v3/index.json`,
            answer,
            askedUrls,
        );

        await repositoriesAreToldWhereTheirCredentialsAreKeptAndUseChangesAtOnce(world);
        await credentialsAreAddedChangedAndDeletedWithPasswordsKeptApartAndNeverShown(world);
        await onlyAdministratorsChangeCredentialsAndWhatIsNotValidIsRefused(world);
        await aPackageRepositoryIsReadyWhenItsCredentialHasBeenAdded(world);
        await aPackageRepositoryIsTriedWithItsCredential(world);
        await secretValuesAreKeptAndGivenToStepsThroughVariables(world);
    }
    finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await database.close();
        await fs.rm(folder, {
            recursive: true,
            force: true,
        });
    }

    console.log("All credential service scenarios passed.");
}

// =====================================================================================================================
// writes the files of two package repositories that log in, the first on this machine, and reads them into the
// configuration in use
async function prepare(
    folder: string,
    url: string,
    answer: { status: number },
    askedUrls: string[],
): Promise<World> {
    const configFolder: string = path.join(folder, "config");

    await fs.mkdir(path.join(configFolder, "package-repositories"), { recursive: true });
    await writeRepository(configFolder, "Local Artifacts", url, undefined);
    await writeRepository(configFolder, "other", "https://other.invalid/nuget/v3/index.json", "shared");

    // an environment and a target that give steps a secret each, and a target that gives none
    await fs.mkdir(path.join(configFolder, "environments"), { recursive: true });
    await fs.mkdir(path.join(configFolder, "targets"), { recursive: true });
    await writeTarget(configFolder, "web-1", { DATABASE_PASSWORD: { secret: "web-db" } });
    await writeTarget(configFolder, "plain-1", {});
    await fs.writeFile(
        path.join(configFolder, "environments", "prod.environment.json"),
        JSON.stringify({
            id: crypto.randomUUID(),
            name: "Prod",
            variables: {
                LEVEL: "warn",
                TOKEN: { secret: "prod-token" },
            },
            targets: ["web-1", "plain-1"],
        }),
    );

    const credentialStore: CredentialStore = new CredentialStore(path.join(folder, "credentials"));
    const firstConfiguration: Configuration<Release> = await Configuration.load<Release>(
        pathsModule.PLUGINS_DIRECTORY,
        ConfigRepositories.fromDirectory(configFolder),
    );
    const liveConfiguration: LiveConfiguration = new LiveConfiguration(
        firstConfiguration,
        pathsModule.PLUGINS_DIRECTORY,
        credentialStore,
    );

    return {
        folder,
        credentialStore,
        liveConfiguration,
        credentialService: new CredentialService(credentialStore, liveConfiguration),
        answer,
        askedUrls: askedUrls,
        configFolder,
    };
}

// =====================================================================================================================
// writes the file of an ssh target with the variables
async function writeTarget(configFolder: string, name: string, variables: Record<string, unknown>): Promise<void> {
    await fs.writeFile(
        path.join(configFolder, "targets", `${name}.target.json`),
        JSON.stringify({
            id: crypto.randomUUID(),
            name,
            type: "ssh",
            instance: {
                user: "deploy",
                host: `${name}.example`,
            },
            workDirectory: `yarddog-work/${name}`,
            variables,
        }),
    );
}

// =====================================================================================================================
async function writeRepository(
    configFolder: string,
    name: string,
    url: string,
    credential: string | undefined,
): Promise<void> {
    const instance: Record<string, string> = { url };

    if (credential !== undefined) {
        instance.credential = credential;
    }

    await fs.writeFile(
        path.join(configFolder, "package-repositories", `${crypto.randomUUID()}.package-repository.json`),
        JSON.stringify({
            id: crypto.randomUUID(),
            name,
            plugin: "quantgebra.package-repository.nuget.NugetPackageRepositoryPlugin",
            instance,
        }),
    );
}

// =====================================================================================================================
// the repository of the configuration in use with the name, which is a NuGet one
function repositoryOf(world: World, name: string): NugetPackageRepository {
    const result: PackageRepository = world.liveConfiguration.packageRepositories.getByName(name);

    if (!(result instanceof NugetPackageRepository)) {
        throw new Error(`${name} is not a NuGet package repository`);
    }

    return result;
}

// =====================================================================================================================
// what the refusal of a change says, undefined when it was not refused
async function refusalOf(work: Promise<unknown>): Promise<CredentialError | undefined> {
    let result: CredentialError | undefined;

    try {
        await work;
    }
    catch (error) {
        if (error instanceof CredentialError) {
            result = error;
        }
        else {
            throw error;
        }
    }

    return result;
}

// =====================================================================================================================
async function repositoriesAreToldWhereTheirCredentialsAreKeptAndUseChangesAtOnce(world: World): Promise<void> {
    console.log("1. repositories are told where their credentials are kept, and a changed credential is used at once");

    const local: NugetPackageRepository = repositoryOf(world, "Local Artifacts");

    // the credential of a repository that names none has the name of the repository, written plainly
    assert.equal(local.credentialName(), "local-artifacts");
    assert.equal(repositoryOf(world, "other").credentialName(), "shared");
    assert.throws(() => local.credentials(), /needs the credential "local-artifacts"/);

    await world.credentialStore.save("local-artifacts", {
        userName: "alice",
        password: "first",
    });
    assert.equal(local.credentials().password, "first");
    await world.credentialStore.save("local-artifacts", {
        userName: "alice",
        password: "second",
    });
    assert.equal(local.credentials().password, "second");

    // a configuration that is read again has its repositories told too
    await fs.rm(path.join(world.folder, "credentials", "local-artifacts.json"));
    await world.liveConfiguration.reload(ConfigRepositories.fromDirectory(world.configFolder));

    const nugetPackageRepositoryAgain: NugetPackageRepository = repositoryOf(world, "Local Artifacts");

    assert.notEqual(nugetPackageRepositoryAgain, local);
    assert.throws(() => nugetPackageRepositoryAgain.credentials(), /which has not been added/);
    await world.credentialStore.save("local-artifacts", {
        userName: "alice",
        password: "third",
    });
    assert.equal(nugetPackageRepositoryAgain.credentials().password, "third");
    await world.credentialStore.delete("local-artifacts");
    console.log("PASS\n");
}

// =====================================================================================================================
async function credentialsAreAddedChangedAndDeletedWithPasswordsKeptApartAndNeverShown(world: World): Promise<void> {
    console.log("2. credentials are added, changed and deleted, and the password is a file of its own and never shown");

    await world.credentialService.save(
        {
            name: " local-artifacts ",
            userName: " alice ",
            password: " s3cret-password ",
            kind: "login",
            value: "",
        },
        true,
    );

    const file: string = path.join(world.folder, "credentials", "local-artifacts.json");

    assert.equal((await fs.stat(file)).mode & 0o077, 0);
    assert.equal((await fs.stat(path.dirname(file))).mode & 0o077, 0);
    assert.deepEqual(world.credentialStore.basic("local-artifacts"), {
        userName: "alice",
        password: "s3cret-password",
    });

    // the view says who it logs in as and who uses it, and has no password anywhere
    let view: CredentialsView = await world.credentialService.view();

    assert.deepEqual(
        view.credentials.map((entry) => [entry.name, entry.kind, entry.userName, entry.usedBy]),
        [["local-artifacts", "login", "alice", ["package repository Local Artifacts"]]],
    );
    assert.deepEqual(view.needs.map((need) => [need.owner, need.kind, need.credentialName, need.isPresent]), [
        ["package repository Local Artifacts", "login", "local-artifacts", true],
        ["package repository other", "login", "shared", false],
        ["environment Prod", "value", "prod-token", false],
        ["target web-1", "value", "web-db", false],
    ]);
    assert.equal(JSON.stringify(view).includes("s3cret"), false);

    // changed with no password, it keeps the one it has; with one, the new one is used by the repository at once
    await world.credentialService.save(
        {
            name: "local-artifacts",
            userName: "bob",
            password: "",
            kind: "login",
            value: "",
        },
        false,
    );
    assert.deepEqual(world.credentialStore.basic("local-artifacts"), {
        userName: "bob",
        password: "s3cret-password",
    });
    await world.credentialService.save(
        {
            name: "local-artifacts",
            userName: "bob",
            password: "rotated",
            kind: "login",
            value: "",
        },
        false,
    );
    assert.equal(repositoryOf(world, "Local Artifacts").credentials().password, "rotated");

    // a credential that a repository uses is not deleted, and one that nobody uses is
    const refusedCredentialError: CredentialError | undefined = await refusalOf(
        world.credentialService.remove("local-artifacts"),
    );

    assert.equal(refusedCredentialError?.reason, "conflict");
    assert.match(
        refusedCredentialError?.message ?? "",
        /is used by the package repository Local Artifacts, which could not be used/,
    );
    assert.ok(world.credentialStore.basic("local-artifacts") !== null);
    await world.credentialService.save(
        {
            name: "spare",
            userName: "carol",
            password: "pw",
            kind: "login",
            value: "",
        },
        true,
    );
    await world.credentialService.remove("spare");
    assert.equal(world.credentialStore.basic("spare"), null);

    view = await world.credentialService.view();
    assert.deepEqual(view.credentials.map((credential) => credential.name), ["local-artifacts"]);
    console.log("PASS\n");
}

// =====================================================================================================================
async function onlyAdministratorsChangeCredentialsAndWhatIsNotValidIsRefused(world: World): Promise<void> {
    console.log("3. a credential that is not valid is refused");

    const save = async (name: string, userName: string, password: string, isAdding: boolean) => refusalOf(
        world.credentialService.save(
            {
                name,
                kind: "login",
                userName,
                password,
                value: "",
            },
            isAdding,
        ),
    );

    assert.equal((await save("local-artifacts", "u", "p", true))?.reason, "conflict");
    assert.equal((await save("nothing", "u", "p", false))?.reason, "not_found");
    assert.equal((await save("Bad Name", "u", "p", true))?.reason, "invalid_request");
    assert.equal((await save("../escape", "u", "p", true))?.reason, "invalid_request");
    assert.match((await save("fresh", "", "p", true))?.message ?? "", /Enter the user name/);
    assert.match((await save("fresh", "u", "", true))?.message ?? "", /Enter the password/);
    assert.match((await save("fresh", "u\nv", "p", true))?.message ?? "", /user name is at most 256 characters/);
    assert.match((await save("fresh", "u", "x".repeat(5000), true))?.message ?? "", /password is at most 4096/);
    assert.equal((await refusalOf(world.credentialService.remove("nothing")))?.reason, "not_found");
    assert.deepEqual((await fs.readdir(path.join(world.folder, "credentials"))).sort(), ["local-artifacts.json"]);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aPackageRepositoryIsReadyWhenItsCredentialHasBeenAdded(world: World): Promise<void> {
    console.log("4. a package repository is ready when its credential has been added, else it says what to do");

    assert.equal(world.credentialService.problemOf(repositoryOf(world, "Local Artifacts")), null);

    const problem: string | null = world.credentialService.problemOf(repositoryOf(world, "other"));

    assert.equal(
        problem,
        "The package repository \"other\" needs the credential \"shared\", which has not been added: an "
        + "administrator adds it on the Credentials page.",
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function aPackageRepositoryIsTriedWithItsCredential(world: World): Promise<void> {
    console.log("5. a package repository is tried with its credential, and says when it is accepted or not");

    const workedRepositoryCheck: RepositoryCheck = await world.credentialService.checkRepository("Local Artifacts");

    assert.equal(workedRepositoryCheck.hasWorked, true);
    assert.match(workedRepositoryCheck.message, /Local Artifacts accepted the credential "local-artifacts"/);
    assert.deepEqual(world.askedUrls, [`/nuget/v3/index.json Basic ${Buffer.from("bob:rotated").toString("base64")}`]);

    world.answer.status = 401;
    const refusedRepositoryCheck: RepositoryCheck = await world.credentialService.checkRepository("Local Artifacts");

    assert.match(refusedRepositoryCheck.message, /did not accept the credential/);

    // without its credential nothing is asked, and the reason is the credential
    const askedCountBefore: number = world.askedUrls.length;
    const missingRepositoryCheck: RepositoryCheck = await world.credentialService.checkRepository("other");

    assert.equal(missingRepositoryCheck.hasWorked, false);
    assert.match(missingRepositoryCheck.message, /needs the credential "shared"/);
    assert.equal(world.askedUrls.length, askedCountBefore);
    assert.equal((await world.credentialService.checkRepository("nothing")).hasWorked, false);
    console.log("PASS\n");
}

// =====================================================================================================================
async function secretValuesAreKeptAndGivenToStepsThroughVariables(world: World): Promise<void> {
    console.log("6. secret values are kept, used by environments and targets, and missing until they are added");

    const prod: Environment = world.liveConfiguration.environments.getByName("Prod");
    const web: Target = world.liveConfiguration.targets.getByName("web-1");
    const plainTarget: Target = world.liveConfiguration.targets.getByName("plain-1");

    // the secrets that the variables name are not there, and each is said once, with what to do
    assert.deepEqual(world.credentialService.secretProblemsOf(prod, [web, plainTarget]), [
        "The environment \"Prod\" needs the secret \"prod-token\", which has not been added: an administrator adds it "
        + "on the Credentials page.",
        "The target \"web-1\" needs the secret \"web-db\", which has not been added: an administrator adds it on the "
        + "Credentials page.",
    ]);

    // only the targets that are used matter
    assert.equal(world.credentialService.secretProblemsOf(prod, [plainTarget]).length, 1);

    // a value is added with only a value, kept as a file of its own, and listed without it
    const value = async (name: string, secret: string, isAdding: boolean) => refusalOf(world.credentialService.save(
        {
            name,
            kind: "value",
            userName: "",
            password: "",
            value: secret,
        },
        isAdding,
    ));

    assert.equal(await value("prod-token", " prod-secret-value ", true), undefined);
    assert.equal(world.credentialStore.value("prod-token"), "prod-secret-value");
    assert.equal(world.credentialStore.basic("prod-token"), null);
    assert.equal(world.credentialStore.kindOf("prod-token"), "value");
    assert.equal((await fs.stat(path.join(world.folder, "credentials", "prod-token.json"))).mode & 0o077, 0);

    const view: CredentialsView = await world.credentialService.view();
    const listed = view.credentials.find((credential) => credential.name === "prod-token");

    assert.deepEqual(
        [listed?.kind, listed?.userName, listed?.usedBy],
        ["value", null, ["environment Prod"]],
    );
    assert.equal(JSON.stringify(view).includes("prod-secret-value"), false);
    assert.deepEqual(world.credentialService.secretProblemsOf(prod, [plainTarget]), []);
    assert.equal(world.credentialService.secretProblemsOf(prod, [web, plainTarget]).length, 1);

    // what the steps are given: the variables of the environment and the target, as the secrets are now
    await value("web-db", "database-secret", true);
    assert.deepEqual(world.credentialService.secretProblemsOf(prod, [web, plainTarget]), []);
    assert.deepEqual(prod.deploymentVariables(world.credentialStore), {
        values: {
            LEVEL: "warn",
            TOKEN: "prod-secret-value",
        },
        secrets: ["prod-secret-value"],
        secretNames: ["TOKEN"],
    });
    assert.deepEqual(web.resolveVariables(world.credentialStore).values, { DATABASE_PASSWORD: "database-secret" });

    // a changed value with nothing given keeps the one that is there, and one that is given replaces it at once
    assert.equal(await value("prod-token", "", false), undefined);
    assert.equal(world.credentialStore.value("prod-token"), "prod-secret-value");
    assert.equal(await value("prod-token", "second-secret-value", false), undefined);
    assert.equal(prod.deploymentVariables(world.credentialStore).values.TOKEN, "second-secret-value");

    // a value needs a value, and is not made of a name that is taken
    assert.match((await value("empty-one", "", true))?.message ?? "", /Enter the secret value/);
    assert.equal((await value("prod-token", "x-secret", true))?.reason, "conflict");

    // a login is not a value: a variable that names one is told so, and a repository that names a value is too
    await world.credentialService.save(
        {
            name: "shared",
            kind: "login",
            userName: "bob",
            password: "pw-of-bob",
            value: "",
        },
        true,
    );
    await value("shared-value", "value-secret", true);
    assert.equal(world.credentialStore.value("shared"), null);

    const problems: string[] = world.credentialService.secretProblemsOf(
        new Environment(crypto.randomUUID(), "Odd", { TOKEN: { secret: "shared" } }, []),
        [],
    );

    assert.deepEqual(problems, [
        "The environment \"Odd\" needs \"shared\" as a secret value, but it was added as a login: an administrator "
        + "adds it again as the right kind on the Credentials page.",
    ]);
    assert.equal(world.credentialService.problemOf(repositoryOf(world, "other")), null);
    await world.credentialService.remove("shared-value");

    // a credential actively used in its saved kind cannot be deleted or have its kind switched
    assert.equal((await refusalOf(world.credentialService.remove("prod-token")))?.reason, "conflict");
    assert.equal(
        (await refusalOf(
            world.credentialService.save(
                {
                    name: "prod-token",
                    kind: "login",
                    userName: "token",
                    password: "secret",
                    value: "",
                },
                false,
            ),
        ))?.reason,
        "conflict",
    );

    // a credential added as the wrong kind is not counted as used by the consumer of the other kind, so an
    // administrator can either change its kind in place or delete it
    await writeRepository(
        world.configFolder,
        "packrat-repo",
        "https://packrat.invalid/nuget/v3/index.json",
        "packrat-reader",
    );
    await world.liveConfiguration.reload(ConfigRepositories.fromDirectory(world.configFolder));

    assert.equal(await value("packrat-reader", "pr_wrong_kind_secret", true), undefined);
    const wrongKindView: CredentialsView = await world.credentialService.view();
    const wrongKindCred: CredentialView | undefined =
        wrongKindView.credentials.find((item) => item.name === "packrat-reader");
    const wrongKindNeed: CredentialNeed | undefined =
        wrongKindView.needs.find((item) => item.credentialName === "packrat-reader");
    assert.deepEqual(wrongKindCred?.usedBy, []);
    assert.equal(wrongKindNeed?.isPresent, false);
    assert.equal(wrongKindNeed?.isWrongKind, true);

    // changing packrat-reader from "value" to "login" in place succeeds and makes the repository ready
    await world.credentialService.save(
        {
            name: "packrat-reader",
            kind: "login",
            userName: "token",
            password: "pr_valid_api_key",
            value: "",
        },
        false,
    );
    assert.equal(world.credentialStore.kindOf("packrat-reader"), "login");
    assert.deepEqual(world.credentialStore.basic("packrat-reader"), {
        userName: "token",
        password: "pr_valid_api_key",
    });
    assert.equal(world.credentialService.problemOf(repositoryOf(world, "packrat-repo")), null);

    // and if saved as the wrong kind, remove() also allows deleting it cleanly
    await writeRepository(
        world.configFolder,
        "packrat-maven",
        "https://packrat.invalid/nuget/v3/index.json",
        "packrat-wrong",
    );
    await world.liveConfiguration.reload(ConfigRepositories.fromDirectory(world.configFolder));
    assert.equal(await value("packrat-wrong", "pr_accidental_value", true), undefined);
    await world.credentialService.remove("packrat-wrong");
    assert.equal(world.credentialStore.kindOf("packrat-wrong"), null);

    // what is used in its saved kind cannot be deleted, whichever kind
    const usedCredentialError: CredentialError | undefined = await refusalOf(world.credentialService.remove("web-db"));

    assert.match(usedCredentialError?.message ?? "", /The credential "web-db" is used by the target web-1/);
    assert.equal((await refusalOf(world.credentialService.remove("prod-token")))?.reason, "conflict");
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
