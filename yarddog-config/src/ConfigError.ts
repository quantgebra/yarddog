// =====================================================================================================================
// what is wrong with a configuration: a file or a value that does not pass its checks, a name or an id that refers to
// nothing, two things that may not share a name or an id, or a plugin whose module cannot be loaded
export type ConfigErrorReason =
    | "invalid"
    | "missing"
    | "conflict"
    | "load";

// =====================================================================================================================
// a problem with the configuration files or their contents, with a message that is meant to be shown to the person who
// wrote them. The reason says what kind of problem it is, so that code that catches it can tell them apart, the way
// AuthError does for logging in.
export class ConfigError extends Error {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // what kind of problem it is
    public readonly reason: ConfigErrorReason;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(reason: ConfigErrorReason, message: string) {
        super(message);
        this.reason = reason;
    }
}
