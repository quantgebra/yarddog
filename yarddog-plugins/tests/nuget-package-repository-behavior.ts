import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import type { BasicCredentials, CredentialSource } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import {
    NugetPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/nuget/NugetPackageRepository.ts";
import {
    NugetPackageRepositoryPlugin,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/nuget/NugetPackageRepositoryPlugin.ts";

// =====================================================================================================================
// the credentials that the server keeps, which a test changes: by name
class Credentials implements CredentialSource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the credentials there are now
    public readonly storedCredentials: Map<string, BasicCredentials> = new Map();

    // -----------------------------------------------------------------------------------------------------------------
    public basic(name: string): BasicCredentials | null {
        return this.storedCredentials.get(name) ?? null;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public value(): string | null {
        return null;
    }
}

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    credentialNamesAreMadeFromRepositoryNames();
    repositoryNamesItsCredentialInItsConfigurationAndOldSettingsAreRefused();
    repositoryCanBeCreatedWithoutItsCredential();
    credentialsAreLookedUpWhenUsed();
    await repositoryIsCheckedWithItsCredential();

    console.log("All nuget repository scenarios passed.");
}

// =====================================================================================================================
function newRepository(name: string = "artifacts", credential: string = "artifacts"): NugetPackageRepository {
    return new NugetPackageRepository(
        "d0000000-0000-4000-8000-000000000001",
        name,
        "https://packrat.example/nuget/main/v3/index.json",
        credential,
    );
}

// =====================================================================================================================
function credentialNamesAreMadeFromRepositoryNames(): void {
    console.log("1. the credential that a repository uses by default is its name with no spaces or odd characters");

    assert.equal(PackageRepository.defaultCredentialName("artifacts"), "artifacts");
    assert.equal(PackageRepository.defaultCredentialName("artifact-repo-packrat"), "artifact-repo-packrat");
    assert.equal(PackageRepository.defaultCredentialName("Artifact Repo (PackRat)"), "artifact-repo-packrat");
    assert.equal(PackageRepository.defaultCredentialName("  --Team_A / Prod--  "), "team-a-prod");
    assert.equal(PackageRepository.defaultCredentialName("Café Ünïcode"), "cafe-unicode");
    assert.equal(PackageRepository.defaultCredentialName("%%%"), "credential");
    assert.equal(PackageRepository.defaultCredentialName(""), "credential");
    console.log("PASS\n");
}

// =====================================================================================================================
function repositoryNamesItsCredentialInItsConfigurationAndOldSettingsAreRefused(): void {
    console.log("2. a repository names its credential, or uses its own name, and old environment settings are refused");

    const plugin: NugetPackageRepositoryPlugin = new NugetPackageRepositoryPlugin();
    const file = (instance: Record<string, unknown>) => plugin.createFromJson({
        id: "d0000000-0000-4000-8000-000000000001",
        name: "Artifact Repo",
        plugin: "nuget",
        instance,
    });

    assert.equal(file({ url: "https://packrat.example/v3/index.json" }).credentialName(), "artifact-repo");
    assert.equal(file({ url: "https://packrat.example/v3/index.json", credential: "shared" }).credentialName(), "shared");
    assert.throws(() => file({ url: "https://packrat.example/v3/index.json", credential: "Not Valid" }), /credential/);
    assert.throws(
        () => file({
            url: "https://packrat.example/v3/index.json",
            usernameEnv: "A",
            passwordEnv: "B",
        }),
        /usernameEnv/,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
function repositoryCanBeCreatedWithoutItsCredential(): void {
    console.log("3. a repository is created without its credential, and asking for it says where to add it");

    const repository: NugetPackageRepository = newRepository();

    assert.equal(repository.credentialName(), "artifacts");

    // before it is told where the credentials are kept, and when the credential has not been added
    assert.throws(
        () => repository.credentials(),
        new RegExp(
            "Package repository artifacts needs the credential \"artifacts\", which has not been added\\. "
            + "An administrator adds it on the Credentials page\\.",
        ),
    );
    repository.useCredentials(new Credentials());
    assert.throws(() => repository.credentials(), /needs the credential "artifacts"/);
    console.log("PASS\n");
}

// =====================================================================================================================
function credentialsAreLookedUpWhenUsed(): void {
    console.log("4. the credential is looked up each time it is asked for, so a changed one is used at once");

    const repository: NugetPackageRepository = newRepository();
    const credentials: Credentials = new Credentials();

    repository.useCredentials(credentials);
    credentials.storedCredentials.set("artifacts", {
        userName: "alice",
        password: "secret",
    });
    assert.deepEqual(repository.credentials(), {
        userName: "alice",
        password: "secret",
    });

    credentials.storedCredentials.set("artifacts", {
        userName: "alice",
        password: "rotated",
    });
    assert.equal(repository.credentials().password, "rotated");

    credentials.storedCredentials.delete("artifacts");
    assert.throws(() => repository.credentials(), /which has not been added/);
    console.log("PASS\n");
}

// =====================================================================================================================
// a repository that answers with the status that a test sets, and remembers how it was asked
async function withRepositoryAnswering<T>(
    answer: { status: number },
    askedUrls: string[],
    use: (url: string) => Promise<T>,
): Promise<T> {
    const server: http.Server = http.createServer((request, response) => {
        askedUrls.push(`${request.url} ${request.headers.authorization ?? ""}`);
        response.statusCode = answer.status;
        response.end("{}");
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
        return await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v3/index.json`);
    }
    finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
}

// =====================================================================================================================
async function repositoryIsCheckedWithItsCredential(): Promise<void> {
    console.log("5. a repository is checked by asking its index with the credential, and says what is wrong");

    const answer: { status: number } = { status: 200 };
    const askedUrls: string[] = [];
    const credentials: Credentials = new Credentials();

    await withRepositoryAnswering(answer, askedUrls, async (url) => {
        const repository: NugetPackageRepository = new NugetPackageRepository(
            "d0000000-0000-4000-8000-000000000001",
            "artifacts",
            url,
            "artifacts",
        );

        repository.useCredentials(credentials);

        // without the credential nothing is asked
        await assert.rejects(repository.check(), /needs the credential "artifacts"/);
        assert.deepEqual(askedUrls, []);

        credentials.storedCredentials.set("artifacts", {
            userName: "alice",
            password: "secret",
        });
        await repository.check();
        assert.deepEqual(askedUrls, [`/v3/index.json Basic ${Buffer.from("alice:secret").toString("base64")}`]);

        answer.status = 401;
        await assert.rejects(repository.check(), /artifacts did not accept the credential "artifacts" \(401/);
        answer.status = 500;
        await assert.rejects(repository.check(), /artifacts answered 500/);
    });

    // a repository kind that cannot be checked says so
    await assert.rejects(new PackageRepository("id", "other").check(), /cannot be checked/);

    const packratNuget: NugetPackageRepository = new NugetPackageRepository(
        "d0000000-0000-4000-8000-000000000010",
        "nuget.packrat.quantelligent.ai",
        "https://packrat.quantelligent.ai/nuget/main/v3/index.json",
        "packrat-reader",
    );
    assert.equal(packratNuget.repositoryWebUrl(), "https://packrat.quantelligent.ai/nuget-ui");
    assert.equal(
        packratNuget.packageWebUrl("Quantelligent.Core"),
        "https://packrat.quantelligent.ai/nuget-ui/package/Quantelligent.Core",
    );
    assert.equal(
        packratNuget.packageVersionWebUrl("Quantelligent.Core", "1.2.3"),
        "https://packrat.quantelligent.ai/nuget-ui/package/Quantelligent.Core?version=1.2.3",
    );

    const nugetOrg: NugetPackageRepository = new NugetPackageRepository(
        "d0000000-0000-4000-8000-000000000011",
        "nuget-org",
        "https://api.nuget.org/v3/index.json",
        "nuget-org",
    );
    assert.equal(nugetOrg.packageWebUrl("Newtonsoft.Json"), "https://www.nuget.org/packages/Newtonsoft.Json");
    assert.equal(
        nugetOrg.packageVersionWebUrl("Newtonsoft.Json", "13.0.3"),
        "https://www.nuget.org/packages/Newtonsoft.Json/13.0.3",
    );
    console.log("PASS\n");
}

test("all scenarios", async () => {
    await runScenarios();
});
