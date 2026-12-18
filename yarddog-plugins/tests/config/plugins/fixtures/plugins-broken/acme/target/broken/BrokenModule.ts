// =====================================================================================================================
function failToLoad(): number {
    throw new Error("fixture module is broken");
}

export const value: number = failToLoad();
