import { ForbiddenError, LiveTable, LiveView, NotFoundError, Sql, ValidationError, db, sql } from "@elements/app";
import { checkedAmount, checkedId, checkedName, isId, optionalDay, optionalId, typed } from "./checks";
import { authorize, companies, contacts, currentUser, people, reportChange, requireUser } from "./configure";
import {
  Actor,
  CrmDealsAction,
  DEAL_SOURCES,
  Deal,
  DealChange,
  DealChangeKind,
  DealChanges,
  DealFilter,
  DealSort,
  DealSource,
  DealStatus,
  DealsScope,
  DirectoryEntry,
  DirectoryNames,
  NewDeal,
  Paged,
  isMonth,
  localDay,
} from "./models";

/* The columns of a deal, for a query that reads crmDeals.deals as `d`
   joined to its stage as `s`. */
function dealColumns(): Sql {
  return sql`
    d.id,
    d.createdAt,
    d.updatedAt,
    d.name,
    d.amountCents::float8 as amountCents,
    d.expectedCloseOn::text as expectedCloseOn,
    d.status,
    d.stageId,
    s.pipelineId,
    d.boardRank,
    d.ownerUserId,
    d.companyId,
    d.companyName,
    d.contactId,
    d.contactName,
    d.source,
    d.lossReasonId,
    d.lossNote,
    d.closedOn::text as closedOn
  `;
}

/* The deals a where clause keeps. tail is an order, a limit or a lock. */
function selectDeals(where: Sql, tail: Sql = sql``): Sql {
  return sql`
    select ${dealColumns()}
    from crmDeals.deals d
    join crmDeals.stages s on s.id = d.stageId
    where ${where}
    ${tail}
  `;
}

/* The rows a live view of deals holds. A view is opened on one deal, on
   the deals of one status, or on those of one status and one owner. */
function liveDealsSelect(partition: Partial<Deal>): Sql {
  const filters: Sql[] = [sql`true`];

  // An id or an owner that is not the text of an id names no row, so the
  // view holds none.
  if (partition.id) {
    filters.push(isId(partition.id) ? sql`d.id = ${partition.id}` : sql`false`);
  }

  if (partition.status) {
    filters.push(sql`d.status = ${partition.status}`);
  }

  if (partition.ownerUserId) {
    filters.push(isId(partition.ownerUserId) ? sql`d.ownerUserId = ${partition.ownerUserId}` : sql`false`);
  }

  return selectDeals(sql.join(filters, sql` and `));
}

/* What the board sends when a card is dropped: the deal with the stage and
   the place it was dropped at. Only the id and those two are read from it.
   Its owner, pipeline, status and every other field are the browser's word,
   so who may move the deal and which stages it may go to are decided from
   the stored row. */
function moveLive(item: Deal): Deal {
  requireUser();

  const dealId = sentDealId(item.id);
  const stageId = checkedId(item.stageId, "A deal's stage");

  authorizeMove(dealId, stageId);

  if (typeof item.boardRank !== "number" || !Number.isFinite(item.boardRank)) {
    throw new ValidationError("A card's place on the board is a number.");
  }

  return recordMove(dealId, stageId, { userId: currentUser() }, item.boardRank);
}

/**
 * The deals a page keeps current. Every write to crmDeals.deals reaches the
 * open pages that show the row, on every app server. A page writes one
 * thing through a view: the stage and the place of a card that was dropped
 * on the board. Every other write is a function of this file.
 */
export const liveDeals: LiveTable<Deal> = new LiveTable<Deal>({
  table: "crmDeals.deals",
  channel: "crm_deals_deals",
  select: liveDealsSelect,

  insert: () => {
    throw new ForbiddenError();
  },

  update: moveLive,

  delete: () => {
    throw new ForbiddenError();
  },
});

/**
 * The history a deal's page keeps current. Nothing is written through it:
 * the functions that change a deal write its history.
 */
export const liveDealChanges: LiveTable<DealChange> = new LiveTable<DealChange>({
  table: "crmDeals.dealChanges",
  channel: "crm_deals_deal_changes",

  select: ({ dealId }) => sql`
    select
      c.id,
      c.dealId,
      c.changedAt,
      c.changedByUserId,
      c.fromStageId,
      c.fromStatus,
      c.toStageId,
      c.toStatus
    from crmDeals.dealChanges c
    where c.dealId = ${dealId ?? null}::uuid
  `,

  insert: () => {
    throw new ForbiddenError();
  },

  update: () => {
    throw new ForbiddenError();
  },

  delete: () => {
    throw new ForbiddenError();
  },
});

/**
 * A live view of the open deals, for a board. With an ownerUserId it holds
 * that person's deals only, and no other deal is ever sent to the page.
 * The caller has authorized the read.
 *
 * @server
 */
export function openDealsView(ownerUserId: string | null = null): LiveView<Deal> {
  if (ownerUserId === null) {
    return liveDeals.view({ status: DealStatus.Open });
  }

  return liveDeals.view({ status: DealStatus.Open, ownerUserId });
}

/**
 * A live view of one deal, for its page. With an ownerUserId the deal is in
 * the view only while that person owns it. The caller has authorized the read.
 *
 * @server
 */
export function dealView(id: string, ownerUserId: string | null = null): LiveView<Deal> {
  if (ownerUserId === null) {
    return liveDeals.view({ id });
  }

  return liveDeals.view({ id, ownerUserId });
}

/**
 * A live view of one deal's history. The caller has authorized the read.
 *
 * @server
 */
export function dealChangesView(dealId: string): LiveView<DealChange> {
  return liveDealChanges.view({ dealId });
}

/**
 * The deal with an id. It throws a NotFoundError when no deal has the id.
 *
 * @server
 */
export function findDeal(id: string): Deal {
  if (!isId(id)) {
    throw new NotFoundError("No deal has that id.");
  }

  return db.query<Deal>(selectDeals(sql`d.id = ${id}`)).firstOrThrow("No deal has that id.");
}

/* The id of a deal as a browser sent it to a function it reaches. A value
   that is not the text of a row id names no deal and throws the
   NotFoundError before the authorize hook is asked. The value is not
   converted, so the id the hook is asked about and the id written are this
   one value. */
function sentDealId(id: unknown): string {
  if (!isId(id)) {
    throw new NotFoundError("No deal has that id.");
  }

  return id;
}

/* An id among the changes to a deal: undefined when the field was left
   out, so the deal keeps what it has, null for none, or the checked id. */
function changedId(id: string | null | undefined, what: string): string | null | undefined {
  return id === undefined ? undefined : optionalId(id, what);
}

/* The deal a browser named by an id that passed sentDealId, for an action.
   For an id no deal has, the hook is asked about the action with no one
   deal, as for everyone's deals. A person it refuses, such as a rep who has
   only their own deals, gets the ForbiddenError another person's deal
   gives, so the answer does not say whether the id names a deal. Only a
   person it allows gets the NotFoundError. The caller then asks the hook
   about the deal returned. */
function dealNamed(id: string, action: CrmDealsAction): Deal {
  const deal = db.query<Deal>(selectDeals(sql`d.id = ${id}`)).first();

  if (!deal) {
    authorize(action);

    throw new NotFoundError("No deal has that id.");
  }

  return deal;
}

/* The deal with an id, with its row locked until the transaction ends, so
   two people who change one deal at once are served one after the other. */
function lockDeal(id: string): Deal {
  if (!isId(id)) {
    throw new NotFoundError("No deal has that id.");
  }

  // The lock is taken on the deal's row alone and the deal is read after
  // it. A lock taken in a query that also joins the stage finds no row when
  // the other person's write changed the stage while this one waited.
  db.query`
    select d.id
    from crmDeals.deals d
    where d.id = ${id}
    for update
  `.firstOrThrow("No deal has that id.");

  return findDeal(id);
}

/* Text a person typed as a pattern that matches it anywhere in a column. */
function containing(text: string): string {
  return `%${text.replace(/[\\%_]/g, (found) => `\\${found}`)}%`;
}

/* A deal's close day as closeDayOf gives it: the day a won or lost deal
   closed, and the day an open deal is expected to close. */
function closeDay(): Sql {
  return sql`
    case
      when d.status = ${DealStatus.Open} then d.expectedCloseOn
      else d.closedOn
    end
  `;
}

/* The where clause of a deal filter. */
function dealFilter(filter: DealFilter): Sql {
  const filters: Sql[] = [sql`true`];

  if (filter.status !== undefined) {
    filters.push(sql`d.status = ${filter.status}`);
  }

  if (filter.pipelineId !== undefined) {
    filters.push(sql`s.pipelineId = ${checkedId(filter.pipelineId, "A pipeline")}`);
  }

  if (filter.stageId !== undefined) {
    filters.push(sql`d.stageId = ${checkedId(filter.stageId, "A stage")}`);
  }

  if (filter.ownerUserId === null) {
    filters.push(sql`d.ownerUserId is null`);
  }

  if (typeof filter.ownerUserId === "string") {
    filters.push(sql`d.ownerUserId = ${checkedId(filter.ownerUserId, "An owner")}`);
  }

  if (filter.closeMonth === "overdue") {
    filters.push(sql`
      d.status = ${DealStatus.Open}
      and d.expectedCloseOn < ${localDay(new Date())}::date
    `);
  }

  if (isMonth(filter.closeMonth)) {
    filters.push(sql`to_char(${closeDay()}, 'YYYY-MM') = ${filter.closeMonth}`);
  }

  const search = (filter.search ?? "").trim();

  if (search !== "") {
    const pattern = containing(search);

    filters.push(sql`(
      d.name ilike ${pattern}
      or d.companyName ilike ${pattern}
      or d.companyId = any(${filter.companyIds ?? []}::uuid[])
    )`);
  }

  return sql.join(filters, sql` and `);
}

/* The order by of the deals table. The id comes last, so no two rows share
   a place. */
function dealOrder(sort: DealSort, descending: boolean): Sql {
  const way = descending ? sql`desc` : sql`asc`;

  if (sort === "name") {
    return sql`order by lower(d.name) ${way}, d.id`;
  }

  if (sort === "amount") {
    return sql`order by d.amountCents ${way}, d.id`;
  }

  if (sort === "close") {
    return sql`order by ${closeDay()} ${way} nulls last, d.id`;
  }

  // The days the Age column shows: from the day a deal was created to the
  // day it closed, or to today while it is open.
  if (sort === "age") {
    return sql`
      order by
        greatest(coalesce(d.closedOn, ${localDay(new Date())}::date) - d.createdAt::date, 0) ${way},
        d.id
    `;
  }

  if (sort === "stage") {
    return sql`order by s.position ${way}, d.boardRank, d.id`;
  }

  return sql`order by d.createdAt ${way}, d.id`;
}

/**
 * One page of the deals that pass a filter, in an order, and how many deals
 * pass the filter. page counts from 1.
 *
 * @server
 */
export function listDealsPage(
  filter: DealFilter,
  sort: DealSort,
  descending: boolean,
  page: number,
  pageSize: number,
): Paged<Deal> {
  const where = dealFilter(filter);

  const counted = db.query<{ total: number }>`
    select count(*)::int as total
    from crmDeals.deals d
    join crmDeals.stages s on s.id = d.stageId
    where ${where}
  `.firstOrThrow();

  const tail = sql`
    ${dealOrder(sort, descending)}
    limit ${pageSize}::int
    offset ${(page - 1) * pageSize}::int
  `;

  return {
    rows: db.query<Deal>(selectDeals(where, tail)).all(),
    total: counted.total,
  };
}

/**
 * Every deal that passes a filter, in an order. An export reads it.
 *
 * @server
 */
export function listDeals(filter: DealFilter = {}, sort: DealSort = "created", descending: boolean = true): Deal[] {
  return db.query<Deal>(selectDeals(dealFilter(filter), dealOrder(sort, descending))).all();
}

/**
 * The history of a deal, the first change first.
 *
 * @server
 */
export function dealHistory(dealId: string): DealChange[] {
  return db.query<DealChange>`
    select
      c.id,
      c.dealId,
      c.changedAt,
      c.changedByUserId,
      c.fromStageId,
      c.fromStatus,
      c.toStageId,
      c.toStatus
    from crmDeals.dealChanges c
    where c.dealId = ${checkedId(dealId, "A deal's history")}
    order by
      c.changedAt,
      c.id
  `.all();
}

/* The names of directory entries by id. */
function byId(entries: DirectoryEntry[]): Record<string, string> {
  const names: Record<string, string> = {};

  for (const entry of entries) {
    names[entry.id] = entry.name;
  }

  return names;
}

function distinct(ids: (string | null)[]): string[] {
  const found: string[] = [];

  for (const id of ids) {
    if (id !== null && !found.includes(id)) {
      found.push(id);
    }
  }

  return found;
}

/**
 * The names of the companies and contacts of deals, from the app's
 * directory hooks. Each hook is asked once, for every id together.
 *
 * @server
 */
export function directoryNames(deals: Deal[]): DirectoryNames {
  return {
    companies: byId(companies({ ids: distinct(deals.map((deal) => deal.companyId)) })),
    contacts: byId(contacts({ ids: distinct(deals.map((deal) => deal.contactId)) })),
  };
}

/* The stage a deal is put in, or a ValidationError. An archived stage
   takes no deal. */
function openStage(stageId: string): { id: string; pipelineId: string } {
  const stage = db.query<{ id: string; pipelineId: string; archived: boolean }>`
    select
      s.id,
      s.pipelineId,
      s.archivedAt is not null as archived
    from crmDeals.stages s
    where s.id = ${checkedId(stageId, "A deal's stage")}
  `.first();

  if (!stage) {
    throw new ValidationError("No stage has that id.");
  }

  if (stage.archived) {
    throw new ValidationError("That stage is archived. Choose another stage.");
  }

  return stage;
}

/* The first stage of the first pipeline, where a deal with no stage starts. */
function firstStage(): string {
  const stage = db.query<{ id: string }>`
    select s.id
    from crmDeals.stages s
    join crmDeals.pipelines p on p.id = s.pipelineId
    where
      s.archivedAt is null
      and p.archivedAt is null
    order by
      p.position,
      s.position
    limit 1
  `.first();

  if (!stage) {
    throw new ValidationError("Add a pipeline with a stage before the first deal.");
  }

  return stage.id;
}

/* A place over every card of a stage's column. */
function topRank(stageId: string): number {
  const top = db.query<{ rank: number }>`
    select coalesce(min(d.boardRank), 1) - 1 as rank
    from crmDeals.deals d
    where d.stageId = ${stageId}
  `.firstOrThrow();

  return top.rank;
}

function checkedSource(source: DealSource | null | undefined): DealSource | null {
  if (source === null || source === undefined) {
    return null;
  }

  if (!DEAL_SOURCES.includes(source)) {
    throw new ValidationError("That is not a deal source.");
  }

  return source;
}

/* A company or a contact as a deal stores it: an id from the directory or
   a typed name, never both. */
function party(id: string | null | undefined, name: string | null | undefined, what: string): [string | null, string | null] {
  const checked = optionalId(id, what);
  const given = typed(name);

  if (checked !== null && given !== null) {
    throw new ValidationError(`${what} is one from the directory or a typed name, not both.`);
  }

  return [checked, given];
}

/* Writes one row of a deal's history. */
function writeChange(before: Deal | null, after: Deal, actor: Actor): void {
  db.query`
    insert into crmDeals.dealChanges (
      dealId,
      changedAt,
      changedByUserId,
      fromStageId,
      fromStatus,
      toStageId,
      toStatus
    ) values (
      ${after.id},
      coalesce(${actor.at ?? null}::timestamptz, clock_timestamp()),
      ${actor.userId ?? null}::uuid,
      ${before?.stageId ?? null}::uuid,
      ${before?.status ?? null}::text,
      ${after.stageId},
      ${after.status}
    )
  `;
}

/**
 * Adds a deal, with no access check. An app calls it from a seed or a job.
 * The deal is open, at the top of its stage's column, and its history
 * starts with the row that says it was created.
 *
 * @server
 */
export function recordDeal(input: NewDeal, actor: Actor = {}): Deal {
  return addDeal(input, actor, null);
}

/**
 * Adds a deal as recordDeal does, with an id the caller chose. Only the
 * sample data uses it: its deals have fixed ids, so a second run finds them
 * and adds nothing. With a null id the database assigns one.
 *
 * @server
 */
export function addDeal(input: NewDeal, actor: Actor, id: string | null): Deal {
  const name = checkedName(input.name, "A deal");
  const amountCents = checkedAmount(input.amountCents ?? 0);
  const expectedCloseOn = optionalDay(input.expectedCloseOn, "The expected close day");
  const ownerUserId = optionalId(input.ownerUserId, "A deal's owner");
  const [companyId, companyName] = party(input.companyId, input.companyName, "A deal's company");
  const [contactId, contactName] = party(input.contactId, input.contactName, "A deal's contact");
  const source = checkedSource(input.source);

  return db.tx(() => {
    const stage = openStage(input.stageId ?? firstStage());

    const added = db.query<{ id: string }>`
      insert into crmDeals.deals (
        id,
        createdAt,
        name,
        amountCents,
        expectedCloseOn,
        stageId,
        boardRank,
        ownerUserId,
        companyId,
        companyName,
        contactId,
        contactName,
        source
      ) values (
        coalesce(${id}::uuid, uuidGenerateV7()),
        coalesce(${actor.at ?? null}::timestamptz, now()),
        ${name},
        ${amountCents}::bigint,
        ${expectedCloseOn}::date,
        ${stage.id},
        ${topRank(stage.id)}::float8,
        ${ownerUserId}::uuid,
        ${companyId}::uuid,
        ${companyName}::text,
        ${contactId}::uuid,
        ${contactName}::text,
        ${source}::text
      )
      returning id
    `.firstOrThrow();

    const deal = findDeal(added.id);

    writeChange(null, deal, actor);
    reportChange({ kind: DealChangeKind.Created, deal, before: null, byUserId: actor.userId ?? null });

    return deal;
  });
}

/* The value a change leaves in a field: the given one, or the stored one
   when the field was left out. */
function kept<T>(given: T | undefined, stored: T): T {
  return given === undefined ? stored : given;
}

/**
 * Changes a deal's own fields, with no access check. A field left out keeps
 * its value. Setting a companyId removes a typed companyName, and setting a
 * companyName removes the companyId. A contact is the same.
 *
 * @server
 */
export function recordDealChanges(id: string, changes: DealChanges, actor: Actor = {}): Deal {
  return db.tx(() => {
    const before = lockDeal(id);
    const name = checkedName(kept(changes.name, before.name), "A deal");
    const amountCents = checkedAmount(kept(changes.amountCents, before.amountCents));
    const expectedCloseOn = optionalDay(kept(changes.expectedCloseOn, before.expectedCloseOn), "The expected close day");
    const ownerUserId = optionalId(kept(changes.ownerUserId, before.ownerUserId), "A deal's owner");
    const source = checkedSource(kept(changes.source, before.source));

    // A company given one way replaces the company stored the other way.
    const [companyId, companyName] = party(
      kept(changes.companyId, typed(changes.companyName) === null ? before.companyId : null),
      kept(changes.companyName, optionalId(changes.companyId, "A deal's company") === null ? before.companyName : null),
      "A deal's company",
    );

    const [contactId, contactName] = party(
      kept(changes.contactId, typed(changes.contactName) === null ? before.contactId : null),
      kept(changes.contactName, optionalId(changes.contactId, "A deal's contact") === null ? before.contactName : null),
      "A deal's contact",
    );

    db.query`
      update crmDeals.deals
      set
        name = ${name},
        amountCents = ${amountCents}::bigint,
        expectedCloseOn = ${expectedCloseOn}::date,
        ownerUserId = ${ownerUserId}::uuid,
        companyId = ${companyId}::uuid,
        companyName = ${companyName}::text,
        contactId = ${contactId}::uuid,
        contactName = ${contactName}::text,
        source = ${source}::text
      where id = ${before.id}
    `;

    const deal = findDeal(before.id);

    reportChange({ kind: DealChangeKind.Updated, deal, before, byUserId: actor.userId ?? null });

    return deal;
  });
}

/**
 * Moves an open deal to a stage, with no access check, and writes the move
 * to its history. boardRank is the card's place in the stage's column, and
 * with none the card goes to the top. A deal moved within its own stage
 * changes place only. A won or lost deal does not move.
 *
 * Two people who move one deal at once are served one after the other, and
 * the later move starts from where the earlier one left the deal, so the
 * later one wins and the history holds both.
 *
 * @server
 */
export function recordMove(id: string, stageId: string, actor: Actor = {}, boardRank?: number): Deal {
  return db.tx(() => {
    const before = lockDeal(id);

    if (before.status !== DealStatus.Open) {
      throw new ValidationError(`This deal is ${before.status}. Reopen it before it moves.`);
    }

    if (before.stageId === stageId) {
      if (boardRank === undefined || boardRank === before.boardRank) {
        return before;
      }

      db.query`
        update crmDeals.deals
        set boardRank = ${boardRank}::float8
        where id = ${before.id}
      `;

      return findDeal(before.id);
    }

    const stage = openStage(stageId);

    db.query`
      update crmDeals.deals
      set
        stageId = ${stage.id},
        boardRank = ${boardRank ?? topRank(stage.id)}::float8
      where id = ${before.id}
    `;

    const deal = findDeal(before.id);

    writeChange(before, deal, actor);
    reportChange({ kind: DealChangeKind.Moved, deal, before, byUserId: actor.userId ?? null });

    return deal;
  });
}

/* Sets an open deal won or lost, or a closed one open, and writes the
   change to its history. */
function setStatus(
  id: string,
  status: DealStatus,
  loss: { reasonId: string; note: string | null } | null,
  kind: DealChangeKind,
  actor: Actor,
): Deal {
  return db.tx(() => {
    const before = lockDeal(id);

    if (status === DealStatus.Open && before.status === DealStatus.Open) {
      throw new ValidationError("This deal is open already.");
    }

    if (status !== DealStatus.Open && before.status !== DealStatus.Open) {
      throw new ValidationError(`This deal is ${before.status} already. Reopen it first.`);
    }

    // A reopened deal goes back to a column, so its stage has to be one.
    if (status === DealStatus.Open) {
      openStage(before.stageId);
    }

    db.query`
      update crmDeals.deals
      set
        status = ${status},
        closedOn = ${status === DealStatus.Open ? null : localDay(actor.at ?? new Date())}::date,
        lossReasonId = ${loss?.reasonId ?? null}::uuid,
        lossNote = ${loss?.note ?? null}::text
      where id = ${before.id}
    `;

    const deal = findDeal(before.id);

    writeChange(before, deal, actor);
    reportChange({ kind, deal, before, byUserId: actor.userId ?? null });

    return deal;
  });
}

/**
 * Marks an open deal won, with no access check. closedOn is the day of
 * `actor.at`, or today.
 *
 * @server
 */
export function recordWon(id: string, actor: Actor = {}): Deal {
  return setStatus(id, DealStatus.Won, null, DealChangeKind.Won, actor);
}

/**
 * Marks an open deal lost for a reason, with no access check. note is what
 * the seller wrote about it, or null.
 *
 * @server
 */
export function recordLost(id: string, lossReasonId: string, note: string | null = null, actor: Actor = {}): Deal {
  const reason = db.query<{ id: string }>`
    select r.id
    from crmDeals.lossReasons r
    where r.id = ${checkedId(lossReasonId, "A lost deal's reason")}
  `.first();

  if (!reason) {
    throw new ValidationError("No loss reason has that id.");
  }

  return setStatus(id, DealStatus.Lost, { reasonId: reason.id, note: typed(note) }, DealChangeKind.Lost, actor);
}

/**
 * Opens a won or lost deal again in the stage it was in, with no access
 * check. Its closed day, loss reason and loss note are removed.
 *
 * @server
 */
export function recordReopened(id: string, actor: Actor = {}): Deal {
  return setStatus(id, DealStatus.Open, null, DealChangeKind.Reopened, actor);
}

/* Authorizes a change to one deal: the hook is told who owns it. The id
   passed sentDealId. */
function authorizeDeal(id: string): void {
  authorize(CrmDealsAction.ManageDeals, dealNamed(id, CrmDealsAction.ManageDeals).ownerUserId, DealsScope.One);
}

/* Authorizes a move of one deal from its stored row: the hook is told who
   owns it, and the stage is one of the pipeline the deal is in. A person
   moves a deal along its own pipeline. Both ids were checked by the caller
   before this asks the hook. A stage no row has is left to recordMove,
   which says so. */
function authorizeMove(id: string, stageId: string): void {
  const stored = dealNamed(id, CrmDealsAction.ManageDeals);

  authorize(CrmDealsAction.ManageDeals, stored.ownerUserId, DealsScope.One);

  const stage = db.query<{ pipelineId: string }>`
    select s.pipelineId
    from crmDeals.stages s
    where s.id = ${stageId}
  `.first();

  if (stage && stage.pipelineId !== stored.pipelineId) {
    throw new ForbiddenError();
  }
}

/* Refuses an owner the app's users hook does not offer. */
function checkOwnerOffered(ownerUserId: string | null | undefined): void {
  if (ownerUserId === null || ownerUserId === undefined || ownerUserId === "") {
    return;
  }

  const offered = people();

  if (offered.length > 0 && !offered.some((person) => person.id === ownerUserId)) {
    throw new ValidationError("That person cannot own a deal.");
  }
}

/**
 * Adds a deal. With no ownerUserId the deal is the current user's. The
 * authorize hook is told the owner the deal will have.
 *
 * @rpc
 */
export function createDeal(input: NewDeal): Deal {
  const me = currentUser();

  // Every id the deal names is read once, here, and a value that is not an
  // id is refused before the hook is asked. The deal is stored with these
  // values and never with the ones the browser sent.
  const sentStage: unknown = input.stageId;
  const ownerUserId = input.ownerUserId === undefined ? me : optionalId(input.ownerUserId, "A deal's owner");
  const stageId = sentStage === undefined || sentStage === null ? undefined : checkedId(sentStage, "A deal's stage");
  const companyId = optionalId(input.companyId, "A deal's company");
  const contactId = optionalId(input.contactId, "A deal's contact");

  authorize(CrmDealsAction.ManageDeals, ownerUserId, DealsScope.One);
  checkOwnerOffered(ownerUserId);

  return recordDeal({ ...input, ownerUserId, stageId, companyId, contactId }, { userId: me });
}

/**
 * Changes a deal's own fields. The authorize hook is told the deal's owner,
 * and for a change of owner it is asked again with the new one.
 *
 * @rpc
 */
export function updateDeal(id: string, changes: DealChanges): Deal {
  requireUser();

  // The deal's id and every id among the changes are read once, here, and
  // a value that is not an id is refused before the hook is asked. Every
  // line below uses these values and never the ones the browser sent.
  const dealId = sentDealId(id);
  const ownerUserId = changedId(changes.ownerUserId, "A deal's owner");
  const companyId = changedId(changes.companyId, "A deal's company");
  const contactId = changedId(changes.contactId, "A deal's contact");
  const stored = dealNamed(dealId, CrmDealsAction.ManageDeals);

  authorize(CrmDealsAction.ManageDeals, stored.ownerUserId, DealsScope.One);

  if (ownerUserId !== undefined && ownerUserId !== stored.ownerUserId) {
    authorize(CrmDealsAction.ManageDeals, ownerUserId, DealsScope.One);
    checkOwnerOffered(ownerUserId);
  }

  return recordDealChanges(dealId, { ...changes, ownerUserId, companyId, contactId }, { userId: currentUser() });
}

/**
 * Moves an open deal to a stage of the pipeline it is in, to the top of
 * the stage's column. A stage of another pipeline is a ForbiddenError.
 *
 * @rpc
 */
export function moveDeal(id: string, stageId: string): Deal {
  requireUser();

  const dealId = sentDealId(id);
  const toStageId = checkedId(stageId, "A deal's stage");

  authorizeMove(dealId, toStageId);

  return recordMove(dealId, toStageId, { userId: currentUser() });
}

/**
 * Marks an open deal won.
 *
 * @rpc
 */
export function winDeal(id: string): Deal {
  requireUser();

  const dealId = sentDealId(id);

  authorizeDeal(dealId);

  return recordWon(dealId, { userId: currentUser() });
}

/**
 * Marks an open deal lost for a reason, with an optional note.
 *
 * @rpc
 */
export function loseDeal(id: string, lossReasonId: string, note: string | null = null): Deal {
  requireUser();

  const dealId = sentDealId(id);
  const reasonId = checkedId(lossReasonId, "A lost deal's reason");

  authorizeDeal(dealId);

  return recordLost(dealId, reasonId, note, { userId: currentUser() });
}

/**
 * Opens a won or lost deal again.
 *
 * @rpc
 */
export function reopenDeal(id: string): Deal {
  requireUser();

  const dealId = sentDealId(id);

  authorizeDeal(dealId);

  return recordReopened(dealId, { userId: currentUser() });
}

/**
 * The status of a deal, for a board whose card just left it: the board
 * shows that the deal was won or lost before the card goes. The authorize
 * hook is told the deal's owner.
 *
 * @rpc
 */
export function dealOutcome(id: string): DealStatus {
  requireUser();

  const deal = dealNamed(sentDealId(id), CrmDealsAction.Read);

  authorize(CrmDealsAction.Read, deal.ownerUserId, DealsScope.One);

  return deal.status;
}

/**
 * The names of companies and contacts by id, for a page that was sent a
 * deal after it loaded.
 *
 * @rpc
 */
export function dealNames(companyIds: string[], contactIds: string[]): DirectoryNames {
  authorize(CrmDealsAction.Read);

  return {
    companies: byId(companies({ ids: companyIds.filter(isId).slice(0, 200) })),
    contacts: byId(contacts({ ids: contactIds.filter(isId).slice(0, 200) })),
  };
}

/**
 * The companies of the app's directory that match what a person typed.
 *
 * @rpc
 */
export function companyChoices(search: string): DirectoryEntry[] {
  authorize(CrmDealsAction.Read);

  return companies({ search: String(search).trim().slice(0, 100) });
}

/**
 * The contacts of the app's directory that match what a person typed.
 * companyId is the company chosen on the form, or null.
 *
 * @rpc
 */
export function contactChoices(search: string, companyId: string | null = null): DirectoryEntry[] {
  const chosen = optionalId(companyId, "A company");

  authorize(CrmDealsAction.Read);

  return contacts({ search: String(search).trim().slice(0, 100), companyId: chosen });
}
