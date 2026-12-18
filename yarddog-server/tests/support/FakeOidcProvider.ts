import * as crypto from "node:crypto";
import * as http from "node:http";
import type { AddressInfo } from "node:net";

// =====================================================================================================================
// the client secret that the made-up provider knows the server by, which the servers of the tests keep for each of
// their providers
export const FAKE_CLIENT_SECRET: string = "a-secret-for-the-test";

// =====================================================================================================================
// what the fake provider is asked for when a person logs in
type AuthorizeRequest = {
    nonce: string;
    challenge: string;
    redirectUri: string;
    claims: Record<string, unknown>;
};

// =====================================================================================================================
// an OIDC provider that runs on this machine for tests: it publishes a discovery document and its keys, lets whoever
// comes to its login page in at once as the person that the test set up, and trades the code for a real, signed ID
// token. The server being tested cannot tell it from a provider that is somewhere else, so the real checks of tokens
// run.
export class FakeOidcProvider {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the claims that the next person to log in is given, besides sub, iss, aud, exp, iat and nonce
    public nextClaims: Record<string, unknown> = {
        sub: "person-1",
        preferred_username: "alice",
        name: "Alice Example",
        email: "alice@example.test",
        groups: [],
    };
    // when set, the ID token is issued for another audience, which a server must refuse
    public audience: string | null = null;
    // when set, the ID token is signed with a key that the provider does not publish, as by someone who forged it,
    // which a server must refuse
    public isSignedByForger: boolean = false;
    // the id and the secret that the server is known to the provider by
    public readonly clientId: string = "yarddog-test";
    public readonly clientSecret: string = FAKE_CLIENT_SECRET;
    // the keys that tokens are signed with
    private readonly privateKey: crypto.KeyObject;
    private readonly publicKey: crypto.KeyObject;
    // a key of someone else's, which tokens are signed with when isSignedByForger is set
    private readonly forgerKey: crypto.KeyObject;
    // the codes that were handed out, waiting to be traded for tokens
    private readonly codes: Map<string, AuthorizeRequest> = new Map();
    // the node server
    private readonly server: http.Server = http.createServer((request, response) => this.answer(request, response));

    // -----------------------------------------------------------------------------------------------------------------
    constructor() {
        const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });

        this.privateKey = privateKey;
        this.publicKey = publicKey;
        this.forgerKey = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // starts listening on a port the system chooses
    public async start(): Promise<void> {
        await new Promise<void>((resolve) => {
            this.server.listen(0, "127.0.0.1", resolve);
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async stop(): Promise<void> {
        await new Promise<void>((resolve) => {
            this.server.close(() => resolve());
            this.server.closeAllConnections();
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the issuer of the provider, which is its address
    public issuer(): string {
        return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // answers a request
    private answer(request: http.IncomingMessage, response: http.ServerResponse): void {
        const url: URL = new URL(request.url ?? "/", this.issuer());
        const send: (status: number, body: object, headers?: Record<string, string>) => void =
            (status: number, body: object, headers: Record<string, string> = {}) => {
                response.writeHead(status, {
                    "content-type": "application/json",
                    ...headers,
                });
                response.end(JSON.stringify(body));
            };

        if (url.pathname === "/.well-known/openid-configuration") {
            send(200, this.discovery());
        }
        else if (url.pathname === "/jwks") {
            send(200, {
                keys: [
                    {
                        ...this.publicKey.export({ format: "jwk" }),
                        kid: "test-key",
                        use: "sig",
                        alg: "RS256",
                    },
                ],
            });
        }
        else if (url.pathname === "/authorize") {
            const code: string = crypto.randomBytes(16).toString("hex");
            const redirectUri: string = url.searchParams.get("redirect_uri") ?? "";

            this.codes.set(code, {
                nonce: url.searchParams.get("nonce") ?? "",
                challenge: url.searchParams.get("code_challenge") ?? "",
                redirectUri,
                claims: this.nextClaims,
            });
            const state: string = url.searchParams.get("state") ?? "";

            response.writeHead(302, { location: `${redirectUri}?code=${code}&state=${state}` });
            response.end();
        }
        else if (url.pathname === "/token" && request.method === "POST") {
            let body: string = "";

            request.on("data", (chunk) => {
                body += String(chunk);
            });
            request.on("end", () => {
                const answer: { status: number; body: object } = this.token(new URLSearchParams(body));

                send(answer.status, answer.body, { "cache-control": "no-store" });
            });
        }
        else {
            send(404, { error: "not_found" });
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    private discovery(): object {
        return {
            issuer: this.issuer(),
            authorization_endpoint: `${this.issuer()}/authorize`,
            token_endpoint: `${this.issuer()}/token`,
            jwks_uri: `${this.issuer()}/jwks`,
            end_session_endpoint: `${this.issuer()}/logout`,
            response_types_supported: ["code"],
            subject_types_supported: ["public"],
            id_token_signing_alg_values_supported: ["RS256"],
            token_endpoint_auth_methods_supported: ["client_secret_post"],
            code_challenge_methods_supported: ["S256"],
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // trades a code for tokens, after checking the proof key of the one who asks
    private token(form: URLSearchParams): { status: number; body: object } {
        let result: { status: number; body: object } = {
            status: 400,
            body: { error: "invalid_grant" },
        };
        const request: AuthorizeRequest | undefined = this.codes.get(form.get("code") ?? "");
        const verifier: string = form.get("code_verifier") ?? "";
        const challenge: string = crypto.createHash("sha256").update(verifier).digest("base64url");

        const isKnownRequest: boolean = request !== undefined && request.challenge === challenge;

        if (isKnownRequest && request !== undefined && form.get("client_secret") === this.clientSecret) {
            const now: number = Math.floor(Date.now() / 1000);

            this.codes.delete(form.get("code") ?? "");
            result = {
                status: 200,
                body: {
                    access_token: crypto.randomBytes(16).toString("hex"),
                    token_type: "Bearer",
                    expires_in: 3600,
                    id_token: this.sign({
                        iss: this.issuer(),
                        aud: this.audience ?? this.clientId,
                        iat: now,
                        exp: now + 3600,
                        nonce: request.nonce,
                        ...request.claims,
                    }),
                },
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // a signed token with the given claims, under the same key id whichever key signs it
    private sign(claims: Record<string, unknown>): string {
        const encode: (value: object) => string =
            (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
        const input: string = `${encode({ alg: "RS256", kid: "test-key", typ: "JWT" })}.${encode(claims)}`;
        const key: crypto.KeyObject = this.isSignedByForger ? this.forgerKey : this.privateKey;
        const signature: string = crypto.sign("RSA-SHA256", Buffer.from(input), key).toString("base64url");

        return `${input}.${signature}`;
    }
}
