/** What a person can do with deals. The app's authorize hook is given one. */
export enum CrmDealsAction {
  /** Open the board, the deals table and a deal's page. */
  Read,

  /** Add a deal, change it, move it to a stage, mark it won or lost, and reopen it. */
  ManageDeals,

  /** Add, rename, reorder, archive and delete pipelines, stages and loss reasons. */
  ManagePipelines,

  /** Download deals as a CSV file. */
  Export,
}

/**
 * How many deals a request is about. The authorize hook reads it to tell
 * the two meanings of a null `ownerUserId` apart.
 */
export enum DealsScope {
  /**
   * One deal: a deal that is read or changed, or the deal a person is about
   * to add. `ownerUserId` is that deal's owner, and null is a deal with no
   * owner.
   */
  One = "one",

  /**
   * No one deal: a board, a table or an export of many deals, the names of
   * the app's directory, or the pipelines. `ownerUserId` is the owner the
   * deals are limited to, and null is everyone's deals.
   */
  Many = "many",
}

/**
 * What the authorize hook is told with the action: who is asking and whose
 * deals the request reads or changes, so an app can let a rep manage their
 * own deals and a manager everyone's.
 */
export interface DealsRequest {
  /** The signed-in user's id from the currentUserId hook. It is never null. */
  userId: string;

  /**
   * The owner of the deal the request reads or changes, or of the deals a
   * page is limited to. What null means depends on `scope`: a deal with no
   * owner for `DealsScope.One`, and everyone's deals for `DealsScope.Many`.
   */
  ownerUserId: string | null;

  /** Whether the request is about one deal or about many. */
  scope: DealsScope;
}

/**
 * Whether a deal is being worked or how it ended. The values are the ones
 * the check constraints dealsStatusCheck, dealChangesFromStatusCheck and
 * dealChangesToStatusCheck allow in crmDeals.deals.status and in fromStatus
 * and toStatus of crmDeals.dealChanges, and a test compares the lists.
 */
export enum DealStatus {
  Open = "open",
  Won = "won",
  Lost = "lost",
}

/** Every deal status. */
export const DEAL_STATUSES: DealStatus[] = [DealStatus.Open, DealStatus.Won, DealStatus.Lost];

/**
 * Where a deal came from. The values are the ones the check constraint
 * dealsSourceCheck allows in crmDeals.deals.source, and a test compares the
 * two lists.
 */
export enum DealSource {
  Website = "website",
  Referral = "referral",
  Outbound = "outbound",
  Event = "event",
  Partner = "partner",
  Advertising = "advertising",
  Other = "other",
}

/** Every deal source, in the order a select offers them. */
export const DEAL_SOURCES: DealSource[] = [
  DealSource.Website,
  DealSource.Referral,
  DealSource.Outbound,
  DealSource.Event,
  DealSource.Partner,
  DealSource.Advertising,
  DealSource.Other,
];

/** What happened to a deal, as the onDealChanged hook is told. */
export enum DealChangeKind {
  Created = "created",
  Updated = "updated",
  Moved = "moved",
  Won = "won",
  Lost = "lost",
  Reopened = "reopened",
}

/**
 * A possible sale. A day is "2026-12-21". pipelineId is the pipeline of the
 * deal's stage. boardRank orders the cards of a stage's column. A company
 * is a companyId from the app's directory or a typed companyName, never
 * both, and a contact the same. closedOn, lossReasonId and lossNote are set
 * only on a deal that is won or lost.
 */
export interface Deal {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  name: string;
  amountCents: number;
  expectedCloseOn: string | null;
  status: DealStatus;
  stageId: string;
  pipelineId: string;
  boardRank: number;
  ownerUserId: string | null;
  companyId: string | null;
  companyName: string | null;
  contactId: string | null;
  contactName: string | null;
  source: DealSource | null;
  lossReasonId: string | null;
  lossNote: string | null;
  closedOn: string | null;
}

/**
 * A small count an app puts on a deal's card on the board, such as the
 * unread messages of the deal's conversation. The card draws the count
 * while it is above 0, and label is what the count means in words, such as
 * "3 unread messages", read by a screen reader and shown on hover.
 */
export interface CardBadge {
  count: number;
  label: string;
}

/**
 * The board's data with the counts an app puts on the cards, by deal id.
 * The app's template calls it in the default value of a private attribute
 * and passes the result to `<Board>`. The board calls `badges` each time it
 * draws a count, so when `badges` reads live rows a card's count changes
 * the moment a row does, with no reload.
 */
export function withCardBadges<T extends { cardBadges: Record<string, CardBadge> }>(
  data: T,
  badges: () => Record<string, CardBadge>,
): T {
  return {
    ...data,
    get cardBadges(): Record<string, CardBadge> {
      return badges();
    },
  };
}

/**
 * A deal to add. With no stageId it starts in the first stage of the first
 * pipeline. A field left out is null, and the amount is 0.
 */
export interface NewDeal {
  name: string;
  amountCents?: number;
  expectedCloseOn?: string | null;
  stageId?: string;
  ownerUserId?: string | null;
  companyId?: string | null;
  companyName?: string | null;
  contactId?: string | null;
  contactName?: string | null;
  source?: DealSource | null;
}

/**
 * The changes to a deal's own fields. A field left out keeps its value, and
 * null removes a day, an owner, a company, a contact or a source. The stage
 * and the status change through moveDeal, winDeal, loseDeal and reopenDeal.
 */
export interface DealChanges {
  name?: string;
  amountCents?: number;
  expectedCloseOn?: string | null;
  ownerUserId?: string | null;
  companyId?: string | null;
  companyName?: string | null;
  contactId?: string | null;
  contactName?: string | null;
  source?: DealSource | null;
}

/**
 * Who makes a write and when, for the functions that check no access. With
 * no userId the history names nobody. `at` backdates the write, as a seed
 * does: the deal's createdAt, the instant of a change, and the closed day.
 */
export interface Actor {
  userId?: string | null;
  at?: Date;
}

/** A sales process: a list of stages a deal moves through. */
export interface Pipeline {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  name: string;
  position: number;
  archivedAt: Date | null;
}

/** One step of a pipeline. winProbability is 0 to 100. */
export interface Stage {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  pipelineId: string;
  name: string;
  position: number;
  winProbability: number;
  archivedAt: Date | null;
}

/** A stage with how many deals are in it: open ones, and every one. */
export interface StageWithCounts extends Stage {
  openDeals: number;
  deals: number;
}

/** A reason a deal was lost. */
export interface LossReason {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  name: string;
  position: number;
  archivedAt: Date | null;
}

/** A loss reason with how many deals were lost for it. */
export interface LossReasonWithCount extends LossReason {
  deals: number;
}

/**
 * One row of a deal's history: its stage or its status changed. The from
 * fields are null on the row that records the deal was created.
 */
export interface DealChange {
  id: string;
  dealId: string;
  changedAt: Date;
  changedByUserId: string | null;
  fromStageId: string | null;
  fromStatus: DealStatus | null;
  toStageId: string;
  toStatus: DealStatus;
}

/**
 * What the onDealChanged hook is given, as plain values. before is the deal
 * as it was, or null for a deal that was just created.
 */
export interface DealEvent {
  kind: DealChangeKind;
  deal: Deal;
  before: Deal | null;
  byUserId: string | null;
}

/** A person a deal can belong to, from the app's users hook. */
export interface Person {
  id: string;
  name: string;
}

/** A company or a contact of the app's directory: its id and its name. */
export interface DirectoryEntry {
  id: string;
  name: string;
}

/** The names of the companies and contacts a page shows, by id. */
export interface DirectoryNames {
  companies: Record<string, string>;
  contacts: Record<string, string>;
}

/**
 * An open deal as a forecast reads it. winProbability is its stage's, 0 to
 * 100. createdOn is the day it was created.
 */
export interface OpenDealFact {
  id: string;
  name: string;
  amountCents: number;
  expectedCloseOn: string | null;
  ownerUserId: string | null;
  companyId: string | null;
  pipelineId: string;
  stageId: string;
  stageName: string;
  winProbability: number;
  source: DealSource | null;
  createdOn: string;
}

/** The time a deal spent in one stage. leftAt is null for the stage it is in. */
export interface StageSpell {
  stageId: string;
  stageName: string;
  enteredAt: Date;
  leftAt: Date | null;
}

/**
 * A won or lost deal as a report reads it. stages is every stage it was in,
 * in order, from its history.
 */
export interface ClosedDealFact {
  id: string;
  name: string;
  status: DealStatus;
  amountCents: number;
  createdOn: string;
  closedOn: string;
  ownerUserId: string | null;
  companyId: string | null;
  pipelineId: string;
  source: DealSource | null;
  lossReasonId: string | null;
  lossReasonName: string | null;
  stages: StageSpell[];
}

/**
 * How the deals table is ordered. "close" is by the close day closeDayOf
 * gives, and "age" by the days the Age column shows.
 */
export type DealSort = "name" | "amount" | "close" | "created" | "stage" | "age";

/**
 * What narrows a list of deals. closeMonth is "2026-12" for the deals whose
 * close day (closeDayOf) is in that month, or "overdue" for open deals
 * whose expected close day is before today. search matches a
 * deal's name and its typed company name. ownerUserId null keeps the deals
 * with no owner.
 */
export interface DealFilter {
  status?: DealStatus;
  pipelineId?: string;
  stageId?: string;
  ownerUserId?: string | null;
  closeMonth?: string;
  search?: string;

  /** Company ids that also match the search, from the app's directory. */
  companyIds?: string[];
}

/** One page of a list, and how many rows the list has on every page together. */
export interface Paged<T> {
  rows: T[];
  total: number;
}

/** The days without activity after which a card says so. */
export const IDLE_DAYS = 14;

/** The page a query string names, counted from 1. Text that is no page is 1. */
export function pageNumber(value: unknown): number {
  const given = typeof value === "string" ? Math.trunc(Number(value)) : 1;

  return Number.isSafeInteger(given) && given >= 1 ? given : 1;
}

/** The number of the last page of a list of total rows, at least 1. */
export function lastPage(total: number, pageSize: number): number {
  return Math.max(Math.ceil(total / pageSize), 1);
}

/**
 * The query string of a list with its filters and its page, as a link
 * relative to the page it is on: `?stage=...&page=2`. An empty filter and
 * page 1 are left out.
 */
export function listQuery(filters: Record<string, string>, page: number = 1): string {
  const query: string[] = [];

  for (const [name, value] of Object.entries(filters)) {
    if (value !== "") {
      query.push(`${name}=${encodeURIComponent(value)}`);
    }
  }

  if (page > 1) {
    query.push(`page=${page}`);
  }

  return `?${query.join("&")}`;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Whether text is a calendar day that exists, written "2026-12-21". */
export function isDay(text: unknown): text is string {
  if (typeof text !== "string" || !DAY.test(text)) {
    return false;
  }

  const date = new Date(`${text}T00:00:00Z`);

  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

/** Whether text is a month written "2026-12". */
export function isMonth(text: unknown): text is string {
  return typeof text === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(text);
}

/** The day a number of days after a day. A negative number goes back. */
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);

  date.setUTCDate(date.getUTCDate() + days);

  return date.toISOString().slice(0, 10);
}

/** The month a number of months after a month: "2026-12" and 2 is "2027-02". */
export function addMonths(month: string, months: number): string {
  const date = new Date(`${month}-01T00:00:00Z`);

  date.setUTCMonth(date.getUTCMonth() + months);

  return date.toISOString().slice(0, 7);
}

/** The whole days from one day to a later one. */
export function daysBetween(fromOn: string, toOn: string): number {
  const from = new Date(`${fromOn}T00:00:00Z`).getTime();
  const to = new Date(`${toOn}T00:00:00Z`).getTime();

  return Math.round((to - from) / 86400000);
}

/** The calendar day of an instant where the code runs, as "2026-12-21". */
export function localDay(at: Date): string {
  const month = String(at.getMonth() + 1).padStart(2, "0");
  const day = String(at.getDate()).padStart(2, "0");

  return `${at.getFullYear()}-${month}-${day}`;
}

/** A day with its year: "Dec 21, 2026". */
export function formatDate(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * A day as a card shows it: "Dec 21", with the year when it is not the
 * year of today, "Jan 9, 2027".
 */
export function formatShortDay(day: string, today: string): string {
  if (day.slice(0, 4) !== today.slice(0, 4)) {
    return formatDate(day);
  }

  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** A month for a person to read: "December 2026". */
export function formatMonth(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** An instant as a history line shows it: "Dec 21, 2026, 3:04 PM". */
export function formatInstant(at: Date): string {
  return new Date(at).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Whole cents as money. An amount of whole dollars has no cents:
 * "$48,000". Any other amount has them: "$1,234.50".
 */
export function formatCents(cents: number, currency: string): string {
  const whole = cents % 100 === 0;

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100);
}

/**
 * The whole cents a person typed as dollars: "150" and "150.00" are both
 * 15000. It is null for text that is not an amount of zero or more.
 */
export function parseDollars(text: string): number | null {
  const typed = text.trim().replace(/^\$/, "").replace(/,/g, "");

  if (!/^\d+(\.\d{1,2})?$/.test(typed)) {
    return null;
  }

  return Math.round(Number(typed) * 100);
}

/** Whole cents as the dollars a field shows: 15000 is "150", 15050 is "150.50". */
export function dollarsText(cents: number): string {
  if (cents % 100 === 0) {
    return String(cents / 100);
  }

  return (cents / 100).toFixed(2);
}

/** A person's name, or "Unknown" when the app's users hook does not name them. */
export function personName(people: Person[], userId: string | null): string {
  if (userId === null) {
    return "";
  }

  const person = people.find((each) => each.id === userId);

  return person ? person.name : "Unknown";
}

/** The initials of a name, two letters at most: "Ada Lovelace" is "AL". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter((word) => word !== "");
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? words[words.length - 1][0] : "";

  return (first + last).toUpperCase();
}

/** What a deal status is called on a page. */
export function dealStatusName(status: DealStatus): string {
  if (status === DealStatus.Won) {
    return "Won";
  }

  if (status === DealStatus.Lost) {
    return "Lost";
  }

  return "Open";
}

/** The Badge variant a deal status is drawn with. */
export function dealStatusVariant(status: DealStatus): "neutral" | "success" | "danger" {
  if (status === DealStatus.Won) {
    return "success";
  }

  if (status === DealStatus.Lost) {
    return "danger";
  }

  return "neutral";
}

/** What a deal source is called on a page. */
export function dealSourceName(source: DealSource): string {
  return source.charAt(0).toUpperCase() + source.slice(1);
}

/**
 * The company a deal shows: the directory's name for its companyId, else
 * the name a person typed, else "".
 */
export function companyLabel(deal: Deal, names: DirectoryNames): string {
  if (deal.companyId !== null) {
    return names.companies[deal.companyId] ?? "";
  }

  return deal.companyName ?? "";
}

/** The contact a deal shows, as companyLabel gives the company. */
export function contactLabel(deal: Deal, names: DirectoryNames): string {
  if (deal.contactId !== null) {
    return names.contacts[deal.contactId] ?? "";
  }

  return deal.contactName ?? "";
}

/** Whether an open deal's expected close day is before today. */
export function isPastClose(deal: Deal, today: string): boolean {
  return deal.status === DealStatus.Open && deal.expectedCloseOn !== null && deal.expectedCloseOn < today;
}

/**
 * A deal's close day: the day a won or lost deal closed, and the day an
 * open deal is expected to close, or null when an open deal has none. The
 * close month filter of the board, the table and the export, the table's
 * Close day column and its order all read this one day.
 */
export function closeDayOf(deal: Deal): string | null {
  return deal.status === DealStatus.Open ? deal.expectedCloseOn : deal.closedOn;
}

/**
 * Whether a deal passes a close month filter: "" is every deal, "overdue"
 * the open deals past their close day, and "2026-12" the deals whose close
 * day is in that month: a won or lost deal that closed in it, and an open
 * deal expected to close in it.
 */
export function inCloseMonth(deal: Deal, closeMonth: string, today: string): boolean {
  if (closeMonth === "") {
    return true;
  }

  if (closeMonth === "overdue") {
    return isPastClose(deal, today);
  }

  return closeDayOf(deal)?.slice(0, 7) === closeMonth;
}

/**
 * The close months a filter offers: the three months before today's month,
 * today's, and the eight after it, as "2026-12".
 */
export function closeMonths(today: string): string[] {
  const months: string[] = [];

  for (let offset = -3; offset <= 8; offset += 1) {
    months.push(addMonths(today.slice(0, 7), offset));
  }

  return months;
}

/**
 * What a row of history says: "Created in Lead", "Moved from Lead to
 * Proposal", "Won", "Lost", "Reopened in Proposal". stageName gives the
 * name of a stage from its id.
 */
export function changeText(change: DealChange, stageName: (id: string) => string): string {
  if (change.fromStageId === null || change.fromStatus === null) {
    return `Created in ${stageName(change.toStageId)}`;
  }

  if (change.fromStatus !== change.toStatus) {
    if (change.toStatus === DealStatus.Won) {
      return "Marked won";
    }

    if (change.toStatus === DealStatus.Lost) {
      return "Marked lost";
    }

    return `Reopened in ${stageName(change.toStageId)}`;
  }

  return `Moved from ${stageName(change.fromStageId)} to ${stageName(change.toStageId)}`;
}

/**
 * The boardRank of a card dropped between two cards of a column. before is
 * the rank of the card over it and after the rank of the card under it,
 * each null at an end of the column.
 */
export function rankBetween(before: number | null, after: number | null): number {
  if (before === null && after === null) {
    return 0;
  }

  if (before === null) {
    return (after as number) - 1;
  }

  if (after === null) {
    return before + 1;
  }

  return (before + after) / 2;
}
