import * as fs from "node:fs/promises";
import * as path from "node:path";

// =====================================================================================================================
// the folder in which the server keeps what ssh needs: the config file that people may write (profiles, as in
// ~/.ssh/config), the file known_hosts with the hosts that were trusted, and the private keys that the server made, in
// keys/, each with its public key beside it. It is part of the data of the server, so a container keeps it in its
// volume.
export class SshDirectory {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the folder
    public readonly directory: string;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(directory: string) {
        this.directory = directory;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the file of hosts that were trusted
    public knownHostsFile(): string {
        return path.join(this.directory, "known_hosts");
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the folder of the keys that the server made
    public keysDirectory(): string {
        return path.join(this.directory, "keys");
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the private key file of a credential
    public keyFile(name: string): string {
        return path.join(this.keysDirectory(), name);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the folders, which only their owner may enter, since they hold private keys
    public async ensure(): Promise<void> {
        await fs.mkdir(this.keysDirectory(), {
            recursive: true,
            mode: 0o700,
        });

        // a folder that someone else owns, such as a mounted volume, keeps the permissions it has
        await fs.chmod(this.keysDirectory(), 0o700).catch(() => undefined);
    }
}
