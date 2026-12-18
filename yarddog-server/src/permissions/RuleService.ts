import type { EntityManager } from "@mikro-orm/core";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { AuthError } from "@quantgebra/barnowl-auth/AuthError.js";
import { GrantRule, GrantRuleJsonSchema } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";
import type { GrantRuleJsonType } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";
import { GrantRuleRecord } from "@quantgebra/yarddog-server/permissions/GrantRuleRecord.ts";
import { RoleRecord } from "@quantgebra/barnowl-rbac/RoleRecord.js";
import { PERMISSION_DEFINITIONS } from "@quantgebra/yarddog-runtime/authorization/Permission.ts";
import type { PermissionDefinition, SubjectKind } from "@quantgebra/yarddog-runtime/authorization/Permission.ts";
import type { SubjectChoice, SubjectDirectory } from "@quantgebra/yarddog-server/permissions/SubjectDirectory.ts";
import * as parseConfigModule from "@quantgebra/yarddog-config/utils/parseConfig.ts";

// =====================================================================================================================
// what an administrator enters about a rule: the people of a role are given one permission, for every subject of
// the kind that it is about (every project, every environment) or only for the one whose id is given
export type RuleInput = {
    roleName: string;
    permission: string;
    subjectKindAndId: string;
};

// =====================================================================================================================
// a rule as the page shows it: what the people of a role are given
export type RuleView = {
    index: number;
    roleName: string;
    grants: string[];
};

// =====================================================================================================================
// a permission as the form of a rule offers it: what it is called and for, and the kind of subject that it can be
// limited to
export type PermissionChoiceView = {
    name: string;
    label: string;
    description: string;
    subjectKinds: string;
};

// =====================================================================================================================
// the rules as the page of the settings shows them, with what the form of a new rule offers
export type RulesView = {
    rules: RuleView[];
    permissions: PermissionChoiceView[];
    projects: SubjectChoice[];
    environments: SubjectChoice[];
    repositories: SubjectChoice[];
};

// =====================================================================================================================
// the rules that give roles what they may do, which administrators change on the page of the settings and which are
// kept in the database, and read from it whenever they are needed
export class RuleService {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // starts the rules of the server in the caller's transaction: a new server makes the roles that the rules that it
    // starts with (the default ones) name, and keeps those rules
    public static async startUp(
        entityManager: EntityManager,
        isNew: boolean,
        startingRules: GrantRuleJsonType[] = GrantRule.DEFAULT_RULES_JSON,
    ): Promise<void> {
        if (isNew) {
            await RoleRecord.createMissing(entityManager, startingRules.map((rule) => rule.role));
            await GrantRuleRecord.replaceRules(entityManager, startingRules);
        }
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the projects and environments that rules can limit a permission to
    private readonly subjects: SubjectDirectory;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(subjects: SubjectDirectory) {
        this.subjects = subjects;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the rules in force, as they are kept, read in the caller's transaction
    public async current(entityManager: EntityManager): Promise<GrantRuleJsonType[]> {
        const result: GrantRuleJsonType[] = await GrantRuleRecord.listRules(entityManager);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the rules as they are now, with what the form of a new rule offers, for an administrator to look at, read in the
    // caller's transaction
    public async view(entityManager: EntityManager): Promise<RulesView> {
        const currentRules: GrantRuleJsonType[] = await this.current(entityManager);
        const result: RulesView = {
            rules: currentRules.map((rule, index) => ({
                index,
                roleName: rule.role,
                grants: rule.grants.map((grant) => this.grantText(grant.permission, grant.subject, grant.subjectKind)),
            })),
            permissions: PERMISSION_DEFINITIONS.map((definition) => ({
                name: definition.name,
                label: definition.label,
                description: definition.description,
                subjectKinds: definition.subjectKinds.join(", "),
            })),
            projects: this.subjects.subjectsOf("project"),
            environments: this.subjects.subjectsOf("environment"),
            repositories: this.subjects.subjectsOf("config-repository"),
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // adds a rule that gives the people of a role a permission, in the caller's transaction
    public async addRule(entityManager: EntityManager, input: RuleInput): Promise<void> {
        const grant: Record<string, string> = { permission: input.permission };

        if (input.subjectKindAndId.trim() !== "") {
            // the subject comes as its kind and its id, as the form offers it: "project:<id>"
            const separator: number = input.subjectKindAndId.indexOf(":");

            grant.subjectKind = input.subjectKindAndId.slice(0, Math.max(separator, 0)).trim();
            grant.subject = input.subjectKindAndId.slice(separator + 1).trim();
        }

        const rule: Record<string, unknown> = {
            role: input.roleName.trim(),
            grants: [grant],
        };

        let checkedRule: GrantRuleJsonType;

        try {
            checkedRule = parseConfigModule.parseConfig(GrantRuleJsonSchema, rule, "Invalid rule");
        }
        catch (error) {
            throw new AuthError("invalid_request", error instanceof Error ? error.message : String(error));
        }

        this.requireSubjectToFit(checkedRule);

        await this.requireForRule(entityManager, checkedRule.role);
        await this.change(entityManager, [...(await this.current(entityManager)), checkedRule]);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // removes the rule at the position that the page showed it at, in the caller's transaction
    public async removeRule(entityManager: EntityManager, index: number): Promise<void> {
        const currentRules: GrantRuleJsonType[] = await this.current(entityManager);

        if (currentRules[index] === undefined) {
            throw new AuthError("not_found", "There is no such rule.");
        }

        await this.change(entityManager, currentRules.filter((_, position) => position !== index));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // how a grant is written on the page: the permission, and what it is limited to, by name and kind
    private grantText(permission: string, subjectId: string | undefined, subjectKind: SubjectKind | undefined): string {
        let result: string = permission;

        if (subjectId !== undefined && subjectKind !== undefined) {
            const choices: SubjectChoice[] = this.subjects.subjectsOf(subjectKind);
            const choice: SubjectChoice | undefined = choices.find((item) => item.id === subjectId);
            const label: string = choice?.label ?? `${subjectId} (not found)`;

            result = `${permission} on ${label} (${subjectKind})`;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // that every subject that the rule names is of the kind that its permission is about, and is there
    private requireSubjectToFit(rule: GrantRuleJsonType): void {
        for (const grant of rule.grants) {
            const definition: PermissionDefinition | undefined = PERMISSION_DEFINITIONS
                .find((item) => item.name === grant.permission);

            if (grant.subject !== undefined && grant.subjectKind !== undefined) {
                const kinds: SubjectKind[] = definition?.subjectKinds ?? [];

                if (kinds.length === 0) {
                    throw new AuthError(
                        "invalid_request",
                        `The permission "${grant.permission}" is for everything, so it is not limited to a subject.`,
                    );
                }

                if (!kinds.includes(grant.subjectKind)) {
                    throw new AuthError(
                        "invalid_request",
                        `The permission "${grant.permission}" is limited to ${kinds.join(" or ")}, not to a `
                        + `${grant.subjectKind}.`,
                    );
                }

                const isThere: boolean = this.subjects.subjectsOf(grant.subjectKind)
                    .some((choice) => choice.id === grant.subject);

                if (!isThere) {
                    throw new AuthError(
                        "invalid_request",
                        `There is no ${grant.subjectKind} with the id "${grant.subject}".`,
                    );
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // that a rule can name the role: it is there, it is not the role of the administrators, which may do everything
    // without a rule, and it is not one that the server made, whose grants are not in rules
    private async requireForRule(entityManager: EntityManager, name: string): Promise<void> {
        const role: RoleRecord | null = await RoleRecord.findByName(entityManager, name);

        if (role === null) {
            throw new AuthError(
                "invalid_request",
                `There is no role named "${name}": add it on the Roles page first.`,
            );
        }

        if (name === RoleRecord.ADMINISTRATORS) {
            throw new AuthError(
                "invalid_request",
                `"${name}" is the role of the administrators, which may do everything without a rule.`,
            );
        }

        if (role.isGenerated()) {
            throw new AuthError(
                "invalid_request",
                `"${name}" is a role that the server made, and what it is given is decided by what it was made for.`,
            );
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the rules the given ones in the caller's transaction
    private async change(entityManager: EntityManager, nextRules: GrantRuleJsonType[]): Promise<void> {
        await GrantRuleRecord.replaceRules(entityManager, nextRules);
    }
}
