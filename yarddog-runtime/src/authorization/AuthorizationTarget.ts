import type { SubjectKind } from "@quantgebra/yarddog-runtime/authorization/Permission.ts";

// =====================================================================================================================
// a project or environment as authorization needs it: its id and the id of the config repository that holds it, when
// that is known
export type ConfigRepositoryMember = {
    id: string;
    repositoryId: string | null;
};

// =====================================================================================================================
// a thing that a permission is asked about, with the config repository that holds it when there is one. The parent lets
// a grant for a repository cover its projects and environments without comparing ids of different kinds of things.
export class AuthorizationTarget {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // the project as a target, with its config repository as the parent when known
    public static fromProject(project: ConfigRepositoryMember): AuthorizationTarget {
        return AuthorizationTarget.fromMember("project", project);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the environment as a target, with its config repository as the parent when known
    public static fromEnvironment(environment: ConfigRepositoryMember): AuthorizationTarget {
        return AuthorizationTarget.fromMember("environment", environment);
    }

    // -----------------------------------------------------------------------------------------------------------------
    private static fromMember(kind: SubjectKind, member: ConfigRepositoryMember): AuthorizationTarget {
        let parent: AuthorizationTarget | null = null;

        if (member.repositoryId !== null) {
            parent = new AuthorizationTarget("config-repository", member.repositoryId);
        }

        const result: AuthorizationTarget = new AuthorizationTarget(kind, member.id, parent);

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the kind of thing the target is
    public readonly kind: SubjectKind;
    // the id of the thing
    public readonly id: string;
    // the config repository that holds the thing, null when there is none or it is not known
    public readonly parent: AuthorizationTarget | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(kind: SubjectKind, id: string, parent: AuthorizationTarget | null = null) {
        this.kind = kind;
        this.id = id;
        this.parent = parent;
    }
}
