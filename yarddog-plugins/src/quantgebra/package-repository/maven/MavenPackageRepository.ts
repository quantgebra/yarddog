import type { BasicCredentials } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";

// =====================================================================================================================
// how long to wait for the repository when it is only asked whether it can be used
const CHECK_TIMEOUT_MILLISECONDS: number = 10_000;

// =====================================================================================================================
// how long to wait when reading the version metadata of one package
const LIST_TIMEOUT_MILLISECONDS: number = 10_000;

// =====================================================================================================================
// synthetic Maven 2 coordinate probed by check() so servers that reject bare-root paths validate auth and repo mount
const CHECK_METADATA_COORDINATE: MavenCoordinate = {
    groupId: "io.yarddog",
    artifactId: "credential-check",
};

// =====================================================================================================================
// a Maven group id, artifact id, version, classifier, or extension used as a URL path component
const MAVEN_PART_REGEXP: RegExp = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

// =====================================================================================================================
// a lowercase 64-character hexadecimal SHA-256 digest read from a Maven .sha256 file
const SHA256_HEX_REGEXP: RegExp = /^[0-9a-f]{64}$/;

// =====================================================================================================================
// matches a PackRat Maven repository mount path (/maven/<repositoryName>)
const PACKRAT_MAVEN_PATH_REGEXP: RegExp = /^\/maven\/([a-z0-9][a-z0-9-]*)$/;

// =====================================================================================================================
// a parsed Maven coordinate in the form groupId:artifactId
export type MavenCoordinate = {
    groupId: string;
    artifactId: string;
};

// =====================================================================================================================
// a Maven repository that exposes classified deployment archives and their SHA-256 checksums
export class MavenPackageRepository extends PackageRepository {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // repository base URL, including the Maven repository mount
    public readonly url: string;
    // name of the basic credential kept by the server
    private readonly _credentialName: string;
    // classifier of the deployment archive, or null for the main artifact
    public readonly classifier: string | null;
    // extension of the deployment archive
    public readonly extension: string;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        id: string,
        name: string,
        url: string,
        credentialName: string,
        classifier: string | null = "bin",
        extension: string = "zip",
    ) {
        super(id, name);
        this.url = normalizeRepositoryUrl(url);
        this._credentialName = credentialName;
        this.classifier = classifier === null ? null : checkMavenPart(classifier, "classifier");
        this.extension = checkMavenPart(extension, "extension");
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override credentialName(): string {
        return this._credentialName;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the credential as it is now, so a rotated credential is used without reloading the configuration
    public credentials(): BasicCredentials {
        const result: BasicCredentials | null = this.credentialSource?.basic(this._credentialName) ?? null;

        if (result === null) {
            throw new Error(
                `Package repository ${this.name} needs the credential "${this._credentialName}", which has not been `
                + "added. An administrator adds it on the Credentials page.",
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // probes a syntactically valid Maven 2 metadata path rather than the bare root (which strict servers such as
    // PackRat reject with HTTP 400); a missing-artifact 404 proves the repository mount and credential were accepted
    public override async check(): Promise<void> {
        const probeUrl: string = this.metadataUrl(CHECK_METADATA_COORDINATE);
        const response: Response = await this.fetchWithCredentials(probeUrl, CHECK_TIMEOUT_MILLISECONDS);

        if (response.status === 404) {
            const isUnknownRepository: boolean = await isUnknownRepositoryResponse(response);

            if (isUnknownRepository) {
                throw new Error(
                    `Could not check Maven repository ${this.name} at ${this.url}: repository does not exist.`,
                );
            }
        }
        else if (!response.ok) {
            throw new Error(httpError("check Maven repository", this.name, this.url, response));
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override async packageVersions(packageNameValue: string): Promise<string[]> {
        let result: string[] = [];
        const coordinate: MavenCoordinate = parseCoordinate(packageNameValue);
        const metadataUrl: string = this.metadataUrl(coordinate);
        const response: Response = await this.fetchWithCredentials(metadataUrl, LIST_TIMEOUT_MILLISECONDS);

        if (!response.ok) {
            throw new Error(httpError("list package versions from", this.name, metadataUrl, response));
        }

        const metadata: string = await response.text();
        const versions: Set<string> = versionsFromMetadata(metadata, metadataUrl);
        result = Array.from(versions);
        result.sort((left, right) => left.localeCompare(right, "en", { numeric: true }));

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public packageUrl(packageNameValue: string, packageVersionValue: string): string {
        const coordinate: MavenCoordinate = parseCoordinate(packageNameValue);
        const packageVersion: string = checkMavenPart(packageVersionValue, "package version");
        const classifierSuffix: string = this.classifier === null ? "" : `-${this.classifier}`;
        const fileName: string =
            `${coordinate.artifactId}-${packageVersion}${classifierSuffix}.${this.extension}`;
        const result: string = `${this.packageDirectoryUrl(coordinate, packageVersion)}/${fileName}`;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public checksumUrl(packageNameValue: string, packageVersionValue: string): string {
        const result: string = `${this.packageUrl(packageNameValue, packageVersionValue)}.sha256`;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // resolves the pinned sha256:<64 hex> archive digest from the repository's .sha256 sidecar, or null when absent
    public override async resolvePackageDigest(
        packageNameValue: string,
        packageVersionValue: string,
    ): Promise<string | null> {
        let result: string | null = null;
        const checksumAddress: string = this.checksumUrl(packageNameValue, packageVersionValue);
        const response: Response = await this.fetchWithCredentials(checksumAddress, LIST_TIMEOUT_MILLISECONDS);

        if (response.ok) {
            const rawBody: string = await response.text();
            const normalizedText: string = rawBody.trim().toLowerCase();
            const tokens: string[] = normalizedText.split(/\s+/);
            const hexDigest: string = tokens[0] ?? "";

            if (!SHA256_HEX_REGEXP.test(hexDigest)) {
                throw new Error(`Maven checksum from ${checksumAddress} is not a valid SHA-256 digest.`);
            }

            result = `sha256:${hexDigest}`;
        }
        else if (response.status !== 404) {
            throw new Error(httpError("read package checksum from", this.name, checksumAddress, response));
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override repositoryWebUrl(): string | null {
        let result: string | null = null;
        const parsedUrl: URL = new URL(this.url);
        const packratMatch: RegExpExecArray | null = PACKRAT_MAVEN_PATH_REGEXP.exec(parsedUrl.pathname);
        const hostLower: string = parsedUrl.hostname.toLowerCase();

        if (packratMatch !== null && packratMatch[1] !== undefined) {
            result = `${parsedUrl.origin}/maven-ui?repository=${encodeURIComponent(packratMatch[1])}`;
        }
        else if (hostLower === "repo1.maven.org" || hostLower === "repo.maven.apache.org") {
            result = "https://central.sonatype.com";
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override packageWebUrl(packageNameValue: string): string | null {
        let result: string | null = null;
        const coordinate: MavenCoordinate | null = tryParseCoordinate(packageNameValue);

        if (coordinate !== null) {
            const parsedUrl: URL = new URL(this.url);
            const packratMatch: RegExpExecArray | null = PACKRAT_MAVEN_PATH_REGEXP.exec(parsedUrl.pathname);
            const hostLower: string = parsedUrl.hostname.toLowerCase();
            const encodedGroup: string = encodeURIComponent(coordinate.groupId);
            const encodedArtifact: string = encodeURIComponent(coordinate.artifactId);

            if (packratMatch !== null && packratMatch[1] !== undefined) {
                const encodedRepo: string = encodeURIComponent(packratMatch[1]);
                result = `${parsedUrl.origin}/maven-ui/package/${encodedRepo}/${encodedGroup}/${encodedArtifact}`;
            }
            else if (hostLower === "repo1.maven.org" || hostLower === "repo.maven.apache.org") {
                result = `https://central.sonatype.com/artifact/${encodedGroup}/${encodedArtifact}`;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override packageVersionWebUrl(packageNameValue: string, packageVersionValue: string): string | null {
        let result: string | null = null;
        const basePackageUrl: string | null = this.packageWebUrl(packageNameValue);
        const safeVersion: string | null = tryCheckMavenPart(packageVersionValue);

        if (basePackageUrl !== null && safeVersion !== null) {
            result = `${basePackageUrl}/${encodeURIComponent(safeVersion)}`;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    private metadataUrl(coordinate: MavenCoordinate): string {
        const result: string = `${this.packageGroupUrl(coordinate)}/maven-metadata.xml`;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    private packageGroupUrl(coordinate: MavenCoordinate): string {
        const groupPath: string = coordinate.groupId.split(".").join("/");
        const result: string = `${this.url}/${groupPath}/${coordinate.artifactId}`;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    private packageDirectoryUrl(coordinate: MavenCoordinate, packageVersion: string): string {
        const result: string = `${this.packageGroupUrl(coordinate)}/${packageVersion}`;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every request uses the server-held credential through Maven-compatible Basic authentication
    private async fetchWithCredentials(address: string, timeoutMilliseconds: number): Promise<Response> {
        const credentials: BasicCredentials = this.credentials();
        const login: string = Buffer.from(`${credentials.userName}:${credentials.password}`).toString("base64");
        let result: Response;

        try {
            result = await fetch(
                address,
                {
                    headers: {
                        Authorization: `Basic ${login}`,
                    },
                    redirect: "manual",
                    signal: AbortSignal.timeout(timeoutMilliseconds),
                },
            );
        }
        catch (error) {
            const reason: string = error instanceof Error ? error.message : String(error);
            throw new Error(`Could not reach ${address} for Maven repository ${this.name}: ${reason}.`);
        }

        return result;
    }
}

// =====================================================================================================================
// repository URLs may include a mount path, but never embedded credentials, a query, or a fragment
function normalizeRepositoryUrl(value: string): string {
    let parsed: URL;

    try {
        parsed = new URL(value.trim());
    }
    catch {
        throw new Error(`Maven repository url "${value}" is not a valid URL.`);
    }

    const isHttp: boolean = parsed.protocol === "http:" || parsed.protocol === "https:";
    const hasCredentials: boolean = parsed.username !== "" || parsed.password !== "";
    const hasQueryOrFragment: boolean = parsed.search !== "" || parsed.hash !== "";
    const isSafe: boolean = isHttp && !hasCredentials && !hasQueryOrFragment;

    if (!isSafe) {
        throw new Error(`Maven repository url "${value}" must be HTTP(S) without credentials, a query, or a fragment.`);
    }

    const result: string = parsed.toString().replace(/\/+$/, "");

    return result;
}

// =====================================================================================================================
// a package name is exactly one group id and one artifact id
function parseCoordinate(value: string): MavenCoordinate {
    const parts: string[] = value.split(":");
    const isValid: boolean = parts.length === 2;

    if (!isValid) {
        throw new Error(`Maven package "${value}" must have the form groupId:artifactId.`);
    }

    const groupId: string = parts[0] ?? "";
    const artifactId: string = parts[1] ?? "";
    checkMavenPart(groupId, "group id");
    checkMavenPart(artifactId, "artifact id");

    const result: MavenCoordinate = {
        groupId,
        artifactId,
    };

    return result;
}

// =====================================================================================================================
// parses a Maven coordinate without throwing when rendering optional external UI links
function tryParseCoordinate(value: string): MavenCoordinate | null {
    let result: MavenCoordinate | null = null;

    try {
        result = parseCoordinate(value);
    }
    catch {
        result = null;
    }

    return result;
}

// =====================================================================================================================
// validates a Maven version or segment without throwing when rendering optional external UI links
function tryCheckMavenPart(value: string): string | null {
    let result: string | null = null;

    try {
        result = checkMavenPart(value, "package version");
    }
    catch {
        result = null;
    }

    return result;
}

// =====================================================================================================================
// a path component cannot be blank, traverse upward, or introduce URL path syntax
function checkMavenPart(value: string, name: string): string {
    const trimmed: string = value.trim();
    const hasParentReference: boolean = trimmed.includes("..");
    const isValid: boolean = MAVEN_PART_REGEXP.test(trimmed) && !hasParentReference;

    if (!isValid) {
        throw new Error(`"${value}" is not a valid Maven ${name}.`);
    }

    const result: string = trimmed;

    return result;
}

// =====================================================================================================================
// Maven metadata is read as data only; versions must also be safe path components
function versionsFromMetadata(metadata: string, metadataUrl: string): Set<string> {
    const result: Set<string> = new Set();
    const versionPattern: RegExp = /<version>\s*([^<]+?)\s*<\/version>/g;
    const hasVersionTag: boolean = metadata.includes("<version>");
    let match: RegExpExecArray | null = versionPattern.exec(metadata);

    if (hasVersionTag && match === null) {
        throw new Error(`Maven metadata from ${metadataUrl} contains an invalid version element.`);
    }

    while (match !== null) {
        const version: string = checkMavenPart(match[1] ?? "", "metadata version");
        result.add(version);
        match = versionPattern.exec(metadata);
    }

    return result;
}

// =====================================================================================================================
// detects explicit unknown-repository 404 JSON responses (such as PackRat's {"error":"unknown_repository"})
async function isUnknownRepositoryResponse(response: Response): Promise<boolean> {
    let result: boolean = false;
    const contentType: string = response.headers.get("content-type") ?? "";

    if (contentType.toLowerCase().includes("application/json")) {
        try {
            const rawBody: string = await response.text();
            const parsed: unknown = JSON.parse(rawBody);

            if (typeof parsed === "object" && parsed !== null && "error" in parsed) {
                const errorCode: unknown = (parsed as { error: unknown }).error;
                result = errorCode === "unknown_repository";
            }
        }
        catch {
            result = false;
        }
    }

    return result;
}

// =====================================================================================================================
// HTTP failures retain the operation, repository, address, and status without exposing credentials
function httpError(operation: string, repositoryName: string, address: string, response: Response): string {
    const statusText: string = response.statusText.trim();
    const status: string = statusText === "" ? `${response.status}` : `${response.status} ${statusText}`;
    const result: string = `Could not ${operation} ${repositoryName} at ${address}: HTTP ${status}.`;

    return result;
}
