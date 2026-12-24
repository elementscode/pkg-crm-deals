import { ForbiddenError, ValidationError, db, isDeployMachine } from "@elements/app";
import { isId } from "./checks";
import { addDeal, recordLost, recordMove, recordWon } from "./deals";
import { DEAL_SOURCES, NewDeal, addDays, isDay, localDay } from "./models";
import { listLossReasons, listPipelines, listStages } from "./pipelines";

/**
 * A company of the app's own directory for the sample deals to point at,
 * with the ids of its contacts. A deal of the company takes one of them as
 * its contact, or none when the list is empty.
 */
export interface SampleCompany {
  id: string;
  contactIds: string[];
}

/**
 * What the sample data is made from. Every date is counted back from
 * `today`, so the pipeline looks current whenever it is written.
 */
export interface SampleOptions {
  /** How many deals to write. 120 with none given. */
  deals?: number;

  /** How many months back the oldest deal was created. 12 with none given. */
  months?: number;

  /**
   * The user ids the deals belong to, in turn. With none the deals have no
   * owner.
   */
  owners?: string[];

  /**
   * Companies of the app's directory. With them each deal has a companyId
   * and a contactId. With none each deal has a typed company name and a
   * typed contact name from a list in the package.
   */
  companies?: SampleCompany[];

  /** The day the data is written for, such as "2026-12-24". The server's local day with none given. */
  today?: string;
}

/** How many rows a call wrote. Each is 0 on a second call. */
export interface SampleCounts {
  deals: number;
  open: number;
  won: number;
  lost: number;
  changes: number;
}

/* Invented businesses and people. None is a real company. */
const COMPANIES = [
  "Harbor Street Dental",
  "Northgate Supply",
  "Cedar Hollow Clinics",
  "Summit Ridge Logistics",
  "Lakeshore Foods",
  "Brightwater Architects",
  "Ironwood Freight",
  "Maple Court Bakery",
  "Coastline Energy",
  "Granite Peak Outfitters",
  "Juniper Lane Veterinary",
  "Atlas Yard Storage",
  "Fernbrook Nurseries",
  "Old Mill Brewing",
  "Pinecrest Schools",
  "Riverbend Print Shop",
  "Saltmarsh Marine",
  "Tall Oaks Property",
  "Union Square Fitness",
  "Violet Hill Florists",
  "Westfield Auto Repair",
  "Yarrow Street Pharmacy",
  "Quarry Road Builders",
  "Elm Park Opticians",
];

const PEOPLE = [
  "Mira Chen",
  "Jon Alvarez",
  "Priya Novak",
  "Sam Okafor",
  "Lena Lindqvist",
  "Omar Haddad",
  "Tess Rossi",
  "Ravi Tanaka",
  "Nora Whitfield",
  "Eli Brandt",
  "Hana Sato",
  "Luis Ferreira",
  "Greta Holm",
  "Kofi Mensah",
  "Dana Kowalski",
  "Theo Marchetti",
];

const SUBJECTS = [
  "Fleet contract",
  "Annual service plan",
  "Pilot for one site",
  "Renewal",
  "Second location",
  "Equipment order",
  "Support plan",
  "Staff training",
  "Upgrade to the larger plan",
  "Site license",
  "Seasonal order",
  "Maintenance agreement",
  "Custom reporting",
  "Onboarding package",
  "Three year agreement",
];

const TERMS = ["", ", north region", ", phase two", ", head office", ", south region", ", spring", ", warehouse", ", autumn"];

const NOTES = [
  "They went with the supplier they already had.",
  "The budget was moved to next year.",
  "No reply after the proposal.",
  "The price was above what they could approve.",
];

const DAY_MS = 86400000;

/* One thing that happens to a sample deal, at an instant. */
interface Step {
  at: number;
  deal: number;
  kind: "create" | "move" | "win" | "lose";
  stageId: string;
  reasonId: string;
  note: string | null;
}

/* A number from 0 up to 1 that depends only on its two arguments, so the
   same options always give the same data. */
function chance(n: number, salt: number): number {
  const x = Math.sin((n + 1) * 127.1 + salt * 311.7) * 43758.5453;

  return x - Math.floor(x);
}

function pick<T>(list: T[], n: number, salt: number): T {
  return list[Math.floor(chance(n, salt) * list.length) % list.length];
}

/* The fixed id of the sample deal with a number. A second run finds the
   deal by it. */
function sampleId(n: number): string {
  return `5a3b1e5a-dea1-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

function checkedCount(value: number | undefined, fallback: number, what: string): number {
  const count = value ?? fallback;

  if (!Number.isSafeInteger(count) || count < 1) {
    throw new ValidationError(`${what} is a whole number, 1 or more.`);
  }

  return count;
}

/* How many steps one transaction writes. A large sample is written in
   several transactions, each a run of steps in date order. */
const BATCH = 1000;

/* The deal with a number, as the options describe it. */
function dealOf(n: number, options: SampleOptions, closeOn: string): NewDeal {

  // Fifteen subjects and eight endings share no factor, so the first 120
  // deals each have a name of their own and no two in a row end the same.
  // Past 120 the names come round again with a number after them:
  // "Renewal, spring 2".
  const round = Math.floor(n / (SUBJECTS.length * TERMS.length));
  const subject = SUBJECTS[n % SUBJECTS.length] + TERMS[n % TERMS.length] + (round === 0 ? "" : ` ${round + 1}`);
  const owners = (options.owners ?? []).filter(isId);
  const companies = (options.companies ?? []).filter((company) => isId(company.id));

  // Amounts run from 2,500 to 50,000 dollars, a factor of twenty, with more
  // small deals than large ones, in steps of 250 dollars.
  const dollars = 2500 * Math.pow(20, Math.pow(chance(n, 3), 1.6));

  const deal: NewDeal = {
    name: subject,
    amountCents: Math.round(dollars / 250) * 25000,
    expectedCloseOn: closeOn,
    ownerUserId: owners.length === 0 ? null : owners[n % owners.length],
    source: DEAL_SOURCES[Math.floor(chance(n, 4) * (DEAL_SOURCES.length - 1))],
  };

  if (companies.length === 0) {
    deal.companyName = COMPANIES[(n * 7 + Math.floor(n / COMPANIES.length)) % COMPANIES.length];
    deal.contactName = PEOPLE[(n * 5 + Math.floor(n / PEOPLE.length)) % PEOPLE.length];

    return deal;
  }

  const company = companies[(n * 7 + Math.floor(n / companies.length)) % companies.length];
  const contacts = company.contactIds.filter(isId);

  deal.companyId = company.id;
  deal.contactId = contacts.length === 0 ? null : contacts[n % contacts.length];

  return deal;
}

/**
 * Fills the package with a believable year of selling: deals created over
 * the months and moved through the stages of the first pipeline, about a
 * quarter won, more lost for the reasons of the list, and the rest open in
 * every stage, a few past their close day. It writes through the package's
 * own functions in date order, so the onDealChanged hook is called for
 * every change as it would be for a real business.
 *
 * Each sample deal has a fixed id. A second call finds the deals and adds
 * nothing, whatever `today` is then. The same options give the same data.
 * It throws a ForbiddenError on a deploy machine. An app calls it from a
 * migration for development, or with `elements run`.
 *
 * @server
 */
export function sample(options: SampleOptions = {}): SampleCounts {
  return sampleInBatches(options, BATCH);
}

/**
 * Writes the sample data as sample does, with at most `batch` steps in one
 * transaction. Only sample and the package's tests call it: a test gives a
 * low number, so a small sample is written in several transactions.
 *
 * @server
 */
export function sampleInBatches(options: SampleOptions, batch: number): SampleCounts {
  if (isDeployMachine()) {
    throw new ForbiddenError();
  }

  const total = checkedCount(options.deals, 120, "The number of sample deals");
  const months = checkedCount(options.months, 12, "The number of months");

  if (options.today !== undefined && !isDay(options.today)) {
    throw new ValidationError("today must be a day such as 2026-12-24.");
  }

  const today = options.today ?? localDay(new Date());


  // Every instant is counted back from eight in the morning of today, so
  // the same options give the same data at any time of day.
  const noon = new Date(`${today}T08:00:00`).getTime();
  const now = noon;
  const span = months * 30;
  const pipeline = listPipelines().find((each) => each.archivedAt === null);
  const stages = pipeline ? listStages(pipeline.id).filter((stage) => stage.archivedAt === null) : [];
  const reasons = listLossReasons().filter((reason) => reason.archivedAt === null);

  if (stages.length === 0) {
    throw new ValidationError("Add a pipeline with a stage before the sample deals.");
  }

  const have = new Set(db.query<{ id: string }>`
    select d.id
    from crmDeals.deals d
    where d.id = any(${Array.from({ length: total }, (unused, n) => sampleId(n))}::uuid[])
  `.all().map((row) => row.id));

  const steps: Step[] = [];
  const deals: NewDeal[] = [];

  for (let n = 0; n < total; n += 1) {
    // More deals are created in the later months than in the earlier ones.
    const daysAgo = Math.round(span * (1 - Math.sqrt((n + chance(n, 1)) / total)));
    const created = noon - daysAgo * DAY_MS - Math.floor(chance(n, 2) * 8) * 3600000;

    // A deal is worked through the stages, a week or three in each. Four in
    // ten of the deals that run their course are won after the last stage.
    // The others are lost at the stage they reached. One deal in eleven
    // stalls: it stays open in a stage, past its close day.
    const wins = chance(n, 5) < 0.4;
    const stalls = chance(n, 6) < 0.09;
    const reach = wins ? stages.length - 1 : Math.floor(chance(n, 7) * stages.length);
    let at = created;
    let cycle = 0;

    deals.push({ name: "" });
    steps.push({ at, deal: n, kind: "create", stageId: stages[0].id, reasonId: "", note: null });

    for (let stage = 1; stage <= reach; stage += 1) {
      const days = 5 + Math.floor(chance(n * 13 + stage, 8) * 18);

      at += days * DAY_MS + 3600000;
      cycle += days;
      steps.push({ at, deal: n, kind: "move", stageId: stages[stage].id, reasonId: "", note: null });

      if (stalls && stage === Math.max(1, reach - 1)) {
        break;
      }
    }

    const last = 4 + Math.floor(chance(n, 9) * 16);

    cycle += last;

    if (!stalls && wins) {
      steps.push({ at: at + last * DAY_MS, deal: n, kind: "win", stageId: "", reasonId: "", note: null });
    }

    if (!stalls && !wins && reasons.length > 0) {
      steps.push({
        at: at + last * DAY_MS,
        deal: n,
        kind: "lose",
        stageId: "",
        reasonId: pick(reasons, n, 10).id,
        note: chance(n, 11) < 0.4 ? pick(NOTES, n, 12) : null,
      });
    }

    // The close day a seller would have given: the day the deal's course
    // ends, a few days either way. One open deal in twelve has a far day.
    const planned = addDays(localDay(new Date(created)), cycle + Math.floor(chance(n, 13) * 9) - 3);

    deals[n] = dealOf(n, options, chance(n, 14) < 0.08 ? addDays(planned, 200) : planned);
  }

  const counts: SampleCounts = { deals: 0, open: 0, won: 0, lost: 0, changes: 0 };

  // Only what has happened by now is written, the earliest first, so a
  // recent deal is still open at the stage it has reached.
  const due = steps
    .filter((step) => step.at <= now && !have.has(sampleId(step.deal)))
    .sort((a, b) => a.at - b.at || a.deal - b.deal);

  for (let first = 0; first < due.length; first += batch) {
    writeSteps(due.slice(first, first + batch), deals, counts);
  }

  return counts;
}

/* Writes a run of steps in one transaction and adds them to the counts. */
function writeSteps(steps: Step[], deals: NewDeal[], counts: SampleCounts): void {
  db.tx(() => {
    for (const step of steps) {
      const id = sampleId(step.deal);
      const owner = deals[step.deal].ownerUserId ?? null;
      const actor = { userId: owner, at: new Date(step.at) };

      if (step.kind === "create") {
        addDeal({ ...deals[step.deal], stageId: step.stageId }, actor, id);
        counts.deals += 1;
        counts.open += 1;
      }

      if (step.kind === "move") {
        recordMove(id, step.stageId, actor);
      }

      if (step.kind === "win") {
        recordWon(id, actor);
        counts.won += 1;
        counts.open -= 1;
      }

      if (step.kind === "lose") {
        recordLost(id, step.reasonId, step.note, actor);
        counts.lost += 1;
        counts.open -= 1;
      }

      counts.changes += 1;
    }
  });
}
