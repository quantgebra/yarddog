import { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { TargetJsonType } from "@quantgebra/yarddog-config/automation/config/Target.ts";

// =====================================================================================================================
// a target that is reached over ssh: who the server logs in as and where. It is only what the target file says; the
// runtime has the executor that runs commands on it, and the server lists the targets of this type to show whether they
// can be reached.
//
// What a target needs is all in its own file or in the server, and never in the ssh settings of the machine that the
// server runs on: the user, host and port are written in the target; the key it logs in with is found by name in the
// keys of the server (the target's credential, or the one named "default" when it names none); and the machines that
// are trusted are those in the known_hosts of the server. The files are in the ssh directory of the server. A key and a
// trusted host are not part of the configuration, so the configuration can be valid where they do not exist yet.
export class SshTarget extends Target {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // the name that target files give as their "type"
    public static readonly TYPE: string = "ssh";

    // the name of a credential: lower case letters, digits and dashes, which is also the name of its key file
    public static readonly CREDENTIAL_NAME_REGEXP: RegExp = /^[a-z0-9][a-z0-9-]{0,62}$/;

    // a safe POSIX user name for ssh and scp destinations (never starting with '-' or containing whitespace or '@')
    public static readonly USER_NAME_REGEXP: RegExp = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/;

    // the credential that a target uses when it names none
    public static readonly DEFAULT_CREDENTIAL: string = "default";

    // -----------------------------------------------------------------------------------------------------------------
    // whether a host string is a safe DNS host name, IPv4 address, or unbracketed IPv6 literal for OpenSSH commands and
    // known_hosts entries
    public static isValidHost(value: string): boolean {
        const trimmed: string = value.trim();
        const isWithinLength: boolean = trimmed.length >= 1 && trimmed.length <= 253;
        const hasLeadingDashOrDots: boolean = trimmed.startsWith("-") || trimmed.includes("..");
        const isDnsOrIpv4: boolean = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(trimmed);
        const isIpv6: boolean = trimmed.includes(":") && /^[0-9A-Fa-f:]{2,39}$/.test(trimmed);
        const isHostShape: boolean = isDnsOrIpv4 || isIpv6;
        const result: boolean = isWithinLength && !hasLeadingDashOrDots && isHostShape;

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // user to log in as
    public readonly userName: string;
    // machine to connect to: a host name or an address
    public readonly host: string;
    // the port that its ssh server listens on
    public readonly port: number;
    // the name of the key to log in with, in the keys of the server; null for the one named "default"
    public readonly configuredCredentialName: string | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        targetJson: TargetJsonType,
        userName: string,
        host: string,
        port: number,
        configuredCredentialName: string | null,
    ) {
        super(targetJson);
        this.userName = userName;
        this.host = host;
        this.port = port;
        this.configuredCredentialName = configuredCredentialName;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what ssh and scp are given as the destination: user@host
    public destination(): string {
        return `${this.userName}@${this.host}`;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the machine, which runs of different processes on the same machine wait for each other for
    public resourceId(): string {
        return this.destination();
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the name that the machine is found under in known_hosts: the host, with the port in brackets when it is not 22
    public hostSpec(): string {
        let result: string = this.host;

        if (this.port !== 22) {
            result = `[${this.host}]:${this.port}`;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the name of the key that the target logs in with: the one it names, or the default one
    public credentialName(): string {
        return this.configuredCredentialName ?? SshTarget.DEFAULT_CREDENTIAL;
    }
}
