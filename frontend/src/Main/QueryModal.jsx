import { useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { useFetcher } from "react-router-dom";
import { apiFetch } from "../api";
import styles from "./QueryModal.module.css";

const DOMAIN_CURRENCY = { DE: "EUR", UK: "GBP", ES: "EUR", NL: "EUR", PL: "PLN", BE: "EUR", SE: "SEK", CH: "CHF", MX: "MXN", FR: "EUR", FIFA: "USD" };
const CURRENCY_OPTIONS = [{ code: "EUR" }, { code: "GBP" }, { code: "USD" }, { code: "MXN" }];
const SALE_SITES = ["ViaGogo", "TixStock", "Vivid", "Gigsberg", "StubHub", "Ticombo"];
const SEAT_COUNT_DOMAINS = ["FR", "BE", "CH", "DE", "ES", "NL", "PL", "SE", "UK", "MX", "FIFA"];

function formatPrice(cents, currencyCode) {
  if (cents == null) return "–";
  return `${(cents / 100).toFixed(2)} ${currencyCode}`;
}

// Derive display status from backend fields
function getDisplayStatus(query) {
  if (query.status === "PURCHASED") return "purchased";
  if (query.status === "FOUND") return "found";
  if (query.status === "STOPPED") return "stopped";
  if (query.status === "ERROR") return "error";
  if (query.priceExceeded && query.foundPrice != null) return "price_exceeded";
  return "finding";
}

const STATUS_LABELS = {
  finding: "Aranıyor",
  found: "Bulundu",
  stopped: "Durduruldu",
  purchased: "Alındı",
  error: "Hata",
  price_exceeded: "Fiyat Aşıldı",
};

export default function QueryModal({ query, onClose }) {
  const fetcher = useFetcher();
  const [logs, setLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [logFilter, setLogFilter] = useState("significant");
  const [isEditing, setIsEditing] = useState(false);
  const chartScrollRef = useRef(null);

  // Automatically scroll the trend chart to the far right so the latest hours are visible first
  useEffect(() => {
    if (logFilter === "trend" && chartScrollRef.current) {
      const timer = setTimeout(() => {
        if (chartScrollRef.current) {
          chartScrollRef.current.scrollLeft = chartScrollRef.current.scrollWidth;
        }
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [logFilter, logs, logsLoading]);

  // Close modal or stop edit mode after action completes
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.edited) {
      setIsEditing(false);
    }
  }, [fetcher.state, fetcher.data]);

  // Fetch logs lazily when modal opens or showAllLogs changes
  useEffect(() => {
    let cancelled = false;

    async function fetchLogs() {
      setLogsLoading(true);
      try {
        let logUrl = `/queries/${query.id}/logs`;
        if (logFilter === "significant") {
          logUrl += "?filter=significant";
        } else if (logFilter === "found") {
          logUrl += "?filter=found";
        } else if (logFilter === "trend") {
          logUrl += "?filter=all";
        }
        const res = await apiFetch(logUrl);
        if (res.ok && !cancelled) {
          const data = await res.json();
          setLogs(data);
        }
      } catch {
        // Silently fail — logs are non-critical
      } finally {
        if (!cancelled) setLogsLoading(false);
      }
    }

    fetchLogs();
    return () => {
      cancelled = true;
    };
  }, [query.id, logFilter]);

  // Close modal after delete completes
  useEffect(() => {
    if (fetcher.data?.deleted) {
      onClose();
    }
  }, [fetcher.data, onClose]);

  const isBusy = fetcher.state !== "idle";
  const canStop = query.status === "FINDING" || query.status === "FOUND" || query.status === "ERROR";
  const canResume = query.status === "STOPPED";

  const handleOverlayClick = (e) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  const displayStatus = getDisplayStatus(query);

  return createPortal(
    <div className={styles.overlay} onClick={handleOverlayClick}>
      <div className={styles.modal}>
        {/* Header */}
        <div className={styles.modalHeader}>
          <h2 className={styles.modalTitle}>
            {query.eventName || "Unknown Event"}
          </h2>
          <button className={styles.closeBtn} onClick={onClose}>
            ✕
          </button>
        </div>

        {/* Query Info or Edit Form */}
        {isEditing ? (
          <fetcher.Form method="POST" className={styles.editForm}>
            <input type="hidden" name="_action" value="edit" />
            <input type="hidden" name="queryId" value={query.id} />

            <div className={styles.editGrid}>
              <div className={`${styles.editField}`} style={{ gridColumn: '1 / -1' }}>
                <label className={styles.editLabel}>Açıklama / Not</label>
                <input
                  type="text"
                  name="description"
                  defaultValue={query.description || ""}
                  placeholder="Opsiyonel açıklama veya not"
                  className={styles.editInput}
                />
              </div>
              <div className={styles.editField}>
                <label className={styles.editLabel}>Satış Sitesi</label>
                <select
                  name="saleSite"
                  defaultValue={query.saleSite || ""}
                  className={styles.editInput}
                >
                  <option value="">Seçilmedi</option>
                  {SALE_SITES.map((site) => (
                    <option key={site} value={site}>
                      {site}
                    </option>
                  ))}
                </select>
              </div>
              <div className={styles.editField}>
                <label className={styles.editLabel}>Order Number</label>
                <input
                  type="text"
                  name="orderNo"
                  defaultValue={query.orderNo}
                  className={styles.editInput}
                />
              </div>
              <div className={styles.editField}>
                <label className={styles.editLabel}>Section</label>
                <input
                  type="text"
                  name="section"
                  placeholder="e.g. 101 102 103"
                  defaultValue={query.section}
                  className={styles.editInput}
                />
              </div>
              <div className={styles.editField}>
                <label className={styles.editLabel}>Min. Koltuk</label>
                <input
                  type="number"
                  name="minSeats"
                  defaultValue={query.minSeats}
                  className={styles.editInput}
                />
              </div>
              <div className={styles.editField}>
                <label className={styles.editLabel}>Max. Fiyat</label>
                <input
                  type="number"
                  name="maxPrice"
                  defaultValue={query.maxPrice ? query.maxPrice / 100 : ""}
                  className={styles.editInput}
                />
              </div>
              <div className={styles.editField}>
                <label className={styles.editLabel}>Satış Fiyatı</label>
                <div className={styles.currencyInputGroup}>
                  <input
                    type="number"
                    name="salePrice"
                    defaultValue={query.salePrice ? query.salePrice / 100 : ""}
                    className={`${styles.editInput} ${styles.currencyAmountInput}`}
                  />
                  <select
                    name="salePriceCurrency"
                    defaultValue={query.salePriceCurrency || "EUR"}
                    className={`${styles.editInput} ${styles.currencySelect}`}
                  >
                    {CURRENCY_OPTIONS.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className={styles.editField}>
                <label className={styles.editLabel}>GOGO Fiyatı</label>
                <input
                  type="number"
                  name="gogoPrice"
                  defaultValue={query.gogoPrice ? query.gogoPrice / 100 : ""}
                  className={styles.editInput}
                />
              </div>
              <div className={styles.editField}>
                <label className={styles.editLabel}>Tix Fiyatı</label>
                <input
                  type="number"
                  name="tixPrice"
                  defaultValue={query.tixPrice ? query.tixPrice / 100 : ""}
                  className={styles.editInput}
                />
              </div>
            </div>

            <div className={styles.editActions}>
              <button
                type="submit"
                disabled={isBusy}
                className={styles.editSaveBtn}
              >
                {isBusy ? "Kaydediliyor..." : "Kaydet"}
              </button>
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className={styles.editCancelBtn}
              >
                İptal
              </button>
            </div>
          </fetcher.Form>
        ) : (
          <div className={styles.infoGrid}>
            {query.description && (
              <div className={styles.infoItem} style={{ gridColumn: '1 / -1' }}>
                <span className={styles.infoLabel}>Açıklama</span>
                <span className={styles.infoValue}>{query.description}</span>
              </div>
            )}
            {query.saleSite && (
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Satış Sitesi</span>
                <span className={styles.infoValue}>{query.saleSite}</span>
              </div>
            )}
            <div className={styles.infoItem}>
              <span className={styles.infoLabel}>Order Number</span>
              <span className={styles.infoValue}>{query.orderNo || "–"}</span>
            </div>
            <div className={styles.infoItem}>
              <span className={styles.infoLabel}>Domain</span>
              <span className={styles.infoValue}>{query.domain}</span>
            </div>
            <div className={styles.infoItem}>
              <span className={styles.infoLabel}>Section</span>
              <span className={styles.infoValue}>
                {query.section || "Tümü (Genel)"}
              </span>
            </div>
            <div className={styles.infoItem}>
              <span className={styles.infoLabel}>Min. Koltuk</span>
              <span className={styles.infoValue}>{query.minSeats}</span>
            </div>
            <div className={styles.infoItem}>
              <span className={styles.infoLabel}>Max. Fiyat</span>
              <span className={styles.infoValue}>
                {formatPrice(
                  query.maxPrice,
                  DOMAIN_CURRENCY[query.domain] || "EUR",
                )}
              </span>
            </div>
            <div className={styles.infoItem}>
              <span className={styles.infoLabel}>Satış Fiyatı</span>
              <span className={styles.infoValue}>
                {formatPrice(query.salePrice, query.salePriceCurrency || "EUR")}
                {query.salePriceInEUR != null &&
                  (query.salePriceCurrency || "EUR") !== "EUR" && (
                    <> ({formatPrice(query.salePriceInEUR, "EUR")})</>
                  )}
              </span>
            </div>
            {query.gogoPrice != null && (
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>GOGO Fiyatı</span>
                <span className={styles.infoValue}>
                  {formatPrice(query.gogoPrice, "EUR")}
                </span>
              </div>
            )}
            {query.tixPrice != null && (
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Tix Fiyatı</span>
                <span className={styles.infoValue}>
                  {formatPrice(query.tixPrice, "EUR")}
                </span>
              </div>
            )}
            <div className={styles.infoItem}>
              <span className={styles.infoLabel}>Durum</span>
              <span className={styles.infoValue} data-status={displayStatus}>
                {STATUS_LABELS[displayStatus] || displayStatus}
                {displayStatus === "price_exceeded" &&
                  ` (${formatPrice(query.foundPrice, DOMAIN_CURRENCY[query.domain] || "EUR")}${query.foundPriceInEUR != null && (DOMAIN_CURRENCY[query.domain] || "EUR") !== "EUR" ? ` / ${formatPrice(query.foundPriceInEUR, "EUR")}` : ""})`}
                {(() => {
                  const { profitLoss, profitLossCurrency } = query;
                  if (
                    (displayStatus === "found" ||
                      displayStatus === "price_exceeded" ||
                      displayStatus === "purchased") &&
                    query.foundPrice != null &&
                    query.salePrice != null
                  ) {
                    if (profitLoss != null && profitLossCurrency) {
                      if (profitLoss > 0)
                        return (
                          <span className="text-green-600 font-bold ml-2">
                            ({formatPrice(profitLoss, profitLossCurrency)} kâr)
                          </span>
                        );
                      if (profitLoss < 0)
                        return (
                          <span className="text-red-500 font-bold ml-2">
                            (
                            {formatPrice(
                              Math.abs(profitLoss),
                              profitLossCurrency,
                            )}{" "}
                            zarar)
                          </span>
                        );
                      return (
                        <span className="text-gray-500 font-bold ml-2">
                          (0 kâr)
                        </span>
                      );
                    }
                    return (
                      <span className="text-gray-400 font-bold ml-2">(–)</span>
                    );
                  }
                  return null;
                })()}
              </span>
            </div>
            {query.eventLocation && (
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Konum</span>
                <span className={styles.infoValue}>{query.eventLocation}</span>
              </div>
            )}
            {query.eventDate && (
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Tarih</span>
                <span className={styles.infoValue}>{query.eventDate}</span>
              </div>
            )}
            {query.seanceDate && (
              <div className={styles.infoItem} style={{ gridColumn: '1 / -1' }}>
                <span className={styles.infoLabel}>Seçilen Seans (TM FR)</span>
                <span className={styles.infoValue} style={{ color: "var(--text-info)", fontWeight: "bold" }}>{query.seanceDate}</span>
              </div>
            )}
            {query.lastCheckedAt && (
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Son Kontrol</span>
                <span className={styles.infoValue}>
                  {new Date(query.lastCheckedAt).toLocaleString()}
                </span>
              </div>
            )}
            {query.eventUrl && (
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Event URL</span>
                <a
                  href={query.eventUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.link}
                >
                  Etkinlik Sayfası ↗
                </a>
              </div>
            )}
          </div>
        )}

        {/* Error message */}
        {query.status === "ERROR" && query.lastErrorMessage && (
          <div className={styles.errorBox}>
            <p className={styles.errorLabel}>Hata</p>
            <p className={styles.errorText}>{query.lastErrorMessage}</p>
          </div>
        )}

        {/* Actions */}
        {!isEditing && (
          <div className={styles.actions}>
            {canStop && (
              <fetcher.Form method="POST">
                <input type="hidden" name="_action" value="purchase" />
                <input type="hidden" name="queryId" value={query.id} />
                <button
                  type="submit"
                  className={styles.btnPurchase}
                  disabled={isBusy}
                >
                  Alındı
                </button>
              </fetcher.Form>
            )}
            {canStop && (
              <fetcher.Form method="POST">
                <input type="hidden" name="_action" value="stop" />
                <input type="hidden" name="queryId" value={query.id} />
                <button
                  type="submit"
                  className={styles.btnStop}
                  disabled={isBusy}
                >
                  Durdur
                </button>
              </fetcher.Form>
            )}
            {canResume && (
              <fetcher.Form method="POST">
                <input type="hidden" name="_action" value="resume" />
                <input type="hidden" name="queryId" value={query.id} />
                <button
                  type="submit"
                  className={styles.btnResume}
                  disabled={isBusy}
                >
                  Devam Et
                </button>
              </fetcher.Form>
            )}
            <button
              type="button"
              className={styles.btnEdit}
              disabled={isBusy}
              onClick={() => setIsEditing(true)}
            >
              Düzenle
            </button>
            <fetcher.Form method="POST">
              <input type="hidden" name="_action" value="delete" />
              <input type="hidden" name="queryId" value={query.id} />
              <button
                type="submit"
                className={styles.btnDelete}
                disabled={isBusy}
              >
                Sil
              </button>
            </fetcher.Form>
          </div>
        )}

        {/* Logs */}
        <div className={styles.logsSection}>
          <div className={styles.logsHeaderContainer}>
            <h3 className={styles.logsTitle}>Loglar</h3>
            <div className={styles.filterTabs}>
              <button
                className={`${styles.filterTab} ${logFilter === "significant" ? styles.activeTab : ""}`}
                onClick={() => setLogFilter("significant")}
              >
                Önemli
              </button>
              <button
                className={`${styles.filterTab} ${logFilter === "found" ? styles.activeTab : ""}`}
                onClick={() => setLogFilter("found")}
              >
                Bulunanlar
              </button>
              <button
                className={`${styles.filterTab} ${logFilter === "all" ? styles.activeTab : ""}`}
                onClick={() => setLogFilter("all")}
              >
                Tümü
              </button>
              {SEAT_COUNT_DOMAINS.includes(query.domain) && (
                <button
                  className={`${styles.filterTab} ${logFilter === "trend" ? styles.activeTab : ""}`}
                  onClick={() => setLogFilter("trend")}
                >
                  Bilet Trendi
                </button>
              )}
            </div>
          </div>

          {logFilter === "trend" ? (
            /* Spacious Graphical Trend View */
            <div className={styles.trendViewContainer}>
              {logsLoading ? (
                <div className={styles.logsPlaceholder} style={{ border: "none", background: "none", width: "100%" }}>
                  <p>Yükleniyor...</p>
                </div>
              ) : (() => {
                const hourlyData = [];
                if (logs && logs.length > 0) {
                  const hoursMap = {};
                  logs.forEach(log => {
                    if (log.placesCount != null) {
                      const date = new Date(log.checkedAt);
                      const hourStr = `${date.getHours().toString().padStart(2, '0')}:00`;
                      const dayStr = `${date.getDate()}/${(date.getMonth() + 1)}`;
                      const key = `${dayStr} ${hourStr}`;
                      if (hoursMap[key] === undefined || log.placesCount > hoursMap[key].count) {
                        hoursMap[key] = {
                          label: hourStr,
                          fullLabel: `${dayStr} - ${hourStr}`,
                          count: log.placesCount,
                          time: date.getTime()
                        };
                      }
                    }
                  });

                  const sortedHours = Object.values(hoursMap)
                    .sort((a, b) => a.time - b.time)
                    .slice(-24);
                    
                  hourlyData.push(...sortedHours);
                }

                if (hourlyData.length === 0) {
                  return (
                    <div className={styles.logsPlaceholder} style={{ border: "none", background: "none", width: "100%" }}>
                      <p>Son 24 saat içinde bilet sayısı verisi bulunamadı veya henüz kontrol yapılmadı.</p>
                    </div>
                  );
                }

                const maxCount = Math.max(...hourlyData.map(h => h.count), 1);

                return (
                  <>
                    <h4 className={styles.chartTitle} style={{ marginBottom: "15px" }}>Müsait Bilet Sayısı Trendi (Son 24 Saatlik Dilim)</h4>
                    <div className={styles.chartScrollWrapper} ref={chartScrollRef}>
                      <div className={styles.chartContainer} style={{ height: "140px", padding: "10px 10px", minWidth: "1200px" }}>
                        {hourlyData.map((data, idx) => {
                          const percentHeight = Math.max((data.count / maxCount) * 100, 4);
                          return (
                            <div key={idx} className={styles.chartBarWrapper}>
                              <div className={styles.chartBarValue} style={{ fontSize: "11px" }}>{data.count}</div>
                              <div className={styles.chartBarContainer} style={{ width: "14px", borderRadius: "7px" }}>
                                <div
                                  className={styles.chartBar}
                                  style={{
                                    height: `${percentHeight}%`,
                                    backgroundColor: data.count > 0 ? "#10b981" : "rgba(255,255,255,0.12)",
                                    boxShadow: data.count > 0 ? "0 0 10px rgba(16, 185, 129, 0.65)" : "none",
                                    borderRadius: "7px"
                                  }}
                                />
                              </div>
                              <div className={styles.chartBarLabel} style={{ fontSize: "9px", marginTop: "6px" }}>{data.label}</div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>
          ) : (
            /* Traditional Logs Table View */
            <div className={styles.logsContent}>
              {logsLoading ? (
                <div className={styles.logsPlaceholder}>
                  <p>Yükleniyor...</p>
                </div>
              ) : logs.length === 0 ? (
                <div className={styles.logsPlaceholder}>
                  <p>
                    İlk kontrol bekleniyor veya parametre eşleşen log
                    bulunamadı...
                  </p>
                </div>
              ) : (
                <div className={styles.logsTable}>
                  <table>
                    <thead>
                      <tr>
                        <th>Zaman</th>
                        <th>Durum</th>
                        <th>Fiyat</th>
                        <th>Bulunan Bölüm</th>
                        <th>Mevcut</th>
                        <th>Bilet Sayısı</th>
                        <th>Hata</th>
                      </tr>
                    </thead>
                    <tbody>
                      {logs.map((log) => {
                        const logDisplayStatus = getDisplayStatus(log);
                        const rowStatus = STATUS_LABELS[logDisplayStatus] || logDisplayStatus;
                        const rowClass = logDisplayStatus === "price_exceeded" ? styles.logRowPriceExceeded : "";

                        return (
                          <tr key={log.id} className={rowClass}>
                            <td>{new Date(log.checkedAt).toLocaleString()}</td>
                            <td>{rowStatus}</td>
                            <td>{formatPrice(log.foundPrice, DOMAIN_CURRENCY[query.domain] || "EUR")}</td>
                            <td style={{ fontWeight: 600 }}>{log.foundSection || "–"}</td>
                            <td>{log.isAvailable ? "Evet" : "Hayır"}</td>
                            <td style={{ fontWeight: 700 }}>
                              {log.placesCount != null ? log.placesCount : "–"}
                            </td>
                            <td className={styles.logError}>
                              {log.errorMessage || "–"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
