import * as z from "zod";
import type { AuthorizationTarget } from "@quantgebra/yarddog-runtime/authorization/AuthorizationTarget.ts";
import { PermissionSchema } from "@quantgebra/yarddog-runtime/authorization/Permission.ts";
import type { Permission, SubjectKind } from "@quantgebra/yarddog-runtime/authorization/Permission.ts";

// =====================================================================================================================
// one thing a person is allowed to do, optionally only for one subject: the permission says which kinds of subject it
// can be limited to (a project or a config repository, an environment or a config repository), and the grant names
// the kind and the one by its id
export const GrantJsonSchema = z.strictObject({
    permission: PermissionSchema,
    subjectKind: z.enum(["project", "environment", "config-repository"]).optional(),
    subject: z.string().trim().min(1).optional(),
}).refine(
    (grant) => (grant.subject === undefined) === (grant.subjectKind === undefined),
    { message: "give both the subject and its kind, or neither" },
);

export type GrantJsonType = z.infer<typeof GrantJsonSchema>;

// =====================================================================================================================
// a permission that has been given, with the one subject it is limited to; a grant with no subject is for every subject
export class Grant {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    public static fromJson(grantJson: GrantJsonType): Grant {
        return new Grant(grantJson.permission, grantJson.subject ?? null, grantJson.subjectKind ?? null);
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // what is allowed
    public readonly permission: Permission;
    // the id of the only subject it is allowed for, null for every subject
    public readonly subjectId: string | null;
    // what kind of thing the subject is, null when there is no subject
    public readonly subjectKind: SubjectKind | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(permission: Permission, subjectId: string | null, subjectKind: SubjectKind | null = null) {
        this.permission = permission;
        this.subjectId = subjectId;
        this.subjectKind = subjectKind;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether the grant covers a permission wanted for a typed target: the grant covers it when it names that target or
    // its config repository, so that what is given for one project is only for it and what is given for a repository is
    // for all that it holds. "admin" covers everything everywhere. Any grant covers "view", since someone who may do
    // something may see it. Otherwise the permission has to be the one wanted.
    public doesCover(permission: Permission, target: AuthorizationTarget | null = null): boolean {
        let result: boolean = false;
        const isAdministrator: boolean = this.permission === "admin";
        const isViewRequested: boolean = permission === "view";

        if (isAdministrator || isViewRequested) {
            result = true;
        }
        else if (this.permission === permission) {
            if (this.subjectId === null) {
                result = true;
            }
            else if (target !== null) {
                result = this.doesMatch(target);

                if (!result) {
                    const parent: AuthorizationTarget | null = target.parent;

                    if (parent !== null) {
                        result = this.doesMatch(parent);
                    }
                }
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether the scoped grant names exactly this kind and id of target
    private doesMatch(target: AuthorizationTarget): boolean {
        const isSameKind: boolean = this.subjectKind === target.kind;
        const isSameId: boolean = this.subjectId === target.id;
        const result: boolean = isSameKind && isSameId;

        return result;
    }
}
