// =====================================================================================================================
// why a request about credentials was refused: it was not right, it is not allowed, there is no such thing, it clashes
// with something that is there, or it cannot be done now
export type CredentialErrorReason = "invalid_request" | "forbidden" | "not_found" | "conflict" | "refused";

// =====================================================================================================================
// a request about the credentials of the server that was refused, with a reason that people are told
export class CredentialError extends Error {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // what kind of refusal it is, which decides the status of the answer
    public readonly reason: CredentialErrorReason;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(reason: CredentialErrorReason, message: string) {
        super(message);
        this.name = "CredentialError";
        this.reason = reason;
    }
}
