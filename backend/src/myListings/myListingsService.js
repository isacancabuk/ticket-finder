/**
 * My Listings: TixStock'taki ilanların içeri alınması ve listelenmesi (docs/my-listings/README.md §4).
 */
import prisma from "../prisma.js";
import { fetchEventDetails } from "../eventPrep/tixstock/eventDetails.js";
import { fetchEventListings, normalizeListing, panelListingId } from "./tixstockListings.js";

const badRequest = (message) => Object.assign(new Error(message), { status: 400 });
const notFound = (message) => Object.assign(new Error(message), { status: 404 });

/**
 * Seçilen tarihlerdeki yayında olan bütün ilanları içeri alır. Tekrar çalıştırmak güvenlidir:
 * ilan tixstockListingId ile bulunur, varsa güncellenir. Yayında olmayan ilan yeni kayıt açmaz,
 * ama daha önce alınmışsa durumu güncellenir. Önce hepsi okunur, sonra tek seferde yazılır.
 * @param {string[]} tixstockEventIds
 */
export async function importEvents(tixstockEventIds) {
  const ids = [...new Set((Array.isArray(tixstockEventIds) ? tixstockEventIds : []).filter(Boolean).map(String))];
  if (!ids.length) throw badRequest("En az bir TixStock etkinliği seçilmeli");

  const details = await fetchEventDetails(ids);
  const batches = [];
  for (const id of ids) {
    const d = details.get(id);
    const layout = { categories: d.categories, exchanges: d.exchanges, address: d.address };
    const rows = (await fetchEventListings(id)).map((raw) => normalizeListing(raw, layout));
    batches.push({ d, layout, rows });
  }

  return prisma.$transaction(
    async (tx) => {
      const results = [];
      for (const { d, layout, rows } of batches) {
        const data = {
          eventName: d.name,
          eventDate: d.date,
          eventTime: d.time,
          venueName: d.address || null,
          layout,
          lastSyncedAt: new Date(),
        };
        const event = await tx.myListingEvent.upsert({
          where: { tixstockEventId: d.tixstockEventId },
          create: { tixstockEventId: d.tixstockEventId, ...data },
          update: data,
        });
        const known = new Set(
          (await tx.myListing.findMany({ where: { eventId: event.id }, select: { tixstockListingId: true } })).map((l) => l.tixstockListingId),
        );
        const fresh = rows.filter((r) => !known.has(r.tixstockListingId) && r.status === "ACTIVE");
        const existing = rows.filter((r) => known.has(r.tixstockListingId));
        await tx.myListing.createMany({ data: fresh.map((r) => ({ ...r, eventId: event.id })) });
        for (const { tixstockListingId, ...rest } of existing) {
          await tx.myListing.update({ where: { tixstockListingId }, data: rest });
        }
        results.push({
          id: event.id,
          tixstockEventId: event.tixstockEventId,
          eventName: event.eventName,
          eventDate: event.eventDate,
          created: fresh.length,
          updated: existing.length,
          skippedUnpublished: rows.length - fresh.length - existing.length,
        });
      }
      return results;
    },
    { timeout: 30_000 },
  );
}

/** Takip edilen tarihler ve yayındaki ilan / bilet sayıları */
export async function listEvents() {
  const [events, counts] = await Promise.all([
    prisma.myListingEvent.findMany({ orderBy: [{ eventDate: "asc" }, { eventTime: "asc" }], omit: { layout: true } }),
    prisma.myListing.groupBy({
      by: ["eventId"],
      where: { status: "ACTIVE" },
      _count: { _all: true },
      _sum: { quantityAvailable: true, quantitySold: true },
    }),
  ]);
  const byEvent = new Map(counts.map((c) => [c.eventId, c]));
  return events.map((e) => {
    const c = byEvent.get(e.id);
    return {
      ...e,
      listingCount: c?._count._all ?? 0,
      ticketCount: c?._sum.quantityAvailable ?? 0,
      soldCount: c?._sum.quantitySold ?? 0,
    };
  });
}

/** Bir tarihin ilanları; dağıtıldığı sitelerin adları exchanges'te */
export async function getEventListings(id) {
  const event = await prisma.myListingEvent.findUnique({
    where: { id },
    include: { listings: { orderBy: [{ categoryName: "asc" }, { sectionName: "asc" }, { quantityAvailable: "asc" }, { firstSeat: "asc" }] } },
  });
  if (!event) throw notFound("Etkinlik bulunamadı");
  const { layout, listings, ...rest } = event;
  return {
    ...rest,
    exchanges: (layout.exchanges || []).map(({ id: exchangeId, title }) => ({ id: exchangeId, title })),
    listings: listings.map((l) => ({ ...l, panelListingId: panelListingId(l.tixstockListingId) })),
  };
}
