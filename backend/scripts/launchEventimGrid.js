import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import readline from "readline";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendDir = path.resolve(__dirname, "..");
const SESSION_FILE = path.join(backendDir, ".grid-session-eventim.json");

function runAppleScript(script) {
  return new Promise((resolve, reject) => {
    execFile("osascript", ["-e", script], (error, stdout, stderr) => {
      if (error) return reject(new Error(stderr || error.message));
      resolve(stdout.trim());
    });
  });
}

export function closeEventimBrowsers() {
  return new Promise((resolve) => {
    execFile("pkill", ["-f", "user-data-dir=[^ ]*/eventim-session-puppeteer"], () => {
      resolve();
    });
  });
}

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
      // Window may already be closed
    }
  }

  await closeEventimBrowsers();
}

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
    } catch {
      // ignore
    }
  }
  await closeEventimBrowsers();
}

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

export async function startGridSessions(windowId, paneIds, commands) {
  if (!windowId || !paneIds || paneIds.length !== commands.length) return;

  const sessionWrites = paneIds
    .map(
      (id, idx) =>
        `if (id of s as string) is "${id}" then tell s to write text ${JSON.stringify(commands[idx])}`,
    )
    .join("\n          ");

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
            ${sessionWrites}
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
 * Eventim Grid (1x2 üstte iTerm2 + arkada 1 Chrome):
 *   Col 1: Eventim Harvester (Port 3855)
 *   Col 2: Eventim Scheduler (20–30 sn)
 */
export async function createEventimGrid() {
  if (fs.existsSync(SESSION_FILE)) {
    try {
      const oldSession = JSON.parse(fs.readFileSync(SESSION_FILE, "utf8"));
      if (oldSession?.windowId) {
        await closeExistingGridWindow(oldSession.windowId);
      }
    } catch {
      // ignore
    }
  }
  await closeEventimBrowsers();

  const boundsOutput = await runAppleScript(`
tell application "Finder"
  set {dLeft, dTop, dRight, dBottom} to bounds of window of desktop
  return (dLeft as string) & "," & (dTop as string) & "," & (dRight as string) & "," & (dBottom as string)
end tell
`);

  const [, , dRight, dBottom] = boundsOutput.split(",").map(Number);

  const startX = 20;
  const startY = 25;
  const totalWidth = dRight - startX;
  const terminalHeight = 410;
  const terminalBottom = startY + terminalHeight;

  const chromeY = 100;
  const chromeHeight = Math.max(350, dBottom - chromeY - 120);
  const chromePos = `${startX},${chromeY}`;
  const chromeSize = `${Math.floor(totalWidth * 0.65)},${chromeHeight}`;

  const commands = [
    `cd ${JSON.stringify(backendDir)} && CHROME_WINDOW_POS=${JSON.stringify(chromePos)} CHROME_WINDOW_SIZE=${JSON.stringify(chromeSize)} RUN_MODE=eventim_harvester npx nodemon src/index.js`,
    `cd ${JSON.stringify(backendDir)} && RUN_MODE=eventim npx nodemon src/index.js`,
  ];

  const script = `
tell application "iTerm"
  activate
  set newWindow to (create window with default profile)
  set bounds of newWindow to {${startX}, ${startY}, ${dRight}, ${terminalBottom}}
  set winId to (id of newWindow as string)

  set pane1 to current session of newWindow
  tell pane1
    set pane2 to (split vertically with default profile)
  end tell

  delay 0.3
  set bounds of newWindow to {${startX}, ${startY}, ${dRight}, ${terminalBottom}}
  delay 0.2

  tell pane1 to write text ${JSON.stringify(commands[0])}
  tell pane2 to write text ${JSON.stringify(commands[1])}

  set id1 to (id of pane1 as string)
  set id2 to (id of pane2 as string)
  return winId & "|" & id1 & "," & id2
end tell
`;

  const output = await runAppleScript(script);
  const [windowId, paneIdsStr] = output.split("|");
  const paneIds = paneIdsStr ? paneIdsStr.split(",") : [];

  fs.writeFileSync(
    SESSION_FILE,
    JSON.stringify(
      { windowId, paneIds, commands, launchedAt: new Date().toISOString() },
      null,
      2,
    ),
    "utf8",
  );

  return { windowId, paneIds, commands };
}

export async function launchEventimGrid() {
  console.log("\niTerm2 üzerinde 1x2 Eventim Sistemi ve Chrome penceresi açılıyor...");

  const windowInfo = await createEventimGrid();
  const { windowId, paneIds, commands } = windowInfo;

  console.clear();
  console.log(`
Eventim Sistemi Başlatıldı (iTerm2 1x2 + Chrome)
─────────────────────────────────────────────────────────────────────────
Eventim Harvester (Port 3855) │ Eventim Scheduler
─────────────────────────────────────────────────────────────────────────
[s]  Durdur (Tüm terminallere Ctrl+C gönderir ve Chrome'u kapatır)
[r]  Yeniden Başlat (Durdurulduysa başlatır / çalışıyorsa 'rs' yollar)
[q]  Durdur ve Kapat (Grid penceresini kapatır ve sonlandırır)
─────────────────────────────────────────────────────────────────────────
`);

  let isShuttingDown = false;
  let isStopped = false;

  const cleanupAndExit = async () => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log("\nEventim Sistemi kapatılıyor...");
    try {
      if (windowId) {
        await closeExistingGridWindow(windowId);
      } else {
        await closeEventimBrowsers();
      }
      if (fs.existsSync(SESSION_FILE)) {
        fs.unlinkSync(SESSION_FILE);
      }
    } catch (err) {
      console.error("Kapatma uyarısı:", err.message);
    }
    process.exit(0);
  };

  process.on("SIGINT", cleanupAndExit);
  process.on("SIGTERM", cleanupAndExit);

  if (process.stdin.isTTY) {
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();

    process.stdin.on("keypress", async (_str, key) => {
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
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.on("line", async (line) => {
      const cmd = line.trim().toLowerCase();
      if (cmd === "q" || cmd === "exit") {
        await cleanupAndExit();
      } else if (cmd === "s" || cmd === "stop") {
        await stopGridSessions(windowId);
        isStopped = true;
      } else if (cmd === "r" || cmd === "restart") {
        if (isStopped) {
          await startGridSessions(windowId, paneIds, commands);
          isStopped = false;
        } else {
          await restartGridSessions(windowId);
        }
      }
    });
  }

  await new Promise(() => {});
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  launchEventimGrid().catch((err) => {
    console.error("Hata:", err);
    process.exit(1);
  });
}
