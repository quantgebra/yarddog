import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { SshTarget } from "@quantgebra/workdog-config/targets/ssh-target.js";
import { Target } from "@quantgebra/workdog-config/targets/target.js";
import type { TargetJsonType } from "@quantgebra/workdog-config/targets/target.js";
import type { TargetExecutor } from "@quantgebra/workdog-runtime/workers/target-executor.js";
import { SshTargetExecutor } from "@quantgebra/workdog-runtime/workers/ssh-target-executor.js";
import { TargetExecutors } from "@quantgebra/workdog-runtime/workers/target-executors.js";

// =====================================================================================================================
// a custom target subclass for exercising unknown and newly-registered target types
class CustomTarget extends Target {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    public resourceId(): string {
        return `${this.type}:${this.name}`;
    }
}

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
    const ssh: Target = new SshTarget(targetJson("ssh"), "deploy", "web.example", 22, null);

    assert.ok(executors.executorFor(ssh) instanceof SshTargetExecutor);
}

// =====================================================================================================================
function aTypeWithNoExecutorIsRefusedNamingTheTarget(): void {
    const pigeon: Target = new CustomTarget({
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
    const replacement: TargetExecutor<Target> = { run: async () => { } };
    const ssh: Target = new SshTarget(targetJson("ssh"), "deploy", "web.example", 22, null);
    const pigeon: Target = new CustomTarget(targetJson("pigeon"));

    executors.register("ssh", replacement);
    assert.equal(executors.executorFor(ssh), replacement);

    executors.register("pigeon", replacement);
    assert.equal(executors.executorFor(pigeon), replacement);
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
