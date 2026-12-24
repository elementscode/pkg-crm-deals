import { NotFoundError, ValidationError, test, assert, equal, throws } from "@elements/app";
import {
  createDeal,
  dealHistory,
  findDeal,
  listDeals,
  listDealsPage,
  loseDeal,
  moveDeal,
  recordDeal,
  recordDealChanges,
  recordLost,
  recordMove,
  recordReopened,
  recordWon,
  reopenDeal,
  updateDeal,
  winDeal,
} from "./deals";
import { closedDealFacts, csvText, dealsQuery, exportDeals, filterOf, openDealFacts, stageSpells } from "./listing";
import {
  DealChangeKind,
  DealEvent,
  DealSource,
  DealStatus,
  changeText,
  closeDayOf,
  inCloseMonth,
  localDay,
  rankBetween,
} from "./models";
import { ADA, BEN, HARBOR, MIRA, NO_ID, commitChecks, deal, pipeline, reason, setUp } from "./test-data";

test("deals", () => {
  test("a new deal is open, at the top of its stage, with a first row of history", () => {
    setUp();

    const made = pipeline();
    const older = deal(made.first.id, { name: "Older" });
    const newer = deal(made.first.id, { name: "Newer", companyId: HARBOR.id, contactId: MIRA.id, source: DealSource.Referral });

    equal(newer.status, DealStatus.Open);
    equal(newer.stageId, made.first.id);
    equal(newer.pipelineId, made.pipeline.id);
    equal(newer.amountCents, 1200000);
    equal(newer.closedOn, null);
    equal(newer.source, DealSource.Referral);
    assert(newer.boardRank < older.boardRank, "the newer card is over the older one");

    const history = dealHistory(newer.id);

    equal(history.length, 1);
    equal(history[0].fromStageId, null);
    equal(history[0].fromStatus, null);
    equal(history[0].toStageId, made.first.id);
    equal(history[0].toStatus, DealStatus.Open);
    equal(history[0].changedByUserId, ADA.id);
    commitChecks();
  });

  test("a deal needs a name, an amount of zero or more and a stage in use", () => {
    setUp();

    const made = pipeline();

    assert(throws(() => recordDeal({ name: "  ", stageId: made.first.id })) instanceof ValidationError);
    assert(throws(() => recordDeal({ name: "Deal", amountCents: -1, stageId: made.first.id })) instanceof ValidationError);
    assert(throws(() => recordDeal({ name: "Deal", amountCents: 1.5, stageId: made.first.id })) instanceof ValidationError);
    assert(throws(() => recordDeal({ name: "Deal", stageId: NO_ID })) instanceof ValidationError);
    assert(throws(() => recordDeal({ name: "Deal", stageId: made.first.id, expectedCloseOn: "2026-02-30" })) instanceof ValidationError);
    assert(throws(() => findDeal(NO_ID)) instanceof NotFoundError);
    assert(throws(() => findDeal("nothing")) instanceof NotFoundError);
  });

  test("a company is an id from the directory or a typed name, never both", () => {
    setUp();

    const made = pipeline();
    const typed = deal(made.first.id, { companyName: " Corner Bakery ", contactName: "Sam" });

    equal(typed.companyName, "Corner Bakery");
    equal(typed.companyId, null);

    const linked = recordDealChanges(typed.id, { companyId: HARBOR.id });

    equal(linked.companyId, HARBOR.id);
    equal(linked.companyName, null);
    equal(linked.contactName, "Sam");

    const back = recordDealChanges(typed.id, { companyName: "Corner Bakery" });

    equal(back.companyId, null);
    equal(back.companyName, "Corner Bakery");

    const both = throws(() => recordDeal({ name: "Both", stageId: made.first.id, companyId: HARBOR.id, companyName: "Harbor" }));

    assert(both instanceof ValidationError, `expected a ValidationError, got ${both}`);
  });

  test("a change keeps the fields it leaves out and removes the ones it sets to null", () => {
    setUp();

    const made = pipeline();
    const added = deal(made.first.id, { expectedCloseOn: "2027-01-15", source: DealSource.Event });
    const changed = recordDealChanges(added.id, { name: "Fleet renewal", amountCents: 90000, expectedCloseOn: null });

    equal(changed.name, "Fleet renewal");
    equal(changed.amountCents, 90000);
    equal(changed.expectedCloseOn, null);
    equal(changed.source, DealSource.Event);
    equal(changed.ownerUserId, ADA.id);
    equal(dealHistory(added.id).length, 1, "a change of fields writes no history");
  });

  test("a move writes history, and a move within the stage changes place only", () => {
    setUp();

    const made = pipeline();
    const added = deal(made.first.id);
    const moved = recordMove(added.id, made.second.id, { userId: BEN.id });

    equal(moved.stageId, made.second.id);

    const again = recordMove(added.id, made.second.id, { userId: BEN.id }, 42.5);

    equal(again.boardRank, 42.5);

    const history = dealHistory(added.id);

    equal(history.length, 2);
    equal(history[1].fromStageId, made.first.id);
    equal(history[1].toStageId, made.second.id);
    equal(history[1].changedByUserId, BEN.id);
    equal(changeText(history[0], () => "First"), "Created in First");
    equal(changeText(history[1], (id) => (id === made.first.id ? "First" : "Second")), "Moved from First to Second");
    commitChecks();
  });

  test("won, lost and reopened set the status, the closed day and the loss fields", () => {
    setUp();

    const made = pipeline();
    const why = reason();
    const added = deal(made.second.id);
    const won = recordWon(added.id);

    equal(won.status, DealStatus.Won);
    equal(won.closedOn, localDay(new Date()));
    equal(won.stageId, made.second.id);
    assert(throws(() => recordWon(added.id)) instanceof ValidationError, "a won deal is not won again");
    assert(throws(() => recordMove(added.id, made.third.id)) instanceof ValidationError, "a won deal does not move");

    const open = recordReopened(added.id);

    equal(open.status, DealStatus.Open);
    equal(open.closedOn, null);
    assert(throws(() => recordReopened(added.id)) instanceof ValidationError, "an open deal is not reopened");

    const lost = recordLost(added.id, why.id, " Went quiet ");

    equal(lost.status, DealStatus.Lost);
    equal(lost.lossReasonId, why.id);
    equal(lost.lossNote, "Went quiet");
    assert(throws(() => recordLost(added.id, NO_ID)) instanceof ValidationError, "a loss needs a reason that exists");

    const reopened = recordReopened(added.id);

    equal(reopened.lossReasonId, null);
    equal(reopened.lossNote, null);

    const texts = dealHistory(added.id).map((change) => changeText(change, () => "Second"));

    equal(texts, ["Created in Second", "Marked won", "Reopened in Second", "Marked lost", "Reopened in Second"]);
    commitChecks();
  });

  test("the rpc functions do what the record functions do, as the current user", () => {
    setUp();

    const made = pipeline();
    const why = reason();
    const added = createDeal({ name: "Clinic rollout", amountCents: 500000, stageId: made.first.id });

    equal(added.ownerUserId, ADA.id, "a deal with no owner given is the current user's");
    equal(updateDeal(added.id, { ownerUserId: BEN.id }).ownerUserId, BEN.id);
    equal(moveDeal(added.id, made.third.id).stageId, made.third.id);
    equal(winDeal(added.id).status, DealStatus.Won);
    equal(reopenDeal(added.id).status, DealStatus.Open);
    equal(loseDeal(added.id, why.id, "Budget cut").lossNote, "Budget cut");
    equal(dealHistory(added.id).map((change) => change.changedByUserId), [ADA.id, ADA.id, ADA.id, ADA.id, ADA.id]);

    const stranger = throws(() => createDeal({ name: "Other", stageId: made.first.id, ownerUserId: NO_ID }));

    assert(stranger instanceof ValidationError, "an owner the users hook does not offer is refused");
  });

  test("onDealChanged is told each change with the deal before and after", () => {
    const events: DealEvent[] = [];

    setUp({ onDealChanged: (event) => events.push(event) });

    const made = pipeline();
    const why = reason();
    const added = deal(made.first.id);

    recordDealChanges(added.id, { amountCents: 100 });
    recordMove(added.id, made.second.id, { userId: BEN.id });
    recordMove(added.id, made.second.id, {}, 7);
    recordWon(added.id);
    recordReopened(added.id);
    recordLost(added.id, why.id);

    equal(events.map((event) => event.kind), [
      DealChangeKind.Created,
      DealChangeKind.Updated,
      DealChangeKind.Moved,
      DealChangeKind.Won,
      DealChangeKind.Reopened,
      DealChangeKind.Lost,
    ]);

    equal(events[0].before, null);
    equal(events[1].before?.amountCents, 1200000);
    equal(events[1].deal.amountCents, 100);
    equal(events[2].before?.stageId, made.first.id);
    equal(events[2].deal.stageId, made.second.id);
    equal(events[2].byUserId, BEN.id);
  });

  test("an onDealChanged hook that throws undoes the deal's write", () => {
    setUp();

    const made = pipeline();
    const added = deal(made.first.id);

    setUp({
      onDealChanged: () => {
        throw new Error("the app refused");
      },
    });

    equal(throws(() => recordMove(added.id, made.second.id)).message, "the app refused");
    equal(throws(() => recordWon(added.id)).message, "the app refused");
    equal(throws(() => recordDeal({ name: "Never", stageId: made.first.id })).message, "the app refused");

    const stored = findDeal(added.id);

    equal(stored.stageId, made.first.id);
    equal(stored.status, DealStatus.Open);
    equal(dealHistory(added.id).length, 1);
    equal(listDealsPage({ search: "Never" }, "created", true, 1, 10).total, 0);
  });

  test("the table's filters, search, order and pages", () => {
    setUp();

    const made = pipeline();
    const why = reason();
    const small = deal(made.first.id, { name: "Small order", amountCents: 100, expectedCloseOn: "2027-03-10" });
    const big = deal(made.second.id, { name: "Big order", amountCents: 900, ownerUserId: BEN.id, companyId: HARBOR.id });
    const gone = deal(made.second.id, { name: "Gone order", amountCents: 500, ownerUserId: null });

    recordLost(gone.id, why.id);

    const inPipeline = { pipelineId: made.pipeline.id };
    const byAmount = listDealsPage(inPipeline, "amount", true, 1, 2);

    equal(byAmount.total, 3);
    equal(byAmount.rows.map((row) => row.id), [big.id, gone.id]);
    equal(listDealsPage(inPipeline, "amount", true, 2, 2).rows.map((row) => row.id), [small.id]);
    equal(listDealsPage({ ...inPipeline, status: DealStatus.Lost }, "name", false, 1, 10).rows.map((row) => row.id), [gone.id]);
    equal(listDealsPage({ ...inPipeline, stageId: made.first.id }, "name", false, 1, 10).total, 1);
    equal(listDealsPage({ ...inPipeline, ownerUserId: BEN.id }, "name", false, 1, 10).rows.map((row) => row.id), [big.id]);
    equal(listDealsPage({ ...inPipeline, ownerUserId: null }, "name", false, 1, 10).rows.map((row) => row.id), [gone.id]);
    equal(listDealsPage({ ...inPipeline, closeMonth: "2027-03" }, "name", false, 1, 10).rows.map((row) => row.id), [small.id]);
    equal(listDealsPage({ ...inPipeline, search: "BIG" }, "name", false, 1, 10).rows.map((row) => row.id), [big.id]);

    const byCompany = filterOf(dealsQuery({ q: "harbor" }));

    equal(byCompany.companyIds, [HARBOR.id]);
    equal(listDealsPage({ ...inPipeline, ...byCompany }, "name", false, 1, 10).rows.map((row) => row.id), [big.id]);
    equal(listDealsPage({ ...inPipeline, search: "100%" }, "name", false, 1, 10).total, 0, "a percent sign is text");
  });

  test("an overdue deal is an open one past its expected close day", () => {
    setUp();

    const made = pipeline();
    const late = deal(made.first.id, { name: "Late", expectedCloseOn: "2020-01-01" });
    const won = deal(made.first.id, { name: "Won late", expectedCloseOn: "2020-01-01" });

    recordWon(won.id);

    const overdue = listDealsPage({ pipelineId: made.pipeline.id, closeMonth: "overdue" }, "name", false, 1, 10);

    equal(overdue.rows.map((row) => row.id), [late.id]);
  });

  test("a query string becomes filters, and anything else is no filter", () => {
    equal(dealsQuery({}), { status: "", stage: "", owner: "", close: "", q: "", sort: "created", dir: "desc" });
    equal(dealsQuery({ status: "won", owner: "none", close: "overdue", sort: "name", q: " dental " }), {
      status: "won",
      stage: "",
      owner: "none",
      close: "overdue",
      q: "dental",
      sort: "name",
      dir: "asc",
    });
    equal(dealsQuery({ status: "x", stage: "y", owner: "z", close: "2026-13", sort: "id", dir: "up" }).status, "");
    equal(dealsQuery({ sort: "amount" }).dir, "desc");
    equal(dealsQuery({ sort: "amount", dir: "asc" }).dir, "asc");
  });

  test("the export is a csv file of the deals the query shows", () => {
    setUp();

    const made = pipeline();
    const why = reason();
    const first = deal(made.first.id, { name: 'Say "hello", then', amountCents: 123450, companyId: HARBOR.id, contactId: MIRA.id });
    const risky = deal(made.first.id, { name: "=SUM(A1)", companyName: "Corner Bakery", ownerUserId: null });

    recordLost(risky.id, why.id);

    const file = exportDeals({ ...dealsQuery({ stage: made.first.id, sort: "name" }) });
    const lines = file.split("\r\n");

    equal(lines[0], "Deal,Company,Contact,Stage,Status,Amount,Expected close,Closed,Owner,Source,Loss reason,Created");
    equal(lines.length, 4, "a header, two deals and the last line's end");
    assert(lines[1].startsWith(`"'=SUM(A1)","Corner Bakery","","First",Lost,12000.00,,${localDay(new Date())},"",,"${why.name}",`), lines[1]);
    assert(lines[2].startsWith('"Say ""hello"", then","Harbor Dental","Mira Chen","First",Open,1234.50,,,"Ada Park",,"",'), lines[2]);
    assert(first.id !== risky.id);
  });

  test("the export prefixes a text a spreadsheet would run: =, +, -, @, tab or CR first, after leading spaces", () => {
    const risky = ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1+1", "\r=1+1", "  =1+1", " \t=1+1", "   @x", " -1"];

    for (const text of risky) {
      equal(csvText(text), `"'${text}"`, JSON.stringify(text));
    }

    for (const text of ["Harbor Dental", "a=b", "1-2", " plain", "", "x\t=1"]) {
      equal(csvText(text), `"${text}"`, JSON.stringify(text));
    }

    // A person's name comes from the app's hook as it is, so it reaches the file.
    setUp({ users: () => [{ id: ADA.id, name: "\t=HYPERLINK(1)" }, { id: BEN.id, name: "  +Ben" }] });

    const made = pipeline();

    deal(made.first.id, { name: "A", ownerUserId: ADA.id });
    deal(made.first.id, { name: "B", ownerUserId: BEN.id });

    const lines = exportDeals({ ...dealsQuery({ stage: made.first.id, sort: "name", dir: "asc" }) }).split("\r\n");

    assert(lines[1].includes(`,"'\t=HYPERLINK(1)",`), lines[1]);
    assert(lines[2].includes(`,"'  +Ben",`), lines[2]);
  });

  test("the facts a metrics package reads", () => {
    setUp();

    const made = pipeline();
    const why = reason();
    const open = deal(made.second.id, { name: "Open fact", amountCents: 4000, expectedCloseOn: "2027-02-01" });
    const created = new Date("2026-10-01T15:00:00Z");
    const moved = new Date("2026-10-11T15:00:00Z");
    const closed = new Date("2026-10-21T15:00:00Z");
    const cycle = recordDeal({ name: "Cycle", amountCents: 7000, stageId: made.first.id }, { at: created });

    recordMove(cycle.id, made.third.id, { at: moved });
    recordLost(cycle.id, why.id, null, { at: closed });

    const fact = openDealFacts().find((each) => each.id === open.id);

    equal(fact?.winProbability, 50);
    equal(fact?.stageName, "Second");
    equal(fact?.amountCents, 4000);
    equal(fact?.expectedCloseOn, "2027-02-01");
    equal(fact?.ownerUserId, ADA.id);
    assert(!openDealFacts().some((each) => each.id === cycle.id), "a lost deal is not an open fact");

    const day = localDay(closed);
    const report = closedDealFacts(day, day).find((each) => each.id === cycle.id);

    equal(report?.status, DealStatus.Lost);
    equal(report?.closedOn, day);
    equal(report?.createdOn, localDay(created));
    equal(report?.lossReasonName, why.name);
    equal(report?.stages.map((spell) => spell.stageName), ["First", "Third"]);
    equal(report?.stages[0].enteredAt.getTime(), created.getTime());
    equal(report?.stages[0].leftAt?.getTime(), moved.getTime());
    equal(report?.stages[1].leftAt?.getTime(), closed.getTime());
    equal(closedDealFacts("2020-01-01", "2020-01-02").length, 0);
  });

  test("a month of the table holds the deals that closed in it, and its won total is the report's", () => {
    setUp();

    const made = pipeline();
    const why = reason();
    const october = new Date("2026-10-14T15:00:00Z");
    const november = new Date("2026-11-09T15:00:00Z");
    const start = { at: new Date("2026-09-01T15:00:00Z") };

    // Won in October, each expected in another month.
    const early = recordDeal({ name: "Won early", amountCents: 250000, stageId: made.first.id, expectedCloseOn: "2026-11-20" }, start);
    const late = recordDeal({ name: "Won late", amountCents: 40000, stageId: made.first.id, expectedCloseOn: "2026-09-05" }, start);

    // Expected in October, and won in November, lost in October, or open.
    const next = recordDeal({ name: "Won next", amountCents: 900000, stageId: made.first.id, expectedCloseOn: "2026-10-30" }, start);
    const lost = recordDeal({ name: "Lost", amountCents: 70000, stageId: made.first.id, expectedCloseOn: "2026-10-30" }, start);
    const open = recordDeal({ name: "Open", amountCents: 3000, stageId: made.first.id, expectedCloseOn: "2026-10-30" }, start);

    recordWon(early.id, { at: october });
    recordWon(late.id, { at: october });
    recordWon(next.id, { at: november });
    recordLost(lost.id, why.id, null, { at: october });

    const month = localDay(october).slice(0, 7);
    const inMonth = { pipelineId: made.pipeline.id, closeMonth: month };
    const table = listDeals(inMonth, "name", false);

    equal(table.map((row) => row.name), ["Lost", "Open", "Won early", "Won late"]);
    equal(table.filter((row) => !inCloseMonth(row, month, "2026-12-24")), [], "the board's filter keeps the same deals");
    assert(!inCloseMonth(findDeal(next.id), month, "2026-12-24"), "a deal won in another month is not in the one it was expected in");

    const won = listDeals({ ...inMonth, status: DealStatus.Won }, "name", false);
    const facts = closedDealFacts(`${month}-01`, `${month}-31`)
      .filter((fact) => fact.pipelineId === made.pipeline.id && fact.status === DealStatus.Won);

    equal(won.reduce((sum, row) => sum + row.amountCents, 0), 290000);
    equal(won.reduce((sum, row) => sum + row.amountCents, 0), facts.reduce((sum, fact) => sum + fact.amountCents, 0));
    equal(won.map((row) => row.id).sort(), facts.map((fact) => fact.id).sort());

    const csv = exportDeals({ ...dealsQuery({ close: month, status: "won", sort: "name" }) });

    assert(csv.includes("Won early") && csv.includes("Won late"), "the export holds the deals won in the month");
    assert(!csv.includes("Won next"), "and not the one won in the next");

    // The close order is by the same day: the day won, then the day expected.
    const byClose = listDeals({ pipelineId: made.pipeline.id }, "close", false).map((row) => row.name);

    equal(byClose.indexOf("Won next") > byClose.indexOf("Open"), true, "won Nov 9 comes after expected Oct 30");
    equal(closeDayOf(findDeal(next.id)), localDay(november));
    equal(closeDayOf(findDeal(open.id)), "2026-10-30");
  });

  test("the stages of many deals are read at once, and the age order is the days the column shows", () => {
    setUp();

    const made = pipeline();
    const created = new Date("2026-10-01T15:00:00Z");
    const moved = new Date("2026-10-11T15:00:00Z");
    const closed = new Date("2026-10-13T15:00:00Z");
    const quick = recordDeal({ name: "Quick", stageId: made.first.id }, { at: created });
    const slow = recordDeal({ name: "Slow", stageId: made.second.id }, { at: moved });
    const fresh = deal(made.first.id, { name: "Fresh" });

    recordMove(quick.id, made.third.id, { at: moved });
    recordWon(quick.id, { at: closed });

    const spells = stageSpells([quick.id, slow.id, NO_ID, "not an id"]);

    equal(Object.keys(spells).sort(), [quick.id, slow.id].sort());
    equal(spells[quick.id].map((spell) => spell.stageName), ["First", "Third"]);
    equal(spells[quick.id][0].leftAt?.getTime(), moved.getTime());
    equal(spells[quick.id][1].leftAt?.getTime(), closed.getTime());
    equal(spells[slow.id].map((spell) => [spell.stageName, spell.leftAt]), [["Second", null]]);
    equal(stageSpells([]), {});

    // Quick took 12 days to close, Slow has been open since October 11, and
    // Fresh was added today.
    const oldest = listDeals({ pipelineId: made.pipeline.id }, "age", true).map((row) => row.id);

    equal(oldest, [slow.id, quick.id, fresh.id]);
    equal(listDeals({ pipelineId: made.pipeline.id }, "age", false).map((row) => row.id), [fresh.id, quick.id, slow.id]);
    equal(dealsQuery({ sort: "age" }).dir, "desc");
  });

  test("a place between two cards", () => {
    equal(rankBetween(null, null), 0);
    equal(rankBetween(null, 4), 3);
    equal(rankBetween(4, null), 5);
    equal(rankBetween(2, 3), 2.5);
  });
});
