// =====================================================================================================================
// where a part of the configuration came from, as it was when it was read: the config repository, and for a git
// repository the commit of it that was read, which is what lets someone find the exact files that a release was made
// from or a deployment ran against. A directory has no commit.
export type ConfigOrigin = {
    repository: string;
    type: "directory" | "git";
    location: string;
    // relative configuration path inside the location, absent in records made before paths were supported
    path?: string | undefined;
    ref: string;
    commit: string;
};
