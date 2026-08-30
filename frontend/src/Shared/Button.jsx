import styles from "./Button.module.css";

export default function Button({
  children = "İstek Başlat",
  disabled = false,
  onClick,
  style,
  className,
  type,
}) {
  return (
    <button
      type={type || (onClick ? "button" : "submit")}
      disabled={disabled}
      className={`${styles.mainButton} ${className || ""}`}
      onClick={onClick}
      style={style}
    >
      {children}
    </button>
  );
}

