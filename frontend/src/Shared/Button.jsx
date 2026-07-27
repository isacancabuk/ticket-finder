import styles from "./Button.module.css";

export default function Button({ children = "İstek Başlat", disabled = false, onClick }) {
  return (
    <button 
      type={onClick ? "button" : "submit"}
      disabled={disabled} 
      className={styles.mainButton}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
