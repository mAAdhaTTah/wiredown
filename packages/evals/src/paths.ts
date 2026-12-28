import { fileURLToPath } from "node:url";

/** This package's directory. */
export const PACKAGE = fileURLToPath(new URL("../", import.meta.url));

/** One folder per scenario; see the README. */
export const FIXTURES = fileURLToPath(new URL("../fixtures/", import.meta.url));

/** The built CLI an agent gets as `wiredown`. */
export const CLI = fileURLToPath(new URL("../../cli/bin/wiredown.js", import.meta.url));
