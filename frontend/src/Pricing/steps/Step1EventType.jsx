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

const EVENT_TYPES = [
  { value: "CONCERT", title: "Konser", icon: <MicrophoneIcon /> },
  { value: "FOOTBALL", title: "Futbol", icon: <FootballIcon /> },
];

export default function Step1EventType({ value, onSelect }) {
  return (
    <div className={styles.stepRoot}>
      <p className={styles.stepIntro}>İlan vereceğiniz etkinliğin türünü seçin.</p>

      <div className={styles.typeGrid}>
        {EVENT_TYPES.map(({ value: type, title, icon }) => {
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
            </button>
          );
        })}
      </div>
    </div>
  );
}
