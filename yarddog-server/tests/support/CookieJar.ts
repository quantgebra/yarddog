// =====================================================================================================================
// what a browser remembers between requests: the cookies that a server set, which it sends back, and nothing else
export class CookieJar {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the cookies by name
    private readonly cookies: Map<string, string> = new Map();

    // -----------------------------------------------------------------------------------------------------------------
    // remembers the cookies that a response sets, and forgets the ones it clears
    public remember(response: Response): void {
        for (const header of response.headers.getSetCookie()) {
            const [pair] = header.split(";");
            const [name, ...rest] = (pair ?? "").split("=");
            const value: string = rest.join("=");

            if (value === "" || /expires=thu, 01 jan 1970/i.test(header)) {
                this.cookies.delete(String(name));
            }
            else {
                this.cookies.set(String(name), value);
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the Cookie header to send, an empty one when there is no cookie
    public header(): Record<string, string> {
        const result: Record<string, string> = {};
        const pairs: string[] = [...this.cookies].map(([name, value]) => `${name}=${value}`);

        if (pairs.length > 0) {
            result.cookie = pairs.join("; ");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the value of a cookie, undefined when there is none
    public get(name: string): string | undefined {
        return this.cookies.get(name);
    }
}
