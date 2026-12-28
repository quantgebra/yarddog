import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as z from "zod";
import * as parseConfigModule from "@quantgebra/workdog-config/utils/parse-config.js";

test("parseConfig names the failing fields", parseConfigNamesTheFailingFields);
test("parseConfig returns the parsed value", parseConfigReturnsTypedValue);

// =====================================================================================================================
function parseConfigNamesTheFailingFields(): void {
    const schema: z.ZodType<{ url: string; retries: number }> = z.strictObject({
        url: z.string(),
        retries: z.number(),
    });

    assert.throws(
        () => parseConfigModule.parseConfig(schema, { url: 5, retries: 1, extra: true }, "Package repository \"r\""),
        (error: Error) => {
            assert.match(error.message, /^Package repository "r": /);
            assert.match(error.message, /url: /);
            assert.match(error.message, /Unrecognized key/);
            return true;
        },
    );
}

// =====================================================================================================================
function parseConfigReturnsTypedValue(): void {
    const schema: z.ZodType<{ name: string }> = z.strictObject({ name: z.string().trim() });
    const parsedThing: { name: string } = parseConfigModule.parseConfig(schema, { name: "  padded  " }, "Thing");

    assert.equal(parsedThing.name, "padded");
}
