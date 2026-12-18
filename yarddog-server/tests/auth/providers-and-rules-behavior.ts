import { test } from "vitest";
import * as assert from "node:assert/strict";
import type { GrantRuleJsonType } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";
import { GrantRule } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";
import type { OidcProviderSettings } from "@quantgebra/barnowl-auth/oidc/OidcProviderSettings.js";
import type { RoleInput, MappingInput } from "@quantgebra/barnowl-rbac/RoleService.js";
import type { EntityManager } from "@mikro-orm/core";
import { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { AuthorizationTarget } from "@quantgebra/yarddog-runtime/authorization/AuthorizationTarget.ts";
import { AuthError } from "@quantgebra/barnowl-auth/AuthError.js";
import type { SubjectDirectory } from "@quantgebra/yarddog-server/permissions/SubjectDirectory.ts";
import type { RoleView } from "@quantgebra/barnowl-rbac/RoleService.js";
import { RoleService } from "@quantgebra/barnowl-rbac/RoleService.js";
import { RoleMappingRecord } from "@quantgebra/barnowl-rbac/RoleMappingRecord.js";
import { Database } from "@quantgebra/yarddog-server/Database.ts";
import { Grant } from "@quantgebra/yarddog-runtime/authorization/Grant.ts";
import type { OidcProviderJsonType } from "@quantgebra/barnowl-auth/oidc/OidcProviderSettings.js";
import type { ProviderInput } from "@quantgebra/yarddog-server/http/auth/ProviderInput.ts";
import * as providerInputModule from "@quantgebra/yarddog-server/http/auth/ProviderInput.ts";
import type { ProviderCheck } from "@quantgebra/yarddog-server/http/auth/ProviderCheck.ts";
import * as providerCheckModule from "@quantgebra/yarddog-server/http/auth/ProviderCheck.ts";
import * as providerViewModule from "@quantgebra/yarddog-server/http/auth/ProviderView.ts";
import type { ProviderView } from "@quantgebra/yarddog-server/http/auth/ProviderView.ts";
import { OidcProviderRecord } from "@quantgebra/barnowl-auth/oidc/OidcProviderRecord.js";
import { GrantRuleRecord } from "@quantgebra/yarddog-server/permissions/GrantRuleRecord.ts";
import { Permissions } from "@quantgebra/yarddog-server/permissions/Permissions.ts";
import { RuleService } from "@quantgebra/yarddog-server/permissions/RuleService.ts";
import type { RuleInput, RulesView } from "@quantgebra/yarddog-server/permissions/RuleService.ts";
import { FakeOidcProvider } from "../support/FakeOidcProvider.ts";

// the projects and environments that rules can be limited to
const SUBJECTS: SubjectDirectory = {
    subjectsOf: (kind) => {
        const byKind: Record<string, { id: string; label: string }[]> = {
            "project": [{ id: "proj-shop", label: "Shop" }],
            "environment": [{ id: "env-prod", label: "Prod" }],
            "config-repository": [{ id: "repo-team", label: "Team" }],
        };

        return byKind[kind] ?? [];
    },
};
const ADMIN: Actor = new Actor("a1", "root", "Root", "local", ["administrators"], [new Grant("admin", null)]);

// =====================================================================================================================
// the providers, the rules and the roles as the entry points of a server use them: each call is made in a transaction
// of its own, as the page of the settings makes it; a check of a provider reads in a transaction and asks the provider
// after it
class EntryPoints {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the database that everything is kept in
    private readonly entityManager: EntityManager;
    // the roles and their mappings
    private readonly roleService: RoleService;
    // the rules of the server
    private readonly ruleService: RuleService;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        entityManager: EntityManager,
        roleService: RoleService,
        ruleService: RuleService,
    ) {
        this.entityManager = entityManager;
        this.roleService = roleService;
        this.ruleService = ruleService;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async provider(name: string): Promise<OidcProviderSettings | undefined> {
        const result: OidcProviderSettings | undefined = await this.read(
            async (entityManager: EntityManager): Promise<OidcProviderSettings | undefined> => {
                const record: OidcProviderRecord | null = await OidcProviderRecord.findByName(entityManager, name);

                return record?.toSettings();
            },
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async rules(): Promise<GrantRuleJsonType[]> {
        return this.read((entityManager: EntityManager) => GrantRuleRecord.listRules(entityManager));
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async providerViews(): Promise<ProviderView[]> {
        return this.read((entityManager: EntityManager) => providerViewModule.listProviderViews(entityManager));
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async rulesView(): Promise<RulesView> {
        return this.read((entityManager: EntityManager) => this.ruleService.view(entityManager));
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async listRoles(): Promise<RoleView[]> {
        return this.read((entityManager: EntityManager) => this.roleService.list(entityManager));
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async saveProvider(input: ProviderInput, isAdding: boolean): Promise<void> {
        await this.change((entityManager: EntityManager) => this.saveProviderIn(entityManager, input, isAdding));
    }

    // -----------------------------------------------------------------------------------------------------------------
    private async saveProviderIn(entityManager: EntityManager, input: ProviderInput, isAdding: boolean): Promise<void> {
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
        else if (existingProvider === null) {
            throw new AuthError("not_found", `There is no provider named "${provider.name}".`);
        }

        const hasExistingSecret: boolean = existingProvider?.hasSecret() ?? false;
        const isSecretMissing: boolean = secret === "" && !hasExistingSecret;

        if (isSecretMissing) {
            throw new AuthError("invalid_request", "Enter the client secret that the provider gave the server.");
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
    // removes the provider with the name and the mappings of its groups, as the settings page does
    public async removeProvider(name: string): Promise<void> {
        await this.change((entityManager: EntityManager) => this.removeProviderIn(entityManager, name));
    }

    // -----------------------------------------------------------------------------------------------------------------
    private async removeProviderIn(entityManager: EntityManager, name: string): Promise<void> {
        const provider: OidcProviderRecord | null = await OidcProviderRecord.findByName(entityManager, name);

        if (provider === null) {
            throw new AuthError("not_found", `There is no provider named "${name}".`);
        }

        await provider.delete(entityManager);
        await RoleMappingRecord.deleteByProvider(entityManager, provider);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async checkProvider(name: string): Promise<ProviderCheck> {
        const settings: OidcProviderSettings | undefined = await this.provider(name);
        const result: ProviderCheck = await providerCheckModule.checkProvider(name, settings);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async addRule(input: RuleInput): Promise<void> {
        await this.change((entityManager: EntityManager) => this.ruleService.addRule(entityManager, input));
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async removeRule(index: number): Promise<void> {
        await this.change((entityManager: EntityManager) => this.ruleService.removeRule(entityManager, index));
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async createRole(input: RoleInput): Promise<void> {
        await this.read((entityManager: EntityManager) => this.roleService.create(entityManager, input));
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async removeRole(name: string): Promise<void> {
        await this.read((entityManager: EntityManager) => this.roleService.remove(entityManager, name));
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async addMapping(input: MappingInput): Promise<void> {
        await this.read((entityManager: EntityManager) => this.roleService.addMapping(entityManager, input));
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async removeMapping(input: MappingInput): Promise<void> {
        await this.read((entityManager: EntityManager) => this.roleService.removeMapping(entityManager, input));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads in a transaction of its own
    private async read<T>(work: (entityManager: EntityManager) => Promise<T>): Promise<T> {
        const result: T = await this.entityManager.transactional(work);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes a change in a transaction of its own
    private async change(work: (entityManager: EntityManager) => Promise<void>): Promise<void> {
        await this.entityManager.transactional(work);
    }
}

// =====================================================================================================================
// a server's providers and rules on a database, which can be started again on the same database to see what was kept
type World = {
    database: Database;
    entry: EntryPoints;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const database: Database = await Database.open(":memory:");
    const fakeOidcProvider: FakeOidcProvider = new FakeOidcProvider();

    await fakeOidcProvider.start();

    try {
        await aNewServerStartsWithTheDefaultRulesAndKeepsWhatWasChanged(database);
        await aProviderIsAddedWithItsSecretKeptApartAndChangedRemovedAndNeverShown(database);
        await theAdministratorsAreBuiltInAndEverythingElseCanBeRemoved(database);
        await rulesAreAddedAndRemovedAndMustNameGroupsThatExist(database);
        await aProviderCanBeTriedWithoutLoggingAnyoneIn(database, fakeOidcProvider);
    }
    finally {
        await fakeOidcProvider.stop();
        await database.close();
    }

    console.log("All provider and rule scenarios passed.");
}

// =====================================================================================================================
// starts the providers and the rules on the database, as a server does
async function startOn(database: Database): Promise<World> {
    const entityManager: EntityManager = database.entityManager();
    const roleService: RoleService = new RoleService(new Permissions());

    await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
        const isNew: boolean = await RoleService.startUp(inner);

        await RuleService.startUp(inner, isNew);
    });

    return {
        database,
        entry: new EntryPoints(
            entityManager,
            roleService,
            new RuleService(SUBJECTS),
        ),
    };
}

// =====================================================================================================================
// the input of a provider with the secret entered, which is what a form carries
function providerInput(name: string, overrides: Partial<ProviderInput> = {}): ProviderInput {
    return {
        name,
        label: `Login with ${name}`,
        issuer: `https://${name}.example.test/`,
        clientId: `${name}-client`,
        secret: "s3cret-of-the-provider",
        scopes: "",
        groupsClaim: "",
        usernameClaim: "",
        nameClaim: "",
        emailClaim: "",
        logout: "none",
        isInsecureHttpAllowed: false,
        authorizeParameters: "",
        ...overrides,
    };
}

// =====================================================================================================================
// what the refusal of a change says, undefined when it was not refused
async function refusalOf(work: Promise<unknown>): Promise<AuthError | undefined> {
    let result: AuthError | undefined;

    try {
        await work;
    }
    catch (error) {
        if (error instanceof AuthError) {
            result = error;
        }
        else {
            throw error;
        }
    }

    return result;
}

// =====================================================================================================================
async function aNewServerStartsWithTheDefaultRulesAndKeepsWhatWasChanged(database: Database): Promise<void> {
    console.log("1. a new server starts with the default rules, and a server that starts again keeps what was changed");

    const firstWorld: World = await startOn(database);

    assert.deepEqual(
        (await firstWorld.entry.rules()).map((rule) => rule.role),
        ["global-viewers", "global-deployers", "global-deployers"],
    );
    assert.equal((await firstWorld.entry.listRoles()).some((role) => role.name === "administrators"), true);

    await firstWorld.entry.createRole({ name: "auditors", description: "" });
    await firstWorld.entry.addRule(ruleInput("auditors"));

    // a server that starts again has the rules that were kept, not the default ones
    const worldAgain: World = await startOn(database);

    assert.equal((await worldAgain.entry.rules()).some((rule) => rule.role === "auditors"), true);

    const listedRulesView: RulesView = await worldAgain.entry.rulesView();

    await worldAgain.entry.removeRule(listedRulesView.rules.findIndex((rule) => rule.roleName === "auditors"));

    // a server whose rules were all removed does not get the default ones back when it starts again
    const otherDatabase: Database = await Database.open(":memory:");

    try {
        const emptiedWorld: World = await startOn(otherDatabase);

        while ((await emptiedWorld.entry.rules()).length > 0) {
            await emptiedWorld.entry.removeRule(0);
        }

        assert.deepEqual(await (await startOn(otherDatabase)).entry.rules(), []);
    }
    finally {
        await otherDatabase.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
function ruleInput(role: string, overrides: Partial<RuleInput> = {}): RuleInput {
    return {
        roleName: role,
        permission: "view",
        subjectKindAndId: "",
        ...overrides,
    };
}

// =====================================================================================================================
// the secret that the database keeps for the provider, null when it keeps no provider by the name or no secret for it
async function storedSecretOf(world: World, name: string): Promise<string | null> {
    const record: OidcProviderRecord | null = await world.database.entityManager().transactional(
        (entityManager: EntityManager) => OidcProviderRecord.findByName(entityManager, name),
    );

    return record?.clientSecret ?? null;
}

// =====================================================================================================================
async function aProviderIsAddedWithItsSecretKeptApartAndChangedRemovedAndNeverShown(
    database: Database,
): Promise<void> {
    console.log("2. a provider is added with its secret kept apart, changed and removed, and the secret is not shown");

    const world: World = await startOn(database);

    await world.entry.saveProvider(providerInput("okta"), true);

    // the secret is kept with the provider, and is never in what is shown
    assert.equal(await storedSecretOf(world, "okta"), "s3cret-of-the-provider");
    assert.equal((await world.entry.provider("okta"))?.clientSecret, "s3cret-of-the-provider");

    const views: ProviderView[] = await world.entry.providerViews();

    assert.equal(JSON.stringify(views).includes("s3cret"), false);
    assert.equal(views[0]?.isSecretPresent, true);
    assert.deepEqual(views[0]?.scopes, "openid profile email");

    // changed without a secret, it keeps the one it has; with one, it has the new one
    await world.entry.saveProvider(providerInput("okta", { label: "Okta", secret: "" }), false);
    assert.equal((await world.entry.provider("okta"))?.label, "Okta");
    assert.equal((await world.entry.provider("okta"))?.clientSecret, "s3cret-of-the-provider");
    await world.entry.saveProvider(providerInput("okta", { secret: "the-new-one" }), false);
    assert.equal((await world.entry.provider("okta"))?.clientSecret, "the-new-one");

    // the claims, scopes and parameters that were entered are used, and empty ones have their usual names
    await world.entry.saveProvider(
        providerInput("okta", {
            secret: "",
            scopes: "openid email",
            groupsClaim: "https://example.test/roles",
            authorizeParameters: "audience=https://deploy.example.test\nprompt = login",
            logout: "auth0",
        }),
        false,
    );

    const okta: OidcProviderSettings | undefined = await world.entry.provider("okta");

    assert.deepEqual(okta?.scopes, ["openid", "email"]);
    assert.equal(okta?.claims.groups, "https://example.test/roles");
    assert.equal(okta?.claims.username, "preferred_username");
    assert.deepEqual(okta?.authorizeParameters, {
        audience: "https://deploy.example.test",
        prompt: "login",
    });
    assert.equal(okta?.logout, "auth0");

    // a new secret that is entered replaces the one that was kept, and the provider uses it at once
    await world.entry.saveProvider(providerInput("okta", { secret: "a-rotated-secret" }), false);
    assert.equal((await world.entry.provider("okta"))?.clientSecret, "a-rotated-secret");
    assert.equal(await storedSecretOf(world, "okta"), "a-rotated-secret");
    assert.equal((await world.entry.providerViews())[0]?.isSecretPresent, true);

    // adding the same name again, changing one that is not there, a name that is not one, and a secret that was not
    // entered are refused
    assert.equal(
        (await refusalOf(world.entry.saveProvider(providerInput("okta"), true)))?.reason,
        "conflict",
    );
    assert.equal(
        (await refusalOf(world.entry.saveProvider(providerInput("nobody"), false)))?.reason,
        "not_found",
    );
    assert.equal(
        (await refusalOf(world.entry.saveProvider(providerInput("Bad Name"), true)))?.reason,
        "invalid_request",
    );
    assert.match(
        (await refusalOf(world.entry.saveProvider(providerInput("local"), true)))?.message ?? "",
        /The name "local" is reserved/,
    );
    assert.match(
        (await refusalOf(world.entry.saveProvider(providerInput("empty", { secret: "" }), true)))
            ?.message ?? "",
        /Enter the client secret/,
    );
    assert.match(
        (await refusalOf(world.entry.saveProvider(
            providerInput("hasty", { authorizeParameters: "no equals sign" }),
            true,
        )))?.message ?? "",
        /is not a parameter: write it as name=value/,
    );
    assert.match(
        (await refusalOf(world.entry.saveProvider(providerInput("web", { issuer: "not a url" }), true)))
            ?.message ?? "",
        /issuer/,
    );
    assert.equal(await world.entry.provider("empty"), undefined);

    // a provider is removed with the secret that was kept for it
    await world.entry.saveProvider(providerInput("gone"), true);
    assert.equal(await storedSecretOf(world, "gone"), "s3cret-of-the-provider");
    await world.entry.removeProvider("gone");
    assert.equal(await storedSecretOf(world, "gone"), null);
    assert.equal(await world.entry.provider("gone"), undefined);
    assert.equal((await refusalOf(world.entry.removeProvider("gone")))?.reason, "not_found");
    await world.entry.removeProvider("okta");
    console.log("PASS\n");
}

// =====================================================================================================================
async function theAdministratorsAreBuiltInAndEverythingElseCanBeRemoved(database: Database): Promise<void> {
    console.log("3. the role of the administrators needs no rule and stays; every rule, mapping and provider can go");

    const world: World = await startOn(database);

    // the role of the administrators cannot be given a rule, nor be removed
    assert.match(
        (await refusalOf(world.entry.addRule(ruleInput("administrators", { permission: "admin" }))))
            ?.message ?? "",
        /is the role of the administrators, which may do everything without a rule/,
    );
    assert.equal((await refusalOf(world.entry.removeRole("administrators")))?.reason, "conflict");

    // a provider with a mapping to a role that a rule makes administrators can be taken away, mapping and all
    await world.entry.saveProvider(providerInput("sso"), true);
    await world.entry.createRole({ name: "everyone", description: "" });
    await world.entry.addRule(ruleInput("everyone", { permission: "admin" }));
    await world.entry.addMapping({ providerName: "sso", providerGroup: "staff", roleName: "everyone" });
    await world.entry.removeMapping({ providerName: "sso", providerGroup: "staff", roleName: "everyone" });
    await world.entry.addMapping({ providerName: "sso", providerGroup: "staff", roleName: "everyone" });
    await world.entry.removeProvider("sso");

    // the mappings of a provider that is removed go with it
    const roles: RoleView[] = await world.entry.listRoles();
    const everyone: RoleView | undefined = roles.find((role) => role.name === "everyone");

    assert.deepEqual(everyone?.mappedFrom, []);

    const listedRulesView: RulesView = await world.entry.rulesView();

    await world.entry.removeRule(listedRulesView.rules.findIndex((rule) => rule.roleName === "everyone"));
    await world.entry.removeRole("everyone");
    console.log("PASS\n");
}

// =====================================================================================================================
async function rulesAreAddedAndRemovedAndMustNameGroupsThatExist(database: Database): Promise<void> {
    console.log("4. rules are added and removed, and a rule can only name a role that there is");

    const world: World = await startOn(database);
    const ruleCountBefore: number = (await world.entry.rules()).length;

    await world.entry.createRole({ name: "prod-deployers", description: "" });
    await world.entry.addRule(ruleInput("prod-deployers", {
        permission: "deploy-to",
        subjectKindAndId: "environment:env-prod",
    }));

    const addedRule: RulesView["rules"][number] | undefined =
        (await world.entry.rulesView()).rules.find((rule) => rule.roleName === "prod-deployers");
    const rulesNow: GrantRule[] = (await world.entry.rules()).map(GrantRule.fromJson);

    assert.equal(rulesNow.length, ruleCountBefore + 1);
    assert.deepEqual(addedRule?.grants, ["deploy-to on Prod (environment)"]);

    // it works at once for somebody in the role
    const prodTarget: AuthorizationTarget = AuthorizationTarget.fromEnvironment({
        id: "env-prod",
        repositoryId: null,
    });

    assert.equal(
        new Actor("u", "dep", "Dep", "local", ["prod-deployers"], rulesNow
            .filter((rule) => rule.doesApplyTo(["prod-deployers"]))
            .flatMap((rule) => rule.grants)).can("deploy-to", prodTarget),
        true,
    );

    assert.match(
        (await refusalOf(world.entry.addRule(ruleInput("x"))))?.message ?? "",
        /There is no role named "x"/,
    );
    assert.equal(
        (await refusalOf(world.entry.addRule(ruleInput("", { permission: "view" }))))?.reason,
        "invalid_request",
    );
    assert.equal(
        (await refusalOf(world.entry.addRule(ruleInput("x", { permission: "root" }))))?.reason,
        "invalid_request",
    );

    // a subject has to be of the kind that the permission is about, and has to be there
    const attempt: (permission: string, subject: string) => Promise<AuthError | undefined> =
        async (permission: string, subject: string) =>
            refusalOf(world.entry.addRule(
                ruleInput(
                    "prod-deployers",
                    {
                        permission,
                        subjectKindAndId: subject,
                    },
                ),
            ));
    const wrongKind: AuthError | undefined = await attempt("deploy-to", "project:proj-shop");
    const unknownAuthError: AuthError | undefined = await attempt("deploy", "project:nothing");
    const forEverything: AuthError | undefined = await attempt("view", "environment:env-prod");

    assert.match(wrongKind?.message ?? "", /is limited to environment or config-repository, not to a project/);
    assert.match(unknownAuthError?.message ?? "", /There is no project with the id "nothing"/);
    assert.match(forEverything?.message ?? "", /is for everything/);
    assert.equal((await refusalOf(world.entry.removeRule(99)))?.reason, "not_found");
    assert.equal((await world.entry.rules()).length, ruleCountBefore + 1);

    const listedRulesView: RulesView = await world.entry.rulesView();
    const prodRule: number = listedRulesView.rules.findIndex((rule) => rule.roleName === "prod-deployers");

    await world.entry.removeRule(prodRule);
    assert.equal((await world.entry.rules()).length, ruleCountBefore);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aProviderCanBeTriedWithoutLoggingAnyoneIn(
    database: Database,
    fakeOidcProvider: FakeOidcProvider,
): Promise<void> {
    console.log("5. a provider can be tried: it says when the provider answers, and why not when it does not");

    const world: World = await startOn(database);

    await world.entry.saveProvider(
        providerInput("fake", {
            issuer: fakeOidcProvider.issuer(),
            clientId: fakeOidcProvider.clientId,
            secret: fakeOidcProvider.clientSecret,
            isInsecureHttpAllowed: true,
        }),
        true,
    );

    const workedProviderCheck: ProviderCheck = await world.entry.checkProvider("fake");

    assert.equal(workedProviderCheck.hasWorked, true);
    assert.match(workedProviderCheck.message, /answered at/);

    // a provider that is not there, and one that cannot be reached, say so
    assert.equal((await world.entry.checkProvider("nothing")).hasWorked, false);
    await world.entry.saveProvider(
        providerInput("unreachable", {
            issuer: "http://127.0.0.1:9/",
            isInsecureHttpAllowed: true,
        }),
        true,
    );
    assert.equal((await world.entry.checkProvider("unreachable")).hasWorked, false);

    // one whose secret is gone says that
    await world.entry.saveProvider(providerInput("nosecret"), true);
    await world.database.entityManager().transactional(async (entityManager: EntityManager): Promise<void> => {
        const record: OidcProviderRecord | null = await OidcProviderRecord.findByName(entityManager, "nosecret");

        if (record !== null) {
            record.clientSecret = null;
        }
    });
    assert.match(
        (await world.entry.checkProvider("nosecret")).message,
        /has no client secret/,
    );
    const views: ProviderView[] = await world.entry.providerViews();

    assert.equal(views.find((item) => item.name === "nosecret")?.isSecretPresent, false);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
