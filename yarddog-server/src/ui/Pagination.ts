// =====================================================================================================================
// the requested page before the total number of records is known
export type PaginationInput = {
    page: number;
    pageSize: number;
};

// =====================================================================================================================
// a validated page and the slice of records it asks the database for
export type PaginationWindow = {
    page: number;
    pageSize: number;
    offset: number;
    totalCount: number;
    pageCount: number;
};

// =====================================================================================================================
// one hidden filter carried into the rows-per-page form
export type PaginationHiddenInputView = {
    name: string;
    value: string;
};

// =====================================================================================================================
// one numbered page or the gap between two page numbers
export type PaginationPageView = {
    label: string;
    url: string;
    isCurrent: boolean;
    isEllipsis: boolean;
};

// =====================================================================================================================
// one selectable number of rows per page
export type PaginationSizeView = {
    size: number;
    isSelected: boolean;
};

// =====================================================================================================================
// what the shared pagination partial renders
export type PaginationView = {
    path: string;
    pageSize: number;
    hasMultiplePages: boolean;
    firstItem: number;
    lastItem: number;
    totalCount: number;
    hasPrevious: boolean;
    previousUrl: string;
    hasNext: boolean;
    nextUrl: string;
    pages: PaginationPageView[];
    sizes: PaginationSizeView[];
    hiddenInputs: PaginationHiddenInputView[];
};

// =====================================================================================================================
// the allowed page sizes and the one used when the query does not choose another
const PAGE_SIZES: number[] = [25, 50, 100];
const DEFAULT_PAGE_SIZE: number = 25;

// =====================================================================================================================
// reads positive page values, falling back to page one and the default page size
export function paginationInputOf(pageText: string | undefined, pageSizeText: string | undefined): PaginationInput {
    const requestedPage: number | null = positiveIntegerOf(pageText);
    const requestedPageSize: number | null = positiveIntegerOf(pageSizeText);
    let pageSize: number = DEFAULT_PAGE_SIZE;

    if (requestedPageSize !== null && PAGE_SIZES.includes(requestedPageSize)) {
        pageSize = requestedPageSize;
    }

    const result: PaginationInput = {
        page: requestedPage ?? 1,
        pageSize,
    };

    return result;
}

// =====================================================================================================================
// clamps a requested page to the available records and calculates its database offset
export function paginationWindowOf(input: PaginationInput, totalCount: number): PaginationWindow {
    const pageCount: number = Math.max(1, Math.ceil(totalCount / input.pageSize));
    const page: number = Math.min(input.page, pageCount);
    const result: PaginationWindow = {
        page,
        pageSize: input.pageSize,
        offset: (page - 1) * input.pageSize,
        totalCount,
        pageCount,
    };

    return result;
}

// =====================================================================================================================
// turns validated filters into query parameters used by every pagination link
export function paginationParametersOf(filters: Record<string, string | undefined>): URLSearchParams {
    const result: URLSearchParams = new URLSearchParams();

    for (const [name, value] of Object.entries(filters)) {
        if (value !== undefined && value !== "") {
            result.set(name, value);
        }
    }

    return result;
}

// =====================================================================================================================
// builds numbered page links, previous and next links, and the rows-per-page form
export function paginationViewOf(
    window: PaginationWindow,
    path: string,
    filters: URLSearchParams,
): PaginationView {
    const hasPrevious: boolean = window.page > 1;
    const hasNext: boolean = window.page < window.pageCount;
    const firstItem: number = window.totalCount === 0 ? 0 : window.offset + 1;
    const lastItem: number = Math.min(window.offset + window.pageSize, window.totalCount);
    const pages: PaginationPageView[] = pageViewsOf(window, path, filters);
    const sizes: PaginationSizeView[] = PAGE_SIZES.map((size) => ({
        size,
        isSelected: size === window.pageSize,
    }));
    const hiddenInputs: PaginationHiddenInputView[] = [];
    const parameters: URLSearchParams = new URLSearchParams(filters);
    parameters.set("pageSize", String(window.pageSize));

    for (const [name, value] of parameters.entries()) {
        if (name !== "page" && name !== "pageSize") {
            hiddenInputs.push({
                name,
                value,
            });
        }
    }

    const result: PaginationView = {
        path,
        pageSize: window.pageSize,
        hasMultiplePages: window.pageCount > 1,
        firstItem,
        lastItem,
        totalCount: window.totalCount,
        hasPrevious,
        previousUrl: hasPrevious ? pageUrl(path, filters, window.page - 1, window.pageSize) : "",
        hasNext,
        nextUrl: hasNext ? pageUrl(path, filters, window.page + 1, window.pageSize) : "",
        pages,
        sizes,
        hiddenInputs,
    };

    return result;
}

// =====================================================================================================================
// parses a positive integer and rejects other query values
function positiveIntegerOf(text: string | undefined): number | null {
    let result: number | null = null;

    if (text !== undefined && /^[1-9][0-9]*$/.test(text)) {
        const value: number = Number(text);

        if (Number.isSafeInteger(value)) {
            result = value;
        }
    }

    return result;
}

// =====================================================================================================================
// shows the first and last pages, the current page and its neighbors, and gaps for everything between
function pageViewsOf(window: PaginationWindow, path: string, filters: URLSearchParams): PaginationPageView[] {
    const result: PaginationPageView[] = [];
    const wantedPages: Set<number> = new Set([
        1,
        window.pageCount,
        window.page - 1,
        window.page,
        window.page + 1,
    ]);
    const sortedPages: number[] = [...wantedPages]
        .filter((page) => page >= 1 && page <= window.pageCount)
        .sort((left, right) => left - right);
    let previousPage: number = 0;

    for (const page of sortedPages) {
        if (previousPage > 0 && page - previousPage > 1) {
            result.push({
                label: "…",
                url: "",
                isCurrent: false,
                isEllipsis: true,
            });
        }

        result.push({
            label: String(page),
            url: pageUrl(path, filters, page, window.pageSize),
            isCurrent: page === window.page,
            isEllipsis: false,
        });
        previousPage = page;
    }

    return result;
}

// =====================================================================================================================
// makes a link to one page while preserving every filter and the selected page size
function pageUrl(path: string, filters: URLSearchParams, page: number, pageSize: number): string {
    const parameters: URLSearchParams = new URLSearchParams(filters);
    parameters.set("page", String(page));
    parameters.set("pageSize", String(pageSize));
    const result: string = `${path}?${parameters.toString()}`;

    return result;
}
