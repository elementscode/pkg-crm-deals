import { db } from "@elements/app";
import { isId } from "./checks";
import { authorize, companies, people } from "./configure";
import { directoryNames, listDeals } from "./deals";
import {
  ClosedDealFact,
  CrmDealsAction,
  DEAL_STATUSES,
  Deal,
  DealFilter,
  DealSort,
  DealStatus,
  OpenDealFact,
  StageSpell,
  companyLabel,
  contactLabel,
  dealSourceName,
  dealStatusName,
  isMonth,
  personName,
} from "./models";
import { listLossReasons, listStages } from "./pipelines";

/**
 * The filters and the order of the deals table as its address holds them.
 * Empty is no filter. owner is a person's id, or "none" for the deals with
 * no owner. close is a month such as "2026-12", or "overdue".
 */
export interface DealsQuery {
  status: string;
  stage: string;
  owner: string;
  close: string;
  q: string;
  sort: DealSort;
  dir: "asc" | "desc";
}

const SORTS: DealSort[] = ["name", "amount", "close", "created", "stage", "age"];

/* The orders that start with the largest first: the newest deal, the
   largest amount, the oldest age. */
const USUALLY_DESCENDING: DealSort[] = ["created", "amount", "age"];

/**
 * The filters and the order a query string asks for. Anything that is not
 * a filter's value is no filter. The newest deals come first unless the
 * query says otherwise.
 *
 * @server
 */
export function dealsQuery(query: Record<string, unknown>): DealsQuery {
  const sort = SORTS.find((each) => each === query.sort) ?? "created";

  return {
    status: DEAL_STATUSES.some((status) => status === query.status) ? String(query.status) : "",
    stage: isId(query.stage) ? query.stage : "",
    owner: query.owner === "none" || isId(query.owner) ? String(query.owner) : "",
    close: query.close === "overdue" || isMonth(query.close) ? String(query.close) : "",
    q: typeof query.q === "string" ? query.q.trim().slice(0, 100) : "",
    sort,
    dir: query.dir === "asc" || query.dir === "desc" ? query.dir : USUALLY_DESCENDING.includes(sort) ? "desc" : "asc",
  };
}

/**
 * The deal filter of a query. A search also matches the companies of the
 * app's directory whose names match it.
 *
 * @server
 */
export function filterOf(query: DealsQuery): DealFilter {
  const filter: DealFilter = {};

  if (query.status !== "") {
    filter.status = query.status as DealStatus;
  }

  if (query.stage !== "") {
    filter.stageId = query.stage;
  }

  if (query.owner !== "") {
    filter.ownerUserId = query.owner === "none" ? null : query.owner;
  }

  if (query.close !== "") {
    filter.closeMonth = query.close;
  }

  if (query.q !== "") {
    filter.search = query.q;
    filter.companyIds = companies({ search: query.q }).map((company) => company.id);
  }

  return filter;
}

/**
 * A text as one field of a CSV file: in quotes, a quote in it doubled. A
 * text that, after its leading spaces, starts with =, +, -, @, a tab or a
 * carriage return gets a ' in front, so a spreadsheet shows it and does not
 * run it as a formula.
 *
 * @server
 */
export function csvText(text: string): string {
  const safe = /^ *[=+@\t\r-]/.test(text) ? `'${text}` : text;

  return `"${safe.replace(/"/g, '""')}"`;
}

/* An amount in cents as a field of a CSV file, in dollars: 149.60. */
function csvDollars(cents: number): string {
  return (cents / 100).toFixed(2);
}

/**
 * Every deal a query shows, over every page, as the text of a CSV file: a
 * header line, then one line for each deal. The authorize hook is told the
 * owner the query is limited to, or null for everyone's deals.
 *
 * @rpc
 */
export function exportDeals(query: DealsQuery): string {
  const asked = dealsQuery(query as unknown as Record<string, unknown>);

  authorize(CrmDealsAction.Export, isId(asked.owner) ? asked.owner : null);

  const deals = listDeals(filterOf(asked), asked.sort, asked.dir === "desc");
  const names = directoryNames(deals);
  const users = people();
  const stages = new Map(listStages().map((stage) => [stage.id, stage.name]));
  const reasons = new Map(listLossReasons().map((reason) => [reason.id, reason.name]));

  const lines = deals.map((deal: Deal) => {
    return [
      csvText(deal.name),
      csvText(companyLabel(deal, names)),
      csvText(contactLabel(deal, names)),
      csvText(stages.get(deal.stageId) ?? ""),
      dealStatusName(deal.status),
      csvDollars(deal.amountCents),
      deal.expectedCloseOn ?? "",
      deal.closedOn ?? "",
      csvText(personName(users, deal.ownerUserId)),
      deal.source === null ? "" : dealSourceName(deal.source),
      csvText(deal.lossReasonId === null ? "" : reasons.get(deal.lossReasonId) ?? ""),
      new Date(deal.createdAt).toISOString().slice(0, 10),
    ].join(",");
  });

  const header = "Deal,Company,Contact,Stage,Status,Amount,Expected close,Closed,Owner,Source,Loss reason,Created";

  return [header, ...lines].join("\r\n") + "\r\n";
}

/**
 * Every open deal with what a forecast needs: its amount, expected close
 * day, owner, and its stage's win probability from 0 to 100. A metrics
 * package gets them through a hook the app passes.
 *
 * @server
 */
export function openDealFacts(): OpenDealFact[] {
  return db.query<OpenDealFact>`
    select
      d.id,
      d.name,
      d.amountCents::float8 as amountCents,
      d.expectedCloseOn::text as expectedCloseOn,
      d.ownerUserId,
      d.companyId,
      s.pipelineId,
      d.stageId,
      s.name as stageName,
      s.winProbability,
      d.source,
      d.createdAt::date::text as createdOn
    from crmDeals.deals d
    join crmDeals.stages s on s.id = d.stageId
    where d.status = ${DealStatus.Open}
    order by
      d.expectedCloseOn nulls last,
      d.id
  `.all();
}

interface SpellRow {
  dealId: string;
  changedAt: Date;
  toStageId: string;
  toStageName: string;
  toStatus: DealStatus;
}

/* The stages a deal was in, from the rows of its history in order. A deal
   is in a stage from the change that put it there open until the change
   that moved it on or closed it. */
function spells(changes: SpellRow[]): StageSpell[] {
  const done: StageSpell[] = [];
  let current: StageSpell | null = null;

  for (const change of changes) {
    if (current !== null && (change.toStageId !== current.stageId || change.toStatus !== DealStatus.Open)) {
      current.leftAt = change.changedAt;
      done.push(current);
      current = null;
    }

    if (current === null && change.toStatus === DealStatus.Open) {
      current = {
        stageId: change.toStageId,
        stageName: change.toStageName,
        enteredAt: change.changedAt,
        leftAt: null,
      };
    }
  }

  if (current !== null) {
    done.push(current);
  }

  return done;
}

/**
 * The deals won or lost from one day through another, with what a report
 * on sales cycles and conversion needs: the created day, the closed day,
 * the amount, and every stage the deal was in with the instants it entered
 * and left. A metrics package gets them through a hook the app passes.
 *
 * @server
 */
export function closedDealFacts(fromOn: string, toOn: string): ClosedDealFact[] {
  const deals = db.query<Omit<ClosedDealFact, "stages">>`
    select
      d.id,
      d.name,
      d.status,
      d.amountCents::float8 as amountCents,
      d.createdAt::date::text as createdOn,
      d.closedOn::text as closedOn,
      d.ownerUserId,
      d.companyId,
      s.pipelineId,
      d.source,
      d.lossReasonId,
      r.name as lossReasonName
    from crmDeals.deals d
    join crmDeals.stages s on s.id = d.stageId
    left join crmDeals.lossReasons r on r.id = d.lossReasonId
    where d.closedOn between ${fromOn}::date and ${toOn}::date
    order by
      d.closedOn,
      d.id
  `.all();

  const stages = stageSpells(deals.map((deal) => deal.id));

  return deals.map((deal) => ({ ...deal, stages: stages[deal.id] ?? [] }));
}

/**
 * Every stage each of the deals was in, in order, with the instants it
 * entered and left, by deal id, read in one query for all of them. A deal
 * that is not found has no entry. An app calls it for the deals of a page,
 * so it runs no query for each deal.
 *
 * @server
 */
export function stageSpells(dealIds: string[]): Record<string, StageSpell[]> {
  const changes = db.query<SpellRow>`
    select
      c.dealId,
      c.changedAt,
      c.toStageId,
      s.name as toStageName,
      c.toStatus
    from crmDeals.dealChanges c
    join crmDeals.stages s on s.id = c.toStageId
    where c.dealId = any(${dealIds.filter(isId)}::uuid[])
    order by
      c.dealId,
      c.changedAt,
      c.id
  `.all();

  const byDeal = new Map<string, SpellRow[]>();

  for (const change of changes) {
    const rows = byDeal.get(change.dealId) ?? [];

    rows.push(change);
    byDeal.set(change.dealId, rows);
  }

  const found: Record<string, StageSpell[]> = {};

  for (const [dealId, rows] of byDeal) {
    found[dealId] = spells(rows);
  }

  return found;
}
