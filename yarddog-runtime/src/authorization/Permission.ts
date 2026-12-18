import * as z from "zod";

// =====================================================================================================================
// the kinds of thing that a grant can be limited to. A config repository holds projects and environments, so a grant
// for one is a grant for everything that it holds.
export type SubjectKind = "project" | "environment" | "config-repository";

// =====================================================================================================================
// what a person can be allowed to do: look at everything ("view"), deploy a project ("deploy"), deploy to an
// environment ("deploy-to"), read a config repository again ("sync-config"), and manage users and everything else
// ("admin"), which includes every other permission everywhere. A deployment needs both "deploy" for its project and
// "deploy-to" for its environment, which are given separately, so who may do the one is not tied to who may do the
// other.
export const PermissionSchema = z.enum(["view", "deploy", "deploy-to", "sync-config", "admin"]);

export type Permission = z.infer<typeof PermissionSchema>;

// =====================================================================================================================
// a permission as the server keeps and shows it: its name, what it is called and for, and the kinds of thing that a
// grant of it can be limited to (none for a permission that is about everything)
export type PermissionDefinition = {
    name: Permission;
    label: string;
    description: string;
    subjectKinds: SubjectKind[];
};

// =====================================================================================================================
// the permissions that there are. The server makes sure that the database has them.
export const PERMISSION_DEFINITIONS: PermissionDefinition[] = [
    {
        name: "view",
        label: "View",
        description: "see everything",
        subjectKinds: [],
    },
    {
        name: "deploy",
        label: "Deploy a project",
        description: "make releases of a project, and deploy it, for a project or everything in a config repository",
        subjectKinds: ["project", "config-repository"],
    },
    {
        name: "deploy-to",
        label: "Deploy to an environment",
        description: "deploy to an environment, for an environment or everything in a config repository",
        subjectKinds: ["environment", "config-repository"],
    },
    {
        name: "sync-config",
        label: "Sync a config repository",
        description: "read a config repository again, for one config repository or every config repository",
        subjectKinds: ["config-repository"],
    },
    {
        name: "admin",
        label: "Administer",
        description: "everything everywhere, including users, groups and the auth settings",
        subjectKinds: [],
    },
];
