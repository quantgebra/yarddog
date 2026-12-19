#!/usr/bin/env node
import type { EntityManager } from "@mikro-orm/core";
import * as fs from "node:fs";
import * as path from "node:path";
import * as url from "node:url";
import * as dotenv from "dotenv";
import type {
    FirstAdministratorOutcome,
    LocalAuthentication,
} from "@quantgebra/barnowl-auth/local/LocalAuthentication.js";
import { RoleRecord } from "@quantgebra/barnowl-rbac/RoleRecord.js";
import { UserRoleRecord } from "@quantgebra/barnowl-rbac/UserRoleRecord.js";
import { DeployServerConfig } from "@quantgebra/yarddog-server/DeployServerConfig.ts";
import { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import { ServerVersion } from "@quantgebra/yarddog-server/ServerVersion.ts";
import { HttpServerConfig } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";
import { HttpServer } from "@quantgebra/yarddog-server/http/HttpServer.ts";

// =====================================================================================================================
// the program: the deploy server run as a long-lived process. It creates the deploy server, serves it over http, and
// shuts both down in order when the process is told to stop. Starting the file as a program (see the end of it) runs
// main; importing it, as the tests do, only makes the class available. Only listenForSignals and main exit the process.
export class Main {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // creates the deploy server from its config and the http server in front of it from the http config; nothing
    // listens until start is called
    public static async create(
        httpConfig: HttpServerConfig,
        deployConfig: DeployServerConfig,
        shouldMakeFirstAdministrator: boolean = false,
    ): Promise<Main> {
        const deployServer: DeployServer = await DeployServer.create(deployConfig);
        const httpServer: HttpServer = new HttpServer(deployServer, httpConfig);

        return new Main(httpConfig.host, deployServer, httpServer, shouldMakeFirstAdministrator);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // runs the program: loads .env, reads the settings from the environment, creates the program, and has it listen
    // for http requests until it is told to stop with SIGINT or SIGTERM. Any failure prints its message and exits 1.
    public static async main(): Promise<void> {
        // the .env file of the server is beside src, whatever folder the program was started from
        dotenv.config({
            path: url.fileURLToPath(new URL("../.env", import.meta.url)),
            quiet: true,
        });

        try {
            const deployConfig: DeployServerConfig = DeployServerConfig.fromEnvironment(process.env);
            const httpConfig: HttpServerConfig = new HttpServerConfig(
                deployConfig.httpHost,
                deployConfig.httpPort,
                url.fileURLToPath(new URL("../ui", import.meta.url)),
                HttpServerConfig.DEFAULT_SKILLS_DIRECTORY,
                ServerVersion.load(),
                deployConfig.trustProxy,
                HttpServerConfig.DEFAULT_THROTTLE_SETTINGS,
                deployConfig.isInsecureHttpAllowed,
            );
            const program: Main = await Main.create(httpConfig, deployConfig, true);

            await program.start();
            program.listenForSignals();
        }
        catch (error) {
            console.error(error instanceof Error ? error.message : String(error));
            process.exit(1);
        }
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // address the http server was asked to listen on, for the message that says where it listens
    private readonly host: string;
    // the deploy server the program runs, closed on shut down
    public readonly deployServer: DeployServer;
    // the http face of the deploy server
    public readonly httpServer: HttpServer;
    // whether the first administrator is made when the server has no accounts, which a program that is only started to
    // be tried is not to do
    private readonly shouldMakeFirstAdministrator: boolean;
    // whether shut down has begun, so that it runs once and a second signal can be told from the first
    private isStopping: boolean = false;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        host: string,
        deployServer: DeployServer,
        httpServer: HttpServer,
        shouldMakeFirstAdministrator: boolean = false,
    ) {
        this.host = host;
        this.deployServer = deployServer;
        this.httpServer = httpServer;
        this.shouldMakeFirstAdministrator = shouldMakeFirstAdministrator;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // starts listening; a program that cannot start closes the deploy server again, so it does not leave the database
    // open, and fails with the reason
    public async start(): Promise<void> {
        try {
            await this.httpServer.start();
        }
        catch (error) {
            await this.shutDown();
            throw error;
        }

        console.log(`Deploy server listening on http://${this.host}:${this.httpServer.listeningPort()}`);
        this.deployServer.startPollingConfigRepositories();
        await this.announceFirstAdministrator();
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the first administrator when there are no accounts, and says so: the link that its owner chooses a password
    // with. The link is only in this output, which is for whoever runs the server.
    private async announceFirstAdministrator(): Promise<void> {
        const localAuthentication: LocalAuthentication | null = this.deployServer.localAuthentication;

        if (localAuthentication !== null && this.shouldMakeFirstAdministrator) {
            // a step of starting the server, which is an entry point: one transaction, and the link is shown after it
            const outcome: FirstAdministratorOutcome = await this.deployServer.entityManager.transactional(
                (entityManager: EntityManager) => this.ensureFirstAdministrator(entityManager, localAuthentication),
            );

            if (outcome.kind === "link") {
                const address: string = HttpServerConfig.addressOf(this.host, this.httpServer.listeningPort());

                console.log(
                    "There are no accounts yet. Open this link to choose the password of the administrator "
                    + `"${outcome.user.username}"; it works once, and until ${outcome.link.expiresAt}:`,
                );
                console.log(`${address}${outcome.link.path}`);
                console.log("Where the server is reached at another address, use that address with the same path.");
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the first administrator's account when there are no accounts, and puts it in the role of the
    // administrators, which the deploy server made when it started, in the caller's transaction
    private async ensureFirstAdministrator(
        entityManager: EntityManager,
        localAuthentication: LocalAuthentication,
    ): Promise<FirstAdministratorOutcome> {
        const result: FirstAdministratorOutcome = await localAuthentication.ensureFirstAdministrator(entityManager);

        if (result.kind === "link") {
            const roles: RoleRecord[] = await RoleRecord.listByNamesOrRefuse(
                entityManager,
                [RoleRecord.ADMINISTRATORS],
            );

            await UserRoleRecord.setUserRoles(entityManager, result.user, roles);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // stops listening, then closes the deploy server and with it the database. Calling it again does nothing.
    public async shutDown(): Promise<void> {
        if (!this.isStopping) {
            this.isStopping = true;
            await this.httpServer.stop();
            await this.deployServer.close();
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes SIGINT (Ctrl-C) and SIGTERM stop the program
    public listenForSignals(): void {
        process.on("SIGINT", () => void this.handleSignal("SIGINT"));
        process.on("SIGTERM", () => void this.handleSignal("SIGTERM"));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the first signal shuts down and exits cleanly; a second one, or a failed shut down, exits at once with an error
    private async handleSignal(signal: string): Promise<void> {
        if (this.isStopping) {
            console.log(`${signal} again: exiting now.`);
            process.exit(1);
        }

        console.log(`${signal}: stopping.`);

        try {
            await this.shutDown();
        }
        catch (error) {
            console.error(error instanceof Error ? error.message : String(error));
            process.exit(1);
        }

        console.log("Stopped.");
        process.exit(0);
    }
}

// =====================================================================================================================
// resolves symlinks when checking whether this module is the entry script started by Node (including npm bin symlinks)
function resolveScriptPath(filePath: string): string {
    let result: string;

    try {
        result = fs.realpathSync(filePath);
    }
    catch {
        result = path.resolve(filePath);
    }

    return result;
}

// run the program when this file is what was started, and not when another file imports it
const startedFile: string | undefined = process.argv[1];
const currentFile: string = resolveScriptPath(url.fileURLToPath(import.meta.url));
let isStartedAsProgram: boolean = false;

if (startedFile !== undefined) {
    isStartedAsProgram = resolveScriptPath(startedFile) === currentFile;
}

if (isStartedAsProgram) {
    await Main.main();
}
