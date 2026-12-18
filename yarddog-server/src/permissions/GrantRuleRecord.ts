import type { EntityManager } from "@mikro-orm/core";
import { EntitySchema } from "@mikro-orm/core";
import * as crypto from "node:crypto";
import type { Permission, SubjectKind } from "@quantgebra/yarddog-runtime/authorization/Permission.ts";
import type { GrantRuleJsonType } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";
import { RoleRecord } from "@quantgebra/barnowl-rbac/RoleRecord.js";

// =====================================================================================================================
// one thing that a rule gives to the people of a role, as it is stored: the id of the role, and the permission with the
// subject (the id of a project or an environment) that it is limited to (or none). A rule that gives
// several things is several of these, which means the same since the things that rules give are added together. They
// are kept in the order that they were made in.
export class GrantRuleRecord {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // the rules that are kept, in the order that they were made in, each with the name that its role has now
    public static async listRules(entityManager: EntityManager): Promise<GrantRuleJsonType[]> {
        const records: GrantRuleRecord[] =
            await entityManager.find(GrantRuleRecord, {}, { orderBy: { position: "asc" } });
        const roles: RoleRecord[] = await RoleRecord.listByIds(entityManager, records.map((record) => record.roleId));
        const names: Map<string, string> = new Map(roles.map((role) => [role.id, role.name]));

        return records.map((record) => record.toRule(names.get(record.roleId) ?? record.roleId));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // keeps exactly the given rules, in their order, in the caller's transaction; the roles that they name must be
    // there
    public static async replaceRules(entityManager: EntityManager, rules: GrantRuleJsonType[]): Promise<void> {
        const roles: RoleRecord[] = await RoleRecord.listByNames(entityManager, rules.map((rule) => rule.role));
        const ids: Map<string, string> = new Map(roles.map((role) => [role.name, role.id]));
        const records: GrantRuleRecord[] = [];

        for (const rule of rules) {
            const roleId: string | undefined = ids.get(rule.role);

            if (roleId === undefined) {
                throw new Error(`A rule names the role "${rule.role}", which is not there.`);
            }

            records.push(...GrantRuleRecord.fromRule(rule, roleId, records.length));
        }

        entityManager.remove(await entityManager.find(GrantRuleRecord, {}));
        entityManager.persist(records);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the records of a rule for the role with the id, one for each thing that it gives, starting at the position
    private static fromRule(rule: GrantRuleJsonType, roleId: string, position: number): GrantRuleRecord[] {
        return rule.grants.map((grant, offset) => new GrantRuleRecord(
            crypto.randomUUID(),
            position + offset,
            roleId,
            grant.permission,
            grant.subject ?? null,
            grant.subjectKind ?? null,
        ));
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // identifier of the record
    public readonly id: string;
    // where it comes among the rules, which is the order that the page shows them in
    public readonly position: number;
    // the id of the role whose people are given it
    public readonly roleId: string;
    // what the people are allowed: view, deploy, deploy-to or admin
    public readonly permission: Permission;
    // the id of the only subject (a project or an environment, as the permission says) that it is limited to, null for
    // every subject
    public readonly subjectId: string | null;
    // what kind of thing the subject is: a project, an environment or a config repository; null with no subject
    public readonly subjectKind: SubjectKind | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        id: string,
        position: number,
        roleId: string,
        permission: Permission,
        subjectId: string | null,
        subjectKind: SubjectKind | null,
    ) {
        this.id = id;
        this.position = position;
        this.roleId = roleId;
        this.permission = permission;
        this.subjectId = subjectId;
        this.subjectKind = subjectKind;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the rule that the record stands for, as a rule is written, with the name of its role
    private toRule(roleName: string): GrantRuleJsonType {
        const grant: GrantRuleJsonType["grants"][number] = { permission: this.permission };

        if (this.subjectId !== null && this.subjectKind !== null) {
            grant.subject = this.subjectId;
            grant.subjectKind = this.subjectKind;
        }

        const result: GrantRuleJsonType = {
            role: roleName,
            grants: [grant],
        };

        return result;
    }
}

// =====================================================================================================================
// how the rules that give roles what they may do are stored: one row for each thing that a rule gives
export const GrantRuleRecordSchema: EntitySchema<GrantRuleRecord> =
    new EntitySchema<GrantRuleRecord>({
        class: GrantRuleRecord,
        tableName: "grant_rule",
        properties: {
            id: {
                type: "string",
                primary: true,
            },
            position: { type: "integer" },
            roleId: {
                type: "string",
                index: true,
            },
            permission: { type: "string" },
            subjectId: {
                type: "string",
                fieldName: "subject",
                nullable: true,
            },
            subjectKind: {
                type: "string",
                nullable: true,
            },
        },
    });
