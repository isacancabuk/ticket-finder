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
 * Closes an existing iTerm2 window by ID if it is open, sending Ctrl+C first
 * to gracefully terminate child node/nodemon processes.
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

/**
 * Sends Ctrl+C (ASCII character 3) to all sessions in the grid window
 * without closing the window.
 */
export async function stopGridSessions(windowId) {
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
            tell s to write text (character id 3)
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
 * Re-runs the start command for each pane after it was stopped.
 */
export async function startGridSessions(windowId, paneIds) {
  if (!windowId || !paneIds || paneIds.length !== 6) return;
  const commands = [
    `cd ${JSON.stringify(backendDir)} && RUN_MODE=uk npx nodemon src/index.js`,
    `cd ${JSON.stringify(backendDir)} && RUN_MODE=non_uk npx nodemon src/index.js`,
    `cd ${JSON.stringify(backendDir)} && RUN_MODE=mx npx nodemon src/index.js`,
    `cd ${JSON.stringify(backendDir)} && RUN_MODE=de npx nodemon src/index.js`,
    `cd ${JSON.stringify(backendDir)} && RUN_MODE=es npx nodemon src/index.js`,
    `cd ${JSON.stringify(backendDir)} && RUN_MODE=nl npx nodemon src/index.js`,
  ];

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
  
  set id1 to (id of pane1 as string)
  set id2 to (id of pane2 as string)
  set id3 to (id of pane3 as string)
  set id4 to (id of pane4 as string)
  set id5 to (id of pane5 as string)
  set id6 to (id of pane6 as string)
  
  return winId & "|" & id1 & "," & id2 & "," & id3 & "," & id4 & "," & id5 & "," & id6
end tell
`;

  const output = await runAppleScript(script);
  const [windowId, paneIdsStr] = output.split("|");
  const paneIds = paneIdsStr ? paneIdsStr.split(",") : [];

  // Save active session
  fs.writeFileSync(
    SESSION_FILE,
    JSON.stringify({ windowId, paneIds, launchedAt: new Date().toISOString() }, null, 2),
    "utf8"
  );

  return { windowId, paneIds };
}

/**
 * Controller loop that stays alive in the main terminal.
 */
export async function launchPrimaryGrid() {
  console.log("\niTerm2 üzerinde 3x2 Primary Grid açılıyor...");

  let windowInfo;
  try {
    windowInfo = await createPrimaryGrid();
  } catch (err) {
    console.error("iTerm2 başlatılamadı:", err.message);
    throw err;
  }

  const { windowId, paneIds } = windowInfo;

  console.clear();
  console.log(`
Primary Scheduler Grid Başlatıldı (iTerm2)
─────────────────────────────────────────────────────────────
UK     | NON-UK | MX
DE     | ES     | NL
─────────────────────────────────────────────────────────────
[s]  Durdur (Tüm terminallere Ctrl+C gönderir)
[r]  Yeniden Başlat (Durdurulduysa başlatır / çalışıyorsa 'rs' yollar)
[q]  Durdur ve Kapat (Grid penceresini kapatır ve sonlandırır)
─────────────────────────────────────────────────────────────
`);

  let isShuttingDown = false;
  let isStopped = false;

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
      } else if (key.name === "s") {
        process.stdout.write("Durduruluyor (Ctrl+C)... ");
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
            await startGridSessions(windowId, paneIds);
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
        process.stdout.write("Durduruluyor (Ctrl+C)... ");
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
            await startGridSessions(windowId, paneIds);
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
  launchPrimaryGrid().catch((err) => {
    console.error("Hata:", err);
    process.exit(1);
  });
}
