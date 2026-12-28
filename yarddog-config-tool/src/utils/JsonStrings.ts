// =====================================================================================================================
// where a string value is in the text of a json document, and the keys and array positions that lead to it
export type JsonStringPlace = {
    // the key of each object and the position in each array on the way from the document to the string
    path: (string | number)[];
    // the string, with its quotes, begins at start and ends before end
    start: number;
    end: number;
    // the string without its quotes and escapes
    value: string;
};

// =====================================================================================================================
// finds every string value of a json document by walking over its text, so that a tool can change one of them in place
// and leave all the rest of the file exactly as it was written: its layout, its order and its line endings. Keys are
// not string values.
export class JsonStrings {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // the string values of a json document, in the order they appear; text that is not json is an error
    public static find(text: string): JsonStringPlace[] {
        const result: JsonStringPlace[] = [];
        const walker: JsonStrings = new JsonStrings(text, result);

        walker.skipWhitespace();
        walker.readValue([]);
        walker.skipWhitespace();

        if (walker.index !== text.length) {
            throw new Error(`unexpected text at position ${walker.index}.`);
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the document being walked
    private readonly text: string;
    // where the strings found so far are
    private readonly places: JsonStringPlace[];
    // the position the walk has reached
    private index: number = 0;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(text: string, places: JsonStringPlace[]) {
        this.text = text;
        this.places = places;
    }

    // -----------------------------------------------------------------------------------------------------------------
    private skipWhitespace(): void {
        while (this.index < this.text.length && /\s/.test(this.text.charAt(this.index))) {
            this.index++;
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the string that begins at the walk's position and moves past it; the string is checked by the json parser
    private readString(): JsonStringPlace {
        const start: number = this.index;

        this.index++;

        while (this.index < this.text.length && this.text.charAt(this.index) !== "\"") {
            if (this.text.charAt(this.index) === "\\") {
                this.index++;
            }

            this.index++;
        }

        if (this.index >= this.text.length) {
            throw new Error(`a string that begins at position ${start} does not end.`);
        }

        this.index++;

        return {
            path: [],
            start,
            end: this.index,
            value: JSON.parse(this.text.slice(start, this.index)) as string,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the object that begins at the walk's position, a key and a value at a time
    private readObject(path: (string | number)[]): void {
        this.index++;
        this.skipWhitespace();

        while (this.text.charAt(this.index) !== "}") {
            const key: JsonStringPlace = this.readString();

            this.skipWhitespace();
            this.expect(":");
            this.skipWhitespace();
            this.readValue([...path, key.value]);
            this.skipWhitespace();

            if (this.text.charAt(this.index) === ",") {
                this.index++;
                this.skipWhitespace();
            }
        }

        this.index++;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the array that begins at the walk's position, a value at a time
    private readArray(path: (string | number)[]): void {
        let position: number = 0;

        this.index++;
        this.skipWhitespace();

        while (this.text.charAt(this.index) !== "]") {
            this.readValue([...path, position]);
            position++;
            this.skipWhitespace();

            if (this.text.charAt(this.index) === ",") {
                this.index++;
                this.skipWhitespace();
            }
        }

        this.index++;
    }

    // -----------------------------------------------------------------------------------------------------------------
    private expect(character: string): void {
        if (this.text.charAt(this.index) !== character) {
            throw new Error(`expected "${character}" at position ${this.index}.`);
        }

        this.index++;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the value that begins at the walk's position: a string is noted, an object or an array is walked into, and
    // anything else, a number or true or false or null, is stepped over
    private readValue(path: (string | number)[]): void {
        const character: string = this.text.charAt(this.index);

        if (character === "\"") {
            const place: JsonStringPlace = this.readString();

            this.places.push({
                ...place,
                path,
            });
        }
        else if (character === "{") {
            this.readObject(path);
        }
        else if (character === "[") {
            this.readArray(path);
        }
        else if (character === "") {
            throw new Error("the text ends where a value was expected.");
        }
        else {
            while (this.index < this.text.length && !/[\s,\]}]/.test(this.text.charAt(this.index))) {
                this.index++;
            }
        }
    }
}
