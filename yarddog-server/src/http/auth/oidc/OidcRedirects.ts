import type * as express from "express";
import type { EntityManager } from "@mikro-orm/core";
import type { ExternalIdentity } from "@quantgebra/barnowl-auth/oidc/ExternalIdentity.js";
import type { OidcProviderSettings } from "@quantgebra/barnowl-auth/oidc/OidcProviderSettings.js";
import { ProviderGroupRecord } from "@quantgebra/barnowl-auth/ProviderGroupRecord.js";
import type { OidcLoginFlow, OidcLoginOutcome } from "@quantgebra/barnowl-http/OidcLoginFlow.js";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";
import type { ProviderGroupView, RoleView } from "@quantgebra/barnowl-rbac/RoleService.js";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import type { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import * as actorsModule from "@quantgebra/yarddog-server/http/auth/Actors.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import type { PageRenderer } from "@quantgebra/yarddog-server/http/pages/PageRenderer.ts";

// =====================================================================================================================
// one observed group from a dry-run OIDC claim inspection and the YardDog roles it currently maps to
type InspectedGroupView = {
    name: string;
    mappedRoles: string[];
    isMapped: boolean;
};

// =====================================================================================================================
// the model for the dry-run OIDC claim inspection result page
type ClaimInspectModel = {
    providerName: string;
    providerLabel: string;
    hasFailed: boolean;
    failureDetail: string | null;
    issuer: string;
    subject: string;
    username: string;
    displayName: string;
    email: string;
    usernameClaim: string;
    nameClaim: string;
    emailClaim: string;
    groupsClaim: string;
    rawClaimsJson: string;
    groups: InspectedGroupView[];
    hasGroups: boolean;
    resolvedRoles: string[];
    hasResolvedRoles: boolean;
    availableRoleNames: string[];
    csrfToken: string;
};

// =====================================================================================================================
// the redirects of logging in through an OIDC provider, under /auth/oidc, plus administrator dry-run claim inspection
// using the same registered /{provider}/callback redirect URI
export class OidcRedirects extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // where the redirects are mounted, which is also where the providers send people back to
    public static readonly PATH: string = "/auth/oidc";

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = OidcRedirects.PATH;
    // logging in through a provider, without the pages
    private readonly oidcLoginFlow: OidcLoginFlow;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(deployServer: DeployServer, renderer: PageRenderer, oidcLoginFlow: OidcLoginFlow) {
        super(deployServer, renderer);
        this.oidcLoginFlow = oidcLoginFlow;
    }

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/:provider/login", this.createRequestHandler((request, response) => this.begin(request, response)));
        router.get(
            "/:provider/inspect",
            this.createRequestHandler((request, response) => this.beginInspect(request, response)),
        );
        router.get(
            "/:provider/callback",
            this.createRequestHandler((request, response) => this.finish(request, response)),
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{provider}/login: sends the person to the provider
    private async begin(request: express.Request, response: express.Response): Promise<void> {
        const address: string | null = await this.oidcLoginFlow.begin(
            request,
            response,
            String(request.params.provider),
            this.safeNext(request.query.next),
        );

        if (address !== null) {
            response.redirect(303, address);
        }
        else {
            this.notFound(response, "login method");
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{provider}/inspect: starts an administrator dry-run claim inspection through the registered callback
    private async beginInspect(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const isAdministrator: boolean = actor !== null && actor.can("admin");

        if (isAdministrator) {
            const address: string | null = await this.oidcLoginFlow.beginInspect(
                request,
                response,
                String(request.params.provider),
            );

            if (address !== null) {
                response.redirect(303, address);
            }
            else {
                this.notFound(response, "provider");
            }
        }
        else {
            this.forbidden(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{provider}/callback: where the provider sends the person back to, who goes on to where they were going, sees
    // the dry-run claim inspection report, or is told that logging in failed
    private async finish(request: express.Request, response: express.Response): Promise<void> {
        const outcome: OidcLoginOutcome = await this.oidcLoginFlow.finish(
            request,
            response,
            String(request.params.provider),
        );

        if (outcome.kind === "logged-in") {
            response.redirect(303, outcome.nextPath);
        }
        else if (outcome.kind === "inspected") {
            await this.showInspection(response, outcome.providerSettings, outcome.identity);
        }
        else if (outcome.kind === "inspect-failed") {
            this.showInspectionFailure(response, outcome.providerName, outcome.detail);
        }
        else {
            response.status(400).type("html").send(this.renderer.renderRefusal(400, outcome.message));
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // records any newly seen groups and renders the verified claims and role mappings for the administrator
    private async showInspection(
        response: express.Response,
        providerSettings: OidcProviderSettings,
        identity: ExternalIdentity,
    ): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const isAdministrator: boolean = actor !== null && actor.can("admin");

        if (isAdministrator) {
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const model: ClaimInspectModel = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.buildInspectionModel(
                    entityManager,
                    response,
                    providerSettings,
                    identity,
                ),
            );

            this.send(
                response,
                "auth-claim-inspect",
                {
                    title: `Claim inspection — ${providerSettings.name}`,
                    section: "admin-auth",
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
    // builds the claim inspection model inside a single transaction
    private async buildInspectionModel(
        entityManager: EntityManager,
        response: express.Response,
        providerSettings: OidcProviderSettings,
        identity: ExternalIdentity,
    ): Promise<ClaimInspectModel> {
        const sanitizedGroups: string[] = ProviderGroupRecord.sanitizeGroupNameLengths(identity.groupNames);

        if (sanitizedGroups.length > 0) {
            await ProviderGroupRecord.recordSeen(entityManager, providerSettings.id, sanitizedGroups, new Date());
        }

        const providerGroups: ProviderGroupView[] = await this.roleService.listProviderGroups(entityManager);
        const roles: RoleView[] = await this.roleService.list(entityManager);
        const mappedByGroup: Map<string, string[]> = new Map(
            providerGroups
                .filter((group) => group.providerName === providerSettings.name)
                .map((group) => [group.name, group.mappedTo]),
        );
        const resolvedSet: Set<string> = new Set();
        const groups: InspectedGroupView[] = sanitizedGroups.map((groupName) => {
            const mappedRoles: string[] = mappedByGroup.get(groupName) ?? [];

            for (const roleName of mappedRoles) {
                resolvedSet.add(roleName);
            }

            return {
                name: groupName,
                mappedRoles,
                isMapped: mappedRoles.length > 0,
            };
        });
        const resolvedRoles: string[] = [...resolvedSet].sort();
        const rawClaimsJson: string = JSON.stringify(
            {
                iss: identity.issuer,
                sub: identity.subject,
                [providerSettings.claims.username]: identity.username,
                [providerSettings.claims.name]: identity.displayName,
                [providerSettings.claims.email]: identity.email,
                [providerSettings.claims.groups]: identity.groupNames,
            },
            null,
            2,
        );
        const result: ClaimInspectModel = {
            providerName: providerSettings.name,
            providerLabel: providerSettings.label,
            hasFailed: false,
            failureDetail: null,
            issuer: identity.issuer,
            subject: identity.subject,
            username: identity.username,
            displayName: identity.displayName,
            email: identity.email ?? "—",
            usernameClaim: providerSettings.claims.username,
            nameClaim: providerSettings.claims.name,
            emailClaim: providerSettings.claims.email,
            groupsClaim: providerSettings.claims.groups,
            rawClaimsJson,
            groups,
            hasGroups: groups.length > 0,
            resolvedRoles,
            hasResolvedRoles: resolvedRoles.length > 0,
            availableRoleNames: roles.map((role) => role.name).sort(),
            csrfToken: this.csrfToken(response),
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows why a dry-run OIDC claim inspection failed without disturbing the administrator's session
    private showInspectionFailure(response: express.Response, providerName: string, detail: string): void {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const isAdministrator: boolean = actor !== null && actor.can("admin");

        if (isAdministrator) {
            const model: ClaimInspectModel = {
                providerName,
                providerLabel: providerName,
                hasFailed: true,
                failureDetail: detail,
                issuer: "",
                subject: "",
                username: "",
                displayName: "",
                email: "",
                usernameClaim: "",
                nameClaim: "",
                emailClaim: "",
                groupsClaim: "",
                rawClaimsJson: "",
                groups: [],
                hasGroups: false,
                resolvedRoles: [],
                hasResolvedRoles: false,
                availableRoleNames: [],
                csrfToken: this.csrfToken(response),
            };

            this.send(
                response,
                "auth-claim-inspect",
                {
                    title: `Claim inspection — ${providerName}`,
                    section: "admin-auth",
                    isLive: false,
                },
                model,
                400,
            );
        }
        else {
            this.forbidden(response);
        }
    }
}
