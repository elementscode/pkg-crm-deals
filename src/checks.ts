import { ValidationError } from "@elements/app";
import { isDay } from "./models";

/* The shape of a row id as the database writes one: lower case, with
   nothing around it. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Whether a value is the text of a row id. Any other value names no row,
 * and is refused before it reaches the database as a malformed id. The
 * value is never converted: an array, a number, an object and a text with
 * spaces or capitals are not ids.
 */
export function isId(text: unknown): text is string {
  return typeof text === "string" && ID.test(text);
}

/** The id, or a ValidationError that says what the id was for. */
export function checkedId(text: unknown, what: string): string {
  if (!isId(text)) {
    throw new ValidationError(`${what} needs an id, a UUID.`);
  }

  return text;
}

/** An id that may be left out: null, or the checked id. */
export function optionalId(text: string | null | undefined, what: string): string | null {
  if (text === null || text === undefined || text === "") {
    return null;
  }

  return checkedId(text, what);
}

/**
 * The owner an app's page limits its deals to: null when the app gave none,
 * which is undefined, null or "", and otherwise what it gave. A limit that
 * is not an id is still a limit. It names no person, so the page holds no
 * deal, and the authorize hook is asked about it as it was given.
 */
export function ownerLimit(given: unknown): string | null {
  if (given === undefined || given === null || given === "") {
    return null;
  }

  return given as string;
}

/** A day that may be left out: null, or the checked day. */
export function optionalDay(text: string | null | undefined, what: string): string | null {
  if (text === null || text === undefined || text === "") {
    return null;
  }

  if (!isDay(text)) {
    throw new ValidationError(`${what} must be a day such as 2026-12-21.`);
  }

  return text;
}

/** What a person typed in an optional text field, or null when it was left empty. */
export function typed(text: string | null | undefined): string | null {
  const trimmed = (text ?? "").trim();

  return trimmed === "" ? null : trimmed;
}

/** A name a person typed, or a ValidationError that says what needs one. */
export function checkedName(text: unknown, what: string): string {
  const name = typeof text === "string" ? text.trim() : "";

  if (name === "") {
    throw new ValidationError(`${what} needs a name.`);
  }

  return name;
}

/** An amount in whole cents, zero or more. */
export function checkedAmount(cents: unknown): number {
  if (typeof cents !== "number" || !Number.isSafeInteger(cents) || cents < 0) {
    throw new ValidationError("An amount must be a whole number of cents, zero or more.");
  }

  return cents;
}
