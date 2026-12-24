import { NotFoundError, test, assert, equal, throws } from "@elements/app";
import { recordDealChanges, recordLost, recordMove } from "./deals";
import { IDLE_DAYS, withCardBadges } from "./models";
import boardLoad from "./pages/board";
import { Board } from "./pages/board/template";
import dealLoad from "./pages/deal";
import { Deal } from "./pages/deal/template";
import dealsLoad, { DEALS_PAGE_SIZE } from "./pages/deals";
import { Deals } from "./pages/deals/template";
import newLoad from "./pages/new";
import { New } from "./pages/new/template";
import pipelinesLoad from "./pages/pipelines";
import { Pipelines } from "./pages/pipelines/template";
import { ADA, BEN, HARBOR, MIRA, NO_ID, RESPONSE, deal, pipeline, reason, request, setUp } from "./test-data";

/* The addresses an app's pages pass to the templates. Each has a start no
   template writes. */
const LINKS = {
  board: "/y-board",
  deals: "/y-deals",
  newDeal: "/y-new",
  deal: (id: string) => `/y-deal/${id}`,
  company: (id: string) => `/y-company/${id}`,
  contact: (id: string) => `/y-contact/${id}`,
};

/* Every href of a page. */
function links(page: string): string[] {
  return [...page.matchAll(/href=['"]([^'"]*)['"]/g)].map((match) => match[1]);
}

/* A page without the comments the renderer leaves between pieces of text. */
function clean(page: string): string {
  return page.replace(/<!--.*?-->/g, "");
}

/* The hrefs of a page that are not an app's address and not a link to the
   page itself with other filters. A page of the package has none. */
function strays(page: string): string[] {
  return links(page).filter((href) => !href.startsWith("/y-") && !href.startsWith("?") && !href.startsWith("#"));
}

test("pages", () => {
  test("the board holds the open deals of every stage and links only where the app says", () => {
    setUp();

    const made = pipeline();
    const why = reason();
    const open = deal(made.first.id, { name: "Open card", companyId: HARBOR.id });
    const typed = deal(made.second.id, { name: "Typed card", companyName: "Corner Bakery" });
    const lost = deal(made.first.id, { name: "Lost card" });

    recordLost(lost.id, why.id);

    const data = boardLoad(request({}, { pipeline: made.pipeline.id }), RESPONSE);
    const held = data.deals.toArray().map((each) => each.id);

    assert(held.includes(open.id) && held.includes(typed.id), "the open deals are on the board");
    assert(!held.includes(lost.id), "a lost deal is not");
    equal(data.filter.pipeline, made.pipeline.id);
    equal(data.names.companies[HARBOR.id], "Harbor Dental");
    equal(data.idleDays, null, "no lastActivity hook, no word about activity");
    equal(data.manages[ADA.id], true);

    const page = clean(new Board({ data, links: LINKS }).toHtml());

    assert(page.includes("Open card") && page.includes("Typed card"), "the cards are drawn");
    assert(page.includes("Corner Bakery"), "a typed company is drawn");
    assert(!page.includes("Lost card"));
    assert(!page.includes("No activity in"));
    assert(links(page).includes(`/y-deal/${open.id}`));
    assert(links(page).includes(`/y-company/${HARBOR.id}`));
    assert(links(page).includes("/y-new") && links(page).includes("/y-deals"));
    equal(strays(page), []);

    const plain = clean(new Board({ data, links: { ...LINKS, company: null } }).toHtml());

    assert(plain.includes("<span>Harbor Dental</span>"), "with no company page the name is text");
    assert(!links(plain).some((href) => href.startsWith("/y-company/")));
  });

  test("a card shows the count an app puts on it, read again each time it is asked", () => {
    setUp();

    const made = pipeline();
    const counted = deal(made.first.id, { name: "Counted card" });
    const data = boardLoad(request({}, { pipeline: made.pipeline.id }), RESPONSE);

    equal(data.title, "Pipeline");
    equal(data.cardBadges, {}, "load puts no count on a card");
    assert(!new Board({ data, links: LINKS }).toHtml().includes("crm-deals-card-badge"));

    let count = 3;
    const badged = withCardBadges(data, () => ({ [counted.id]: { count, label: `${count} unread messages` } }));
    const page = clean(new Board({ data: badged, links: LINKS }).toHtml());

    assert(page.includes("aria-label='3 unread messages'") || page.includes('aria-label="3 unread messages"'));
    equal(badged.deals, data.deals, "every other member is the board's own");

    count = 0;
    equal(badged.cardBadges[counted.id].count, 0, "the app's function is asked again");
    assert(!new Board({ data: badged, links: LINKS }).toHtml().includes("crm-deals-card-badge"), "0 draws nothing");
  });

  test("the board's owner filter starts where the app says, and the address overrides it", () => {
    setUp();

    equal(boardLoad(request(), RESPONSE).filter.owner, "");
    equal(boardLoad(request(), RESPONSE, { defaultOwner: ADA.id }).filter.owner, ADA.id);
    equal(boardLoad(request({}, { owner: "" }), RESPONSE, { defaultOwner: ADA.id }).filter.owner, "");
    equal(boardLoad(request({}, { owner: BEN.id }), RESPONSE, { defaultOwner: ADA.id }).filter.owner, BEN.id);
    equal(boardLoad(request({}, { owner: "none", close: "overdue", q: " dental " }), RESPONSE).filter, {
      pipeline: "",
      owner: "none",
      close: "overdue",
      q: "dental",
    });
    equal(boardLoad(request({}, { owner: BEN.id }), RESPONSE, { onlyOwner: ADA.id }).filter.owner, "");
    equal(boardLoad(request({}, { close: "2026-13", pipeline: NO_ID }), RESPONSE).filter.close, "");
  });

  test("with a lastActivity hook a card says how long its deal has been quiet", () => {
    const quiet = new Date(Date.now() - (IDLE_DAYS + 6) * 86400000);
    const lively = new Date();
    let busyId = "";

    setUp({ lastActivity: (ids) => (ids.includes(busyId) ? { [busyId]: lively } : {}) });

    const made = pipeline();
    const busy = deal(made.first.id, { name: "Busy card" });
    const old = deal(made.first.id, { name: "Old card" });

    busyId = busy.id;
    recordDealChanges(old.id, {}, {});

    const fresh = boardLoad(request({}, { pipeline: made.pipeline.id }), RESPONSE);

    equal(fresh.idleDays?.[busy.id], 0);
    equal(fresh.idleDays?.[old.id], 0, "a deal with no activity counts from the day it was created");

    setUp({ lastActivity: () => ({ [busy.id]: quiet }) });

    const data = boardLoad(request({}, { pipeline: made.pipeline.id }), RESPONSE);
    const page = clean(new Board({ data, links: LINKS }).toHtml());

    equal(data.idleDays?.[busy.id], IDLE_DAYS + 6);
    assert(page.includes(`No activity in ${IDLE_DAYS + 6} days`), "the quiet deal says so");
  });

  test("the deals table pages, shows the last page for one past it, and links only where the app says", () => {
    setUp();

    const made = pipeline();
    const why = reason();
    const first = deal(made.first.id, { name: "Table deal", companyId: HARBOR.id });
    const lost = deal(made.second.id, { name: "Lost table deal" });

    recordLost(lost.id, why.id);

    const data = dealsLoad(request({}, { stage: made.first.id }), RESPONSE);

    equal(data.total, 1);
    equal(data.deals.map((each) => each.id), [first.id]);
    equal(data.pageSize, DEALS_PAGE_SIZE);
    equal(data.canExport, true);
    equal(dealsLoad(request({}, { stage: made.first.id, page: "9" }), RESPONSE).page, 1, "a page past the last is the last");
    equal(dealsLoad(request({}, { status: "lost", stage: made.second.id }), RESPONSE).deals.map((each) => each.id), [lost.id]);
    equal(dealsLoad(request(), RESPONSE, { defaultOwner: BEN.id }).query.owner, BEN.id);

    const page = clean(new Deals({ data, links: LINKS }).toHtml());

    assert(page.includes("Table deal") && page.includes("Harbor Dental") && page.includes("Ada Park"));
    assert(links(page).includes(`/y-deal/${first.id}`));
    assert(links(page).includes(`/y-company/${HARBOR.id}`));
    assert(links(page).includes("/y-board") && links(page).includes("/y-new"));
    assert(links(page).some((href) => href.startsWith("?") && href.includes("sort=amount")), "a heading orders the table");
    equal(strays(page), []);

    const empty = clean(new Deals({ data: dealsLoad(request({}, { q: "no such deal anywhere" }), RESPONSE), links: LINKS }).toHtml());

    assert(empty.includes("No deals match these filters"));
    equal(strays(empty), []);
  });

  test("a deal's page shows its facts, its steps and its history, and the app's regions", () => {
    setUp();

    const made = pipeline();
    const added = deal(made.first.id, { name: "Page deal", companyId: HARBOR.id, contactId: MIRA.id, expectedCloseOn: "2027-03-09" });

    recordMove(added.id, made.second.id, { userId: BEN.id });

    const data = dealLoad(request({ id: added.id }), RESPONSE);

    equal(data.title, "Page deal");
    equal(data.deals.toArray().map((each) => each.id), [added.id]);
    equal(data.changes.toArray().length, 2);
    equal(data.canManage, true);

    const page = clean(new Deal({ data, links: LINKS }).toHtml());

    assert(page.includes("Page deal") && page.includes("$12,000") && page.includes("Mar 9, 2027"));
    assert(page.includes("Moved from First to Second") && page.includes("Created in First"));
    assert(page.includes("Ben Ortiz"), "the history names who moved it");
    assert(/aria-current=['"]step['"]/.test(page), "the deal's stage is marked");
    assert(links(page).includes(`/y-company/${HARBOR.id}`) && links(page).includes(`/y-contact/${MIRA.id}`));
    assert(links(page).includes("/y-board"));
    equal(strays(page), []);

    const plain = clean(new Deal({ data, links: { ...LINKS, company: null, contact: null } }).toHtml());

    assert(plain.includes("Harbor Dental") && plain.includes("Mira Chen"));
    assert(!links(plain).some((href) => href.startsWith("/y-company/") || href.startsWith("/y-contact/")));
    assert(throws(() => dealLoad(request({ id: NO_ID }), RESPONSE)) instanceof NotFoundError);
    assert(throws(() => dealLoad(request({ id: "nothing" }), RESPONSE)) instanceof NotFoundError);
    assert(throws(() => dealLoad(request({ id: added.id }), RESPONSE, { onlyOwner: BEN.id })) instanceof NotFoundError);
  });

  test("the new deal page starts with the first stage and the current user, and what the address names", () => {
    setUp();

    const made = pipeline();
    const data = newLoad(request({}, { stage: made.second.id, company: HARBOR.id, contact: MIRA.id }), RESPONSE);

    equal(data.start, { stageId: made.second.id, ownerUserId: ADA.id, companyId: HARBOR.id, contactId: MIRA.id });
    equal(data.names.companies[HARBOR.id], "Harbor Dental");
    equal(data.hasCompanies, true);
    assert(newLoad(request(), RESPONSE).start.stageId !== "", "the first stage of the first pipeline");

    const page = clean(new New({ data, links: LINKS }).toHtml());

    assert(page.includes("Create deal"));
    assert(links(page).includes("/y-board"));
    equal(strays(page), []);

    // With no directory the company and the contact are typed.
    setUp({ companies: undefined, contacts: undefined });

    const alone = newLoad(request({}, { company: HARBOR.id }), RESPONSE);

    equal(alone.hasCompanies, false);
    equal(alone.start.companyId, "");
    assert(/name=['"]companyName['"]/.test(clean(new New({ data: alone, links: LINKS }).toHtml())), "the company is typed");
  });

  test("the package is a whole pipeline with no hook but authorize", () => {
    setUp({ currentUserId: undefined, users: undefined, companies: undefined, contacts: undefined });

    const made = pipeline();
    const added = deal(made.first.id, { name: "Alone deal", ownerUserId: null, companyName: "Corner Bakery", contactName: "Sam Field" });
    const board = boardLoad(request({}, { pipeline: made.pipeline.id }), RESPONSE);

    equal(board.users, []);
    equal(board.currentUserId, null);
    equal(board.hasDirectory, false);
    assert(clean(new Board({ data: board, links: { ...LINKS, company: null } }).toHtml()).includes("Corner Bakery"));

    const page = clean(new Deal({ data: dealLoad(request({ id: added.id }), RESPONSE), links: { ...LINKS, company: null, contact: null } }).toHtml());

    assert(page.includes("Corner Bakery") && page.includes("Sam Field"));
    assert(clean(new Deals({ data: dealsLoad(request({}, { q: "corner" }), RESPONSE), links: LINKS }).toHtml()).includes("Alone deal"));
  });

  test("the pipelines page lists every pipeline with its stages, and the loss reasons", () => {
    setUp();

    const made = pipeline();
    const why = reason();
    const data = pipelinesLoad(request(), RESPONSE);
    const page = clean(new Pipelines({ data, links: LINKS }).toHtml());

    equal(data.title, "Pipelines");
    assert(page.includes(made.pipeline.name) && page.includes("First") && page.includes("20% chance to win"));
    assert(page.includes(why.name));
    assert(links(page).includes("/y-board"));
    equal(strays(page), []);
  });
});
