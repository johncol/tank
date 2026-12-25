import { parseKebabCaseName } from "../slug.js";

/**
 * Parses the file name passed to --fetch or --create, if any.
 *
 * @returns {{ parsedFileName: string | undefined,
 *   failure: string | null }} The name without its suffix, or why it's
 *   invalid.
 */
export function parseFileName(adapter, fileName) {
  if (fileName === undefined) {
    return { parsedFileName: undefined, failure: null };
  }

  const parsedFileName = parseKebabCaseName(fileName, adapter.fileNameSuffix);

  if (parsedFileName === null) {
    return {
      parsedFileName: undefined,
      failure: `"${fileName}" isn't a valid file name: it must be kebab-case (lowercase letters, digits, and single hyphens), with or without a trailing "${adapter.fileNameSuffix}".`,
    };
  }

  return { parsedFileName, failure: null };
}
