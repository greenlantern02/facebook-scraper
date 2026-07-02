// ---------------------------------------------------------------------------
// Duplicate / repost detection.
//
// Facebook rental groups are full of the SAME unit posted under many postIds:
// an agent bumping a stale listing, or a genuine repost days later. On the map
// these look like a dozen different apartments when they're really one.
//
// This is a pure function (no DOM, no browser APIs, no network, no LLM) so it's
// testable in isolation and reuses the existing fuzzy helpers.
//
// HEURISTIC (see findDuplicateGroups for the exact combination):
//   Two listings are judged the same when their TEXT is substantially the same
//   AND at least one of {rent, location} also lines up. Text similarity is the
//   discriminating signal — it's what separates "the same post again" from "two
//   different units in the same building that happen to cost the same" (the
//   classic false positive). Rent and location alone corroborate but never
//   decide, because many genuinely-different apartments share a price and a
//   colonia.
//
//   Crucially, text similarity is NOT a raw token overlap: every post in the
//   group repeats boilerplate ("se renta departamento recamaras informes"), and
//   a raw Jaccard would call two unrelated posts similar just for sharing that
//   scaffolding. Instead we weight each token by how rare it is ACROSS THE INPUT
//   SET (inverse document frequency). Words in nearly every post carry ~zero
//   weight; a specific street name, an unusual phrasing, or a phone number
//   dominates the score. This is corpus-driven and generic — no hardcoded
//   stopword or keyword lists to maintain.
// ---------------------------------------------------------------------------

import type { ListingRecord } from '../types';
import { fuzzyWordMatch, tokenize } from './fuzzy';

// --- Tunables (calibrated against the real fb-apartments export) -------------

/**
 * Weighted-Jaccard similarity a pair's text must clear to count as "the same
 * text". 0.35 catches reworded reposts (a few words/emoji changed) while a
 * shared boilerplate skeleton alone lands well below it once rare-word
 * weighting is applied.
 */
const TEXT_SIM_THRESHOLD = 0.35;

/**
 * A pair also needs at least this many shared content tokens. Guards against a
 * couple of coincidentally-shared words carrying a short, otherwise-empty
 * overlap over the similarity line.
 */
const MIN_SHARED_TOKENS = 5;

/**
 * Rents count as "the same" within this tolerance. Reposts are usually the
 * exact same number, but a genuine repost sometimes shaves the price ("bajé a
 * 9,800"), so allow a small window. Rent only ever corroborates text overlap,
 * never decides on its own, so a modest window can't drive false positives.
 */
const RENT_ABS_TOLERANCE = 500;
const RENT_REL_TOLERANCE = 0.05;

/** Tokens shorter than this are dropped everywhere (articles, "de", "en"...). */
const MIN_TOKEN_LEN = 3;

/**
 * When generating candidate pairs, skip indexing a token that is clearly
 * boilerplate — present in most posts AND in an absolute-meaningful number of
 * them. Indexing such a token would pair every post with every other. The
 * absolute floor keeps this from collapsing on small inputs (where every token
 * is trivially "in most posts").
 */
const INDEX_SKIP_DF_FRACTION = 0.6;
const INDEX_SKIP_DF_FLOOR = 8;

// --- getEffective-equivalent (see entrypoints/viewer/listings.ts) ------------
// src/parser must not import from entrypoints/ (imports only flow entrypoints -> src),
// so the tiny override-resolution precedence is replicated here.

function effectiveRent(l: ListingRecord): number | null {
  return l.overrides.rent ?? l.parsed.rent.value;
}

function effectiveLocation(l: ListingRecord): string | null {
  return l.overrides.locationText ?? l.parsed.locationText.value;
}

// --- Token model -------------------------------------------------------------

function contentTokens(text: string): string[] {
  return tokenize(text).filter((t) => t.length >= MIN_TOKEN_LEN);
}

interface Prepared {
  postId: string;
  rent: number | null;
  location: string | null;
  tokens: Set<string>;
}

function rentSimilar(a: number | null, b: number | null): boolean {
  if (a == null || b == null) return false;
  const tol = Math.max(RENT_ABS_TOLERANCE, RENT_REL_TOLERANCE * Math.max(a, b));
  return Math.abs(a - b) <= tol;
}

/** True if two location strings share a distinctive (>=4 char) place token, typo/accent tolerant. */
function locationSimilar(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const ta = contentTokens(a).filter((t) => t.length >= 4);
  const tb = contentTokens(b).filter((t) => t.length >= 4);
  return ta.some((wa) => tb.some((wb) => fuzzyWordMatch(wa, wb)));
}

// --- Union-find for grouping transitive matches ------------------------------

class UnionFind {
  private parent: number[];
  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
  }
  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]];
      x = this.parent[x];
    }
    return x;
  }
  union(a: number, b: number): void {
    this.parent[this.find(a)] = this.find(b);
  }
}

/**
 * Group listings that are likely reposts/duplicates of one another.
 *
 * @returns arrays of postIds, one array per group of >= 2 mutually-similar
 *   listings. Listings with no duplicate are not returned. Order within and
 *   between groups is not significant.
 */
export function findDuplicateGroups(listings: ListingRecord[]): string[][] {
  const n = listings.length;
  if (n < 2) return [];

  const prepared: Prepared[] = listings.map((l) => ({
    postId: l.postId,
    rent: effectiveRent(l),
    location: effectiveLocation(l),
    tokens: new Set(contentTokens(l.rawText)),
  }));

  // Document frequency of every token across the input set -> idf weights.
  const df = new Map<string, number>();
  for (const p of prepared) {
    for (const t of p.tokens) df.set(t, (df.get(t) ?? 0) + 1);
  }
  // Smoothed idf: always strictly positive so it stays defined even when a
  // token appears in every document (the case of two identical reposts in a
  // small set, where the plain log(N/df) would collapse to zero for all
  // tokens). Rare tokens still weigh far more than near-universal boilerplate.
  const idf = new Map<string, number>();
  for (const [t, count] of df) idf.set(t, Math.log((1 + n) / (1 + count)) + 1);

  // Candidate pairs: only listings that share at least one non-boilerplate
  // token. Built from an inverted index so we never compare all O(n^2) pairs —
  // most posts share no meaningful word and are never even considered.
  const indexSkip = (t: string): boolean => {
    const d = df.get(t) ?? 0;
    return d >= INDEX_SKIP_DF_FLOOR && d > INDEX_SKIP_DF_FRACTION * n;
  };
  const postings = new Map<string, number[]>();
  prepared.forEach((p, i) => {
    for (const t of p.tokens) {
      if ((df.get(t) ?? 0) < 2) continue; // token in a single post yields no pair
      if (indexSkip(t)) continue; // boilerplate would pair everything
      let list = postings.get(t);
      if (!list) postings.set(t, (list = []));
      list.push(i);
    }
  });

  const candidatePairs = new Set<number>();
  const encode = (i: number, j: number): number => i * n + j;
  for (const idxs of postings.values()) {
    for (let a = 0; a < idxs.length; a++) {
      for (let b = a + 1; b < idxs.length; b++) {
        const i = Math.min(idxs[a], idxs[b]);
        const j = Math.max(idxs[a], idxs[b]);
        candidatePairs.add(encode(i, j));
      }
    }
  }

  const uf = new UnionFind(n);
  let anyUnion = false;

  for (const code of candidatePairs) {
    const i = Math.floor(code / n);
    const j = code % n;
    const A = prepared[i];
    const B = prepared[j];

    // idf-weighted Jaccard over the token sets, plus a raw count of shared
    // tokens for the coincidence guard.
    let interWeight = 0;
    let sharedCount = 0;
    for (const t of A.tokens) {
      if (B.tokens.has(t)) {
        interWeight += idf.get(t) ?? 0;
        sharedCount++;
      }
    }
    let unionWeight = interWeight;
    for (const t of A.tokens) if (!B.tokens.has(t)) unionWeight += idf.get(t) ?? 0;
    for (const t of B.tokens) if (!A.tokens.has(t)) unionWeight += idf.get(t) ?? 0;

    const textSim = unionWeight > 0 ? interWeight / unionWeight : 0;
    const textSame = textSim >= TEXT_SIM_THRESHOLD && sharedCount >= MIN_SHARED_TOKENS;
    if (!textSame) continue;

    // Text is mandatory; require at least one corroborating signal so pure
    // copypasta boilerplate reused across genuinely different units isn't
    // enough on its own.
    const corroborated = rentSimilar(A.rent, B.rent) || locationSimilar(A.location, B.location);
    if (!corroborated) continue;

    uf.union(i, j);
    anyUnion = true;
  }

  if (!anyUnion) return [];

  const groups = new Map<number, string[]>();
  for (let i = 0; i < n; i++) {
    const root = uf.find(i);
    let g = groups.get(root);
    if (!g) groups.set(root, (g = []));
    g.push(prepared[i].postId);
  }

  return [...groups.values()].filter((g) => g.length >= 2);
}
