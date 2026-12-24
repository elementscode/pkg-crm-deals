import { ForbiddenError, ValidationError, test, assert, equal, throws, db } from "@elements/app";
import { dealHistory, listDeals } from "./deals";
import { closedDealFacts, openDealFacts } from "./listing";
import { Deal, DealChangeKind, DealEvent, DealStatus } from "./models";
import { listStages } from "./pipelines";
import { sample, sampleInBatches } from "./sample";
import { ADA, BEN, HARBOR, MIRA, NORTHWIND, commitChecks, setUp } from "./test-data";

const TODAY = "2026-12-24";

/* The sample deals, the newest first. Their ids start the same way. */
function sampleDeals(): Deal[] {
  return listDeals().filter((deal) => deal.id.startsWith("5a3b1e5a-dea1-"));
}

/* What a run wrote, as text that is the same when the rows are the same. */
function fingerprint(): string {
  return JSON.stringify(sampleDeals().map((deal) => {
    return [deal.id, deal.name, deal.amountCents, deal.status, deal.stageId, deal.expectedCloseOn, deal.closedOn, deal.companyName, deal.ownerUserId];
  }));
}

/* Runs a call as a deploy machine, which Elements marks in the environment. */
function onDeployMachine(run: () => unknown): unknown {
  const before = process.env.ELEMENTS_DEPLOY_MACHINE;

  process.env.ELEMENTS_DEPLOY_MACHINE = "1";

  try {
    return throws(run);
  } finally {
    if (before === undefined) {
      delete process.env.ELEMENTS_DEPLOY_MACHINE;
    } else {
      process.env.ELEMENTS_DEPLOY_MACHINE = before;
    }
  }
}

test("sample", () => {
  test("the defaults write a year of deals in every state, and every invariant holds", () => {
    setUp();

    const counts = sample({ owners: [ADA.id, BEN.id], today: TODAY });
    const deals = sampleDeals();
    const stages = listStages().filter((stage) => stage.archivedAt === null && stage.pipelineId === deals[0].pipelineId);

    equal(counts.deals, 120);
    equal(deals.length, 120);
    equal(counts.open + counts.won + counts.lost, 120);
    equal(deals.filter((deal) => deal.status === DealStatus.Won).length, counts.won);
    equal(deals.filter((deal) => deal.status === DealStatus.Lost).length, counts.lost);
    assert(counts.won >= 20 && counts.won <= 40, `about a quarter are won: ${counts.won}`);
    assert(counts.lost > counts.won, `more are lost than won: ${counts.lost}`);
    assert(counts.open >= 25, `the rest are open: ${counts.open}`);

    // The database's own checks pass: each deal's history is one chain
    // that ends at the deal.
    commitChecks();

    const open = deals.filter((deal) => deal.status === DealStatus.Open);

    for (const stage of stages) {
      assert(open.some((deal) => deal.stageId === stage.id), `an open deal is in ${stage.name}`);
    }

    assert(open.some((deal) => deal.expectedCloseOn !== null && deal.expectedCloseOn < TODAY), "a few open deals are past their close day");
    assert(open.some((deal) => deal.expectedCloseOn !== null && deal.expectedCloseOn > "2027-04-30"), "a few close far off");

    const amounts = deals.map((deal) => deal.amountCents);

    assert(Math.max(...amounts) / Math.min(...amounts) >= 10, "amounts vary widely");
    assert(Math.min(...amounts) >= 250000 && Math.max(...amounts) <= 5000000);
    equal(new Set(deals.map((deal) => deal.name)).size, 120, "no two deals share a name");
    assert(deals.every((deal) => deal.companyName !== null && deal.contactName !== null && deal.companyId === null));
    assert(deals.every((deal) => deal.ownerUserId === ADA.id || deal.ownerUserId === BEN.id));
    assert(deals.every((deal) => new Date(deal.createdAt).getTime() <= new Date(`${TODAY}T08:00:00`).getTime()));
    assert(deals.some((deal) => new Date(deal.createdAt).getTime() < new Date("2026-02-15").getTime()), "the oldest are from a year back");

    const reasons = new Set(deals.filter((deal) => deal.status === DealStatus.Lost).map((deal) => deal.lossReasonId));

    assert(reasons.size >= 3, "the losses are spread across the reasons");

    const changes = deals.reduce((sum, deal) => sum + dealHistory(deal.id).length, 0);

    equal(changes, counts.changes, "every write is a row of history");
    equal(closedDealFacts("2025-01-01", TODAY).filter((fact) => fact.id.startsWith("5a3b1e5a-dea1-")).length, counts.won + counts.lost);
    equal(openDealFacts().filter((fact) => fact.id.startsWith("5a3b1e5a-dea1-")).length, counts.open);
  });

  test("a second run writes nothing, on the same day and on a later one", () => {
    setUp();
    sample({ deals: 40, today: TODAY });

    const first = fingerprint();
    const rows = db.query<{ rows: number }>`select count(*)::int as rows from crmDeals.dealChanges`.firstOrThrow().rows;

    equal(sample({ deals: 40, today: TODAY }), { deals: 0, open: 0, won: 0, lost: 0, changes: 0 });
    equal(sample({ deals: 40, today: "2027-02-01" }), { deals: 0, open: 0, won: 0, lost: 0, changes: 0 });
    equal(fingerprint(), first);
    equal(db.query<{ rows: number }>`select count(*)::int as rows from crmDeals.dealChanges`.firstOrThrow().rows, rows);
  });

  test("a run that asks for more deals adds only the new ones", () => {
    setUp();

    equal(sample({ deals: 10, today: TODAY }).deals, 10);
    equal(sample({ deals: 25, today: TODAY }).deals, 15);
    equal(sampleDeals().length, 25);
    commitChecks();
  });

  test("a request larger than the lists of names still gives every deal a name of its own", () => {
    setUp();

    // The lists give 120 names, so the last ten deals take a name again.
    const counts = sample({ deals: 130, months: 3, today: TODAY });
    const deals = sampleDeals();

    equal(counts.deals, 130);
    equal(deals.length, 130);
    equal(new Set(deals.map((deal) => deal.name)).size, 130);
    assert(deals.some((deal) => deal.name === "Fleet contract 2"), "a name that came round again has a number");
    equal(sample({ deals: 130, months: 3, today: TODAY }).deals, 0);
    commitChecks();
  });

  test("a sample larger than one transaction's steps is written in several, and is the same sample", () => {
    setUp();

    // 20 steps to a transaction, so these deals take several.
    const counts = sampleInBatches({ deals: 30, today: TODAY }, 20);
    const first = fingerprint();
    const changes = sampleDeals().reduce((sum, deal) => sum + dealHistory(deal.id).length, 0);

    equal(counts.deals, 30);
    assert(counts.changes > 60, `${counts.changes} changes are more than three transactions of 20`);
    equal(changes, counts.changes, "every step of every transaction was written");
    commitChecks();
    equal(sampleInBatches({ deals: 30, today: TODAY }, 20).deals, 0);

    db.query`
      delete from crmDeals.deals
      where id::text like '5a3b1e5a-dea1-%'
    `;

    sample({ deals: 30, today: TODAY });
    equal(fingerprint(), first, "one transaction writes the same rows");
  });

  test("the same options give the same rows", () => {
    setUp();
    sample({ deals: 60, months: 8, owners: [ADA.id], today: TODAY });

    const first = fingerprint();

    db.query`
      delete from crmDeals.deals
      where id::text like '5a3b1e5a-dea1-%'
    `;

    equal(sampleDeals().length, 0);
    sample({ deals: 60, months: 8, owners: [ADA.id], today: TODAY });
    equal(fingerprint(), first);
  });

  test("the onDealChanged hook is told every change, in date order", () => {
    const events: DealEvent[] = [];

    setUp({ onDealChanged: (event) => events.push(event) });

    const counts = sample({ deals: 50, today: TODAY });

    equal(events.length, counts.changes);
    equal(events.filter((event) => event.kind === DealChangeKind.Created).length, 50);
    equal(events.filter((event) => event.kind === DealChangeKind.Won).length, counts.won);
    equal(events.filter((event) => event.kind === DealChangeKind.Lost).length, counts.lost);

    const times = events.map((event) => {
      const history = dealHistory(event.deal.id);
      const made = history.filter((change) => change.toStageId === event.deal.stageId && change.toStatus === event.deal.status);

      return new Date(made[made.length - 1].changedAt).getTime();
    });

    assert(times.every((time, at) => at === 0 || time >= times[at - 1]), "each change is at or after the one before it");
  });

  test("with companies from the app's directory the deals point at them", () => {
    setUp();

    sample({
      deals: 12,
      today: TODAY,
      companies: [
        { id: HARBOR.id, contactIds: [MIRA.id] },
        { id: NORTHWIND.id, contactIds: [] },
      ],
    });

    const deals = sampleDeals();

    assert(deals.every((deal) => deal.companyName === null && deal.contactName === null), "no typed name");
    assert(deals.some((deal) => deal.companyId === HARBOR.id && deal.contactId === MIRA.id));
    assert(deals.some((deal) => deal.companyId === NORTHWIND.id && deal.contactId === null));
    assert(deals.every((deal) => deal.ownerUserId === null), "with no owners the deals have none");
  });

  test("it refuses on a deploy machine and writes nothing", () => {
    setUp();

    const err = onDeployMachine(() => sample({ deals: 5, today: TODAY }));

    assert(err instanceof ForbiddenError, `expected a ForbiddenError, got ${err}`);
    equal(sampleDeals().length, 0);
  });

  test("it refuses a count or a day that makes no sense", () => {
    setUp();

    assert(throws(() => sample({ deals: 0 })) instanceof ValidationError);
    assert(throws(() => sample({ deals: 2.5 })) instanceof ValidationError);
    assert(throws(() => sample({ months: 0 })) instanceof ValidationError);
    assert(throws(() => sample({ today: "Christmas" })) instanceof ValidationError);
  });
});
