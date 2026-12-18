import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import { StepJsonSchema } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import {
    NugetPackageRepositoryPlugin,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/nuget/NugetPackageRepositoryPlugin.ts";
import type { SshTarget } from "@quantgebra/yarddog-config/automation/config/SshTarget.ts";
import { SshTargetType } from "@quantgebra/yarddog-config/automation/config/SshTargetType.ts";
import { Target, TargetJsonSchema } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { TargetJsonType } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import { ProjectJsonSchema } from "@quantgebra/yarddog-config/deploy/config/Project.ts";

test("the config envelope rejects the old layout", envelopeRejectsTheOldLayout);
test("a package repository plugin validates its instance config", packageRepositoryPluginValidatesItsInstanceConfig);
test("an SSH target validates its instance config", sshTargetValidatesItsInstanceConfig);
test("an SSH target builds its destination, port and credential", sshTargetBuildsItsDestinationPortAndCredential);
test("an SSH target rejects the old ssh field", sshTargetRejectsTheOldSshField);
test("a target knows its tags but not environments", targetKnowsItsTagsButNotItsEnvironments);
test("the work directory is required and belongs to the target", workDirectoryIsRequiredAndBelongsToTheTarget);
test("a target needs a UUID id", targetNeedsAUuidId);
test("a project rejects unsafe package aliases", projectRejectsUnsafePackageAliases);

// =====================================================================================================================
function envelopeRejectsTheOldLayout(): void {
    const oldStep: unknown = { name: "Say hello", type: "script", script: "hello" };
    const result: ReturnType<typeof StepJsonSchema.safeParse> =
        StepJsonSchema.safeParse(oldStep);

    assert.equal(result.success, false);
    assert.match(String(result.error?.message), /Unrecognized key/);
}

// =====================================================================================================================
function packageRepositoryPluginValidatesItsInstanceConfig(): void {
    const plugin: NugetPackageRepositoryPlugin = new NugetPackageRepositoryPlugin();

    assert.throws(
        () => plugin.createFromJson({
            id: fixtureIdsModule.PACKAGE_REPOSITORY_ID,
            name: "artifacts",
            plugin: "nuget",
            instance: { credential: "packrat" },
        }),
        /^Error: Package repository "artifacts" \(plugin nuget\): url: /,
    );
    assert.throws(
        () => plugin.createFromJson({
            id: fixtureIdsModule.PACKAGE_REPOSITORY_ID,
            name: "artifacts",
            plugin: "nuget",
            instance: { url: "u", credential: "a", typo: 1 },
        }),
        /Unrecognized key/,
    );
}

// =====================================================================================================================
function sshTargetValidatesItsInstanceConfig(): void {
    const type: SshTargetType = new SshTargetType();

    // the user and the host are both needed, since nothing of the ssh settings of the machine is used
    assert.throws(
        () => type.createFromJson(sshTargetJson("web-1", {})),
        /^Error: Target "web-1" \(type ssh\): user: .*; host: /,
    );
    assert.throws(
        () => type.createFromJson(sshTargetJson("web-1", { host: "web-1.example" })),
        /^Error: Target "web-1" \(type ssh\): user: /,
    );
}

// =====================================================================================================================
function sshTargetBuildsItsDestinationPortAndCredential(): void {
    const type: SshTargetType = new SshTargetType();
    const plainSshTarget: SshTarget = type.createFromJson(
        sshTargetJson("web-1", { user: "deploy", host: "web-1.example" }),
    ) as SshTarget;
    const fullSshTarget: SshTarget = type.createFromJson(
        sshTargetJson("web-2", { user: "app", host: "web-2.example", port: 2222, credential: "payroll" }),
    ) as SshTarget;

    assert.equal(plainSshTarget.name, "web-1");
    assert.equal(plainSshTarget.resourceId(), "deploy@web-1.example");
    assert.deepEqual(
        [plainSshTarget.port, plainSshTarget.hostSpec(), plainSshTarget.credentialName()],
        [22, "web-1.example", "default"],
    );
    assert.deepEqual(
        [fullSshTarget.port, fullSshTarget.hostSpec(), fullSshTarget.credentialName()],
        [2222, "[web-2.example]:2222", "payroll"],
    );

    // the user, host, port, and credential are all constrained against option injection and path traversal
    const badSettings: object[] = [
        { user: "-oProxyCommand=evil" },
        { user: "bad user" },
        { user: "user@host" },
        { host: "-oProxyCommand=evil" },
        { host: "bad host.example" },
        { host: "web..example" },
        { port: 0 },
        { port: 70000 },
        { port: "22" },
        { credential: "Has Space" },
        { credential: "../x" },
    ];

    for (const bad of badSettings) {
        assert.throws(
            () => type.createFromJson(sshTargetJson("web-3", { user: "u", host: "h", ...bad })),
            /^Error: Target "web-3" \(type ssh\): (user|host|port|credential): /,
        );
    }
}

// =====================================================================================================================
function sshTargetRejectsTheOldSshField(): void {
    const type: SshTargetType = new SshTargetType();

    assert.throws(
        () => type.createFromJson(sshTargetJson("web-1", { ssh: "deploy@web-1" })),
        /Unrecognized key/,
    );
}

// =====================================================================================================================
function targetKnowsItsTagsButNotItsEnvironments(): void {
    const type: SshTargetType = new SshTargetType();
    const target: Target = type.createFromJson({
        id: crypto.randomUUID(),
        name: "web-1",
        type: "ssh",
        instance: { user: "deploy", host: "web-1.example" },
        workDirectory: "/srv/app",
        tags: ["UNIX", "Web", "unix"],
    });
    const noTags: unknown = { id: crypto.randomUUID(), name: "web-1", type: "ssh", workDirectory: "/srv/app" };
    const withEnvironments: unknown = {
        name: "web-1",
        type: "ssh",
        workDirectory: "/srv/app",
        environments: ["dev"],
    };

    assert.deepEqual(target.tags, ["unix", "web"]);
    assert.deepEqual(TargetJsonSchema.parse(noTags).tags, []);
    assert.equal(TargetJsonSchema.safeParse(withEnvironments).success, false);
}

// =====================================================================================================================
function workDirectoryIsRequiredAndBelongsToTheTarget(): void {
    const type: SshTargetType = new SshTargetType();
    const configuredTarget: Target = type.createFromJson({
        id: crypto.randomUUID(),
        name: "web-1",
        type: "ssh",
        instance: { user: "deploy", host: "web-1.example" },
        workDirectory: "/srv/app",
        tags: [],
    });
    const missingTypeJson: unknown = { name: "web-2", type: "ssh", instance: { host: "h" } };
    const oldPlace: unknown = {
        id: crypto.randomUUID(),
        name: "web-3",
        type: "ssh",
        instance: { user: "u", host: "h", workDirectory: "/srv/app" },
        workDirectory: "/srv/app",
    };
    const emptyPath: unknown = { name: "web-4", type: "ssh", workDirectory: "  " };

    assert.equal(configuredTarget.workDirectory, "/srv/app");
    assert.equal(TargetJsonSchema.safeParse(missingTypeJson).success, false);
    assert.equal(TargetJsonSchema.safeParse(emptyPath).success, false);
    assert.throws(
        () => type.createFromJson(TargetJsonSchema.parse(oldPlace)),
        /Unrecognized key/,
    );
}

// =====================================================================================================================
function targetNeedsAUuidId(): void {
    const withId: unknown = {
        id: "a0000000-0000-4000-8000-000000000001",
        name: "web-1",
        type: "ssh",
        workDirectory: "/srv/app",
    };
    const noId: unknown = { name: "web-1", type: "ssh", workDirectory: "/srv/app" };
    const slugId: unknown = { id: "web-1", name: "web-1", type: "ssh", workDirectory: "/srv/app" };

    assert.equal(TargetJsonSchema.safeParse(withId).success, true);
    assert.equal(TargetJsonSchema.safeParse(noId).success, false);
    assert.equal(TargetJsonSchema.safeParse(slugId).success, false);
}

// =====================================================================================================================
function projectRejectsUnsafePackageAliases(): void {
    const validProject: unknown = {
        id: crypto.randomUUID(),
        name: "Demo",
        packages: {
            "app_v1.2-main": {
                name: "demo-app",
                packageRepository: "artifacts",
            },
        },
        processes: { deploy: "Deploy demo" },
        pipeline: "standard",
        stages: { dev: "Dev" },
    };

    assert.equal(ProjectJsonSchema.safeParse(validProject).success, true);

    for (const badAlias of ["../escape", "sub/dir", "-flag", ".hidden", "has space", "bad;alias"]) {
        const badProject: unknown = {
            id: crypto.randomUUID(),
            name: "Demo",
            packages: {
                [badAlias]: {
                    name: "demo-app",
                    packageRepository: "artifacts",
                },
            },
            processes: { deploy: "Deploy demo" },
            pipeline: "standard",
            stages: { dev: "Dev" },
        };

        assert.equal(ProjectJsonSchema.safeParse(badProject).success, false);
    }
}

// =====================================================================================================================
function sshTargetJson(
    name: string,
    instance: Record<string, unknown>,
): TargetJsonType {
    return {
        id: crypto.randomUUID(),
        name,
        type: "ssh",
        instance,
        workDirectory: "/srv/app",
        tags: [],
    };
}
