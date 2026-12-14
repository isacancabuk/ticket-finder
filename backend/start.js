import { select } from '@inquirer/prompts';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { launchSecondaryGrid } from './scripts/launchSecondaryGrid.js';
import { launchPrimaryGrid } from './scripts/launchPrimaryGrid.js';
import { launchItalyGrid } from './scripts/launchItalyGrid.js';
import { launchFranceGrid } from './scripts/launchFranceGrid.js';
import { launchEventimGrid } from './scripts/launchEventimGrid.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/* ======================================================================
 * Menu Structure — 3 levels:
 *   Level 1: Category (Tüm Sistem / Primary / Secondary)
 *   Level 2: Type (Scheduler / Harvester)  — only for Primary
 *   Level 3: Specific mode
 * ====================================================================== */

const PRIMARY_SCHEDULERS = [
  {
    name: '🇬🇧 UK Scheduler',
    value: 'uk',
    description: 'Sadece Ticketmaster UK sorgularını çalıştırır. (30sn aralıkla)',
  },
  {
    name: '🇪🇺 Non-UK Scheduler',
    value: 'non_uk',
    description: 'PL, BE, SE, CH, AT, DK, CZ, AE, FI, SG, ANDRE, HU sorgularını çalıştırır. (6sn aralıkla)',
  },
  {
    name: '🇲🇽 MX + 🇦🇺 AU Scheduler',
    value: 'mx',
    description: 'MX ve AU (quickpicks) sorgularını çalıştırır. (30sn aralıkla)',
  },
  {
    name: '🇩🇪 DE Scheduler',
    value: 'de',
    description: 'Ticketmaster DE sorgularını çalıştırır. (6sn aralıkla)',
  },
  {
    name: '🇪🇸 ES Scheduler',
    value: 'es',
    description: 'Ticketmaster ES sorgularını çalıştırır. (6sn aralıkla)',
  },
  {
    name: '🇳🇱 NL Scheduler',
    value: 'nl',
    description: 'Ticketmaster NL sorgularını çalıştırır. (6sn aralıkla)',
  },
  {
    name: '⚽ FIFA Scheduler',
    value: 'fifa',
    description: 'FIFA WC26 sorgularını çalıştırır. (60sn + jitter aralıkla)',
  },
  {
    name: '🛒 FIFA Shop Scheduler',
    value: 'fifa_shop',
    description: 'FIFA Shop sorgularını çalıştırır. (60sn + jitter aralıkla)',
  },
  {
    name: '🎫 Fansale Scheduler',
    value: 'fansale',
    description: 'Fansale tarayıcısını açar ve sorgulamayı başlatır; onay beklemez. (60sn + jitter aralıkla)',
  },
  {
    name: '🇫🇷 FR Scheduler',
    value: 'fr',
    description: 'FR sorgularını çalıştırır. (25–35sn aralıkla)',
  },
  {
    name: '🏟️ Stade de France Scheduler',
    value: 'stdefrance',
    description: 'Stade de France sorgularını çalıştırır. (60sn + jitter aralıkla)',
  },
  {
    name: '🇮🇹 Italy Scheduler (TicketOne & TM IT)',
    value: 'italy',
    description: 'IT sorgularını etkinlik grubu halinde çalıştırır. (20–30sn aralıkla)',
  },
  {
    name: '🎪 Eventim Scheduler (eventim.de)',
    value: 'eventim',
    description: 'Eventim sorgularını etkinlik grubu halinde çalıştırır. (20–30sn aralıkla)',
  },
];

const PRIMARY_HARVESTERS = [
  {
    name: '🍪 Primary TM Cookie Harvester (DE, ES, NL, PL, BE, SE, CH, UK, MX)',
    value: 'tm_cookie',
    description: 'Tek Chrome oturumuyla bozuk/süresi dolan Primary TM cookie\'lerini toplar, doğrular ve PrimaryCookies.env\'ye yazar.',
  },
  {
    name: '🇫🇷 FR Cookie Harvester',
    value: 'fr_cookie',
    description: 'Ticketmaster FR browser proxy (port 3852) + Queue-it token toplayıcı.',
  },
  {
    name: '🏟️ Stade de France Cookie Harvester',
    value: 'stdefrance_cookie',
    description: 'Puppeteer ile Stade de France çerezlerini günceller.',
  },
  {
    name: '⚽ FIFA Cookie Harvester',
    value: 'fifa_cookie',
    description: 'Puppeteer ile FIFA çerezlerini günceller.',
  },
  {
    name: '🛒 FIFA Shop Cookie Harvester',
    value: 'fifa_shop_cookie',
    description: 'Puppeteer ile FIFA Shop çerezlerini günceller.',
  },
  {
    name: '🎫 TicketOne Harvester (Port 3849)',
    value: 'ticketone_harvester',
    description: 'Persistent Chromium ile TicketOne token proxy\'si çalıştırır.',
  },
  {
    name: '🛍️ TM IT Shop Harvester (Port 3850)',
    value: 'shop_it_harvester',
    description: 'Persistent Chromium ile Shop IT cookie proxy\'si çalıştırır.',
  },
  {
    name: '🎻 Andre Rieu Harvester (Port 3854)',
    value: 'andre_harvester',
    description: 'Headless Chromium ile Paylogic (Akamai) telemetri proxy\'si çalıştırır.',
  },
  {
    name: '🎪 Eventim Harvester (Port 3855)',
    value: 'eventim_harvester',
    description: 'Persistent Chromium ile Eventim token & Resale proxy\'si çalıştırır.',
  },
];

const SECONDARY_SCHEDULERS = [
  {
    name: '🟢 Viagogo Scheduler',
    value: 'viagogo',
    description: 'Viagogo ikinci el bilet sorgularını çalıştırır. (15sn aralıkla)',
  },
  {
    name: '🍪 Viagogo Cookie Harvester (tek seferlik)',
    value: 'viagogo_cookie',
    description: 'Chrome açıp viagogo (stubhub.com) cookie\'lerini toplar ve kapanır. Scheduler bloklanınca bunu otomatik yapar.',
  },
  {
    name: '🔵 StubHub Scheduler',
    value: 'stubhub',
    description: 'StubHub ikinci el bilet sorgularını çalıştırır. (15sn aralıkla)',
  },
  {
    name: '🟣 Gigsberg Scheduler',
    value: 'gigsberg',
    description: 'Gigsberg ikinci el bilet sorgularını çalıştırır. (15sn aralıkla)',
  },
  {
    name: '🔴 Vivid Seats Scheduler',
    value: 'vivid',
    description: 'Vivid Seats ikinci el bilet sorgularını çalıştırır. (15sn aralıkla)',
  },
  {
    name: '🟡 Ticombo Scheduler',
    value: 'ticombo',
    description: 'Ticombo ikinci el bilet sorgularını çalıştırır. (15sn aralıkla)',
  },
  {
    name: '🟠 TixStock Scheduler',
    value: 'tixstock',
    description: 'TixStock ikinci el bilet sorgularını çalıştırır. (15sn aralıkla)',
  },
];

/* ======================================================================
 * Menu Flow
 * ====================================================================== */

async function selectMode() {
  // ── Level 1: Category ──
  const category = await select({
    message: '📂 Kategori seçin:',
    choices: [
      {
        name: '🌐 API Sunucusu (Port 4000)',
        value: 'api',
        description: 'Arayüz için sadece Express API sunucusunu başlatır.',
      },
      {
        name: '🔑 TixStock Token Harvester (Etkinlik Hazırlık)',
        value: 'tixstock_token_harvester',
        description: 'Chrome\'da my.tixstock.com açar; giriş yapınca oturum token\'ını doğrulayıp ListingTokens.env\'ye yazar, oturum açık kaldıkça günceller.',
      },
      {
        name: '🪟 🔶 Primary Avrupa Tabanlı Schedulerları Aç (iTerm2 3x2 Grid)',
        value: 'launch_primary_grid',
        description: 'Yeni bir iTerm2 penceresinde 3x2 bölünmüş ekranda 6 primary scheduler\'ı (UK, Non-UK, MX, DE, ES, NL) otomatik başlatır.',
      },
      {
        name: '🪟 🔷 Tüm Secondary Schedulerları Aç (iTerm2 3x2 Grid)',
        value: 'launch_secondary_grid',
        description: 'Yeni bir iTerm2 penceresinde 3x2 bölünmüş ekranda 6 secondary scheduler\'ı otomatik başlatır.',
      },
      {
        name: '🪟 🇫🇷 France Sistemi Aç (iTerm2 1x4 + 2 Chrome)',
        value: 'launch_france_grid',
        description: 'Üstte 1x4 terminal (FR Harvester, FR Sched, SdF Sched, SdF Harvester), arkada 2 Chrome açar.',
      },
      {
        name: '🪟 🇮🇹 Italy Sistemi Aç (iTerm2 1x4 + 3 Chrome)',
        value: 'launch_italy_grid',
        description: 'Üstte 1x4 terminal (Shop IT, Italy Scheduler, Fansale, TicketOne), arkada 3 Chrome penceresi açar.',
      },
      {
        name: '🪟 🎪 Eventim Sistemi Aç (iTerm2 1x2 + Chrome)',
        value: 'launch_eventim_grid',
        description: 'Üstte 1x2 terminal (Eventim Harvester, Eventim Scheduler), arkada Chrome açar.',
      },
      {
        name: '🔶 Primary (Birincil Pazar)',
        value: 'primary',
        description: 'Ticketmaster domain schedulerları ve harvesterları',
      },
      {
        name: '🔷 Secondary (İkincil Pazar)',
        value: 'secondary',
        description: 'Viagogo, StubHub schedulerları',
      },
    ],
  });

  if (category === 'api' || category === 'tixstock_token_harvester' || category === 'launch_primary_grid' || category === 'launch_secondary_grid' || category === 'launch_italy_grid' || category === 'launch_france_grid' || category === 'launch_eventim_grid') return category;

  // ── Level 2: Primary ──
  if (category === 'primary') {
    const type = await select({
      message: '🔶 Primary — Ne çalıştırmak istiyorsunuz?',
      choices: [
        {
          name: '⏱️  Scheduler (Sorgu Çalıştırıcı)',
          value: 'scheduler',
          description: 'Bilet sorgularını periyodik olarak çalıştıran scheduler\'lar',
        },
        {
          name: '🍪 Harvester (Çerez/Token Toplayıcı)',
          value: 'harvester',
          description: 'Puppeteer tabanlı çerez ve token yönetimi',
        },
        {
          name: '↩️  Geri',
          value: 'back',
        },
      ],
    });

    if (type === 'back') return selectMode();

    if (type === 'scheduler') {
      const mode = await select({
        message: '⏱️  Primary Scheduler seçin:',
        choices: [
          ...PRIMARY_SCHEDULERS,
          { name: '↩️  Geri', value: 'back' },
        ],
      });
      if (mode === 'back') return selectMode();
      return mode;
    }

    if (type === 'harvester') {
      const mode = await select({
        message: '🍪 Primary Harvester seçin:',
        choices: [
          ...PRIMARY_HARVESTERS,
          { name: '↩️  Geri', value: 'back' },
        ],
      });
      if (mode === 'back') return selectMode();
      return mode;
    }
  }

  // ── Level 2: Secondary ──
  if (category === 'secondary') {
    const mode = await select({
      message: '🔷 Secondary Scheduler seçin:',
      choices: [
        ...SECONDARY_SCHEDULERS,
        { name: '↩️  Geri', value: 'back' },
      ],
    });
    if (mode === 'back') return selectMode();
    return mode;
  }
}

/* ======================================================================
 * Launch
 * ====================================================================== */

async function start() {
  const answer = await selectMode();

  if (answer === 'launch_primary_grid') {
    try {
      await launchPrimaryGrid();
    } catch (err) {
      console.error('\n❌ Başlatma hatası:', err.message);
    }
    process.exit(0);
  }

  if (answer === 'launch_secondary_grid') {
    try {
      await launchSecondaryGrid();
    } catch (err) {
      console.error('\n❌ Başlatma hatası:', err.message);
    }
    process.exit(0);
  }

  if (answer === 'launch_italy_grid') {
    try {
      await launchItalyGrid();
    } catch (err) {
      console.error('\n❌ Başlatma hatası:', err.message);
    }
    process.exit(0);
  }

  if (answer === 'launch_france_grid') {
    try {
      await launchFranceGrid();
    } catch (err) {
      console.error('\n❌ Başlatma hatası:', err.message);
    }
    process.exit(0);
  }

  if (answer === 'launch_eventim_grid') {
    try {
      await launchEventimGrid();
    } catch (err) {
      console.error('\n❌ Başlatma hatası:', err.message);
    }
    process.exit(0);
  }

  // TixStock Token Harvester nodemon'suz çalışır: git pull'da yeniden başlamasın (oturum Chrome'da sürer).
  // Harvester kodu güncellenirse elle yeniden başlatılır (Ctrl+C → npm run dev → 🔑).
  if (answer === 'tixstock_token_harvester') {
    console.log(`\nSeçilen mod: ${answer}\nnodemon olmadan başlatılıyor (kod değişince otomatik yeniden başlamaz)...\n`);
    const child = spawn(process.execPath, ['src/index.js'], {
      stdio: 'inherit',
      env: { ...process.env, RUN_MODE: answer },
    });
    child.on('close', (code, signal) => {
      console.log(`\n[start] TixStock Token Harvester kapandı (code=${code}, signal=${signal}) — ${new Date().toLocaleString('tr-TR')}`);
      process.exit(code ?? 1);
    });
    return;
  }

  console.log(`\nSeçilen mod: ${answer}\nNodemon başlatılıyor...\n`);

  // npx / shell katmanları olmadan doğrudan nodemon: arada sessizce ölüp sunucuyu öksüz bırakacak süreç kalmasın
  const nodemonBin = path.join(__dirname, 'node_modules', 'nodemon', 'bin', 'nodemon.js');
  const nodemonProcess = spawn(process.execPath, [nodemonBin, '--ignore', 'PrimaryCookies.env', '--ignore', '.tm-cookie-state.json', '--ignore', 'tm-primary-session-puppeteer', '--ignore', 'fifa-cookies.json', '--ignore', 'fr-cookies.json', '--ignore', 'fr-cache-state.json', '--ignore', 'fr-known-blocks.json', '--ignore', 'fifa-shop-cookies.json', '--ignore', 'stdefrance-cookies.json', '--ignore', 'fr-queueit-targets.json', '--ignore', 'resale-session-puppeteer', '--ignore', 'shop-session-puppeteer', '--ignore', 'fansale-session-puppeteer', '--ignore', 'ticketone-session-puppeteer', '--ignore', 'eventim-session-puppeteer', '--ignore', 'shop-it-session-puppeteer', '--ignore', 'stdefrance-session-puppeteer', '--ignore', 'ticketone-tokens', '--ignore', 'eventim-tokens', '--ignore', 'shop-it-cookies', '--ignore', 'stubhub-session.json', '--ignore', 'tixstock-session-chrome', '--ignore', 'ListingTokens.env', 'src/index.js'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      RUN_MODE: answer,
    },
  });

  nodemonProcess.on('close', (code, signal) => {
    console.log(`\n[start] nodemon kapandı (code=${code}, signal=${signal}) — ${new Date().toLocaleString('tr-TR')}`);
    process.exit(code ?? 1);
  });
}

start().catch(console.error);
