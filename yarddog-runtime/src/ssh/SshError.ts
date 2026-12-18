// =====================================================================================================================
// why a request about ssh was refused: it was not right, it is not allowed, there is no such thing, it clashes with
// something that is there, or it cannot be done now
export type SshErrorReason = "invalid_request" | "forbidden" | "not_found" | "conflict" | "refused";

// =====================================================================================================================
// a request about the keys and the known hosts of the server that was refused, with a reason that people are told
export class SshError extends Error {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // what kind of refusal it is, which decides the status of the answer
    public readonly reason: SshErrorReason;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(reason: SshErrorReason, message: string) {
        super(message);
        this.name = "SshError";
        this.reason = reason;
    }
}
