/** Which words fit the blue tick: a school, a university, a training center or another institution. */
export const verifiedKind = (type: string) => (type === "school" || type === "university" ? type : type === "vocational" || type === "language" ? "center" : "institution");
export const verifiedKindKey = (type: string) => `verification.kind.${verifiedKind(type)}`;
