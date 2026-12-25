import * as crypto from "node:crypto";
import * as z from "zod";
import type { BasicCredentials } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";

// =====================================================================================================================
// a Docker Registry tag-list response; a repository without tags may use null instead of an empty array
const TagsResponseSchema = z.object({
    name: z.string(),
    tags: z.array(z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/, "a Docker tag")).nullable(),
});

// =====================================================================================================================
// a Docker Registry token response; both field names occur in token services
const TokenResponseSchema = z.object({
    token: z.string().min(1).optional(),
    access_token: z.string().min(1).optional(),
}).refine((value) => value.token !== undefined || value.access_token !== undefined, "a token or access_token");

// =====================================================================================================================
// the parameters of a Bearer authentication challenge
type BearerChallenge = {
    realm: string;
    service: string | null;
    scope: string | null;
};

// =====================================================================================================================
// the authentication schemes that an OCI registry can ask this repository to use
type AuthenticationChallenge = BearerChallenge | "basic";

// =====================================================================================================================
// optional browser UI flavor associated with an OCI registry origin
export type OciWebUiMode = "auto" | "packrat" | "ghcr" | "none";

type ResolvedOciWebUi = "packrat" | "ghcr" | "none";

// =====================================================================================================================
// a package name is lowercase OCI path components, each with Docker's separator rules
const OCI_PACKAGE_NAME_REGEXP: RegExp =
    /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*(?:\/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*)*$/;

// =====================================================================================================================
// a tag begins with a letter, digit or underscore and is at most 128 characters
const DOCKER_TAG_REGEXP: RegExp = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;

// =====================================================================================================================
// a canonical OCI SHA-256 content digest
const OCI_SHA256_DIGEST_REGEXP: RegExp = /^sha256:[0-9a-f]{64}$/;

// =====================================================================================================================
// manifest media types accepted when resolving a tag's immutable Docker-Content-Digest
const OCI_MANIFEST_ACCEPT_HEADER: string = [
    "application/vnd.oci.image.index.v1+json",
    "application/vnd.oci.image.manifest.v1+json",
    "application/vnd.docker.distribution.manifest.list.v2+json",
    "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");

// =====================================================================================================================
// one timeout covers every page, token request and retry of a version listing
const LIST_TIMEOUT_MILLISECONDS: number = 30_000;

// =====================================================================================================================
// a registry health check gets its own overall timeout
const CHECK_TIMEOUT_MILLISECONDS: number = 10_000;

// =====================================================================================================================
// pagination is bounded even when a registry keeps producing new next links
const MAXIMUM_PAGE_COUNT: number = 100;

// =====================================================================================================================
// a generic OCI package repository, read through the Docker Registry HTTP API
export class OciPackageRepository extends PackageRepository {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // registry origin, with no trailing slash
    public readonly url: string;
    // tags that this repository treats as package versions
    private readonly tagPattern: RegExp;
    // name of the optional basic credential kept by the server
    private readonly _credentialName: string | null;
    // resolved browser UI flavor used to construct external package and tag detail links
    private readonly webUi: ResolvedOciWebUi;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        id: string,
        name: string,
        url: string = "https://ghcr.io",
        tagPattern: string = ".*",
        credentialName: string | null = null,
        webUiMode: OciWebUiMode = "auto",
    ) {
        super(id, name);
        this.url = normalizeRegistryUrl(url);
        this.tagPattern = compileTagPattern(tagPattern);
        this._credentialName = credentialName;
        this.webUi = resolveOciWebUi(this.url, name, webUiMode);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override credentialName(): string | null {
        return this._credentialName;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the credential as it is now, or null for anonymous access; a missing configured credential says where to add it
    public credentials(): BasicCredentials | null {
        let result: BasicCredentials | null = null;

        if (this._credentialName !== null) {
            result = this.credentialSource?.basic(this._credentialName) ?? null;

            if (result === null) {
                throw new Error(
                    `Package repository ${this.name} needs the credential "${this._credentialName}", which has not been `
                    + "added. An administrator adds it on the Credentials page.",
                );
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the registry is usable when its API root answers through the same authentication flow as a version listing
    public override async check(): Promise<void> {
        const address: string = `${this.url}/v2/`;
        const signal: AbortSignal = AbortSignal.timeout(CHECK_TIMEOUT_MILLISECONDS);
        const response: Response = await this.fetchWithAuthentication(address, signal);

        if (!response.ok) {
            throw new Error(httpError("check OCI repository", this.name, address, response));
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // lists matching tags once, in natural ascending order, following only bounded same-origin next links
    public override async packageVersions(packageNameValue: string): Promise<string[]> {
        const packageName: string = checkOciPackageName(packageNameValue);
        const tags: Set<string> = new Set();
        const visitedPages: Set<string> = new Set();
        const signal: AbortSignal = AbortSignal.timeout(LIST_TIMEOUT_MILLISECONDS);
        let pageUrl: string | null = `${this.url}/v2/${packageName}/tags/list`;
        let pageCount: number = 0;

        while (pageUrl !== null) {
            if (visitedPages.has(pageUrl)) {
                throw new Error(`OCI repository ${this.name} returned a pagination loop at ${pageUrl}.`);
            }

            if (pageCount >= MAXIMUM_PAGE_COUNT) {
                throw new Error(`OCI repository ${this.name} exceeded ${MAXIMUM_PAGE_COUNT} tag-list pages.`);
            }

            visitedPages.add(pageUrl);
            pageCount += 1;

            const response: Response = await this.fetchWithAuthentication(pageUrl, signal);

            if (!response.ok) {
                throw new Error(httpError("list package versions from", this.name, pageUrl, response));
            }

            const pageTags: string[] = await tagsFromResponse(response, pageUrl);

            for (const tag of pageTags) {
                if (this.tagPattern.test(tag)) {
                    tags.add(tag);
                }
            }

            pageUrl = this.nextPageUrl(response.headers.get("link"), pageUrl);
        }

        const result: string[] = Array.from(tags);
        result.sort((left, right) => left.localeCompare(right, "en", { numeric: true }));

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the registry host and optional port used by Docker login
    public registryHost(): string {
        const result: string = new URL(this.url).host;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // an image reference has no scheme: host[:port]/nested/package:tag (or :tag@sha256:<digest> when pinned)
    public imageReference(
        packageNameValue: string,
        packageVersionValue: string,
        packageDigestValue: string | null = null,
    ): string {
        const packageName: string = checkOciPackageName(packageNameValue);
        const packageVersion: string = checkDockerTag(packageVersionValue);
        let result: string = `${this.registryHost()}/${packageName}:${packageVersion}`;

        if (packageDigestValue !== null && packageDigestValue.trim() !== "") {
            const digest: string = checkOciDigest(packageDigestValue);
            result = `${result}@${digest}`;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // resolves the immutable sha256 manifest digest for a tag via the Docker Registry HTTP API v2
    public override async resolvePackageDigest(
        packageNameValue: string,
        packageVersionValue: string,
    ): Promise<string | null> {
        const packageName: string = checkOciPackageName(packageNameValue);
        const packageVersion: string = checkDockerTag(packageVersionValue);
        const address: string = `${this.url}/v2/${packageName}/manifests/${packageVersion}`;
        const signal: AbortSignal = AbortSignal.timeout(CHECK_TIMEOUT_MILLISECONDS);
        const extraHeaders: Record<string, string> = {
            Accept: OCI_MANIFEST_ACCEPT_HEADER,
        };
        const headResponse: Response = await this.fetchWithAuthentication(address, signal, "HEAD", extraHeaders);
        let result: string | null = null;

        if (headResponse.ok) {
            result = parseDigestHeader(headResponse.headers.get("docker-content-digest"));
        }
        else if (headResponse.status === 404) {
            throw new Error(
                `Tag "${packageVersion}" was not found for "${packageName}" in OCI repository ${this.name}.`,
            );
        }
        else if (headResponse.status !== 405) {
            throw new Error(httpError("resolve manifest digest from", this.name, address, headResponse));
        }

        if (result === null) {
            const getResponse: Response = await this.fetchWithAuthentication(address, signal, "GET", extraHeaders);

            if (getResponse.status === 404) {
                throw new Error(
                    `Tag "${packageVersion}" was not found for "${packageName}" in OCI repository ${this.name}.`,
                );
            }

            if (!getResponse.ok) {
                throw new Error(httpError("resolve manifest digest from", this.name, address, getResponse));
            }

            result = parseDigestHeader(getResponse.headers.get("docker-content-digest"));

            if (result === null) {
                const rawBytes: Buffer = Buffer.from(await getResponse.arrayBuffer());
                result = `sha256:${crypto.createHash("sha256").update(rawBytes).digest("hex")}`;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override repositoryWebUrl(): string | null {
        let result: string | null = null;

        if (this.webUi === "packrat") {
            result = `${this.url}/oci-ui`;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override packageWebUrl(packageNameValue: string): string | null {
        let result: string | null = null;
        const safeName: string | null = tryCheckOciPackageName(packageNameValue);

        if (safeName !== null) {
            if (this.webUi === "packrat") {
                result = `${this.url}/oci-ui/repository/${encodeURIComponent(safeName)}`;
            }
            else if (this.webUi === "ghcr") {
                const encodedSegments: string = safeName.split("/").map(encodeURIComponent).join("/");
                result = `https://ghcr.io/${encodedSegments}`;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override packageVersionWebUrl(packageNameValue: string, packageVersionValue: string): string | null {
        let result: string | null = null;
        const safeName: string | null = tryCheckOciPackageName(packageNameValue);
        const safeTag: string | null = tryCheckDockerTag(packageVersionValue);

        if (safeName !== null && safeTag !== null) {
            if (this.webUi === "packrat") {
                const encodedRepo: string = encodeURIComponent(safeName);
                const encodedTag: string = encodeURIComponent(safeTag);
                result = `${this.url}/oci-ui/repository/${encodedRepo}?reference=${encodedTag}`;
            }
            else if (this.webUi === "ghcr") {
                const encodedSegments: string = safeName.split("/").map(encodeURIComponent).join("/");
                result = `https://ghcr.io/${encodedSegments}:${encodeURIComponent(safeTag)}`;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks anonymously first, then answers one supported challenge; a challenged retry is never challenged again
    private async fetchWithAuthentication(
        address: string,
        signal: AbortSignal,
        method: "GET" | "HEAD" = "GET",
        extraHeaders: Record<string, string> = {},
    ): Promise<Response> {
        const credentials: BasicCredentials | null = this.credentials();
        let result: Response = await this.fetch(address, null, signal, method, extraHeaders);

        if (result.status === 401) {
            const challenge: AuthenticationChallenge = authenticationChallenge(result.headers.get("www-authenticate"));

            if (challenge === "basic") {
                if (credentials === null) {
                    throw new Error(`OCI repository ${this.name} requires a configured Basic credential.`);
                }

                result = await this.fetch(address, basicAuthorization(credentials), signal, method, extraHeaders);
            }
            else {
                const token: string = await this.bearerToken(challenge, credentials, signal);
                result = await this.fetch(address, `Bearer ${token}`, signal, method, extraHeaders);
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // gets a bearer token anonymously across origins, but sends configured Basic credentials only to the registry origin
    private async bearerToken(
        challenge: BearerChallenge,
        credentials: BasicCredentials | null,
        signal: AbortSignal,
    ): Promise<string> {
        const realm: URL = tokenRealm(challenge.realm);
        const registry: URL = new URL(this.url);
        const isSameOrigin: boolean = realm.origin === registry.origin;
        const shouldRefuseCredentials: boolean = credentials !== null && !isSameOrigin;

        if (shouldRefuseCredentials) {
            throw new Error(
                `OCI repository ${this.name} refuses to send credential "${this._credentialName}" `
                + `to cross-origin token realm ${realm.origin}.`,
            );
        }

        if (challenge.service !== null) {
            realm.searchParams.set("service", challenge.service);
        }

        if (challenge.scope !== null) {
            realm.searchParams.set("scope", challenge.scope);
        }

        const authorization: string | null = credentials === null ? null : basicAuthorization(credentials);
        const response: Response = await this.fetch(realm.toString(), authorization, signal);

        if (!response.ok) {
            throw new Error(httpError("get an OCI access token from", this.name, realm.toString(), response));
        }

        const result: string = await tokenFromResponse(response, realm.toString());

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // fetch failures include the operation's address; no response is followed through a redirect automatically
    private async fetch(
        address: string,
        authorization: string | null,
        signal: AbortSignal,
        method: "GET" | "HEAD" = "GET",
        extraHeaders: Record<string, string> = {},
    ): Promise<Response> {
        const headers: Record<string, string> = {
            ...extraHeaders,
        };

        if (authorization !== null) {
            headers.Authorization = authorization;
        }

        let result: Response;

        try {
            result = await fetch(
                address,
                {
                    method,
                    headers,
                    redirect: "manual",
                    signal,
                },
            );
        }
        catch (error) {
            throw new Error(`Could not reach ${address} for OCI repository ${this.name}: ${errorReason(error)}.`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the one next link that this registry origin may provide
    private nextPageUrl(linkHeader: string | null, currentUrl: string): string | null {
        let result: string | null = null;

        if (linkHeader !== null) {
            const linkPattern: RegExp = /<([^>]*)>\s*([^,]*)/g;
            let match: RegExpExecArray | null = linkPattern.exec(linkHeader);
            let hasLink: boolean = false;

            while (match !== null) {
                hasLink = true;
                const parameters: string = match[2] ?? "";
                const relationMatch: RegExpExecArray | null =
                    /(?:^|;)\s*rel\s*=\s*(?:"([^"]*)"|([^;\s,]+))/i.exec(parameters);
                const quotedRelations: string | undefined = relationMatch?.[1];
                const plainRelations: string | undefined = relationMatch?.[2];
                const relations: string = quotedRelations ?? plainRelations ?? "";
                const isNext: boolean = relations.split(/\s+/).some((relation) => relation.toLowerCase() === "next");

                if (isNext) {
                    result = sameOriginPage(match[1] ?? "", currentUrl, this.url);
                }

                match = linkPattern.exec(linkHeader);
            }

            const isBlank: boolean = linkHeader.trim() === "";
            const isMalformed: boolean = !hasLink && !isBlank;

            if (isMalformed) {
                throw new Error(`OCI repository ${this.name} returned a malformed Link header.`);
            }
        }

        return result;
    }
}

// =====================================================================================================================
// determines which web UI URL layout applies to an OCI registry origin when webUiMode is "auto" or explicit
function resolveOciWebUi(normalizedUrl: string, repositoryName: string, mode: OciWebUiMode): ResolvedOciWebUi {
    let result: ResolvedOciWebUi = "none";

    if (mode !== "auto") {
        result = mode;
    }
    else {
        const hostname: string = new URL(normalizedUrl).hostname.toLowerCase();
        const lowerName: string = repositoryName.toLowerCase();

        if (hostname === "ghcr.io") {
            result = "ghcr";
        }
        else if (hostname.includes("packrat") || lowerName.includes("packrat")) {
            result = "packrat";
        }
    }

    return result;
}

// =====================================================================================================================
// validates an OCI package name without throwing when building optional browser UI links
function tryCheckOciPackageName(value: string): string | null {
    let result: string | null = null;

    try {
        result = checkOciPackageName(value.trim());
    }
    catch {
        result = null;
    }

    return result;
}

// =====================================================================================================================
// validates a Docker tag without throwing when building optional browser UI links
function tryCheckDockerTag(value: string): string | null {
    let result: string | null = null;

    try {
        result = checkDockerTag(value.trim());
    }
    catch {
        result = null;
    }

    return result;
}

// =====================================================================================================================
// only an HTTP(S) registry origin is accepted, so no credentials or path can change the API or image reference meaning
function normalizeRegistryUrl(value: string): string {
    let url: URL;

    try {
        url = new URL(value.trim());
    }
    catch {
        throw new Error(`OCI registry url "${value}" is not a valid URL.`);
    }

    const isHttp: boolean = url.protocol === "http:" || url.protocol === "https:";
    const isRoot: boolean = url.pathname === "/";
    const hasCredentials: boolean = url.username !== "" || url.password !== "";
    const hasQueryOrFragment: boolean = url.search !== "" || url.hash !== "";
    const isSafe: boolean = isHttp && isRoot && !hasCredentials && !hasQueryOrFragment;

    if (!isSafe) {
        throw new Error(`OCI registry url "${value}" must be an HTTP(S) origin without a path or credentials.`);
    }

    const result: string = url.origin;

    return result;
}

// =====================================================================================================================
// configuration accepts a pattern string only when JavaScript can compile it
function compileTagPattern(value: string): RegExp {
    let result: RegExp;

    try {
        result = new RegExp(value);
    }
    catch (error) {
        throw new Error(`OCI tagPattern "${value}" is not a usable regular expression: ${errorReason(error)}.`);
    }

    return result;
}

// =====================================================================================================================
// a package path cannot traverse, change case or introduce URL syntax into the registry endpoint
function checkOciPackageName(value: string): string {
    const isShortEnough: boolean = value.length <= 255;
    const hasValidSyntax: boolean = OCI_PACKAGE_NAME_REGEXP.test(value);
    const isValid: boolean = isShortEnough && hasValidSyntax;

    if (!isValid) {
        throw new Error(`"${value}" is not a lowercase nested OCI package name.`);
    }

    return value;
}

// =====================================================================================================================
// a package version used in an image reference is exactly one valid Docker tag
function checkDockerTag(value: string): string {
    if (!DOCKER_TAG_REGEXP.test(value)) {
        throw new Error(`"${value}" is not a valid Docker tag.`);
    }

    return value;
}

// =====================================================================================================================
// validates and normalizes an OCI sha256 content digest
function checkOciDigest(value: string): string {
    const normalized: string = value.trim().toLowerCase();

    if (!OCI_SHA256_DIGEST_REGEXP.test(normalized)) {
        throw new Error(`"${value}" is not a valid sha256 OCI digest (expected sha256:<64 hex characters>).`);
    }

    return normalized;
}

// =====================================================================================================================
// extracts a valid sha256 digest from a Docker-Content-Digest header; null when missing or another algorithm
function parseDigestHeader(value: string | null): string | null {
    let result: string | null = null;

    if (value !== null) {
        const normalized: string = value.trim().toLowerCase();

        if (OCI_SHA256_DIGEST_REGEXP.test(normalized)) {
            result = normalized;
        }
    }

    return result;
}

// =====================================================================================================================
// parses Basic or Bearer with its realm, service and scope; malformed and unsupported challenges are readable errors
function authenticationChallenge(header: string | null): AuthenticationChallenge {
    let result: AuthenticationChallenge;
    const schemeMatch: RegExpExecArray | null = /^\s*(Basic|Bearer)(?:\s+([\s\S]*))?\s*$/i.exec(header ?? "");

    if (schemeMatch === null) {
        throw new Error("OCI registry returned 401 without a supported Basic or Bearer WWW-Authenticate challenge.");
    }

    const scheme: string = (schemeMatch[1] ?? "").toLowerCase();

    if (scheme === "basic") {
        result = "basic";
    }
    else {
        result = bearerChallenge(schemeMatch[2] ?? "");
    }

    return result;
}

// =====================================================================================================================
// quoted challenge parameters may contain commas and escaped quotes
function bearerChallenge(parameters: string): BearerChallenge {
    const values: Map<string, string> = new Map();
    const parameterPattern: RegExp = /([A-Za-z][A-Za-z0-9_-]*)\s*=\s*(?:"((?:\\.|[^"])*)"|([^,\s]+))/g;
    let match: RegExpExecArray | null = parameterPattern.exec(parameters);
    let consumedLength: number = 0;

    while (match !== null) {
        const betweenParameters: string = parameters.slice(consumedLength, match.index);
        const isComma: boolean = /^\s*,\s*$/.test(betweenParameters);
        const isFirstParameter: boolean = consumedLength === 0;
        const isLeadingWhitespace: boolean = isFirstParameter && betweenParameters.trim() === "";
        const isSeparator: boolean = isComma || isLeadingWhitespace;

        if (!isSeparator) {
            throw new Error("OCI registry returned a malformed Bearer WWW-Authenticate challenge.");
        }

        const name: string = (match[1] ?? "").toLowerCase();
        const quotedValue: string | undefined = match[2];
        const plainValue: string | undefined = match[3];
        const value: string = (quotedValue ?? plainValue ?? "").replace(/\\(.)/g, "$1");
        values.set(name, value);
        consumedLength = match.index + match[0].length;
        match = parameterPattern.exec(parameters);
    }

    const remainder: string = parameters.slice(consumedLength);
    const realm: string = values.get("realm") ?? "";
    const hasRealm: boolean = realm !== "";
    const hasTrailingInput: boolean = remainder.trim() !== "";
    const isValid: boolean = hasRealm && !hasTrailingInput;

    if (!isValid) {
        throw new Error("OCI registry returned a Bearer challenge without a usable realm.");
    }

    const result: BearerChallenge = {
        realm,
        service: values.get("service") ?? null,
        scope: values.get("scope") ?? null,
    };

    return result;
}

// =====================================================================================================================
// a token realm is an HTTP(S) URL without user information; its own query parameters are preserved
function tokenRealm(value: string): URL {
    let result: URL;

    try {
        result = new URL(value);
    }
    catch {
        throw new Error(`OCI token realm "${value}" is not a valid URL.`);
    }

    const isHttp: boolean = result.protocol === "http:" || result.protocol === "https:";
    const hasCredentials: boolean = result.username !== "" || result.password !== "";
    const isSafe: boolean = isHttp && !hasCredentials;

    if (!isSafe) {
        throw new Error(`OCI token realm "${value}" must be an HTTP(S) URL without credentials.`);
    }

    return result;
}

// =====================================================================================================================
// builds the Basic value only at a registry Basic retry or a token request that has a configured credential
function basicAuthorization(credentials: BasicCredentials): string {
    const login: string = Buffer.from(`${credentials.userName}:${credentials.password}`).toString("base64");
    const result: string = `Basic ${login}`;

    return result;
}

// =====================================================================================================================
// reads and validates one registry tag-list page, including malformed JSON in the same readable failure
async function tagsFromResponse(response: Response, address: string): Promise<string[]> {
    const body: unknown = await readJson(response, `OCI tag-list response from ${address}`);
    const parsed: z.ZodSafeParseResult<z.infer<typeof TagsResponseSchema>> = TagsResponseSchema.safeParse(body);

    if (!parsed.success) {
        throw new Error(`OCI tag-list response from ${address} has an invalid shape: ${parsed.error.issues[0]?.message}.`);
    }

    const result: string[] = parsed.data.tags ?? [];

    return result;
}

// =====================================================================================================================
// reads and validates one token response, accepting either standardized token field name
async function tokenFromResponse(response: Response, address: string): Promise<string> {
    const body: unknown = await readJson(response, `OCI token response from ${address}`);
    const parsed: z.ZodSafeParseResult<z.infer<typeof TokenResponseSchema>> = TokenResponseSchema.safeParse(body);

    if (!parsed.success) {
        throw new Error(`OCI token response from ${address} has an invalid shape: ${parsed.error.issues[0]?.message}.`);
    }

    const token: string | undefined = parsed.data.token;
    const result: string = token ?? parsed.data.access_token ?? "";

    return result;
}

// =====================================================================================================================
// JSON syntax errors name the response rather than escaping as an unexplained parser exception
async function readJson(response: Response, description: string): Promise<unknown> {
    let result: unknown;

    try {
        result = await response.json();
    }
    catch (error) {
        throw new Error(`${description} is not valid JSON: ${errorReason(error)}.`);
    }

    return result;
}

// =====================================================================================================================
// a next target may be relative, but it must stay on the registry origin and use its HTTP(S) protocol
function sameOriginPage(target: string, currentUrl: string, registryUrl: string): string {
    let page: URL;

    try {
        page = new URL(target, currentUrl);
    }
    catch {
        throw new Error(`OCI registry returned an invalid next page "${target}".`);
    }

    const registry: URL = new URL(registryUrl);
    const isSameOrigin: boolean = page.origin === registry.origin;
    const hasCredentials: boolean = page.username !== "" || page.password !== "";
    const isSafe: boolean = isSameOrigin && !hasCredentials;

    if (!isSafe) {
        throw new Error(`OCI registry returned a cross-origin or credentialed next page "${target}".`);
    }

    const result: string = page.toString();

    return result;
}

// =====================================================================================================================
// HTTP failures retain the operation, repository and status without dumping a response body
function httpError(operation: string, repositoryName: string, address: string, response: Response): string {
    const statusText: string = response.statusText.trim();
    const status: string = statusText === "" ? `${response.status}` : `${response.status} ${statusText}`;
    const result: string = `Could not ${operation} ${repositoryName} at ${address}: HTTP ${status}.`;

    return result;
}

// =====================================================================================================================
// errors thrown by fetch and response parsers are converted to text without assuming an Error instance
function errorReason(error: unknown): string {
    const result: string = error instanceof Error ? error.message : String(error);

    return result;
}
