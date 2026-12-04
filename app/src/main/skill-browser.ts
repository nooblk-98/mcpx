import { fetchSkillsShLeaderboard, searchSkillsSh, type SkillsShBoard, type SkillsShListing } from "@mcpx/core";

const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { at: number; listings: SkillsShListing[] }>();

/** skills.sh leaderboard, or search results when `query` is given; cached for five minutes. */
export async function browseSkills(board: SkillsShBoard, query?: string): Promise<SkillsShListing[]> {
  const trimmed = query?.trim() ?? "";
  const key = trimmed.length >= 2 ? `q:${trimmed.toLowerCase()}` : `b:${board}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.listings;
  const listings = trimmed.length >= 2 ? await searchSkillsSh(trimmed, 60) : await fetchSkillsShLeaderboard(board);
  cache.set(key, { at: Date.now(), listings });
  if (cache.size > 50) cache.delete(cache.keys().next().value!);
  return listings;
}
