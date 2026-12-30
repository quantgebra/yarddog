// progressive enhancement for server-rendered YardDog pages: local timestamps, theme and collapsible icon rail,
// quick-jump navigation (/), instant table filters, copy buttons, inline two-step destructive confirmations, OIDC
// provider presets and live callback URI preview, API key permission preview, output-first step diagnostic tabs,
// and live auto-refresh on active runs.

const refreshMilliseconds = 3000;
const themeStorageKey = "yarddog-theme";
const railStorageKey = "yarddog-rail";
const boardViewState = {
    filter: "all",
    query: "",
    sort: "attention",
};
const stepTabViewState = new Map();
const entityTabViewState = new Map();

// shows the times in the given part of the page in the viewer's own time zone, keeping the exact time as a tooltip
function localizeTimes(root) {
    for (const element of root.querySelectorAll("time[data-local]")) {
        element.title = element.dateTime;
        element.textContent = new Date(element.dateTime).toLocaleString();
    }
}

// submits a filter as soon as one of its choices is changed
function submitFiltersOnChange(root) {
    for (const select of root.querySelectorAll("select[data-autosubmit]")) {
        select.addEventListener("change", () => select.form.submit());
    }
}

// filters table rows client-side for large lists
function wireTableFilters(root) {
    for (const bar of root.querySelectorAll("[data-filter-table]")) {
        const targetId = bar.dataset.filterTable;
        const singleTable = document.getElementById(targetId);
        const tables = singleTable
            ? [singleTable]
            : [...document.querySelectorAll(`table[data-filter-group="${targetId}"]`)];

        if (tables.length === 0) {
            continue;
        }

        const queryInput = bar.querySelector("[data-filter-query]");
        const selects = [...bar.querySelectorAll("select[data-filter-attr]")];

        const apply = () => {
            const query = queryInput ? queryInput.value.trim().toLowerCase() : "";

            for (const table of tables) {
                for (const row of table.querySelectorAll("tbody tr")) {
                    if (row.querySelector("td[colspan]")) {
                        continue;
                    }

                    let visible = true;

                    if (query !== "" && !row.textContent.toLowerCase().includes(query)) {
                        visible = false;
                    }

                    for (const select of selects) {
                        const expected = select.value;

                        if (visible && expected !== "") {
                            const attrName = select.dataset.filterAttr;
                            const metaEl = row.querySelector("[data-row-meta]") ?? row;
                            const actual = (row.dataset[attrName] ?? metaEl.dataset[attrName] ?? "").toLowerCase();
                            const tokens = actual.split(/\s+/).filter((part) => part !== "");

                            if (actual !== expected.toLowerCase() && !tokens.includes(expected.toLowerCase())) {
                                visible = false;
                            }
                        }
                    }

                    row.hidden = !visible;
                }
            }
        };

        if (queryInput) {
            queryInput.addEventListener("input", apply);
        }

        for (const select of selects) {
            select.addEventListener("change", apply);
        }
    }
}

// filters checkbox role pickers live as the administrator types
function wireRoleCheckboxFilter(root) {
    for (const input of root.querySelectorAll("[data-filter-roles]")) {
        const containerId = input.dataset.filterRoles;
        const container = document.getElementById(containerId);

        if (!container) {
            continue;
        }

        input.addEventListener("input", () => {
            const query = input.value.trim().toLowerCase();

            for (const item of container.querySelectorAll("[data-role-item]")) {
                const text = (item.textContent ?? "").toLowerCase();
                item.hidden = query !== "" && !text.includes(query);
            }
        });
    }
}

// lets viewers copy a terminal log block or explicit text value with one click
function wireCopyButtons(root) {
    for (const button of root.querySelectorAll("[data-copy-next]")) {
        button.addEventListener("click", async () => {
            const pre = button.parentElement?.nextElementSibling;

            if (pre && navigator.clipboard) {
                await navigator.clipboard.writeText(pre.textContent ?? "");
                const original = button.textContent;
                button.textContent = "Copied";
                setTimeout(() => {
                    button.textContent = original;
                }, 1400);
            }
        });
    }

    for (const button of root.querySelectorAll("[data-copy-text]")) {
        button.addEventListener("click", async () => {
            const text = button.dataset.copyText ?? "";

            if (text !== "" && navigator.clipboard) {
                await navigator.clipboard.writeText(text);
                const original = button.textContent;
                button.textContent = "Copied";
                setTimeout(() => {
                    button.textContent = original;
                }, 1400);
            }
        });
    }

    for (const button of root.querySelectorAll("[data-copy-target]")) {
        button.addEventListener("click", async () => {
            const target = document.getElementById(button.dataset.copyTarget ?? "");
            const text = target ? (target.textContent ?? "").trim() : "";

            if (text !== "" && navigator.clipboard) {
                await navigator.clipboard.writeText(text);
                const original = button.textContent;
                button.textContent = "Copied";
                setTimeout(() => {
                    button.textContent = original;
                }, 1400);
            }
        });
    }
}

// progressive two-step inline confirmation for destructive single-click actions; works normally without JS
function wireInlineConfirm(root) {
    for (const button of root.querySelectorAll("button[data-confirm]")) {
        if (button.dataset.confirmWired === "true") {
            continue;
        }
        button.dataset.confirmWired = "true";

        button.addEventListener("click", (event) => {
            if (button.dataset.confirmed === "true") {
                return;
            }
            event.preventDefault();

            const confirmLabel = button.dataset.confirm || "Confirm";
            const wrapper = document.createElement("span");
            wrapper.className = "inline-confirm-group";

            const confirmBtn = document.createElement("button");
            confirmBtn.type = "submit";
            confirmBtn.className = "small danger";
            confirmBtn.textContent = confirmLabel;
            confirmBtn.addEventListener("click", () => {
                button.dataset.confirmed = "true";
            });

            const cancelBtn = document.createElement("button");
            cancelBtn.type = "button";
            cancelBtn.className = "small";
            cancelBtn.textContent = "Cancel";
            cancelBtn.addEventListener("click", () => {
                wrapper.remove();
                button.hidden = false;
            });

            wrapper.append(confirmBtn, cancelBtn);
            button.hidden = true;
            button.after(wrapper);
        });
    }
}

// applies and persists the viewer's light or dark theme preference
function wireThemeToggle() {
    const prefersDark = () => window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const saved = localStorage.getItem(themeStorageKey);

    if (saved === "dark" || saved === "light") {
        document.documentElement.dataset.theme = saved;
    }

    const activeTheme = () => document.documentElement.dataset.theme || (prefersDark() ? "dark" : "light");
    const syncLabels = () => {
        const nextLabel = activeTheme() === "dark" ? "Switch to light theme" : "Switch to dark theme";

        for (const button of document.querySelectorAll("[data-theme-toggle]")) {
            button.title = nextLabel;
            button.setAttribute("aria-label", nextLabel);
            if (!button.hasAttribute("data-theme-icon")) {
                button.textContent = activeTheme() === "dark" ? "Light mode" : "Dark mode";
            }
        }
    };

    syncLabels();

    for (const button of document.querySelectorAll("[data-theme-toggle]")) {
        button.addEventListener("click", () => {
            const next = activeTheme() === "dark" ? "light" : "dark";

            document.documentElement.dataset.theme = next;
            localStorage.setItem(themeStorageKey, next);
            syncLabels();
        });
    }
}

// collapses or expands the desktop icon rail and sets hover titles on every nav link
function wireRailToggle() {
    for (const link of document.querySelectorAll(".sidebar-nav a")) {
        if (!link.title) {
            link.title = (link.textContent ?? "").trim();
        }
    }

    for (const button of document.querySelectorAll("[data-rail-toggle]")) {
        button.addEventListener("click", () => {
            const isCollapsed = document.documentElement.dataset.rail === "collapsed";

            if (isCollapsed) {
                delete document.documentElement.dataset.rail;
                localStorage.removeItem(railStorageKey);
            }
            else {
                document.documentElement.dataset.rail = "collapsed";
                localStorage.setItem(railStorageKey, "collapsed");
            }
        });
    }
}

// quick-jump sidebar navigation filter activated by /
function wireSidebarJump() {
    const input = document.querySelector("[data-nav-jump]");

    if (!input) {
        return;
    }

    const apply = () => {
        const query = input.value.trim().toLowerCase();

        for (const group of document.querySelectorAll(".sidebar-nav .nav-group")) {
            let visibleCount = 0;

            for (const link of group.querySelectorAll("a")) {
                const matches = query === "" || (link.textContent ?? "").toLowerCase().includes(query);
                link.hidden = !matches;
                if (matches) {
                    visibleCount++;
                }
            }

            group.hidden = visibleCount === 0;
        }
    };

    input.addEventListener("input", apply);
    input.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            input.value = "";
            apply();
            input.blur();
        }
        else if (event.key === "Enter") {
            const firstVisible = document.querySelector(".sidebar-nav a:not([hidden])");
            if (firstVisible) {
                window.location.href = firstVisible.getAttribute("href");
            }
        }
    });

    document.addEventListener("keydown", (event) => {
        const tag = (event.target?.tagName ?? "").toLowerCase();
        const isEditable = tag === "input" || tag === "textarea" || tag === "select" || event.target?.isContentEditable;

        if (event.key === "/" && !isEditable && !event.metaKey && !event.ctrlKey && !event.altKey) {
            event.preventDefault();
            if (document.documentElement.dataset.rail === "collapsed") {
                delete document.documentElement.dataset.rail;
            }
            input.focus();
            input.select();
        }
    });
}

// toggles the responsive sidebar on small screens
function wireMenuToggle() {
    for (const button of document.querySelectorAll("[data-menu-toggle]")) {
        button.addEventListener("click", () => {
            document.body.classList.toggle("sidebar-open");
        });
    }

    for (const backdrop of document.querySelectorAll("[data-menu-close]")) {
        backdrop.addEventListener("click", () => {
            document.body.classList.remove("sidebar-open");
        });
    }
}

// wires OIDC provider presets and live callback URI preview on /admin/auth/providers/new and edit
function wireOidcWorkbench(root) {
    const slugInput = root.querySelector("#provider-name");
    const callbackCode = root.querySelector("[data-callback-preview]");

    if (slugInput && callbackCode) {
        const origin = callbackCode.dataset.origin || window.location.origin;
        const syncUrl = () => {
            const slug = slugInput.value.trim() || "<name>";
            callbackCode.textContent = `${origin}/auth/oidc/${slug}/callback`;
        };
        slugInput.addEventListener("input", syncUrl);
    }

    const presets = {
        authentik: {
            slug: "authentik",
            label: "Authentik SSO",
            issuerPlaceholder: "https://auth.example.com/application/o/yarddog/",
            scopes: "openid profile email",
            groupsClaim: "groups",
            logout: "standard",
            authorizeParameters: "",
            title: "Authentik setup checklist",
            items: [
                "Create an OAuth2/OpenID Provider with Client Type set to Confidential.",
                "Leave the JWE Encryption Key blank — YardDog verifies signed JWT ID tokens.",
                "Default scopes (openid profile email) automatically include Authentik group memberships.",
            ],
        },
        keycloak: {
            slug: "keycloak",
            label: "Keycloak SSO",
            issuerPlaceholder: "https://sso.example.com/realms/engineering",
            scopes: "openid profile email",
            groupsClaim: "groups",
            logout: "standard",
            authorizeParameters: "",
            title: "Keycloak setup checklist",
            items: [
                "Enable Client authentication and Standard flow on the Keycloak client.",
                "Add a Group Membership or Realm Roles mapper to the ID token (use groups or realm_access.roles).",
            ],
        },
        auth0: {
            slug: "auth0",
            label: "Auth0",
            issuerPlaceholder: "https://tenant.us.auth0.com/",
            scopes: "openid profile email",
            groupsClaim: "https://yarddog.example.com/roles",
            logout: "auth0",
            authorizeParameters: `audience=${window.location.origin}`,
            title: "Auth0 setup checklist",
            items: [
                "Create a Regular Web Application and paste the Redirect URI above.",
                "Add a Post-Login Action setting a custom array claim on api.idToken matching the Groups claim path.",
                `Add ${window.location.origin}/login to Allowed Logout URLs.`,
            ],
        },
        entra: {
            slug: "entra",
            label: "Microsoft Entra ID",
            issuerPlaceholder: "https://login.microsoftonline.com/<tenant-id>/v2.0",
            scopes: "openid profile email",
            groupsClaim: "groups",
            logout: "standard",
            authorizeParameters: "",
            title: "Microsoft Entra ID setup checklist",
            items: [
                "Register a Web platform Redirect URI matching the callback URL above.",
                "Enable Group claims or App Roles under Token Configuration in Entra ID.",
            ],
        },
        custom: {
            slug: "",
            label: "",
            issuerPlaceholder: "https://idp.example.com/",
            scopes: "openid profile email",
            groupsClaim: "groups",
            logout: "none",
            authorizeParameters: "",
            title: "OpenID Connect requirements",
            items: [
                "Provider must publish <issuer>/.well-known/openid-configuration.",
                "Uses Authorization Code flow with PKCE, state, and nonce verification.",
            ],
        },
    };

    for (const pill of root.querySelectorAll("[data-oidc-preset]")) {
        pill.addEventListener("click", () => {
            const preset = presets[pill.dataset.oidcPreset];
            if (!preset) {
                return;
            }

            for (const other of root.querySelectorAll("[data-oidc-preset]")) {
                other.classList.toggle("active", other === pill);
            }

            const labelInput = root.querySelector("#provider-label");
            const issuerInput = root.querySelector("#provider-issuer");
            const scopesInput = root.querySelector("#provider-scopes");
            const groupsInput = root.querySelector("#provider-groups-claim");
            const logoutSelect = root.querySelector("#provider-logout");
            const paramsArea = root.querySelector("#provider-parameters");
            const guideTitle = root.querySelector("[data-preset-title]");
            const guideList = root.querySelector("[data-preset-list]");

            if (slugInput && !slugInput.readOnly && preset.slug !== "") {
                slugInput.value = preset.slug;
                slugInput.dispatchEvent(new Event("input"));
            }
            if (labelInput && preset.label !== "") {
                labelInput.value = preset.label;
            }
            if (issuerInput) {
                issuerInput.placeholder = preset.issuerPlaceholder;
            }
            if (scopesInput) {
                scopesInput.value = preset.scopes;
            }
            if (groupsInput) {
                groupsInput.value = preset.groupsClaim;
            }
            if (logoutSelect) {
                logoutSelect.value = preset.logout;
            }
            if (paramsArea && preset.authorizeParameters !== "" && paramsArea.value.trim() === "") {
                paramsArea.value = preset.authorizeParameters;
            }
            if (guideTitle) {
                guideTitle.textContent = preset.title;
            }
            if (guideList) {
                guideList.replaceChildren(
                    ...preset.items.map((text) => {
                        const div = document.createElement("div");
                        div.className = "perm-line";
                        div.textContent = `✓ ${text}`;
                        return div;
                    }),
                );
            }
        });
    }
}

// wires interactive choice cards, expiration pills, and live permission preview on /account/keys/new
function wireApiKeyWorkbench(root) {
    const form = root.querySelector("[data-key-workbench]");

    if (!form) {
        return;
    }

    const expiresInput = form.querySelector("input[name='expiresInDays']");
    for (const pill of form.querySelectorAll("[data-expiry-days]")) {
        pill.addEventListener("click", () => {
            for (const other of form.querySelectorAll("[data-expiry-days]")) {
                other.classList.toggle("active", other === pill);
            }
            if (expiresInput) {
                expiresInput.value = pill.dataset.expiryDays ?? "";
            }
        });
    }

    const syncCardsAndPreview = () => {
        for (const card of form.querySelectorAll(".choice-card")) {
            const radio = card.querySelector("input[type='radio']");
            if (radio) {
                card.classList.toggle("selected", radio.checked);
            }
        }

        const selectedOwnerRadio = form.querySelector("input[name='userId']:checked");
        const selectedCeilingRadio = form.querySelector("input[name='ceiling']:checked");
        const isReadOnly = selectedCeilingRadio?.value === "readonly";
        const ownerLabel = selectedOwnerRadio?.dataset.ownerLabel ?? "selected owner";
        const ownerRoles = selectedOwnerRadio?.dataset.ownerRoles ?? "";
        const canDeploy = selectedOwnerRadio?.dataset.canDeploy === "true";
        const canAdmin = selectedOwnerRadio?.dataset.canAdmin === "true";

        const badge = root.querySelector("[data-key-preview-badge]");
        const list = root.querySelector("[data-key-preview-list]");

        if (badge) {
            badge.textContent = isReadOnly ? `${ownerLabel} · view-only ceiling` : `${ownerLabel} · full roles`;
        }

        if (list) {
            const lines = [
                {
                    status: "ALLOW",
                    cls: "success",
                    text: "Read projects, environments, targets, releases, deployments, and secret-masked step logs",
                },
                {
                    status: "ALLOW",
                    cls: "success",
                    text: "Query REST API endpoints (GET /api/*) and call read-only MCP tools (/mcp)",
                },
            ];

            if (isReadOnly) {
                lines.push({
                    status: "BLOCK",
                    cls: "failure",
                    text: "Create releases, trigger deployments, or mutate configuration (capped by read-only ceiling)",
                });
            }
            else if (canAdmin) {
                lines.push({
                    status: "ALLOW",
                    cls: "success",
                    text: `Create releases and deploy across all projects and environments (${ownerRoles || "admin"})`,
                });
                lines.push({
                    status: "ADMIN",
                    cls: "running",
                    text: "Full administrative API and MCP mutation permissions",
                });
            }
            else if (canDeploy) {
                lines.push({
                    status: "ALLOW",
                    cls: "success",
                    text: `Create releases and deploy within granted roles (${ownerRoles})`,
                });
            }
            else {
                lines.push({
                    status: "BLOCK",
                    cls: "failure",
                    text: `Owner currently has read-only or empty roles (${ownerRoles || "none"})`,
                });
            }

            list.replaceChildren(
                ...lines.map((line) => {
                    const row = document.createElement("div");
                    row.className = "perm-line";
                    const tag = document.createElement("span");
                    tag.className = `badge ${line.cls}`;
                    tag.textContent = line.status;
                    const copy = document.createElement("span");
                    copy.textContent = line.text;
                    row.append(tag, copy);
                    return row;
                }),
            );
        }
    };

    for (const radio of form.querySelectorAll("input[type='radio']")) {
        radio.addEventListener("change", syncCardsAndPreview);
    }

    syncCardsAndPreview();
}

// the keys of the details that are open, so that a page that is shown again keeps them open
function openKeys(root) {
    return new Set([...root.querySelectorAll("details[open][data-key]")].map((element) => element.dataset.key));
}

// wires triage filter pills, instant search, and sort order on the release board (/board)
function wireReleaseBoard(root) {
    const controls = root.querySelector("[data-board-controls]");
    const list = root.querySelector("[data-board-list]");

    if (!controls || !list) {
        return;
    }

    const filterButtons = [...controls.querySelectorAll("[data-board-filter]")];
    const searchInput = controls.querySelector("[data-board-search]");
    const sortSelect = controls.querySelector("[data-board-sort]");
    const emptyNotice = root.querySelector("[data-board-empty]");
    const resultCount = root.querySelector("[data-board-result-count]");
    const rows = [...list.querySelectorAll("[data-board-row]")];

    if (searchInput && searchInput.value !== boardViewState.query) {
        searchInput.value = boardViewState.query;
    }

    if (sortSelect && sortSelect.value !== boardViewState.sort) {
        sortSelect.value = boardViewState.sort;
    }

    const applySort = () => {
        const mode = sortSelect ? sortSelect.value : boardViewState.sort;
        boardViewState.sort = mode;

        const sorted = [...rows].sort((left, right) => {
            if (mode === "alpha") {
                return (left.dataset.name ?? "").localeCompare(right.dataset.name ?? "");
            }

            return Number(left.dataset.attentionOrder ?? "0") - Number(right.dataset.attentionOrder ?? "0");
        });

        for (const row of sorted) {
            list.appendChild(row);
        }
    };

    const applyFilter = () => {
        const query = searchInput ? searchInput.value.trim().toLowerCase() : "";
        boardViewState.query = searchInput ? searchInput.value : "";
        let visibleCount = 0;

        for (const button of filterButtons) {
            const isActive = button.dataset.boardFilter === boardViewState.filter;
            button.classList.toggle("active", isActive);
            button.setAttribute("aria-pressed", String(isActive));
        }

        for (const row of rows) {
            const category = row.dataset.category ?? "";
            const matchesCategory = boardViewState.filter === "all" || category === boardViewState.filter;
            const searchHaystack = (row.dataset.search ?? row.textContent ?? "").toLowerCase();
            const matchesQuery = query === "" || searchHaystack.includes(query);
            const isVisible = matchesCategory && matchesQuery;

            row.hidden = !isVisible;

            if (isVisible) {
                visibleCount++;
            }
        }

        if (emptyNotice) {
            emptyNotice.hidden = visibleCount > 0;
        }
        if (resultCount) {
            resultCount.textContent = `${visibleCount} of ${rows.length} projects`;
        }
    };

    for (const button of filterButtons) {
        button.addEventListener("click", () => {
            boardViewState.filter = button.dataset.boardFilter ?? "all";
            applyFilter();
        });
    }

    if (searchInput) {
        searchInput.addEventListener("input", applyFilter);
        searchInput.addEventListener("keydown", (event) => {
            if (event.key === "Escape" && searchInput.value !== "") {
                searchInput.value = "";
                applyFilter();
            }
        });
    }

    if (sortSelect) {
        sortSelect.addEventListener("change", applySort);
    }

    applySort();
    applyFilter();
}

// keeps output first and turns command, environment, and files into tabs only when JavaScript is available
function wireStepDiagnosticTabs(root) {
    for (const container of root.querySelectorAll("[data-step-tabs]")) {
        const tabList = container.querySelector("[data-step-tablist]");

        if (!tabList) {
            continue;
        }

        const key = container.dataset.stepTabs;
        const buttons = [...tabList.querySelectorAll("[data-step-tab]")];
        const panels = [...container.querySelectorAll(":scope > [data-step-panel]")];
        const storedName = stepTabViewState.get(key) ?? "output";
        const selectedName = buttons.some((button) => button.dataset.stepTab === storedName) ? storedName : "output";

        const activate = (name, shouldRemember) => {
            for (const button of buttons) {
                button.setAttribute("aria-selected", String(button.dataset.stepTab === name));
            }
            for (const panel of panels) {
                panel.hidden = panel.dataset.stepPanel !== name;
            }
            if (shouldRemember) {
                stepTabViewState.set(key, name);
            }
        };

        for (const button of buttons) {
            button.addEventListener("click", () => activate(button.dataset.stepTab, true));
        }

        tabList.hidden = false;
        activate(selectedName, false);
    }
}

// wires Overview | README sub-tabs on entity detail pages and Graph/Steps | README tabs on multi-card pages
function wireEntityTabs(root) {
    for (const container of root.querySelectorAll("[data-entity-tabs]")) {
        const tabList = container.querySelector("[data-entity-tablist]");

        if (!tabList) {
            continue;
        }

        const key = container.dataset.entityTabs;
        const tabs = [...tabList.querySelectorAll("[data-entity-tab]")];
        const panels = [...container.querySelectorAll(":scope > [data-entity-panel]")];

        if (tabs.length === 0 || panels.length === 0) {
            continue;
        }

        const serverSelected = tabs.find((tab) => tab.getAttribute("aria-selected") === "true")?.dataset.entityTab
            ?? "overview";
        const storedName = entityTabViewState.get(key);
        const initialName = storedName && tabs.some((tab) => tab.dataset.entityTab === storedName)
            ? storedName
            : serverSelected;

        const activate = (name, shouldUpdateHistory) => {
            for (const tab of tabs) {
                const isSelected = tab.dataset.entityTab === name;
                tab.classList.toggle("is-active", isSelected);
                tab.setAttribute("aria-selected", String(isSelected));
            }

            for (const panel of panels) {
                panel.hidden = panel.dataset.entityPanel !== name;
            }

            entityTabViewState.set(key, name);

            if (shouldUpdateHistory && tabs.some((tab) => tab.tagName.toLowerCase() === "a")) {
                const nextUrl = new URL(window.location.href);

                if (name === "readme") {
                    nextUrl.searchParams.set("tab", "readme");
                }
                else {
                    nextUrl.searchParams.delete("tab");
                }

                window.history.replaceState(null, "", `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
            }
        };

        for (const tab of tabs) {
            tab.addEventListener("click", (event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
                    return;
                }

                event.preventDefault();
                activate(tab.dataset.entityTab, true);
            });
        }

        activate(initialName, false);
    }
}

// wires all enhancements within a root container
function wireWithin(root) {
    localizeTimes(root);
    submitFiltersOnChange(root);
    wireTableFilters(root);
    wireRoleCheckboxFilter(root);
    wireCopyButtons(root);
    wireInlineConfirm(root);
    wireFileFill(root);
    wireConditionalSections(root);
    wireOidcWorkbench(root);
    wireApiKeyWorkbench(root);
    wireReleaseBoard(root);
    wireStepDiagnosticTabs(root);
    wireEntityTabs(root);
}

// fetches the page again and puts its main part in place of the one shown, while the page has something running
async function refresh() {
    const response = await fetch(location.href, { headers: { Accept: "text/html" } });

    if (response.ok) {
        const next = new DOMParser().parseFromString(await response.text(), "text/html");
        const main = document.getElementById("main");
        const open = openKeys(main);

        main.replaceChildren(...next.getElementById("main").childNodes);

        for (const element of main.querySelectorAll("details[data-key]")) {
            element.open = open.has(element.dataset.key) || element.open;
        }

        wireWithin(main);

        if (next.body.dataset.live === "true") {
            setTimeout(refresh, refreshMilliseconds);
        }
    }
}

// shows or hides form sections based on the current values of [data-toggle-group] controls
function wireConditionalSections(root) {
    const controls = [...root.querySelectorAll("[data-toggle-group]")];

    if (controls.length === 0) {
        return;
    }

    const apply = () => {
        const values = new Map();

        for (const control of controls) {
            values.set(control.dataset.toggleGroup, control.value);
        }

        for (const element of root.querySelectorAll("*")) {
            let hasCondition = false;
            let visible = true;

            for (const attr of element.attributes) {
                if (attr.name.startsWith("data-when-")) {
                    hasCondition = true;
                    const group = attr.name.slice("data-when-".length);
                    const allowed = attr.value.split(/\s+/).filter((part) => part !== "");

                    if (!allowed.includes(values.get(group) ?? "")) {
                        visible = false;
                    }
                }
            }

            if (hasCondition) {
                element.hidden = !visible;
            }
        }

        // disable inputs inside hidden sections so browser validation and submission only use visible fields
        for (const field of root.querySelectorAll("form input, form select, form textarea")) {
            if (field.closest(
                "[data-when-repo-type], [data-when-git-auth], [data-when-credential-kind], [data-when-rule-permission]",
            )) {
                field.disabled = Boolean(field.closest("[hidden]"));
            }
        }
    };

    for (const control of controls) {
        control.addEventListener("change", apply);
    }

    for (const synced of root.querySelectorAll("[data-sync-from]")) {
        const source = document.getElementById(synced.dataset.syncFrom);

        if (source) {
            source.addEventListener("input", () => {
                synced.value = source.value;
            });
        }
    }

    apply();
}

// fills a text area with the text of a file that was chosen
function wireFileFill(root) {
    for (const input of root.querySelectorAll("input[type=file][data-fill-from-file]")) {
        input.addEventListener("change", async () => {
            const area = input.form.elements[input.dataset.fillFromFile];
            const file = input.files[0];

            if (area && file) {
                area.value = await file.text();
            }
        });
    }
}

wireThemeToggle();
wireRailToggle();
wireSidebarJump();
wireMenuToggle();
wireWithin(document);

if (document.body.dataset.live === "true") {
    setTimeout(refresh, refreshMilliseconds);
}
