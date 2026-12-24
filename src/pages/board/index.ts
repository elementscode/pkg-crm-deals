import { LiveView, Request, Response } from "@elements/app";
import { isId } from "../../checks";
import { allowed, authorize, crmDealsOptions, currentUser, hasCompanies, lastActivity, people } from "../../configure";
import { directoryNames, openDealsView } from "../../deals";
import {
  CardBadge,
  CrmDealsAction,
  Deal,
  DealsScope,
  DirectoryNames,
  LossReason,
  Person,
  Pipeline,
  Stage,
  daysBetween,
  isMonth,
  localDay,
} from "../../models";
import { listLossReasons, listPipelines, listStages } from "../../pipelines";

/**
 * What an app's page decides about the board. onlyOwner limits the board to
 * one person's deals: no other deal is read, and none is sent to the page
 * later. defaultOwner is the owner the filter starts on when the address
 * names none, such as the current user's id for "Mine".
 */
export interface BoardOptions {
  onlyOwner?: string;
  defaultOwner?: string;
}

/** The board's filters as its address holds them. Empty is no filter. */
export interface BoardFilter {
  /** A pipeline's id. Empty is the first pipeline. */
  pipeline: string;

  /** A person's id, "none" for deals with no owner, or empty for everyone. */
  owner: string;

  /** A month such as "2026-12", "overdue", or empty. */
  close: string;

  /** What a person typed to find a deal by its name or its company. */
  q: string;
}

/**
 * What the board shows. title is the page's title, for the app's <title>.
 */
export interface BoardData {
  title: string;
  currency: string;
  today: string;

  /** The pipelines in use, and every stage in use of each, in order. */
  pipelines: Pipeline[];
  stages: Stage[];

  /** The reasons a deal can be lost for now. */
  lossReasons: LossReason[];
  users: Person[];
  currentUserId: string | null;

  /**
   * The open deals, kept current: a deal another person moves, adds or
   * closes changes on this page at once.
   */
  deals: LiveView<Deal>;

  /** The names of the deals' companies and contacts from the app's directory. */
  names: DirectoryNames;

  /** Whether the app connected a company directory, which later names are read from. */
  hasDirectory: boolean;

  /**
   * The whole days since each deal's latest activity, by deal id, or since
   * it was created when it has none. null when the app passed no
   * lastActivity hook, and no card then says anything about activity.
   */
  idleDays: Record<string, number> | null;
  filter: BoardFilter;

  /** Whether the app limited the board to one owner, so it offers no owner filter. */
  ownerLocked: boolean;

  /**
   * Whether the person may change the deals of each owner, by the owner's
   * id, with "" for deals with no owner.
   */
  manages: Record<string, boolean>;

  /**
   * A count the app puts on a deal's card, by deal id. load leaves it
   * empty. The app's page sets it, and a card shows the count the moment
   * the app's template changes it.
   */
  cardBadges: Record<string, CardBadge>;
}

/**
 * The addresses the board links to. The app's page passes them to the
 * template as `links`.
 */
export interface BoardLinks {
  /** The page of one deal. */
  deal: (id: string) => string;

  /** The deals table. */
  deals: string;

  /** The page that adds a deal. */
  newDeal: string;

  /**
   * The app's page of one company. null when the app has none, and a
   * company's name is then text with no link.
   */
  company: ((id: string) => string) | null;
}

/* The days since each deal's latest activity, or null with no hook. */
function idleDaysOf(deals: Deal[], today: string): Record<string, number> | null {
  const latest = lastActivity(deals.map((deal) => deal.id));

  if (latest === null) {
    return null;
  }

  const days: Record<string, number> = {};

  for (const deal of deals) {
    days[deal.id] = daysBetween(localDay(new Date(latest[deal.id] ?? deal.createdAt)), today);
  }

  return days;
}

/* Whether the person may change a deal of each owner on the board. Each
   answer is about one card, so "" is a deal nobody owns. */
function managesOf(deals: Deal[], me: string | null): Record<string, boolean> {
  const manages: Record<string, boolean> = { "": allowed(CrmDealsAction.ManageDeals, null, DealsScope.One) };
  const owners = deals.map((deal) => deal.ownerUserId).concat(me);

  for (const owner of owners) {
    if (owner !== null && manages[owner] === undefined) {
      manages[owner] = allowed(CrmDealsAction.ManageDeals, owner, DealsScope.One);
    }
  }

  return manages;
}

/**
 * Loads the board. The query narrows it: `pipeline` is a pipeline's id,
 * `owner` a person's id or `none`, `close` a month such as `2026-12` or
 * `overdue`, and `q` a search. An app's page passes `options` to limit the
 * board to one owner or to choose the owner the filter starts on. The
 * authorize hook is told the owner the board is limited to. It has a
 * route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response, options: BoardOptions = {}): BoardData {
  const onlyOwner = isId(options.onlyOwner) ? options.onlyOwner : null;

  authorize(CrmDealsAction.Read, onlyOwner);

  const query = req.query ?? {};
  const today = localDay(new Date());
  const me = currentUser();
  const pipelines = listPipelines().filter((pipeline) => pipeline.archivedAt === null);
  const deals = openDealsView(onlyOwner);
  const rows = deals.toArray();
  let owner = isId(options.defaultOwner) ? options.defaultOwner : "";

  if (query.owner !== undefined) {
    owner = query.owner === "none" || isId(query.owner) ? String(query.owner) : "";
  }

  return {
    title: "Pipeline",
    currency: crmDealsOptions().currency,
    today,
    pipelines,
    stages: listStages().filter((stage) => stage.archivedAt === null),
    lossReasons: listLossReasons().filter((reason) => reason.archivedAt === null),
    users: people(),
    currentUserId: me,
    deals,
    names: directoryNames(rows),
    hasDirectory: hasCompanies(),
    idleDays: idleDaysOf(rows, today),
    filter: {
      pipeline: pipelines.some((pipeline) => pipeline.id === query.pipeline) ? String(query.pipeline) : "",
      owner: onlyOwner === null ? owner : "",
      close: query.close === "overdue" || isMonth(query.close) ? String(query.close) : "",
      q: typeof query.q === "string" ? query.q.trim().slice(0, 100) : "",
    },
    ownerLocked: onlyOwner !== null,
    manages: managesOf(rows, me),
    cardBadges: {},
  };
}
