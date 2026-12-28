import * as fs from "node:fs";
import * as path from "node:path";
import * as url from "node:url";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { Database } from "@quantgebra/yarddog-server/Database.ts";
import { GrantRule } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";
import type { GrantRuleJsonType } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";

// =====================================================================================================================
// how Express trusts X-Forwarded-* headers from reverse proxies: false (never), true, a hop count, or subnet names/CIDRs
export type TrustProxySetting = boolean | number | string;

// =====================================================================================================================
// where the deploy server finds what it is made of: the plugins, the config repositories, the database, and the data
// subdirectories
export class DeployServerConfig {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    // the folder that holds everything the server writes: YARDDOG_DATA, which defaults to yarddog-data in the folder
    // the server runs in
    public static dataDirectoryFrom(environment: NodeJS.ProcessEnv): string {
        const result: string = path.resolve(environment.YARDDOG_DATA?.trim() || "yarddog-data");

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the records database location: YARDDOG_DATABASE_URL or DATABASE_URL (a postgres:// or postgresql:// URL for
    // PostgreSQL), or yarddog.sqlite in the data folder
    public static databasePathFrom(environment: NodeJS.ProcessEnv): string {
        let result: string;
        const yarddogDatabaseUrl: string = environment.YARDDOG_DATABASE_URL?.trim() ?? "";
        const databaseUrl: string = environment.DATABASE_URL?.trim() ?? "";

        if (yarddogDatabaseUrl !== "") {
            DeployServerConfig.requirePostgresUrl("YARDDOG_DATABASE_URL", yarddogDatabaseUrl);
            result = yarddogDatabaseUrl;
        }
        else if (databaseUrl !== "") {
            DeployServerConfig.requirePostgresUrl("DATABASE_URL", databaseUrl);
            result = databaseUrl;
        }
        else {
            result = path.join(DeployServerConfig.dataDirectoryFrom(environment), "yarddog.sqlite");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds DeployServerConfig from YARDDOG_* environment variables
    public static fromEnvironment(environment: NodeJS.ProcessEnv): DeployServerConfig {
        const dataDirectory: string = DeployServerConfig.dataDirectoryFrom(environment);
        const databasePath: string = DeployServerConfig.databasePathFrom(environment);
        const result: DeployServerConfig = new DeployServerConfig(
            DeployServerConfig.pluginsDirectory(),
            new ConfigRepositories([]),
            databasePath,
            true,
            path.join(dataDirectory, "config-snapshots"),
            path.join(dataDirectory, "logs"),
            path.join(dataDirectory, "ssh"),
            path.join(dataDirectory, "git"),
            path.join(dataDirectory, "credentials"),
            GrantRule.DEFAULT_RULES_JSON,
            DeployServerConfig.httpHostFrom(environment),
            DeployServerConfig.httpPortFrom(environment),
            DeployServerConfig.trustProxyFrom(environment),
            DeployServerConfig.isInsecureHttpAllowedFrom(environment),
            path.join(dataDirectory, "action-cache"),
            DeployServerConfig.publicUrlFrom(environment),
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // ensures a configured database URL uses the postgres:// or postgresql:// scheme
    private static requirePostgresUrl(variableName: string, value: string): void {
        if (!Database.isPostgresUrl(value)) {
            throw new Error(
                `Invalid database settings: ${variableName}: must be a postgres:// or postgresql:// URL; `
                + "leave it unset to use SQLite.",
            );
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // where the server scans for built-in plugins
    private static pluginsDirectory(): string {
        let result: string;
        const monorepoPluginsSrc: string = url.fileURLToPath(new URL("../../yarddog-plugins/src", import.meta.url));

        if (fs.existsSync(monorepoPluginsSrc)) {
            result = monorepoPluginsSrc;
        }
        else {
            const resolvedEntryUrl: string = import.meta.resolve("@quantgebra/yarddog-plugins/pluginsDirectory.js");
            result = path.dirname(url.fileURLToPath(resolvedEntryUrl));
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the host that the http server listens on: YARDDOG_HOST, 127.0.0.1 by default
    private static httpHostFrom(environment: NodeJS.ProcessEnv): string {
        const result: string = (environment.YARDDOG_HOST ?? "127.0.0.1").trim();

        if (result === "") {
            throw new Error("Invalid http server settings: YARDDOG_HOST: must not be empty.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the port that the http server listens on: YARDDOG_PORT, 8420 by default
    private static httpPortFrom(environment: NodeJS.ProcessEnv): number {
        const text: string = (environment.YARDDOG_PORT ?? "8420").trim();
        const isWholeNumber: boolean = /^\d+$/.test(text);
        const result: number = Number(text);
        const isInRange: boolean = result <= 65535;
        const isValid: boolean = isWholeNumber && isInRange;

        if (!isValid) {
            throw new Error(
                `Invalid http server settings: YARDDOG_PORT: must be a whole number from 0 to 65535, not "${text}".`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // how Express trusts X-Forwarded-* headers: YARDDOG_TRUST_PROXY, false by default
    private static trustProxyFrom(environment: NodeJS.ProcessEnv): TrustProxySetting {
        let result: TrustProxySetting;
        const text: string = (environment.YARDDOG_TRUST_PROXY ?? "").trim();
        const lowerCased: string = text.toLowerCase();

        if (/[\u0000-\u001f\u007f]/.test(text)) {
            throw new Error("Invalid http server settings: YARDDOG_TRUST_PROXY: must not contain control characters.");
        }

        if (text === "" || lowerCased === "false" || text === "0") {
            result = false;
        }
        else if (lowerCased === "true") {
            result = true;
        }
        else if (/^\d+$/.test(text)) {
            result = Number(text);
        }
        else {
            result = text;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether session cookies may omit the Secure attribute for local plain-HTTP use: YARDDOG_ALLOW_INSECURE_HTTP
    private static isInsecureHttpAllowedFrom(environment: NodeJS.ProcessEnv): boolean {
        let result: boolean;
        const text: string = (environment.YARDDOG_ALLOW_INSECURE_HTTP ?? "").trim().toLowerCase();

        if (text === "" || text === "false" || text === "0") {
            result = false;
        }
        else if (text === "true" || text === "1") {
            result = true;
        }
        else {
            throw new Error(
                `Invalid http server settings: YARDDOG_ALLOW_INSECURE_HTTP: must be "true" or "false", `
                + `not "${environment.YARDDOG_ALLOW_INSECURE_HTTP}".`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // optional canonical public server URL (YARDDOG_PUBLIC_URL) shown in worker installation instructions
    private static publicUrlFrom(environment: NodeJS.ProcessEnv): string | null {
        let result: string | null = null;
        const text: string = (environment.YARDDOG_PUBLIC_URL ?? "").trim();

        if (text !== "") {
            let parsed: URL;

            try {
                parsed = new URL(text);
            }
            catch {
                throw new Error(
                    `Invalid http server settings: YARDDOG_PUBLIC_URL: must be an http:// or https:// URL, `
                    + `not "${text}".`,
                );
            }

            const isHttp: boolean = parsed.protocol === "http:" || parsed.protocol === "https:";
            const hasCredentials: boolean = parsed.username !== "" || parsed.password !== "";

            if (!isHttp || hasCredentials) {
                throw new Error(
                    "Invalid http server settings: YARDDOG_PUBLIC_URL: must be an http:// or https:// URL without "
                    + "embedded credentials.",
                );
            }

            result = parsed.toString().replace(/\/+$/, "");
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // folder with one subfolder per kind of plugin, each holding the plugins of that kind
    public readonly pluginsDirectory: string;
    // the config repositories whose files are the configuration the server reads
    public readonly configRepositories: ConfigRepositories;
    // the records database location
    public readonly databasePath: string;
    // whether people must log in
    public readonly isAuthEnabled: boolean;
    // where the files of the releases' configuration snapshots are written to run from
    public readonly snapshotDirectory: string | null;
    // where the logs of steps are written
    public readonly logDirectory: string | null;
    // where the ssh settings and the keys that the server made are kept
    public readonly sshDirectory: string | null;
    // where git repositories of the configuration are kept
    public readonly gitDirectory: string | null;
    // where the credentials that package repositories log in with are kept
    public readonly credentialsDirectory: string | null;
    // the rules that a server starts with when its database keeps no settings yet
    public readonly startingRules: GrantRuleJsonType[];
    // the address that the http server in front of the deploy server listens on
    public readonly httpHost: string;
    // the port that the http server listens on; 0 lets the system choose
    public readonly httpPort: number;
    // how Express trusts X-Forwarded-* headers from reverse proxies in front of the server
    public readonly trustProxy: TrustProxySetting;
    // whether session cookies may omit the Secure attribute for local plain-HTTP development
    public readonly isInsecureHttpAllowed: boolean;
    // where resolved npm/git/local action bundles are cached; null for an ephemeral temporary folder in tests
    public readonly actionCacheDirectory: string | null;
    // optional canonical external server URL (YARDDOG_PUBLIC_URL) used in worker setup instructions
    public readonly publicUrl: string | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        pluginsDirectory: string,
        configRepositories: ConfigRepositories,
        databasePath: string,
        isAuthEnabled: boolean = false,
        snapshotDirectory: string | null = null,
        logDirectory: string | null = null,
        sshDirectory: string | null = null,
        gitDirectory: string | null = null,
        credentialsDirectory: string | null = null,
        startingRules: GrantRuleJsonType[] = GrantRule.DEFAULT_RULES_JSON,
        httpHost: string = "127.0.0.1",
        httpPort: number = 8420,
        trustProxy: TrustProxySetting = false,
        isInsecureHttpAllowed: boolean = false,
        actionCacheDirectory: string | null = null,
        publicUrl: string | null = null,
    ) {
        this.pluginsDirectory = pluginsDirectory;
        this.configRepositories = configRepositories;
        this.databasePath = databasePath;
        this.isAuthEnabled = isAuthEnabled;
        this.snapshotDirectory = snapshotDirectory;
        this.logDirectory = logDirectory;
        this.sshDirectory = sshDirectory;
        this.gitDirectory = gitDirectory;
        this.credentialsDirectory = credentialsDirectory;
        this.startingRules = startingRules;
        this.httpHost = httpHost;
        this.httpPort = httpPort;
        this.trustProxy = trustProxy;
        this.isInsecureHttpAllowed = isInsecureHttpAllowed;
        this.actionCacheDirectory = actionCacheDirectory;
        this.publicUrl = publicUrl;
    }
}
