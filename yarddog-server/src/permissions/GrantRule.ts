import * as z from "zod";
import { Grant, GrantJsonSchema } from "@quantgebra/yarddog-runtime/authorization/Grant.ts";

// =====================================================================================================================
// one rule as written in the auth file: the people in a role are given the listed permissions
export const GrantRuleJsonSchema = z.strictObject({
    role: z.string().trim().min(1),
    grants: z.array(GrantJsonSchema).min(1),
});

export type GrantRuleJsonType = z.infer<typeof GrantRuleJsonSchema>;

// =====================================================================================================================
// says what the members of a role may do. The roles are the server's own: what a provider calls a group is mapped to
// them, so the same rules apply to everyone, whatever way they logged in.
export class GrantRule {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // the rules that a new server starts with: global-viewers see, and global-deployers also deploy. The people in
    // the role of the administrators do everything without a rule.
    public static readonly DEFAULT_RULES_JSON: GrantRuleJsonType[] = [
        {
            role: "global-viewers",
            grants: [{ permission: "view" }],
        },
        {
            role: "global-deployers",
            grants: [{ permission: "deploy" }],
        },
        {
            role: "global-deployers",
            grants: [{ permission: "deploy-to" }],
        },
    ];

    // -----------------------------------------------------------------------------------------------------------------
    public static fromJson(ruleJson: GrantRuleJsonType): GrantRule {
        return new GrantRule(ruleJson.role, ruleJson.grants.map(Grant.fromJson));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the grants that the rules give to someone in the roles
    public static grantsFor(rules: GrantRule[], roleNames: string[]): Grant[] {
        const result: Grant[] = [];

        for (const rule of rules) {
            if (rule.doesApplyTo(roleNames)) {
                result.push(...rule.grants);
            }
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the name of the role that the rule is about
    public readonly roleName: string;
    // what the members of the role are given
    public readonly grants: Grant[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(roleName: string, grants: Grant[]) {
        this.roleName = roleName;
        this.grants = grants;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether the rule is about someone who is in the roles
    public doesApplyTo(roleNames: string[]): boolean {
        return roleNames.includes(this.roleName);
    }
}
