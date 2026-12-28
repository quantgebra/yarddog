import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { CredentialStore } from "@quantgebra/workdog-runtime/credentials/credential-store.js";
import type { StoredCredential } from "@quantgebra/workdog-runtime/credentials/credential-store.js";

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const folder: string = await fs.mkdtemp(path.join(os.tmpdir(), "credential-store-test-"));

    try {
        await loginsAndValuesAreKeptAndReadBackWhenAsked(folder);
        await filesCanOnlyBeReadByTheServer(folder);
        await namesAndFilesThatAreNotCredentialsAreNeverRead(folder);
        await credentialsAreListedWithoutTheirSecretsAndDeleted(folder);
    }
    finally {
        await fs.rm(folder, {
            recursive: true,
            force: true,
        });
    }

    console.log("All credential store scenarios passed.");
}

// =====================================================================================================================
async function loginsAndValuesAreKeptAndReadBackWhenAsked(folder: string): Promise<void> {
    console.log("1. a login and a value are kept by name, read back as what they are, and replaced by saving again");

    const credentialStore: CredentialStore = new CredentialStore(path.join(folder, "one"));

    await credentialStore.save("artifacts", {
        userName: "builder",
        password: "pw-1",
    });
    await credentialStore.saveValue("prod-token", "t-1");

    assert.deepEqual(credentialStore.basic("artifacts"), { userName: "builder", password: "pw-1" });
    assert.equal(credentialStore.value("prod-token"), "t-1");
    assert.equal(credentialStore.kindOf("artifacts"), "login");
    assert.equal(credentialStore.kindOf("prod-token"), "value");

    // a login is not a value and a value is not a login, and a name that is not there is neither
    assert.equal(credentialStore.value("artifacts"), null);
    assert.equal(credentialStore.basic("prod-token"), null);
    assert.equal(credentialStore.kindOf("nothing"), null);

    // saving a name again replaces it, with the other kind too
    await credentialStore.saveValue("artifacts", "now-a-value");
    assert.equal(credentialStore.kindOf("artifacts"), "value");
    assert.equal(credentialStore.basic("artifacts"), null);
    console.log("PASS\n");
}

// =====================================================================================================================
async function filesCanOnlyBeReadByTheServer(folder: string): Promise<void> {
    console.log("2. the folder and each file can only be read by the server, and no half-written file is left");

    const directory: string = path.join(folder, "two");
    const credentialStore: CredentialStore = new CredentialStore(directory);

    await credentialStore.saveValue("secret", "s");

    assert.equal((await fs.stat(directory)).mode & 0o077, 0);
    assert.equal((await fs.stat(path.join(directory, "secret.json"))).mode & 0o077, 0);
    assert.deepEqual(await fs.readdir(directory), ["secret.json"]);
    console.log("PASS\n");
}

// =====================================================================================================================
async function namesAndFilesThatAreNotCredentialsAreNeverRead(folder: string): Promise<void> {
    console.log("3. a name that cannot be a file name, and a file that is not a credential, are never read");

    const directory: string = path.join(folder, "three");
    const credentialStore: CredentialStore = new CredentialStore(directory);

    await credentialStore.saveValue("fine", "v");
    await fs.writeFile(path.join(directory, "broken.json"), "{ not json");
    await fs.writeFile(path.join(directory, "odd.json"), JSON.stringify({ something: "else" }));
    await fs.writeFile(path.join(directory, "notes.txt"), "not a credential");

    assert.equal(credentialStore.kindOf("../fine"), null);
    assert.equal(credentialStore.value("../three/fine"), null);
    assert.equal(credentialStore.kindOf("Fine"), null);
    assert.equal(credentialStore.kindOf("broken"), null);
    assert.equal(credentialStore.kindOf("odd"), null);
    assert.deepEqual((await credentialStore.list()).map((item) => item.name), ["fine"]);
    console.log("PASS\n");
}

// =====================================================================================================================
async function credentialsAreListedWithoutTheirSecretsAndDeleted(folder: string): Promise<void> {
    console.log("4. credentials are listed by name with their kind, never with a password, and deleted by name");

    const credentialStore: CredentialStore = new CredentialStore(path.join(folder, "four"));

    // a folder that is not there yet has no credentials, and is no error
    assert.deepEqual(await credentialStore.list(), []);

    await credentialStore.save("b-login", {
        userName: "u",
        password: "do-not-list-me",
    });
    await credentialStore.saveValue("a-value", "do-not-list-me-either");

    const listedStoredCredentials: StoredCredential[] = await credentialStore.list();

    assert.deepEqual(listedStoredCredentials.map((item) => [item.name, item.kind, item.userName]), [
        ["a-value", "value", null],
        ["b-login", "login", "u"],
    ]);
    assert.equal(JSON.stringify(listedStoredCredentials).includes("do-not-list-me"), false);
    assert.ok(listedStoredCredentials.every((item) => item.updatedAt instanceof Date));

    await credentialStore.delete("a-value");
    await credentialStore.delete("a-value");
    await credentialStore.delete("../escape");
    assert.deepEqual((await credentialStore.list()).map((item) => item.name), ["b-login"]);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
