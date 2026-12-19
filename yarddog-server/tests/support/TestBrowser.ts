import { CookieJar } from "./CookieJar.ts";

// =====================================================================================================================
// what the api answers: the status, where the new thing is, and the json
export type JsonAnswer = {
    status: number;
    location: string | null;
    body: unknown;
};

// =====================================================================================================================
// what a request to the server answered with
export type Answer = {
    status: number;
    location: string | null;
    text: string;
};

// =====================================================================================================================
// a browser for tests: it keeps the cookies that the server sets, sends them back, never follows a redirect by itself,
// so that tests see each step, and says where its requests come from, as a browser does
export class TestBrowser {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the address of the server
    public readonly baseUrl: string;
    // the cookies of the browser
    public readonly jar: CookieJar = new CookieJar();
    // the api key to send when the test acts as a script, null for a browser without one
    private bearerToken: string | null = null;
    // the Referrer-Policy of the last HTML document received, used to serialize Origin on form POST navigations
    private lastReferrerPolicy: string = "";

    // -----------------------------------------------------------------------------------------------------------------
    constructor(baseUrl: string) {
        this.baseUrl = baseUrl;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // sends the key with subsequent requests; pages ignore it, and api calls use it instead of the cookies
    public useApiKey(token: string): void {
        this.bearerToken = token;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes a request, optionally with a form to submit and other headers; the answer is not followed
    public async request(
        method: string,
        path: string,
        form: Record<string, string | string[]> | null = null,
        headers: Record<string, string> = {},
    ): Promise<Answer> {
        const init: RequestInit = {
            method,
            redirect: "manual",
            headers: this.headersWith(headers),
        };

        if (form !== null) {
            // a field with several values, such as a list that several things are chosen in, is sent once for each
            const body: URLSearchParams = new URLSearchParams();

            for (const [name, value] of Object.entries(form)) {
                for (const item of Array.isArray(value) ? value : [value]) {
                    body.append(name, item);
                }
            }

            let serializedOrigin: string;

            if (this.lastReferrerPolicy === "no-referrer") {
                serializedOrigin = "null";
            }
            else {
                serializedOrigin = new URL(this.baseUrl).origin;
            }

            init.body = body;
            init.headers = {
                origin: serializedOrigin,
                "content-type": "application/x-www-form-urlencoded",
                ...(init.headers as Record<string, string>),
            };
        }

        const response: Response = await fetch(new URL(path, this.baseUrl), init);
        const contentType: string = response.headers.get("content-type") ?? "";

        if (contentType.includes("text/html")) {
            this.lastReferrerPolicy = (response.headers.get("referrer-policy") ?? "").trim().toLowerCase();
        }

        this.jar.remember(response);

        return {
            status: response.status,
            location: response.headers.get("location"),
            text: await response.text(),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async get(path: string): Promise<Answer> {
        return this.request("GET", path);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // submits a form
    public async post(
        path: string,
        form: Record<string, string | string[]>,
        headers: Record<string, string> = {},
    ): Promise<Answer> {
        return this.request("POST", path, form, headers);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // sends json, as a script or the api's own client would, with the credential and other headers it was given; the
    // answer is the status and the json that it carries
    public async json(
        method: string,
        path: string,
        body: unknown,
        headers: Record<string, string> = {},
    ): Promise<JsonAnswer> {
        const response: Response = await fetch(new URL(path, this.baseUrl), {
            method,
            redirect: "manual",
            headers: {
                origin: new URL(this.baseUrl).origin,
                "content-type": "application/json",
                ...this.headersWith(headers),
            },
            body: typeof body === "string" ? body : JSON.stringify(body),
        });
        const text: string = await response.text();
        let parsedBody: unknown = null;

        if (text !== "") {
            parsedBody = JSON.parse(text);
        }

        this.jar.remember(response);

        return {
            status: response.status,
            location: response.headers.get("location"),
            body: parsedBody,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the secret that forms of the login carry, read from a page that has a form
    public async csrfToken(path: string = "/account"): Promise<string> {
        const answer: Answer = await this.get(path);

        return /name="_csrf" value="([^"]+)"/.exec(answer.text)?.[1] ?? "";
    }

    // -----------------------------------------------------------------------------------------------------------------
    // logs in with the user name and password of an account of the server, which sets the cookie of the login
    public async login(username: string, password: string): Promise<Answer> {
        return this.post("/login", {
            username,
            password,
            next: "/",
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the cookies, any configured api key, and headers for one request; an explicit header wins over the configured key
    private headersWith(headers: Record<string, string>): Record<string, string> {
        let result: Record<string, string> = {
            ...this.jar.header(),
            ...headers,
        };

        if (this.bearerToken !== null) {
            result = {
                authorization: `Bearer ${this.bearerToken}`,
                ...result,
            };
        }

        return result;
    }
}
