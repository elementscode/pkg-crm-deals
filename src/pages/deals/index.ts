import { Request, Response } from "@elements/app";
import { isId, ownerLimit } from "../../checks";
import { allowed, authorize, crmDealsOptions, currentUser, people } from "../../configure";
import { directoryNames, listDealsPage } from "../../deals";
import { DealsQuery, dealsQuery, filterOf } from "../../listing";
import {
  CrmDealsAction,
  Deal,
  DirectoryNames,
  Person,
  Pipeline,
  Stage,
  lastPage,
  localDay,
  pageNumber,
} from "../../models";
import { listPipelines, listStages } from "../../pipelines";

/** How many deals one page of the table shows. */
export const DEALS_PAGE_SIZE = 50;

/**
 * What an app's page decides about the table. onlyOwner limits it to one
 * person's deals. defaultOwner is the owner the filter starts on when the
 * address names none.
 */
export interface DealsOptions {
  onlyOwner?: string;
  defaultOwner?: string;
}

/**
 * What the deals table shows. title is the page's title, for the app's
 * <title>.
 */
export interface DealsData {
  title: string;
  currency: string;
  today: string;

  /** The filters and the order, as the address holds them. */
  query: DealsQuery;

  /** One page of the deals that pass the filters. */
  deals: Deal[];

  /** How many deals pass the filters, on every page together. */
  total: number;
  page: number;
  pageSize: number;
  pipelines: Pipeline[];

  /** Every stage, archived ones included, since a closed deal can be in one. */
  stages: Stage[];
  users: Person[];
  currentUserId: string | null;
  names: DirectoryNames;

  /** Whether the app limited the table to one owner, so it offers no owner filter. */
  ownerLocked: boolean;
  canExport: boolean;
}

/**
 * The addresses the deals table links to. The app's page passes them to the
 * template as `links`.
 */
export interface DealsLinks {
  /** The page of one deal. */
  deal: (id: string) => string;

  /** The board. */
  board: string;

  /** The page that adds a deal. */
  newDeal: string;

  /**
   * The app's page of one company. null when the app has none, and a
   * company's name is then text with no link.
   */
  company: ((id: string) => string) | null;
}

/**
 * Loads the deals table. The query narrows and orders it: `status` is
 * `open`, `won` or `lost`, `stage` a stage's id, `owner` a person's id or
 * `none`, `close` a month such as `2026-12` or `overdue`, `q` a search,
 * `sort` one of `name`, `amount`, `close`, `created`, `stage` and `age` with `dir`
 * `asc` or `desc`, and `page` the page. An app's page passes `options` to
 * limit the table to one owner. The authorize hook is told that owner. It
 * has a route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response, options: DealsOptions = {}): DealsData {
  const onlyOwner = ownerLimit(options.onlyOwner);

  authorize(CrmDealsAction.Read, onlyOwner);

  const asked = req.query ?? {};
  const query = dealsQuery(asked);

  // A limit that is not an id names no person, so the table holds no deal.
  const nobody = onlyOwner !== null && !isId(onlyOwner);

  if (onlyOwner !== null) {
    query.owner = nobody ? "" : onlyOwner;
  } else if (asked.owner === undefined && isId(options.defaultOwner)) {
    query.owner = options.defaultOwner;
  }

  const filter = filterOf(query);
  const descending = query.dir === "desc";
  let page = pageNumber(asked.page);
  let list = nobody ? { rows: [], total: 0 } : listDealsPage(filter, query.sort, descending, page, DEALS_PAGE_SIZE);

  // A page past the last one, as an old link can ask for, shows the last.
  if (list.rows.length === 0 && list.total > 0) {
    page = lastPage(list.total, DEALS_PAGE_SIZE);
    list = listDealsPage(filter, query.sort, descending, page, DEALS_PAGE_SIZE);
  }

  return {
    title: "Deals",
    currency: crmDealsOptions().currency,
    today: localDay(new Date()),
    query,
    deals: list.rows,
    total: list.total,
    page,
    pageSize: DEALS_PAGE_SIZE,
    pipelines: listPipelines(),
    stages: listStages(),
    users: people(),
    currentUserId: currentUser(),
    names: directoryNames(list.rows),
    ownerLocked: onlyOwner !== null,
    canExport: !nobody && allowed(CrmDealsAction.Export, onlyOwner),
  };
}
