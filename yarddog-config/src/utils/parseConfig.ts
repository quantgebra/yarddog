import * as z from "zod";
import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";

// =====================================================================================================================
// validates a value against a zod schema; a failure names what was being read and every field that is wrong
export function parseConfig<T>(schema: z.ZodType<T>, json_object: unknown, description: string): T {
    const result: z.ZodSafeParseResult<T> = schema.safeParse(json_object);

    if (!result.success) {
        const problems: string = result.error.issues.map(describeIssue).join("; ");

        throw new ConfigError("invalid", `${description}: ${problems}`);
    }

    return result.data;
}

// =====================================================================================================================
function describeIssue(issue: z.core.$ZodIssue): string {
    let where: string = "(root)";

    if (issue.path.length > 0) {
        where = issue.path.join(".");
    }

    return `${where}: ${issue.message}`;
}
