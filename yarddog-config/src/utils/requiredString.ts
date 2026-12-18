import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";

// =====================================================================================================================
// returns the trimmed string, or throws when the value is missing or blank
export function requiredString(value: unknown, name?: string): string {
    const result: string = typeof value === "string" ? value.trim() : "";

    // empty string "" is falsy in JS
    if (!result) {
        throw new ConfigError("missing", `${name ?? "value"} is required.`);
    }

    return result;
}
