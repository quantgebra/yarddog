import * as fs from "node:fs";
import * as path from "node:path";
import type { SshTarget } from "@quantgebra/yarddog-config/automation/config/SshTarget.ts";

// =====================================================================================================================
// what ssh and scp are always told: ignore every ssh configuration file (-F /dev/null also ignores the one of the
// system), never ask anything, since nobody is there to answer (a password, a passphrase or an unknown host fails at
// once instead of hanging the step), only connect to a host whose key is in the known_hosts of the server, and give up
// on a machine that does not answer
export const SSH_OPTIONS: string[] = [
    "-F", "/dev/null",
    "-o", "BatchMode=yes",
    "-o", "StrictHostKeyChecking=yes",
    "-o", "GlobalKnownHostsFile=/dev/null",
    "-o", "ConnectTimeout=30",
];

// =====================================================================================================================
// the file of the key that the target logs in with, in the ssh directory of the server
export function identityFile(target: SshTarget, sshDirectory: string): string {
    return path.join(sshDirectory, "keys", target.credentialName());
}

// =====================================================================================================================
// the options that every ssh and scp call to the target starts with, the same for both except for the flag of the port,
// which is -p for ssh and -P for scp. A target cannot be reached by a server that has no ssh directory, or without its
// key, which is refused here with what to do, before ssh runs.
function options(target: SshTarget, sshDirectory: string | undefined, portFlag: string): string[] {
    if (sshDirectory === undefined) {
        throw new Error(`The target "${target.name}" is reached over ssh, but the server has no ssh directory.`);
    }

    const identity: string = identityFile(target, sshDirectory);

    if (!fs.existsSync(identity)) {
        throw new Error(
            `The target "${target.name}" logs in with the key "${target.credentialName()}", which does not exist. `
            + "An administrator makes it on the SSH page.",
        );
    }

    return [
        ...SSH_OPTIONS,
        "-o", `UserKnownHostsFile="${path.join(sshDirectory, "known_hosts")}"`,
        "-i", identity,
        "-o", "IdentitiesOnly=yes",
        portFlag, String(target.port),
    ];
}

// =====================================================================================================================
// the options that go before the destination in every ssh call to the target
export function sshOptions(target: SshTarget, sshDirectory: string | undefined): string[] {
    return options(target, sshDirectory, "-p");
}

// =====================================================================================================================
// the options that go before the files in every scp call to the target
export function scpOptions(target: SshTarget, sshDirectory: string | undefined): string[] {
    return options(target, sshDirectory, "-P");
}
