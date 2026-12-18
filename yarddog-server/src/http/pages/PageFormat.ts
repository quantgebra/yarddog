import type { ConfigOrigin } from "@quantgebra/yarddog-runtime/deploy/ConfigOrigin.ts";

// =====================================================================================================================
// a time as a page shows it: the exact time, which a script in the browser turns into the viewer's own time, and the
// text that is shown until it does (and by anything that has no script), which is in UTC so that it is the same for
// everyone
export type TimeView = {
    iso: string;
    text: string;
};

// =====================================================================================================================
// the time as a page shows it; null for no time, such as the end of something that has not ended
export function formatTime(time: Date | null): TimeView | null {
    let result: TimeView | null = null;

    if (time !== null) {
        const iso: string = time.toISOString();

        result = {
            iso,
            text: `${iso.slice(0, 19).replace("T", " ")} UTC`,
        };
    }

    return result;
}

// =====================================================================================================================
// where a configuration was read from as a page shows it: the config repository, what kind it is, and for a git
// repository the commit, in full for a title and cut short for the text
export type OriginView = {
    repositoryName: string;
    isGit: boolean;
    location: string;
    path: string;
    ref: string;
    commit: string;
    shortCommit: string;
};

// =====================================================================================================================
// the origins as pages show them, null when none were recorded, which is not the same as a configuration that had none
export function originViews(origins: ConfigOrigin[] | null): OriginView[] | null {
    let result: OriginView[] | null = null;

    if (origins !== null) {
        result = origins.map((origin) => ({
            repositoryName: origin.repository,
            isGit: origin.type === "git",
            location: origin.location,
            path: origin.path ?? "",
            ref: origin.ref,
            commit: origin.commit,
            shortCommit: origin.commit.slice(0, 10),
        }));
    }

    return result;
}

// =====================================================================================================================
// how long something took, or has taken so far when it has not ended, in seconds or in minutes and seconds
export function formatDuration(startedAt: Date, endedAt: Date | null): string {
    let end: number = Date.now();

    if (endedAt !== null) {
        end = endedAt.getTime();
    }

    const seconds: number = Math.max(0, (end - startedAt.getTime()) / 1000);
    let result: string = `${seconds.toFixed(1)} s`;

    if (seconds >= 60) {
        result = `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
    }

    return result;
}

// =====================================================================================================================
// one choice of a list the viewer picks from, such as a filter, and whether it is the one picked
export type OptionView = {
    value: string;
    label: string;
    isSelected: boolean;
};

// =====================================================================================================================
// the choices of a filter: "any" for no choice, then the given ones, with the one named by the query picked
export function optionsFor(choices: { value: string; label: string }[], pickedValue: string | undefined): OptionView[] {
    const result: OptionView[] = [
        {
            value: "",
            label: "any",
            isSelected: pickedValue === undefined || pickedValue === "",
        },
    ];

    for (const choice of choices) {
        result.push({
            value: choice.value,
            label: choice.label,
            isSelected: choice.value === pickedValue,
        });
    }

    return result;
}
