import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import type {
    BasicCredentials,
    CredentialSource,
} from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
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
    // stored Basic credentials keyed by credential name
    public readonly storedCredentials: Map<string, BasicCredentials> = new Map();

    // -----------------------------------------------------------------------------------------------------------------
    public basic(name: string): BasicCredentials | null {
        const result: BasicCredentials | null = this.storedCredentials.get(name) ?? null;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public value(): string | null {
        return null;
    }
}

test(
    "repository configuration names its credential and archive",
    repositoryConfigurationNamesItsCredentialAndArchive,
);
test(
    "repository builds artifact and checksum URLs",
    repositoryBuildsArtifactAndChecksumUrls,
);
test(
    "credentials are looked up when used",
    credentialsAreLookedUpWhenUsed,
);
test(
    "repository check probes a valid Maven metadata path rather than the bare root",
    repositoryCheckProbesValidMavenMetadataPath,
);
test(
    "repository lists versions from Maven metadata",
    repositoryListsVersionsFromMavenMetadata,
);
test(
    "repository resolves pinned SHA-256 digests and rejects malformed checksums",
    repositoryResolvesAndValidatesPackageDigests,
);

// =====================================================================================================================
function createRepositoryFromInstance(
    plugin: MavenPackageRepositoryPlugin,
    instance: Record<string, unknown>,
): PackageRepository {
    const result: PackageRepository = plugin.createFromJson({
        id: "d0000000-0000-4000-8000-000000000001",
        name: "PackRat Maven",
        plugin: "maven",
        instance,
    });

    return result;
}

// =====================================================================================================================
function newRepository(name: string = "artifacts", credential: string = "artifacts"): MavenPackageRepository {
    const result: MavenPackageRepository = new MavenPackageRepository(
        "d0000000-0000-4000-8000-000000000001",
        name,
        "https://packrat.example/maven/releases",
        credential,
    );

    return result;
}

// =====================================================================================================================
function repositoryConfigurationNamesItsCredentialAndArchive(): void {
    const plugin: MavenPackageRepositoryPlugin = new MavenPackageRepositoryPlugin();
    const repository: MavenPackageRepository = createRepositoryFromInstance(
        plugin,
        {
            url: "https://packrat.example/maven/releases/",
            credential: "packrat-reader",
            classifier: "bin",
            extension: "zip",
        },
    ) as MavenPackageRepository;

    assert.equal(repository.credentialName(), "packrat-reader");
    assert.equal(repository.url, "https://packrat.example/maven/releases");
    assert.equal(repository.classifier, "bin");
    assert.equal(repository.extension, "zip");

    const defaulted: MavenPackageRepository = createRepositoryFromInstance(
        plugin,
        { url: "https://packrat.example/maven/releases" },
    ) as MavenPackageRepository;
    assert.equal(defaulted.credentialName(), "packrat-maven");
    assert.equal(defaulted.classifier, "bin");
    assert.equal(defaulted.extension, "zip");

    assert.throws(
        () => createRepositoryFromInstance(
            plugin,
            {
                url: "https://packrat.example/maven/releases",
                other: true,
            },
        ),
        /other/,
    );
    assert.throws(
        () => createRepositoryFromInstance(
            plugin,
            {
                url: "https://packrat.example/maven/releases",
                credential: "Not Valid",
            },
        ),
        /credential/,
    );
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
    assert.equal(repository.repositoryWebUrl(), "https://packrat.example/maven-ui?repository=releases");
    assert.equal(
        repository.packageWebUrl(packageName),
        "https://packrat.example/maven-ui/package/releases/com.example/orders-service",
    );
    assert.equal(
        repository.packageVersionWebUrl(packageName, version),
        "https://packrat.example/maven-ui/package/releases/com.example/orders-service/5.0-build-57",
    );
    assert.equal(repository.packageWebUrl("invalid-coordinate"), null);
    assert.throws(() => repository.packageUrl("missing-group", version), /groupId:artifactId/);
    assert.throws(() => repository.packageUrl("com.example:../artifact", version), /groupId:artifactId|artifact id/);
    assert.throws(() => repository.packageUrl(packageName, "../5.0"), /package version/);
    assert.throws(
        () => new MavenPackageRepository(
            "id",
            "name",
            "https://user:password@packrat.example/maven/releases",
            "credential",
        ),
        /without credentials/,
    );
}

// =====================================================================================================================
function credentialsAreLookedUpWhenUsed(): void {
    const repository: MavenPackageRepository = newRepository();
    const credentials: Credentials = new Credentials();

    assert.throws(() => repository.credentials(), /needs the credential "artifacts"/);
    repository.useCredentials(credentials);
    assert.throws(() => repository.credentials(), /needs the credential "artifacts"/);

    credentials.storedCredentials.set(
        "artifacts",
        {
            userName: "packrat",
            password: "first",
        },
    );
    assert.equal(repository.credentials().password, "first");
    credentials.storedCredentials.set(
        "artifacts",
        {
            userName: "packrat",
            password: "rotated",
        },
    );
    assert.equal(repository.credentials().password, "rotated");
}

// =====================================================================================================================
async function repositoryCheckProbesValidMavenMetadataPath(): Promise<void> {
    const credentials: Credentials = new Credentials();
    credentials.storedCredentials.set(
        "artifacts",
        {
            userName: "token",
            password: "pr_valid_key",
        },
    );
    const expectedAuthorization: string = `Basic ${Buffer.from("token:pr_valid_key").toString("base64")}`;
    const askedUrls: string[] = [];
    const server: http.Server = http.createServer((request, response) => {
        const requestUrl: string = request.url ?? "";
        askedUrls.push(requestUrl);

        if (request.headers.authorization !== expectedAuthorization) {
            response.statusCode = 401;
            response.statusMessage = "Unauthorized";
            response.end("unauthorized");
        }
        else if (requestUrl.startsWith("/maven/missing/")) {
            response.statusCode = 404;
            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify({ error: "unknown_repository" }));
        }
        else if (requestUrl === "/maven/releases" || requestUrl === "/maven/releases/") {
            response.statusCode = 400;
            response.statusMessage = "Bad Request";
            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify({ error: "invalid_path" }));
        }
        else if (requestUrl === "/maven/releases/io/yarddog/credential-check/maven-metadata.xml") {
            response.statusCode = 404;
            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify({ error: "not_found" }));
        }
        else {
            response.statusCode = 500;
            response.end("unexpected");
        }
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address: AddressInfo = server.address() as AddressInfo;

    try {
        const validRepository: MavenPackageRepository = new MavenPackageRepository(
            "d0000000-0000-4000-8000-000000000001",
            "maven.packrat.quantelligent.ai",
            `http://127.0.0.1:${address.port}/maven/releases`,
            "artifacts",
        );
        validRepository.useCredentials(credentials);
        await validRepository.check();
        assert.deepEqual(askedUrls, ["/maven/releases/io/yarddog/credential-check/maven-metadata.xml"]);

        const unknownRepository: MavenPackageRepository = new MavenPackageRepository(
            "d0000000-0000-4000-8000-000000000002",
            "missing.packrat",
            `http://127.0.0.1:${address.port}/maven/missing`,
            "artifacts",
        );
        unknownRepository.useCredentials(credentials);
        await assert.rejects(() => unknownRepository.check(), /repository does not exist/);

        credentials.storedCredentials.set(
            "artifacts",
            {
                userName: "token",
                password: "pr_wrong_key",
            },
        );
        await assert.rejects(() => validRepository.check(), /HTTP 401 Unauthorized/);
    }
    finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
}

// =====================================================================================================================
async function repositoryListsVersionsFromMavenMetadata(): Promise<void> {
    const credentials: Credentials = new Credentials();
    credentials.storedCredentials.set(
        "artifacts",
        {
            userName: "packrat",
            password: "secret",
        },
    );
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
async function repositoryResolvesAndValidatesPackageDigests(): Promise<void> {
    const credentials: Credentials = new Credentials();
    credentials.storedCredentials.set(
        "artifacts",
        {
            userName: "packrat",
            password: "secret",
        },
    );
    const upperHex: string = "A1B2C3D4E5F60718293A4B5C6D7E8F90A1B2C3D4E5F60718293A4B5C6D7E8F90";
    const askedAuthorizations: string[] = [];
    const server: http.Server = http.createServer((request, response) => {
        askedAuthorizations.push(request.headers.authorization ?? "");
        const requestUrl: string = request.url ?? "";

        if (requestUrl.endsWith("/1.0.0/orders-service-1.0.0-bin.zip.sha256")) {
            response.statusCode = 200;
            response.setHeader("content-type", "text/plain");
            response.end(`  ${upperHex}  orders-service-1.0.0-bin.zip\n`);
        }
        else if (requestUrl.endsWith("/1.0.1/orders-service-1.0.1-bin.zip.sha256")) {
            response.statusCode = 404;
            response.end("not found");
        }
        else if (requestUrl.endsWith("/1.0.2/orders-service-1.0.2-bin.zip.sha256")) {
            response.statusCode = 200;
            response.setHeader("content-type", "text/plain");
            response.end("not-a-sha256-digest\n");
        }
        else {
            response.statusCode = 503;
            response.statusMessage = "Service Unavailable";
            response.end("unavailable");
        }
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
        const resolvedDigest: string | null = await repository.resolvePackageDigest(
            "com.example:orders-service",
            "1.0.0",
        );
        assert.equal(resolvedDigest, `sha256:${upperHex.toLowerCase()}`);

        const missingDigest: string | null = await repository.resolvePackageDigest(
            "com.example:orders-service",
            "1.0.1",
        );
        assert.equal(missingDigest, null);

        await assert.rejects(
            () => repository.resolvePackageDigest("com.example:orders-service", "1.0.2"),
            /is not a valid SHA-256 digest\./,
        );

        await assert.rejects(
            () => repository.resolvePackageDigest("com.example:orders-service", "1.0.3"),
            /Could not read package checksum from artifacts at .* HTTP 503/,
        );

        const expectedAuthorization: string = `Basic ${Buffer.from("packrat:secret").toString("base64")}`;
        assert.deepEqual(
            askedAuthorizations,
            [expectedAuthorization, expectedAuthorization, expectedAuthorization, expectedAuthorization],
        );
    }
    finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
}
