import * as fs from "node:fs";
import * as path from "node:path";
import * as mustache from "mustache";
import { ServerVersion } from "@quantgebra/yarddog-server/ServerVersion.ts";

// =====================================================================================================================
// what the shell around every page needs to know about it: its title, which part of the site it belongs to, which is
// lit in the menu, and whether something on it is still running, in which case it refreshes itself. A bare page, such
// as the one for logging in, has no menu, since there is nowhere to go yet.
export type PageHead = {
    title: string;
    section: string;
    isLive: boolean;
    user?: UserMenu | null;
    isBare?: boolean;
};

// =====================================================================================================================
// who is logged in, as the shell shows it: their name, the secret that its forms carry, and whether there are pages
// that only administrators see
export type UserMenu = {
    displayName: string;
    subtitle: string;
    csrfToken: string;
    isAdministrator: boolean;
};

// =====================================================================================================================
// one entry of the menu, as the shell shows it
type MenuEntry = {
    section: string;
    href: string;
    label: string;
    isCurrent: boolean;
};

// =====================================================================================================================
// what the shell is rendered with: the head of the page, the grouped menus, and the page itself as html
type ShellModel = {
    title: string;
    versionDisplay: string;
    versionTooltip: string;
    isLive: boolean;
    isBare: boolean;
    user: UserMenu | null;
    userInitials: string;
    operateMenu: MenuEntry[];
    configureMenu: MenuEntry[];
    integrateMenu: MenuEntry[];
    isAccountKeysCurrent: boolean;
    isAdminUsersCurrent: boolean;
    isAdminRolesCurrent: boolean;
    isAdminSshCurrent: boolean;
    isAdminAuthCurrent: boolean;
    isAdminCredentialsCurrent: boolean;
    isAdminWorkerTokensCurrent: boolean;
    content: string;
};

// =====================================================================================================================
// renders the pages of the user interface: a Mustache template for each page, put inside the shell in layout.html. The
// templates are read once, when the renderer is made, and every template can be used as a partial of another, such as
// the steps of a run, which a deployment and a process run both show. Mustache escapes everything it is given unless a
// template says otherwise, so nothing that a page shows can be taken for markup.
export class PageRenderer {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // the operational pages of the site, in the order they appear in the sidebar
    private static readonly OPERATE_SECTIONS: { section: string; href: string; label: string }[] = [
        {
            section: "board",
            href: "/board",
            label: "Release board",
        },
        {
            section: "deployments",
            href: "/deployments",
            label: "Deployments",
        },
        {
            section: "releases",
            href: "/releases",
            label: "Releases",
        },
        {
            section: "process-runs",
            href: "/process-runs",
            label: "Process runs",
        },
    ];
    // the configuration pages of the site, in the order they appear in the sidebar
    private static readonly CONFIGURE_SECTIONS: { section: string; href: string; label: string }[] = [
        {
            section: "projects",
            href: "/projects",
            label: "Projects",
        },
        {
            section: "pipelines",
            href: "/pipelines",
            label: "Pipelines",
        },
        {
            section: "environments",
            href: "/environments",
            label: "Environments",
        },
        {
            section: "targets",
            href: "/targets",
            label: "Targets",
        },
        {
            section: "workers",
            href: "/workers",
            label: "Workers",
        },
        {
            section: "processes",
            href: "/processes",
            label: "Processes",
        },
        {
            section: "package-repositories",
            href: "/package-repositories",
            label: "Package repositories",
        },
        {
            section: "config",
            href: "/config",
            label: "Config repositories",
        },
    ];
    // the automation and LLM integration pages of the site, in the order they appear in the sidebar
    private static readonly INTEGRATE_SECTIONS: { section: string; href: string; label: string }[] = [
        {
            section: "llm-tools",
            href: "/llm-tools",
            label: "LLM tools",
        },
    ];

    // -----------------------------------------------------------------------------------------------------------------
    // two-letter monogram for the signed-in user badge in the sidebar footer
    private static initialsOf(displayName: string): string {
        let result: string = "?";
        const words: string[] = displayName.trim().split(/\s+/).filter((part) => part !== "");
        const firstWord: string | undefined = words[0];
        const second: string | undefined = words[1];

        if (firstWord !== undefined && second !== undefined) {
            result = `${firstWord.charAt(0)}${second.charAt(0)}`.toUpperCase();
        }
        else if (firstWord !== undefined) {
            result = firstWord.slice(0, 2).toUpperCase();
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the text with the characters that could end an element or a quoted attribute written as html entities. Mustache
    // also escapes slashes, equal signs and backticks, which only makes the html harder to read, since every attribute
    // of a template is in double quotes.
    private static escape(text: unknown): string {
        const entities: Record<string, string> = {
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            "\"": "&quot;",
            "'": "&#39;",
        };

        return String(text).replace(/[&<>"']/g, (character) => entities[character] ?? character);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads every template in a folder, by name: deployments.html is the template "deployments"
    private static readTemplates(viewsDirectory: string): Map<string, string> {
        const result: Map<string, string> = new Map();

        for (const fileName of fs.readdirSync(viewsDirectory)) {
            if (fileName.endsWith(".html")) {
                result.set(
                    fileName.slice(0, -".html".length),
                    fs.readFileSync(path.join(viewsDirectory, fileName), "utf8"),
                );
            }
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the templates, by name
    private readonly templates: Map<string, string>;
    // server build version metadata shown in the brand subtitle
    public readonly serverVersion: ServerVersion;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(viewsDirectory: string, serverVersion: ServerVersion = ServerVersion.load()) {
        this.templates = PageRenderer.readTemplates(viewsDirectory);
        this.serverVersion = serverVersion;
        mustache.default.escape = PageRenderer.escape;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the page that a template makes of a model, inside the shell, as html
    public render<TModel extends object>(view: string, head: PageHead, model: TModel): string {
        const partials: Record<string, string> = Object.fromEntries(this.templates);
        const content: string = mustache.default.render(this.template(view), model, partials);
        const user: UserMenu | null = head.user ?? null;
        const isBare: boolean = head.isBare === true;
        const shell: ShellModel = {
            title: head.title,
            versionDisplay: this.serverVersion.displayVersion(),
            versionTooltip: this.serverVersion.tooltipText(),
            isLive: head.isLive,
            isBare,
            user,
            userInitials: user === null ? "" : PageRenderer.initialsOf(user.displayName),
            operateMenu: PageRenderer.OPERATE_SECTIONS.filter(() => !isBare).map((entry) => ({
                ...entry,
                isCurrent: entry.section === head.section,
            })),
            configureMenu: PageRenderer.CONFIGURE_SECTIONS.filter(() => !isBare).map((entry) => ({
                ...entry,
                isCurrent: entry.section === head.section,
            })),
            integrateMenu: PageRenderer.INTEGRATE_SECTIONS.filter(() => !isBare).map((entry) => ({
                ...entry,
                isCurrent: entry.section === head.section,
            })),
            isAccountKeysCurrent: head.section === "account-keys",
            isAdminUsersCurrent: head.section === "admin-users",
            isAdminRolesCurrent: head.section === "admin-roles",
            isAdminSshCurrent: head.section === "admin-ssh",
            isAdminAuthCurrent: head.section === "admin-auth",
            isAdminCredentialsCurrent: head.section === "admin-credentials",
            isAdminWorkerTokensCurrent: head.section === "admin-worker-tokens",
            content,
        };

        return mustache.default.render(this.template("layout"), shell, partials);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the template with the name; one that is not there is a mistake of the program, not of the request
    private template(name: string): string {
        const result: string | undefined = this.templates.get(name);

        if (result === undefined) {
            throw new Error(`There is no page template named "${name}".`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the page for a request that was refused: what it says depends on why
    public renderRefusal(status: number, reason: string): string {
        let message: string = "This request was refused.";

        if (reason === "no_access") {
            message = "You are logged in, but you are not allowed to see anything yet. "
                + "Ask an administrator to put you in a role.";
        }
        else if (reason === "too_many_requests") {
            message = "Too many requests from this address; try again shortly.";
        }

        return this.render(
            "refused",
            {
                title: "Refused",
                section: "",
                isLive: false,
            },
            {
                status,
                message,
            },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the page for something that is not there
    public renderNotFound(what: string): string {
        return this.render(
            "not-found",
            {
                title: "Not found",
                section: "",
                isLive: false,
            },
            { what },
        );
    }
}
