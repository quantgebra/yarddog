#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import * as url from "node:url";
import * as dotenv from "dotenv";
import type { EntityManager } from "@mikro-orm/core";
import { AuthService } from "@quantgebra/barnowl-auth/AuthService.js";
import { AuthTool } from "@quantgebra/barnowl-auth/local/AuthTool.js";
import type { OpenedAuth } from "@quantgebra/barnowl-auth/local/AuthTool.js";
import { Database } from "@quantgebra/yarddog-server/Database.ts";
import { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import { DeployServerConfig } from "@quantgebra/yarddog-server/DeployServerConfig.ts";
import { RoleService } from "@quantgebra/barnowl-rbac/RoleService.js";
import { HttpServerConfig } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";
import { LocalAuthentication } from "@quantgebra/barnowl-auth/local/LocalAuthentication.js";
import { Permissions } from "@quantgebra/yarddog-server/permissions/Permissions.ts";
import { RuleService } from "@quantgebra/yarddog-server/permissions/RuleService.ts";

// =====================================================================================================================
// what the help of the tool says about where it finds the server's database and settings
const WHERE_TEXT: string =
    "It uses the auth settings (kept in the database) and the database "
    + "(DATABASE_URL, YARDDOG_DATABASE_URL, or YARDDOG_DATABASE) that the server does.";

// =====================================================================================================================
// the auth tool of YardDog (`pnpm run auth-tool`): the commands are the auth package's, run on YardDog's database,
// which is found the way the server finds it, from the server's .env file and environment
export async function main(): Promise<void> {
    // the .env file of the server is beside src, whatever folder the tool was started from
    dotenv.config({
        path: url.fileURLToPath(new URL("../.env", import.meta.url)),
        quiet: true,
    });

    const tool: AuthTool = new AuthTool(
        {
            info: (line: string) => console.log(line),
            error: (line: string) => console.error(line),
        },
        async () => openAuth(process.env),
        WHERE_TEXT,
    );

    // pnpm run passes the -- that separates its own options from the script's on to the script
    const args: string[] = process.argv.slice(2);

    process.exit(await tool.run(args[0] === "--" ? args.slice(1) : args));
}

// =====================================================================================================================
// opens the server's database and the accounts in it. The rules are started too, so that a database that the tool is
// the first to open starts with the rules that the server would give it.
export async function openAuth(environment: NodeJS.ProcessEnv): Promise<OpenedAuth> {
    const config: DeployServerConfig = DeployServerConfig.fromEnvironment(environment);
    const database: Database = await Database.open(config.databasePath);
    const entityManager: EntityManager = database.entityManager();
    const authService: AuthService = new AuthService(DeployServer.SESSION_DURATION_MINUTES);

    // the roles and the rules are started as the server starts them, in a transaction of their own
    await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
        const isNew: boolean = await RoleService.startUp(inner);

        await RuleService.startUp(inner, isNew, config.startingRules);
    });

    return {
        entityManager,
        localAuthentication: new LocalAuthentication(authService),
        address: HttpServerConfig.addressOf(config.httpHost, config.httpPort),
        close: async () => database.close(),
    };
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

// run the tool when this file is what was started, and not when another file imports it
const startedFile: string | undefined = process.argv[1];
const currentFile: string = resolveScriptPath(url.fileURLToPath(import.meta.url));
let isStartedAsProgram: boolean = false;

if (startedFile !== undefined) {
    isStartedAsProgram = resolveScriptPath(startedFile) === currentFile;
}

if (isStartedAsProgram) {
    await main();
}
