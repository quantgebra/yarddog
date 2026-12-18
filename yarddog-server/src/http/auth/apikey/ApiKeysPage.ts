import type * as express from "express";
import type { EntityManager } from "@mikro-orm/core";
import { AuthError } from "@quantgebra/barnowl-auth/AuthError.js";
import { UserRecord } from "@quantgebra/barnowl-auth/UserRecord.js";
import type { ServiceAccountInput } from "@quantgebra/barnowl-auth/UserRecord.js";
import { ApiKeyRecord } from "@quantgebra/barnowl-auth/apikey/ApiKeyRecord.js";
import type { ApiKeyRequest, NewApiKey } from "@quantgebra/barnowl-auth/apikey/ApiKeyAuthentication.js";
import { RoleRecord } from "@quantgebra/barnowl-rbac/RoleRecord.js";
import { RoleService } from "@quantgebra/barnowl-rbac/RoleService.js";
import type { RoleView } from "@quantgebra/barnowl-rbac/RoleService.js";
import { UserRoleRecord } from "@quantgebra/barnowl-rbac/UserRoleRecord.js";
import * as roleChoicesModule from "@quantgebra/yarddog-server/http/auth/RoleChoices.ts";
import type { RoleChoicesView } from "@quantgebra/yarddog-server/http/auth/RoleChoices.ts";
import * as pageFormatModule from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import type { TimeView } from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import type { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import type { PageRenderer } from "@quantgebra/yarddog-server/http/pages/PageRenderer.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import { SkillsResource } from "@quantgebra/yarddog-server/http/SkillsResource.ts";
import type { SkillsArchive } from "@quantgebra/yarddog-server/http/skills/SkillsArchive.ts";
import type { Permissions } from "@quantgebra/yarddog-server/permissions/Permissions.ts";
import type { UserLoginSessionAndActor } from "@quantgebra/barnowl-http/UserLoginSessionAndActors.js";
import * as requestOriginModule from "@quantgebra/barnowl-http/RequestOrigin.js";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import * as userLoginSessionAndActorsModule from "@quantgebra/barnowl-http/UserLoginSessionAndActors.js";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

// =====================================================================================================================
// an api key as the page lists it: never with its secret, only the start of it, to tell keys apart
type KeyRowView = {
    id: string;
    prefix: string;
    name: string;
    ownerName: string;
    ownerUsername: string;
    isOwnerServiceAccount: boolean;
    ownerKindAttr: string;
    statusAttr: string;
    isReadOnly: boolean;
    ownerRoleNames: string[];
    hasOwnerRoles: boolean;
    created: TimeView | null;
    expires: TimeView | null;
    isExpired: boolean;
    lastUsed: TimeView | null;
    csrfToken: string;
};

// =====================================================================================================================
// a user or service account that an administrator (or the signed-in user) can create a key for
type OwnerCardView = {
    id: string;
    displayName: string;
    username: string;
    kindBadge: string;
    rolesSummary: string;
    canDeploy: boolean;
    canAdmin: boolean;
    isSelected: boolean;
};

// =====================================================================================================================
// a key that was just made, whose secret is shown once
type NewKeyView = {
    name: string;
    token: string;
    isReadOnly: boolean;
    installCommand: string;
};

// =====================================================================================================================
// what the full-width inventory page of api keys is shown with
type KeysModel = RoleChoicesView & {
    isAdministrator: boolean;
    ownKeys: KeyRowView[];
    hasOwnKeys: boolean;
    allKeys: KeyRowView[];
    hasAllKeys: boolean;
    newKey: NewKeyView | null;
    address: string;
    csrfToken: string;
    error: string | null;
};

// =====================================================================================================================
// what the full-width two-column New API Key workbench is shown with
type NewKeyFormModel = {
    isAdministrator: boolean;
    name: string;
    expiresInDaysText: string;
    isReadOnly: boolean;
    owners: OwnerCardView[];
    address: string;
    csrfToken: string;
    error: string | null;
};

// =====================================================================================================================
// the api keys under /account/keys and the dedicated two-column workbench at /account/keys/new: the signed-in user
// creates and revokes personal keys (with optional read-only view ceiling), while administrators also view all keys and
// issue keys for non-interactive service accounts
export class ApiKeysPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/account/keys";
    // the agent skills archive offered for download from this page
    private readonly skillsArchive: SkillsArchive;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(deployServer: DeployServer, renderer: PageRenderer, skillsArchive: SkillsArchive) {
        super(deployServer, renderer);
        this.skillsArchive = skillsArchive;
    }

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", this.createRequestHandler((_request, response) => this.act(response, async () => null)));
        router.get("/new", this.createRequestHandler((request, response) => this.newKeyForm(request, response)));
        router.get(
            "/skills.tar.gz",
            (request: express.Request, response: express.Response) => this.downloadSkills(request, response),
        );
        router.post("/", this.createRequestHandler((request, response) => this.create(request, response)));
        router.post(
            "/service-accounts",
            this.createRequestHandler((request, response) => this.createServiceAccount(request, response)),
        );
        router.post("/:keyId/revoke", this.createRequestHandler((request, response) => this.revoke(request, response)));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /skills.tar.gz: downloads the shipped agent skills archive for a logged-in user
    private downloadSkills(_request: express.Request, response: express.Response): void {
        SkillsResource.sendArchive(response, this.skillsArchive);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /new: renders the full-width two-column New API Key workbench
    private async newKeyForm(request: express.Request, response: express.Response): Promise<void> {
        const userLoginSessionAndActor: UserLoginSessionAndActor<Actor> | null =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response);

        if (userLoginSessionAndActor !== null) {
            const requestedOwnerId: string = this.queryText(request, "userId") ?? userLoginSessionAndActor.user.id;
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const model: NewKeyFormModel = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.newKeyFormModelOf(
                    entityManager,
                    response,
                    userLoginSessionAndActor,
                    "",
                    "90",
                    requestedOwnerId,
                    false,
                    null,
                ),
            );

            this.showNewForm(response, model, 200);
        }
        else {
            this.forbidden(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // runs an action on the inventory page in one transaction and renders account-keys
    private async act(
        response: express.Response,
        action: (
            entityManager: EntityManager,
            userLoginSessionAndActor: UserLoginSessionAndActor<Actor>,
        ) => Promise<NewKeyView | null>,
    ): Promise<void> {
        const userLoginSessionAndActor: UserLoginSessionAndActor<Actor> | null =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response);

        if (userLoginSessionAndActor !== null) {
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);

            try {
                const model: KeysModel = await requestEntityManager.transactional(
                    async (entityManager: EntityManager): Promise<KeysModel> => {
                        const newKey: NewKeyView | null = await action(entityManager, userLoginSessionAndActor);

                        return this.modelOf(entityManager, response, userLoginSessionAndActor, null, newKey);
                    },
                );

                this.showInventory(response, model, 200);
            }
            catch (error) {
                if (error instanceof AuthError) {
                    const model: KeysModel = await requestEntityManager.transactional(
                        (entityManager: EntityManager) => this.modelOf(
                            entityManager,
                            response,
                            userLoginSessionAndActor,
                            error.message,
                            null,
                        ),
                    );

                    this.showInventory(response, model, 400);
                }
                else {
                    throw error;
                }
            }
        }
        else {
            this.forbidden(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the inventory view model inside the caller's transaction
    private async modelOf(
        entityManager: EntityManager,
        response: express.Response,
        userLoginSessionAndActor: UserLoginSessionAndActor<Actor>,
        error: string | null,
        newKey: NewKeyView | null,
    ): Promise<KeysModel> {
        const csrfToken: string = userLoginSessionAndActor.loginSession.csrfToken;
        const isAdministrator: boolean = userLoginSessionAndActor.actor.can("admin");
        const ownKeys: ApiKeyRecord[] = await ApiKeyRecord.listByUser(
            entityManager,
            userLoginSessionAndActor.user.id,
        );
        let allKeys: ApiKeyRecord[] = [];
        let roles: RoleView[] = [];

        if (isAdministrator) {
            allKeys = await ApiKeyRecord.listAll(entityManager);
            roles = await this.roleService.list(entityManager);
        }

        const listedKeys: ApiKeyRecord[] = isAdministrator ? allKeys : ownKeys;
        const keyOwners: Map<string, UserRecord> = await UserRecord.listByIds(
            entityManager,
            listedKeys.map((key) => key.userId),
        );
        const ownerRolesByUserId: Map<string, string[]> = new Map();

        for (const [ownerId, owner] of keyOwners.entries()) {
            ownerRolesByUserId.set(ownerId, await RoleService.roleNamesOfUser(entityManager, owner));
        }

        const now: Date = new Date();
        const result: KeysModel = {
            ...roleChoicesModule.choicesOf(roles, [], null),
            isAdministrator,
            ownKeys: ownKeys.map((key) => this.rowOf(
                key,
                keyOwners.get(key.userId) ?? null,
                ownerRolesByUserId.get(key.userId) ?? [],
                now,
                csrfToken,
            )),
            hasOwnKeys: ownKeys.length > 0,
            allKeys: allKeys.map((key) => this.rowOf(
                key,
                keyOwners.get(key.userId) ?? null,
                ownerRolesByUserId.get(key.userId) ?? [],
                now,
                csrfToken,
            )),
            hasAllKeys: allKeys.length > 0,
            newKey,
            address: requestOriginModule.originOf(response.req),
            csrfToken,
            error,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the two-column New API Key workbench model inside the caller's transaction
    private async newKeyFormModelOf(
        entityManager: EntityManager,
        response: express.Response,
        userLoginSessionAndActor: UserLoginSessionAndActor<Actor>,
        name: string,
        expiresInDaysText: string,
        selectedUserId: string,
        isReadOnly: boolean,
        error: string | null,
    ): Promise<NewKeyFormModel> {
        const isAdministrator: boolean = userLoginSessionAndActor.actor.can("admin");
        const candidateUsers: UserRecord[] = [userLoginSessionAndActor.user];

        if (isAdministrator) {
            const allUsers: UserRecord[] = await UserRecord.listAll(entityManager);

            for (const candidate of allUsers) {
                const isServiceAccount: boolean = candidate.issuer === UserRecord.SERVICE_ISSUER;

                if (isServiceAccount && !candidate.isDisabled) {
                    candidateUsers.push(candidate);
                }
            }
        }

        const permissions: Permissions | null = this.deployServer.permissions;
        const owners: OwnerCardView[] = [];
        const hasMatchingSelection: boolean = candidateUsers.some((candidate) => candidate.id === selectedUserId);
        const effectiveSelectedId: string = hasMatchingSelection ? selectedUserId : userLoginSessionAndActor.user.id;

        for (const candidate of candidateUsers) {
            const roleNames: string[] = await RoleService.roleNamesOfUser(entityManager, candidate);
            let canDeploy: boolean = false;
            let canAdmin: boolean = false;

            if (permissions !== null) {
                const candidateActor: Actor = await permissions.actorOfUser(entityManager, candidate, false);
                canAdmin = candidateActor.can("admin");
                canDeploy = canAdmin || roleNames.some(
                    (roleName) => roleName.startsWith("project:")
                        || roleName.startsWith("repository:")
                        || roleName.includes("deploy"),
                );
            }

            const isServiceAccount: boolean = candidate.issuer === UserRecord.SERVICE_ISSUER;
            let kindBadge: string = "local";

            if (isServiceAccount) {
                kindBadge = "service account";
            }
            else if (candidate.issuer !== UserRecord.LOCAL_ISSUER) {
                kindBadge = "OIDC";
            }

            owners.push({
                id: candidate.id,
                displayName: candidate.id === userLoginSessionAndActor.user.id
                    ? `Myself (${candidate.username})`
                    : candidate.displayName,
                username: candidate.username,
                kindBadge,
                rolesSummary: roleNames.length > 0 ? roleNames.join(", ") : "no roles assigned",
                canDeploy,
                canAdmin,
                isSelected: candidate.id === effectiveSelectedId,
            });
        }

        const result: NewKeyFormModel = {
            isAdministrator,
            name,
            expiresInDaysText,
            isReadOnly,
            owners,
            address: requestOriginModule.originOf(response.req),
            csrfToken: userLoginSessionAndActor.loginSession.csrfToken,
            error,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // formats one key row for the inventory table
    private rowOf(
        key: ApiKeyRecord,
        owner: UserRecord | null,
        ownerRoleNames: string[],
        now: Date,
        csrfToken: string,
    ): KeyRowView {
        const isOwnerServiceAccount: boolean = owner?.issuer === UserRecord.SERVICE_ISSUER;
        const isExpired: boolean = key.isExpired(now);

        return {
            id: key.id,
            prefix: key.prefix,
            name: key.name,
            ownerName: owner?.displayName ?? "unknown user",
            ownerUsername: owner?.username ?? "",
            isOwnerServiceAccount,
            ownerKindAttr: isOwnerServiceAccount ? "service" : "personal",
            statusAttr: isExpired ? "expired" : "active",
            isReadOnly: key.isReadOnly,
            ownerRoleNames,
            hasOwnerRoles: ownerRoleNames.length > 0,
            created: pageFormatModule.formatTime(key.createdAt),
            expires: pageFormatModule.formatTime(key.expiresAt),
            isExpired,
            lastUsed: pageFormatModule.formatTime(key.lastUsedAt),
            csrfToken,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // renders the full-width API keys inventory page
    private showInventory(response: express.Response, model: KeysModel, status: number): void {
        this.send(
            response,
            "account-keys",
            {
                title: "API keys",
                section: "account-keys",
                isLive: false,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // renders the full-width two-column New API Key workbench
    private showNewForm(response: express.Response, model: NewKeyFormModel, status: number): void {
        this.send(
            response,
            "account-key-new",
            {
                title: "New API key",
                section: "account-keys",
                isLive: false,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /: creates a personal or service-account key; shows the minted banner on success or re-renders the workbench
    // with the validation error on failure
    private async create(request: express.Request, response: express.Response): Promise<void> {
        const userLoginSessionAndActor: UserLoginSessionAndActor<Actor> | null =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response);

        if (userLoginSessionAndActor !== null) {
            const rawName: string = String(request.body?.name ?? "");
            const rawDays: string = String(request.body?.expiresInDays ?? "").trim();
            const chosenUserId: string = String(request.body?.userId ?? "").trim();
            const isReadOnly: boolean = request.body?.ceiling === "readonly" || request.body?.isReadOnly === "on";
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);

            try {
                const model: KeysModel = await requestEntityManager.transactional(
                    async (entityManager: EntityManager): Promise<KeysModel> => {
                        let owner: UserRecord = userLoginSessionAndActor.user;

                        if (chosenUserId !== "") {
                            owner = await UserRecord.findByIdOrRefuse(entityManager, chosenUserId);
                        }

                        const isForSomeoneElse: boolean = owner.id !== userLoginSessionAndActor.user.id;

                        if (isForSomeoneElse && !userLoginSessionAndActor.actor.can("admin")) {
                            throw new AuthError("forbidden", "Only administrators may do this.");
                        }

                        const keyRequest: ApiKeyRequest = {
                            name: rawName,
                            expiresInDays: this.daysIn(rawDays),
                            isReadOnly,
                        };
                        const newApiKey: NewApiKey = this.apiKeyAuthentication.create(
                            entityManager,
                            userLoginSessionAndActor.user,
                            owner,
                            keyRequest,
                        );
                        const newKeyView: NewKeyView = {
                            name: newApiKey.key.name,
                            token: newApiKey.token,
                            isReadOnly: newApiKey.key.isReadOnly,
                            installCommand: "mkdir -p ~/.config/yarddog && install -m 600 /dev/null "
                                + `~/.config/yarddog/credentials.env && printf 'YARDDOG_API_KEY=%s\\n' '${newApiKey.token}' `
                                + "> ~/.config/yarddog/credentials.env",
                        };

                        return this.modelOf(entityManager, response, userLoginSessionAndActor, null, newKeyView);
                    },
                );

                this.showInventory(response, model, 200);
            }
            catch (error) {
                if (error instanceof AuthError) {
                    const selectedId: string = chosenUserId !== "" ? chosenUserId : userLoginSessionAndActor.user.id;
                    const formModel: NewKeyFormModel = await requestEntityManager.transactional(
                        (entityManager: EntityManager) => this.newKeyFormModelOf(
                            entityManager,
                            response,
                            userLoginSessionAndActor,
                            rawName,
                            rawDays,
                            selectedId,
                            isReadOnly,
                            error.message,
                        ),
                    );

                    this.showNewForm(response, formModel, 400);
                }
                else {
                    throw error;
                }
            }
        }
        else {
            this.forbidden(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // parses the optional day count from a form input
    private daysIn(text: string): number | null {
        let result: number | null = null;

        if (text !== "") {
            result = Number(text);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /service-accounts: creates a service account (kept for route compatibility alongside /admin/users)
    private async createServiceAccount(request: express.Request, response: express.Response): Promise<void> {
        await this.act(response, async (entityManager, userLoginSessionAndActor) => {
            if (!userLoginSessionAndActor.actor.can("admin")) {
                throw new AuthError("forbidden", "Only administrators may do this.");
            }

            const roleNames: string[] = RoleRecord.sanitizeRoleNames(this.roleNamesIn(request.body?.roleNames));
            const roles: RoleRecord[] = await RoleRecord.listByNamesOrRefuse(entityManager, roleNames);
            const accountInput: ServiceAccountInput = {
                username: String(request.body?.username ?? ""),
                displayName: String(request.body?.displayName ?? ""),
            };
            const serviceAccount: UserRecord = await UserRecord.createServiceAccount(entityManager, accountInput);

            await UserRoleRecord.setUserRoles(entityManager, serviceAccount, roles);

            return null;
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // extracts role names from a string or multi-checkbox array
    private roleNamesIn(value: unknown): string[] {
        let rawList: string[];

        if (Array.isArray(value)) {
            rawList = value.map((item) => String(item));
        }
        else {
            rawList = [String(value ?? "")];
        }

        const result: string[] = rawList
            .flatMap((entry) => entry.split(/[\s,]+/))
            .filter((name) => name !== "");

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /{id}/revoke: revokes a key (anyone their own, and an administrator anyone's)
    private async revoke(request: express.Request, response: express.Response): Promise<void> {
        await this.act(response, async (entityManager, userLoginSessionAndActor) => {
            const keyId: string = String(request.params.keyId);
            const key: ApiKeyRecord | null = await ApiKeyRecord.findById(entityManager, keyId);

            if (key === null) {
                throw new AuthError("not_found", "There is no such key.");
            }

            const isSomeoneElses: boolean = key.userId !== userLoginSessionAndActor.user.id;

            if (isSomeoneElses && !userLoginSessionAndActor.actor.can("admin")) {
                throw new AuthError("forbidden", "Only administrators may do this.");
            }

            key.delete(entityManager);

            return null;
        });
    }
}
