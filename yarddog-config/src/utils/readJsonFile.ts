import * as fs from "node:fs/promises";
import * as z from "zod";
import * as parseConfigModule from "@quantgebra/yarddog-config/utils/parseConfig.ts";

// =====================================================================================================================
// reads a json file and validates it against a zod schema, so callers get a typed value or a readable error
export async function readJsonFile<T>(filePath: string, schema: z.ZodType<T>): Promise<T> {
    const text: string = await fs.readFile(filePath, "utf8");
    const rawJson: unknown = JSON.parse(text);

    return parseConfigModule.parseConfig(schema, rawJson, `Invalid ${filePath}`);
}
