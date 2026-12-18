import * as skillsDirectoryModule from "@quantgebra/yarddog-skills/skillsDirectory.ts";
import { ServerVersion } from "@quantgebra/yarddog-server/ServerVersion.ts";

// =====================================================================================================================
// where the http server listens, the folder with the user interface it serves, and the folder with the agent skills it
// distributes, as the program that starts it resolved them
export class HttpServerConfig {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // the shipped skills folder from @quantgebra/yarddog-skills, used unless a caller gives another
    public static readonly DEFAULT_SKILLS_DIRECTORY: string = skillsDirectoryModule.SKILLS_DIRECTORY;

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

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        host: string,
        port: number,
        uiDirectory: string | null = null,
        skillsDirectory: string = HttpServerConfig.DEFAULT_SKILLS_DIRECTORY,
        serverVersion: ServerVersion = ServerVersion.load(),
    ) {
        this.host = host;
        this.port = port;
        this.uiDirectory = uiDirectory;
        this.skillsDirectory = skillsDirectory;
        this.serverVersion = serverVersion;
    }
}
