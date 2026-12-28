import type { EntityManager } from "@mikro-orm/core";
import type { Permissions } from "@quantgebra/yarddog-server/permissions/Permissions.ts";
import * as net from "node:net";
import * as path from "node:path";
import * as z from "zod";
import { ConfigRepositories } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import type {
    InviteLink,
    LocalAuthentication,
    UserAndInviteLink,
} from "@quantgebra/barnowl-auth/local/LocalAuthentication.js";
import { RoleRecord } from "@quantgebra/barnowl-rbac/RoleRecord.js";
import { UserRoleRecord } from "@quantgebra/barnowl-rbac/UserRoleRecord.js";
import { OidcProviderRecord } from "@quantgebra/barnowl-auth/oidc/OidcProviderRecord.js";
import { OidcProviderJsonSchema } from "@quantgebra/barnowl-auth/oidc/OidcProviderSettings.js";
import type { OidcProviderJsonType } from "@quantgebra/barnowl-auth/oidc/OidcProviderSettings.js";
import { FAKE_CLIENT_SECRET } from "@quantgebra/yarddog-server/tests/support/FakeOidcProvider.ts";
import { DeployServer } from "@quantgebra/yarddog-server/server/DeployServer.ts";
import { DeployServerConfig } from "@quantgebra/yarddog-server/server/DeployServerConfig.ts";
import type { TrustProxySetting } from "@quantgebra/yarddog-server/server/DeployServerConfig.ts";
import { GrantRule, GrantRuleJsonSchema } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";
import type { GrantRuleJsonType } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { AuthService } from "@quantgebra/barnowl-auth/AuthService.js";
import type { ApiKeyAuthentication, NewApiKey } from "@quantgebra/barnowl-auth/apikey/ApiKeyAuthentication.js";
import type { LoginSessionRecord } from "@quantgebra/barnowl-auth/LoginSessionRecord.js";
import { UserRecord } from "@quantgebra/barnowl-auth/UserRecord.js";
import { HttpServer } from "@quantgebra/yarddog-server/http/HttpServer.ts";
import { HttpServerConfig } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";
import type { HttpThrottleSettings } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";
import { ServerVersion } from "@quantgebra/yarddog-server/server/ServerVersion.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

// =====================================================================================================================
// a deploy server with authentication and an http server in front of it, listening on a port of this machine
export type AuthenticatedServer = {
    deployServer: DeployServer;
    httpServer: HttpServer;
    baseUrl: string;
    restartHttpServer: () => Promise<void>;
    stop: () => Promise<void>;
};

// =====================================================================================================================
// a port on this machine that nothing listens on, so that the address of the server can be in its settings before it
// starts
async function freePort(): Promise<number> {
    const server: net.Server = net.createServer();

    await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", resolve);
    });

    const result: number = (server.address() as net.AddressInfo).port;

    await new Promise<void>((resolve) => {
        server.close(() => resolve());
    });

    return result;
}

// =====================================================================================================================
// what a test server starts with: the rules, when they are not the default ones, and the providers, as documents that
// are checked as the page of the settings checks them
export type AuthServerSettings = {
    rules?: unknown;
    providers?: unknown;
    trustProxy?: TrustProxySetting;
    throttleSettings?: HttpThrottleSettings;
    isInsecureHttpAllowed?: boolean;
};

// =====================================================================================================================
// starts a server with the given rules and providers and the given folders for what ssh, git and credentials
// need, none for a server that has no such features. The providers in the settings get the client secret that the
// made-up provider knows, kept in the database as an administrator would enter it.
export async function startAuthenticatedServer(
    settings: AuthServerSettings,
    host: string = "127.0.0.1",
    sshDirectory: string | null = null,
    gitDirectory: string | null = null,
    credentialsDirectory: string | null = null,
): Promise<AuthenticatedServer> {
    const port: number = await freePort();
    const baseUrl: string = `http://127.0.0.1:${port}`;
    // the rules are those that a new server starts with, and the providers are added as an administrator would add them
    const startingRules: GrantRuleJsonType[] = z.array(GrantRuleJsonSchema).parse(
        settings.rules ?? GrantRule.DEFAULT_RULES_JSON,
    );
    const providers: OidcProviderJsonType[] = z.array(OidcProviderJsonSchema).parse(settings.providers ?? []);

    const deployServer: DeployServer = await DeployServer.create(new DeployServerConfig(
        pathsModule.PLUGINS_DIRECTORY,
        ConfigRepositories.fromDirectory(pathsModule.CONFIG_FIXTURES_DIRECTORY),
        ":memory:",
        true,
        null,
        null,
        sshDirectory,
        gitDirectory,
        credentialsDirectory,
        startingRules,
    ));

    // each provider has the secret that the made-up provider knows
    await deployServer.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
        for (const provider of providers) {
            OidcProviderRecord.create(entityManager, provider).keepSecret(FAKE_CLIENT_SECRET);
        }
    });
    const httpServerConfig: HttpServerConfig = new HttpServerConfig(
        host,
        port,
        path.join(pathsModule.REPOSITORY_ROOT, "yarddog-server", "ui"),
        HttpServerConfig.DEFAULT_SKILLS_DIRECTORY,
        ServerVersion.load(),
        settings.trustProxy ?? false,
        settings.throttleSettings ?? HttpServerConfig.DEFAULT_THROTTLE_SETTINGS,
        settings.isInsecureHttpAllowed ?? false,
    );
    let httpServer: HttpServer = new HttpServer(deployServer, httpServerConfig);

    try {
        await httpServer.start();
    }
    catch (error) {
        await deployServer.close();

        throw error;
    }

    return {
        deployServer,
        get httpServer(): HttpServer {
            return httpServer;
        },
        baseUrl,
        restartHttpServer: async () => {
            await httpServer.stop();
            httpServer = new HttpServer(deployServer, httpServerConfig);
            await httpServer.start();
        },
        stop: async () => {
            await httpServer.stop();
            await deployServer.close();
        },
    };
}

// =====================================================================================================================
// makes an account of the server for a person, who has the password, the way an administrator and the person would:
// with an invitation that the person uses
export async function createLocalUser(
    server: AuthenticatedServer,
    username: string,
    roles: string[],
    password: string,
): Promise<void> {
    const localAuthentication: NonNullable<DeployServer["localAuthentication"]> =
        server.deployServer.localAuthentication as NonNullable<DeployServer["localAuthentication"]>;
    // the invitation is made, and then used, each in a transaction of its own, as the command and the page do
    const link: InviteLink = await server.deployServer.entityManager.transactional(
        (entityManager: EntityManager) => inviteIn(entityManager, localAuthentication, username, roles),
    );
    const token: string = link.path.split("/invite/")[1] ?? "";

    await server.deployServer.entityManager.transactional(
        (entityManager: EntityManager) => localAuthentication.acceptInvite(entityManager, token, password),
    );
}

// =====================================================================================================================
// invites the person and puts the account in the roles, which are made when they are not there yet
async function inviteIn(
    entityManager: EntityManager,
    localAuthentication: LocalAuthentication,
    username: string,
    roleNames: string[],
): Promise<InviteLink> {
    await RoleRecord.createMissing(entityManager, roleNames);

    const roles: RoleRecord[] = await RoleRecord.listByNames(entityManager, roleNames);
    const userAndInviteLink: UserAndInviteLink = await localAuthentication.invite(
        entityManager,
        null,
        {
            username,
            displayName: username,
        },
    );

    await UserRoleRecord.setUserRoles(entityManager, userAndInviteLink.user, roles);

    return userAndInviteLink.link;
}

// =====================================================================================================================
// makes an api key for the account of the server with the user name, returning the secret that a script sends
export async function createApiKey(server: AuthenticatedServer, username: string): Promise<string> {
    const apiKeyAuthentication: ApiKeyAuthentication | null = server.deployServer.apiKeyAuthentication;

    if (apiKeyAuthentication === null) {
        throw new Error("The test server has no api-key authentication.");
    }

    const result: string = await server.deployServer.entityManager.transactional(
        async (entityManager: EntityManager): Promise<string> => {
            const user: UserRecord | null = await UserRecord.findByIssuerAndUsername(
                entityManager,
                AuthService.LOCAL,
                username,
            );

            if (user === null) {
                throw new Error(`The test server has no account named "${username}".`);
            }

            const newApiKey: NewApiKey = apiKeyAuthentication.create(
                entityManager,
                user,
                user,
                {
                    name: `${username} tests`,
                    expiresInDays: null,
                },
            );

            return newApiKey.token;
        },
    );

    return result;
}

// =====================================================================================================================
// what the person who holds the secret of a login may do on the server, as its gate finds it out; null when the secret
// is not one of a login that is going on
export async function actorOfLogin(deployServer: DeployServer, token: string): Promise<Actor | null> {
    let result: Actor | null = null;
    const authService: AuthService | null = deployServer.authService;
    const permissions: Permissions | null = deployServer.permissions;

    if (authService !== null && permissions !== null) {
        result = await deployServer.entityManager.transactional(
            async (entityManager: EntityManager): Promise<Actor | null> => {
                let result: Actor | null = null;
                const loginSession: LoginSessionRecord | null = await authService.getLoginSessionForToken(
                    entityManager,
                    token,
                );

                if (loginSession !== null) {
                    const user: UserRecord | null = await loginSession.getUser(entityManager);

                    if (user !== null) {
                        result = await permissions.actorOfLogin(entityManager, user, loginSession);
                    }
                }

                return result;
            },
        );
    }

    return result;
}
