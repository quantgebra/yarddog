import * as fs from "node:fs";
import * as path from "node:path";
import * as url from "node:url";
import { Database } from "@quantgebra/yarddog-server/Database.ts";
import { GrantRule } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";
import type { GrantRuleJsonType } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";

// =====================================================================================================================
// how Express trusts X-Forwarded-* headers from reverse proxies: false (never), true, a hop count, or subnet names/CIDRs
export type TrustProxySetting = boolean | number | string;

// =====================================================================================================================
// where the deploy server finds what it is made of: the plugins, the config repositories with the targets,
// environments, pipelines, processes and projects in them, and the database that holds the records (a SQLite file by
// default, ":memory:" in tests, or a postgres:// / postgresql:// URL for PostgreSQL)
export class DeployServerConfig {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // the folder that holds everything the server writes: YARDDOG_DATA, which defaults to yarddog-data in the folder
    // the server runs in. Its records database, config snapshots and step logs are in it unless they are set
    // separately, so that one volume is all that a container needs to keep.
    public static dataDirectoryFrom(environment: NodeJS.ProcessEnv): string {
        return path.resolve(environment.YARDDOG_DATA?.trim() || "yarddog-data");
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the records database location: YARDDOG_DATABASE_URL or DATABASE_URL (a postgres:// or postgresql:// URL for
    // PostgreSQL), YARDDOG_DATABASE (a SQLite path or postgres:// URL), or yarddog.sqlite in the data folder
    public static databasePathFrom(environment: NodeJS.ProcessEnv): string {
        let result: string;
        const yarddogDatabaseUrl: string = environment.YARDDOG_DATABASE_URL?.trim() ?? "";
        const databaseUrl: string = environment.DATABASE_URL?.trim() ?? "";
        const yarddogDatabase: string = environment.YARDDOG_DATABASE?.trim() ?? "";

        if (yarddogDatabaseUrl !== "") {
            DeployServerConfig.requirePostgresUrl("YARDDOG_DATABASE_URL", yarddogDatabaseUrl);
            result = yarddogDatabaseUrl;
        }
        else if (databaseUrl !== "") {
            DeployServerConfig.requirePostgresUrl("DATABASE_URL", databaseUrl);
            result = databaseUrl;
        }
        else if (yarddogDatabase !== "") {
            const hasUrlScheme: boolean = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(yarddogDatabase);

            if (hasUrlScheme) {
                DeployServerConfig.requirePostgresUrl("YARDDOG_DATABASE", yarddogDatabase);
            }

            result = yarddogDatabase;
        }
        else {
            result = path.join(DeployServerConfig.dataDirectoryFrom(environment), "yarddog.sqlite");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the plugins folder of this repository and, in the data folder, the database (YARDDOG_DATABASE), the snapshots of
    // releases' configuration (YARDDOG_SNAPSHOTS), the logs of steps, and the ssh, git, auth and credentials folders,
    // and where the http server listens (YARDDOG_HOST, YARDDOG_PORT). Config repositories and the auth settings are
    // kept in the database and changed in the user interface.
    public static fromEnvironment(environment: NodeJS.ProcessEnv): DeployServerConfig {
        const dataDirectory: string = DeployServerConfig.dataDirectoryFrom(environment);
        const databasePath: string = DeployServerConfig.databasePathFrom(environment);
        const snapshotDirectory: string =
            environment.YARDDOG_SNAPSHOTS?.trim() || path.join(dataDirectory, "config-snapshots");

        return new DeployServerConfig(
            DeployServerConfig.pluginsDirectoryFrom(environment),
            new ConfigRepositories([]),
            databasePath,
            true,
            snapshotDirectory,
            path.join(dataDirectory, "logs"),
            environment.YARDDOG_SSH_DIRECTORY?.trim() || path.join(dataDirectory, "ssh"),
            environment.YARDDOG_GIT_DIRECTORY?.trim() || path.join(dataDirectory, "git"),
            environment.YARDDOG_CREDENTIALS_DIRECTORY?.trim() || path.join(dataDirectory, "credentials"),
            GrantRule.DEFAULT_RULES_JSON,
            DeployServerConfig.httpHostFrom(environment),
            DeployServerConfig.httpPortFrom(environment),
            DeployServerConfig.trustProxyFrom(environment),
            DeployServerConfig.isInsecureHttpAllowedFrom(environment),
        );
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
    // where the server scans for plugins: YARDDOG_PLUGINS_DIRECTORY when set, the sibling yarddog-plugins/src folder
    // in a workspace checkout, or the installed @quantgebra/yarddog-plugins package's compiled dist folder
    private static pluginsDirectoryFrom(environment: NodeJS.ProcessEnv): string {
        let result: string;
        const configuredDirectory: string = environment.YARDDOG_PLUGINS_DIRECTORY?.trim() ?? "";

        if (configuredDirectory !== "") {
            result = path.resolve(configuredDirectory);
        }
        else {
            const monorepoPluginsSrc: string = url.fileURLToPath(new URL("../../yarddog-plugins/src", import.meta.url));

            if (fs.existsSync(monorepoPluginsSrc)) {
                result = monorepoPluginsSrc;
            }
            else {
                const resolvedEntryUrl: string = import.meta.resolve("@quantgebra/yarddog-plugins/pluginsDirectory.js");
                result = path.dirname(url.fileURLToPath(resolvedEntryUrl));
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the host that the http server listens on: YARDDOG_HOST without the spaces around it, which must not be empty, and
    // which defaults to the loopback address, so that a server that has not been told otherwise is not reachable from
    // other machines
    private static httpHostFrom(environment: NodeJS.ProcessEnv): string {
        const result: string = (environment.YARDDOG_HOST ?? "127.0.0.1").trim();

        if (result === "") {
            throw new Error("Invalid http server settings: YARDDOG_HOST: must not be empty.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the port that the http server listens on: YARDDOG_PORT, a whole number from 0 to 65535, 8420 by default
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
    // how Express trusts X-Forwarded-* headers: YARDDOG_TRUST_PROXY, false by default ("1" for one reverse proxy hop,
    // "true", "false", or an Express subnet name / CIDR list such as "loopback" or "172.16.0.0/12")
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
    // whether session cookies may omit the Secure attribute for local plain-HTTP use: YARDDOG_ALLOW_INSECURE_HTTP,
    // false by default so production deployments require HTTPS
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

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // folder with one subfolder per kind of plugin, each holding the plugins of that kind
    public readonly pluginsDirectory: string;
    // the config repositories whose files are the configuration the server reads
    public readonly configRepositories: ConfigRepositories;
    // the records database location: a SQLite file path, ":memory:", or a postgres:// / postgresql:// connection URL
    public readonly databasePath: string;
    // whether people must log in; only tests make a server without authentication, on which every request is made by
    // the system, which may do everything
    public readonly isAuthEnabled: boolean;
    // where the files of the releases' configuration snapshots are written to run from; null for a folder among the
    // system's temporary files that goes with the server, as tests have
    public readonly snapshotDirectory: string | null;
    // where the logs of steps are written; null for the folder yarddog-logs in the folder the server runs in, as tests
    // have
    public readonly logDirectory: string | null;
    // where the ssh settings and the keys that the server made are kept (config, known_hosts, keys/); null for no such
    // folder, as tests have
    public readonly sshDirectory: string | null;
    // where git repositories of the configuration are kept (what was fetched, a folder for each commit in use, and
    // access tokens); null for no such folder, as tests have, in which case git repositories cannot be used
    public readonly gitDirectory: string | null;
    // where the credentials that package repositories log in with are kept (a file for each, which only the server can
    // read); null for no such folder, as tests have, in which case a package repository cannot log in
    public readonly credentialsDirectory: string | null;
    // the rules that a server starts with when its database keeps no settings yet: the default rules, or the ones that
    // a test gives
    public readonly startingRules: GrantRuleJsonType[];
    // the address that the http server in front of the deploy server listens on
    public readonly httpHost: string;
    // the port that the http server listens on; 0 lets the system choose
    public readonly httpPort: number;
    // how Express trusts X-Forwarded-* headers from reverse proxies in front of the server
    public readonly trustProxy: TrustProxySetting;
    // whether session cookies may omit the Secure attribute for local plain-HTTP development
    public readonly isInsecureHttpAllowed: boolean;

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
    }
}
