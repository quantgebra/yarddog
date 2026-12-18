import * as fs from "node:fs";
import * as fsPromises from "node:fs/promises";
import * as path from "node:path";
import * as z from "zod";
import type { BasicCredentials, CredentialSource } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";

// =====================================================================================================================
// how a login is written in its file: a user name and a password, which something logs in with
const StoredLoginJsonSchema = z.strictObject({
    userName: z.string().min(1),
    password: z.string().min(1),
});

// =====================================================================================================================
// how a value is written in its file: one secret, such as a token, that steps are given as a variable
const StoredValueJsonSchema = z.strictObject({
    value: z.string().min(1),
});

// =====================================================================================================================
// what a credential is: a login (a user name and a password) or a value (one secret)
export type CredentialKind = "login" | "value";

// =====================================================================================================================
// a credential as it is listed: what kind it is, who it logs in as for a login, and when it was last changed, never the
// password or the value
export type StoredCredential = {
    name: string;
    kind: CredentialKind;
    userName: string | null;
    updatedAt: Date;
};

// =====================================================================================================================
// keeps the secrets of the server that are not keys: the logins that package repositories use, and the values that
// environments and targets give to steps. Each is a file in one folder that only the server can enter, so a secret is
// never put in the database or shown; the folder is the only place where they are. A name is one kind, and secrets are
// asked for each time they are used.
export class CredentialStore implements CredentialSource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // what the name of a credential looks like, which is also the name of its file
    public static readonly CREDENTIAL_NAME_REGEXP: RegExp = /^[a-z0-9][a-z0-9-]{0,62}$/;

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the folder of the credentials
    private readonly directory: string;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(directory: string) {
        this.directory = directory;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the user name and password of the login with the name as the file has them now, null when there is no such login,
    // or the credential is a value, or its file cannot be used
    public basic(name: string): BasicCredentials | null {
        const parsedLogin: z.ZodSafeParseResult<BasicCredentials> = StoredLoginJsonSchema.safeParse(
            this.contentOf(name),
        );

        return parsedLogin.success ? parsedLogin.data : null;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the secret with the name as the file has it now, null when there is no such value, or the credential is a login,
    // or its file cannot be used
    public value(name: string): string | null {
        const parsedValue: z.ZodSafeParseResult<{ value: string }> = StoredValueJsonSchema.safeParse(
            this.contentOf(name),
        );

        return parsedValue.success ? parsedValue.data.value : null;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the kind of the credential with the name, null when there is none
    public kindOf(name: string): CredentialKind | null {
        let result: CredentialKind | null = null;

        if (this.basic(name) !== null) {
            result = "login";
        }
        else if (this.value(name) !== null) {
            result = "value";
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the credentials there are, by name, without their passwords
    public async list(): Promise<StoredCredential[]> {
        const result: StoredCredential[] = [];
        let files: string[] = [];

        try {
            files = await fsPromises.readdir(this.directory);
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                throw error;
            }
        }

        const jsonFiles: string[] = files.filter((item) => item.endsWith(".json")).sort();

        for (const file of jsonFiles) {
            const name: string = file.slice(0, -".json".length);
            const kind: CredentialKind | null = this.kindOf(name);

            if (kind !== null) {
                result.push({
                    name,
                    kind,
                    userName: this.basic(name)?.userName ?? null,
                    updatedAt: (await fsPromises.stat(this.fileOf(name))).mtime,
                });
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // writes the login, replacing the credential with the name, as a file that only the server can read
    public async save(name: string, credentials: BasicCredentials): Promise<void> {
        await this.write(name, JSON.stringify(credentials));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // writes the secret, replacing the credential with the name, as a file that only the server can read
    public async saveValue(name: string, value: string): Promise<void> {
        await this.write(name, JSON.stringify({ value }));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // deletes the credential, if there is one
    public async delete(name: string): Promise<void> {
        if (CredentialStore.CREDENTIAL_NAME_REGEXP.test(name)) {
            await fsPromises.rm(this.fileOf(name), { force: true });
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the content of the file of the credential as it is now, undefined when there is none or it cannot be used
    private contentOf(name: string): unknown {
        let result: unknown = undefined;

        if (CredentialStore.CREDENTIAL_NAME_REGEXP.test(name)) {
            try {
                result = JSON.parse(fs.readFileSync(this.fileOf(name), "utf8"));
            }
            catch {
                result = undefined;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the file of the credential with the name, which is only a file of the folder for a name that is one
    private fileOf(name: string): string {
        return path.join(this.directory, `${name}.json`);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // writes the text as the file of the credential, which is complete or not there at all
    private async write(name: string, text: string): Promise<void> {
        await fsPromises.mkdir(this.directory, {
            recursive: true,
            mode: 0o700,
        });

        const file: string = this.fileOf(name);
        const temporaryFile: string = `${file}.${process.pid}.tmp`;

        await fsPromises.writeFile(temporaryFile, text, { mode: 0o600 });
        await fsPromises.chmod(temporaryFile, 0o600);
        await fsPromises.rename(temporaryFile, file);
    }
}
