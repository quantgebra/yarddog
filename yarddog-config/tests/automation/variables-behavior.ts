import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import type { CredentialSource } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import { Environment, EnvironmentJsonSchema } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import type { EnvironmentJsonType } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import { Target, TargetJsonSchema } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { TargetJsonType } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import * as variablesModule from "@quantgebra/yarddog-config/automation/config/Variables.ts";
import type { ResolvedVariables } from "@quantgebra/yarddog-config/automation/config/Variables.ts";

// =====================================================================================================================
// the secrets that the server keeps, which a scenario changes
function secretsOf(keptValues: Record<string, string>): CredentialSource {
    return {
        basic: () => null,
        value: (name: string) => keptValues[name] ?? null,
    };
}

// =====================================================================================================================
// a target that is only configuration
class PlainTarget extends Target {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    public resourceId(): string {
        return this.name;
    }
}

test("variables are literals or names of secrets and nothing else", variablesAreLiteralsOrNamesOfSecretsAndNothingElse);
test(
    "secrets are resolved when variables are resolved and a missing one says what to do",
    secretsAreLookedUpWhenTheVariablesAreResolvedAndAMissingOneSaysWhatToDo,
);
test("a target's variables are laid over its environment's", aTargetsVariablesAreLaidOverItsEnvironments);
test("a command says which of its variables are secrets", aCommandSaysWhichOfItsVariablesAreSecrets);

// =====================================================================================================================
function variablesAreLiteralsOrNamesOfSecretsAndNothingElse(): void {
    const environment: EnvironmentJsonType = EnvironmentJsonSchema.parse({
        id: crypto.randomUUID(),
        name: "Prod",
        variables: {
            LEVEL: "warn",
            TOKEN: { secret: "prod-token" },
        },
    });

    assert.deepEqual(environment.variables, {
        LEVEL: "warn",
        TOKEN: { secret: "prod-token" },
    });

    const target: TargetJsonType = TargetJsonSchema.parse({
        id: crypto.randomUUID(),
        name: "web-1",
        type: "demo",
        workDirectory: "work",
        variables: { DATABASE_PASSWORD: { secret: "web-db-password" } },
    });

    assert.deepEqual(target.variables, { DATABASE_PASSWORD: { secret: "web-db-password" } });
    assert.equal(TargetJsonSchema.parse({ ...target, variables: undefined }).variables, undefined);

    // the process environment can no longer be named, a secret is named like a credential, and variable keys must be
    // safe non-reserved shell identifiers
    for (const variables of [
        { TOKEN: { env: "PROD_TOKEN" } },
        { TOKEN: { secret: "Not Valid" } },
        { TOKEN: { secret: "" } },
        { TOKEN: 5 },
        { TOKEN: { secret: "a-b", extra: 1 } },
        { "FOO=1; id #": "bad" },
        { "123_BAD": "bad" },
        { "BAD-NAME": "bad" },
        { LD_PRELOAD: "/tmp/evil.so" },
        { BASH_ENV: "/tmp/evil.sh" },
        { PATH: "/tmp" },
        { YARDDOG_WORK_DIR: "/tmp" },
    ]) {
        assert.equal(EnvironmentJsonSchema.safeParse({ id: crypto.randomUUID(), name: "x", variables }).success, false);
        assert.equal(
            TargetJsonSchema.safeParse({ ...target, variables }).success,
            false,
        );
    }

    // unsafe target workDirectory values are also rejected at schema validation time
    for (const badWorkDirectory of [
        "/",
        "///",
        "../escape",
        "work/../escape",
        "work\\win",
        "work\nbad",
        "work;id",
        "work dir",
        "-flag",
    ]) {
        assert.equal(
            TargetJsonSchema.safeParse({ ...target, workDirectory: badWorkDirectory }).success,
            false,
        );
    }
}

// =====================================================================================================================
function secretsAreLookedUpWhenTheVariablesAreResolvedAndAMissingOneSaysWhatToDo(): void {
    const keptValues: Record<string, string> = { "prod-token": "first-token" };
    const environment: Environment = new Environment(
        crypto.randomUUID(),
        "Prod",
        {
            LEVEL: "warn",
            TOKEN: { secret: "prod-token" },
            SAME: { secret: "prod-token" },
        },
        [],
    );

    assert.deepEqual(environment.secretNames(), ["prod-token"]);
    assert.deepEqual(environment.deploymentVariables(secretsOf(keptValues)), {
        values: {
            LEVEL: "warn",
            TOKEN: "first-token",
            SAME: "first-token",
        },
        secrets: ["first-token", "first-token"],
        secretNames: ["TOKEN", "SAME"],
    });

    // a changed secret is used at once
    keptValues["prod-token"] = "rotated";
    assert.equal(environment.deploymentVariables(secretsOf(keptValues)).values.TOKEN, "rotated");

    // one that is not there, and a server that has nowhere to keep any
    delete keptValues["prod-token"];
    assert.throws(
        () => environment.deploymentVariables(secretsOf(keptValues)),
        new RegExp(
            "Environment Prod variable TOKEN needs the secret \"prod-token\", which has not been added\\. "
            + "An administrator adds it on the Credentials page\\.",
        ),
    );
    assert.throws(() => environment.deploymentVariables(null), /needs the secret "prod-token"/);

    // an environment with literals only needs no source
    assert.deepEqual(
        new Environment(crypto.randomUUID(), "Dev", { LEVEL: "debug" }, []).deploymentVariables(null),
        {
            values: { LEVEL: "debug" },
            secrets: [],
            secretNames: [],
        },
    );
}

// =====================================================================================================================
function aTargetsVariablesAreLaidOverItsEnvironments(): void {
    const target: PlainTarget = new PlainTarget({
        id: crypto.randomUUID(),
        name: "web-1",
        type: "demo",
        workDirectory: "work",
        tags: [],
        variables: {
            LEVEL: "trace",
            DATABASE_PASSWORD: { secret: "web-db-password" },
        },
    });
    const environment: Environment = new Environment(
        crypto.randomUUID(),
        "Prod",
        {
            LEVEL: "warn",
            REGION: "eu",
            TOKEN: { secret: "prod-token" },
        },
        [target],
    );
    const source: CredentialSource = secretsOf({
        "prod-token": "token-value",
        "web-db-password": "db-value",
    });

    assert.deepEqual(target.secretNames(), ["web-db-password"]);

    const mergedResolvedVariables: ResolvedVariables = variablesModule.mergeVariables(
        environment.deploymentVariables(source),
        target.resolveVariables(source),
    );

    assert.deepEqual(mergedResolvedVariables, {
        values: {
            LEVEL: "trace",
            REGION: "eu",
            TOKEN: "token-value",
            DATABASE_PASSWORD: "db-value",
        },
        secrets: ["token-value", "db-value"],
        secretNames: ["TOKEN", "DATABASE_PASSWORD"],
    });
    assert.throws(
        () => target.resolveVariables(secretsOf({})),
        /Target web-1 variable DATABASE_PASSWORD needs the secret "web-db-password", which has not been added/,
    );

    // a target without variables adds nothing
    const plainTarget: PlainTarget = new PlainTarget({
        id: crypto.randomUUID(),
        name: "plain",
        type: "demo",
        workDirectory: "work",
        tags: [],
    });

    assert.deepEqual(plainTarget.resolveVariables(null), {
        values: {},
        secrets: [],
        secretNames: [],
    });
    assert.deepEqual(plainTarget.secretNames(), []);
}

// =====================================================================================================================
function aCommandSaysWhichOfItsVariablesAreSecrets(): void {
    assert.deepEqual(new Command("bash", ["x.sh"], { A: "1" }).secrets, []);
    assert.deepEqual(new Command("bash", ["x.sh"], { PASSWORD: "p" }, ["PASSWORD"]).secrets, ["PASSWORD"]);
}
