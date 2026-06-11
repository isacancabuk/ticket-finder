// A simple in-memory cache for Fansale event metadata to avoid double Puppeteer launches during query creation.
const metadataCache = new Map();

/**
 * Caches Fansale event metadata.
 * @param {string} eventId
 * @param {{ eventName: string, eventLocation: string, eventDate: string }} metadata
 */
export function setFansaleMetadata(eventId, metadata) {
  if (!eventId || !metadata) return;
  metadataCache.set(eventId, {
    ...metadata,
    updatedAt: Date.now()
  });
  console.log(`[FansaleCache] Cached metadata for eventId ${eventId}`);
}

/**
 * Gets cached Fansale event metadata.
 * @param {string} eventId
 * @returns {{ eventName: string, eventLocation: string, eventDate: string } | null}
 */
export function getFansaleMetadata(eventId) {
  if (!eventId) return null;
  const entry = metadataCache.get(eventId);
  if (!entry) return null;

  // Expire after 1 hour (60 minutes)
  if (Date.now() - entry.updatedAt > 60 * 60 * 1000) {
    metadataCache.delete(eventId);
    console.log(`[FansaleCache] Expired cached metadata for eventId ${eventId}`);
    return null;
  }

  return {
    eventName: entry.eventName,
    eventLocation: entry.eventLocation,
    eventDate: entry.eventDate
  };
}
