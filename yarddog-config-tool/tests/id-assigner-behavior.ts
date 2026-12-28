import { test } from "vitest";
import * as assert from "node:assert/strict";
import { IdAssigner } from "@quantgebra/yarddog-config-tool/commands/IdAssigner.ts";

const ID: string = "a0000000-0000-4000-8000-000000000001";

test("id state distinguishes missing, empty and present", stateTellsMissingEmptyAndPresent);
test("a missing id is added first with matching indentation", missingIdIsAddedFirstAndIndentedLikeTheOthers);
test("an empty or existing id is replaced in place", emptyOrExistingIdIsReplacedWhereItStands);
test("only the top-level id counts", onlyTheTopLevelIdCounts);
test("unusual JSON layouts are handled", unusualLayoutsAreHandled);

// =====================================================================================================================
function stateTellsMissingEmptyAndPresent(): void {
    assert.equal(IdAssigner.stateOf('{ "name": "a" }'), "missing");
    assert.equal(IdAssigner.stateOf('{ "id": "", "name": "a" }'), "empty");
    assert.equal(IdAssigner.stateOf('{ "id": "  " }'), "empty");
    assert.equal(IdAssigner.stateOf(`{ "id": "${ID}" }`), "present");
    assert.equal(IdAssigner.stateOf('{ "id": "dev" }'), "present");
    assert.equal(IdAssigner.stateOf('{ "id": 7 }'), "present");
    assert.throws(() => IdAssigner.stateOf("[1, 2]"), /not a json object/);
    assert.throws(() => IdAssigner.stateOf("{ nope"));
}

// =====================================================================================================================
function missingIdIsAddedFirstAndIndentedLikeTheOthers(): void {
    const twoSpaces: string = '{\n  "name": "web",\n  "tags": ["a", "b"]\n}\n';
    const fourSpaces: string = '{\n    "name": "web"\n}\n';
    const tabs: string = '{\n\t"name": "web"\n}\n';
    const windows: string = '{\r\n  "name": "web"\r\n}\r\n';

    assert.equal(
        IdAssigner.withId(twoSpaces, ID),
        `{\n  "id": "${ID}",\n  "name": "web",\n  "tags": ["a", "b"]\n}\n`,
    );
    assert.equal(IdAssigner.withId(fourSpaces, ID), `{\n    "id": "${ID}",\n    "name": "web"\n}\n`);
    assert.equal(IdAssigner.withId(tabs, ID), `{\n\t"id": "${ID}",\n\t"name": "web"\n}\n`);
    assert.equal(
        IdAssigner.withId(windows, ID),
        `{\r\n  "id": "${ID}",\r\n  "name": "web"\r\n}\r\n`,
    );
}

// =====================================================================================================================
function emptyOrExistingIdIsReplacedWhereItStands(): void {
    const emptyIdText: string = '{\n  "name": "web",\n  "id": "",\n  "tags": []\n}\n';
    const existingIdText: string = `{\n  "id": "old-slug",\n  "name": "web"\n}\n`;

    assert.equal(
        IdAssigner.withId(emptyIdText, ID),
        `{\n  "name": "web",\n  "id": "${ID}",\n  "tags": []\n}\n`,
    );
    assert.equal(IdAssigner.withId(existingIdText, ID), `{\n  "id": "${ID}",\n  "name": "web"\n}\n`);
}

// =====================================================================================================================
function onlyTheTopLevelIdCounts(): void {
    const nestedText: string =
        '{\n  "instance": { "id": "keep-me" },\n  "note": "\\"id\\": \\"x\\"",\n  "name": "web"\n}\n';
    const result: string = IdAssigner.withId(nestedText, ID);

    assert.equal(IdAssigner.stateOf(nestedText), "missing");
    assert.equal(result.startsWith(`{\n  "id": "${ID}",\n  "instance": { "id": "keep-me" },`), true);
    assert.equal(JSON.parse(result).instance.id, "keep-me");
    assert.equal(JSON.parse(result).id, ID);
}

// =====================================================================================================================
function unusualLayoutsAreHandled(): void {
    assert.equal(
        IdAssigner.withId('{ "name": "web" }', ID),
        `{ "id": "${ID}", "name": "web" }`,
    );
    assert.equal(IdAssigner.withId("{}", ID), `{\n  "id": "${ID}"\n}`);
    assert.equal(JSON.parse(IdAssigner.withId("  \n{\n  \"a\": 1\n}\n", ID)).id, ID);
}
