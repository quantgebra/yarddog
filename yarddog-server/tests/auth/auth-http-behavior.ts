import { test } from "vitest";
import * as assert from "node:assert/strict";
import { RoleRecord } from "@quantgebra/barnowl-rbac/RoleRecord.js";
import * as authServersModule from "../support/AuthServers.ts";
import type { AuthenticatedServer } from "../support/AuthServers.ts";
import type { Answer } from "../support/TestBrowser.ts";
import { TestBrowser } from "../support/TestBrowser.ts";

const PASSWORD: string = "correct horse battery staple";

// =====================================================================================================================
// the form that invites a person, as the Users page submits it
function inviteForm(token: string, username: string, roleNames: string = ""): Record<string, string> {
    return {
        _csrf: token,
        username,
        displayName: "",
        roleNames,
    };
}

// =====================================================================================================================
// the form that chooses a password
function passwordForm(password: string, confirm: string): Record<string, string> {
    return {
        password,
        confirm,
    };
}

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const server: AuthenticatedServer = await authServersModule.startAuthenticatedServer({
    });

    try {
        await authServersModule.createLocalUser(server, "root", ["administrators"], PASSWORD);
        await authServersModule.createLocalUser(server, "viewer", ["global-viewers"], PASSWORD);
        await authServersModule.createLocalUser(server, "reader", ["global-viewers"], PASSWORD);
        await authServersModule.createLocalUser(server, "nogroup", [], PASSWORD);

        await nobodyGetsInWithoutLoggingIn(server);
        await loggingInSetsACookieThatCannotBeReadByScripts(server);
        await wrongLoginsAreRefusedAndThrottled(server);
        await formsMustComeFromThePagesOfTheServer(server);
        await whatPeopleSeeDependsOnTheirGroups(server);
        await administratorsInviteAndManageUsers(server);
        await accountPageChangesThePassword(server);
        await onlyPathsOfTheServerAreWhereLoginLeads(server);
        await behindAProxyTheAddressThatItGivesIsTheOneThatCounts(server);
    }
    finally {
        await server.stop();
    }

    console.log("All auth http scenarios passed.");
}

// =====================================================================================================================
async function nobodyGetsInWithoutLoggingIn(server: AuthenticatedServer): Promise<void> {
    console.log("1. without a login pages lead to the login page, the api answers 401, and little is public");

    const browser: TestBrowser = new TestBrowser(server.baseUrl);
    const page: Answer = await browser.get("/deployments?status=failure");
    const api: Answer = await browser.get("/api/deployments");
    const apiChange: Answer = await browser.request("POST", "/api/deployments", {});
    const login: Answer = await browser.get("/login");

    assert.equal(page.status, 303);
    assert.equal(page.location, "/login?next=%2Fdeployments%3Fstatus%3Dfailure");
    assert.equal((await browser.get("/")).status, 303);
    assert.equal(api.status, 401);
    assert.deepEqual(JSON.parse(api.text), { error: "unauthenticated" });
    assert.equal(apiChange.status, 401);
    assert.equal((await browser.get("/api/health")).status, 200);
    assert.equal((await browser.get("/style.css")).status, 200);
    assert.equal((await browser.get("/live.js")).status, 200);
    assert.equal(login.status, 200);
    assert.match(login.text, /<form method="post" action="\/login">/);
    assert.doesNotMatch(login.text, /Sign in with/);
    assert.equal((await browser.get("/invite/not-a-real-link")).status, 200);
    assert.match((await browser.get("/invite/not-a-real-link")).text, /This link cannot be used/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function loggingInSetsACookieThatCannotBeReadByScripts(server: AuthenticatedServer): Promise<void> {
    console.log("2. logging in sets a cookie that scripts cannot read and other sites cannot send, and leads on");

    const response: Response = await fetch(`${server.baseUrl}/login`, {
        method: "POST",
        redirect: "manual",
        headers: {
            origin: server.baseUrl,
            "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
            username: "root",
            password: PASSWORD,
            next: "/projects",
        }),
    });
    const cookie: string = response.headers.get("set-cookie") ?? "";

    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "/projects");
    assert.match(cookie, /^yarddog_session=[A-Za-z0-9_-]{43};/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.match(cookie, /Max-Age=(?:2879\d|28800);/);
    assert.match(cookie, /Secure/);

    const browser: TestBrowser = new TestBrowser(server.baseUrl);

    assert.equal((await browser.login("Root", PASSWORD)).status, 303);

    const page: Answer = await browser.get("/deployments");
    const api: Answer = await browser.get("/api/projects");

    assert.equal(page.status, 200);
    assert.match(page.text, /<a href="\/account">root<\/a>/);
    assert.match(page.text, /<a href="\/admin\/users">Users<\/a>/);
    assert.match(page.text, /<button class="link">Log out<\/button>/);

    // a login cookie is not an api credential, even when it is valid
    assert.equal(api.status, 401);
    assert.deepEqual(JSON.parse(api.text), { error: "unauthenticated" });

    // somebody who is logged in is sent on instead of shown the login page
    assert.equal((await browser.get("/login?next=/targets")).location, "/targets");
    console.log("PASS\n");
}

// =====================================================================================================================
async function wrongLoginsAreRefusedAndThrottled(server: AuthenticatedServer): Promise<void> {
    console.log("3. a wrong password shows the login page again with one message, and too many of them are locked out");

    const browser: TestBrowser = new TestBrowser(server.baseUrl);
    const wrongAnswer: Answer = await browser.login("viewer", "not the password at all");
    const unknownAnswer: Answer = await browser.login("nobody-here", "not the password at all");

    assert.equal(wrongAnswer.status, 401);
    assert.match(wrongAnswer.text, /The user name or the password is not right\./);
    assert.equal(unknownAnswer.status, 401);
    assert.match(unknownAnswer.text, /The user name or the password is not right\./);
    assert.equal(browser.jar.get("yarddog_session"), undefined);

    let lastAnswer: Answer = wrongAnswer;

    for (let attempt = 0; attempt < 4; attempt++) {
        lastAnswer = await browser.login("viewer", "not the password at all");
    }

    // the fifth wrong password is answered as the others were, and locks the name, so that the next try is refused,
    // even with the right password
    assert.equal(lastAnswer.status, 401);

    const lockedAnswer: Answer = await browser.login("viewer", PASSWORD);

    assert.equal(lockedAnswer.status, 429);
    assert.match(lockedAnswer.text, /Too many attempts/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function formsMustComeFromThePagesOfTheServer(server: AuthenticatedServer): Promise<void> {
    console.log("4. a form needs the secret of the login and the server's own origin, and logging out ends the login");

    const browser: TestBrowser = new TestBrowser(server.baseUrl);

    await browser.login("root", PASSWORD);

    const token: string = await browser.csrfToken();

    assert.ok(token.length >= 43);

    // another site making the browser submit a form carries the cookie but neither the secret nor the origin
    assert.equal((await browser.post("/logout", {})).status, 403);
    assert.equal((await browser.post("/logout", { _csrf: "wrong" })).status, 403);
    assert.equal((await browser.post("/logout", { _csrf: token }, { origin: "https://evil.example" })).status, 403);
    assert.equal((await browser.get("/deployments")).status, 200);

    // a login form from another site is refused too, which would log the person in as someone else
    const forgedAnswer: Answer = await new TestBrowser(server.baseUrl).post(
        "/login",
        {
            username: "root",
            password: PASSWORD,
        },
        { origin: "https://evil.example" },
    );

    assert.equal(forgedAnswer.status, 403);

    const loggedOut: Answer = await browser.post("/logout", { _csrf: token });

    assert.equal(loggedOut.status, 303);
    assert.equal(loggedOut.location, "/login");
    assert.equal(browser.jar.get("yarddog_session"), undefined);
    assert.equal((await browser.get("/deployments")).status, 303);
    console.log("PASS\n");
}

// =====================================================================================================================
async function whatPeopleSeeDependsOnTheirGroups(server: AuthenticatedServer): Promise<void> {
    console.log("5. someone in no role sees nothing, a viewer all but the users, an administrator the users too");

    const none: TestBrowser = new TestBrowser(server.baseUrl);
    const viewer: TestBrowser = new TestBrowser(server.baseUrl);
    const admin: TestBrowser = new TestBrowser(server.baseUrl);

    assert.equal((await none.login("nogroup", PASSWORD)).status, 303);

    const emptyAnswer: Answer = await none.get("/deployments");
    const emptyApi: Answer = await none.get("/api/deployments");

    assert.equal(emptyAnswer.status, 403);
    assert.match(emptyAnswer.text, /not allowed to see anything yet/);
    assert.equal(emptyApi.status, 401);
    assert.deepEqual(JSON.parse(emptyApi.text), { error: "unauthenticated" });

    assert.equal((await viewer.login("reader", PASSWORD)).status, 303);
    assert.equal((await viewer.get("/deployments")).status, 200);
    assert.equal((await viewer.get("/admin/users")).status, 403);
    assert.doesNotMatch((await viewer.get("/deployments")).text, /admin\/users/);
    assert.equal((await viewer.get("/api/deployments")).status, 401);

    assert.equal((await admin.login("root", PASSWORD)).status, 303);
    assert.equal((await admin.get("/admin/users")).status, 200);
    console.log("PASS\n");
}

// =====================================================================================================================
async function administratorsInviteAndManageUsers(server: AuthenticatedServer): Promise<void> {
    console.log("6. an administrator invites a person, who chooses a password; roles and disabling apply at once");

    const admin: TestBrowser = new TestBrowser(server.baseUrl);

    await admin.login("root", PASSWORD);

    const token: string = await admin.csrfToken("/admin/users");
    const invitedAnswer: Answer = await admin.post("/admin/users/invite", {
        _csrf: token,
        username: "newcomer",
        displayName: "New Comer",
        roleNames: "global-viewers, global-deployers",
    });
    const link: string = /\/invite\/([A-Za-z0-9_-]{43})/.exec(invitedAnswer.text)?.[1] ?? "";

    assert.equal(invitedAnswer.status, 200);
    assert.ok(link.length > 0);
    assert.match(invitedAnswer.text, /Give this link to newcomer/);
    assert.match(invitedAnswer.text, /waiting for the password/);

    // the invitation is refused for a name that is taken and for a name that is not allowed
    const takenAnswer: Answer = await admin.post("/admin/users/invite", inviteForm(token, "root"));
    const badName: Answer = await admin.post("/admin/users/invite", inviteForm(token, "X"));

    assert.match(takenAnswer.text, /already an account named/);
    assert.match(badName.text, /A user name is 2 to 254 characters, such as an email address/);

    // the person opens the link, without a login, and chooses a password
    const person: TestBrowser = new TestBrowser(server.baseUrl);
    const page: Answer = await person.get(`/invite/${link}`);

    assert.match(page.text, /Welcome, New Comer/);

    const mismatch: Answer = await person.post(`/invite/${link}`, passwordForm(PASSWORD, "something else"));
    const tooShort: Answer = await person.post(`/invite/${link}`, passwordForm("short", "short"));

    assert.match(mismatch.text, /two passwords are not the same/);
    assert.match(tooShort.text, /at least 12 characters/);

    const acceptedAnswer: Answer = await person.post(`/invite/${link}`, passwordForm(PASSWORD, PASSWORD));

    assert.equal(acceptedAnswer.status, 303);
    assert.equal((await person.get("/deployments")).status, 200);
    assert.match((await person.get("/account")).text, /newcomer/);
    assert.match((await person.get(`/invite/${link}`)).text, /This link cannot be used/);

    // the administrator changes the roles, and disables the account, which ends the login at once
    const users: Answer = await admin.get("/admin/users");
    const row: string = users.text.split("<tr>").find((part) => part.includes("New Comer")) ?? "";
    const idOfNewcomer: string = /\/admin\/users\/([0-9a-f-]{36})\/roles/.exec(row)?.[1] ?? "";

    assert.ok(idOfNewcomer.length === 36);
    const regroupedAnswer: Answer = await admin.post(
        `/admin/users/${idOfNewcomer}/roles`,
        {
            _csrf: token,
            roleNames: "administrators",
        },
    );

    assert.equal(regroupedAnswer.status, 200);
    assert.equal((await person.get("/admin/users")).status, 200);
    assert.equal((await admin.post(`/admin/users/${idOfNewcomer}/disable`, { _csrf: token })).status, 200);
    assert.equal((await person.get("/deployments")).status, 303);
    assert.equal((await new TestBrowser(server.baseUrl).login("newcomer", PASSWORD)).status, 401);

    // a link to choose a new password is made for an account, and shown once
    assert.equal((await admin.post(`/admin/users/${idOfNewcomer}/enable`, { _csrf: token })).status, 200);

    const reset: Answer = await admin.post(`/admin/users/${idOfNewcomer}/reset`, { _csrf: token });

    assert.match(reset.text, /Give this link to the person/);
    assert.match(reset.text, /\/invite\/[A-Za-z0-9_-]{43}/);

    // someone who is not an administrator is refused all of it
    const stranger: TestBrowser = new TestBrowser(server.baseUrl);

    await authServersModule.createLocalUser(server, "plain", ["global-viewers"], PASSWORD);
    await stranger.login("plain", PASSWORD);

    const strangerToken: string = await stranger.csrfToken("/account");

    const sneakyAnswer: Answer = await stranger.post(
        "/admin/users/invite",
        inviteForm(strangerToken, "sneaky", "administrators"),
    );
    const promote: Answer = await stranger.post(
        `/admin/users/${idOfNewcomer}/roles`,
        {
            _csrf: strangerToken,
            roleNames: "x",
        },
    );

    assert.equal(sneakyAnswer.status, 403);
    assert.equal(promote.status, 403);
    console.log("PASS\n");
}

// =====================================================================================================================
async function accountPageChangesThePassword(server: AuthenticatedServer): Promise<void> {
    console.log("7. the account page shows who is logged in and changes the password of an account of the server");

    await authServersModule.createLocalUser(server, "changer", ["global-viewers"], PASSWORD);

    const browser: TestBrowser = new TestBrowser(server.baseUrl);

    await browser.login("changer", PASSWORD);

    const token: string = await browser.csrfToken("/account");
    const page: Answer = await browser.get("/account");

    assert.match(page.text, /<dd>changer<\/dd>/);
    assert.match(page.text, /global-viewers/);

    const change: (currentPassword: string, confirm: string) => Promise<Answer> = async (
        currentPassword: string,
        confirm: string,
    ) =>
        browser.post(
            "/account/password",
            {
                _csrf: token,
                current: currentPassword,
                password: "a new long password",
                confirm,
            },
        );

    assert.match((await change("wrong password", "a new long password")).text, /present password is not right/);
    assert.match((await change(PASSWORD, "different")).text, /two passwords are not the same/);

    const changedAnswer: Answer = await change(PASSWORD, "a new long password");

    assert.match(changedAnswer.text, /The password was changed/);
    assert.equal((await new TestBrowser(server.baseUrl).login("changer", PASSWORD)).status, 401);
    assert.equal((await new TestBrowser(server.baseUrl).login("changer", "a new long password")).status, 303);
    console.log("PASS\n");
}

// =====================================================================================================================
async function onlyPathsOfTheServerAreWhereLoginLeads(server: AuthenticatedServer): Promise<void> {
    console.log("8. after logging in a person is only sent to a path of this server, never to another site");

    const login: (nextPath: string) => Promise<Answer> = async (nextPath: string) =>
        new TestBrowser(server.baseUrl).post(
            "/login",
            {
                username: "root",
                password: PASSWORD,
                next: nextPath,
            },
        );

    assert.equal((await login("/projects")).location, "/projects");
    assert.equal((await login("//evil.example/steal")).location, "/");
    assert.equal((await login("https://evil.example")).location, "/");
    assert.equal((await login("/\\evil.example")).location, "/");
    console.log("PASS\n");
}

// =====================================================================================================================
async function behindAProxyTheAddressThatItGivesIsTheOneThatCounts(untrustedServer: AuthenticatedServer): Promise<void> {
    console.log("9. behind a trusted proxy, forwarded host/proto make links and origin checks; untrusted proxies cannot");

    const proxiedHeaders: Record<string, string> = {
        origin: "https://deploy.example.test",
        "x-forwarded-proto": "https",
        "x-forwarded-host": "deploy.example.test",
    };

    // when trustProxy is false, spoofed X-Forwarded-Host / X-Forwarded-Proto headers are ignored
    const spoofedOnUntrusted: Response = await fetch(`${untrustedServer.baseUrl}/login`, {
        method: "POST",
        redirect: "manual",
        headers: {
            ...proxiedHeaders,
            "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
            username: "root",
            password: PASSWORD,
        }),
    });

    assert.equal(spoofedOnUntrusted.status, 403);

    const proxiedServer: AuthenticatedServer = await authServersModule.startAuthenticatedServer({
        trustProxy: 1,
    });

    try {
        await authServersModule.createLocalUser(
            proxiedServer,
            "root",
            [RoleRecord.ADMINISTRATORS],
            PASSWORD,
        );

        const loggedIn: Response = await fetch(`${proxiedServer.baseUrl}/login`, {
            method: "POST",
            redirect: "manual",
            headers: {
                ...proxiedHeaders,
                "content-type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
                username: "root",
                password: PASSWORD,
            }),
        });

        // a login carries a Secure cookie
        assert.equal(loggedIn.status, 303);
        assert.match(loggedIn.headers.get("set-cookie") ?? "", /Secure/);

        // an invitation is a link at the address that the administrator reached the server at through the trusted proxy
        const admin: TestBrowser = new TestBrowser(proxiedServer.baseUrl);

        await admin.login("root", PASSWORD);

        const token: string = await admin.csrfToken("/admin/users");
        const invitedAnswer: Answer = await admin.post(
            "/admin/users/invite",
            inviteForm(token, "proxied"),
            proxiedHeaders,
        );

        assert.equal(invitedAnswer.status, 200);
        assert.match(invitedAnswer.text, /https:\/\/deploy\.example\.test\/invite\/[A-Za-z0-9_-]{43}/);

        // without the proxy's word for it, a form from that address comes from another site, and is refused
        const forgedAnswer: Answer = await admin.post(
            "/admin/users/invite",
            inviteForm(token, "forged"),
            { origin: "https://deploy.example.test" },
        );

        assert.equal(forgedAnswer.status, 403);
    }
    finally {
        await proxiedServer.stop();
    }

    // when isInsecureHttpAllowed is explicitly enabled for local plain-HTTP development, Secure is omitted
    const localHttpServer: AuthenticatedServer = await authServersModule.startAuthenticatedServer({
        isInsecureHttpAllowed: true,
    });

    try {
        await authServersModule.createLocalUser(
            localHttpServer,
            "root",
            [RoleRecord.ADMINISTRATORS],
            PASSWORD,
        );

        const localLogin: Response = await fetch(`${localHttpServer.baseUrl}/login`, {
            method: "POST",
            redirect: "manual",
            headers: {
                origin: localHttpServer.baseUrl,
                "content-type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
                username: "root",
                password: PASSWORD,
            }),
        });

        assert.equal(localLogin.status, 303);
        assert.doesNotMatch(localLogin.headers.get("set-cookie") ?? "", /Secure/);
    }
    finally {
        await localHttpServer.stop();
    }

    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
