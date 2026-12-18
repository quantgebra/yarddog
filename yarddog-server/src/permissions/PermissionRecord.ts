import type { EntityManager } from "@mikro-orm/core";
import { EntitySchema } from "@mikro-orm/core";
import type {
    Permission,
    PermissionDefinition,
    SubjectKind,
} from "@quantgebra/yarddog-runtime/authorization/Permission.ts";

// =====================================================================================================================
// the stored record of a permission: what it is called and for, and what a grant of it can be limited to. The program
// says which permissions there are and what they mean, and makes sure that the database has them, so that what the
// grants in the database stand for can be read from the database. A permission that the program no longer has is
// retired, not deleted, so that grants that name it stay readable.
export class PermissionRecord {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // makes the stored permissions the ones that the program has: new ones are added, the ones that it still has are
    // made as it says, and the ones that it no longer has are retired
    public static async syncWith(entityManager: EntityManager, definitions: PermissionDefinition[]): Promise<void> {
        const storedPermissions: PermissionRecord[] = await PermissionRecord.listAll(entityManager);
        const storedByName: Map<string, PermissionRecord> = new Map(
            storedPermissions.map((record) => [record.name, record]),
        );
        const knownNames: Set<string> = new Set(definitions.map((definition) => definition.name));

        for (const definition of definitions) {
            const record: PermissionRecord | undefined = storedByName.get(definition.name);

            if (record === undefined) {
                entityManager.persist(new PermissionRecord(
                    definition.name,
                    definition.label,
                    definition.description,
                    definition.subjectKinds,
                    false,
                ));
            }
            else {
                record.label = definition.label;
                record.description = definition.description;
                record.subjectKinds = definition.subjectKinds;
                record.isRetired = false;
            }
        }

        const undeclaredPermissions: PermissionRecord[] = storedPermissions.filter(
            (item) => !knownNames.has(item.name),
        );

        for (const record of undeclaredPermissions) {
            record.isRetired = true;
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every stored permission, by name
    public static async listAll(entityManager: EntityManager): Promise<PermissionRecord[]> {
        const records: PermissionRecord[] = await entityManager.find(PermissionRecord, {});

        return records.sort((left, right) => left.name.localeCompare(right.name));
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // name of the permission, as grants and rules write it
    public readonly name: Permission;
    // what it is called on pages
    public label: string;
    // what it allows
    public description: string;
    // the kinds of subject that a grant of it can be limited to, none for a permission that is about everything
    public subjectKinds: SubjectKind[];
    // whether the program no longer has the permission
    public isRetired: boolean;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        name: Permission,
        label: string,
        description: string,
        subjectKinds: SubjectKind[],
        isRetired: boolean,
    ) {
        this.name = name;
        this.label = label;
        this.description = description;
        this.subjectKinds = subjectKinds;
        this.isRetired = isRetired;
    }
}

// =====================================================================================================================
// how permissions are stored: one row for each permission
export const PermissionRecordSchema: EntitySchema<PermissionRecord> =
    new EntitySchema<PermissionRecord>({
        class: PermissionRecord,
        tableName: "auth_permission",
        properties: {
            name: {
                type: "string",
                primary: true,
            },
            label: { type: "string" },
            description: { type: "text" },
            subjectKinds: { type: "json" },
            isRetired: {
                type: "boolean",
                default: false,
            },
        },
    });
