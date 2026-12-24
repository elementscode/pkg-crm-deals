import { LiveView, NotFoundError, Request, Response } from "@elements/app";
import { isId, ownerLimit } from "../../checks";
import {
  allowed,
  authorize,
  crmDealsOptions,
  hasCompanies,
  hasContacts,
  people,
} from "../../configure";
import { dealChangesView, dealView, directoryNames, findDeal } from "../../deals";
import {
  CrmDealsAction,
  Deal,
  DealChange,
  DealsScope,
  DirectoryNames,
  LossReason,
  Person,
  Pipeline,
  Stage,
  localDay,
} from "../../models";
import { listLossReasons, listPipelines, listStages } from "../../pipelines";

/**
 * What an app's page decides about a deal's page. onlyOwner limits it to a
 * deal of that person: another person's deal is not found, and the page
 * stops being sent the deal if it is given to someone else.
 */
export interface DealOptions {
  onlyOwner?: string;
}

/**
 * What a deal's page shows. title is the deal's name, for the app's
 * <title>.
 */
export interface DealData {
  title: string;
  currency: string;
  today: string;
  dealId: string;

  /**
   * The deal, kept current: a change another person makes to its stage,
   * amount, status or any other field shows on this page at once. It holds
   * one deal, or none once the deal is no longer this viewer's to see.
   */
  deals: LiveView<Deal>;

  /** The deal's history, kept current. */
  changes: LiveView<DealChange>;
  pipelines: Pipeline[];

  /** Every stage, archived ones included, since the history can name one. */
  stages: Stage[];

  /** Every loss reason, archived ones included. */
  lossReasons: LossReason[];
  users: Person[];
  names: DirectoryNames;
  hasCompanies: boolean;
  hasContacts: boolean;

  /** Whether the person may change this deal. */
  canManage: boolean;
}

/**
 * The addresses a deal's page links to. The app's page passes them to the
 * template as `links`.
 */
export interface DealLinks {
  /** The board, which the back link opens. */
  board: string;

  /**
   * The app's page of one company. null when the app has none, and the
   * company's name is then text with no link.
   */
  company: ((id: string) => string) | null;

  /** The app's page of one contact, or null as for a company. */
  contact: ((id: string) => string) | null;
}

/**
 * Loads the page of the deal whose id is `req.params.id`, so an app routes
 * it at an address that ends in `:id`. It throws a NotFoundError when no
 * deal has the id, or when `options.onlyOwner` names someone who does not
 * own it. The authorize hook is asked twice: with the owner the page is
 * limited to, then with the deal's owner. It has a route's
 * signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response, options: DealOptions = {}): DealData {
  const id: unknown = req.params?.id;

  // A value that is not the text of an id names no deal, and the hook is
  // not asked about it.
  if (!isId(id)) {
    throw new NotFoundError("No deal has that id.");
  }

  const onlyOwner = ownerLimit(options.onlyOwner);

  authorize(CrmDealsAction.Read, onlyOwner);

  const deal = findDeal(id);

  if (onlyOwner !== null && deal.ownerUserId !== onlyOwner) {
    // The same answer as for an id no deal has, so the page does not say
    // that the deal exists.
    throw new NotFoundError("No deal has that id.");
  }

  authorize(CrmDealsAction.Read, deal.ownerUserId, DealsScope.One);

  return {
    title: deal.name,
    currency: crmDealsOptions().currency,
    today: localDay(new Date()),
    dealId: deal.id,
    deals: dealView(deal.id, onlyOwner),
    changes: dealChangesView(deal.id),
    pipelines: listPipelines(),
    stages: listStages(),
    lossReasons: listLossReasons(),
    users: people(),
    names: directoryNames([deal]),
    hasCompanies: hasCompanies(),
    hasContacts: hasContacts(),
    canManage: allowed(CrmDealsAction.ManageDeals, deal.ownerUserId, DealsScope.One),
  };
}
