import type { BasicCredentials } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";

// =====================================================================================================================
// the JSON payload returned by a NuGet v3 flat-container package version index
type PackageIndexJson = {
    versions?: unknown;
};

// how long to wait for the repository when it is only asked whether it can be used
const CHECK_TIMEOUT_MILLISECONDS: number = 10_000;

// =====================================================================================================================
// matches a PackRat NuGet v3 service index path (/nuget/<repositoryName>/v3/index.json or /nuget/v3/index.json)
const PACKRAT_NUGET_PATH_REGEXP: RegExp = /^\/nuget(?:\/([a-z0-9][a-z0-9-]*))?\/v3\/index\.json$/i;

// =====================================================================================================================
// a NuGet v3 package repository (such as a PackRat NuGet feed), read through its NuGet v3 flat-container endpoints
export class NugetPackageRepository extends PackageRepository {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // NuGet v3 index url of the package repository
    public url: string;
    // name of the credential, kept by the server, that holds the user name and password for basic authentication
    private readonly _credentialName: string;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(id: string, name: string, url: string, credentialName: string) {
        super(id, name);
        this.url = url;
        this._credentialName = credentialName;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override credentialName(): string {
        return this._credentialName;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the credential as it is now. It is looked up when it is used, not when the package repository is created, so that
    // a configuration can be read, and checked, on a machine that does not have it, and a changed credential is used at
    // once. One that has not been added is an error that says where to add it.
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
    // finds out whether the repository answers its index with the credential: the credential must be there, and the
    // repository must accept it
    public override async check(): Promise<void> {
        const response: Response = await this.fetchWithCredentials(this.url, CHECK_TIMEOUT_MILLISECONDS);
        const isAuthRejected: boolean = response.status === 401 || response.status === 403;

        if (isAuthRejected) {
            throw new Error(
                `${this.name} did not accept the credential "${this._credentialName}" (${response.status} `
                + `${response.statusText}).`,
            );
        }

        if (!response.ok) {
            throw new Error(`${this.name} answered ${response.status} ${response.statusText} at ${this.url}.`);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // constructs the NuGet v3 flat-container .nupkg download URL for an exact package name and version
    public packageUrl(packageNameValue: string, packageVersionValue: string): string {
        const packageName: string = safePathPart(packageNameValue, "package name").toLowerCase();
        const packageVersion: string = safePathPart(packageVersionValue, "package version").toLowerCase();
        const baseUrl: string = this.url.replace(/\/v3\/index\.json$/i, "/v3-flatcontainer/");
        const result: string = new URL(
            `${packageName}/${packageVersion}/${packageName}.${packageVersion}.nupkg`,
            baseUrl,
        ).toString();

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // lists the published versions of a package from its NuGet v3 flat-container index.json
    public override async packageVersions(packageNameValue: string): Promise<string[]> {
        const packageName: string = safePathPart(packageNameValue, "package name").toLowerCase();
        const baseUrl: string = this.url.replace(/\/v3\/index\.json$/i, "/v3-flatcontainer/");
        const indexUrl: string = new URL(`${packageName}/index.json`, baseUrl).toString();
        const response: Response = await this.fetchWithCredentials(indexUrl, 10_000);

        if (!response.ok) {
            throw new Error(`Could not read package index ${indexUrl}: ${response.status} ${response.statusText}.`);
        }

        let result: string[] = [];

        // the index is untrusted json, so only a versions array of non-blank strings is accepted
        const packageIndex: PackageIndexJson = await response.json() as PackageIndexJson;

        if (Array.isArray(packageIndex.versions)) {
            result = packageIndex.versions.filter(isNonBlankString);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override repositoryWebUrl(): string | null {
        let result: string | null = null;
        const parsedUrl: URL | null = tryParseHttpUrl(this.url);

        if (parsedUrl !== null) {
            const isPackrat: boolean = PACKRAT_NUGET_PATH_REGEXP.test(parsedUrl.pathname);
            const isNugetOrg: boolean = parsedUrl.hostname.toLowerCase() === "api.nuget.org";

            if (isPackrat) {
                result = `${parsedUrl.origin}/nuget-ui`;
            }
            else if (isNugetOrg) {
                result = "https://www.nuget.org/packages";
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override packageWebUrl(packageNameValue: string): string | null {
        let result: string | null = null;
        const parsedUrl: URL | null = tryParseHttpUrl(this.url);
        const safeName: string | null = trySafePathPart(packageNameValue);

        if (parsedUrl !== null && safeName !== null) {
            const encodedName: string = encodeURIComponent(safeName);
            const isPackrat: boolean = PACKRAT_NUGET_PATH_REGEXP.test(parsedUrl.pathname);
            const isNugetOrg: boolean = parsedUrl.hostname.toLowerCase() === "api.nuget.org";

            if (isPackrat) {
                result = `${parsedUrl.origin}/nuget-ui/package/${encodedName}`;
            }
            else if (isNugetOrg) {
                result = `https://www.nuget.org/packages/${encodedName}`;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override packageVersionWebUrl(packageNameValue: string, packageVersionValue: string): string | null {
        let result: string | null = null;
        const parsedUrl: URL | null = tryParseHttpUrl(this.url);
        const safeName: string | null = trySafePathPart(packageNameValue);
        const safeVersion: string | null = trySafePathPart(packageVersionValue);

        if (parsedUrl !== null && safeName !== null && safeVersion !== null) {
            const encodedName: string = encodeURIComponent(safeName);
            const encodedVersion: string = encodeURIComponent(safeVersion);
            const isPackrat: boolean = PACKRAT_NUGET_PATH_REGEXP.test(parsedUrl.pathname);
            const isNugetOrg: boolean = parsedUrl.hostname.toLowerCase() === "api.nuget.org";

            if (isPackrat) {
                result = `${parsedUrl.origin}/nuget-ui/package/${encodedName}?version=${encodedVersion}`;
            }
            else if (isNugetOrg) {
                result = `https://www.nuget.org/packages/${encodedName}/${encodedVersion}`;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the way the repository is asked for something, with its credential
    private async fetchWithCredentials(address: string, timeoutMilliseconds: number): Promise<Response> {
        const credentials: BasicCredentials = this.credentials();
        const login: string = Buffer.from(`${credentials.userName}:${credentials.password}`).toString("base64");
        const result: Response = await fetch(
            address,
            {
                headers: {
                    Authorization: `Basic ${login}`,
                },
                signal: AbortSignal.timeout(timeoutMilliseconds),
            },
        );

        return result;
    }
}

// =====================================================================================================================
// parses an HTTP(S) URL safely without throwing when building optional browser links
function tryParseHttpUrl(value: string): URL | null {
    let result: URL | null = null;

    try {
        const parsed: URL = new URL(value.trim());

        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
            result = parsed;
        }
    }
    catch {
        result = null;
    }

    return result;
}

// =====================================================================================================================
// validates a NuGet path segment without throwing when building optional browser links
function trySafePathPart(value: string): string | null {
    let result: string | null = null;

    try {
        result = safePathPart(value, "segment");
    }
    catch {
        result = null;
    }

    return result;
}

// =====================================================================================================================
// checks that a package name or version segment is non-empty and free of path traversal or control characters
function safePathPart(value: string, name: string): string {
    const result: string = value.trim();

    if (!result) {
        throw new Error(`${name} is required.`);
    }

    const hasSlash: boolean = result.includes("/");
    const hasBackslash: boolean = result.includes("\\");
    const hasPathSeparator: boolean = hasSlash || hasBackslash;
    const hasParentReference: boolean = result.includes("..");
    const hasControlCharacter: boolean = /[\x00-\x1f]/.test(result);
    const isUnsafe: boolean = hasPathSeparator || hasParentReference || hasControlCharacter;

    if (isUnsafe) {
        throw new Error(`${name} contains unsafe path characters.`);
    }

    return result;
}

// =====================================================================================================================
// true for a string with at least one non-blank character
function isNonBlankString(item: unknown): item is string {
    let result: boolean = false;

    if (typeof item === "string") {
        const trimmedLength: number = item.trim().length;

        result = trimmedLength > 0;
    }

    return result;
}
