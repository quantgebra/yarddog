import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import type { BasicCredentials, CredentialSource } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import {
    OciPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/oci/OciPackageRepository.ts";
import {
    OciPackageRepositoryPlugin,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/oci/OciPackageRepositoryPlugin.ts";

// =====================================================================================================================
// one request observed by the fake registry or token service
type RecordedRequest = {
    path: string;
    authorization: string | null;
};

// =====================================================================================================================
// mutable credentials kept by name, as the server's credential source does
class Credentials implements CredentialSource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // current basic credentials by their configuration name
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
    configurationIsStrictAndAnonymousByDefault();
    credentialsAreOptionalCurrentAndReadableWhenMissing();
    imageReferencesValidateTheirRegistryNameTagAndDigest();
    await anonymousTagsAreFilteredDeduplicatedAndNaturallySorted();
    await manifestDigestsResolveThroughHeadOrGetFallback();
    await bearerChallengesSupportAnonymousAndConfiguredCredentials();
    await basicChallengesAreUsedForRegistryChecks();
    await paginationIsSameOriginDeduplicatedAndBounded();
    await malformedResponsesAndHttpFailuresAreReadable();

    console.log("All OCI package repository scenarios passed.");
}

// =====================================================================================================================
function repository(
    url: string,
    tagPattern: string = "^v",
    credentialName: string | null = null,
): OciPackageRepository {
    return new OciPackageRepository(
        "d0000000-0000-4000-8000-000000000003",
        "oci-packages",
        url,
        tagPattern,
        credentialName,
    );
}

// =====================================================================================================================
function configurationIsStrictAndAnonymousByDefault(): void {
    console.log("1. OCI configuration is strict, validates its pattern and does not invent a credential");

    const plugin: OciPackageRepositoryPlugin = new OciPackageRepositoryPlugin();
    const file: (instance: Record<string, unknown>) => PackageRepository = (instance) => plugin.createFromJson({
        id: "d0000000-0000-4000-8000-000000000003",
        name: "OCI Packages",
        plugin: "quantgebra.package-repository.oci.OciPackageRepositoryPlugin",
        instance,
    });
    const anonymous: OciPackageRepository = file({
        url: " https://ghcr.io/ ",
        tagPattern: "^v[0-9]+\\.",
    }) as OciPackageRepository;
    const authenticated: PackageRepository = file({
        url: "https://registry.example.com:5443",
        tagPattern: ".*",
        credential: "shared-registry",
    });

    assert.ok(anonymous instanceof OciPackageRepository);
    assert.equal(anonymous.url, "https://ghcr.io");
    assert.equal(anonymous.credentialName(), null);
    assert.equal(anonymous.credentials(), null);
    assert.equal(authenticated.credentialName(), "shared-registry");
    assert.throws(() => file({ tagPattern: ".*" }), /url/);
    assert.throws(() => file({ url: "https://ghcr.io" }), /tagPattern/);
    assert.throws(() => file({ url: "https://ghcr.io", tagPattern: "[" }), /tagPattern: a usable regular expression/);
    assert.throws(
        () => file({ url: "https://ghcr.io", tagPattern: ".*", credential: "Not Valid" }),
        /credential/,
    );
    assert.throws(
        () => file({ url: "https://ghcr.io", tagPattern: ".*", usernameEnv: "USER" }),
        /Unrecognized key/,
    );

    for (const url of ["not a url", "file:///tmp/registry", "https://user:pass@ghcr.io", "https://ghcr.io/api", "https://ghcr.io?x=1"]) {
        assert.throws(() => file({ url, tagPattern: ".*" }), /OCI registry url/);
    }

    const defaults: OciPackageRepository = new OciPackageRepository("id", "default");
    assert.equal(defaults.url, "https://ghcr.io");
    assert.equal(defaults.credentialName(), null);
    console.log("PASS\n");
}

// =====================================================================================================================
function credentialsAreOptionalCurrentAndReadableWhenMissing(): void {
    console.log("2. a configured credential is looked up on every use and a missing one says where to add it");

    const source: Credentials = new Credentials();
    const authenticated: OciPackageRepository = repository("https://ghcr.io", ".*", "registry-login");

    assert.throws(() => authenticated.credentials(), /needs the credential "registry-login"/);
    authenticated.useCredentials(source);
    assert.throws(() => authenticated.credentials(), /An administrator adds it on the Credentials page/);
    source.storedCredentials.set("registry-login", {
        userName: "alice",
        password: "first",
    });
    assert.equal(authenticated.credentials()?.password, "first");
    source.storedCredentials.set("registry-login", {
        userName: "alice",
        password: "rotated",
    });
    assert.equal(authenticated.credentials()?.password, "rotated");
    source.storedCredentials.delete("registry-login");
    assert.throws(() => authenticated.credentials(), /which has not been added/);
    console.log("PASS\n");
}

// =====================================================================================================================
function imageReferencesValidateTheirRegistryNameTagAndDigest(): void {
    console.log("3. image references contain a validated host, nested lowercase OCI path, Docker tag, and optional sha256 digest");

    const registry: OciPackageRepository = repository("https://Registry.Example.com:5443/");
    const validDigest: string = `sha256:${"a1b2c3d4".repeat(8)}`;

    assert.equal(registry.registryHost(), "registry.example.com:5443");
    assert.equal(registry.imageReference("acme/team/storefront-web", "v2.4.1"), "registry.example.com:5443/acme/team/storefront-web:v2.4.1");
    assert.equal(registry.imageReference("acme/team.store/app_2", "Latest_2.0-rc.1"), "registry.example.com:5443/acme/team.store/app_2:Latest_2.0-rc.1");
    assert.equal(
        registry.imageReference("acme/team/storefront-web", "1.0.0-42-e3f20d6", validDigest.toUpperCase()),
        `registry.example.com:5443/acme/team/storefront-web:1.0.0-42-e3f20d6@${validDigest}`,
    );

    for (const name of ["", "Acme/app", "acme//app", "../app", "acme\\app", "acme/app?x=1", "acme/-app", "acme/.app"]) {
        assert.throws(() => registry.imageReference(name, "v1"), /not a lowercase nested OCI package name/);
    }

    for (const tag of ["", ".v1", "-v1", "v 1", "v1/other", "a".repeat(129)]) {
        assert.throws(() => registry.imageReference("acme/app", tag), /not a valid Docker tag/);
    }

    for (const badDigest of ["md5:1234", "sha256:short", `sha256:${"z".repeat(64)}`]) {
        assert.throws(() => registry.imageReference("acme/app", "1.0.0", badDigest), /not a valid sha256 OCI digest/);
    }
    console.log("PASS\n");
}

// =====================================================================================================================
async function anonymousTagsAreFilteredDeduplicatedAndNaturallySorted(): Promise<void> {
    console.log("4. anonymous nested-package tags match the pattern, are deduplicated and sort numerically");

    await withServer((request, response) => {
        assert.equal(request.url, "/v2/acme/team/widgets/tags/list");
        assert.equal(request.headers.authorization, undefined);
        replyJson(response, {
            name: "acme/team/widgets",
            tags: ["v1.10.0", "other", "v1.2.0", "v1.10.0", "v1.1.0"],
        });
    }, async (url, requests) => {
        const registry: OciPackageRepository = repository(url);

        assert.deepEqual(await registry.packageVersions("acme/team/widgets"), ["v1.1.0", "v1.2.0", "v1.10.0"]);
        assert.equal(await registry.getLatestPackageVersion("acme/team/widgets"), "v1.10.0");
        assert.equal(requests.length, 2);
        await assert.rejects(registry.packageVersions("Acme/widgets"), /lowercase nested OCI package name/);
        assert.equal(requests.length, 2);
    });
    console.log("PASS\n");
}

// =====================================================================================================================
async function manifestDigestsResolveThroughHeadOrGetFallback(): Promise<void> {
    console.log("4b. manifest digests resolve via HEAD Docker-Content-Digest, fallback GET sha256, and report 404s");

    const headerDigest: string = `sha256:${"4f53cda1".repeat(8)}`;
    const manifestPayload: string = JSON.stringify({ schemaVersion: 2, layers: [] });

    await withServer((request, response) => {
        if (request.url === "/v2/acme/widgets/manifests/1.0.0-42-e3f20d6" && request.method === "HEAD") {
            response.writeHead(200, { "Docker-Content-Digest": headerDigest.toUpperCase() });
            response.end();
        }
        else if (request.url === "/v2/acme/widgets/manifests/1.0.0-fallback") {
            if (request.method === "HEAD") {
                response.writeHead(405);
                response.end();
            }
            else {
                response.writeHead(200, { "Content-Type": "application/vnd.oci.image.manifest.v1+json" });
                response.end(manifestPayload);
            }
        }
        else {
            response.writeHead(404);
            response.end();
        }
    }, async (url) => {
        const registry: OciPackageRepository = repository(url, ".*");

        assert.equal(await registry.resolvePackageDigest("acme/widgets", "1.0.0-42-e3f20d6"), headerDigest);

        const computed: string | null = await registry.resolvePackageDigest("acme/widgets", "1.0.0-fallback");
        assert.match(computed ?? "", /^sha256:[0-9a-f]{64}$/);

        await assert.rejects(
            registry.resolvePackageDigest("acme/widgets", "9.9.9-missing"),
            /Tag "9\.9\.9-missing" was not found/,
        );
    });
    console.log("PASS\n");
}

// =====================================================================================================================
async function bearerChallengesSupportAnonymousAndConfiguredCredentials(): Promise<void> {
    console.log("5. Bearer tokens may be anonymous cross-origin, but configured Basic credentials stay same-origin");

    await withServer((request, response) => {
        assert.equal(request.url?.startsWith("/token"), true);
        assert.equal(request.headers.authorization, undefined);
        replyJson(response, { access_token: "anonymous-token" });
    }, async (tokenUrl, tokenRequests) => {
        await withServer((request, response) => {
            if (request.headers.authorization === undefined) {
                response.writeHead(401, {
                    "WWW-Authenticate": `Bearer realm="${tokenUrl}/token",service="registry.local",scope="repository:acme/widgets:pull"`,
                });
                response.end();
            }
            else {
                assert.equal(request.headers.authorization, "Bearer anonymous-token");
                replyJson(response, {
                    name: "acme/widgets",
                    tags: ["v1"],
                });
            }
        }, async (registryUrl, registryRequests) => {
            assert.deepEqual(await repository(registryUrl).packageVersions("acme/widgets"), ["v1"]);
            assert.deepEqual(registryRequests.map((item) => item.authorization), [null, "Bearer anonymous-token"]);
            assert.deepEqual(tokenRequests.map((item) => item.authorization), [null]);
        });
    });

    const basic: string = `Basic ${Buffer.from("robot:secret").toString("base64")}`;

    await withServer((request, response, baseUrl) => {
        if (request.url?.startsWith("/token") === true) {
            const tokenUrl: URL = new URL(request.url, baseUrl);
            assert.equal(tokenUrl.searchParams.get("service"), "other.local");
            assert.equal(tokenUrl.searchParams.get("scope"), "repository:acme/widgets:pull");
            assert.equal(request.headers.authorization, basic);
            replyJson(response, { token: "configured-token" });
        }
        else if (request.headers.authorization === undefined) {
            response.writeHead(401, {
                "WWW-Authenticate": `Bearer realm="${baseUrl}/token",service="other.local",scope="repository:acme/widgets:pull"`,
            });
            response.end();
        }
        else {
            assert.equal(request.headers.authorization, "Bearer configured-token");
            replyJson(response, {
                name: "acme/widgets",
                tags: ["v2"],
            });
        }
    }, async (registryUrl, requests) => {
        const source: Credentials = new Credentials();
        const registry: OciPackageRepository = repository(registryUrl, ".*", "registry-login");
        source.storedCredentials.set("registry-login", {
            userName: "robot",
            password: "secret",
        });
        registry.useCredentials(source);

        assert.deepEqual(await registry.packageVersions("acme/widgets"), ["v2"]);
        assert.deepEqual(requests.map((item) => item.authorization), [null, basic, "Bearer configured-token"]);
    });

    await withServer((_request, response) => {
        replyJson(response, { token: "must-not-be-requested" });
    }, async (tokenUrl, tokenRequests) => {
        await withServer((_request, response) => {
            response.writeHead(401, {
                "WWW-Authenticate": `Bearer realm="${tokenUrl}/token",service="registry.local",scope="repository:acme/widgets:pull"`,
            });
            response.end();
        }, async (registryUrl, registryRequests) => {
            const source: Credentials = new Credentials();
            const registry: OciPackageRepository = repository(registryUrl, ".*", "registry-login");
            source.storedCredentials.set("registry-login", {
                userName: "robot",
                password: "secret",
            });
            registry.useCredentials(source);

            await assert.rejects(
                registry.packageVersions("acme/widgets"),
                /refuses to send credential "registry-login" to cross-origin token realm/,
            );
            assert.equal(registryRequests.length, 1);
            assert.equal(tokenRequests.length, 0);
        });
    });
    console.log("PASS\n");
}

// =====================================================================================================================
async function basicChallengesAreUsedForRegistryChecks(): Promise<void> {
    console.log("6. check uses GET /v2/ and answers a Basic challenge once with the configured credential");

    const basic: string = `Basic ${Buffer.from("alice:secret").toString("base64")}`;

    await withServer((request, response) => {
        assert.equal(request.url, "/v2/");

        if (request.headers.authorization === basic) {
            replyJson(response, {});
        }
        else {
            response.writeHead(401, { "WWW-Authenticate": "Basic realm=\"registry\"" });
            response.end();
        }
    }, async (url, requests) => {
        const source: Credentials = new Credentials();
        const registry: OciPackageRepository = repository(url, ".*", "registry-login");
        registry.useCredentials(source);

        await assert.rejects(registry.check(), /needs the credential "registry-login"/);
        assert.equal(requests.length, 0);
        source.storedCredentials.set("registry-login", {
            userName: "alice",
            password: "secret",
        });
        await registry.check();
        assert.deepEqual(requests.map((item) => item.path), ["/v2/", "/v2/"]);
        assert.deepEqual(requests.map((item) => item.authorization), [null, basic]);
    });

    await withServer((_request, response) => {
        response.writeHead(401, { "WWW-Authenticate": "Basic realm=\"registry\"" });
        response.end();
    }, async (url) => {
        await assert.rejects(repository(url).check(), /requires a configured Basic credential/);
    });

    await withServer((_request, response) => {
        response.writeHead(401, { "WWW-Authenticate": "Basic realm=\"registry\"" });
        response.end();
    }, async (url, requests) => {
        const source: Credentials = new Credentials();
        const registry: OciPackageRepository = repository(url, ".*", "registry-login");
        source.storedCredentials.set("registry-login", {
            userName: "alice",
            password: "wrong",
        });
        registry.useCredentials(source);

        await assert.rejects(registry.check(), /HTTP 401/);
        assert.equal(requests.length, 2);
    });
    console.log("PASS\n");
}

// =====================================================================================================================
async function paginationIsSameOriginDeduplicatedAndBounded(): Promise<void> {
    console.log("7. same-origin rel=next pages are followed, while loops, cross-origin links and page floods fail");

    await withServer((request, response) => {
        if (request.url === "/v2/acme/app/tags/list") {
            replyJson(response, {
                name: "acme/app",
                tags: ["v1.10", "v1.2"],
            }, 200, { Link: "</v2/acme/app/tags/list?n=2>; rel=\"next\"" });
        }
        else {
            assert.equal(request.url, "/v2/acme/app/tags/list?n=2");
            replyJson(response, {
                name: "acme/app",
                tags: ["v1.2", "v1.3"],
            });
        }
    }, async (url, requests) => {
        assert.deepEqual(await repository(url).packageVersions("acme/app"), ["v1.2", "v1.3", "v1.10"]);
        assert.equal(requests.length, 2);
    });

    await withServer((_request, response) => {
        replyJson(response, {
            name: "acme/app",
            tags: ["v1"],
        }, 200, { Link: "</v2/acme/app/tags/list>; rel=next" });
    }, async (url) => {
        await assert.rejects(repository(url).packageVersions("acme/app"), /pagination loop/);
    });

    await withServer((_request, response) => {
        replyJson(response, {
            name: "acme/app",
            tags: ["v1"],
        }, 200, { Link: "<http://127.0.0.1:1/v2/acme/app/tags/list>; rel=next" });
    }, async (url) => {
        await assert.rejects(repository(url).packageVersions("acme/app"), /cross-origin/);
    });

    await withServer((request, response) => {
        const pageUrl: URL = new URL(request.url ?? "", "http://registry.local");
        const page: number = Number(pageUrl.searchParams.get("n") ?? "1");
        replyJson(response, {
            name: "acme/app",
            tags: [`v${page}`],
        }, 200, { Link: `</v2/acme/app/tags/list?n=${page + 1}>; rel=next` });
    }, async (url, requests) => {
        await assert.rejects(repository(url).packageVersions("acme/app"), /exceeded 100 tag-list pages/);
        assert.equal(requests.length, 100);
    });
    console.log("PASS\n");
}

// =====================================================================================================================
async function malformedResponsesAndHttpFailuresAreReadable(): Promise<void> {
    console.log("8. malformed JSON, schemas, challenges and links, and HTTP/network errors name the failure");

    await withServer((_request, response) => {
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end("not-json");
    }, async (url) => {
        await assert.rejects(repository(url).packageVersions("acme/app"), /not valid JSON/);
    });

    await withServer((_request, response) => {
        replyJson(response, {
            name: "acme/app",
            tags: ["v1", 2],
        });
    }, async (url) => {
        await assert.rejects(repository(url).packageVersions("acme/app"), /invalid shape/);
    });

    for (const challenge of [null, "Digest realm=\"registry\"", "Bearer realm="]) {
        await withServer((_request, response) => {
            const headers: Record<string, string> = challenge === null ? {} : { "WWW-Authenticate": challenge };
            response.writeHead(401, headers);
            response.end();
        }, async (url) => {
            await assert.rejects(repository(url).packageVersions("acme/app"), /WWW-Authenticate|usable realm/);
        });
    }

    await withServer((_request, response) => {
        replyJson(response, {
            name: "acme/app",
            tags: ["v1"],
        }, 200, { Link: "not-a-link" });
    }, async (url) => {
        await assert.rejects(repository(url).packageVersions("acme/app"), /malformed Link header/);
    });

    await withServer((_request, response) => {
        replyJson(response, { error: "unavailable" }, 503);
    }, async (url) => {
        await assert.rejects(repository(url).packageVersions("acme/app"), /HTTP 503/);
    });

    await assert.rejects(
        repository("http://127.0.0.1:1").packageVersions("acme/app"),
        /Could not reach .*OCI repository oci-packages/,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
// runs a real local HTTP server, records its requests and closes it after the scenario
async function withServer(
    answer: (request: http.IncomingMessage, response: http.ServerResponse, baseUrl: string) => void,
    use: (baseUrl: string, requests: RecordedRequest[]) => Promise<void>,
): Promise<void> {
    const requests: RecordedRequest[] = [];
    let baseUrl: string = "";
    const server: http.Server = http.createServer((request, response) => {
        requests.push({
            path: request.url ?? "",
            authorization: request.headers.authorization ?? null,
        });
        answer(request, response, baseUrl);
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address: AddressInfo = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;

    try {
        await use(baseUrl, requests);
    }
    finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
}

// =====================================================================================================================
function replyJson(
    response: http.ServerResponse,
    body: unknown,
    status: number = 200,
    headers: Record<string, string> = {},
): void {
    response.writeHead(status, {
        "Content-Type": "application/json",
        ...headers,
    });
    response.end(JSON.stringify(body));
}

// the whole run of the package's behaviors is one test until its scenarios are split into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

test("builds external browser UI URLs for PackRat OCI, GHCR, and explicit webUi overrides", () => {
    const packratOci: OciPackageRepository = new OciPackageRepository(
        "4291865e-11c1-4d0c-8463-f2d758934878",
        "oci.packrat.quantelligent.ai",
        "https://packrat.quantelligent.ai",
        ".*",
        "packrat-reader",
    );
    assert.equal(packratOci.repositoryWebUrl(), "https://packrat.quantelligent.ai/oci-ui");
    assert.equal(
        packratOci.packageWebUrl("quantelligent/buckboard"),
        "https://packrat.quantelligent.ai/oci-ui/repository/quantelligent%2Fbuckboard",
    );
    assert.equal(
        packratOci.packageVersionWebUrl("quantelligent/buckboard", "0.1.0-5-a1b2c3d"),
        "https://packrat.quantelligent.ai/oci-ui/repository/quantelligent%2Fbuckboard?reference=0.1.0-5-a1b2c3d",
    );

    const ghcrOci: OciPackageRepository = new OciPackageRepository(
        "d714ca0e-8ee6-40cc-90ff-51471c56feb7",
        "ghcr",
        "https://ghcr.io",
        ".*",
        null,
    );
    assert.equal(ghcrOci.repositoryWebUrl(), null);
    assert.equal(ghcrOci.packageWebUrl("quantgebra/packrat"), "https://ghcr.io/quantgebra/packrat");
    assert.equal(
        ghcrOci.packageVersionWebUrl("quantgebra/packrat", "0.1.0-10-84d0328"),
        "https://ghcr.io/quantgebra/packrat:0.1.0-10-84d0328",
    );

    const customDomainPackrat: OciPackageRepository = new OciPackageRepository(
        "d714ca0e-8ee6-40cc-90ff-51471c56feb8",
        "internal-oci",
        "https://artifacts.acme.internal",
        ".*",
        "acme-oci",
        "packrat",
    );
    assert.equal(
        customDomainPackrat.packageWebUrl("bearpond"),
        "https://artifacts.acme.internal/oci-ui/repository/bearpond",
    );
});
