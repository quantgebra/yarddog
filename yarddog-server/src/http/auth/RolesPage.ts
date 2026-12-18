import type * as express from "express";
import type { EntityManager } from "@mikro-orm/core";
import { AuthError } from "@quantgebra/barnowl-auth/AuthError.js";
import { OidcProviderRecord } from "@quantgebra/barnowl-auth/oidc/OidcProviderRecord.js";
import { RoleRecord } from "@quantgebra/barnowl-rbac/RoleRecord.js";
import type { RoleView, MappingInput, ProviderGroupView } from "@quantgebra/barnowl-rbac/RoleService.js";
import * as pageFormatModule from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import type { TimeView } from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import type {
    RuleInput,
    RuleService,
    RulesView,
    RuleView,
} from "@quantgebra/yarddog-server/permissions/RuleService.ts";
import type { UserLoginSessionAndActor } from "@quantgebra/barnowl-http/UserLoginSessionAndActors.js";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import * as userLoginSessionAndActorsModule from "@quantgebra/barnowl-http/UserLoginSessionAndActors.js";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

// =====================================================================================================================
// a provider group that a role is mapped from, as the page shows it, with what takes the mapping away
type MappedFromRowView = {
    providerName: string;
    providerGroup: string;
    roleName: string;
    csrfToken: string;
};

// =====================================================================================================================
// a permission rule attached to a role, with its index for removal
type RoleGrantRuleRowView = {
    index: number;
    summary: string;
    csrfToken: string;
};

// =====================================================================================================================
// a role as the page shows it
type RoleRowView = {
    name: string;
    description: string;
    isAdministrators: boolean;
    memberCount: number;
    ruleCount: number;
    grantRules: RoleGrantRuleRowView[];
    hasGrantRules: boolean;
    mappedFrom: MappedFromRowView[];
    hasMappings: boolean;
    isRemovable: boolean;
    csrfToken: string;
};

// =====================================================================================================================
// a group that a provider sent, as the page shows it, with what it is mapped to and inline quick-map choices
type ProviderGroupRowView = {
    providerName: string;
    name: string;
    lastSeen: TimeView | null;
    mappedTo: string;
    mappedRoleNames: string[];
    isMapped: boolean;
    statusAttr: string;
    roleNames: string[];
    csrfToken: string;
};

// =====================================================================================================================
// what the unified Roles, OIDC Group Inbox, and Permission Rules hub is shown with
type RolesModel = {
    roles: RoleRowView[];
    hasRoles: boolean;
    generatedRoles: RoleRowView[];
    hasGeneratedRoles: boolean;
    providerGroups: ProviderGroupRowView[];
    hasProviderGroups: boolean;
    unmappedGroupCount: number;
    hasUnmappedGroups: boolean;
    hasProviders: boolean;
    providerNames: string[];
    roleNames: string[];
    csrfToken: string;
    notice: string | null;
    error: string | null;
};

// =====================================================================================================================
// what the full-width two-column New Role workbench is shown with
type NewRoleFormModel = {
    name: string;
    description: string;
    generatedRoleCount: number;
    csrfToken: string;
    error: string | null;
};

// =====================================================================================================================
// a selectable role option in the New Permission Rule workbench
type RuleRoleChoiceView = {
    name: string;
    isSelected: boolean;
};

// =====================================================================================================================
// what the full-width two-column New Permission Rule workbench is shown with
type NewRuleFormModel = RulesView & {
    roleChoices: RuleRoleChoiceView[];
    hasSelectableRoles: boolean;
    csrfToken: string;
    error: string | null;
};

// =====================================================================================================================
// the roles, permission rules, and OIDC group mappings under /admin/roles, which only administrators see
export class RolesPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/admin/roles";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", this.createRequestHandler((_request, response) => this.act(response, async () => null)));
        router.get("/new", this.createRequestHandler((_request, response) => this.newRoleForm(response)));
        router.get("/rules/new", this.createRequestHandler((request, response) => this.newRuleForm(request, response)));
        router.post(
            "/",
            this.createRequestHandler((request, response) => this.act(
                response,
                async (entityManager) => {
                    const name: string = String(request.body?.name ?? "");

                    await this.roleService.create(
                        entityManager,
                        {
                            name,
                            description: String(request.body?.description ?? ""),
                        },
                    );

                    return `The role "${name.trim()}" was added.`;
                },
            )),
        );
        router.post(
            "/description",
            this.createRequestHandler((request, response) => this.act(
                response,
                async (entityManager) => {
                    const name: string = String(request.body?.name ?? "");

                    await this.roleService.changeDescription(
                        entityManager,
                        name,
                        String(request.body?.description ?? ""),
                    );

                    return `Updated description for "${name}".`;
                },
            )),
        );
        router.post(
            "/remove",
            this.createRequestHandler((request, response) => this.act(
                response,
                async (entityManager) => {
                    const name: string = String(request.body?.name ?? "");

                    await this.roleService.remove(entityManager, name);

                    return `The role "${name}" was removed.`;
                },
            )),
        );
        router.post(
            "/map",
            this.createRequestHandler((request, response) => this.act(
                response,
                async (entityManager) => {
                    const mapping: MappingInput = this.mappingIn(request);

                    await this.roleService.addMapping(entityManager, mapping);

                    return `Mapped ${mapping.providerName}:${mapping.providerGroup} to "${mapping.roleName}".`;
                },
            )),
        );
        router.post(
            "/unmap",
            this.createRequestHandler((request, response) => this.act(
                response,
                async (entityManager) => {
                    const mapping: MappingInput = this.mappingIn(request);

                    await this.roleService.removeMapping(entityManager, mapping);

                    return `Unmapped ${mapping.providerName}:${mapping.providerGroup} from "${mapping.roleName}".`;
                },
            )),
        );
        router.post("/rules", this.createRequestHandler((request, response) => this.addRule(request, response)));
        router.post(
            "/rules/:index/delete",
            this.createRequestHandler((request, response) => this.act(
                response,
                async (entityManager) => {
                    await this.ruleService().removeRule(entityManager, Number(request.params.index));

                    return "The rule was removed.";
                },
            )),
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /new: renders the full-width two-column New Role workbench
    private async newRoleForm(response: express.Response): Promise<void> {
        const userLoginSessionAndActor: UserLoginSessionAndActor<Actor> | null =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response);

        if (userLoginSessionAndActor !== null) {
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const roles: RoleView[] = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.roleService.list(entityManager),
            );
            const model: NewRoleFormModel = {
                name: "",
                description: "",
                generatedRoleCount: roles.filter((role) => role.isGenerated).length,
                csrfToken: userLoginSessionAndActor.loginSession.csrfToken,
                error: null,
            };

            this.send(
                response,
                "role-new",
                {
                    title: "Add a role",
                    section: "admin-roles",
                    isLive: false,
                },
                model,
                200,
            );
        }
        else {
            this.forbidden(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /rules/new: renders the full-width context-aware Add Permission Rule workbench
    private async newRuleForm(request: express.Request, response: express.Response): Promise<void> {
        const userLoginSessionAndActor: UserLoginSessionAndActor<Actor> | null =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response);

        if (userLoginSessionAndActor !== null) {
            const requestedRole: string = this.queryText(request, "role") ?? "";
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const model: NewRuleFormModel = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.newRuleFormModelOf(
                    entityManager,
                    userLoginSessionAndActor,
                    requestedRole,
                    null,
                ),
            );

            this.showNewRuleForm(response, model, 200);
        }
        else {
            this.forbidden(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /rules: adds a permission rule and shows /admin/roles, or re-renders the rule workbench on error
    private async addRule(request: express.Request, response: express.Response): Promise<void> {
        const userLoginSessionAndActor: UserLoginSessionAndActor<Actor> | null =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response);

        if (userLoginSessionAndActor !== null) {
            const input: RuleInput = {
                roleName: String(request.body?.roleName ?? ""),
                permission: String(request.body?.permission ?? ""),
                subjectKindAndId: String(request.body?.subjectKindAndId ?? ""),
            };
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);

            try {
                const model: RolesModel = await requestEntityManager.transactional(
                    async (entityManager: EntityManager): Promise<RolesModel> => {
                        await this.ruleService().addRule(entityManager, input);

                        return this.modelOf(entityManager, userLoginSessionAndActor, "The rule was added.", null);
                    },
                );

                this.show(response, model, 200);
            }
            catch (error) {
                if (error instanceof AuthError) {
                    const formModel: NewRuleFormModel = await requestEntityManager.transactional(
                        (entityManager: EntityManager) => this.newRuleFormModelOf(
                            entityManager,
                            userLoginSessionAndActor,
                            input.roleName,
                            error.message,
                        ),
                    );

                    this.showNewRuleForm(response, formModel, 400);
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
    // builds the model for the New Permission Rule workbench inside the caller's transaction
    private async newRuleFormModelOf(
        entityManager: EntityManager,
        userLoginSessionAndActor: UserLoginSessionAndActor<Actor>,
        selectedRoleName: string,
        error: string | null,
    ): Promise<NewRuleFormModel> {
        const rulesView: RulesView = await this.ruleService().view(entityManager);
        const roles: RoleView[] = await this.roleService.list(entityManager);
        const selectableRoleNames: string[] = roles
            .filter((role) => !role.isGenerated && role.name !== RoleRecord.ADMINISTRATORS)
            .map((role) => role.name);
        const result: NewRuleFormModel = {
            ...rulesView,
            roleChoices: selectableRoleNames.map((name) => ({
                name,
                isSelected: selectedRoleName !== "" && name === selectedRoleName,
            })),
            hasSelectableRoles: selectableRoleNames.length > 0,
            csrfToken: userLoginSessionAndActor.loginSession.csrfToken,
            error,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // renders the New Permission Rule workbench
    private showNewRuleForm(response: express.Response, model: NewRuleFormModel, status: number): void {
        this.send(
            response,
            "role-rule-new",
            {
                title: "Add permission rule",
                section: "admin-roles",
                isLive: false,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // runs what an administrator asked for and reads the page again in one transaction, and shows the page after it
    // commits; when the change is refused, nothing of it is kept, and the page is read again in a transaction of its
    // own with what was wrong. A person who is not an administrator is refused.
    private async act(
        response: express.Response,
        action: (
            entityManager: EntityManager,
            userLoginSessionAndActor: UserLoginSessionAndActor<Actor>,
        ) => Promise<string | null>,
    ): Promise<void> {
        const userLoginSessionAndActor: UserLoginSessionAndActor<Actor> | null =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response);

        // only administrators get this far, since the server lets only them through to this page
        if (userLoginSessionAndActor !== null) {
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);

            try {
                const model: RolesModel = await requestEntityManager.transactional(
                    async (entityManager: EntityManager): Promise<RolesModel> => {
                        const notice: string | null = await action(entityManager, userLoginSessionAndActor);

                        return this.modelOf(entityManager, userLoginSessionAndActor, notice, null);
                    },
                );

                this.show(response, model, 200);
            }
            catch (error) {
                if (error instanceof AuthError) {
                    const model: RolesModel = await requestEntityManager.transactional(
                        (entityManager: EntityManager) => this.modelOf(
                            entityManager,
                            userLoginSessionAndActor,
                            null,
                            error.message,
                        ),
                    );

                    this.show(response, model, 400);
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
    // what the page shows, read in the transaction of the request, with any notice or error
    private async modelOf(
        entityManager: EntityManager,
        userLoginSessionAndActor: UserLoginSessionAndActor<Actor>,
        notice: string | null,
        error: string | null,
    ): Promise<RolesModel> {
        const csrfToken: string = userLoginSessionAndActor.loginSession.csrfToken;
        const roles: RoleView[] = await this.roleService.list(entityManager);
        const rulesView: RulesView = await this.ruleService().view(entityManager);
        const seenProviderGroups: ProviderGroupView[] = await this.roleService.listProviderGroups(
            entityManager,
        );
        const providers: OidcProviderRecord[] = await OidcProviderRecord.listAll(entityManager);
        const providerNames: string[] = providers.map((provider) => provider.name);
        const allRoleNames: string[] = roles.map((role) => role.name);
        const unmappedGroupCount: number = seenProviderGroups.filter((group) => group.mappedTo.length === 0).length;
        const result: RolesModel = {
            roles: roles
                .filter((role) => !role.isGenerated)
                .map((role) => this.rowOf(role, rulesView.rules, csrfToken)),
            hasRoles: roles.some((role) => !role.isGenerated),
            generatedRoles: roles
                .filter((role) => role.isGenerated)
                .map((role) => this.rowOf(role, rulesView.rules, csrfToken)),
            hasGeneratedRoles: roles.some((role) => role.isGenerated),
            providerGroups: seenProviderGroups.map((item) => {
                const isMapped: boolean = item.mappedTo.length > 0;

                return {
                    providerName: item.providerName,
                    name: item.name,
                    lastSeen: pageFormatModule.formatTime(item.lastSeenAt),
                    mappedTo: item.mappedTo.join(", "),
                    mappedRoleNames: item.mappedTo,
                    isMapped,
                    statusAttr: isMapped ? "mapped" : "unmapped",
                    roleNames: allRoleNames,
                    csrfToken,
                };
            }),
            hasProviderGroups: seenProviderGroups.length > 0,
            unmappedGroupCount,
            hasUnmappedGroups: unmappedGroupCount > 0,
            hasProviders: providerNames.length > 0,
            providerNames,
            roleNames: allRoleNames,
            csrfToken,
            notice,
            error,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the rules service, which an authenticated server always has
    private ruleService(): RuleService {
        const result: RuleService | null = this.deployServer.ruleService;

        if (result === null) {
            throw new Error("The server has authentication but no rules.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // a role as the page shows it, paired with its active permission rules and OIDC group mappings
    private rowOf(role: RoleView, rules: RuleView[], csrfToken: string): RoleRowView {
        const isAdministrators: boolean = role.name === RoleRecord.ADMINISTRATORS;
        const grantRules: RoleGrantRuleRowView[] = rules
            .filter((rule) => rule.roleName === role.name)
            .map((rule) => ({
                index: rule.index,
                summary: rule.grants.join(", "),
                csrfToken,
            }));
        const mappedFrom: MappedFromRowView[] = role.mappedFrom.map((from) => ({
            providerName: from.providerName,
            providerGroup: from.providerGroup,
            roleName: role.name,
            csrfToken,
        }));

        return {
            name: role.name,
            description: role.description,
            isAdministrators,
            memberCount: role.memberCount,
            ruleCount: role.ruleCount,
            grantRules,
            hasGrantRules: grantRules.length > 0,
            mappedFrom,
            hasMappings: mappedFrom.length > 0,
            isRemovable: !isAdministrators
                && role.memberCount === 0
                && role.ruleCount === 0
                && role.mappedFrom.length === 0,
            csrfToken,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the page as it was read
    private show(response: express.Response, model: RolesModel, status: number): void {
        this.send(
            response,
            "roles",
            {
                title: "Roles",
                section: "admin-roles",
                isLive: false,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the mapping that a form carries
    private mappingIn(request: express.Request): MappingInput {
        return {
            providerName: String(request.body?.providerName ?? ""),
            providerGroup: String(request.body?.providerGroup ?? ""),
            roleName: String(request.body?.roleName ?? ""),
        };
    }
}
