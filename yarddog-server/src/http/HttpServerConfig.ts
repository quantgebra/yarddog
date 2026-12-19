import * as skillsDirectoryModule from "@quantgebra/yarddog-skills/skillsDirectory.ts";
import type { TrustProxySetting } from "@quantgebra/yarddog-server/DeployServerConfig.ts";
import { ServerVersion } from "@quantgebra/yarddog-server/ServerVersion.ts";

// =====================================================================================================================
// per-IP rate limits applied by HttpServer to public webhooks, invitation links, and failed API-key requests
export type HttpThrottleSettings = {
    webhookMaximumCount: number;
    inviteMaximumCount: number;
    failedApiAuthMaximumCount: number;
    windowMilliseconds: number;
};

// =====================================================================================================================
// where the http server listens, the folder with the user interface it serves, and the folder with the agent skills it
// distributes, as the program that starts it resolved them
export class HttpServerConfig {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // the shipped skills folder from @quantgebra/yarddog-skills, used unless a caller gives another
    public static readonly DEFAULT_SKILLS_DIRECTORY: string = skillsDirectoryModule.SKILLS_DIRECTORY;

    // default per-IP rate limits (per 60-second window) for webhooks, invites, and failed API/MCP authentication
    public static readonly DEFAULT_THROTTLE_SETTINGS: HttpThrottleSettings = {
        webhookMaximumCount: 120,
        inviteMaximumCount: 20,
        failedApiAuthMaximumCount: 30,
        windowMilliseconds: 60_000,
    };

    // -----------------------------------------------------------------------------------------------------------------
    // the address that this machine reaches a server at that listens on the host and the port: this machine's own
    // address when the server listens on every address, which is not one that can be opened
    public static addressOf(host: string, port: number): string {
        const isEveryAddress: boolean = host === "0.0.0.0" || host === "::" || host === "[::]";
        const isIpv6: boolean = host.includes(":") && !host.startsWith("[");
        let name: string = host;

        if (isEveryAddress) {
            name = "127.0.0.1";
        }
        else if (isIpv6) {
            name = `[${host}]`;
        }

        const result: string = `http://${name}:${port}`;

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // address to listen on
    public readonly host: string;
    // port to listen on; 0 lets the system choose
    public readonly port: number;
    // the folder with the files of the user interface, which are served beside the api; null serves only the api
    public readonly uiDirectory: string | null;
    // the folder with the agent skills shipped with this server
    public readonly skillsDirectory: string;
    // the build version metadata reported by /api/health, MCP initialize, and the Web UI brand header
    public readonly serverVersion: ServerVersion;
    // how Express trusts X-Forwarded-* headers from reverse proxies in front of the server
    public readonly trustProxy: TrustProxySetting;
    // per-IP rate limits for public webhooks, invitation links, and failed API-key authentication attempts
    public readonly throttleSettings: HttpThrottleSettings;
    // whether session cookies may omit the Secure attribute for local plain-HTTP development
    public readonly isInsecureHttpAllowed: boolean;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        host: string,
        port: number,
        uiDirectory: string | null = null,
        skillsDirectory: string = HttpServerConfig.DEFAULT_SKILLS_DIRECTORY,
        serverVersion: ServerVersion = ServerVersion.load(),
        trustProxy: TrustProxySetting = false,
        throttleSettings: HttpThrottleSettings = HttpServerConfig.DEFAULT_THROTTLE_SETTINGS,
        isInsecureHttpAllowed: boolean = false,
    ) {
        this.host = host;
        this.port = port;
        this.uiDirectory = uiDirectory;
        this.skillsDirectory = skillsDirectory;
        this.serverVersion = serverVersion;
        this.trustProxy = trustProxy;
        this.throttleSettings = throttleSettings;
        this.isInsecureHttpAllowed = isInsecureHttpAllowed;
    }
}
