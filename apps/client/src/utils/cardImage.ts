import type { CardDefinition } from '@vanguard/schema';

const preloadedUrls = new Set<string>();
const preloadQueue: string[] = [];
let activeWorkers = 0;
const MAX_CONCURRENCY = 4;

/**
 * Returns a cache-busted, immutable-cacheable URL for a card's artwork.
 * Re-using this helper across board, hover zoom, drop pile, and flight overlay
 * ensures the browser downloads and caches each image exactly once.
 */
export function getCardImageUrl(
  def: Pick<CardDefinition, 'id' | 'sourceHash'>,
): string {
  const hashTag = def.sourceHash ? def.sourceHash.slice(0, 8) : '';
  return `/api/admin/images/${def.id}${hashTag ? `?v=${encodeURIComponent(hashTag)}` : ''}`;
}

function pumpPreloadQueue(): void {
  while (activeWorkers < MAX_CONCURRENCY && preloadQueue.length > 0) {
    const url = preloadQueue.shift()!;
    activeWorkers += 1;
    // Fetch populates both HTTP cache and the card-image Service Worker CacheStorage.
    fetch(url, { credentials: 'same-origin' })
      .catch(() => {})
      .finally(() => {
        activeWorkers -= 1;
        pumpPreloadQueue();
      });
  }
}

/**
 * Quietly preloads card images in bounded background batches so ngrok play feels instant.
 */
export function preloadCardImages(
  defs: Iterable<CardDefinition>,
  priority = false,
): void {
  if (typeof window === 'undefined') return;
  const fresh: string[] = [];
  if (!preloadedUrls.has('/card-back.webp')) {
    preloadedUrls.add('/card-back.webp');
    fresh.push('/card-back.webp');
  }
  for (const def of defs) {
    if (!def.imagePath) continue;
    const url = getCardImageUrl(def);
    if (preloadedUrls.has(url)) continue;
    preloadedUrls.add(url);
    fresh.push(url);
  }
  if (fresh.length === 0) return;
  if (priority) preloadQueue.unshift(...fresh);
  else preloadQueue.push(...fresh);
  pumpPreloadQueue();
}
