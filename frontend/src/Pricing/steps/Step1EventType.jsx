import { PLATFORM_META, ALL_PLATFORMS } from "../utils/platformMatching";
import styles from "./Steps.module.css";

const iconProps = {
  width: 34,
  height: 34,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

const MicrophoneIcon = () => (
  <svg {...iconProps}>
    <path d="M15 12.9a5 5 0 1 0-3.9-3.9" />
    <path d="M15 12.9 11.1 9l-7.5 8.6a2 2 0 1 0 2.8 2.8z" />
  </svg>
);

const FootballIcon = () => (
  <svg {...iconProps}>
    <circle cx="12" cy="12" r="9" />
    <path d="m12 7 4.76 3.45L15 16H9l-1.76-5.55z" />
    <path d="M12 7V3m3 13 2.5 3m-.74-8.55 3.74-1.45M9 16l-2.56 2.95m.8-8.5L3.5 9" />
  </svg>
);

const OtherIcon = () => (
  <svg {...iconProps}>
    <path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z" />
    <path d="M13 5v2M13 17v2M13 11v2" />
  </svg>
);

const EVENT_TYPES = [
  { value: "CONCERT", title: "Konser", sub: "Kaynak: Viagogo", icon: <MicrophoneIcon /> },
  { value: "FOOTBALL", title: "Futbol", sub: "Kaynak: StubHub", icon: <FootballIcon /> },
  { value: "OTHER", title: "Diğer", sub: "Kaynak siteyi siz seçin", icon: <OtherIcon /> },
];

/** "Diğer"de kaynak olabilecek siteler (source-site.md §5: Primary dahil hepsi) */
function SourcePicker({ value, onSelect }) {
  return (
    <div className={styles.sourcePicker} id="wizard-source-picker">
      <div className={styles.sourcePickerHead}>
        <span className={styles.sourcePickerTitle}>Kaynak site</span>
        <span className={styles.sourcePickerHint}>
          Etkinlik, kategoriler ve bloklar bu siteye göre belirlenir; piyasa ortalaması bu siteden hesaplanır. Kaynak
          ilan oluşturulduktan sonra değiştirilemez.
        </span>
      </div>
      <div className={styles.sourceGrid}>
        {ALL_PLATFORMS.map((p) => {
          const meta = PLATFORM_META[p];
          const selected = value === p;
          return (
            <button
              key={p}
              type="button"
              className={`${styles.sourceOption} ${selected ? styles.sourceOptionSelected : ""}`}
              onClick={() => onSelect(p)}
              aria-pressed={selected}
              id={`wizard-source-${p}`}
            >
              <img src={meta.logo} alt="" className={styles.sourceOptionLogo} />
              <span className={styles.sourceOptionLabel}>
                {meta.label}
                <span className={styles.sourceOptionKind}>{meta.kind}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function Step1EventType({ value, sourceSite, onSelect, onSelectSource }) {
  return (
    <div className={styles.stepRoot}>
      <p className={styles.stepIntro}>İlan vereceğiniz etkinliğin türünü seçin.</p>

      <div className={styles.typeGrid}>
        {EVENT_TYPES.map(({ value: type, title, sub, icon }) => {
          const isSelected = value === type;
          return (
            <button
              key={type}
              type="button"
              className={`${styles.typeCard} ${isSelected ? styles.typeCardSelected : ""}`}
              onClick={() => onSelect(type)}
              aria-pressed={isSelected}
              id={`wizard-type-${type.toLowerCase()}`}
            >
              <span className={styles.typeIcon}>{icon}</span>
              <span className={styles.typeTitle}>{title}</span>
              <span className={styles.typeSub}>{sub}</span>
            </button>
          );
        })}
      </div>

      {value === "OTHER" && <SourcePicker value={sourceSite} onSelect={onSelectSource} />}
    </div>
  );
}
