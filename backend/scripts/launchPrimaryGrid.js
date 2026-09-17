import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import readline from "readline";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendDir = path.resolve(__dirname, "..");
const SESSION_FILE = path.join(backendDir, ".grid-session-primary.json");

function runAppleScript(script) {
  return new Promise((resolve, reject) => {
    execFile("osascript", ["-e", script], (error, stdout, stderr) => {
      if (error) return reject(new Error(stderr || error.message));
      resolve(stdout.trim());
    });
  });
}

/**
 * Closes an existing iTerm2 window by ID if it is open.
 */
export async function closeExistingGridWindow(windowId) {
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
 * Creates a maximized 3x2 grid in iTerm2 for Primary Schedulers:
 * Top Row:    UK        | NON-UK   | MX
 * Bottom Row: DE        | ES       | NL
 */
export async function createPrimaryGrid() {
  // 1. Close any previously recorded session window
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

  // 2. AppleScript to create full-screen 3x2 window and execute nodemon in each pane
  const script = `
tell application "Finder"
  set {dLeft, dTop, dRight, dBottom} to bounds of window of desktop
end tell

tell application "iTerm"
  activate
  set newWindow to (create window with default profile)
  
  -- Maximize window to fill screen (offset by 20px from left, under macOS menu bar)
  set bounds of newWindow to {20, 25, dRight, dBottom}
  set winId to (id of newWindow as string)
  
  -- Top-Left (UK)
  set pane1 to current session of newWindow
  
  -- Top-Middle (NON-UK)
  tell pane1
    set pane2 to (split vertically with default profile)
  end tell
  
  -- Top-Right (MX)
  tell pane2
    set pane3 to (split vertically with default profile)
  end tell
  
  -- Bottom-Left (DE)
  tell pane1
    set pane4 to (split horizontally with default profile)
  end tell
  
  -- Bottom-Middle (ES)
  tell pane2
    set pane5 to (split horizontally with default profile)
  end tell
  
  -- Bottom-Right (NL)
  tell pane3
    set pane6 to (split horizontally with default profile)
  end tell
  
  delay 0.3
  
  tell pane1 to write text "cd " & quoted form of "${backendDir}" & " && RUN_MODE=uk npx nodemon src/index.js"
  tell pane2 to write text "cd " & quoted form of "${backendDir}" & " && RUN_MODE=non_uk npx nodemon src/index.js"
  tell pane3 to write text "cd " & quoted form of "${backendDir}" & " && RUN_MODE=mx npx nodemon src/index.js"
  tell pane4 to write text "cd " & quoted form of "${backendDir}" & " && RUN_MODE=de npx nodemon src/index.js"
  tell pane5 to write text "cd " & quoted form of "${backendDir}" & " && RUN_MODE=es npx nodemon src/index.js"
  tell pane6 to write text "cd " & quoted form of "${backendDir}" & " && RUN_MODE=nl npx nodemon src/index.js"
  
  return winId
end tell
`;

  const windowId = await runAppleScript(script);

  // Save active session
  fs.writeFileSync(
    SESSION_FILE,
    JSON.stringify({ windowId, launchedAt: new Date().toISOString() }, null, 2),
    "utf8"
  );

  return windowId;
}

/**
 * Controller loop that stays alive in the main terminal.
 */
export async function launchPrimaryGrid() {
  console.log("\niTerm2 üzerinde 3x2 Primary Grid açılıyor...");

  let windowId;
  try {
    windowId = await createPrimaryGrid();
  } catch (err) {
    console.error("iTerm2 başlatılamadı:", err.message);
    throw err;
  }

  console.clear();
  console.log(`
Primary Scheduler Grid Başlatıldı (iTerm2)
─────────────────────────────────────────────────────────────
UK     | NON-UK | MX
DE     | ES     | NL
─────────────────────────────────────────────────────────────
[r]  Yeniden Başlat (Tüm nodemon süreçlerine 'rs' yollar)
[q]  Durdur ve Kapat (Grid penceresini kapatır ve sonlandırır)
─────────────────────────────────────────────────────────────
`);

  let isShuttingDown = false;

  const cleanupAndExit = async () => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log("\nPrimary Grid kapatılıyor...");

    try {
      if (windowId) {
        await closeExistingGridWindow(windowId);
      }
      if (fs.existsSync(SESSION_FILE)) {
        fs.unlinkSync(SESSION_FILE);
      }
      console.log("Grid penceresi ve scheduler süreçleri sonlandırıldı.\n");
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
      } else if (key.name === "r") {
        process.stdout.write("Yeniden başlatılıyor... ");
        try {
          await restartGridSessions(windowId);
          console.log("Tamamlandı.");
        } catch (err) {
          console.log(`Hata: ${err.message}`);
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
      } else if (cmd === "r" || cmd === "restart") {
        process.stdout.write("Yeniden başlatılıyor... ");
        try {
          await restartGridSessions(windowId);
          console.log("Tamamlandı.");
        } catch (err) {
          console.log(`Hata: ${err.message}`);
        }
      }
    });
  }

  // Keep alive until user exits
  await new Promise(() => {});
}

// Allow direct execution
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  launchPrimaryGrid().catch((err) => {
    console.error("Hata:", err);
    process.exit(1);
  });
}
