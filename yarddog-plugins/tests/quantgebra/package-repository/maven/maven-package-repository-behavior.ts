import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import type { BasicCredentials, CredentialSource } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import {
    MavenPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/maven/MavenPackageRepository.ts";
import {
    MavenPackageRepositoryPlugin,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/maven/MavenPackageRepositoryPlugin.ts";

// =====================================================================================================================
// the credentials that the server keeps, which a test changes by name
class Credentials implements CredentialSource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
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
    repositoryConfigurationNamesItsCredentialAndArchive();
    repositoryBuildsArtifactAndChecksumUrls();
    credentialsAreLookedUpWhenUsed();
    await repositoryListsVersionsFromMavenMetadata();

    console.log("All Maven repository scenarios passed.");
}

// =====================================================================================================================
function newRepository(name: string = "artifacts", credential: string = "artifacts"): MavenPackageRepository {
    return new MavenPackageRepository(
        "d0000000-0000-4000-8000-000000000001",
        name,
        "https://packrat.example/maven/releases",
        credential,
    );
}

// =====================================================================================================================
function repositoryConfigurationNamesItsCredentialAndArchive(): void {
    const plugin: MavenPackageRepositoryPlugin = new MavenPackageRepositoryPlugin();
    const file = (instance: Record<string, unknown>) => plugin.createFromJson({
        id: "d0000000-0000-4000-8000-000000000001",
        name: "PackRat Maven",
        plugin: "maven",
        instance,
    });
    const repository: MavenPackageRepository = file({
        url: "https://packrat.example/maven/releases/",
        credential: "packrat-reader",
        classifier: "bin",
        extension: "zip",
    }) as MavenPackageRepository;

    assert.equal(repository.credentialName(), "packrat-reader");
    assert.equal(repository.url, "https://packrat.example/maven/releases");
    assert.equal(repository.classifier, "bin");
    assert.equal(repository.extension, "zip");

    const defaulted: MavenPackageRepository = file({
        url: "https://packrat.example/maven/releases",
    }) as MavenPackageRepository;
    assert.equal(defaulted.credentialName(), "packrat-maven");
    assert.equal(defaulted.classifier, "bin");
    assert.equal(defaulted.extension, "zip");

    assert.throws(() => file({
        url: "https://packrat.example/maven/releases",
        other: true,
    }), /other/);
    assert.throws(() => file({
        url: "https://packrat.example/maven/releases",
        credential: "Not Valid",
    }), /credential/);
}

// =====================================================================================================================
function repositoryBuildsArtifactAndChecksumUrls(): void {
    const repository: MavenPackageRepository = newRepository();
    const packageName: string = "com.example:orders-service";
    const version: string = "5.0-build-57";
    const expected: string = "https://packrat.example/maven/releases/com/example/orders-service/"
        + "5.0-build-57/orders-service-5.0-build-57-bin.zip";

    assert.equal(repository.packageUrl(packageName, version), expected);
    assert.equal(repository.checksumUrl(packageName, version), `${expected}.sha256`);
    assert.throws(() => repository.packageUrl("missing-group", version), /groupId:artifactId/);
    assert.throws(() => repository.packageUrl("com.example:../artifact", version), /groupId:artifactId|artifact id/);
    assert.throws(() => repository.packageUrl(packageName, "../5.0"), /package version/);
    assert.throws(() => new MavenPackageRepository(
        "id",
        "name",
        "https://user:password@packrat.example/maven/releases",
        "credential",
    ), /without credentials/);
}

// =====================================================================================================================
function credentialsAreLookedUpWhenUsed(): void {
    const repository: MavenPackageRepository = newRepository();
    const credentials: Credentials = new Credentials();

    assert.throws(() => repository.credentials(), /needs the credential "artifacts"/);
    repository.useCredentials(credentials);
    assert.throws(() => repository.credentials(), /needs the credential "artifacts"/);

    credentials.storedCredentials.set("artifacts", {
        userName: "packrat",
        password: "first",
    });
    assert.equal(repository.credentials().password, "first");
    credentials.storedCredentials.set("artifacts", {
        userName: "packrat",
        password: "rotated",
    });
    assert.equal(repository.credentials().password, "rotated");
}

// =====================================================================================================================
async function repositoryListsVersionsFromMavenMetadata(): Promise<void> {
    const credentials: Credentials = new Credentials();
    credentials.storedCredentials.set("artifacts", {
        userName: "packrat",
        password: "secret",
    });
    const askedUrls: string[] = [];
    const server: http.Server = http.createServer((request, response) => {
        askedUrls.push(`${request.url} ${request.headers.authorization ?? ""}`);
        response.statusCode = 200;
        response.setHeader("content-type", "application/xml");
        response.end("<metadata><versioning><versions>"
            + "<version>5.0-build-9</version><version>5.0-build-10</version>"
            + "<version>5.0-build-2</version><version>5.0-build-9</version>"
            + "</versions></versioning></metadata>");
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address: AddressInfo = server.address() as AddressInfo;
    const repository: MavenPackageRepository = new MavenPackageRepository(
        "d0000000-0000-4000-8000-000000000001",
        "artifacts",
        `http://127.0.0.1:${address.port}/maven/releases`,
        "artifacts",
    );
    repository.useCredentials(credentials);

    try {
        const versions: string[] = await repository.packageVersions("com.example:orders-service");
        assert.deepEqual(versions, ["5.0-build-2", "5.0-build-9", "5.0-build-10"]);
        const latest: string = await repository.getLatestPackageVersion("com.example:orders-service");
        assert.equal(latest, "5.0-build-10");
        const expectedAuthorization: string = `Basic ${Buffer.from("packrat:secret").toString("base64")}`;
        const expectedUrl: string = "/maven/releases/com/example/orders-service/maven-metadata.xml "
            + expectedAuthorization;
        assert.deepEqual(askedUrls, [expectedUrl, expectedUrl]);
    }
    finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
}

// =====================================================================================================================
test("all Maven repository scenarios", async () => {
    await runScenarios();
});
