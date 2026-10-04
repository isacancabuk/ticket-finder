import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import readline from "readline";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendDir = path.resolve(__dirname, "..");
const SESSION_FILE = path.join(backendDir, ".grid-session-france.json");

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
 * Closes Chrome instances specifically tied to France harvester sessions.
 */
export function closeFranceBrowsers() {
  return new Promise((resolve) => {
    execFile("pkill", ["-f", "user-data-dir=[^ ]*/fr-session-puppeteer"], () => {
      execFile("pkill", ["-f", "user-data-dir=[^ ]*/stdefrance-session-puppeteer"], () => {
        resolve();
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

  // Ensure Chromium browser processes are cleanly terminated
  await closeFranceBrowsers();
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
  await closeFranceBrowsers();
}

/**
 * Starts only the Schedulers (Pane 2: FR Scheduler, Pane 3: SdF Scheduler).
 */
export async function startSchedulers(windowId, paneIds, schedulerCommands) {
  if (!windowId || !paneIds || paneIds.length !== 4 || !schedulerCommands) return;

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
      if sid is "${paneIds[1]}" then
        tell s to write text ${JSON.stringify(schedulerCommands.frSched)}
      else if sid is "${paneIds[2]}" then
        tell s to write text ${JSON.stringify(schedulerCommands.sdfSched)}
      end if
    end repeat
  end if
end tell
`;
  return runAppleScript(script);
}

/**
 * Restarts ONLY the Harvesters (Pane 1: FR Harvester, Pane 4: SdF Harvester).
 * If stopped, launches them; if already running, sends "rs" (nodemon restart).
 */
export async function restartHarvesters(windowId, paneIds, harvesterCommands, isStopped) {
  if (!windowId || !paneIds || paneIds.length !== 4) return;

  let script;
  if (isStopped) {
    script = `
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
      if sid is "${paneIds[0]}" then
        tell s to write text ${JSON.stringify(harvesterCommands.frHarvester)}
      else if sid is "${paneIds[3]}" then
        tell s to write text ${JSON.stringify(harvesterCommands.sdfHarvester)}
      end if
    end repeat
  end if
end tell
`;
  } else {
    script = `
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
      if sid is "${paneIds[0]}" or sid is "${paneIds[3]}" then
        tell s to write text "rs"
      end if
    end repeat
  end if
end tell
`;
  }
  return runAppleScript(script);
}

/**
 * Creates the France setup:
 * - 1 row, 4 columns terminal at the top:
 *     Col 1 (Leftmost, narrower):  FR Cookie Harvester
 *     Col 2 (Wider):               FR Scheduler
 *     Col 3 (Wider):               Stade de France Scheduler
 *     Col 4 (Rightmost, narrower): Stade de France Cookie Harvester
 * - 2 Chrome windows behind the terminal:
 *     Top offset (chromeY = 65) leaves a top strip of the terminal accessible to click.
 *     Terminal height = 410px, so bottom half of Chrome windows are visible below the terminal.
 *     Left Chrome:  Left half (50% screen width)
 *     Right Chrome: Right half (50% screen width)
 */
export async function createFranceGrid() {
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
  await closeFranceBrowsers();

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

  // Chrome window positioning:
  // Starts at chromeY = 100 so that terminal's title bar and upper area (y: 25..100) remain easily clickable even when Chrome is focused.
  // Shortened height (-120px) leaves ample clearance above dock so macOS never shifts the window upward.
  const chromeY = 100;
  const chromeHeight = Math.max(350, dBottom - chromeY - 120);

  const leftChromeX = startX;
  const leftChromeWidth = Math.floor(totalWidth / 2);
  const leftChromePos = `${leftChromeX},${chromeY}`;
  const leftChromeSize = `${leftChromeWidth},${chromeHeight}`;

  const rightChromeX = startX + leftChromeWidth;
  const rightChromeWidth = totalWidth - leftChromeWidth;
  const rightChromePos = `${rightChromeX},${chromeY}`;
  const rightChromeSize = `${rightChromeWidth},${chromeHeight}`;

  const harvesterCommands = {
    frHarvester: `cd ${JSON.stringify(backendDir)} && CHROME_WINDOW_POS=${JSON.stringify(leftChromePos)} CHROME_WINDOW_SIZE=${JSON.stringify(leftChromeSize)} RUN_MODE=fr_cookie npx nodemon src/index.js`,
    sdfHarvester: `cd ${JSON.stringify(backendDir)} && CHROME_WINDOW_POS=${JSON.stringify(rightChromePos)} CHROME_WINDOW_SIZE=${JSON.stringify(rightChromeSize)} RUN_MODE=stdefrance_cookie npx nodemon src/index.js`,
  };

  const schedulerCommands = {
    frSched: `cd ${JSON.stringify(backendDir)} && RUN_MODE=fr npx nodemon src/index.js`,
    sdfSched: `cd ${JSON.stringify(backendDir)} && RUN_MODE=stdefrance npx nodemon src/index.js`,
  };

  // 3. AppleScript to create 1x4 iTerm2 window and launch Harvesters
  const script = `
tell application "iTerm"
  activate
  set newWindow to (create window with default profile)
  
  -- Top terminal bounds with 20px left margin
  set bounds of newWindow to {${startX}, ${startY}, ${dRight}, ${terminalBottom}}
  set winId to (id of newWindow as string)
  
  -- Col 1 (FR Harvester)
  set pane1 to current session of newWindow
  
  -- Split into left half and right half
  tell pane1
    set pane3 to (split vertically with default profile)
  end tell
  
  -- Split left half: pane1 (left outer) and pane2 (left inner: FR Scheduler)
  tell pane1
    set pane2 to (split vertically with default profile)
  end tell
  
  -- Split right half: pane3 (right inner: SdF Scheduler) and pane4 (right outer: SdF Harvester)
  tell pane3
    set pane4 to (split vertically with default profile)
  end tell
  
  delay 0.2
  
  -- Adjust columns: outer narrower (~42 cols), inner wider (~74 cols)
  try
    set columns of pane1 to 42
    set columns of pane2 to 74
    set columns of pane3 to 74
    set columns of pane4 to 42
  end try
  
  -- Re-anchor right edge so window spans full width to dRight
  set bounds of newWindow to {${startX}, ${startY}, ${dRight}, ${terminalBottom}}
  
  delay 0.3
  
  -- Launch only the Harvesters immediately (Schedulers will be launched manually via menu)
  tell pane1 to write text ${JSON.stringify(harvesterCommands.frHarvester)}
  tell pane4 to write text ${JSON.stringify(harvesterCommands.sdfHarvester)}
  
  set id1 to (id of pane1 as string)
  set id2 to (id of pane2 as string)
  set id3 to (id of pane3 as string)
  set id4 to (id of pane4 as string)
  
  return winId & "|" & id1 & "," & id2 & "," & id3 & "," & id4
end tell
`;

  const output = await runAppleScript(script);
  const [windowId, paneIdsStr] = output.split("|");
  const paneIds = paneIdsStr ? paneIdsStr.split(",") : [];

  // Save active session
  fs.writeFileSync(
    SESSION_FILE,
    JSON.stringify({
      windowId,
      paneIds,
      harvesterCommands,
      schedulerCommands,
      launchedAt: new Date().toISOString(),
    }, null, 2),
    "utf8"
  );

  return { windowId, paneIds, harvesterCommands, schedulerCommands };
}

/**
 * Controller loop that stays alive in the main terminal.
 */
export async function launchFranceGrid() {
  console.log("\niTerm2 üzerinde 1x4 France Sistemi ve Chrome pencereleri açılıyor...");

  let windowInfo;
  try {
    windowInfo = await createFranceGrid();
  } catch (err) {
    console.error("iTerm2 başlatılamadı:", err.message);
    throw err;
  }

  const { windowId, paneIds, harvesterCommands, schedulerCommands } = windowInfo;

  console.clear();
  console.log(`
France Sistemi Başlatıldı (iTerm2 1x4 + 2 Chrome)
─────────────────────────────────────────────────────────────────────────────
FR Harvester (Sol) │ FR Scheduler │ SdF Scheduler │ SdF Harvester (Sağ)
─────────────────────────────────────────────────────────────────────────────
[b]  Scheduler'ları Başlat (FR ve Stade de France Scheduler'larını çalıştırır)
[s]  Durdur (Tüm terminalleri durdurur [Ctrl+C] ve Chrome'ları kapatır)
[r]  Yeniden Başlat (Sadece Harvester terminallerini yeniden başlatır)
[q]  Durdur ve Kapat (Grid penceresini ve tüm süreçleri kapatır)
─────────────────────────────────────────────────────────────────────────────
`);

  let isShuttingDown = false;
  let isStopped = false;
  let schedulersStarted = false;

  const cleanupAndExit = async () => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log("\nFrance Sistemi kapatılıyor...");

    try {
      if (windowId) {
        await closeExistingGridWindow(windowId);
      } else {
        await closeFranceBrowsers();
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
      } else if (key.name === "b") {
        if (schedulersStarted && !isStopped) {
          console.log("⚠️ Scheduler'lar zaten çalışıyor.");
        } else {
          process.stdout.write("Scheduler'lar başlatılıyor... ");
          try {
            await startSchedulers(windowId, paneIds, schedulerCommands);
            schedulersStarted = true;
            console.log("FR ve SdF Scheduler'ları başlatıldı.");
          } catch (err) {
            console.log(`Hata: ${err.message}`);
          }
        }
      } else if (key.name === "s") {
        process.stdout.write("Tüm sistem durduruluyor (Ctrl+C & Chrome)... ");
        try {
          await stopGridSessions(windowId);
          isStopped = true;
          schedulersStarted = false;
          console.log("Durduruldu. (Harvester'ları yeniden açmak için [r], Scheduler'ları açmak için [b] tuşuna basın)");
        } catch (err) {
          console.log(`Hata: ${err.message}`);
        }
      } else if (key.name === "r") {
        if (isStopped) {
          process.stdout.write("Harvester'lar yeniden başlatılıyor... ");
          try {
            await restartHarvesters(windowId, paneIds, harvesterCommands, true);
            isStopped = false;
            console.log("Harvester'lar başlatıldı. (Gerektiğinde Scheduler'ları başlatmak için [b] tuşuna basın)");
          } catch (err) {
            console.log(`Hata: ${err.message}`);
          }
        } else {
          process.stdout.write("Harvester nodemon yenileniyor (rs)... ");
          try {
            await restartHarvesters(windowId, paneIds, harvesterCommands, false);
            console.log("Harvester'lar yenilendi.");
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
      } else if (cmd === "b") {
        if (schedulersStarted && !isStopped) {
          console.log("⚠️ Scheduler'lar zaten çalışıyor.");
        } else {
          process.stdout.write("Scheduler'lar başlatılıyor... ");
          try {
            await startSchedulers(windowId, paneIds, schedulerCommands);
            schedulersStarted = true;
            console.log("FR ve SdF Scheduler'ları başlatıldı.");
          } catch (err) {
            console.log(`Hata: ${err.message}`);
          }
        }
      } else if (cmd === "s" || cmd === "stop") {
        process.stdout.write("Tüm sistem durduruluyor (Ctrl+C & Chrome)... ");
        try {
          await stopGridSessions(windowId);
          isStopped = true;
          schedulersStarted = false;
          console.log("Durduruldu. (Harvester'ları yeniden açmak için [r], Scheduler'ları açmak için [b] tuşuna basın)");
        } catch (err) {
          console.log(`Hata: ${err.message}`);
        }
      } else if (cmd === "r" || cmd === "restart") {
        if (isStopped) {
          process.stdout.write("Harvester'lar yeniden başlatılıyor... ");
          try {
            await restartHarvesters(windowId, paneIds, harvesterCommands, true);
            isStopped = false;
            console.log("Harvester'lar başlatıldı. (Gerektiğinde Scheduler'ları başlatmak için [b] tuşuna basın)");
          } catch (err) {
            console.log(`Hata: ${err.message}`);
          }
        } else {
          process.stdout.write("Harvester nodemon yenileniyor (rs)... ");
          try {
            await restartHarvesters(windowId, paneIds, harvesterCommands, false);
            console.log("Harvester'lar yenilendi.");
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
  launchFranceGrid().catch((err) => {
    console.error("Hata:", err);
    process.exit(1);
  });
}
