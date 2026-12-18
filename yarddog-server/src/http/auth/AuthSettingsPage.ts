import type * as express from "express";
import type { EntityManager } from "@mikro-orm/core";
import type { OidcProviderJsonType, OidcProviderSettings } from "@quantgebra/barnowl-auth/oidc/OidcProviderSettings.js";
import { OidcProviderRecord } from "@quantgebra/barnowl-auth/oidc/OidcProviderRecord.js";
import { UserRecord } from "@quantgebra/barnowl-auth/UserRecord.js";
import { RoleMappingRecord } from "@quantgebra/barnowl-rbac/RoleMappingRecord.js";
import { UserRoleRecord } from "@quantgebra/barnowl-rbac/UserRoleRecord.js";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { AuthError } from "@quantgebra/barnowl-auth/AuthError.js";
import type { RoleView } from "@quantgebra/barnowl-rbac/RoleService.js";
import { RoleRecord } from "@quantgebra/barnowl-rbac/RoleRecord.js";
import * as providerCheckModule from "@quantgebra/yarddog-server/http/auth/ProviderCheck.ts";
import type { ProviderCheck } from "@quantgebra/yarddog-server/http/auth/ProviderCheck.ts";
import * as providerInputModule from "@quantgebra/yarddog-server/http/auth/ProviderInput.ts";
import type { ProviderInput } from "@quantgebra/yarddog-server/http/auth/ProviderInput.ts";
import * as providerViewModule from "@quantgebra/yarddog-server/http/auth/ProviderView.ts";
import type { ProviderView } from "@quantgebra/yarddog-server/http/auth/ProviderView.ts";
import * as actorsModule from "@quantgebra/yarddog-server/http/auth/Actors.ts";
import * as requestOriginModule from "@quantgebra/barnowl-http/RequestOrigin.js";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import type { RuleInput, RuleService, RulesView } from "@quantgebra/yarddog-server/permissions/RuleService.ts";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

// =====================================================================================================================
// the status that a refusal is answered with
const HTTP_STATUS_BY_REASON: Record<string, number> = {
    invalid_request: 400,
    forbidden: 403,
    not_found: 404,
    conflict: 409,
};

// =====================================================================================================================
// an OIDC group mapping that grants administrator access
type OidcAdminMappingView = {
    providerName: string;
    providerGroup: string;
    roleName: string;
};

// =====================================================================================================================
// what the page of the settings is shown with: the providers, admin access coverage, and the rules, plus any notice
type SettingsModel = RulesView & {
    providers: ProviderView[];
    notice: string | null;
    error: string | null;
    hasProviders: boolean;
    roleNames: string[];
    address: string;
    activeLocalAdminCount: number;
    localAccountCount: number;
    oidcAdminMappings: OidcAdminMappingView[];
    hasOidcAdminMappings: boolean;
    isSingleAdminPath: boolean;
    csrfToken: string;
};

// =====================================================================================================================
// what the form of a provider is shown with: what was entered (never the secret) and what is wrong with it
type ProviderFormModel = ProviderInput & {
    heading: string;
    action: string;
    isNew: boolean;
    error: string | null;
    isLogoutNone: boolean;
    isLogoutStandard: boolean;
    isLogoutAuth0: boolean;
    isSecretPresent: boolean;
    address: string;
    csrfToken: string;
};

// =====================================================================================================================
// how people log in and what they may do, under /admin/auth, which only administrators see: the OIDC providers (with a
// way to find out whether one can be reached) and the rules that give roles their permissions. A change takes effect
// at once; one that would leave nobody who can administer the server is refused.
export class AuthSettingsPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/admin/auth";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", this.createRequestHandler((request, response) => this.view(response)));
        router.get("/providers/new", this.createRequestHandler((request, response) => this.newProviderForm(response)));
        router.post(
            "/providers",
            this.createRequestHandler((request, response) => this.saveProvider(request, response, true)),
        );
        router.get(
            "/providers/:name/edit",
            this.createRequestHandler((request, response) => this.editProviderForm(request, response)),
        );
        router.post(
            "/providers/:name",
            this.createRequestHandler((request, response) => this.saveProvider(request, response, false)),
        );
        router.post(
            "/providers/:name/delete",
            this.createRequestHandler((request, response) => this.change(response, async (entityManager, actor) => {
                const name: string = String(request.params.name);
                const provider: OidcProviderRecord | null = await OidcProviderRecord.findByName(entityManager, name);

                if (provider === null) {
                    throw new AuthError("not_found", `There is no provider named "${name}".`);
                }

                // the provider goes with its pending logins and groups, and the roles that they were mapped to with it
                await provider.delete(entityManager);
                await RoleMappingRecord.deleteByProvider(entityManager, provider);

                return `The provider "${name}" was removed.`;
            })),
        );
        router.post(
            "/providers/:name/check",
            this.createRequestHandler((request, response) => this.checkProvider(request, response)),
        );
        router.post(
            "/rules",
            this.createRequestHandler((request, response) => this.change(response, async (entityManager, actor) => {
                const input: RuleInput = {
                    roleName: this.text(request, "roleName"),
                    permission: this.text(request, "permission"),
                    subjectKindAndId: this.text(request, "subjectKindAndId"),
                };

                await this.ruleService().addRule(entityManager, input);

                return "The rule was added.";
            })),
        );
        router.post(
            "/rules/:index/delete",
            this.createRequestHandler((request, response) => this.change(response, async (entityManager, actor) => {
                await this.ruleService().removeRule(entityManager, Number(request.params.index));

                return "The rule was removed.";
            })),
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: the settings
    private async view(response: express.Response): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);

        if (actor !== null) {
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const model: SettingsModel = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.settingsModelOf(entityManager, response, actor, null, null),
            );

            this.showSettings(response, model, 200);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the person who is asking, null (after answering that it is not allowed) when nobody is; only administrators get
    // this far, since the server lets only them through to these pages
    private requestingActor(response: express.Response): Actor | null {
        const result: Actor | null = actorsModule.actorOf(this.deployServer, response);

        if (result === null) {
            this.forbidden(response);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the settings as the page shows them, with what the last action said or what was wrong with it, read in the
    // transaction of the request
    private async settingsModelOf(
        entityManager: EntityManager,
        response: express.Response,
        actor: Actor,
        notice: string | null,
        error: string | null,
    ): Promise<SettingsModel> {
        const providers: ProviderView[] = await providerViewModule.listProviderViews(entityManager);
        const rulesView: RulesView = await this.ruleService().view(entityManager);
        const roles: RoleView[] = await this.roleService.list(entityManager);
        const users: UserRecord[] = await UserRecord.listAll(entityManager);
        const activeLocalUsers: UserRecord[] = users.filter(
            (user) => user.issuer === UserRecord.LOCAL_ISSUER && !user.isDisabled,
        );
        const directRolesByUser: Map<string, string[]> = await UserRoleRecord.roleNamesByUsers(
            entityManager,
            activeLocalUsers.map((user) => user.id),
        );
        const adminRoleNames: Set<string> = new Set([
            RoleRecord.ADMINISTRATORS,
            ...rulesView.rules
                .filter((rule) => rule.grants.includes("admin"))
                .map((rule) => rule.roleName),
        ]);
        const activeLocalAdminCount: number = activeLocalUsers.filter((user) => {
            const directRoles: string[] = directRolesByUser.get(user.id) ?? [];

            return directRoles.some((roleName) => adminRoleNames.has(roleName));
        }).length;
        const oidcAdminMappings: OidcAdminMappingView[] = roles
            .filter((role) => adminRoleNames.has(role.name))
            .flatMap((role) => role.mappedFrom.map((mapping) => ({
                providerName: mapping.providerName,
                providerGroup: mapping.providerGroup,
                roleName: role.name,
            })));
        const result: SettingsModel = {
            ...rulesView,
            providers,
            notice,
            error,
            hasProviders: providers.length > 0,
            roleNames: roles
                .filter((role) => !role.isGenerated && role.name !== RoleRecord.ADMINISTRATORS)
                .map((role) => role.name),
            address: requestOriginModule.originOf(response.req),
            activeLocalAdminCount,
            localAccountCount: activeLocalUsers.length,
            oidcAdminMappings,
            hasOidcAdminMappings: oidcAdminMappings.length > 0,
            isSingleAdminPath: activeLocalAdminCount + oidcAdminMappings.length <= 1,
            csrfToken: this.csrfToken(response),
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the rules, which a server that has authentication always has
    private ruleService(): RuleService {
        const result: RuleService | null = this.deployServer.ruleService;

        if (result === null) {
            throw new Error("The server has authentication but no rules.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the settings as they were read
    private showSettings(response: express.Response, model: SettingsModel, status: number): void {
        this.send(
            response,
            "auth-settings",
            {
                title: "Authentication",
                section: "admin-auth",
                isLive: false,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the form to add a provider, with the usual names of everything filled in
    private async newProviderForm(response: express.Response): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);

        if (actor !== null) {
            const input: ProviderInput = {
                name: "",
                label: "",
                issuer: "",
                clientId: "",
                secret: "",
                scopes: "openid profile email",
                groupsClaim: "groups",
                usernameClaim: "preferred_username",
                nameClaim: "name",
                emailClaim: "email",
                logout: "none",
                isInsecureHttpAllowed: false,
                authorizeParameters: "",
            };
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const model: ProviderFormModel = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.providerFormModelOf(
                    entityManager,
                    response,
                    actor,
                    input,
                    true,
                    null,
                ),
            );

            this.showProviderForm(response, model, 200);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the form of a provider as the page shows it, with what was entered when it is shown again after a refusal, read
    // in the transaction of the request
    private async providerFormModelOf(
        entityManager: EntityManager,
        response: express.Response,
        actor: Actor,
        input: ProviderInput,
        isNew: boolean,
        error: string | null,
    ): Promise<ProviderFormModel> {
        const providers: ProviderView[] = await providerViewModule.listProviderViews(entityManager);
        const knownProvider: ProviderView | undefined = providers.find((provider) => provider.name === input.name);
        const result: ProviderFormModel = {
            ...input,
            secret: "",
            heading: isNew ? "Add an OIDC provider" : `OIDC provider ${input.name}`,
            action: isNew ? "/admin/auth/providers" : `/admin/auth/providers/${input.name}`,
            isNew,
            error,
            isLogoutNone: input.logout === "none",
            isLogoutStandard: input.logout === "standard",
            isLogoutAuth0: input.logout === "auth0",
            isSecretPresent: knownProvider?.isSecretPresent ?? false,
            address: requestOriginModule.originOf(response.req),
            csrfToken: this.csrfToken(response),
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the form of a provider as it was read
    private showProviderForm(response: express.Response, model: ProviderFormModel, status: number): void {
        this.send(
            response,
            "auth-provider",
            {
                title: model.heading,
                section: "admin-auth",
                isLive: false,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // adds or changes a provider, in one transaction with the page that shows it;
    // a refusal shows the form again with what was entered, read in a transaction of its own
    private async saveProvider(request: express.Request, response: express.Response, isNew: boolean): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);

        if (actor !== null) {
            const name: string = isNew ? this.text(request, "name") : String(request.params.name);
            const input: ProviderInput = this.providerInputOf(request, name);

            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);

            try {
                const model: SettingsModel = await requestEntityManager.transactional(
                    async (entityManager: EntityManager): Promise<SettingsModel> => {
                        await this.saveProviderIn(
                            entityManager,
                            input,
                            isNew,
                        );

                        const notice: string = `The provider "${name}" was saved.`;

                        return this.settingsModelOf(entityManager, response, actor, notice, null);
                    },
                );

                this.showSettings(response, model, 200);
            }
            catch (error) {
                if (error instanceof AuthError) {
                    const model: ProviderFormModel = await requestEntityManager.transactional(
                        (entityManager: EntityManager) => this.providerFormModelOf(
                            entityManager,
                            response,
                            actor,
                            input,
                            isNew,
                            error.message,
                        ),
                    );

                    this.showProviderForm(response, model, this.statusOf(error));
                }
                else {
                    throw error;
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // adds a provider, or changes the one with the name, in the caller's transaction. A secret that is left empty keeps
    // the one that is there.
    private async saveProviderIn(
        entityManager: EntityManager,
        input: ProviderInput,
        isAdding: boolean,
    ): Promise<void> {
        const provider: OidcProviderJsonType = providerInputModule.parseProviderInput(input);
        const existingProvider: OidcProviderRecord | null = await OidcProviderRecord.findByName(
            entityManager,
            provider.name,
        );
        const secret: string = input.secret.trim();

        if (isAdding) {
            if (existingProvider !== null) {
                throw new AuthError("conflict", `There is already a provider named "${provider.name}".`);
            }
        }
        else {
            if (existingProvider === null) {
                throw new AuthError("not_found", `There is no provider named "${provider.name}".`);
            }
        }

        if (secret === "") {
            if (!(existingProvider?.hasSecret() ?? false)) {
                throw new AuthError("invalid_request", "Enter the client secret that the provider gave the server.");
            }
        }

        let record: OidcProviderRecord;

        if (existingProvider !== null) {
            existingProvider.changeTo(provider);
            record = existingProvider;
        }
        else {
            record = OidcProviderRecord.create(entityManager, provider);
        }

        if (secret !== "") {
            record.keepSecret(secret);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the text that a field of the form carries, empty when it is left out
    private text(request: express.Request, name: string): string {
        const value: unknown = request.body?.[name];

        return typeof value === "string" ? value : "";
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what the form of a provider carries
    private providerInputOf(request: express.Request, name: string): ProviderInput {
        return {
            name,
            label: this.text(request, "label"),
            issuer: this.text(request, "issuer"),
            clientId: this.text(request, "clientId"),
            secret: this.text(request, "secret"),
            scopes: this.text(request, "scopes"),
            groupsClaim: this.text(request, "groupsClaim"),
            usernameClaim: this.text(request, "usernameClaim"),
            nameClaim: this.text(request, "nameClaim"),
            emailClaim: this.text(request, "emailClaim"),
            logout: this.text(request, "logout"),
            isInsecureHttpAllowed: request.body?.isInsecureHttpAllowed === "on",
            authorizeParameters: this.text(request, "authorizeParameters"),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the status for a refusal, whatever kind it is
    private statusOf(error: AuthError): number {
        return HTTP_STATUS_BY_REASON[error.reason] ?? 400;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the form to change the provider in the address
    private async editProviderForm(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);

        if (actor !== null) {
            const name: string = String(request.params.name);
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const model: ProviderFormModel | null = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.editFormModelOf(entityManager, response, actor, name),
            );

            if (model === null) {
                this.notFound(response, "provider");
            }
            else {
                this.showProviderForm(response, model, 200);
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the form to change the provider in the address, read in the transaction of the request; null when there is no
    // such provider
    private async editFormModelOf(
        entityManager: EntityManager,
        response: express.Response,
        actor: Actor,
        name: string,
    ): Promise<ProviderFormModel | null> {
        let result: ProviderFormModel | null = null;
        const providers: ProviderView[] = await providerViewModule.listProviderViews(entityManager);
        const provider: ProviderView | undefined = providers.find((item) => item.name === name);

        if (provider !== undefined) {
            result = await this.providerFormModelOf(
                entityManager,
                response,
                actor,
                {
                    ...provider,
                    secret: "",
                },
                false,
                null,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes a change that an administrator asked for and shows the settings again with what it said, or why it was
    // refused; the change and the page that shows it are made and read in one transaction
    private async change(
        response: express.Response,
        work: (entityManager: EntityManager, actor: Actor) => Promise<string>,
    ): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);

        if (actor !== null) {
            try {
                const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
                const model: SettingsModel = await requestEntityManager.transactional(
                    async (entityManager: EntityManager): Promise<SettingsModel> => {
                        const notice: string = await work(entityManager, actor);

                        return this.settingsModelOf(entityManager, response, actor, notice, null);
                    },
                );

                this.showSettings(response, model, 200);
            }
            catch (error) {
                if (error instanceof AuthError) {
                    await this.showRefusal(response, actor, error);
                }
                else {
                    throw error;
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the settings with what went wrong, read in a transaction of their own, since the one of the change that
    // was refused kept nothing
    private async showRefusal(response: express.Response, actor: Actor, error: AuthError): Promise<void> {
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const model: SettingsModel = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.settingsModelOf(entityManager, response, actor, null, error.message),
        );

        this.showSettings(response, model, this.statusOf(error));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /providers/{name}/check: finds out whether the provider can be used. What the settings say about it is
    // read in one transaction, the provider is asked outside any, and the page is read in another.
    private async checkProvider(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);

        if (actor !== null) {
            const name: string = String(request.params.name);

            try {
                const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
                const provider: OidcProviderSettings | undefined = await requestEntityManager.transactional(
                    async (entityManager: EntityManager): Promise<OidcProviderSettings | undefined> => {
                        const record: OidcProviderRecord | null = await OidcProviderRecord.findByName(
                            entityManager,
                            name,
                        );

                        return record?.toSettings();
                    },
                );
                const check: ProviderCheck = await providerCheckModule.checkProvider(name, provider);

                if (!check.hasWorked) {
                    throw new AuthError("invalid_request", `The provider could not be used: ${check.message}`);
                }

                const model: SettingsModel = await requestEntityManager.transactional(
                    (entityManager: EntityManager) => this.settingsModelOf(
                        entityManager,
                        response,
                        actor,
                        check.message,
                        null,
                    ),
                );

                this.showSettings(response, model, 200);
            }
            catch (error) {
                if (error instanceof AuthError) {
                    await this.showRefusal(response, actor, error);
                }
                else {
                    throw error;
                }
            }
        }
    }
}
