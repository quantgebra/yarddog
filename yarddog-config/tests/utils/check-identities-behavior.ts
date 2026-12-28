import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as checkIdentitiesModule from "@quantgebra/workdog-config/utils/check-identities.js";
import type { IdentifiedEntry } from "@quantgebra/workdog-config/utils/check-identities.js";

const ONE: string = "a0000000-0000-4000-8000-000000000001";
const TWO: string = "a0000000-0000-4000-8000-000000000002";

test("entries with their own ids and names pass", distinctEntriesPass);
test("shared ids and names are refused naming both files", sharedIdsAndNamesAreRefusedNamingBothFiles);

// =====================================================================================================================
function entry(id: string, name: string, source: string): IdentifiedEntry {
    return {
        id,
        name,
        source,
    };
}

// =====================================================================================================================
function distinctEntriesPass(): void {
    checkIdentitiesModule.checkIdentities("Target", []);
    checkIdentitiesModule.checkIdentities(
        "Target",
        [
            entry(ONE, "web", "a.json"),
            entry(TWO, "db", "b.json"),
        ],
    );
}

// =====================================================================================================================
function sharedIdsAndNamesAreRefusedNamingBothFiles(): void {
    const sameId: IdentifiedEntry[] = [
        entry(ONE, "web", "a.json"),
        entry(ONE, "db", "b.json"),
    ];
    const sameName: IdentifiedEntry[] = [
        entry(ONE, "web", "a.json"),
        entry(TWO, "web", "b.json"),
    ];

    assert.throws(
        () => checkIdentitiesModule.checkIdentities("Target", sameId),
        new RegExp(`Target id ${ONE} is used by both a\\.json and b\\.json\\.`),
    );
    assert.throws(
        () => checkIdentitiesModule.checkIdentities("Project", sameName),
        /Project name "web" is used by both a\.json and b\.json\./,
    );
}
