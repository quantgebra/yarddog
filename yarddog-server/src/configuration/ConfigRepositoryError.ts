// =====================================================================================================================
// why a request about the config repositories was refused: it was not right, it is not allowed, there is no such thing,
// it clashes with something that is there, or it cannot be done now
export type ConfigRepositoryErrorReason = "invalid_request" | "forbidden" | "not_found" | "conflict" | "refused";

// =====================================================================================================================
// a request about the config repositories that was refused, with a reason that people are told, and, when the refusal
// is that the configuration would not be valid, every problem that was found in it
export class ConfigRepositoryError extends Error {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // what kind of refusal it is, which decides the status of the answer
    public readonly reason: ConfigRepositoryErrorReason;
    // the problems of the configuration that was refused, each as the configuration report says it; empty otherwise
    public readonly problems: string[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(reason: ConfigRepositoryErrorReason, message: string, problems: string[] = []) {
        super(message);
        this.name = "ConfigRepositoryError";
        this.reason = reason;
        this.problems = problems;
    }
}
