import { AuthError, ForbiddenError } from "@elements/app";
import { CrmDealsAction, DealEvent, DealsRequest, DealsScope, DirectoryEntry, Person } from "./models";

/**
 * Plain values from the app's config.jsoc, passed as `config.crmDeals`.
 */
export interface CrmDealsOptions {
  /** The ISO 4217 code the pages format money in. */
  currency?: string;
}

/**
 * What a directory hook is asked for. With ids, the entries with those ids.
 * With search, the entries whose name matches what a person typed, the best
 * first and no more than twenty. companyId, on a search for contacts,
 * is the company chosen on the form, or null.
 */
export interface DirectoryQuery {
  ids?: string[];
  search?: string;
  companyId?: string | null;
}

/**
 * Functions the app passes to the package. Every one but `authorize` and
 * `currentUserId` can be left out, and the package is then a complete
 * pipeline by itself. Each may
 * return a promise, as a function that reads the app's database does.
 */
export interface CrmDealsHooks {
  /**
   * Decides whether the signed-in user may take an action. It returns
   * true to allow it. Any other answer refuses: false, nothing, or no
   * `authorize` passed. It may also throw to refuse, and that error is
   * thrown on unchanged. Every page's load function, every `@rpc` function
   * and the board's live move call it first. With nobody signed in, which is
   * a `currentUserId` that answers null or is not passed, the package
   * refuses with an AuthError and does not call it.
   *
   * `about.userId` is the current user and `about.ownerUserId` the owner of
   * the deal the request reads or changes, so
   * `about.ownerUserId === about.userId` is "their own deal". On a page of
   * many deals `about.ownerUserId` is the owner the app's page limited the
   * page to, or null for everyone's deals. `about.scope` says which of the
   * two a request is: `DealsScope.One` for one deal, where a null owner is a
   * deal nobody owns, and `DealsScope.Many` for every other request.
   */
  authorize?: (action: CrmDealsAction, about: DealsRequest) => boolean | Promise<boolean>;

  /**
   * The id of the current user: who the history names, and who "Mine" is on
   * the board. Null, or no hook, is nobody, and the package refuses every
   * request of nobody.
   */
  currentUserId?: () => string | null | Promise<string | null>;

  /** The people a deal can belong to. With no hook a deal has no owner. */
  users?: () => Person[] | Promise<Person[]>;

  /**
   * The app's company directory: the names of the companies with given
   * ids, and the companies that match a search. With no hook a deal's
   * company is a name a person types.
   */
  companies?: (query: DirectoryQuery) => DirectoryEntry[] | Promise<DirectoryEntry[]>;

  /**
   * The app's contact directory, as `companies` is for companies. With no
   * hook a deal's contact is a name a person types.
   */
  contacts?: (query: DirectoryQuery) => DirectoryEntry[] | Promise<DirectoryEntry[]>;

  /**
   * The instant of the latest activity on each of the deals, by deal id. A
   * deal with no activity is left out. A card then says when its deal has
   * had no activity for two weeks. With no hook no card says so.
   */
  lastActivity?: (dealIds: string[]) => Record<string, Date> | Promise<Record<string, Date>>;

  /**
   * Called after a deal was created, changed, moved, won, lost or reopened,
   * with the deal before and after as plain values. The package calls it
   * inside its own `db.tx()`, so the hook's writes commit with the deal's
   * and a throw undoes both.
   */
  onDealChanged?: (event: DealEvent) => unknown;
}

const DEFAULTS: Required<CrmDealsOptions> = {
  currency: "USD",
};

let options: Required<CrmDealsOptions> = DEFAULTS;

let hooks: CrmDealsHooks = {};

/**
 * Sets the options and hooks. Call it in the app's setup/packages.ts, which
 * the web server, the job worker and tests all run.
 *
 * @server
 */
export function configure(opts?: CrmDealsOptions, fns?: CrmDealsHooks): void {
  options = { ...DEFAULTS, ...opts };
  hooks = { ...fns };
}

/** @server */
export function crmDealsOptions(): Required<CrmDealsOptions> {
  return options;
}

/**
 * Throws unless the app's `authorize` hook returns true for the action.
 * ownerUserId is the owner of the deal the request is about, or null. scope
 * is DealsScope.One when the request is about one deal, whose owner
 * ownerUserId then is, and DealsScope.Many for every other request. The
 * package decides: no hook, nobody signed in, false, nothing or any other
 * answer is a ForbiddenError. An error the hook throws is thrown on
 * unchanged.
 *
 * The build awaits the call, because the hook may read the app's database.
 *
 * @server
 * @redirect to=authorizeAsync
 */
export function authorize(
  action: CrmDealsAction,
  ownerUserId: string | null = null,
  scope: DealsScope = DealsScope.Many,
): void {
  throw new Error("@elements/crm-deals: authorize() is called through authorizeAsync().");
}

/** @server */
export async function authorizeAsync(
  action: CrmDealsAction,
  ownerUserId: string | null = null,
  scope: DealsScope = DealsScope.Many,
): Promise<void> {
  // Nobody is signed in. The package has no public action, so it refuses
  // here, with the error of a missing sign-in, and the hook is never asked
  // to decide for nobody.
  const userId = await requireUserAsync();

  if (!hooks.authorize) {
    throw new ForbiddenError();
  }

  if ((await hooks.authorize(action, { userId, ownerUserId, scope })) !== true) {
    throw new ForbiddenError();
  }
}

/**
 * Whether the app's `authorize` hook returns true for the action. A page
 * asks it to decide which controls to draw. Only true is yes. A hook that
 * throws a ForbiddenError also answers no, and any other error it throws
 * is thrown on unchanged.
 *
 * @server
 * @redirect to=allowedAsync
 */
export function allowed(
  action: CrmDealsAction,
  ownerUserId: string | null = null,
  scope: DealsScope = DealsScope.Many,
): boolean {
  throw new Error("@elements/crm-deals: allowed() is called through allowedAsync().");
}

/** @server */
export async function allowedAsync(
  action: CrmDealsAction,
  ownerUserId: string | null = null,
  scope: DealsScope = DealsScope.Many,
): Promise<boolean> {
  try {
    await authorizeAsync(action, ownerUserId, scope);

    return true;
  } catch (err) {
    if (err instanceof ForbiddenError) {
      return false;
    }

    throw err;
  }
}

/**
 * The id of the current user from the app's hook, or null with no hook.
 *
 * @server
 * @redirect to=currentUserAsync
 */
export function currentUser(): string | null {
  throw new Error("@elements/crm-deals: currentUser() is called through currentUserAsync().");
}

/** @server */
export async function currentUserAsync(): Promise<string | null> {
  const userId = hooks.currentUserId ? await hooks.currentUserId() : null;

  return typeof userId === "string" && userId !== "" ? userId : null;
}

/**
 * The id of the current user, or an AuthError when nobody is signed in. A
 * function a browser reaches calls it before it reads a deal by an id the
 * browser sent, so nobody learns whether an id names a deal.
 *
 * @server
 * @redirect to=requireUserAsync
 */
export function requireUser(): string {
  throw new Error("@elements/crm-deals: requireUser() is called through requireUserAsync().");
}

/** @server */
export async function requireUserAsync(): Promise<string> {
  const userId = await currentUserAsync();

  if (userId === null) {
    throw new AuthError();
  }

  return userId;
}

/**
 * The people from the app's hook, or none with no hook.
 *
 * @server
 * @redirect to=peopleAsync
 */
export function people(): Person[] {
  throw new Error("@elements/crm-deals: people() is called through peopleAsync().");
}

/** @server */
export async function peopleAsync(): Promise<Person[]> {
  return hooks.users ? await hooks.users() : [];
}

/**
 * Whether the app connected a company directory.
 *
 * @server
 */
export function hasCompanies(): boolean {
  return hooks.companies !== undefined;
}

/**
 * Whether the app connected a contact directory.
 *
 * @server
 */
export function hasContacts(): boolean {
  return hooks.contacts !== undefined;
}

/**
 * Companies from the app's directory, or none with no hook or nothing to
 * ask for.
 *
 * @server
 * @redirect to=companiesAsync
 */
export function companies(query: DirectoryQuery): DirectoryEntry[] {
  throw new Error("@elements/crm-deals: companies() is called through companiesAsync().");
}

/** @server */
export async function companiesAsync(query: DirectoryQuery): Promise<DirectoryEntry[]> {
  if (!hooks.companies || (query.ids !== undefined && query.ids.length === 0)) {
    return [];
  }

  return await hooks.companies(query);
}

/**
 * Contacts from the app's directory, or none with no hook or nothing to
 * ask for.
 *
 * @server
 * @redirect to=contactsAsync
 */
export function contacts(query: DirectoryQuery): DirectoryEntry[] {
  throw new Error("@elements/crm-deals: contacts() is called through contactsAsync().");
}

/** @server */
export async function contactsAsync(query: DirectoryQuery): Promise<DirectoryEntry[]> {
  if (!hooks.contacts || (query.ids !== undefined && query.ids.length === 0)) {
    return [];
  }

  return await hooks.contacts(query);
}

/**
 * The instant of the latest activity on each deal from the app's hook, or
 * null with no hook.
 *
 * @server
 * @redirect to=lastActivityAsync
 */
export function lastActivity(dealIds: string[]): Record<string, Date> | null {
  throw new Error("@elements/crm-deals: lastActivity() is called through lastActivityAsync().");
}

/** @server */
export async function lastActivityAsync(dealIds: string[]): Promise<Record<string, Date> | null> {
  if (!hooks.lastActivity) {
    return null;
  }

  return dealIds.length === 0 ? {} : await hooks.lastActivity(dealIds);
}

/**
 * Tells the app's onDealChanged hook what happened to a deal. The caller is
 * inside a `db.tx()`.
 *
 * @server
 * @redirect to=reportChangeAsync
 */
export function reportChange(event: DealEvent): void {
  throw new Error("@elements/crm-deals: reportChange() is called through reportChangeAsync().");
}

/** @server */
export async function reportChangeAsync(event: DealEvent): Promise<void> {
  if (hooks.onDealChanged) {
    await hooks.onDealChanged(event);
  }
}
