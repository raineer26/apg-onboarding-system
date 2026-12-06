import type { InternReviews, ReviewPlace, ReviewStatus, ReviewsSummary } from './types.ts';

/**
 * Google Maps reviews before the Certificate of Completion (HR's rule): near the end of the internship the intern
 * posts a review of each place in Settings, then sends its link and a screenshot through their intern link. HR opens
 * the link on Google Maps and marks it Verified (or waives it). Until every place is verified or waived, a
 * Certificate of Completion cannot be issued or uploaded, and the internship cannot be marked Completed.
 */

/** At most this many places to review. */
export const MAX_REVIEW_PLACES = 5;

/** The step opens on the intern's link page once they have rendered this much of their required hours. */
export const REVIEWS_OPEN_PERCENT = 90;

export const REVIEW_STATUS_LABEL: Record<ReviewStatus, string> = {
  none: 'Not sent',
  sent: 'To check',
  verified: 'Verified',
  not_found: 'Not found',
  waived: 'Waived',
};

/** A place's id made from its name, for a place added in Settings ("Head office" → "head-office-k3x9"). */
export function newReviewPlaceId(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'place';
  return `${slug}-${Math.random().toString(36).slice(2, 6)}`;
}

const GOOGLE_HOST = /^(maps\.app\.goo\.gl|goo\.gl|g\.co|g\.page|share\.google|(?:[a-z]+\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?)$/;

/**
 * The link as it is kept, when it is a Google Maps link (maps.app.goo.gl, google.com/maps, g.co, share.google);
 * otherwise null. HR opens these links, so nothing but Google is accepted.
 */
export function googleMapsLink(text: string): string | null {
  const typed = text.trim();
  if (!typed || typed.length > 600 || /\s/.test(typed)) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (!GOOGLE_HOST.test(host)) return null;
  if (host === 'goo.gl' && !/^\/maps\//.test(url.pathname)) return null;
  // On google.com itself only Maps pages count (not Docs, Drive or a search for something else).
  const plainGoogle = /^(?:www\.)?google\./.test(host);
  if (plainGoogle && !/^\/(maps|local)(\/|$)/.test(url.pathname)) return null;
  if (/^(?!www\.|maps\.)[a-z]+\.google\./.test(host)) return null;
  if (url.pathname === '/' && !url.search) return null;
  url.protocol = 'https:';
  url.hash = '';
  return url.toString();
}

/**
 * Where an intern stands on the Google reviews.
 * - asked: the rule is on, there are places, and this current intern has no Certificate of Completion yet
 * - open: asked, and the step can be used on their link page (90% of hours, opened early by HR, or already begun)
 * - cleared: nothing holds the certificate back (not asked, or every place verified or waived)
 */
export function summarizeReviews(input: {
  required: boolean;
  places: readonly ReviewPlace[];
  hasCertificate: boolean;
  archived: boolean;
  /** Hours rendered of required, 0–100, or null when required hours are not set. */
  percent: number | null;
  openedEarly: boolean;
  statusOf: (placeId: string) => ReviewStatus;
}): ReviewsSummary {
  const asked = input.required && input.places.length > 0 && !input.hasCertificate && !input.archived;
  const statuses = input.places.map((place) => input.statusOf(place.id));
  const done = statuses.filter((status) => status === 'verified' || status === 'waived').length;
  const total = input.places.length;
  const begun = statuses.some((status) => status !== 'none');
  return {
    asked,
    open: asked && (input.openedEarly || begun || (input.percent !== null && input.percent >= REVIEWS_OPEN_PERCENT)),
    cleared: !asked || done === total,
    done,
    total,
    toCheck: asked ? statuses.filter((status) => status === 'sent').length : 0,
    toSend: asked ? statuses.filter((status) => status === 'none' || status === 'not_found').length : 0,
  };
}

/** The places whose review the intern can send now and has not (the step is open): for the reminder message. */
export function reviewPlacesToSend(reviews: InternReviews): string[] {
  if (!reviews.asked || !reviews.open) return [];
  return reviews.items.filter((item) => item.status === 'none' || item.status === 'not_found').map((item) => item.place.name);
}

/** Why a Certificate of Completion (or Completed) has to wait, said the same way everywhere. */
export function reviewsHoldMessage(hold: { done: number; total: number }, firstName = ''): string {
  const whose = firstName ? `${firstName}'s Google reviews` : 'The Google reviews';
  return `${whose} are not verified yet (${hold.done} of ${hold.total}). Check them on the intern's OJT details tab in APG Onboard first.`;
}
