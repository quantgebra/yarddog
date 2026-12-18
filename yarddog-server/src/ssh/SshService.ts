import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { SshError } from "@quantgebra/yarddog-runtime/ssh/SshError.ts";
import type { HostEndpoint, HostReport, SshHosts } from "@quantgebra/yarddog-runtime/ssh/SshHosts.ts";
import type { SshDirectory } from "@quantgebra/yarddog-runtime/ssh/SshDirectory.ts";
import type { SshKey, SshKeyStore } from "@quantgebra/yarddog-runtime/ssh/SshKeyStore.ts";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { TargetReadiness } from "@quantgebra/yarddog-runtime/deploy/TargetReadiness.ts";
import { SshTarget } from "@quantgebra/yarddog-config/automation/config/SshTarget.ts";
import type { TargetRegistry } from "@quantgebra/yarddog-config/automation/config/TargetRegistry.ts";

// =====================================================================================================================
// where the service finds the targets when it needs them: the configuration in use, which may be replaced while the
// server runs
export type TargetsSource = {
    readonly targets: TargetRegistry;
};

// =====================================================================================================================
// one ssh target as the page of ssh shows it: how it logs in, whether its key is there (the one it names, or the
// default one), and what is trusted about its machine
export type SshTargetRow = {
    id: string;
    name: string;
    destination: string;
    port: number;
    credentialName: string;
    isDefaultUsed: boolean;
    isCredentialMissing: boolean;
    host: HostReport | null;
    problem: string | null;
};

// =====================================================================================================================
// what administrators do about the keys and the trusted machines of the server: make and delete the keys that targets
// log in with, look at the fingerprint that a machine presents and trust it, and try a login. Each needs the admin
// permission. It stands on the ssh directory, which is part of the data of the server.
export class SshService implements TargetReadiness {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the folder that keys and known hosts are kept in
    public readonly sshDirectory: SshDirectory;
    // the keys that the server made
    private readonly keys: SshKeyStore;
    // the machines, and which of them are trusted
    private readonly hosts: SshHosts;
    // where the targets of the configuration are found as they are now, among which those that are reached over ssh are
    // the ones that matter here
    private readonly source: TargetsSource;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        sshDirectory: SshDirectory,
        keys: SshKeyStore,
        hosts: SshHosts,
        source: TargetsSource,
    ) {
        this.sshDirectory = sshDirectory;
        this.keys = keys;
        this.hosts = hosts;
        this.source = source;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the keys that the server made
    public async listKeys(): Promise<SshKey[]> {
        return this.keys.list();
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes a key under a name, which targets then name as their credential
    public async generateKey(actor: Actor, name: string): Promise<SshKey> {
        const result: SshKey = await this.keys.generate(name.trim(), `made by ${actor.displayName}`);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // keeps a private key that already exists (with its public key, when it is given) under a name, which targets then
    // name as their credential.
    public async importKey(
        actor: Actor,
        name: string,
        privateKey: string,
        publicKey: string,
    ): Promise<SshKey> {
        const purpose: string = `imported by ${actor.displayName}`;
        const result: SshKey = await this.keys.import(name.trim(), privateKey, publicKey, purpose);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // deletes a key, unless a target logs in with it
    public async deleteKey(name: string): Promise<void> {
        const users: string[] = this.sshTargets()
            .filter((target) => target.credentialName() === name)
            .map((target) => target.name);

        if (users.length > 0) {
            throw new SshError(
                "conflict",
                `The key "${name}" is what ${users.join(", ")} log in with. Change that first.`,
            );
        }

        await this.keys.delete(name);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every ssh target with how it logs in and what is trusted about its machine
    public async targetRows(): Promise<SshTargetRow[]> {
        const rows: SshTargetRow[] = [];

        for (const target of this.sshTargets()) {
            rows.push(await this.describeTarget(target));
        }

        return rows.sort((left, right) => left.name.localeCompare(right.name));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // one ssh target by id with how it logs in and what is trusted about its machine, null when it is not an ssh target
    public async targetRow(targetId: string): Promise<SshTargetRow | null> {
        let result: SshTargetRow | null = null;
        const target: SshTarget | undefined = this.sshTargets().find((item) => item.id === targetId);

        if (target !== undefined) {
            result = await this.describeTarget(target);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether there is a key with the name
    public async hasKey(name: string): Promise<boolean> {
        return this.keys.has(name);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the names of the keys that there are, for choosing one
    public async keyNames(): Promise<string[]> {
        return (await this.keys.list()).map((key) => key.name);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what is trusted about the machine at an endpoint that is not a target, such as the machine of a git repository
    public async knownAt(endpoint: HostEndpoint): Promise<HostReport> {
        return this.hosts.knownAt(endpoint);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks the machine at an endpoint for its keys, for an administrator to compare with a source they trust
    public async scanAt(endpoint: HostEndpoint): Promise<HostReport> {
        return this.hosts.scanAt(endpoint);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // trusts the machine at an endpoint, such as the machine of a git repository, by the fingerprints that the
    // administrator accepted
    public async trustAt(
        endpoint: HostEndpoint,
        acceptedFingerprints: string[],
        shouldReplace: boolean,
    ): Promise<HostReport> {
        const result: HostReport = await this.hosts.trustAt(endpoint, acceptedFingerprints, shouldReplace);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what keeps a target from being logged in to now: its key is not there, or its machine is not trusted; null for a
    // target that is not reached over ssh, or that is ready. It looks only at what the server keeps, and asks no
    // machine.
    public async problemOf(target: Target): Promise<string | null> {
        let result: string | null = null;

        if (target instanceof SshTarget) {
            const problems: string[] = [];

            if (!(await this.keys.has(target.credentialName()))) {
                problems.push(
                    `the key "${target.credentialName()}" that ${target.name} logs in with does not exist, `
                    + "which an administrator makes on the SSH page",
                );
            }

            if ((await this.hosts.known(target)).state !== "trusted") {
                problems.push(
                    `the machine ${target.hostSpec()} of ${target.name} is not trusted yet, which an administrator `
                    + "does on the SSH page",
                );
            }

            if (problems.length > 0) {
                result = `${problems.join(", and ")}.`;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks the machine of a target for its keys, for the administrator to compare the fingerprints with a source they
    // trust
    public async scanHost(targetId: string): Promise<{ target: SshTarget; report: HostReport }> {
        const target: SshTarget = this.targetOf(targetId);

        return {
            target,
            report: await this.hosts.scan(target),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // trusts the machine of a target by the fingerprints that the administrator accepted; replace says that a key that
    // is trusted already is to be replaced
    public async trustHost(
        targetId: string,
        acceptedFingerprints: string[],
        shouldReplace: boolean,
    ): Promise<HostReport> {
        const target: SshTarget = this.targetOf(targetId);
        const result: HostReport = await this.hosts.trust(target, acceptedFingerprints, shouldReplace);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // tries a real login to the machine of a target
    public async testConnection(targetId: string): Promise<{ hasWorked: boolean; output: string }> {
        const target: SshTarget = this.targetOf(targetId);
        const result: { hasWorked: boolean; output: string } = await this.hosts.testConnection(target);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the targets that are reached over ssh
    private sshTargets(): SshTarget[] {
        return this.source.targets.all().filter((target): target is SshTarget => target instanceof SshTarget);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // one ssh target with how it logs in and what is trusted about its machine
    private async describeTarget(target: SshTarget): Promise<SshTargetRow> {
        let host: HostReport | null = null;
        let problem: string | null = null;

        try {
            host = await this.hosts.known(target);
        }
        catch (error) {
            problem = error instanceof Error ? error.message : String(error);
        }

        return {
            id: target.id,
            name: target.name,
            destination: target.destination(),
            port: target.port,
            credentialName: target.credentialName(),
            isDefaultUsed: target.configuredCredentialName === null,
            isCredentialMissing: !(await this.keys.has(target.credentialName())),
            host,
            problem,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the ssh target with the id
    private targetOf(targetId: string): SshTarget {
        const result: SshTarget | undefined = this.sshTargets().find((item) => item.id === targetId);

        if (result === undefined) {
            throw new SshError("not_found", "There is no such ssh target.");
        }

        return result;
    }
}
