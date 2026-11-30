/**
 * İzlenen bileşenlerin kataloğu. `mode` = RUN_MODE (heartbeat dosya adı).
 * `healthPort` verilen harvester'ların /health endpoint'i de sorgulanır.
 * `downAfterMin`: bu kadar dakika başarılı kontrol yoksa ❌ (varsayılan HEALTH_DOWN_AFTER_MIN).
 *
 * Varsayılan olarak canlıda sürekli açık olan sistemler izlenir. Kasıtlı kapalı olanlar
 * (stdefrance, fifa…) `defaultEnabled: false`; açmak için HEALTH_EXTRA=stdefrance,stdefrance_cookie.
 * İzlemeden çıkarmak için HEALTH_IGNORE=fansale,... (mode adlarıyla).
 */
export const HEALTH_GROUPS = [
  {
    key: "primary",
    label: "Primary",
    components: [
      { mode: "uk", label: "UK" },
      { mode: "non_uk", label: "NON-UK" },
      { mode: "mx", label: "MX" },
      { mode: "de", label: "DE" },
      { mode: "es", label: "ES" },
      { mode: "nl", label: "NL" },
      { mode: "fifa", label: "FIFA", defaultEnabled: false },
      { mode: "fifa_shop", label: "FIFA Shop", defaultEnabled: false },
    ],
  },
  {
    key: "secondary",
    label: "Secondary",
    components: [
      { mode: "viagogo", label: "Viagogo" },
      { mode: "stubhub", label: "StubHub" },
      { mode: "gigsberg", label: "Gigsberg" },
      { mode: "vivid", label: "Vivid" },
      { mode: "ticombo", label: "Ticombo" },
      { mode: "tixstock", label: "Tixstock" },
    ],
  },
  {
    key: "france",
    label: "Fransa",
    components: [
      { mode: "fr", label: "TM FR Scheduler", downAfterMin: 45 },
      {
        mode: "fr_cookie",
        label: "TM FR Harvester",
        harvester: true,
        healthPort: Number(process.env.FR_PROXY_PORT) || 3852,
      },
      { mode: "stdefrance", label: "SdF Scheduler", defaultEnabled: false },
      { mode: "stdefrance_cookie", label: "SdF Harvester", harvester: true, healthPort: 3851, defaultEnabled: false },
    ],
  },
  {
    key: "italy",
    label: "İtalya",
    components: [
      { mode: "italy", label: "Italy Scheduler" },
      { mode: "shop_it_harvester", label: "TM IT Shop", harvester: true, healthPort: 3850 },
      {
        mode: "fansale",
        label: "Fansale",
        // Fansale süreci hem scheduler hem tarayıcı sahibi (proxy 3853)
        healthPort: Number(process.env.FANSALE_PROXY_PORT) || 3853,
      },
      { mode: "ticketone_harvester", label: "TicketOne", harvester: true, healthPort: 3849 },
    ],
  },
  {
    key: "eventim",
    label: "Eventim",
    components: [
      { mode: "eventim", label: "Eventim Scheduler" },
      { mode: "eventim_harvester", label: "Eventim Harvester", harvester: true, healthPort: 3855 },
    ],
  },
  {
    key: "andre",
    label: "Andre Rieu",
    components: [
      {
        mode: "andre_harvester",
        label: "Andre Harvester",
        harvester: true,
        healthPort: Number(process.env.ANDRE_PROXY_PORT) || 3854,
      },
    ],
  },
];

function parseList(value) {
  return new Set(
    String(value || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

/** Env'e göre (HEALTH_EXTRA / HEALTH_IGNORE) izlenecek grupları döndürür. */
export function getMonitoredGroups(env = process.env) {
  const extra = parseList(env.HEALTH_EXTRA);
  const ignore = parseList(env.HEALTH_IGNORE);
  return HEALTH_GROUPS.map((g) => ({
    ...g,
    components: g.components.filter(
      (c) => !ignore.has(c.mode) && (c.defaultEnabled !== false || extra.has(c.mode)),
    ),
  })).filter((g) => g.components.length > 0);
}
