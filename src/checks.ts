import { ValidationError } from "@elements/app";
import { isDay } from "./models";

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether text has the shape of a row id. Any other text names no row, and
 * is refused before it reaches the database as a malformed id.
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
