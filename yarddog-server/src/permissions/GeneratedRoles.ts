import type { EntityManager } from "@mikro-orm/core";
import { RoleMappingRecord } from "@quantgebra/barnowl-rbac/RoleMappingRecord.js";
import { RoleRecord } from "@quantgebra/barnowl-rbac/RoleRecord.js";
import { UserRoleRecord } from "@quantgebra/barnowl-rbac/UserRoleRecord.js";
import { Grant } from "@quantgebra/yarddog-runtime/authorization/Grant.ts";
import type { SubjectKind } from "@quantgebra/yarddog-runtime/authorization/Permission.ts";
import type { SubjectChoice, SubjectDirectory } from "@quantgebra/yarddog-server/permissions/SubjectDirectory.ts";

// =====================================================================================================================
// the roles that YardDog makes itself, one for each config repository, project and environment, so that nobody has to
// make the roles that give access to them. What such a role is given is not in the rules but follows from what it was
// made for: for a project, to deploy it; for an environment, to deploy to it; for a config repository, both for
// everything that it holds. The roles are kept with the others, which only record what each was made for.
export class GeneratedRoles {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // the kinds of thing that roles are made for
    private static readonly KINDS: SubjectKind[] = ["config-repository", "project", "environment"];
    // the names that start the roles that the server makes: one for each kind of thing that it makes them for
    private static readonly PREFIX_BY_KIND: Record<SubjectKind, string> = {
        "config-repository": "repository",
        project: "project",
        environment: "environment",
    };

    // -----------------------------------------------------------------------------------------------------------------
    // whether a name is one that only the roles that the server makes can have
    public static isReservedName(name: string): boolean {
        return Object.values(GeneratedRoles.PREFIX_BY_KIND).some((prefix) => name.startsWith(`${prefix}:`));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what a role that the server made is given, which none of the rules say: nothing for a role that an
    // administrator made
    public static grantsOf(role: RoleRecord): Grant[] {
        const result: Grant[] = [];
        const kind: SubjectKind | undefined = GeneratedRoles.KINDS.find((item) => item === role.generatedKind);

        if (kind !== undefined && role.generatedSubject !== null) {
            if (kind === "config-repository") {
                result.push(new Grant("sync-config", role.generatedSubject, kind));
            }

            if (kind !== "environment") {
                result.push(new Grant("deploy", role.generatedSubject, kind));
            }

            if (kind !== "project") {
                result.push(new Grant("deploy-to", role.generatedSubject, kind));
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the name of a thing as a role's name can have it: lower case, with the characters that a role's name cannot
    // have made into dashes, so that "Fixture Project" is "fixture-project"
    private static slugOf(label: string): string {
        return label.toLowerCase().replace(/[^a-z0-9._]+/g, "-").replace(/^-+|-+$/g, "");
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what the role that is made for a thing says that it is for
    private static descriptionOf(kind: SubjectKind, label: string): string {
        let result: string = `may deploy the project ${label}`;

        if (kind === "environment") {
            result = `may deploy to the environment ${label}`;
        }
        else if (kind === "config-repository") {
            result = `may deploy everything in the config repository ${label}, and deploy to its environments`;
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // makes a role for each config repository, project and environment that there is, and takes away the roles of
    // what is gone, so that nobody has to make the roles that give access to them. The server decides what such a
    // role is given: deploying the project, deploying to the environment, or both for what a config repository holds.
    // A role whose thing was renamed is renamed, and its users and mappings go on referring to it. A role whose thing
    // is gone is removed when nobody is in it and nothing is mapped to it, and is otherwise left. It works in the
    // caller's transaction, which the server's startup and each reload of the configuration open.
    public async sync(entityManager: EntityManager, subjects: SubjectDirectory): Promise<void> {
        const roles: RoleRecord[] = await RoleRecord.listAll(entityManager);

        for (const kind of GeneratedRoles.KINDS) {
            const choices: SubjectChoice[] = subjects.subjectsOf(kind);
            const ids: Set<string> = new Set(choices.map((choice) => choice.id));
            const ownRoles: RoleRecord[] = roles.filter((role) => role.generatedKind === kind);

            for (const choice of choices) {
                this.ensureGenerated(entityManager, kind, choice, ownRoles, roles);
            }

            const rolesOfWhatIsGone: RoleRecord[] = ownRoles.filter((item) => !ids.has(item.generatedSubject ?? ""));
            const goneRoleIds: string[] = rolesOfWhatIsGone.map((role) => role.id);
            const memberCounts: Map<string, number> = await UserRoleRecord.countsByRole(entityManager, goneRoleIds);
            const mappingCounts: Map<string, number> = await RoleMappingRecord.countsByRole(entityManager, goneRoleIds);

            for (const role of rolesOfWhatIsGone) {
                const members: number = memberCounts.get(role.id) ?? 0;
                const mappings: number = mappingCounts.get(role.id) ?? 0;

                if (members === 0 && mappings === 0) {
                    role.delete(entityManager);
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the role of one config repository, project or environment, or renames it, or says what it is for again
    private ensureGenerated(
        entityManager: EntityManager,
        kind: SubjectKind,
        choice: SubjectChoice,
        ownRoles: RoleRecord[],
        allRoles: RoleRecord[],
    ): void {
        const name: string = `${GeneratedRoles.PREFIX_BY_KIND[kind]}:${GeneratedRoles.slugOf(choice.label)}`;
        const description: string = GeneratedRoles.descriptionOf(kind, choice.label);
        const existingRole: RoleRecord | undefined = ownRoles.find((role) => role.generatedSubject === choice.id);
        const isTaken: boolean = allRoles.some((role) => role.name === name && role.generatedSubject !== choice.id);

        if (!isTaken && RoleRecord.isValidRoleName(name)) {
            if (existingRole === undefined) {
                RoleRecord.create(entityManager, name, description, new Date(), kind, choice.id);
            }
            else {
                existingRole.rename(name);
                existingRole.description = description;
            }
        }
    }
}
