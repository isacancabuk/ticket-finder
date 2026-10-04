import fs from "fs";
import { execFileSync } from "child_process";
import path from "path";

/** Chrome profilinin "düzgün kapanmadı" işaretini temizle (restore balonu çıkmasın) */
export function clearCrashState(sessionDir) {
  try {
    const prefPath = path.join(sessionDir, "Default", "Preferences");
    if (fs.existsSync(prefPath)) {
      const data = JSON.parse(fs.readFileSync(prefPath, "utf-8"));
      if (data.profile) {
        data.profile.exit_type = "Normal";
        data.profile.exited_cleanly = true;
      }
      fs.writeFileSync(prefPath, JSON.stringify(data));
    }
  } catch {}
}

/**
 * Bu profili hâlâ tutan eski bir Chrome varsa kapat.
 * Node process'i Chrome açıkken ölürse (nodemon restart, Ctrl+C) Chrome öksüz kalır ve
 * profil kilidini (SingletonLock) tutar; yeni açılış o Chrome'a devredilip başarısız olur.
 *
 * DİKKAT: Chrome düzgün kapanmazsa SingletonLock eski bir PID ile kalır ve macOS o PID'i
 * başka bir sürece (ör. nodemon) verebilir. Bu yüzden sinyal göndermeden önce PID'in
 * gerçekten bu profili kullanan bir Chrome olduğu doğrulanır.
 */
export async function killStaleProfileChrome(sessionDir, tag) {
  try {
    const target = fs.readlinkSync(path.join(sessionDir, "SingletonLock")); // "hostname-12345"
    const pid = parseInt(target.split("-").pop(), 10);
    if (!pid || pid === process.pid) return;

    let command = "";
    try {
      command = execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf-8" });
    } catch {
      return; // Process yok
    }
    if (!/Chrome|Chromium/i.test(command) || !command.includes(path.basename(sessionDir))) {
      // PID başka bir sürece geçmiş: kilit dosyası bayat, kimseye dokunma
      return;
    }
    console.log(`${tag} 🧹 Profili tutan eski Chrome kapatılıyor (pid ${pid})`);
    process.kill(pid, "SIGTERM");
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 250));
      try {
        process.kill(pid, 0);
      } catch {
        return;
      }
    }
    process.kill(pid, "SIGKILL");
  } catch {
    // Kilit yok ya da process zaten ölü
  }
}
