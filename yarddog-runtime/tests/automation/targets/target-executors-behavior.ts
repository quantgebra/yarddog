import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { LocalTarget } from "@quantgebra/yarddog-config/automation/config/LocalTarget.ts";
import { SshTarget } from "@quantgebra/yarddog-config/automation/config/SshTarget.ts";
import type { Target, TargetJsonType } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { TargetExecutor } from "@quantgebra/yarddog-runtime/automation/TargetExecutor.ts";
import { TargetExecutors } from "@quantgebra/yarddog-runtime/automation/TargetExecutors.ts";
import { LocalTargetExecutor } from "@quantgebra/yarddog-runtime/automation/targets/LocalTargetExecutor.ts";
import { SshTargetExecutor } from "@quantgebra/yarddog-runtime/automation/targets/SshTargetExecutor.ts";

// =====================================================================================================================
// what a target file says about a target of a type
function targetJson(type: string): TargetJsonType {
    return {
        id: crypto.randomUUID(),
        name: `${type}-1`,
        type,
        workDirectory: "work",
        tags: [],
    };
}

// =====================================================================================================================
function theProgramHasAnExecutorForEachOfItsTypes(): void {
    const executors: TargetExecutors = TargetExecutors.builtIn();
    const local: Target = new LocalTarget(targetJson("local"));
    const ssh: Target = new SshTarget(targetJson("ssh"), "deploy", "web.example", 22, null);

    assert.ok(executors.executorFor(local) instanceof LocalTargetExecutor);
    assert.ok(executors.executorFor(ssh) instanceof SshTargetExecutor);
}

// =====================================================================================================================
function aTypeWithNoExecutorIsRefusedNamingTheTarget(): void {
    class PigeonTarget extends LocalTarget { }

    const pigeon: Target = new PigeonTarget({
        ...targetJson("pigeon"),
        name: "carrier",
    });

    assert.throws(
        () => TargetExecutors.builtIn().executorFor(pigeon),
        /Nothing can run commands on the target "carrier", which is of type "pigeon"\./,
    );
}

// =====================================================================================================================
function anExecutorCanBeRegisteredForATypeInPlaceOfAnother(): void {
    const executors: TargetExecutors = TargetExecutors.builtIn();
    const replacement: TargetExecutor<LocalTarget> = { run: async () => { } };
    const local: Target = new LocalTarget(targetJson("local"));

    executors.register("local", replacement);
    assert.equal(executors.executorFor(local), replacement);

    executors.register("pigeon", replacement);
    assert.equal(executors.executorFor(new LocalTarget(targetJson("pigeon"))), replacement);
}

// =====================================================================================================================
test("the program has an executor for each of its types", () => {
    theProgramHasAnExecutorForEachOfItsTypes();
});

// =====================================================================================================================
test("a type with no executor is refused, naming the target and its type", () => {
    aTypeWithNoExecutorIsRefusedNamingTheTarget();
});

// =====================================================================================================================
test("an executor can be registered for a type in place of another", () => {
    anExecutorCanBeRegisteredForATypeInPlaceOfAnother();
});
