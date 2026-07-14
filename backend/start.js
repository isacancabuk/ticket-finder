import { select } from '@inquirer/prompts';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function start() {
  const answer = await select({
    message: 'Hangi modu çalıştırmak istiyorsunuz?',
    choices: [
      {
        name: 'Tüm Sistem (API Sunucusu + Bütün Schedulerlar)',
        value: 'all',
        description: 'Tüm sistemi tek terminalde başlatır (Varsayılan)',
      },
      {
        name: 'UK Scheduler + API Sunucusu',
        value: 'uk_api',
        description: 'Sadece UK sorgularını çalıştırır ve arayüz için API sunucusunu başlatır.',
      },
      {
        name: 'Non-UK Scheduler (Ek Terminal)',
        value: 'non_uk',
        description: 'PL, BE, SE, CH, ANDRE, HU sorgularını çalıştırır. (API sunucusu başlatmaz)',
      },
      {
        name: 'DE Scheduler (Ek Terminal)',
        value: 'de',
        description: 'Sadece Ticketmaster DE sorgularını çalıştırır. (API sunucusu başlatmaz, 5sn aralıkla)',
      },
      {
        name: 'ES Scheduler (Ek Terminal)',
        value: 'es',
        description: 'Sadece Ticketmaster ES sorgularını çalıştırır. (API sunucusu başlatmaz, 5sn aralıkla)',
      },
      {
        name: 'NL Scheduler (Ek Terminal)',
        value: 'nl',
        description: 'Sadece Ticketmaster NL sorgularını çalıştırır. (API sunucusu başlatmaz, 5sn aralıkla)',
      },
      {
        name: 'MX Scheduler (Ek Terminal)',
        value: 'mx',
        description: 'Sadece MX sorgularını çalıştırır. (API sunucusu başlatmaz)',
      },
      {
        name: 'FR Scheduler (Ek Terminal)',
        value: 'fr',
        description: 'Sadece FR sorgularını çalıştırır. (API sunucusu başlatmaz, 10sn aralıkla)',
      },
      {
        name: 'FIFA Scheduler (Ek Terminal)',
        value: 'fifa',
        description: 'Sadece FIFA WC26 sorgularını çalıştırır. (API sunucusu başlatmaz, 30sn aralıkla)',
      },
      {
        name: 'Fansale Scheduler (Ek Terminal)',
        value: 'fansale',
        description: 'Fansale.it oturumunu açar, ardından sorgulama başlatır. (60sn + jitter aralıkla)',
      },
      {
        name: 'FIFA Cookie Harvester (Puppeteer)',
        value: 'fifa_cookie',
        description: 'Arka planda Puppeteer çalıştırarak FIFA çerezlerini günceller. (API sunucusu başlatmaz)',
      },
      {
        name: 'FR Cookie Harvester (Puppeteer)',
        value: 'fr_cookie',
        description: 'Arka planda Puppeteer çalıştırarak Ticketmaster FR çerezlerini günceller. (API sunucusu başlatmaz)',
      },

      {
        name: 'FIFA Shop Scheduler (Ek Terminal)',
        value: 'fifa_shop',
        description: 'Sadece FIFA Shop sorgularını çalıştırır. (API sunucusu başlatmaz, 30sn aralıkla)',
      },
      {
        name: 'FIFA Shop Cookie Harvester (Puppeteer)',
        value: 'fifa_shop_cookie',
        description: 'Arka planda Puppeteer çalıştırarak FIFA Shop çerezlerini günceller. (API sunucusu başlatmaz)',
      },
      {
        name: 'Stade de France Scheduler (Ek Terminal)',
        value: 'stdefrance',
        description: 'Sadece Stade de France sorgularını çalıştırır. (API sunucusu başlatmaz, 15sn aralıkla)',
      },
      {
        name: 'Stade de France Cookie Harvester (Puppeteer)',
        value: 'stdefrance_cookie',
        description: 'Arka planda Puppeteer çalıştırarak Stade de France çerezlerini günceller. (API sunucusu başlatmaz)',
      },
      {
        name: 'Italy Scheduler (TicketOne & TM IT)',
        value: 'italy',
        description: 'Sadece IT domain sorgularını çalıştırır. (60sn + 30sn jitter aralıkla)',
      },
      {
        name: 'TicketOne Harvester (Port 3849)',
        value: 'ticketone_harvester',
        description: 'Persistent Chromium ile TicketOne token proxy\'si çalıştırır. (Port 3849)',
      },
      {
        name: 'TM IT Shop Harvester (Port 3850)',
        value: 'shop_it_harvester',
        description: 'Persistent Chromium ile Shop IT + standard TM IT cookie proxy\'si çalıştırır. (Port 3850)',
      },
    ],
  });

  console.log(`\nSeçilen mod: ${answer}\nNodemon başlatılıyor...\n`);

  const nodemonProcess = spawn('npx', ['nodemon', '--ignore', 'fifa-cookies.json', '--ignore', 'fr-cookies.json', '--ignore', 'fifa-shop-cookies.json', '--ignore', 'stdefrance-cookies.json', '--ignore', 'fr-queueit-targets.json', '--ignore', 'resale-session-puppeteer', '--ignore', 'shop-session-puppeteer', '--ignore', 'fansale-session-puppeteer', '--ignore', 'ticketone-session-puppeteer', '--ignore', 'shop-it-session-puppeteer', '--ignore', 'ticketone-tokens', '--ignore', 'shop-it-cookies', 'src/index.js'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      RUN_MODE: answer,
    },
    shell: true,
  });

  nodemonProcess.on('close', (code) => {
    process.exit(code);
  });
}

start().catch(console.error);
