// =====================================================================================================================
// a user name and a password, for basic authentication
export type BasicCredentials = {
    userName: string;
    password: string;
};

// =====================================================================================================================
// where the secrets that a package repository needs are kept, which is not in the configuration: the server keeps them
// and an administrator enters them in its user interface. A configuration only names the credential that it needs.
export interface CredentialSource {

    // -----------------------------------------------------------------------------------------------------------------
    // the user name and password of the credential with the name as it is now, null when there is none. They are asked
    // for each time they are used, so that a changed credential is used at once.
    basic(name: string): BasicCredentials | null;

    // -----------------------------------------------------------------------------------------------------------------
    // the value of the secret with the name as it is now, null when there is none: a secret that is one value, such as
    // a token or a password that a step is given, as opposed to a user name and password that something logs in with
    value(name: string): string | null;
}
