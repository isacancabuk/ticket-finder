import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import readline from "readline";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendDir = path.resolve(__dirname, "..");
const SESSION_FILE = path.join(backendDir, ".grid-session-italy.json");

function runAppleScript(script) {
  return new Promise((resolve, reject) => {
    execFile("osascript", ["-e", script], (error, stdout, stderr) => {
      if (error) return reject(new Error(stderr || error.message));
      resolve(stdout.trim());
    });
  });
}

/**
 * Sadece bu profil klasörünü --user-data-dir olarak kullanan Chrome'ları hedefler: düz klasör adı
 * start.js'in nodemon'unun komut satırında da (--ignore ...) geçtiği için API sunucusunu öldürüyordu.
 *
 * Closes Chrome instances specifically tied to Italy harvester sessions.
 */
export function closeItalyBrowsers() {
  return new Promise((resolve) => {
    execFile("pkill", ["-f", "user-data-dir=[^ ]*/shop-it-session-puppeteer"], () => {
      execFile("pkill", ["-f", "user-data-dir=[^ ]*/ticketone-session-puppeteer"], () => {
        execFile("pkill", ["-f", "user-data-dir=[^ ]*/fansale-session-puppeteer"], () => {
          resolve();
        });
      });
    });
  });
}

/**
 * Closes an existing iTerm2 window by ID if it is open, sending Ctrl+C first,
 * and terminates associated Chrome windows.
 */
export async function closeExistingGridWindow(windowId) {
  if (windowId) {
    const script = `
tell application "iTerm"
  set targetWin to missing value
  repeat with w in windows
    if (id of w as string) is "${windowId}" then
      set targetWin to w
      exit repeat
    end if
  end repeat
  if targetWin is not missing value then
    tell targetWin
      repeat with t in tabs
        tell t
          repeat with s in sessions
            tell s to write text (character id 3)
          end repeat
        end tell
      end repeat
    end tell
    delay 0.2
    close targetWin
  end if
end tell
`;
    try {
      await runAppleScript(script);
    } catch {
      // Window may already be closed by user
    }
  }

  // Ensure any attached Chromium browser processes are cleanly terminated
  await closeItalyBrowsers();
}

/**
 * Sends Ctrl+C to all sessions in the window and closes Chrome windows.
 */
export async function stopGridSessions(windowId) {
  if (windowId) {
    const script = `
tell application "iTerm"
  set targetWin to missing value
  repeat with w in windows
    if (id of w as string) is "${windowId}" then
      set targetWin to w
      exit repeat
    end if
  end repeat
  if targetWin is not missing value then
    tell targetWin
      repeat with t in tabs
        tell t
          repeat with s in sessions
            tell s to write text (character id 3)
          end repeat
        end tell
      end repeat
    end tell
  end if
end tell
`;
    try {
      await runAppleScript(script);
    } catch {}
  }
  await closeItalyBrowsers();
}

/**
 * Re-runs the start command for each pane after it was stopped.
 */
export async function startGridSessions(windowId, paneIds, commands) {
  if (!windowId || !paneIds || !commands || paneIds.length !== commands.length) return;

  let statements = "";
  for (let i = 0; i < paneIds.length; i++) {
    const cond = i === 0 ? "if" : "else if";
    statements += `${cond} sid is "${paneIds[i]}" then\n        tell s to write text ${JSON.stringify(commands[i])}\n      `;
  }
  statements += "end if";

  const script = `
tell application "iTerm"
  set targetWin to missing value
  repeat with w in windows
    if (id of w as string) is "${windowId}" then
      set targetWin to w
      exit repeat
    end if
  end repeat
  if targetWin is not missing value then
    repeat with s in sessions of current tab of targetWin
      set sid to (id of s as string)
      ${statements}
    end repeat
  end if
end tell
`;
  return runAppleScript(script);
}

/**
 * Sends "rs" (nodemon restart) to all sessions in the grid window.
 */
export async function restartGridSessions(windowId) {
  if (!windowId) return;
  const script = `
tell application "iTerm"
  set targetWin to missing value
  repeat with w in windows
    if (id of w as string) is "${windowId}" then
      set targetWin to w
      exit repeat
    end if
  end repeat
  if targetWin is not missing value then
    tell targetWin
      repeat with t in tabs
        tell t
          repeat with s in sessions
            tell s to write text "rs"
          end repeat
        end tell
      end repeat
    end tell
  end if
end tell
`;
  return runAppleScript(script);
}

/**
 * 1x4 iTerm2 penceresini açan ve her panelde komutunu başlatan AppleScript'i üretir.
 * Paneller soldan sağa eşit genişlikte: önce pencere ikiye, sonra her yarı ikiye bölünür.
 */
export function buildItalyGridScript({ startX, startY, dRight, terminalBottom, commands }) {
  return `
tell application "iTerm"
  activate
  set newWindow to (create window with default profile)

  -- Sizing: Top section with 20px left margin
  set bounds of newWindow to {${startX}, ${startY}, ${dRight}, ${terminalBottom}}
  set winId to (id of newWindow as string)

  -- Col 1 (TM IT Shop Harvester)
  set pane1 to current session of newWindow

  -- Sol yarı / sağ yarı
  tell pane1
    set pane3 to (split vertically with default profile)
  end tell

  -- Sol yarı: Col 1 (Shop Harvester) + Col 2 (Italy Scheduler)
  tell pane1
    set pane2 to (split vertically with default profile)
  end tell

  -- Sağ yarı: Col 3 (Fansale) + Col 4 (TicketOne Harvester)
  tell pane3
    set pane4 to (split vertically with default profile)
  end tell

  delay 0.3

  tell pane1 to write text ${JSON.stringify(commands[0])}
  tell pane2 to write text ${JSON.stringify(commands[1])}
  tell pane3 to write text ${JSON.stringify(commands[2])}
  tell pane4 to write text ${JSON.stringify(commands[3])}

  set id1 to (id of pane1 as string)
  set id2 to (id of pane2 as string)
  set id3 to (id of pane3 as string)
  set id4 to (id of pane4 as string)

  return winId & "|" & id1 & "," & id2 & "," & id3 & "," & id4
end tell
`;
}

/**
 * Creates the Italy setup:
 * - 1 row, 4 columns terminal at the top:
 *     Col 1: TM IT Shop Harvester
 *     Col 2: Italy Scheduler (TicketOne + Ticketmaster IT + Shop IT)
 *     Col 3: Fansale (scheduler + tarayıcı; ENTER beklemez)
 *     Col 4: TicketOne Harvester
 * - 3 Chrome windows side-by-side right below the terminal (her biri ekranın 1/3'ü):
 *     Sol: Shop IT · Orta: Fansale · Sağ: TicketOne
 */
export async function createItalyGrid() {
  // 1. Close any previously recorded session window & browsers
  if (fs.existsSync(SESSION_FILE)) {
    try {
      const oldSession = JSON.parse(fs.readFileSync(SESSION_FILE, "utf8"));
      if (oldSession?.windowId) {
        await closeExistingGridWindow(oldSession.windowId);
      }
    } catch {
      // Ignore corrupted session file
    }
  }
  await closeItalyBrowsers();

  // 2. Get screen dimensions
  const boundsOutput = await runAppleScript(`
tell application "Finder"
  set {dLeft, dTop, dRight, dBottom} to bounds of window of desktop
  return (dLeft as string) & "," & (dTop as string) & "," & (dRight as string) & "," & (dBottom as string)
end tell
`);

  const [dLeft, dTop, dRight, dBottom] = boundsOutput.split(",").map(Number);

  const startX = 20;
  const startY = 25; // below top menu bar
  const totalWidth = dRight - startX;
  const terminalHeight = 410;
  const terminalBottom = startY + terminalHeight;

  // Chrome window positioning (matches France):
  // Starts at chromeY = 100 so that terminal's title bar and upper area (y: 25..100) remain easily clickable even when Chrome is focused.
  // Shortened height (-120px) leaves ample clearance above dock so macOS never shifts the window upward.
  const chromeY = 100;
  const chromeHeight = Math.max(350, dBottom - chromeY - 120);

  // 3 Chrome penceresi yan yana: Shop IT (sol) · Fansale (orta) · TicketOne (sağ)
  const chromeWidth = Math.floor(totalWidth / 3);
  const chromeSlot = (index) => ({
    pos: `${startX + index * chromeWidth},${chromeY}`,
    size: `${index === 2 ? totalWidth - 2 * chromeWidth : chromeWidth},${chromeHeight}`,
  });
  const shopChrome = chromeSlot(0);
  const fansaleChrome = chromeSlot(1);
  const ticketoneChrome = chromeSlot(2);

  const withChrome = (slot, mode) =>
    `cd ${JSON.stringify(backendDir)} && CHROME_WINDOW_POS=${JSON.stringify(slot.pos)} CHROME_WINDOW_SIZE=${JSON.stringify(slot.size)} RUN_MODE=${mode} npx nodemon src/index.js`;

  // Panel sırası (soldan sağa): Shop IT Harvester · Italy Scheduler · Fansale · TicketOne Harvester
  const commands = [
    withChrome(shopChrome, "shop_it_harvester"),
    `cd ${JSON.stringify(backendDir)} && RUN_MODE=italy npx nodemon src/index.js`,
    withChrome(fansaleChrome, "fansale"),
    withChrome(ticketoneChrome, "ticketone_harvester"),
  ];

  // 3. AppleScript to create 1x4 iTerm2 window and launch processes
  const script = buildItalyGridScript({ startX, startY, dRight, terminalBottom, commands });

  const output = await runAppleScript(script);
  const [windowId, paneIdsStr] = output.split("|");
  const paneIds = paneIdsStr ? paneIdsStr.split(",") : [];

  // Save active session
  fs.writeFileSync(
    SESSION_FILE,
    JSON.stringify({ windowId, paneIds, commands, launchedAt: new Date().toISOString() }, null, 2),
    "utf8"
  );

  return { windowId, paneIds, commands };
}

/**
 * Controller loop that stays alive in the main terminal.
 */
export async function launchItalyGrid() {
  console.log("\niTerm2 üzerinde 1x4 Italy Sistemi ve Chrome pencereleri açılıyor...");

  let windowInfo;
  try {
    windowInfo = await createItalyGrid();
  } catch (err) {
    console.error("iTerm2 başlatılamadı:", err.message);
    throw err;
  }

  const { windowId, paneIds, commands } = windowInfo;

  console.clear();
  console.log(`
Italy Sistemi Başlatıldı (iTerm2 1x4 + 3 Chrome)
─────────────────────────────────────────────────────────────────────────
TM IT Shop │ Italy Scheduler │ Fansale │ TicketOne
Chrome: Shop IT (sol) · Fansale (orta) · TicketOne (sağ)
─────────────────────────────────────────────────────────────────────────
[s]  Durdur (Tüm terminallere Ctrl+C gönderir ve Chrome'ları kapatır)
[r]  Yeniden Başlat (Durdurulduysa başlatır / çalışıyorsa 'rs' yollar)
[q]  Durdur ve Kapat (Grid penceresini kapatır ve sonlandırır)
─────────────────────────────────────────────────────────────
`);

  let isShuttingDown = false;
  let isStopped = false;

  const cleanupAndExit = async () => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log("\nItaly Sistemi kapatılıyor...");

    try {
      if (windowId) {
        await closeExistingGridWindow(windowId);
      } else {
        await closeItalyBrowsers();
      }
      if (fs.existsSync(SESSION_FILE)) {
        fs.unlinkSync(SESSION_FILE);
      }
      console.log("Terminal penceresi ve harvester/scheduler süreçleri sonlandırıldı.\n");
    } catch (err) {
      console.error("Kapatma uyarısı:", err.message);
    }

    process.exit(0);
  };

  // Signal handlers (graceful Ctrl+C or terminal close)
  process.on("SIGINT", cleanupAndExit);
  process.on("SIGTERM", cleanupAndExit);

  // Setup keypress listener
  if (process.stdin.isTTY) {
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();

    process.stdin.on("keypress", async (str, key) => {
      if (!key) return;

      if (key.name === "q" || (key.ctrl && key.name === "c") || key.name === "escape") {
        await cleanupAndExit();
      } else if (key.name === "s") {
        process.stdout.write("Durduruluyor (Ctrl+C & Chrome)... ");
        try {
          await stopGridSessions(windowId);
          isStopped = true;
          console.log("Durduruldu. (Yeniden başlatmak için [r] tuşuna basın)");
        } catch (err) {
          console.log(`Hata: ${err.message}`);
        }
      } else if (key.name === "r") {
        if (isStopped) {
          process.stdout.write("Yeniden başlatılıyor... ");
          try {
            await startGridSessions(windowId, paneIds, commands);
            isStopped = false;
            console.log("Başlatıldı.");
          } catch (err) {
            console.log(`Hata: ${err.message}`);
          }
        } else {
          process.stdout.write("Nodemon yenileniyor (rs)... ");
          try {
            await restartGridSessions(windowId);
            console.log("Tamamlandı.");
          } catch (err) {
            console.log(`Hata: ${err.message}`);
          }
        }
      }
    });
  } else {
    // Fallback for non-TTY
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.on("line", async (line) => {
      const cmd = line.trim().toLowerCase();
      if (cmd === "q" || cmd === "exit") {
        await cleanupAndExit();
      } else if (cmd === "s" || cmd === "stop") {
        process.stdout.write("Durduruluyor (Ctrl+C & Chrome)... ");
        try {
          await stopGridSessions(windowId);
          isStopped = true;
          console.log("Durduruldu. (Yeniden başlatmak için [r] tuşuna basın)");
        } catch (err) {
          console.log(`Hata: ${err.message}`);
        }
      } else if (cmd === "r" || cmd === "restart") {
        if (isStopped) {
          process.stdout.write("Yeniden başlatılıyor... ");
          try {
            await startGridSessions(windowId, paneIds, commands);
            isStopped = false;
            console.log("Başlatıldı.");
          } catch (err) {
            console.log(`Hata: ${err.message}`);
          }
        } else {
          process.stdout.write("Nodemon yenileniyor (rs)... ");
          try {
            await restartGridSessions(windowId);
            console.log("Tamamlandı.");
          } catch (err) {
            console.log(`Hata: ${err.message}`);
          }
        }
      }
    });
  }

  // Keep alive until user exits
  await new Promise(() => {});
}

// Allow direct execution
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  launchItalyGrid().catch((err) => {
    console.error("Hata:", err);
    process.exit(1);
  });
}
