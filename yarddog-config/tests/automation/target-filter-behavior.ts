import { test } from "vitest";
import * as assert from "node:assert/strict";
import { ProcessJsonSchema } from "@quantgebra/yarddog-config/automation/config/Process.ts";
import type { ProcessJsonType } from "@quantgebra/yarddog-config/automation/config/Process.ts";
import { TargetFilter, TargetFilterJsonSchema } from "@quantgebra/yarddog-config/automation/config/TargetFilter.ts";
import type { TargetFilterJsonType } from "@quantgebra/yarddog-config/automation/config/TargetFilter.ts";

test("an empty filter selects everything", emptyFilterSelectsEverything);
test("each filter part restricts in its own way", eachPartRestrictsInItsOwnWay);
test("all filter parts combine", partsCombine);
test("tags are compared without case or surrounding spaces", tagsAreComparedWithoutCase);
test("the schema fills missing parts and rejects unknown ones", schemaFillsInMissingPartsAndRejectsUnknownOnes);
test("a step filter is optional and a process has none", stepFilterIsOptional);

// =====================================================================================================================
function filter(allOf: string[], anyOf: string[], noneOf: string[]): TargetFilter {
    return new TargetFilter({ allOf, anyOf, noneOf });
}

// =====================================================================================================================
function emptyFilterSelectsEverything(): void {
    const open: TargetFilter = filter([], [], []);

    assert.equal(open.doesMatch([]), true);
    assert.equal(open.doesMatch(["unix", "db"]), true);
}

// =====================================================================================================================
function eachPartRestrictsInItsOwnWay(): void {
    const allOf: TargetFilter = filter(["unix", "db"], [], []);
    const anyOf: TargetFilter = filter([], ["unix", "db"], []);
    const noneOf: TargetFilter = filter([], [], ["windows"]);

    assert.equal(allOf.doesMatch(["unix", "db", "x"]), true);
    assert.equal(allOf.doesMatch(["unix"]), false);
    assert.equal(anyOf.doesMatch(["db"]), true);
    assert.equal(anyOf.doesMatch(["web"]), false);
    assert.equal(anyOf.doesMatch([]), false);
    assert.equal(noneOf.doesMatch(["unix"]), true);
    assert.equal(noneOf.doesMatch(["unix", "windows"]), false);
}

// =====================================================================================================================
function partsCombine(): void {
    const combinedTargetFilter: TargetFilter = filter([], ["db", "unix"], ["windows"]);

    assert.equal(combinedTargetFilter.doesMatch(["unix"]), true);
    assert.equal(combinedTargetFilter.doesMatch(["db", "windows"]), false);
    assert.equal(combinedTargetFilter.doesMatch(["web"]), false);
    assert.equal(filter(["web"], ["unix"], ["windows"]).doesMatch(["web", "unix"]), true);
    assert.equal(filter(["web"], ["unix"], ["windows"]).doesMatch(["unix"]), false);
}

// =====================================================================================================================
function tagsAreComparedWithoutCase(): void {
    const mixedTargetFilter: TargetFilter = filter([], [" DB ", "Unix"], ["WINDOWS"]);

    assert.deepEqual(mixedTargetFilter.anyOf, ["db", "unix"]);
    assert.equal(mixedTargetFilter.doesMatch(["uNiX"]), true);
    assert.equal(mixedTargetFilter.doesMatch(["unix", "Windows"]), false);
}

// =====================================================================================================================
function schemaFillsInMissingPartsAndRejectsUnknownOnes(): void {
    const parsedTargetFilterJsonType: TargetFilterJsonType = TargetFilterJsonSchema.parse({ anyOf: ["db"] });
    const unknownKey: unknown = { anyOf: ["db"], anyof: ["typo"] };
    const blankTag: unknown = { noneOf: [" "] };

    assert.deepEqual(parsedTargetFilterJsonType, { allOf: [], anyOf: ["db"], noneOf: [] });
    assert.equal(TargetFilterJsonSchema.safeParse(unknownKey).success, false);
    assert.equal(TargetFilterJsonSchema.safeParse(blankTag).success, false);
}

// =====================================================================================================================
function stepFilterIsOptional(): void {
    const process: ProcessJsonType = ProcessJsonSchema.parse({
        id: "c0000000-0000-4000-8000-0000000000b1",
        name: "p",
        steps: [
            {
                name: "without",
                plugin: "script",
            },
            {
                name: "with",
                targets: { noneOf: ["windows"] },
                plugin: "script",
            },
        ],
    });

    assert.deepEqual(process.steps[0]?.targets, { allOf: [], anyOf: [], noneOf: [] });
    assert.deepEqual(process.steps[1]?.targets, { allOf: [], anyOf: [], noneOf: ["windows"] });
    assert.equal(
        ProcessJsonSchema.safeParse({
            id: "c0000000-0000-4000-8000-0000000000b1",
            name: "p",
            targets: { noneOf: ["windows"] },
            steps: [],
        }).success,
        false,
    );
}
