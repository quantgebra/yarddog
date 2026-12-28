import * as fs from "node:fs";
import * as url from "node:url";
import * as z from "zod";
import * as parseConfigModule from "@quantgebra/workdog-config/utils/parse-config.js";

// non-empty trimmed text field shared by server version metadata schemas
const trimmedTextSchema: z.ZodType<string> = z.string().trim();
const nonEmptyTextSchema: z.ZodType<string> = trimmedTextSchema.pipe(z.string().min(1));
const nullableTextSchema: z.ZodType<string | null> = nonEmptyTextSchema.nullable();

// =====================================================================================================================
// wire shape of yarddog-server/build-info.json stamped at container or release build time
export const ServerVersionJsonSchema = z.object({
    version: nonEmptyTextSchema,
    commit: nullableTextSchema,
    builtAt: nullableTextSchema,
});

export type ServerVersionJsonType = z.infer<typeof ServerVersionJsonSchema>;

// =====================================================================================================================
// minimal subset of yarddog-server/package.json read when no stamped build-info.json file is present
const PackageVersionJsonSchema = z.object({ version: nonEmptyTextSchema });

type PackageVersionJsonType = z.infer<typeof PackageVersionJsonSchema>;

// =====================================================================================================================
// immutable server build version metadata exposed by GET /api/health, MCP initialize, and the Web UI brand header
export class ServerVersion {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // default location of the stamped build metadata file beside yarddog-server/package.json
    public static readonly DEFAULT_BUILD_INFO_PATH: string = url.fileURLToPath(
        new URL("../../build-info.json", import.meta.url),
    );
    // default location of yarddog-server/package.json used for unstamped local development builds
    public static readonly DEFAULT_PACKAGE_JSON_PATH: string = url.fileURLToPath(
        new URL("../../package.json", import.meta.url),
    );

    // -----------------------------------------------------------------------------------------------------------------
    // reads yarddog-server/build-info.json when present; otherwise falls back to <package.json version>-dev
    public static load(
        buildInfoPath: string = ServerVersion.DEFAULT_BUILD_INFO_PATH,
        packageJsonPath: string = ServerVersion.DEFAULT_PACKAGE_JSON_PATH,
    ): ServerVersion {
        let result: ServerVersion;

        if (fs.existsSync(buildInfoPath)) {
            result = ServerVersion.readStampedFile(buildInfoPath);
        }
        else {
            result = ServerVersion.readDevelopmentFallback(packageJsonPath);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // parses and validates a stamped build-info.json file
    private static readStampedFile(filePath: string): ServerVersion {
        const rawText: string = fs.readFileSync(filePath, "utf8");
        let parsedJson: unknown;

        try {
            parsedJson = JSON.parse(rawText);
        }
        catch {
            throw new Error(`invalid_server_version_json: ${filePath}`);
        }

        const validated: ServerVersionJsonType = parseConfigModule.parseConfig(
            ServerVersionJsonSchema,
            parsedJson,
            `invalid_server_version: ${filePath}`,
        );
        const result: ServerVersion = new ServerVersion(validated.version, validated.commit, validated.builtAt);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // constructs the local development fallback version from yarddog-server/package.json
    private static readDevelopmentFallback(packageJsonPath: string): ServerVersion {
        let baseVersion: string = "0.0.0";

        if (fs.existsSync(packageJsonPath)) {
            const rawText: string = fs.readFileSync(packageJsonPath, "utf8");
            const parsedJson: unknown = JSON.parse(rawText);
            const validated: PackageVersionJsonType = parseConfigModule.parseConfig(
                PackageVersionJsonSchema,
                parsedJson,
                `invalid_package_json: ${packageJsonPath}`,
            );
            baseVersion = validated.version;
        }

        const result: ServerVersion = new ServerVersion(`${baseVersion}-dev`, null, null);

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // build version string, such as 0.1.0-142-b7eb5e2 or 0.1.0-dev
    public readonly version: string;
    // full git commit SHA recorded at build time, or null in unstamped local runs
    public readonly commit: string | null;
    // ISO-8601 UTC timestamp recorded at build time, or null in unstamped local runs
    public readonly builtAt: string | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(version: string, commit: string | null, builtAt: string | null) {
        this.version = version;
        this.commit = commit;
        this.builtAt = builtAt;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // 7-character short git commit SHA for compact JSON display, or null when no commit was stamped
    public shortCommit(): string | null {
        let result: string | null = null;

        if (this.commit !== null) {
            result = this.commit.slice(0, 7);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // v-prefixed version label shown under the YardDog brand title
    public displayVersion(): string {
        const result: string = this.version.startsWith("v") ? this.version : `v${this.version}`;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // hover tooltip text showing the commit hash and build timestamp for the brand version subtitle
    public tooltipText(): string {
        let result: string = "Local development build";
        const parts: string[] = [];

        if (this.commit !== null) {
            parts.push(`Commit ${this.commit}`);
        }

        if (this.builtAt !== null) {
            parts.push(`Built ${this.builtAt}`);
        }

        if (parts.length > 0) {
            result = parts.join(" · ");
        }

        return result;
    }
}
