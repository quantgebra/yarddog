import type { EntityManager } from "@mikro-orm/core";

// =====================================================================================================================
// a case-insensitive substring condition in the dialect of the current database
export type TextContainsCondition = { $like: string } | { $ilike: string };

// =====================================================================================================================
// sqlite's LIKE is case-insensitive for the text these records carry, while PostgreSQL needs its explicit ILIKE
export function textContains(entityManager: EntityManager, search: string): TextContainsCondition {
    const isPostgreSql: boolean = entityManager.getDriver().getPlatform().constructor.name === "PostgreSqlPlatform";
    const pattern: string = `%${search}%`;
    const result: TextContainsCondition = isPostgreSql ? { $ilike: pattern } : { $like: pattern };

    return result;
}
