// The version of NASA/JPL Horizons' API an answer gives, and the versions
// the project reads. JPL's terms for its APIs ask every client to check it:
// "You should always check the `version` field in the API output to detect
// any change" (https://ssd-api.jpl.nasa.gov/doc/index.php). In the text
// output every request of the project asks for (`format=text`) it is the
// first line, "API VERSION: 1.2"; in JSON output it would be
// `signature.version`.

/**
 * The versions of the API whose text the project's readers were written
 * for and checked against: those the recorded answers give. JPL states no
 * scheme of versions, and says its data formats "can change without
 * notice", so a version is accepted only as it is written here, and any
 * other is refused until a person has read what changed and added it.
 */
export const HORIZONS_API_VERSIONS: readonly string[] = ["1.2"];

/**
 * The version an answer's text gives on its "API VERSION:" line, if any.
 * A token longer than 32 characters counts as none, so that what an alert
 * repeats of it stays short.
 */
export function horizonsApiVersion(text: string): string | undefined {
  return /^API VERSION:[ \t]*(\S{1,32})[ \t]*$/m.exec(text)?.[1];
}

/**
 * Why an answer's API version is refused, naming the version found; or
 * `undefined` where it is one the project reads (`HORIZONS_API_VERSIONS`).
 */
export function horizonsApiVersionProblem(text: string): string | undefined {
  const version = horizonsApiVersion(text);
  if (version !== undefined && HORIZONS_API_VERSIONS.includes(version)) {
    return undefined;
  }
  return version === undefined
    ? `Horizons' answer gives no API version, where ${HORIZONS_API_VERSIONS.join(" or ")} is read`
    : `Horizons' answer is of API version ${version}, where ${HORIZONS_API_VERSIONS.join(" or ")} is read`;
}
